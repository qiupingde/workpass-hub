import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPerson } from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';
import { teamTranslationsSchema } from '@/lib/hr-team-translations';

import { HrError } from '../core';
import { calendarConfig } from '../leave-management/configuration';
import {
  claim,
  date,
  guard,
  id,
  items,
  key,
  manager,
  members,
  name,
  persist,
  plans,
  previous,
  reason,
  teams,
  version,
} from './shared';

export async function futureImpact(
  ctx: HrContext,
  teamId: string,
  personId?: string
) {
  const calendar = await calendarConfig(ctx),
    today = new Intl.DateTimeFormat('en-CA', {
      timeZone: calendar.definition.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  const [r] = await db()
    .select({ n: sql<number>`count(*)` })
    .from(items)
    .innerJoin(
      plans,
      and(eq(plans.id, items.planId), eq(plans.companyId, ctx.companyId))
    )
    .where(
      and(
        eq(items.companyId, ctx.companyId),
        eq(items.lifecycle, 'active'),
        eq(plans.status, 'published'),
        eq(plans.sourceKind, 'team'),
        eq(plans.sourceId, teamId),
        personId ? eq(items.personId, personId) : undefined,
        sql`${items.businessDate}>=${today}`
      )
    );
  return Number(r.n);
}
export async function teamCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  await manager(ctx);
  if (action === 'team.save') {
    const data = z
        .object({
          id: id.optional(),
          version: version.optional(),
          code: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/),
          name,
          nameTranslations: teamTranslationsSchema.optional(),
          status: z.enum(['active', 'inactive']),
          idempotencyKey: key,
        })
        .strict()
        .parse(raw),
      prior = await previous(ctx, action, data);
    if (prior) return prior;
    const [old]: Array<typeof teams.$inferSelect> = data.id
      ? await db()
          .select()
          .from(teams)
          .where(and(eq(teams.companyId, ctx.companyId), eq(teams.id, data.id)))
      : [];
    if (data.id && !old) throw new HrError('Roster team not found.', 404);
    if (old ? old.version !== data.version : data.version !== undefined)
      throw new HrError('Roster changed. Refresh and preview again.', 409);
    const recordId = old?.id ?? getUuid(),
      at = Date.now(),
      future = old ? await futureImpact(ctx, old.id) : 0;
    return persist(
      ctx,
      action,
      data,
      {
        id: recordId,
        version: (old?.version ?? 0) + 1,
        futurePublishedPersonDays: future,
      },
      (q) => [
        old ? claim(ctx, teams, old) : false,
        guard(
          ctx,
          sql`not exists(select 1 from ${teams} where ${teams.companyId}=${ctx.companyId} and ${teams.code}=${data.code} and ${teams.id}<>${recordId})`
        ),
        old
          ? q
              .update(teams)
              .set({
                code: data.code,
                name: data.name,
                ...(data.nameTranslations === undefined
                  ? {}
                  : {
                      nameTranslationsJson: JSON.stringify(
                        data.nameTranslations
                      ),
                    }),
                status: data.status,
                version: old.version + 1,
                updatedAt: at,
              })
              .where(eq(teams.id, old.id))
          : q.insert(teams).values({
              id: recordId,
              companyId: ctx.companyId,
              code: data.code,
              name: data.name,
              nameTranslationsJson:
                data.nameTranslations === undefined
                  ? null
                  : JSON.stringify(data.nameTranslations),
              status: data.status,
              createdBy: ctx.userId,
              createdAt: at,
              updatedAt: at,
            }),
      ]
    );
  }
  const data = z
      .object({
        id: id.optional(),
        version: version.optional(),
        teamId: id,
        personId: id,
        startOn: date,
        endOn: date.nullable(),
        status: z.enum(['active', 'cancelled']),
        reason,
        idempotencyKey: key,
      })
      .strict()
      .parse(raw),
    prior = await previous(ctx, action, data);
  if (prior) return prior;
  if (data.endOn && data.endOn < data.startOn)
    throw new HrError('Roster member dates are invalid.');
  const [[team], [person], oldRows] = await Promise.all([
    db()
      .select()
      .from(teams)
      .where(
        and(eq(teams.companyId, ctx.companyId), eq(teams.id, data.teamId))
      ),
    db()
      .select()
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.companyId, ctx.companyId),
          eq(hrPerson.id, data.personId)
        )
      ),
    data.id
      ? db()
          .select()
          .from(members)
          .where(
            and(eq(members.companyId, ctx.companyId), eq(members.id, data.id))
          )
      : [],
  ]);
  const old = oldRows[0] as typeof members.$inferSelect | undefined;
  if (!team || !person || (data.id && !old))
    throw new HrError('Record not found in this company', 404);
  if (old && (old.teamId !== data.teamId || old.personId !== data.personId))
    throw new HrError(
      'A roster member cannot be rebound to another team or employee.'
    );
  if (old ? old.version !== data.version : data.version !== undefined)
    throw new HrError('Roster changed. Refresh and preview again.', 409);
  if (
    data.status === 'active' &&
    (team.status !== 'active' || person.status !== 'active')
  )
    throw new HrError('An active team and employee are required.');
  const recordId = old?.id ?? getUuid(),
    at = Date.now(),
    overlap = and(
      eq(members.companyId, ctx.companyId),
      eq(members.teamId, team.id),
      eq(members.personId, person.id),
      eq(members.status, 'active'),
      sql`${members.id}<>${recordId} and ${members.startOn}<=${data.endOn ?? '2199-12-31'} and (${members.endOn} is null or ${members.endOn}>=${data.startOn})`
    )!;
  if (
    data.status === 'active' &&
    (
      await db()
        .select({ id: members.id })
        .from(members)
        .where(overlap)
        .limit(1)
    ).length
  )
    throw new HrError('Roster membership dates overlap.', 409);
  const future = await futureImpact(ctx, team.id, person.id);
  return persist(
    ctx,
    action,
    data,
    {
      id: recordId,
      version: (old?.version ?? 0) + 1,
      futurePublishedPersonDays: future,
    },
    (q) => [
      old ? claim(ctx, members, old) : false,
      claim(ctx, teams, team),
      claim(ctx, hrPerson, person),
      data.status === 'active'
        ? guard(ctx, sql`not exists(select 1 from ${members} where ${overlap})`)
        : false,
      old
        ? q
            .update(members)
            .set({
              startOn: data.startOn,
              endOn: data.endOn,
              status: data.status,
              reason: data.reason,
              version: old.version + 1,
              updatedAt: at,
            })
            .where(eq(members.id, old.id))
        : q.insert(members).values({
            ...data,
            id: recordId,
            companyId: ctx.companyId,
            version: 1,
            createdBy: ctx.userId,
            createdAt: at,
            updatedAt: at,
          }),
    ],
    person.id
  );
}
