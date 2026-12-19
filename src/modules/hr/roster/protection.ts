import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrAttendanceTimesheetLink } from '@/config/db/hr-attendance-schema';
import {
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { hrPayroll, hrTimesheet } from '@/config/db/hr-operations-schema';
import type { RosterIssue } from '@/config/hr/roster';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { payrollRowProtectsRange } from '../payroll-windows/protection';
import { timesheetReadCondition } from '../time-access';
import { cellKey, resolveCell, type SourceCell } from './data';
import { addDay, guard } from './shared';

export interface AffectedDate {
  personId: string;
  businessDate: string;
}
export function affectedDates(
  before: SourceCell,
  after: SourceCell
): AffectedDate[] {
  const all = [before.businessDate];
  for (const cell of [before, after]) {
    const r = resolveCell(cell);
    for (const candidate of r.highest)
      if ((candidate.rule?.endMinute ?? 0) > 1440)
        all.push(addDay(cell.businessDate));
  }
  return [...new Set(all)].map((businessDate) => ({
    personId: before.personId,
    businessDate,
  }));
}
// Future non-fixed leave is not yet enabled. If such evidence appears after a
// later migration, fail closed on both its business and known actual dates.
function rosterLeaveProtected(
  ctx: HrContext,
  person: ReturnType<typeof sql>,
  date: ReturnType<typeof sql>
) {
  return sql`exists(select 1 from ${hrLeaveRequest} l
    where l.company_id=${ctx.companyId} and l.person_id=${person} and l.status in ('pending','approved')
      and (exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=l.id and m.calculation_mode<>'fixed')
        or exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id=l.id and s.business_date is not null))
      and ((l.start_on<=${date} and l.end_on>=${date})
        or exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id=l.id and (s.date=${date} or s.business_date=${date}))))`;
}
export const protectionTexts = {
  roster_leave_protected:
    'A pending or approved schedule-based leave protects this roster date. Resolve the leave before changing the schedule.',
  payroll_frozen:
    'Approved payroll protects this roster date. Resolve payroll before changing the schedule.',
  attendance_adopted:
    'Submitted or approved time protects this roster date. Resolve the time record before changing the schedule.',
  attendance_draft:
    'An attendance-derived time draft protects this roster date. Void or resolve the draft before changing the schedule.',
  manual_draft:
    'A manual time draft exists. Changing the schedule will not change its minutes.',
} as const;
export async function protections(ctx: HrContext, affected: AffectedDate[]) {
  const unique = [
    ...new Map(
      affected.map((c) => [cellKey(c.personId, c.businessDate), c])
    ).values(),
  ];
  if (!unique.length) return new Map<string, RosterIssue[]>();
  const payload = JSON.stringify(
      unique.map((c) => ({ p: c.personId, d: c.businessDate }))
    ),
    timeCondition = sql`exists(select 1 from json_each(${payload}) d where json_extract(d.value,'$.p')=${hrTimesheet.personId} and json_extract(d.value,'$.d')=${hrTimesheet.date})`,
    protectedDate = payrollRowProtectsRange(
      ctx,
      sql`json_extract(d.value,'$.p')`,
      sql`json_extract(d.value,'$.d')`,
      sql`json_extract(d.value,'$.d')`
    ),
    payrollCondition = sql`exists(select 1 from json_each(${payload}) d where ${protectedDate})`;
  const [times, payrolls, leaveDates]: [
    Array<{
      id: string;
      personId: string;
      date: string;
      status: string;
      derived: number;
      visible: number;
    }>,
    Array<{ id: string; personId: string; protectedDates: string }>,
    Array<{ personId: string; protectedDates: string }>,
  ] = await Promise.all([
    db()
      .select({
        id: hrTimesheet.id,
        personId: hrTimesheet.personId,
        date: hrTimesheet.date,
        status: hrTimesheet.status,
        derived: sql<number>`case when exists(select 1 from ${hrAttendanceTimesheetLink} where ${hrAttendanceTimesheetLink.companyId}=${ctx.companyId} and ${hrAttendanceTimesheetLink.timesheetId}=${hrTimesheet.id}) then 1 else 0 end`,
        visible: sql<number>`case when ${timesheetReadCondition(ctx)} then 1 else 0 end`,
      })
      .from(hrTimesheet)
      .where(
        and(
          eq(hrTimesheet.companyId, ctx.companyId),
          sql`${hrTimesheet.status}<>'void'`,
          timeCondition
        )
      ),
    db()
      .select({
        id: hrPayroll.id,
        personId: hrPayroll.personId,
        protectedDates: sql<string>`(select coalesce(json_group_array(json_extract(d.value,'$.d')),'[]') from json_each(${payload}) d where ${protectedDate})`,
      })
      .from(hrPayroll)
      .where(
        and(
          eq(hrPayroll.companyId, ctx.companyId),
          eq(hrPayroll.status, 'approved'),
          payrollCondition
        )
      ),
    db()
      .select({
        personId: hrLeaveRequest.personId,
        protectedDates: sql<string>`(select coalesce(json_group_array(json_extract(d.value,'$.d')),'[]') from json_each(${payload}) d where json_extract(d.value,'$.p')=${hrLeaveRequest.personId} and ${rosterLeaveProtected(ctx, sql`json_extract(d.value,'$.p')`, sql`json_extract(d.value,'$.d')`)})`,
      })
      .from(hrLeaveRequest)
      .where(
        and(
          eq(hrLeaveRequest.companyId, ctx.companyId),
          sql`exists(select 1 from json_each(${payload}) d where json_extract(d.value,'$.p')=${hrLeaveRequest.personId} and ${rosterLeaveProtected(ctx, sql`json_extract(d.value,'$.p')`, sql`json_extract(d.value,'$.d')`)})`
        )
      )
      .groupBy(hrLeaveRequest.personId),
  ]);
  const map = new Map<string, RosterIssue[]>();
  for (const c of unique) {
    const list: RosterIssue[] = [];
    for (const t of times.filter(
      (t) => t.personId === c.personId && t.date === c.businessDate
    )) {
      const code =
        t.status === 'submitted' || t.status === 'approved'
          ? 'attendance_adopted'
          : t.derived
            ? 'attendance_draft'
            : 'manual_draft';
      list.push({
        code,
        severity: code === 'manual_draft' ? 'warning' : 'error',
        message: protectionTexts[code],
        itemId: null,
        relatedRecord: {
          type: 'timesheet',
          id: t.id,
          canOpenRecord: !!t.visible,
        },
      });
    }
    if (
      leaveDates.some(
        (r) =>
          r.personId === c.personId &&
          JSON.parse(r.protectedDates).includes(c.businessDate)
      )
    )
      list.push({
        code: 'roster_leave_protected',
        severity: 'error',
        message: protectionTexts.roster_leave_protected,
        itemId: null,
      });
    for (const p of payrolls.filter(
      (p) =>
        p.personId === c.personId &&
        JSON.parse(p.protectedDates).includes(c.businessDate)
    ))
      list.push({
        code: 'payroll_frozen',
        severity: 'error',
        message: protectionTexts.payroll_frozen,
        itemId: null,
        relatedRecord: {
          type: 'payroll',
          id: p.id,
          canOpenRecord: ctx.permissions.includes('payroll.read'),
        },
      });
    map.set(cellKey(c.personId, c.businessDate), list);
  }
  return map;
}
export function protectionGuards(ctx: HrContext, affected: AffectedDate[]) {
  const unique = [
      ...new Map(
        affected.map((c) => [cellKey(c.personId, c.businessDate), c])
      ).values(),
    ],
    steps = [];
  for (let n = 0; n < unique.length; n += 100) {
    const payload = JSON.stringify(
      unique
        .slice(n, n + 100)
        .map((c) => ({ p: c.personId, d: c.businessDate }))
    );
    steps.push(
      guard(
        ctx,
        sql`not exists(select 1 from json_each(${payload}) d where exists(select 1 from ${hrPayroll} where ${payrollRowProtectsRange(ctx, sql`json_extract(d.value,'$.p')`, sql`json_extract(d.value,'$.d')`, sql`json_extract(d.value,'$.d')`)}) or ${rosterLeaveProtected(ctx, sql`json_extract(d.value,'$.p')`, sql`json_extract(d.value,'$.d')`)} or exists(select 1 from ${hrTimesheet} where ${hrTimesheet.companyId}=${ctx.companyId} and ${hrTimesheet.personId}=json_extract(d.value,'$.p') and ${hrTimesheet.date}=json_extract(d.value,'$.d') and ${hrTimesheet.status}<>'void' and (${hrTimesheet.status} in ('submitted','approved') or exists(select 1 from ${hrAttendanceTimesheetLink} where ${hrAttendanceTimesheetLink.companyId}=${ctx.companyId} and ${hrAttendanceTimesheetLink.timesheetId}=${hrTimesheet.id}))))`,
        'Adopted time, approved payroll, or schedule-based leave protects this roster date. Refresh and resolve the protected records.'
      )
    );
  }
  return steps;
}
export function assertUnprotected(map: Map<string, RosterIssue[]>) {
  const error = [...map.values()].flat().find((i) => i.severity === 'error');
  if (error) throw new HrError(error.message, 409);
}
