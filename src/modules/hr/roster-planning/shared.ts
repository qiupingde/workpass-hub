import { and, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import {
  hrPlanningProfile as profiles,
  hrPlanningQualification as qualifications,
  hrPlanningRun as runs,
  hrPlanningSkill as skills,
} from '@/config/db/hr-roster-planning-schema';
import {
  ROSTER_PLANNING_LIMITS as limits,
  type PlanningMutationResult,
  type PlanningProfileDefinition,
} from '@/config/hr/roster-planning';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { auditLogValues, HrError, permissionGuard } from '../core';
import { companyGuard } from '../leave-management/shared';
import { stable } from '../operations/write';
import {
  dates,
  hash,
  id,
  key,
  name,
  paging,
  reason,
  search,
  version,
} from '../roster/shared';
import {
  addDay,
  canManage,
  current,
  date,
  manager,
  reader,
} from '../scheduling/shared';

export {
  skills,
  qualifications,
  profiles,
  runs,
  current,
  manager,
  reader,
  canManage,
  date,
  addDay,
  hash,
  id,
  key,
  version,
  name,
  reason,
  paging,
  search,
  dates,
  limits,
};
export type SkillRow = typeof skills.$inferSelect;
export type QualificationRow = typeof qualifications.$inferSelect;
export type ProfileRow = typeof profiles.$inferSelect;
export type RunRow = typeof runs.$inferSelect;
export const changed =
  'Planning sources changed. Refresh and generate the suggestion again.';
export const guard = (ctx: HrContext, condition: SQL, message = changed) =>
  companyGuard(ctx, condition, message);
export const claim = (
  ctx: HrContext,
  table: any,
  row: { id: string; version: number },
  extra: SQL = sql`1`
) =>
  guard(
    ctx,
    sql`exists(select 1 from ${table} where ${table.companyId}=${ctx.companyId} and ${table.id}=${row.id} and ${table.version}=${row.version} and ${extra})`
  );
export const identity = z.object({ id, version, idempotencyKey: key });
export const profileDefinition: z.ZodType<PlanningProfileDefinition> = z
  .object({
    minRestMinutes: z.number().int().min(0).max(10080),
    maxConsecutiveDays: z.number().int().min(1).max(31).nullable(),
    maxNetMinutesPerDay: z.number().int().min(0).max(1440).nullable(),
    maxNetMinutesPerWeek: z.number().int().min(0).max(10080).nullable(),
    maxNetMinutesPerMonth: z.number().int().min(0).max(44640).nullable(),
    weekStartsOn: z.number().int().min(0).max(6),
    applicabilityNote: z.string().trim().max(4000),
  })
  .strict();
export const demandInput = z
  .object({
    id,
    businessDate: date,
    siteId: id,
    shiftId: id,
    requiredSkillIds: z
      .array(id)
      .max(limits.maxRequiredSkills)
      .refine((v) => new Set(v).size === v.length),
    headcount: z.number().int().min(1).max(limits.maxPeople),
  })
  .strict();
export const demandsInput = z
  .array(demandInput)
  .min(1)
  .max(limits.maxDemands)
  .refine(
    (v) =>
      new Set(v.map((d) => d.id)).size === v.length &&
      v.reduce((sum, d) => sum + d.headcount, 0) <= limits.maxSlots
  );
export function checkRange(start: string, end: string) {
  date.parse(start);
  date.parse(end);
  if (
    start > end ||
    (Date.parse(end) - Date.parse(start)) / 86400000 >= limits.maxRangeDays
  )
    throw new HrError('Planning range must cover 1 to 31 days.');
}
export function boundedJson(value: unknown): string {
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json, 'utf8') > 1900000)
    throw new HrError(
      'Planning data exceeds the supported size. Reduce the problem size.'
    );
  return json;
}
export async function loadRun(ctx: HrContext, rawId: unknown): Promise<RunRow> {
  await manager(ctx);
  const [r]: RunRow[] = await db()
    .select()
    .from(runs)
    .where(
      and(eq(runs.companyId, ctx.companyId), eq(runs.id, id.parse(rawId)))
    );
  if (!r) throw new HrError('Planning run not found.', 404);
  return r;
}
export function editableRun(r: RunRow, v: number) {
  if (r.version !== v || r.status === 'published' || r.status === 'cancelled')
    throw new HrError(changed, 409);
}
export async function previous(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>
): Promise<PlanningMutationResult | undefined> {
  await manager(ctx);
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, key.parse(data.idempotencyKey))
      )
    );
  if (!r) return;
  if (
    r.actorId !== ctx.userId ||
    r.action !== 'planning.' + action ||
    r.fingerprint !== stable(data)
  )
    throw new HrError(
      'Idempotency key was already used with a different request.',
      409
    );
  return JSON.parse(r.resultJson);
}
export async function persist(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: PlanningMutationResult,
  build: (q: any) => AtomicStep[]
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
        action: 'planning.' + action,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'roster_planning',
          entityId: result.id,
          action: 'planning.' + action,
          sensitivity: 'schedule',
          reason: typeof data.reason === 'string' ? data.reason : '',
          after: {
            id: result.id,
            version: result.version,
            outcome: result.outcome,
          },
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
export async function receipt(ctx: HrContext, rawKey: unknown) {
  await manager(ctx);
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.actorId, ctx.userId),
        eq(hrOperationReceipt.requestKey, key.parse(rawKey)),
        sql`substr(${hrOperationReceipt.action},1,9)='planning.'`
      )
    );
  if (!r) throw new HrError('Planning receipt not found.', 404);
  return JSON.parse(r.resultJson) as PlanningMutationResult;
}
