import { and, eq, or, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrAttendanceAttachment,
  hrAttendanceCorrection,
  hrAttendanceEvent,
  hrAttendanceEventOutcome,
} from '@/config/db/hr-attendance-schema';
import {
  hrAssignment,
  hrCompany,
  hrMembership,
  hrPerson,
  hrSite,
} from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { current } from '../leave-management/shared';

export type AttendanceScope = { date: string; siteId: string | null };
export const attendanceManager = (ctx: HrContext) =>
  ctx.permissions.includes('attendance.manage');
export const attendanceOwn = (ctx: HrContext, personId: string) =>
  ctx.personId === personId && ctx.permissions.includes('self.read');
export function attendanceScopeCondition(
  ctx: HrContext,
  person: SQL,
  date: SQL,
  site?: SQL
): SQL {
  return attendanceManager(ctx)
    ? sql`1`
    : or(
        ctx.personId && ctx.permissions.includes('self.read')
          ? sql`${person}=${ctx.personId}`
          : sql`0`,
        ctx.role === 'foreman' && ctx.permissions.includes('attendance.review')
          ? sql`exists(select 1 from ${hrAssignment} a where a.company_id=${ctx.companyId} and a.person_id=${person} and a.foreman_user_id=${ctx.userId} and a.start_on<=${date} and (a.end_on is null or a.end_on>=${date}) ${site ? sql`and a.site_id=${site}` : sql``})`
          : sql`0`
      )!;
}
export function attendancePersonGuard(
  ctx: HrContext,
  personId: string,
  businessDate: string,
  siteId?: string | null
): AtomicStep {
  return guard({
    table: hrCompany,
    column: 'name',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists(select 1 from ${hrPerson} p where p.id=${personId} and p.company_id=${ctx.companyId}) ${siteId ? sql`and exists(select 1 from ${hrSite} s where s.id=${siteId} and s.company_id=${ctx.companyId})` : sql``} and (${attendanceScopeCondition(ctx, sql`${personId}`, sql`${businessDate}`, siteId ? sql`${siteId}` : undefined)})`,
    message: 'Attendance scope changed. Refresh and try again.',
  });
}
export async function attendancePersonScope(
  ctx: HrContext,
  personId: string,
  businessDate: string,
  siteId?: string | null
): Promise<void> {
  await current(ctx);
  const [p] = await db()
    .select({ id: hrPerson.id })
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.id, personId),
        attendanceScopeCondition(
          ctx,
          sql`${hrPerson.id}`,
          sql`${businessDate}`,
          siteId ? sql`${siteId}` : undefined
        )
      )
    )
    .limit(1);
  if (!p)
    throw new HrError(
      'Attendance record is not available in your current scope.',
      403
    );
}
/** Authorize the complete date/site set without one query per raw event.
 * The JSON relation is bounded in chunks; no permission or missing-person check
 * is removed, and writers still use attendancePersonGuard inside atomic().
 */
export async function assertAttendanceScopes(
  ctx: HrContext,
  personId: string,
  scopes: AttendanceScope[]
): Promise<void> {
  const unique = [
    ...new Map(scopes.map((s) => [`${s.date}:${s.siteId ?? ''}`, s])).values(),
  ];
  if (unique.length > 20000) throw new HrError('Invalid attendance scope.');
  // Match current(ctx)'s membership/role/binding checks in the same SELECT as
  // the complete scope predicate; never cache authorization between requests.
  const member = sql`exists(select 1 from ${hrMembership} m where m.id=${ctx.membershipId} and m.company_id=${ctx.companyId} and m.user_id=${ctx.userId} and m.active=1 and m.role=${ctx.role} and ${ctx.personId === undefined ? sql`0` : sql`m.person_id is ${ctx.personId}`})`;
  for (let offset = 0; offset < Math.max(1, unique.length); offset += 256) {
    const payload = JSON.stringify(unique.slice(offset, offset + 256));
    const [allowed] = await db()
      .select({ id: hrPerson.id })
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.id, personId),
          eq(hrPerson.companyId, ctx.companyId),
          member,
          sql`not exists(select 1 from json_each(${payload}) attendance_scope where not (case when json_extract(attendance_scope.value,'$.siteId') is null then ${attendanceScopeCondition(ctx, sql`${hrPerson.id}`, sql`json_extract(attendance_scope.value,'$.date')`)} else ${attendanceScopeCondition(ctx, sql`${hrPerson.id}`, sql`json_extract(attendance_scope.value,'$.date')`, sql`json_extract(attendance_scope.value,'$.siteId')`)} end))`
        )
      )
      .limit(1);
    if (!allowed)
      throw new HrError(
        'Attendance record is not available in your current scope.',
        403
      );
  }
}
export async function attendanceScopes(
  ctx: HrContext,
  personId: string,
  scopes: AttendanceScope[]
): Promise<AtomicStep[]> {
  const unique = [
    ...new Map(scopes.map((s) => [`${s.date}:${s.siteId ?? ''}`, s])).values(),
  ];
  if (!unique.length || unique.length > 100)
    throw new HrError('Invalid attendance scope.');
  await assertAttendanceScopes(ctx, personId, unique);
  return unique.map((s) =>
    attendancePersonGuard(ctx, personId, s.date, s.siteId)
  );
}
export async function attendanceAttachmentScope(
  ctx: HrContext,
  row: typeof hrAttendanceAttachment.$inferSelect
): Promise<AtomicStep[]> {
  await current(ctx);
  if (row.companyId !== ctx.companyId)
    throw new HrError('Permission denied.', 403);
  if (!row.eventId && !row.correctionId) {
    if (row.uploadedBy !== ctx.userId)
      throw new HrError('Permission denied.', 403);
    await attendancePersonScope(ctx, row.personId, row.businessDate);
    return [attendancePersonGuard(ctx, row.personId, row.businessDate)];
  }
  if (row.correctionId) {
    const [c] = await db()
      .select()
      .from(hrAttendanceCorrection)
      .where(
        and(
          eq(hrAttendanceCorrection.companyId, ctx.companyId),
          eq(hrAttendanceCorrection.id, row.correctionId),
          eq(hrAttendanceCorrection.personId, row.personId)
        )
      )
      .limit(1);
    if (!c)
      throw new HrError('Attendance evidence parent is unavailable.', 404);
    const scopes = JSON.parse(c.scopeJson) as AttendanceScope[];
    return [
      ...(await attendanceScopes(ctx, row.personId, scopes)),
      guard({
        table: hrCompany,
        column: 'name',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists(select 1 from ${hrAttendanceCorrection} where ${hrAttendanceCorrection.id}=${c.id} and ${hrAttendanceCorrection.companyId}=${ctx.companyId} and ${hrAttendanceCorrection.version}=${c.version} and ${hrAttendanceCorrection.scopeJson}=${c.scopeJson})`,
        message: 'Attendance correction changed. Refresh and try again.',
      }),
    ];
  }
  const [r] = await db()
    .select({ event: hrAttendanceEvent, outcome: hrAttendanceEventOutcome })
    .from(hrAttendanceEvent)
    .innerJoin(
      hrAttendanceEventOutcome,
      eq(hrAttendanceEventOutcome.eventId, hrAttendanceEvent.id)
    )
    .where(
      and(
        eq(hrAttendanceEvent.companyId, ctx.companyId),
        eq(hrAttendanceEvent.id, row.eventId!),
        eq(hrAttendanceEvent.personId, row.personId)
      )
    )
    .limit(1);
  if (!r) throw new HrError('Attendance evidence parent is unavailable.', 404);
  const scopes: AttendanceScope[] = [
    { date: r.event.businessDate, siteId: r.event.siteId },
  ];
  if (r.outcome.effectiveAt !== null)
    scopes.push({
      date: new Intl.DateTimeFormat('en-CA', {
        timeZone: r.event.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(r.outcome.effectiveAt),
      siteId: r.outcome.effectiveSiteId,
    });
  // An attachment ID must not provide a narrower authorization path than the
  // complete session view, including the middle day of a 36-hour interval.
  const group = await db()
    .select({ event: hrAttendanceEvent, outcome: hrAttendanceEventOutcome })
    .from(hrAttendanceEvent)
    .innerJoin(
      hrAttendanceEventOutcome,
      eq(hrAttendanceEventOutcome.eventId, hrAttendanceEvent.id)
    )
    .where(
      and(
        eq(hrAttendanceEvent.companyId, ctx.companyId),
        eq(hrAttendanceEvent.personId, row.personId),
        eq(hrAttendanceEvent.clientSessionId, r.event.clientSessionId)
      )
    )
    .limit(10001);
  if (group.length > 10000)
    throw new HrError('Select a narrower attendance period.');
  const times = group.map(
    (item: typeof r) => item.outcome.effectiveAt ?? item.event.receivedAt
  );
  const minimum = Math.min(...times),
    maximum = Math.max(...times);
  if (
    maximum - minimum > 36 * 3600000 &&
    !attendanceManager(ctx) &&
    !attendanceOwn(ctx, row.personId)
  )
    throw new HrError(
      'Attendance record is not available in your current scope.',
      403
    );
  const localDate = (value: number) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: r.event.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(value);
  for (const item of group) {
    scopes.push(
      { date: item.event.businessDate, siteId: item.event.siteId },
      {
        date: localDate(item.outcome.effectiveAt ?? item.event.receivedAt),
        siteId: item.outcome.effectiveSiteId,
      }
    );
  }
  if (maximum - minimum <= 36 * 3600000)
    for (const siteId of new Set<string>(
      group.flatMap((item: typeof r) => [
        item.event.siteId,
        item.outcome.effectiveSiteId,
      ])
    ))
      for (
        let day = localDate(minimum);
        day <= localDate(Math.max(minimum, maximum - 1));
        day = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10)
      )
        scopes.push({ date: day, siteId });
  const source = JSON.stringify(
    group.map((item: typeof r) => ({
      id: item.event.id,
      version: item.outcome.version,
    }))
  );
  return [
    ...(await attendanceScopes(ctx, row.personId, scopes)),
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`(select count(*) from ${hrAttendanceEvent} e inner join ${hrAttendanceEventOutcome} o on o.event_id=e.id where e.company_id=${ctx.companyId} and e.person_id=${row.personId} and e.client_session_id=${r.event.clientSessionId})=${group.length} and not exists(select 1 from ${hrAttendanceEvent} e inner join ${hrAttendanceEventOutcome} o on o.event_id=e.id where e.company_id=${ctx.companyId} and e.person_id=${row.personId} and e.client_session_id=${r.event.clientSessionId} and not exists(select 1 from json_each(${source}) x where json_extract(x.value,'$.id')=e.id and json_extract(x.value,'$.version')=o.version))`,
      message: 'Attendance evidence changed. Refresh and try again.',
    }),
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`exists(select 1 from ${hrAttendanceEventOutcome} where ${hrAttendanceEventOutcome.id}=${r.outcome.id} and ${hrAttendanceEventOutcome.version}=${r.outcome.version})`,
      message: 'Attendance evidence changed. Refresh and try again.',
    }),
  ];
}
