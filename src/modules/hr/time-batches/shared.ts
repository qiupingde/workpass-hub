import { createHash } from 'node:crypto';
import { noticeSessionGuard } from '@/server/hr/notice-session';
import { and, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import {
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrPerson,
  hrSite,
} from '@/config/db/hr-core-schema';
import {
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import {
  hrOperationReceipt,
  hrPayroll,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import {
  hrTimeBatch as batches,
  hrTimeBatchItem as items,
} from '@/config/db/hr-time-batch-schema';
import type {
  TimeBatchIssue,
  TimeBatchTemplate,
} from '@/config/hr/time-batches';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditLogValues,
  HrError,
  permissionGuard,
} from '../core';
import { conflictingLeaveValues } from '../leave-attendance';
import { prepareRosterOverlapProofs } from '../leave-management/overlap';
import { isolatedRosterIntegrationEnabled } from '../leave-management/roster-integration-gate';
import { companyGuard, current } from '../leave-management/shared';
import { TIME_PAYROLL_FROZEN } from '../operations/time-adoption';
import { assignmentCondition } from '../operations/time-scope';
import { stable } from '../operations/write';
import { setCondition } from '../payroll-settlement/shared';
import { payrollRowProtectsRange } from '../payroll-windows/protection';

// Only the HTTP adapter supplies a verified session; internal callers may omit it.
const sessionKey = Symbol('timeBatchSession');
export function withTimeBatchSession(
  ctx: HrContext,
  sessionId?: string
): HrContext {
  if (!sessionId) return ctx;
  const scoped: HrContext & { [sessionKey]?: string } = {
    ...ctx,
    [sessionKey]: sessionId,
  };
  return scoped;
}
export function sessionGuard(ctx: HrContext) {
  return noticeSessionGuard(
    ctx,
    (ctx as HrContext & { [sessionKey]?: string })[sessionKey]
  );
}

export { batches, items, current };
export type Batch = typeof batches.$inferSelect;
export type Item = typeof items.$inferSelect;
export type Time = typeof hrTimesheet.$inferSelect;
export const limits = {
  maxPeople: 1000,
  unitSize: 10,
  pageSize: 50,
  previewPageSize: 50,
  maxItemUpdates: 50,
};
export const id = z.string().min(1).max(100),
  version = z.number().int().positive(),
  key = z.string().min(8).max(120);
export const date = z.iso
  .date()
  .refine((d) => d >= '2000-01-01' && d <= '2199-12-31');
export const search = z.string().trim().max(100).default('');
export const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
const fields = {
  startTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable(),
  endTime: z
    .string()
    .regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/)
    .nullable(),
  breakMinutes: z.number().int().min(0).max(1440),
  normalMinutes: z.number().int().min(0).max(1440),
  otMinutes: z.number().int().min(0).max(1440),
  remark: z.string().trim().max(4000),
};
export const template = z.object(fields).strict();
export const override = template.partial().strict();
export const identity = z.object({ id, version, idempotencyKey: key }).strict();
export const hash = (v: unknown) =>
  createHash('sha256').update(stable(v)).digest('hex');
export const manager = (ctx: HrContext) =>
  ctx.role === 'admin' || ctx.role === 'hr';
export async function writer(ctx: HrContext) {
  await current(ctx);
  assertPermission(ctx, 'time.write');
}
export const changed = 'Time batch changed. Refresh and try again.';
export const guard = (ctx: HrContext, condition: SQL, message = changed) =>
  companyGuard(ctx, condition, message, 'name');
export const batchGuard = (ctx: HrContext, b: Batch) =>
  guard(
    ctx,
    sql`exists(select 1 from ${batches} where ${batches.id}=${b.id} and ${batches.companyId}=${ctx.companyId} and ${batches.version}=${b.version} and ${batches.status}='active')`
  );
export async function load(ctx: HrContext, batchId: string) {
  await writer(ctx);
  const [b]: Batch[] = await db()
    .select()
    .from(batches)
    .where(
      and(
        eq(batches.id, id.parse(batchId)),
        eq(batches.companyId, ctx.companyId)
      )
    );
  if (!b || (!manager(ctx) && b.createdBy !== ctx.userId))
    throw new HrError('Time batch not found.', 404);
  return b;
}
export function checkVersion(b: Batch, v: number) {
  if (b.status !== 'active' || b.version !== v) throw new HrError(changed, 409);
}
export function scopeCondition(
  ctx: HrContext,
  personId: SQL,
  siteId: string | SQL,
  d: string | SQL
) {
  return sql`exists(select 1 from ${hrPerson} where ${hrPerson.id}=${personId} and ${hrPerson.companyId}=${ctx.companyId}) and exists(select 1 from ${hrSite} where ${hrSite.id}=${siteId} and ${hrSite.companyId}=${ctx.companyId}) and exists(select 1 from ${hrAssignment} where ${hrAssignment.companyId}=${ctx.companyId} and ${hrAssignment.personId}=${personId} and ${hrAssignment.siteId}=${siteId} and ${hrAssignment.startOn}<=${d} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn}>=${d}) ${ctx.role === 'foreman' ? sql`and ${hrAssignment.foremanUserId}=${ctx.userId}` : sql``})`;
}
export interface Row {
  item: Item;
  person: { id: string; name: string; code: string } | null;
  target: Time | null;
  allowed: number;
  unitFrozen: number;
}
export function unitUnwritten(
  ctx: HrContext,
  batchId: string | SQL,
  ordinal: number | SQL
) {
  return sql`not exists(select 1 from hr_time_batch_item locked where locked.company_id=${ctx.companyId} and locked.batch_id=${batchId} and cast(locked.ordinal / ${limits.unitSize} as integer)=cast(${ordinal} / ${limits.unitSize} as integer) and locked.target_timesheet_id is not null)`;
}
export async function rows(
  ctx: HrContext,
  b: Batch,
  opts: { start?: number; end?: number; ids?: string[]; summary?: boolean } = {}
): Promise<Row[]> {
  return db()
    .select({
      item: {
        ...getTableColumns(items),
        ...(opts.summary ? { overrideJson: sql<string>`'{}'` } : {}),
      },
      person: {
        id: hrPerson.id,
        name: hrPerson.fullName,
        code: hrPerson.personnelCode,
      },
      target: {
        ...getTableColumns(hrTimesheet),
        ...(opts.summary ? { remark: sql<string>`''` } : {}),
      },
      allowed: sql<number>`case when ${scopeCondition(ctx, sql`${items.personId}`, b.siteId, b.date)} then 1 else 0 end`,
      unitFrozen: sql<number>`case when ${unitUnwritten(ctx, b.id, sql`${items.ordinal}`)} then 0 else 1 end`,
    })
    .from(items)
    .leftJoin(
      hrPerson,
      and(
        eq(hrPerson.id, items.personId),
        eq(hrPerson.companyId, ctx.companyId)
      )
    )
    .leftJoin(
      hrTimesheet,
      and(
        eq(hrTimesheet.id, items.targetTimesheetId),
        eq(hrTimesheet.companyId, ctx.companyId)
      )
    )
    .where(
      and(
        eq(items.companyId, ctx.companyId),
        eq(items.batchId, b.id),
        opts.start === undefined
          ? undefined
          : sql`${items.ordinal}>=${opts.start}`,
        opts.end === undefined ? undefined : sql`${items.ordinal}<${opts.end}`,
        opts.ids
          ? sql`${items.id} in (select value from json_each(${JSON.stringify(opts.ids)}))`
          : undefined
      )
    )
    .orderBy(items.ordinal);
}
export const unitId = (ordinal: number) =>
  `u${Math.floor(ordinal / limits.unitSize) + 1}`;
export function unitRows(all: Row[], u: string) {
  if (!/^u[1-9]\d{0,3}$/.test(u))
    throw new HrError('Time batch unit not found.', 404);
  const r = all.filter((x) => unitId(x.item.ordinal) === u);
  if (!r.length) throw new HrError('Time batch unit not found.', 404);
  return r;
}
export function effective(b: Batch, r: Row): TimeBatchTemplate | null {
  const base = JSON.parse(b.templateJson),
    o = JSON.parse(r.item.overrideJson);
  const p = template.safeParse({ ...base, ...o });
  return p.success ? p.data : null;
}
export function inputHash(b: Batch, r: Row[]) {
  return hash({
    id: b.id,
    revision: b.inputRevision,
    siteId: b.siteId,
    date: b.date,
    items: r.map((x) => ({
      id: x.item.id,
      version: x.item.version,
      excluded: x.item.excluded,
      targetId: x.item.targetTimesheetId,
      targetVersion: x.item.targetTimesheetVersion,
      stage: x.item.stage,
    })),
  });
}
export const issue = (
  code: string,
  message: string,
  severity: 'error' | 'warning' = 'error',
  retryable = true
): TimeBatchIssue => ({ code, message, severity, retryable });
export function validMinutes(v: TimeBatchTemplate) {
  if (v.normalMinutes + v.otMinutes > 1440) return false;
  if ((v.startTime === null) !== (v.endTime === null)) return false;
  if (v.startTime === null) return v.breakMinutes === 0;
  const m = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const span = m(v.endTime!) - m(v.startTime);
  return (
    span > 0 &&
    v.breakMinutes <= span &&
    v.normalMinutes + v.otMinutes === span - v.breakMinutes
  );
}
export async function validateRows(ctx: HrContext, b: Batch, all: Row[]) {
  // A verified exemption is only valid for the exact captured source. Also
  // bind the approved-source set to catch an approval arriving after preview.
  let rosterGuards: AtomicStep[] = [],
    verifiedRosterIds: string[] = [];
  if (
    isolatedRosterIntegrationEnabled() ||
    process.env.HR_ATTENDANCE_ROSTER_ENABLED === 'true'
  ) {
    const people = [
      ...new Set(
        all
          .filter((r) => r.allowed && !r.item.excluded)
          .map((r) => r.item.personId)
      ),
    ];
    const peopleJson = JSON.stringify(people);
    const where = sql`${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.status}='approved' and ${hrLeaveRequest.personId} in(select value from json_each(${peopleJson})) and exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${hrLeaveRequest.id} and m.calculation_mode='roster') and ((${hrLeaveRequest.startOn}<=${b.date} and ${hrLeaveRequest.endOn}>=${b.date}) or exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id=${hrLeaveRequest.id} and s.date=${b.date}))`;
    const captured: Array<typeof hrLeaveRequest.$inferSelect> = await db()
      .select()
      .from(hrLeaveRequest)
      .where(where)
      .orderBy(hrLeaveRequest.id)
      .limit(1001);
    if (captured.length > 1000)
      throw new HrError('Too many roster leave sources to verify.', 409);
    const proofPeople =
      captured.length <= 64
        ? [...new Set(captured.map((r) => r.personId))]
        : [];
    const proofGroups = await Promise.all(
      proofPeople.map((personId) =>
        prepareRosterOverlapProofs(
          ctx,
          personId,
          b.date,
          b.date,
          [
            {
              date: b.date,
              startMinute: 0,
              endMinute: 1440,
              chargeMinutes: 1440,
            },
          ],
          'attendance'
        )
      )
    );
    const proofs = proofGroups.flat();
    // Avoid oversized D1 batches. Without proof, leave remains a full-day warning.
    if (proofs.length <= 64) {
      verifiedRosterIds = proofs.map((p) => p.id);
      rosterGuards = proofs.map((p) => p.guard);
    }
    rosterGuards.push(
      guard(
        ctx,
        setCondition(hrLeaveRequest, where, captured, [
          'id',
          'personId',
          'version',
          'status',
        ])
      )
    );
  }
  const ids = JSON.stringify(all.map((r) => r.item.personId));
  const [times, frozen]: [Time[], { personId: string }[]] = await Promise.all([
    db()
      .select()
      .from(hrTimesheet)
      .where(
        and(
          eq(hrTimesheet.companyId, ctx.companyId),
          eq(hrTimesheet.date, b.date),
          sql`${hrTimesheet.personId} in (select value from json_each(${ids})) and ${hrTimesheet.status}<>'void'`
        )
      ),
    db()
      .select({ personId: hrPayroll.personId })
      .from(hrPayroll)
      .where(
        and(
          payrollRowProtectsRange(
            ctx,
            sql`${hrPayroll.personId}`,
            sql`${b.date}`,
            sql`${b.date}`
          ),
          sql`${hrPayroll.personId} in (select value from json_each(${ids}))`
        )
      ),
  ]);
  const frozenIds = new Set(frozen.map((r) => r.personId));
  const values = all.flatMap((r) => {
    const v = effective(b, r);
    return r.allowed &&
      !r.item.excluded &&
      v &&
      validMinutes(v) &&
      v.normalMinutes + v.otMinutes > 0
      ? [{ id: r.item.id, personId: r.item.personId, ...v }]
      : [];
  });
  const leaves: { id: string }[] = values.length
    ? await db()
        .select({ id: sql<string>`json_extract(v.value,'$.id')` })
        .from(sql`json_each(${JSON.stringify(values)}) v`)
        .where(
          sql`exists(select 1 from ${hrLeaveRequest} where ${conflictingLeaveValues(ctx, sql`json_extract(v.value,'$.personId')`, sql`${b.date}`, sql`json_extract(v.value,'$.startTime')`, sql`json_extract(v.value,'$.endTime')`, verifiedRosterIds)})`
        )
    : [];
  const leaveIds = new Set(leaves.map((v) => v.id)),
    result = new Map<string, TimeBatchIssue[]>();
  for (const r of all) {
    const out: TimeBatchIssue[] = [];
    result.set(r.item.id, out);
    if (r.item.excluded) continue;
    if (!r.allowed) {
      out.push(issue('unavailable', 'This batch item is no longer available.'));
      continue;
    }
    const v = effective(b, r);
    if (!v) {
      out.push(
        issue(
          'template_incomplete',
          'Complete the template or all item values before saving.'
        )
      );
      continue;
    }
    if (!validMinutes(v))
      out.push(
        issue(
          'time_values',
          'Work minutes must match a valid same-day interval and break.'
        )
      );
    if (frozenIds.has(r.item.personId))
      out.push(issue('payroll_frozen', TIME_PAYROLL_FROZEN));
    if (r.item.targetTimesheetId) {
      if (!r.target || r.target.version !== r.item.targetTimesheetVersion)
        out.push(
          issue(
            'target_changed',
            'Generated time changed. Refresh this unit before submitting.'
          )
        );
    } else {
      const existing = times.filter((t) => t.personId === r.item.personId);
      if (
        existing.some(
          (t) =>
            (t.siteId === b.siteId && (!t.startTime || !v.startTime)) ||
            (v.startTime &&
              t.startTime &&
              t.startTime < v.endTime! &&
              t.endTime! > v.startTime)
        )
      )
        out.push(
          issue(
            'time_overlap',
            'Existing time overlaps this entry or duplicates its daily total.'
          )
        );
      if (
        existing.reduce((n, t) => n + t.normalMinutes + t.otMinutes, 0) +
          v.normalMinutes +
          v.otMinutes >
        1440
      )
        out.push(
          issue(
            'daily_total',
            'Combined work time across sites cannot exceed 24 hours per day'
          )
        );
    }
    if (leaveIds.has(r.item.id))
      out.push(
        issue(
          'approved_leave',
          'Approved leave overlaps this time. Resolve the conflict before final approval.',
          'warning'
        )
      );
  }
  return Object.assign(result, { rosterGuards });
}
export async function previous(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>
) {
  const [r]: Array<typeof hrOperationReceipt.$inferSelect> = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, String(data.idempotencyKey))
      )
    );
  if (!r) return undefined;
  if (
    r.actorId !== ctx.userId ||
    r.action !== `timeBatch.${action}` ||
    r.fingerprint !== stable(data)
  )
    throw new HrError(
      'Idempotency key already used for a different request',
      409
    );
  const result = JSON.parse(r.resultJson);
  const b = await load(ctx, result.id);
  const scopeGuard = await safeReceipt(ctx, b, result);
  await atomic(() => [permissionGuard(ctx), sessionGuard(ctx), scopeGuard]);
  return result;
}
export async function safeReceipt(ctx: HrContext, b: Batch, result: any) {
  const referenced = [
    ...(Array.isArray(result.items) ? result.items : []),
    ...(Array.isArray(result.issues) ? result.issues : []),
  ];
  const ids: string[] = [
    ...new Set(referenced.map((i: { itemId: string }) => i.itemId)),
  ];
  if (ids.length) {
    const all = await rows(ctx, b, { ids, summary: true });
    if (all.length !== ids.length || all.some((r) => !r.allowed))
      throw new HrError(
        'Time batch receipt is outside your current scope.',
        403
      );
  }
  return guard(
    ctx,
    sql`exists(select 1 from ${batches} where ${batches.companyId}=${ctx.companyId} and ${batches.id}=${b.id} and ${batches.version}=${b.version} and ${batches.createdBy}=${b.createdBy}) and (select count(*) from ${items} where ${items.companyId}=${ctx.companyId} and ${items.batchId}=${b.id} and ${items.id} in (select value from json_each(${JSON.stringify(ids)})) and (${scopeCondition(ctx, sql`${items.personId}`, b.siteId, b.date)}))=${ids.length}`,
    'Time batch receipt is outside your current scope.'
  );
}
export async function persist<T extends { id: string }>(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: T,
  build: (q: any) => AtomicStep[]
) {
  const prior = await previous(ctx, action, data);
  if (prior) return prior as T;
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      sessionGuard(ctx),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: String(data.idempotencyKey),
        action: `timeBatch.${action}`,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'time_batch',
          entityId: result.id,
          action: `timeBatch.${action}`,
          sensitivity: 'time',
          after: { id: result.id },
        })
      ),
    ]);
  } catch (e) {
    const replay = await previous(ctx, action, data);
    if (replay) return replay as T;
    throw e;
  }
  return result;
}
