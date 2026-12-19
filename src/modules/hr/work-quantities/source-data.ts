import { and, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  hrAttendanceCalculation as calculations,
  hrAttendanceDay as days,
  hrAttendanceEvent as events,
  hrAttendanceTimesheetLink as links,
  hrAttendanceEventOutcome as outcomes,
} from '@/config/db/hr-attendance-schema';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrLeaveEntitlementAllocation,
  hrLeaveEntitlementEvent,
  hrLeaveRevocation,
} from '@/config/db/hr-leave-entitlement-schema';
import {
  hrLeaveApprovalTask,
  hrLeaveCalendar,
  hrLeaveLedger,
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import type { AttendanceCalculation } from '@/config/hr/attendance';
import type { LeaveCalendarDefinition } from '@/config/hr/leave-management';
import type { ScheduleLeaveInterval } from '@/config/hr/scheduling';
import type { HrContext } from '@/config/hr/types';
import type {
  WorkQuantityPolicyKind,
  WorkQuantitySources,
} from '@/config/hr/work-quantities';

import { savedCalculationDates } from '../attendance/calculation-history';
import { addDay, dataFingerprint, type EventRow } from '../attendance/shared';
import { loadPersonalCalendar } from '../holiday-observances/calendar';
import {
  inconsistentManagedSegments,
  LEAVE_SEGMENTS_INCONSISTENT,
} from '../leave-attendance';
import { readBatch } from '../read-batch';
import { loadRoster, sourceGuards } from '../roster/data';
import { personalScheduleCalendarDays } from '../scheduling/calendar-projection';
import { policyDto } from './policies';
import {
  calendarDates,
  CHANGED,
  hash,
  HrError,
  limits,
  periodInput,
  policyTable,
  date as quantityDate,
  quantityGuard,
  type PolicyRow,
} from './shared';
import {
  richSource,
  type CalculationRow,
  type LinkRow,
  type RichSourceActualSlice,
  type TimeRow,
} from './source-rich';

/** A missing managed row must not silently turn managed evidence into legacy
 * whole-day leave, including when the remaining evidence is outside the
 * quantity period. Qualify the outer ID inside SELECT projections. */
function untrustedQuantityLeave(companyId: string) {
  const requestId = sql.raw('"hr_leave_request"."id"');
  return sql`(${inconsistentManagedSegments(companyId, requestId)} or (
    not exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${companyId} and m.request_id=${requestId})
    and (exists(select 1 from ${hrLeaveSegment} s where s.company_id=${companyId} and s.request_id=${requestId})
      or exists(select 1 from ${hrLeaveApprovalTask} t where t.company_id=${companyId} and t.request_id=${requestId})
      or exists(select 1 from ${hrLeaveLedger} l where l.company_id=${companyId} and l.request_id=${requestId})
      or exists(select 1 from ${hrLeaveEntitlementAllocation} a where a.company_id=${companyId} and a.request_id=${requestId})
      or exists(select 1 from ${hrLeaveEntitlementEvent} e where e.company_id=${companyId} and e.request_id=${requestId})
      or exists(select 1 from ${hrLeaveRevocation} r where r.company_id=${companyId} and r.request_id=${requestId}))))`;
}

/** A selected inactive chain head is retained so expiry cannot resurrect an older version. */
export function policySelectionWhere(
  ctx: HrContext,
  kind: WorkQuantityPolicyKind,
  dateList: string[]
): SQL {
  const t = policyTable(kind);
  return sql`${t.companyId}=${ctx.companyId} and ${t.status}='published' and exists(select 1 from json_each(${JSON.stringify(dateList)}) d where ${t.effectiveFrom}<=d.value and not exists(select 1 from ${t} newer where newer.company_id=${ctx.companyId} and newer.policy_key=${t.policyKey} and newer.status='published' and newer.effective_from<=d.value and (newer.effective_from>${t.effectiveFrom} or (newer.effective_from=${t.effectiveFrom} and newer.revision>${t.revision}))))`;
}
function setCondition(
  t: any,
  where: SQL,
  rows: Array<{ id: string; version?: number }>,
  versioned = true
): SQL {
  const captured = JSON.stringify(
    rows.map((r) => ({
      id: r.id,
      ...(versioned ? { version: r.version } : {}),
    }))
  );
  return sql`(select count(*) from ${t} where ${where})=${rows.length} and not exists(select 1 from ${t} where ${where} and not exists(select 1 from json_each(${captured}) captured where json_extract(captured.value,'$.id')=${t.id} ${versioned ? sql`and json_extract(captured.value,'$.version')=${t.version}` : sql``}))`;
}
export async function loadQuantitySources(
  ctx: HrContext,
  raw: unknown,
  options: {
    includePreviousBusinessDay?: boolean;
    payrollUnion?: { startOn: string; endOn: string };
  } = {}
) {
  let input = periodInput.parse(raw);
  if (options.payrollUnion) {
    const startOn = quantityDate.parse(options.payrollUnion.startOn),
      endOn = quantityDate.parse(options.payrollUnion.endOn),
      span = (Date.parse(endOn) - Date.parse(startOn)) / 86400000;
    if (span < 0 || span > 92)
      throw new HrError('Invalid quantity date range.');
    input = { ...input, startOn, endOn };
  }
  const multiplier = options.payrollUnion ? 3 : 1;
  const dates = options.payrollUnion
      ? Array.from(
          {
            length:
              (Date.parse(input.endOn) - Date.parse(input.startOn)) / 86400000 +
              1,
          },
          (_, i) => addDay(input.startOn, i)
        )
      : calendarDates(input.startOn, input.endOn),
    next = input.endOn === '2199-12-31' ? input.endOn : addDay(input.endOn),
    [person] = await db()
      .select()
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.companyId, ctx.companyId),
          eq(hrPerson.id, input.personId)
        )
      );
  if (!person) throw new HrError('Quantity employee not found.', 404);
  const sourceStart =
    options.includePreviousBusinessDay && input.startOn > '2000-01-01'
      ? new Date(Date.parse(input.startOn + 'T00:00:00Z') - 86400000)
          .toISOString()
          .slice(0, 10)
      : input.startOn;
  const sourceDates =
    sourceStart === input.startOn ? dates : [sourceStart, ...dates];
  const timeWhere = sql`${hrTimesheet.companyId}=${ctx.companyId} and ${hrTimesheet.personId}=${input.personId} and ${hrTimesheet.date}>=${input.startOn} and ${hrTimesheet.date}<=${input.endOn} and ${hrTimesheet.status}='approved'`;
  const calcWhere = sql`${calculations.companyId}=${ctx.companyId} and ${calculations.personId}=${input.personId} and ${calculations.businessDate}>=${sourceStart} and ${calculations.businessDate}<=${input.endOn} and exists(select 1 from ${links} l join ${hrTimesheet} t on t.id=l.timesheet_id and t.company_id=l.company_id and t.person_id=l.person_id where l.company_id=${ctx.companyId} and l.calculation_id=${calculations.id} and t.status<>'void')`;
  const adjustmentWhere = policySelectionWhere(ctx, 'adjustment', sourceDates),
    allowanceWhere = policySelectionWhere(ctx, 'allowance', sourceDates),
    a = policyTable('adjustment'),
    b = policyTable('allowance');
  const [
    canonical,
    calcRows,
    adjustmentRows,
    allowanceRows,
    companies,
    calendarRows,
  ] = await readBatch<
    [
      TimeRow[],
      CalculationRow[],
      PolicyRow[],
      PolicyRow[],
      Array<typeof hrCompany.$inferSelect>,
      Array<typeof hrLeaveCalendar.$inferSelect>,
    ]
  >([
    db()
      .select()
      .from(hrTimesheet)
      .where(timeWhere)
      .orderBy(hrTimesheet.id)
      .limit(limits.maxSources * multiplier + 1),
    db()
      .select()
      .from(calculations)
      .where(calcWhere)
      .orderBy(calculations.id)
      .limit(64 * multiplier + 1),
    db()
      .select()
      .from(a)
      .where(adjustmentWhere)
      .orderBy(a.id)
      .limit(64 * multiplier + 1),
    db()
      .select()
      .from(b)
      .where(allowanceWhere)
      .orderBy(b.id)
      .limit(128 * multiplier + 1),
    db().select().from(hrCompany).where(eq(hrCompany.id, ctx.companyId)),
    db()
      .select()
      .from(hrLeaveCalendar)
      .where(eq(hrLeaveCalendar.companyId, ctx.companyId)),
  ]);
  if (
    canonical.length > limits.maxSources * multiplier ||
    calcRows.length > 64 * multiplier ||
    adjustmentRows.length > 64 * multiplier ||
    allowanceRows.length > 128 * multiplier
  )
    throw new HrError(
      'Select a narrower quantity period or reduce active policies.'
    );
  const company = companies[0];
  if (!company) throw new HrError('Company access denied', 403);
  const cal = calendarRows[0],
    calendar = {
      version: cal?.version ?? 0,
      definition: cal
        ? (JSON.parse(cal.definitionJson) as LeaveCalendarDefinition)
        : { timezone: company.timezone, holidays: [], workingDates: [] },
    };
  const personalCalendar = await loadPersonalCalendar(
    ctx,
    input.personId,
    [...sourceDates, next],
    calendar
  );
  const resolvedCalendar = personalScheduleCalendarDays(personalCalendar.days);
  const selectedCalcIds = JSON.stringify(calcRows.map((c) => c.id)),
    linkWhere = sql`${links.companyId}=${ctx.companyId} and ${links.personId}=${input.personId} and ${links.calculationId} in(select value from json_each(${selectedCalcIds}))`;
  const selectedDates = [...new Set(calcRows.map((c) => c.businessDate))],
    eventWhere = sql`${events.companyId}=${ctx.companyId} and ${events.personId}=${input.personId} and ${events.businessDate} in(select value from json_each(${JSON.stringify(selectedDates)}))`;
  const dayWhere = sql`${days.companyId}=${ctx.companyId} and ${days.personId}=${input.personId} and ${days.businessDate} in(select value from json_each(${JSON.stringify(selectedDates)}))`;
  const leaveWhere = sql`${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.personId}=${input.personId} and ${hrLeaveRequest.status}='approved' and ((${hrLeaveRequest.startOn}<=${next} and ${hrLeaveRequest.endOn}>=${sourceStart}) or exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id=${hrLeaveRequest.id} and s.date between ${sourceStart} and ${next}))`;
  const linkedTimeWhere = sql`${hrTimesheet.companyId}=${ctx.companyId} and ${hrTimesheet.personId}=${input.personId} and exists(select 1 from ${links} where ${linkWhere} and ${links.timesheetId}=${hrTimesheet.id})`;
  const [linkRows, allTimes, eventData, dayRows, leaveRows, segments, managed] =
    await readBatch<
      [
        LinkRow[],
        TimeRow[],
        Array<{ eventJson: string; outcomeJson: string }>,
        Array<typeof days.$inferSelect>,
        Array<typeof hrLeaveRequest.$inferSelect & { invalidSegments: number }>,
        Array<typeof hrLeaveSegment.$inferSelect>,
        Array<typeof hrLeaveManagedRequest.$inferSelect>,
      ]
    >([
      db()
        .select()
        .from(links)
        .where(linkWhere)
        .orderBy(links.id)
        .limit(4096 * multiplier + 1),
      db()
        .select()
        .from(hrTimesheet)
        .where(linkedTimeWhere)
        .orderBy(hrTimesheet.id)
        .limit(4096 * multiplier + 1),
      // JSON projections avoid duplicate-column ambiguity in D1 batch result mapping.
      db()
        .select({
          eventJson: sql<string>`json_object('id',${events.id},'companyId',${events.companyId},'personId',${events.personId},'businessDate',${events.businessDate},'clientSessionId',${events.clientSessionId},'siteId',${events.siteId},'receivedAt',${events.receivedAt},'timezone',${events.timezone})`,
          outcomeJson: sql<string>`json_object('id',${outcomes.id},'eventId',${outcomes.eventId},'companyId',${outcomes.companyId},'personId',${outcomes.personId},'version',${outcomes.version},'disposition',${outcomes.disposition},'excluded',${outcomes.excluded},'effectiveAt',${outcomes.effectiveAt},'effectiveKind',${outcomes.effectiveKind},'effectiveSiteId',${outcomes.effectiveSiteId},'clockSessionId',${outcomes.clockSessionId})`,
        })
        .from(events)
        .innerJoin(outcomes, eq(outcomes.eventId, events.id))
        .where(eventWhere)
        .orderBy(events.id)
        .limit(10000 * multiplier + 1),
      db().select().from(days).where(dayWhere),
      db()
        .select({
          ...getTableColumns(hrLeaveRequest),
          invalidSegments: sql<number>`case when ${untrustedQuantityLeave(ctx.companyId)} then 1 else 0 end`,
        })
        .from(hrLeaveRequest)
        .where(leaveWhere),
      db()
        .select()
        .from(hrLeaveSegment)
        .where(
          sql`${hrLeaveSegment.companyId}=${ctx.companyId} and ${hrLeaveSegment.requestId} in(select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${leaveWhere}) and ${hrLeaveSegment.date}>=${sourceStart} and ${hrLeaveSegment.date}<=${next}`
        ),
      db()
        .select()
        .from(hrLeaveManagedRequest)
        .where(
          sql`${hrLeaveManagedRequest.companyId}=${ctx.companyId} and ${hrLeaveManagedRequest.requestId} in(select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${leaveWhere})`
        ),
    ]);
  if (
    linkRows.length > 4096 * multiplier ||
    allTimes.length > 4096 * multiplier ||
    eventData.length > 10000 * multiplier
  )
    throw new HrError('Select a narrower quantity source period.');
  const eventRows: EventRow[] = eventData.map((r) => ({
    event: JSON.parse(r.eventJson),
    outcome: JSON.parse(r.outcomeJson),
  }));
  const roster = await loadRoster(
      ctx,
      [input.personId],
      sourceStart,
      input.endOn
    ),
    approvedLeave: ScheduleLeaveInterval[] = [];
  for (const leave of leaveRows) {
    if (
      leave.invalidSegments ||
      (!managed.some((m) => m.requestId === leave.id) &&
        segments.some((s) => s.requestId === leave.id))
    )
      throw new HrError(LEAVE_SEGMENTS_INCONSISTENT, 409);
    if (managed.some((m) => m.requestId === leave.id)) {
      for (const s of segments.filter(
        (s) => s.requestId === leave.id && s.chargeMinutes > 0
      ))
        approvedLeave.push({
          id: leave.id,
          version: leave.version,
          date: s.date,
          startMinute: s.startMinute,
          endMinute: s.endMinute,
        });
    } else {
      for (const d of [...sourceDates, next])
        if (d >= leave.startOn && d <= leave.endOn)
          approvedLeave.push({
            id: leave.id,
            version: leave.version,
            date: d,
            startMinute: 0,
            endMinute: 1440,
          });
    }
  }
  approvedLeave.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.id.localeCompare(b.id) ||
      a.startMinute - b.startMinute
  );
  const sources: WorkQuantitySources = {
    period: { startOn: input.startOn, endOn: input.endOn },
    days: [],
    richDays: [],
    sessions: [],
    reasonCodes: [],
  };
  const scopes: Array<{ date: string; siteId: string | null }> = canonical.map(
    (t) => ({ date: t.date, siteId: t.siteId })
  );
  for (const d of dates) {
    const ts = canonical.filter((t) => t.date === d);
    if (!ts.length) continue;
    const normalMinutes = ts.reduce((n, t) => n + t.normalMinutes, 0),
      overtimeMinutes = ts.reduce((n, t) => n + t.otMinutes, 0);
    if (normalMinutes + overtimeMinutes > 1440)
      throw new HrError(
        'Approved quantity sources exceed one calendar day. Reconcile overlapping time first.',
        409
      );
    sources.days.push({
      date: d,
      normalMinutes,
      overtimeMinutes,
      timesheetIds: ts.map((t) => t.id).sort(),
      sites: [...new Set(ts.map((t) => t.siteId))].sort().map((siteId) => {
        const rows = ts.filter((t) => t.siteId === siteId);
        return {
          siteId,
          normalMinutes: rows.reduce((n, t) => n + t.normalMinutes, 0),
          overtimeMinutes: rows.reduce((n, t) => n + t.otMinutes, 0),
          timesheetIds: rows.map((t) => t.id).sort(),
        };
      }),
    });
  }
  const timeMap = new Map(allTimes.map((t) => [t.id, t]));
  const actualSlicesByCalculation: Array<{
    calculationId: string;
    slices: RichSourceActualSlice[];
  }> = [];
  for (const row of calcRows) {
    const rows = eventRows.filter(
        (r) => r.event.businessDate === row.businessDate
      ),
      day = dayRows.find((d) => d.businessDate === row.businessDate),
      fingerprint = dataFingerprint(
        input.personId,
        row.businessDate,
        rows,
        day
      );
    const frozen = JSON.parse(row.sourceJson),
      saved = JSON.parse(row.resultJson) as AttendanceCalculation;
    if (Array.isArray(frozen.readScopes)) scopes.push(...frozen.readScopes);
    else
      for (const d of savedCalculationDates(saved))
        for (const siteId of new Set(
          rows.flatMap((r) => [r.event.siteId, r.outcome.effectiveSiteId])
        ))
          scopes.push({ date: d, siteId });
    const result = richSource({
      row,
      rows,
      links: linkRows.filter((l) => l.calculationId === row.id),
      times: timeMap,
      attendanceFingerprint: fingerprint,
      roster,
      calendar: resolvedCalendar.filter(
        (d) =>
          d.date === row.businessDate || d.date === addDay(row.businessDate)
      ),
      timezone: company.timezone,
      approvedLeave,
    });
    sources.richDays.push(result.rich);
    actualSlicesByCalculation.push({
      calculationId: row.id,
      slices: result.actualSlices,
    });
    sources.sessions.push(...result.sessions);
    scopes.push(...result.scopes);
    sources.reasonCodes.push(...result.rich.reasonCodes);
  }
  sources.reasonCodes = [...new Set(sources.reasonCodes)];
  const times = [
      ...new Map([...canonical, ...allTimes].map((t) => [t.id, t])).values(),
    ],
    fullScopes = [
      ...new Map(
        [
          ...scopes,
          ...times.map((t) => ({ date: t.date, siteId: t.siteId })),
        ].map((s) => [`${s.date}:${s.siteId ?? ''}`, s])
      ).values(),
    ];
  const eventVector = eventRows.map((r) => ({
      id: r.event.id,
      version: r.outcome.version,
    })),
    eventCaptured = JSON.stringify(eventVector);
  const leaveCaptured = JSON.stringify(
    leaveRows.map((leave) => ({
      id: leave.id,
      version: leave.version,
      startOn: leave.startOn,
      endOn: leave.endOn,
    }))
  );
  const segmentCaptured = JSON.stringify(
    segments.map((s) => ({
      id: s.id,
      requestId: s.requestId,
      date: s.date,
      startMinute: s.startMinute,
      endMinute: s.endMinute,
      chargeMinutes: s.chargeMinutes,
    }))
  );
  const managedCaptured = JSON.stringify(managed.map((m) => m.requestId));
  const leaveSegmentWhere = sql`${hrLeaveSegment.companyId}=${ctx.companyId} and ${hrLeaveSegment.date} between ${sourceStart} and ${next} and ${hrLeaveSegment.requestId} in(select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${leaveWhere})`;
  const leaveManagedWhere = sql`${hrLeaveManagedRequest.companyId}=${ctx.companyId} and ${hrLeaveManagedRequest.requestId} in(select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${leaveWhere})`;
  const conditions = [
    setCondition(hrTimesheet, timeWhere, canonical),
    setCondition(hrTimesheet, linkedTimeWhere, allTimes),
    setCondition(calculations, calcWhere, calcRows, false),
    setCondition(links, linkWhere, linkRows, false),
    setCondition(days, dayWhere, dayRows),
    setCondition(a, adjustmentWhere, adjustmentRows),
    setCondition(b, allowanceWhere, allowanceRows),
    sql`(select count(*) from ${hrLeaveRequest} where ${leaveWhere})=${leaveRows.length} and not exists(select 1 from ${hrLeaveRequest} where ${leaveWhere} and not exists(select 1 from json_each(${leaveCaptured}) j where json_extract(j.value,'$.id')=${hrLeaveRequest.id} and json_extract(j.value,'$.version')=${hrLeaveRequest.version} and json_extract(j.value,'$.startOn')=${hrLeaveRequest.startOn} and json_extract(j.value,'$.endOn')=${hrLeaveRequest.endOn}))`,
    sql`(select count(*) from ${hrLeaveSegment} where ${leaveSegmentWhere})=${segments.length} and not exists(select 1 from ${hrLeaveSegment} where ${leaveSegmentWhere} and not exists(select 1 from json_each(${segmentCaptured}) j where json_extract(j.value,'$.id')=${hrLeaveSegment.id} and json_extract(j.value,'$.requestId')=${hrLeaveSegment.requestId} and json_extract(j.value,'$.date')=${hrLeaveSegment.date} and json_extract(j.value,'$.startMinute')=${hrLeaveSegment.startMinute} and json_extract(j.value,'$.endMinute')=${hrLeaveSegment.endMinute} and json_extract(j.value,'$.chargeMinutes')=${hrLeaveSegment.chargeMinutes}))`,
    sql`(select count(*) from ${hrLeaveManagedRequest} where ${leaveManagedWhere})=${managed.length} and not exists(select 1 from ${hrLeaveManagedRequest} where ${leaveManagedWhere} and not exists(select 1 from json_each(${managedCaptured}) j where j.value=${hrLeaveManagedRequest.requestId})) and not exists(select 1 from ${hrLeaveRequest} where ${leaveWhere} and ${untrustedQuantityLeave(ctx.companyId)})`,
    sql`(select count(*) from ${events} where ${eventWhere})=${eventRows.length} and not exists(select 1 from ${events} join ${outcomes} on ${outcomes.eventId}=${events.id} where ${eventWhere} and not exists(select 1 from json_each(${eventCaptured}) v where json_extract(v.value,'$.id')=${events.id} and json_extract(v.value,'$.version')=${outcomes.version}))`,
    cal
      ? sql`exists(select 1 from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId} and ${hrLeaveCalendar.version}=${cal.version})`
      : sql`not exists(select 1 from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId})`,
    sql`exists(select 1 from ${hrPerson} where ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.id}=${person.id} and ${hrPerson.version}=${person.version})`,
    sql`exists(select 1 from ${hrCompany} where ${hrCompany.id}=${ctx.companyId} and ${hrCompany.timezone}=${company.timezone})`,
  ];
  return {
    input,
    person,
    company,
    sources,
    times,
    calcRows,
    linkRows,
    actualSlicesByCalculation,
    eventBusinessDates: eventRows.map((r) => ({
      id: r.event.id,
      businessDate: r.event.businessDate,
    })),
    sourceDayDates: dayRows.map((d) => ({
      id: d.id,
      businessDate: d.businessDate,
    })),
    fullScopes,
    adjustmentRows,
    allowanceRows,
    adjustmentPolicies: adjustmentRows.map((r) => policyDto(r)),
    allowancePolicies: allowanceRows.map((r) => policyDto(r)),
    sourceState: {
      canonical: canonical.map((t) => ({ id: t.id, version: t.version })),
      linked: allTimes.map((t) => ({ id: t.id, version: t.version })),
      calculations: calcRows.map((c) => ({
        id: c.id,
        fingerprint: c.fingerprint,
      })),
      links: linkRows.map((l) => ({
        id: l.id,
        target: l.timesheetId,
        key: l.sourceKey,
      })),
      evidence: eventVector,
      days: dayRows.map((d) => ({ id: d.id, version: d.version })),
      sources,
    },
    guards: () => [
      ...personalCalendar.guards(),
      ...conditions.map((condition) => quantityGuard(ctx, condition)),
      ...sourceGuards(ctx, [...roster.cells.values()], CHANGED),
    ],
  };
}
