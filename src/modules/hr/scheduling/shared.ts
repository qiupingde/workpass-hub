import { and, eq, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import {
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrPerson,
} from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { ScheduleShiftVersion } from '@/config/hr/scheduling';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditLogValues,
  HrError,
  permissionGuard,
} from '../core';
import {
  companyGuard,
  current,
  idempotencyKey,
  identifier,
  previous,
  scoped,
  version,
} from '../leave-management/shared';
import { stable } from '../operations/write';

export { current, previous, scoped, identifier, idempotencyKey, version };
export const date = z.iso
  .date()
  .refine((v) => v >= '2000-01-01' && v <= '2199-12-31');
export const interval = z
  .object({
    startMinute: z.number().int().min(0).max(2879),
    endMinute: z.number().int().min(1).max(2880),
  })
  .strict()
  .refine((v) => v.endMinute > v.startMinute);
const rounding = z
  .object({
    minimumMinutes: z.number().int().min(0).max(1440),
    roundingMinutes: z.union([
      z.literal(1),
      z.literal(5),
      z.literal(10),
      z.literal(15),
      z.literal(30),
      z.literal(60),
    ]),
    rounding: z.enum(['floor', 'ceil', 'nearest']),
  })
  .strict();
const dayRule = z
  .object({
    weekday: z.number().int().min(1).max(7),
    dayType: z.enum(['work', 'rest', 'non_work']),
    startMinute: z.number().int().min(0).max(1439).nullable(),
    endMinute: z.number().int().min(1).max(2880).nullable(),
    breaks: z.array(interval).max(8),
  })
  .strict()
  .refine((d) => {
    if (d.startMinute === null || d.endMinute === null)
      return (
        d.startMinute === null &&
        d.endMinute === null &&
        d.dayType !== 'work' &&
        !d.breaks.length
      );
    return (
      d.endMinute > d.startMinute &&
      d.endMinute - d.startMinute <= 1440 &&
      d.breaks.every(
        (b) => b.startMinute >= d.startMinute! && b.endMinute <= d.endMinute!
      )
    );
  });
export const definition = z
  .object({
    code: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/),
    name: z.string().trim().min(1).max(100),
    enabled: z.boolean(),
    validFrom: date,
    validUntil: date.nullable(),
    days: z.array(dayRule).length(7),
    earlyOvertime: rounding,
    lateOvertime: rounding,
    restDay: rounding,
    publicHoliday: rounding,
    lateGraceMinutes: z.number().int().min(0).max(240),
    earlyLeaveGraceMinutes: z.number().int().min(0).max(240),
    graceMode: z.literal('anomaly_only'),
    maxWorkMinutes: z.number().int().min(1).max(2880).nullable(),
    breakDeduction: z
      .enum(['fixed_plus_actual', 'actual_when_recorded'])
      .optional(),
  })
  .strict()
  .refine(
    (d) =>
      new Set(d.days.map((v) => v.weekday)).size === 7 &&
      (!d.validUntil || d.validUntil >= d.validFrom)
  );
export const previewInput = z
  .object({
    personId: identifier.optional(),
    businessDate: date,
    observed: z.array(interval).max(16),
    actualBreaks: z.array(interval).max(16),
    earlyOvertimeConfirmed: z.boolean(),
    lateOvertimeConfirmed: z.boolean(),
  })
  .strict();
export const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  id: identifier.optional(),
  search: z.string().trim().max(100).default(''),
});
export const canManage = (ctx: HrContext) =>
  ctx.permissions.includes('schedule.manage');
export function canRead(ctx: HrContext) {
  return (
    canManage(ctx) ||
    ctx.role === 'foreman' ||
    !!(ctx.personId && ctx.permissions.includes('self.read'))
  );
}
export async function reader(ctx: HrContext) {
  await current(ctx);
  if (!canRead(ctx))
    throw new HrError('Schedule access is not permitted.', 403);
}
export async function manager(ctx: HrContext) {
  await current(ctx);
  assertPermission(ctx, 'schedule.manage');
}
export const changedMessage = 'Schedule changed. Refresh and try again.';
export const guard = (ctx: HrContext, condition: SQL) =>
  companyGuard(ctx, condition, changedMessage);
export const claim = (
  ctx: HrContext,
  t: any,
  id: string,
  v: number,
  extra: SQL = sql`1`
) =>
  guard(
    ctx,
    sql`exists(select 1 from ${t} where ${t.companyId}=${ctx.companyId} and ${t.id}=${id} and ${t.version}=${v} and ${extra})`
  );
export function dayScope(ctx: HrContext, person: SQL, dateValue: SQL): SQL {
  return canManage(ctx)
    ? sql`1`
    : or(
        ctx.personId && ctx.permissions.includes('self.read')
          ? sql`${person}=${ctx.personId}`
          : sql`0`,
        ctx.role === 'foreman'
          ? sql`exists(select 1 from ${hrAssignment} where ${hrAssignment.companyId}=${ctx.companyId} and ${hrAssignment.personId}=${person} and ${hrAssignment.foremanUserId}=${ctx.userId} and ${hrAssignment.startOn}<=${dateValue} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn}>=${dateValue}))`
          : sql`0`
      )!;
}
export function rangeScope(
  ctx: HrContext,
  person: SQL,
  start: SQL,
  end: SQL
): SQL {
  return canManage(ctx)
    ? sql`1`
    : sql`not exists(with recursive schedule_days(d) as(select ${start} union all select date(d,'+1 day') from schedule_days where d<${end}) select 1 from schedule_days where not (${dayScope(ctx, person, sql`schedule_days.d`)}))`;
}
export async function person(
  ctx: HrContext,
  id?: string,
  at?: string,
  through?: string
) {
  const personId = identifier.parse(id ?? ctx.personId ?? '');
  const [p] = await db()
    .select()
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.id, personId),
        at
          ? through
            ? rangeScope(ctx, sql`${hrPerson.id}`, sql`${at}`, sql`${through}`)
            : dayScope(ctx, sql`${hrPerson.id}`, sql`${at}`)
          : undefined
      )
    );
  if (!p) throw new HrError('Record not found in this company', 404);
  return p as typeof hrPerson.$inferSelect;
}
export const addDay = (d: string, n = 1) =>
  new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
export function monthBounds(raw: unknown) {
  const m = z
    .string()
    .regex(/^(20|21)\d{2}-(0[1-9]|1[0-2])$/)
    .parse(raw);
  return {
    month: m,
    start: m + '-01',
    end: new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0))
      .toISOString()
      .slice(0, 10),
  };
}
export const shiftDto = (r: any): ScheduleShiftVersion => ({
  id: r.id,
  key: r.key,
  revision: r.revision,
  version: r.version,
  status: r.status,
  isCurrent: r.isCurrent,
  definition: JSON.parse(r.definitionJson),
});
export async function persist(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: { id: string },
  build: (q: any) => AtomicStep[],
  audit: { before?: unknown; after?: unknown; personId?: string } = {}
) {
  const fullAction = 'schedule.' + action,
    prior = await previous(ctx, fullAction, data);
  if (prior) return prior;
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: String(data.idempotencyKey),
        action: fullAction,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'scheduling',
          entityId: result.id,
          action: fullAction,
          reason: String(data.reason ?? ''),
          sensitivity: 'schedule',
          ...audit,
        })
      ),
    ]);
  } catch (e) {
    const replay = await previous(ctx, fullAction, data);
    if (replay) return replay;
    throw e;
  }
  return result;
}
