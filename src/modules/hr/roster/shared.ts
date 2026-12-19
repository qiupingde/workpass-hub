import { createHash } from 'node:crypto';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrAuditLog, hrPerson } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import {
  hrScheduleDayControl as controls,
  hrSchedulePlanItem as items,
  hrScheduleTeamMember as members,
  hrSchedulePlan as plans,
  hrScheduleTeam as teams,
} from '@/config/db/hr-roster-schema';
import type { RosterMutationResult } from '@/config/hr/roster';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { auditLogValues, HrError, permissionGuard } from '../core';
import { companyGuard } from '../leave-management/shared';
import { stable } from '../operations/write';
import {
  addDay,
  canManage,
  current,
  date,
  dayScope,
  definition,
  manager,
  rangeScope,
  reader,
} from '../scheduling/shared';

export {
  controls,
  plans,
  items,
  teams,
  members,
  addDay,
  canManage,
  current,
  date,
  dayScope,
  definition,
  manager,
  rangeScope,
  reader,
};
export type Plan = typeof plans.$inferSelect;
export type Item = typeof items.$inferSelect;
export const limits = {
  maxPeople: 1000,
  maxPersonDays: 5000,
  maxRangeDays: 366,
  maxPageSize: 50,
  previewPageSize: 100,
  maxItemUpdates: 50,
  maxSearchBytes: 160,
};
export const id = z.string().min(1).max(100),
  version = z.number().int().positive(),
  key = z.string().min(8).max(120),
  reason = z.string().trim().min(1).max(1000);
export const name = z.string().trim().min(1).max(120);
export const search = z
  .string()
  .trim()
  .refine((v) => Buffer.byteLength(v, 'utf8') <= limits.maxSearchBytes)
  .default('');
export const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export const sourceKind = z.enum(['day_override', 'person', 'team', 'site']);
export const dayPattern = z
  .object({
    dayType: z.enum(['work', 'rest', 'non_work']),
    startMinute: z.number().int().min(0).max(1439).nullable(),
    endMinute: z.number().int().min(1).max(2880).nullable(),
    breaks: z
      .array(
        z
          .object({
            startMinute: z.number().int().min(0).max(2879),
            endMinute: z.number().int().min(1).max(2880),
          })
          .strict()
      )
      .max(8),
  })
  .strict()
  .refine((d) =>
    d.startMinute === null || d.endMinute === null
      ? d.startMinute === null &&
        d.endMinute === null &&
        d.dayType !== 'work' &&
        !d.breaks.length
      : d.endMinute > d.startMinute &&
        d.endMinute - d.startMinute <= 1440 &&
        d.breaks.every(
          (b) =>
            b.endMinute > b.startMinute &&
            b.startMinute >= d.startMinute! &&
            b.endMinute <= d.endMinute!
        )
  );
export const target = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('shift'),
      shiftId: id,
      dayRuleOverride: dayPattern.nullable().optional(),
    })
    .strict(),
  z.object({ kind: z.literal('unassigned') }).strict(),
]);
export const sourceRef = z
  .object({ recordType: z.enum(['assignment', 'plan_item']), id, version })
  .strict();
export const selection = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('explicit'),
      personIds: z
        .array(id)
        .min(1)
        .max(1000)
        .refine((v) => new Set(v).size === v.length),
    })
    .strict(),
  z
    .object({
      mode: z.literal('all_matching'),
      search,
      excludedPersonIds: z.array(id).max(1000).default([]),
    })
    .strict(),
]);
export const exclusions = z
  .object({
    dates: z.array(date).max(366),
    weekdays: z.array(z.number().int().min(1).max(7)).max(7),
    locked: z.boolean(),
  })
  .strict();
export const identity = z.object({ id, version, idempotencyKey: key }).strict();
export const changed = 'Roster changed. Refresh and preview again.';
export const hash = (v: unknown) =>
  createHash('sha256').update(stable(v)).digest('hex');
export const guard = (ctx: HrContext, condition: SQL, message = changed) =>
  companyGuard(ctx, condition, message);
export const claim = (
  ctx: HrContext,
  table: any,
  row: { id: string; version: number }
) =>
  guard(
    ctx,
    sql`exists(select 1 from ${table} where ${table.companyId}=${ctx.companyId} and ${table.id}=${row.id} and ${table.version}=${row.version})`
  );
export function dates(start: string, end: string) {
  const a: string[] = [];
  for (let d = start; d <= end; d = addDay(d)) a.push(d);
  return a;
}
export function checkRange(start: string, end: string) {
  if (
    start > end ||
    (Date.parse(end) - Date.parse(start)) / 86400000 >= limits.maxRangeDays
  )
    throw new HrError('Roster range must cover 1 to 366 days.');
}
export const weekday = (d: string) =>
  new Date(d + 'T00:00:00Z').getUTCDay() || 7;
export async function load(ctx: HrContext, planId: string) {
  await manager(ctx);
  const [p]: Plan[] = await db()
    .select()
    .from(plans)
    .where(
      and(eq(plans.companyId, ctx.companyId), eq(plans.id, id.parse(planId)))
    );
  if (!p) throw new HrError('Roster plan not found.', 404);
  return p;
}
export function editable(p: Plan, v: number) {
  if (p.originPlanningRunId)
    throw new HrError('This roster plan is managed by its planning run.', 409);
  if (p.status !== 'draft' || p.version !== v) throw new HrError(changed, 409);
}
export async function planItems(ctx: HrContext, p: Plan): Promise<Item[]> {
  return db()
    .select()
    .from(items)
    .where(and(eq(items.companyId, ctx.companyId), eq(items.planId, p.id)))
    .orderBy(items.ordinal);
}
export async function previous(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>
): Promise<RosterMutationResult | undefined> {
  await manager(ctx);
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, String(data.idempotencyKey))
      )
    );
  if (!r) return;
  if (
    r.actorId !== ctx.userId ||
    r.action !== 'roster.' + action ||
    r.fingerprint !== stable(data)
  )
    throw new HrError(
      'Idempotency key was already used with a different request.',
      409
    );
  return { ...JSON.parse(r.resultJson), replayed: true };
}
export async function persist(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: RosterMutationResult,
  build: (q: any) => AtomicStep[],
  personId?: string
) {
  const prior = await previous(ctx, action, data);
  if (prior) return prior;
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: String(data.idempotencyKey),
        action: 'roster.' + action,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'roster',
          entityId: result.id,
          personId,
          action: 'roster.' + action,
          sensitivity: 'schedule',
          after: { id: result.id, version: result.version },
        })
      ),
    ]);
  } catch (e) {
    const replay = await previous(ctx, action, data);
    if (replay) return replay;
    throw e;
  }
  return result;
}
export async function receipt(ctx: HrContext, requestKey: unknown) {
  await manager(ctx);
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.actorId, ctx.userId),
        eq(hrOperationReceipt.requestKey, key.parse(requestKey)),
        sql`${hrOperationReceipt.action} like 'roster.%'`
      )
    );
  if (!r) throw new HrError('Roster receipt not found.', 404);
  return { ...JSON.parse(r.resultJson), replayed: true };
}
export async function currentPerson(ctx: HrContext, personId: string) {
  const [p]: Array<typeof hrPerson.$inferSelect> = await db()
    .select()
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, personId))
    );
  if (!p) throw new HrError('Record not found in this company', 404);
  return p;
}
