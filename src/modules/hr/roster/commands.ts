import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  hrScheduleAssignment as assignments,
  hrScheduleShift,
} from '@/config/db/hr-scheduling-schema';
import type { RosterSourceRef } from '@/config/hr/roster';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import { cellKey, itemTarget, sourceGuards, touchDays } from './data';
import { eligibilityGuards } from './eligibility';
import { preparePlan, type ItemPreview } from './preview';
import { protectionGuards } from './protection';
import {
  claim,
  controls,
  currentPerson,
  date,
  editable,
  guard,
  hash,
  id,
  identity,
  items,
  key,
  limits,
  load,
  manager,
  name,
  persist,
  planItems,
  plans,
  previous,
  reason,
  sourceRef,
  target,
  version,
} from './shared';

export async function editPlan(ctx: HrContext, raw: unknown) {
  const data = identity
      .extend({
        name: name.optional(),
        template: target.optional(),
        reason: reason.optional(),
        items: z
          .array(
            z
              .object({
                id,
                version,
                override: target.nullable().optional(),
                excluded: z.boolean().optional(),
                isDayOverride: z.boolean().optional(),
                reason: z.string().trim().max(1000).optional(),
                replacementSources: z.array(sourceRef).max(8).optional(),
              })
              .strict()
          )
          .max(limits.maxItemUpdates)
          .optional(),
      })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'plan.update', data);
  if (prior) return prior;
  const p = await load(ctx, data.id);
  editable(p, data.version);
  const rows = await planItems(ctx, p),
    changes = data.items ?? [];
  if (new Set(changes.map((i) => i.id)).size !== changes.length)
    throw new HrError('Duplicate roster item updates are not allowed.');
  for (const change of changes) {
    const old = rows.find((i) => i.id === change.id);
    if (!old || old.version !== change.version)
      throw new HrError('Roster changed. Refresh and preview again.', 409);
    if (
      p.kind === 'withdraw' &&
      (change.override !== undefined ||
        change.isDayOverride !== undefined ||
        change.replacementSources !== undefined)
    )
      throw new HrError('Withdrawal source references cannot be edited.');
  }
  if (p.kind === 'withdraw' && data.template)
    throw new HrError('Withdrawal source references cannot be edited.');
  const at = Date.now();
  return persist(
    ctx,
    'plan.update',
    data,
    { id: p.id, version: p.version + 1 },
    (q) => [
      claim(ctx, plans, p),
      q
        .update(plans)
        .set({
          name: data.name ?? p.name,
          reason: data.reason ?? p.reason,
          templateJson: data.template
            ? JSON.stringify(data.template)
            : p.templateJson,
          version: p.version + 1,
          inputRevision: p.inputRevision + 1,
          previewCursor: 0,
          manifestHash: null,
          updatedAt: at,
        })
        .where(eq(plans.id, p.id)),
      data.template
        ? q
            .update(items)
            .set({
              targetJson: JSON.stringify(data.template),
              version: sql`${items.version}+1`,
              validationRevision: 0,
              previewJson: 'null',
              updatedAt: at,
            })
            .where(
              and(eq(items.companyId, ctx.companyId), eq(items.planId, p.id))
            )
        : false,
      ...changes.map((c) => {
        const old = rows.find((i) => i.id === c.id)!;
        return q
          .update(items)
          .set({
            overrideJson:
              c.override !== undefined
                ? JSON.stringify(c.override)
                : old.overrideJson,
            excluded: c.excluded ?? old.excluded,
            exclusionReason:
              c.excluded === false
                ? null
                : c.excluded === true
                  ? 'excluded_manual'
                  : old.exclusionReason,
            isDayOverride: c.isDayOverride ?? old.isDayOverride,
            reason: c.reason ?? old.reason,
            replacementsJson: c.replacementSources
              ? JSON.stringify(c.replacementSources)
              : old.replacementsJson,
            version: old.version + (data.template ? 2 : 1),
            validationRevision: 0,
            previewJson: 'null',
            updatedAt: at,
          })
          .where(eq(items.id, c.id));
      }),
    ]
  );
}
export async function previewPlan(ctx: HrContext, raw: unknown) {
  const data = identity
      .extend({ restart: z.boolean().optional() })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'plan.preview', data);
  if (prior) return prior;
  const p = await load(ctx, data.id);
  editable(p, data.version);
  const rows = await planItems(ctx, p),
    start = data.restart ? 0 : p.previewCursor;
  if (start >= rows.length && !data.restart)
    throw new HrError(
      'The roster preview is complete. Restart to refresh changed sources.'
    );
  const page = rows.slice(start, start + limits.previewPageSize),
    people = new Set(page.map((i) => i.personId)),
    prepared = await preparePlan(
      ctx,
      p,
      rows.filter((i) => people.has(i.personId))
    ),
    cursor = start + page.length;
  const hashes = rows.map((i) => {
    const fresh = prepared.previews.get(i.id);
    return page.some((v) => v.id === i.id) && fresh
      ? fresh.fingerprint
      : i.validationRevision === p.inputRevision && i.previewJson !== 'null'
        ? (JSON.parse(i.previewJson) as ItemPreview).fingerprint
        : null;
  });
  const manifest =
    cursor === rows.length && hashes.every(Boolean)
      ? hash({ planId: p.id, inputRevision: p.inputRevision, items: hashes })
      : null;
  return persist(
    ctx,
    'plan.preview',
    data,
    { id: p.id, version: p.version + 1 },
    (q) => [
      claim(ctx, plans, p),
      ...sourceGuards(ctx, [...prepared.roster.cells.values()]),
      data.restart
        ? q
            .update(items)
            .set({ validationRevision: 0, previewJson: 'null' })
            .where(
              and(eq(items.companyId, ctx.companyId), eq(items.planId, p.id))
            )
        : false,
      ...page.map((i) =>
        q
          .update(items)
          .set({
            previewJson: JSON.stringify(prepared.previews.get(i.id)),
            validationRevision: p.inputRevision,
          })
          .where(eq(items.id, i.id))
      ),
      q
        .update(plans)
        .set({
          version: p.version + 1,
          previewCursor: cursor,
          manifestHash: manifest,
          updatedAt: Date.now(),
        })
        .where(eq(plans.id, p.id)),
    ]
  );
}
export async function publishPlan(ctx: HrContext, raw: unknown) {
  const data = identity
      .extend({ manifestHash: z.string().regex(/^[a-f0-9]{64}$/) })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'plan.publish', data);
  if (prior) return prior;
  const publication = await prepareRosterPublication(ctx, data);
  return persist(
    ctx,
    'plan.publish',
    data,
    { id: publication.plan.id, version: publication.plan.version + 1 },
    publication.build
  );
}
/** Prepared only: callers compose its builder into one business atomic batch. */
export async function prepareRosterPublication(
  ctx: HrContext,
  data: { id: string; version: number; manifestHash: string },
  options: { planningRunId?: string } = {}
) {
  const p = await load(ctx, data.id);
  if (
    options.planningRunId &&
    p.originPlanningRunId === options.planningRunId
  ) {
    if (p.status !== 'draft' || p.version !== data.version)
      throw new HrError('Roster changed. Refresh and preview again.', 409);
  } else editable(p, data.version);
  if (p.previewCursor !== p.itemCount || p.manifestHash !== data.manifestHash)
    throw new HrError(
      'Complete and refresh the whole roster preview before publishing.',
      409
    );
  const rows = await planItems(ctx, p),
    included = rows.filter((i) => !i.excluded);
  if (!included.length)
    throw new HrError(
      'A roster plan with no changes cannot be published.',
      409
    );
  const prepared = await preparePlan(ctx, p, rows),
    previews = rows.map((i) => prepared.previews.get(i.id)!);
  const expected = hash({
    planId: p.id,
    inputRevision: p.inputRevision,
    items: previews.map((pv) => pv.fingerprint),
  });
  if (expected !== data.manifestHash)
    throw new HrError('Roster changed. Refresh and preview again.', 409);
  const firstError = previews
    .flatMap((pv) => pv.issues)
    .find((i) => i.severity === 'error');
  if (firstError) throw new HrError(firstError.message, 409);
  if (!previews.some((pv) => pv.changed))
    throw new HrError(
      'A roster plan with no changes cannot be published.',
      409
    );
  const replacements = included.flatMap((item) =>
      (JSON.parse(item.replacementsJson) as RosterSourceRef[]).map((ref) => ({
        id: ref.id,
        version: ref.version,
        newId: item.id,
      }))
    ),
    at = Date.now(),
    effective = sql`case when ${items.overrideJson}='null' then ${items.targetJson} else ${items.overrideJson} end`,
    includedWhere = and(
      eq(items.companyId, ctx.companyId),
      eq(items.planId, p.id),
      eq(items.excluded, false)
    )!;
  return {
    plan: p,
    rows,
    build: (q: any) => {
      const replacing = [];
      for (let n = 0; n < replacements.length; n += 100) {
        const json = JSON.stringify(replacements.slice(n, n + 100));
        replacing.push(
          q
            .update(assignments)
            .set({
              status: p.kind === 'withdraw' ? 'cancelled' : 'replaced',
              version: sql`${assignments.version}+1`,
              updatedAt: at,
            })
            .where(
              and(
                eq(assignments.companyId, ctx.companyId),
                sql`${assignments.originPlanItemId} in(select json_extract(value,'$.id') from json_each(${json}))`
              )
            )
        );
        replacing.push(
          q
            .update(items)
            .set({
              lifecycle: p.kind === 'withdraw' ? 'withdrawn' : 'replaced',
              version: sql`${items.version}+1`,
              replacedByItemId: sql`(select json_extract(value,'$.newId') from json_each(${json}) where json_extract(value,'$.id')=${items.id})`,
              updatedAt: at,
            })
            .where(
              and(
                eq(items.companyId, ctx.companyId),
                sql`${items.id} in(select json_extract(value,'$.id') from json_each(${json}))`
              )
            )
        );
      }
      return [
        claim(ctx, plans, p),
        ...sourceGuards(ctx, [...prepared.roster.cells.values()]),
        ...(p.kind === 'withdraw'
          ? []
          : eligibilityGuards(ctx, prepared.e, included)),
        ...prepared.shifts.map((s) => claim(ctx, hrScheduleShift, s)),
        ...protectionGuards(ctx, prepared.affected),
        ...replacing,
        p.kind === 'withdraw'
          ? false
          : q.insert(assignments).select(
              q
                .select({
                  id: items.plannedAssignmentId,
                  companyId: items.companyId,
                  personId: items.personId,
                  shiftId: sql`json_extract(${effective},'$.shiftId')`,
                  startOn: items.businessDate,
                  endOn: items.businessDate,
                  status: sql`'active'`,
                  version: sql`1`,
                  replacesId: sql`null`,
                  originPlanItemId: items.id,
                  reason: items.reason,
                  createdBy: sql`${ctx.userId}`,
                  createdAt: sql`${at}`,
                  updatedAt: sql`${at}`,
                })
                .from(items)
                .where(
                  and(
                    includedWhere,
                    sql`json_extract(${effective},'$.kind')='shift'`
                  )
                )
            ),
        q
          .update(items)
          .set({
            lifecycle: p.kind === 'withdraw' ? 'withdrawn' : 'active',
            assignmentId:
              p.kind === 'withdraw'
                ? null
                : sql`case when json_extract(${effective},'$.kind')='shift' then ${items.plannedAssignmentId} else null end`,
            version: sql`${items.version}+1`,
            updatedAt: at,
          })
          .where(includedWhere),
        ...touchDays(q, ctx, included, at),
        q
          .update(plans)
          .set({
            status: 'published',
            version: p.version + 1,
            publishedAt: at,
            publishedBy: ctx.userId,
            updatedAt: at,
          })
          .where(eq(plans.id, p.id)),
      ];
    },
  };
}
export async function cancelPlan(ctx: HrContext, raw: unknown) {
  const data = identity.extend({ reason }).strict().parse(raw),
    prior = await previous(ctx, 'plan.cancel', data);
  if (prior) return prior;
  const p = await load(ctx, data.id);
  editable(p, data.version);
  return persist(
    ctx,
    'plan.cancel',
    data,
    { id: p.id, version: p.version + 1 },
    (q) => [
      claim(ctx, plans, p),
      q
        .update(plans)
        .set({
          status: 'cancelled',
          reason: data.reason,
          version: p.version + 1,
          updatedAt: Date.now(),
        })
        .where(eq(plans.id, p.id)),
    ]
  );
}
export async function dayLock(ctx: HrContext, action: string, raw: unknown) {
  await manager(ctx);
  const data = z
      .object({
        personId: id,
        businessDate: date,
        version: z.number().int().min(0),
        reason,
        idempotencyKey: key,
      })
      .strict()
      .parse(raw),
    prior = await previous(ctx, action, data);
  if (prior) return prior;
  await currentPerson(ctx, data.personId);
  const [old]: Array<typeof controls.$inferSelect> = await db()
    .select()
    .from(controls)
    .where(
      and(
        eq(controls.companyId, ctx.companyId),
        eq(controls.personId, data.personId),
        eq(controls.businessDate, data.businessDate)
      )
    );
  if ((old?.version ?? 0) !== data.version)
    throw new HrError('Roster changed. Refresh and preview again.', 409);
  const recordId = old?.id ?? getUuid(),
    locked = action === 'day.lock';
  if ((old?.locked ?? false) === locked)
    throw new HrError('Roster lock already has this state.', 409);
  return persist(
    ctx,
    action,
    data,
    { id: recordId, version: data.version + 1 },
    (q) => [
      old
        ? claim(ctx, controls, old)
        : guard(
            ctx,
            sql`not exists(select 1 from ${controls} where ${controls.companyId}=${ctx.companyId} and ${controls.personId}=${data.personId} and ${controls.businessDate}=${data.businessDate})`
          ),
      old
        ? q
            .update(controls)
            .set({
              locked,
              reason: data.reason,
              version: old.version + 1,
              updatedBy: ctx.userId,
              updatedAt: Date.now(),
            })
            .where(eq(controls.id, old.id))
        : q.insert(controls).values({
            id: recordId,
            companyId: ctx.companyId,
            personId: data.personId,
            businessDate: data.businessDate,
            version: 1,
            locked,
            reason: data.reason,
            updatedBy: ctx.userId,
            updatedAt: Date.now(),
          }),
    ],
    data.personId
  );
}
