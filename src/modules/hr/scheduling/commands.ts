import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPerson } from '@/config/db/hr-core-schema';
import {
  hrScheduleAssignment as assignments,
  hrScheduleShift as shifts,
} from '@/config/db/hr-scheduling-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import { prepareLegacyChange } from '../roster/legacy';
import {
  claim,
  date,
  definition,
  guard,
  idempotencyKey,
  identifier,
  manager,
  persist,
  person,
  previous,
  scoped,
  version,
} from './shared';

export async function schedulingCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  await manager(ctx);
  if (action === 'shift.save') {
    const data = z
      .object({
        id: identifier.optional(),
        version: version.optional(),
        definition,
        idempotencyKey,
      })
      .strict()
      .parse(raw);
    const prior = await previous(ctx, 'schedule.' + action, data);
    if (prior) return prior;
    const old = data.id ? await scoped(ctx, shifts, data.id) : undefined;
    if (
      old &&
      (old.version !== data.version || old.code !== data.definition.code)
    )
      throw new HrError('Schedule changed. Refresh and try again.', 409);
    if (!old && data.version !== undefined)
      throw new HrError('Schedule changed. Refresh and try again.', 409);
    const [max] = old
      ? await db()
          .select({ value: sql<number>`max(${shifts.revision})` })
          .from(shifts)
          .where(
            and(eq(shifts.companyId, ctx.companyId), eq(shifts.key, old.key))
          )
      : [{ value: 0 }];
    const id = old?.status === 'draft' ? old.id : getUuid(),
      key = old?.key ?? getUuid(),
      revision = old?.status === 'draft' ? old.revision : Number(max.value) + 1,
      at = Date.now();
    return persist(
      ctx,
      action,
      data,
      { id },
      (q) => [
        old
          ? claim(ctx, shifts, old.id, data.version!)
          : guard(
              ctx,
              sql`not exists(select 1 from ${shifts} where ${shifts.companyId}=${ctx.companyId} and ${shifts.code}=${data.definition.code})`
            ),
        old?.status === 'published'
          ? guard(
              ctx,
              sql`(select max(${shifts.revision}) from ${shifts} where ${shifts.companyId}=${ctx.companyId} and ${shifts.key}=${key})=${max.value}`
            )
          : false,
        old?.status === 'draft'
          ? q
              .update(shifts)
              .set({
                definitionJson: JSON.stringify(data.definition),
                version: old.version + 1,
                updatedAt: at,
              })
              .where(eq(shifts.id, id))
          : q.insert(shifts).values({
              id,
              companyId: ctx.companyId,
              key,
              code: data.definition.code,
              revision,
              definitionJson: JSON.stringify(data.definition),
              createdBy: ctx.userId,
              createdAt: at,
              updatedAt: at,
            }),
      ],
      {
        before: old ? JSON.parse(old.definitionJson) : undefined,
        after: data.definition,
      }
    );
  }
  if (action === 'shift.publish') {
    const data = z
        .object({ id: identifier, version, idempotencyKey })
        .strict()
        .parse(raw),
      prior = await previous(ctx, 'schedule.' + action, data);
    if (prior) return prior;
    const old = await scoped(ctx, shifts, data.id);
    definition.parse(JSON.parse(old.definitionJson));
    if (old.status !== 'draft' || old.version !== data.version)
      throw new HrError('Schedule changed. Refresh and try again.', 409);
    const [active] = await db()
      .select()
      .from(shifts)
      .where(
        and(
          eq(shifts.companyId, ctx.companyId),
          eq(shifts.code, old.code),
          eq(shifts.isCurrent, true)
        )
      );
    return persist(
      ctx,
      action,
      data,
      { id: old.id },
      (q) => [
        claim(ctx, shifts, old.id, data.version, eq(shifts.status, 'draft')),
        guard(
          ctx,
          active
            ? sql`exists(select 1 from ${shifts} where ${shifts.id}=${active.id} and ${shifts.isCurrent}=1)`
            : sql`not exists(select 1 from ${shifts} where ${shifts.companyId}=${ctx.companyId} and ${shifts.code}=${old.code} and ${shifts.isCurrent}=1)`
        ),
        q
          .update(shifts)
          .set({ isCurrent: false })
          .where(
            and(
              eq(shifts.companyId, ctx.companyId),
              eq(shifts.code, old.code),
              eq(shifts.isCurrent, true)
            )
          ),
        q
          .update(shifts)
          .set({
            status: 'published',
            isCurrent: true,
            version: old.version + 1,
            updatedAt: Date.now(),
          })
          .where(eq(shifts.id, old.id)),
      ],
      { after: { revision: old.revision, status: 'published' } }
    );
  }
  if (
    !['assignment.save', 'assignment.replace', 'assignment.cancel'].includes(
      action
    )
  )
    throw new HrError('Unknown scheduling action.');
  const data =
    action === 'assignment.save'
      ? z
          .object({
            personId: identifier,
            shiftId: identifier,
            startOn: date,
            endOn: date,
            idempotencyKey,
          })
          .strict()
          .parse(raw)
      : action === 'assignment.replace'
        ? z
            .object({
              id: identifier,
              version,
              shiftId: identifier,
              reason: z.string().trim().min(1).max(1000),
              idempotencyKey,
            })
            .strict()
            .parse(raw)
        : z
            .object({
              id: identifier,
              version,
              reason: z.string().trim().min(1).max(1000),
              idempotencyKey,
            })
            .strict()
            .parse(raw);
  const prior = await previous(ctx, 'schedule.' + action, data);
  if (prior) return prior;
  const old =
    'id' in data ? await scoped(ctx, assignments, data.id) : undefined;
  if (
    old &&
    (old.status !== 'active' ||
      old.version !== ('version' in data ? data.version : undefined))
  )
    throw new HrError('Schedule changed. Refresh and try again.', 409);
  if (action === 'assignment.cancel') {
    const change = await prepareLegacyChange(ctx, old, null, null);
    return persist(
      ctx,
      action,
      data,
      { id: old.id },
      (q) => [
        ...change.steps(q),
        claim(
          ctx,
          assignments,
          old.id,
          old.version,
          eq(assignments.status, 'active')
        ),
        q
          .update(assignments)
          .set({
            status: 'cancelled',
            reason: 'reason' in data ? data.reason : '',
            version: old.version + 1,
            updatedAt: Date.now(),
          })
          .where(eq(assignments.id, old.id)),
      ],
      { personId: old.personId, before: old, after: { status: 'cancelled' } }
    );
  }
  const startOn = 'startOn' in data ? data.startOn : old.startOn,
    endOn = 'endOn' in data ? data.endOn : old.endOn,
    personId = 'personId' in data ? data.personId : old.personId;
  if (
    startOn > endOn ||
    (Date.parse(endOn) - Date.parse(startOn)) / 86400000 >= 366
  )
    throw new HrError('Schedule assignment must cover 1 to 366 days.');
  const p = await person(ctx, personId),
    shift = await scoped(ctx, shifts, 'shiftId' in data ? data.shiftId : '');
  const def = definition.parse(JSON.parse(shift.definitionJson));
  if (p.status !== 'active')
    throw new HrError('Employee profile is inactive.', 403);
  // A superseded revision stays 'published' so existing assignments keep their frozen
  // definition, but new or replacement assignments must use the current revision.
  if (
    shift.status !== 'published' ||
    !shift.isCurrent ||
    !def.enabled ||
    startOn < def.validFrom ||
    (def.validUntil && endOn > def.validUntil)
  )
    throw new HrError(
      'Select an enabled published shift covering the assignment dates.'
    );
  const id = getUuid(),
    at = Date.now();
  const values = {
    id,
    companyId: ctx.companyId,
    personId,
    shiftId: shift.id,
    startOn,
    endOn,
    replacesId: old?.id ?? null,
    originPlanItemId: null,
    reason: 'reason' in data ? data.reason : '',
    createdBy: ctx.userId,
    createdAt: at,
    updatedAt: at,
    status: 'active',
    version: 1,
  };
  const change = await prepareLegacyChange(ctx, old ?? null, values, shift);
  return persist(
    ctx,
    action,
    data,
    { id },
    (q) => [
      ...change.steps(q),
      old
        ? claim(
            ctx,
            assignments,
            old.id,
            old.version,
            eq(assignments.status, 'active')
          )
        : false,
      claim(
        ctx,
        shifts,
        shift.id,
        shift.version,
        and(eq(shifts.status, 'published'), eq(shifts.isCurrent, true))!
      ),
      guard(
        ctx,
        sql`exists(select 1 from ${hrPerson} where ${hrPerson.id}=${p.id} and ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.version}=${p.version} and ${hrPerson.status}='active')`
      ),
      old
        ? q
            .update(assignments)
            .set({
              status: 'replaced',
              version: old.version + 1,
              updatedAt: at,
            })
            .where(eq(assignments.id, old.id))
        : false,
      q.insert(assignments).values(values),
    ],
    { personId, before: old, after: { id, shiftId: shift.id, startOn, endOn } }
  );
}
