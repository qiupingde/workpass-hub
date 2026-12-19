import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard, type AtomicStep } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';
import {
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError } from './core';
import { isolatedRosterIntegrationEnabled } from './leave-management/roster-integration-gate';
import { rosterSnapshotMatchesSegments } from './leave-management/roster-snapshot';

export const LEAVE_ATTENDANCE_CONFLICT =
  'Approved attendance overlaps this leave. Void or correct the conflicting attendance before approval.';
export const ATTENDANCE_LEAVE_CONFLICT =
  'Approved leave overlaps this attendance or its time segments need review. Contact HR before approving attendance.';
export const LEAVE_SEGMENTS_INCONSISTENT =
  'Leave time segments are incomplete or inconsistent. Contact HR to review the request.';

export type AttendanceInterval = Pick<
  typeof hrTimesheet.$inferSelect,
  'personId' | 'date' | 'startTime' | 'endTime' | 'normalMinutes' | 'otMinutes'
>;

/** Positive work without a known interval occupies the day for conflict review.
 * Break placement is unknown: never assume that a break coincides with leave.
 * Adjacent, non-overlapping half-open intervals remain valid.
 */
function segmentOverlaps(start: SQL, end: SQL): SQL {
  return sql`(${start} is null or ${end} is null or (
    ${hrLeaveSegment.startMinute} < (cast(substr(${end}, 1, 2) as integer) * 60 + cast(substr(${end}, 4, 2) as integer))
    and ${hrLeaveSegment.endMinute} > (cast(substr(${start}, 1, 2) as integer) * 60 + cast(substr(${start}, 4, 2) as integer))
  ))`;
}

export function inconsistentManagedSegments(
  companyId: string,
  requestId: SQL
): SQL {
  return sql`exists (
      select 1 from ${hrLeaveManagedRequest}
      where ${hrLeaveManagedRequest.companyId} = ${companyId}
        and ${hrLeaveManagedRequest.requestId} = ${requestId}
        and (
          ${hrLeaveManagedRequest.calculationMode} is not 'fixed'
          or exists (
            select 1 from ${hrLeaveSegment}
            where ${hrLeaveSegment.requestId} = ${requestId}
              and ${hrLeaveSegment.companyId} <> ${companyId}
          )
          or ${hrLeaveManagedRequest.durationMinutes} <> coalesce((
            select sum(${hrLeaveSegment.chargeMinutes}) from ${hrLeaveSegment}
            where ${hrLeaveSegment.companyId} = ${companyId}
              and ${hrLeaveSegment.requestId} = ${requestId}
          ), 0)
          or exists (
            select 1 from ${hrLeaveSegment}
            where ${hrLeaveSegment.companyId} = ${companyId}
              and ${hrLeaveSegment.requestId} = ${requestId}
              and (length(${hrLeaveSegment.date}) <> 10
                or date(${hrLeaveSegment.date}, '+0 days') is not ${hrLeaveSegment.date}
                or ${hrLeaveSegment.startMinute} < 0
                or ${hrLeaveSegment.endMinute} > 1440
                or ${hrLeaveSegment.startMinute} >= ${hrLeaveSegment.endMinute}
                or ${hrLeaveSegment.chargeMinutes} <> ${hrLeaveSegment.endMinute} - ${hrLeaveSegment.startMinute})
          )
          or exists (
            select 1 from ${hrLeaveSegment} s1
            join ${hrLeaveSegment} s2 on s2.company_id = s1.company_id
              and s2.request_id = s1.request_id and s2.date = s1.date
              and s2.id > s1.id
              and s1.start_minute < s2.end_minute and s1.end_minute > s2.start_minute
            where s1.company_id = ${companyId} and s1.request_id = ${requestId}
          )
        )
    )`;
}
function coversDate(
  companyId: string,
  date: SQL,
  start: SQL,
  end: SQL,
  verifiedRosterIds: string[] = []
): SQL {
  const verified = JSON.stringify(
    isolatedRosterIntegrationEnabled() ||
      process.env.HR_ATTENDANCE_ROSTER_ENABLED === 'true'
      ? verifiedRosterIds
      : []
  );
  const untrustedSegments = sql`(not exists (
    select 1 from ${hrLeaveManagedRequest}
    where ${hrLeaveManagedRequest.companyId} = ${companyId}
      and ${hrLeaveManagedRequest.requestId} = ${hrLeaveRequest.id}
  ) or (${inconsistentManagedSegments(companyId, sql`${hrLeaveRequest.id}`)} and not exists(select 1 from json_each(${verified}) v where v.value=${hrLeaveRequest.id})))`;
  return sql`(
    (${untrustedSegments} and (
      (${hrLeaveRequest.startOn} <= ${date} and ${hrLeaveRequest.endOn} >= ${date})
      or exists (select 1 from ${hrLeaveSegment}
        where ${hrLeaveSegment.companyId} = ${companyId}
          and ${hrLeaveSegment.requestId} = ${hrLeaveRequest.id}
          and ${hrLeaveSegment.date} = ${date})
    ))
    or exists (
      select 1 from ${hrLeaveSegment}
      where ${hrLeaveSegment.companyId} = ${companyId}
        and ${hrLeaveSegment.requestId} = ${hrLeaveRequest.id}
        and ${hrLeaveSegment.date} = ${date}
        and ${hrLeaveSegment.chargeMinutes} > 0
        and ${segmentOverlaps(start, end)}
    )
  )`;
}

export function conflictingLeave(
  ctx: HrContext,
  time: AttendanceInterval,
  verifiedRosterIds: string[] = []
): SQL {
  if (time.normalMinutes + time.otMinutes <= 0) return sql`0`;
  return conflictingLeaveValues(
    ctx,
    sql`${time.personId}`,
    sql`${time.date}`,
    sql`${time.startTime}`,
    sql`${time.endTime}`,
    verifiedRosterIds
  );
}

/** Same overlap predicate for a bounded set of validated positive-work inputs. */
export function conflictingLeaveValues(
  ctx: HrContext,
  personId: SQL,
  date: SQL,
  start: SQL,
  end: SQL,
  verifiedRosterIds: string[] = []
): SQL {
  return and(
    eq(hrLeaveRequest.companyId, ctx.companyId),
    sql`${hrLeaveRequest.personId}=${personId}`,
    eq(hrLeaveRequest.status, 'approved'),
    coversDate(ctx.companyId, date, start, end, verifiedRosterIds)
  )!;
}

export function conflictingAttendance(ctx: HrContext, requestId: string): SQL {
  return and(
    eq(hrTimesheet.companyId, ctx.companyId),
    eq(hrTimesheet.status, 'approved'),
    sql`${hrTimesheet.normalMinutes} + ${hrTimesheet.otMinutes} > 0`,
    sql`exists (
      select 1 from ${hrLeaveRequest}
      where ${hrLeaveRequest.companyId} = ${ctx.companyId}
        and ${hrLeaveRequest.id} = ${requestId}
        and ${hrLeaveRequest.personId} = ${hrTimesheet.personId}
        and ${coversDate(ctx.companyId, sql`${hrTimesheet.date}`, sql`${hrTimesheet.startTime}`, sql`${hrTimesheet.endTime}`)}
    )`
  )!;
}

export async function assertTimeLeaveClear(
  ctx: HrContext,
  time: AttendanceInterval,
  verifiedRosterIds: string[] = []
) {
  const [conflict] = await db()
    .select({ id: hrLeaveRequest.id })
    .from(hrLeaveRequest)
    .where(conflictingLeave(ctx, time, verifiedRosterIds))
    .limit(1);
  if (conflict) throw new HrError(ATTENDANCE_LEAVE_CONFLICT, 409);
}

export function timeLeaveApprovalGuard(
  ctx: HrContext,
  time: AttendanceInterval,
  verifiedRosterIds: string[] = []
): AtomicStep {
  return guard({
    table: hrCompany,
    column: 'currency',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`not exists (select 1 from ${hrLeaveRequest} where ${conflictingLeave(ctx, time, verifiedRosterIds)})`,
    message: ATTENDANCE_LEAVE_CONFLICT,
  });
}

export async function assertLeaveAttendanceClear(
  ctx: HrContext,
  requestId: string,
  isolatedRosterSnapshot?: string
) {
  if (isolatedRosterSnapshot && !isolatedRosterIntegrationEnabled())
    throw new HrError(LEAVE_SEGMENTS_INCONSISTENT, 409);
  const [invalid] = await db()
    .select({ id: hrCompany.id })
    .from(hrCompany)
    .where(
      and(
        eq(hrCompany.id, ctx.companyId),
        sql`${inconsistentManagedSegments(ctx.companyId, sql`${requestId}`)} ${isolatedRosterSnapshot ? sql`and not ${rosterSnapshotMatchesSegments(ctx.companyId, requestId, isolatedRosterSnapshot)}` : sql``}`
      )
    )
    .limit(1);
  if (invalid) throw new HrError(LEAVE_SEGMENTS_INCONSISTENT, 409);
  const [conflict] = await db()
    .select({ id: hrTimesheet.id })
    .from(hrTimesheet)
    .where(conflictingAttendance(ctx, requestId))
    .limit(1);
  if (conflict) throw new HrError(LEAVE_ATTENDANCE_CONFLICT, 409);
}

/** Recheck the exact managed-segment invariants inside the approval batch. */
export function leaveSegmentsApprovalGuard(
  ctx: HrContext,
  requestId: string,
  frozen?: Array<{
    date: string;
    startMinute: number;
    endMinute: number;
    chargeMinutes: number;
  }>
): AtomicStep {
  const captured = frozen ? JSON.stringify(frozen) : undefined;
  return guard({
    table: hrCompany,
    // Distinct NOT NULL column so D1 can attribute this guard separately from
    // payroll and entitlement guards, which use hr_company.uen.
    column: 'cpfNumber',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`not ${inconsistentManagedSegments(ctx.companyId, sql`${requestId}`)} ${captured ? sql`and (select count(*) from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id=${requestId})=json_array_length(${captured}) and not exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id=${requestId} and not exists(select 1 from json_each(${captured}) j where json_extract(j.value,'$.date')=s.date and json_extract(j.value,'$.startMinute')=s.start_minute and json_extract(j.value,'$.endMinute')=s.end_minute and json_extract(j.value,'$.chargeMinutes')=s.charge_minutes))` : sql``}`,
    message: LEAVE_SEGMENTS_INCONSISTENT,
  });
}

/** Must precede the final approval write in the same atomic transaction. Both
 * directions guard the same company row, so a racing approval cannot bypass a
 * read-only preflight. This does not remove or rewrite original face punches.
 */
export function leaveAttendanceApprovalGuard(
  ctx: HrContext,
  requestId: string
): AtomicStep {
  return guard({
    table: hrCompany,
    column: 'currency',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`not exists (select 1 from ${hrTimesheet} where ${conflictingAttendance(ctx, requestId)})`,
    message: LEAVE_ATTENDANCE_CONFLICT,
  });
}
