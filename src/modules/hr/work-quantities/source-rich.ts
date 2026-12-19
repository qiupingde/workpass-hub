import type {
  hrAttendanceCalculation,
  hrAttendanceTimesheetLink,
} from '@/config/db/hr-attendance-schema';
import type { hrTimesheet } from '@/config/db/hr-operations-schema';
import type { AttendanceCalculation } from '@/config/hr/attendance';
import type {
  ScheduleCalculationInput,
  ScheduleLeaveInterval,
  ScheduleMinuteBuckets,
} from '@/config/hr/scheduling';
import type {
  WorkQuantityBuckets,
  WorkQuantityRichMetrics,
  WorkQuantitySourceRichDay,
  WorkQuantitySourceSession,
} from '@/config/hr/work-quantities';

import { pairAttendanceEvents } from '../attendance/pairing';
import {
  addDay,
  dateAt,
  MAX_SESSION,
  pairEvent,
  type EventRow,
} from '../attendance/shared';
import { bridgeAttendanceTime } from '../attendance/time-bridge';
import { stable } from '../operations/write';
import {
  cellKey,
  resolveCell,
  sourceDto,
  type RosterData,
} from '../roster/data';
import { calculateSchedule } from '../scheduling/calculation';
import { scheduleCalendarSemantics } from '../scheduling/calendar-projection';

export type CalculationRow = typeof hrAttendanceCalculation.$inferSelect;
export type LinkRow = typeof hrAttendanceTimesheetLink.$inferSelect;
export type TimeRow = typeof hrTimesheet.$inferSelect;
/** Internal, fully verified actual-date quantities; not part of the public C3B source DTO. */
export interface RichSourceActualSlice {
  timesheetId: string;
  date: string;
  siteId: string | null;
  startMinute: number;
  endMinute: number;
  raw: WorkQuantityBuckets;
  counted: WorkQuantityBuckets;
}
export const timeText = (n: number) =>
  n === 1440
    ? '24:00'
    : `${Math.floor(n / 60)
        .toString()
        .padStart(2, '0')}:${(n % 60).toString().padStart(2, '0')}`;
const metrics = (b: ScheduleMinuteBuckets): WorkQuantityRichMetrics => ({
  buckets: {
    normal: b.normalMinutes,
    early_ot: b.earlyOvertimeMinutes,
    late_ot: b.lateOvertimeMinutes,
    rest_day: b.restDayMinutes,
    public_holiday: b.publicHolidayMinutes,
  },
  lateArrivalMinutes: b.lateArrivalMinutes,
  earlyDepartureMinutes: b.earlyDepartureMinutes,
});
/** Exact reconstruction from immutable calculation evidence, never editable remarks or original version=1. */
export function richSource(input: {
  row: CalculationRow;
  rows: EventRow[];
  links: LinkRow[];
  times: Map<string, TimeRow>;
  attendanceFingerprint: string;
  roster: RosterData;
  calendar: ScheduleCalculationInput['calendar'];
  timezone: string;
  approvedLeave: ScheduleLeaveInterval[];
}) {
  const { row, rows, links, times } = input,
    saved = JSON.parse(row.resultJson) as AttendanceCalculation;
  const rich: WorkQuantitySourceRichDay = {
    businessDate: row.businessDate,
    calculationId: row.id,
    actualDates: [row.businessDate],
    timesheetIds: links.map((l) => l.timesheetId).sort(),
    status: 'unavailable',
    reasonCodes: [],
    raw: null,
    counted: null,
  };
  const sessions: WorkQuantitySourceSession[] = [],
    actualSlices: RichSourceActualSlice[] = [],
    scopes: Array<{ date: string; siteId: string | null }> = [];
  const bad = (code: string) => {
    rich.reasonCodes.push(code);
    return {
      rich,
      sessions: [] as WorkQuantitySourceSession[],
      actualSlices: [] as RichSourceActualSlice[],
      scopes,
    };
  };
  if (
    saved.personId !== row.personId ||
    saved.businessDate !== row.businessDate ||
    saved.timezone !== input.timezone ||
    saved.status !== 'ready' ||
    !saved.rawBuckets ||
    !saved.buckets ||
    !saved.shift ||
    saved.roundingDeltaMinutes
  )
    return bad('quantity_rich_source_unverifiable');
  if (saved.attendanceSourceFingerprint !== input.attendanceFingerprint)
    return bad('quantity_rich_evidence_changed');
  if (
    !links.length ||
    links.length > 64 ||
    links.some((l) => {
      const t = times.get(l.timesheetId);
      return (
        !t ||
        t.companyId !== row.companyId ||
        t.personId !== row.personId ||
        t.status !== 'approved'
      );
    })
  )
    return bad('quantity_rich_times_not_approved');
  const cell = input.roster.cells.get(cellKey(row.personId, row.businessDate)),
    selected = cell ? resolveCell(cell).selected : null;
  const oldRule =
    saved.source.scheduleSource?.effectiveRule ??
    saved.shift.definition.days.find(
      (d) =>
        d.weekday ===
        (new Date(row.businessDate + 'T00:00:00Z').getUTCDay() || 7)
    );
  if (
    !selected?.shift ||
    !selected.row ||
    !selected.rule ||
    !oldRule ||
    selected.row.id !== saved.source.assignmentId ||
    selected.shift.id !== saved.shift.id ||
    stable(selected.rule) !== stable(oldRule) ||
    stable(JSON.parse(selected.shift.definitionJson)) !==
      stable(saved.shift.definition) ||
    (saved.source.scheduleSource &&
      sourceDto(cell!).semanticFingerprint !==
        saved.source.scheduleSource.semanticFingerprint)
  )
    return bad('quantity_rich_schedule_changed');
  const maxMinute = Math.max(
      oldRule.endMinute ?? 0,
      ...saved.observed.map((i) => i.endMinute),
      ...saved.actualBreaks.map((i) => i.endMinute)
    ),
    lastDate = maxMinute > 1440 ? addDay(row.businessDate) : row.businessDate;
  const calendar = input.calendar.filter(
    (d) => d.date >= row.businessDate && d.date <= addDay(row.businessDate)
  );
  const leave = input.approvedLeave.filter(
    (l) => l.date >= row.businessDate && l.date <= lastDate
  );
  if (
    stable(
      scheduleCalendarSemantics(calendar.filter((d) => d.date <= lastDate))
    ) !==
      stable(
        scheduleCalendarSemantics(
          saved.calendar.filter((d) => d.date <= lastDate)
        )
      ) ||
    stable(leave) !== stable(saved.source.approvedLeave)
  )
    return bad('quantity_rich_calendar_or_leave_changed');
  const paired = pairAttendanceEvents({
    events: rows.map(pairEvent),
    maxSessionMs: MAX_SESSION,
  });
  if (
    paired.sessions.some((s) => s.status !== 'closed') ||
    rows.some(
      (r) => !r.outcome.excluded && r.outcome.disposition !== 'accepted'
    )
  )
    return bad('quantity_rich_evidence_unresolved');
  const bridge = bridgeAttendanceTime({
    businessDate: row.businessDate,
    timezone: saved.timezone,
    workIntervals: paired.sessions.flatMap((s) => s.workIntervals),
    breakIntervals: paired.sessions.flatMap((s) => s.breakIntervals),
  });
  if (
    bridge.blockers.length ||
    stable(bridge.observed) !== stable(saved.observed) ||
    stable(bridge.actualBreaks) !== stable(saved.actualBreaks)
  )
    return bad('quantity_rich_evidence_changed');
  const calculationInput: ScheduleCalculationInput = {
    businessDate: row.businessDate,
    rule: oldRule,
    definition: saved.shift.definition,
    observed: saved.observed,
    actualBreaks: saved.actualBreaks,
    earlyOvertimeConfirmed: saved.earlyOvertimeConfirmed,
    lateOvertimeConfirmed: saved.lateOvertimeConfirmed,
    calendar: saved.calendar,
    approvedLeave: saved.source.approvedLeave,
  };
  const whole = calculateSchedule(calculationInput);
  if (
    whole.blockers.length ||
    stable(whole.rawBuckets) !== stable(saved.rawBuckets) ||
    stable(whole.buckets) !== stable(saved.buckets)
  )
    return bad('quantity_rich_algorithm_changed');
  const used = new Set<string>();
  for (const session of paired.sessions) {
    const single = bridgeAttendanceTime({
      businessDate: row.businessDate,
      timezone: saved.timezone,
      workIntervals: session.workIntervals,
      breakIntervals: session.breakIntervals,
    });
    const ids: string[] = [],
      actualDates = new Set<string>();
    let approvedMinutes = 0;
    for (const interval of session.workIntervals)
      for (
        let d = dateAt(interval.startAt, saved.timezone);
        d <= dateAt(interval.endAt - 1, saved.timezone);
        d = addDay(d)
      ) {
        scopes.push({ date: d, siteId: session.siteId });
        actualDates.add(d);
      }
    for (const slice of single.workSlices) {
      const offset = slice.date === row.businessDate ? 0 : 1440,
        result = calculateSchedule({
          ...calculationInput,
          observed: [
            {
              startMinute: slice.startMinute + offset,
              endMinute: slice.endMinute + offset,
            },
          ],
          actualBreaks: single.actualBreaks,
        }),
        b = result.buckets;
      if (
        !b ||
        !result.rawBuckets ||
        result.blockers.length ||
        result.roundingDeltaMinutes ||
        b.nonWorkingDayMinutes ||
        b.unconfirmedEarlyMinutes ||
        b.unconfirmedLateMinutes
      )
        return bad('quantity_rich_source_unverifiable');
      const key = `attendance:${row.personId}:${input.attendanceFingerprint}:${session.sessionKey}:${slice.date}:${slice.startMinute}:${slice.endMinute}`,
        link = links.find((l) => l.sourceKey === key),
        t = link ? times.get(link.timesheetId) : undefined;
      const ot =
        b.earlyOvertimeMinutes +
        b.lateOvertimeMinutes +
        b.restDayMinutes +
        b.publicHolidayMinutes;
      if (
        !link ||
        !t ||
        used.has(t.id) ||
        t.siteId !== session.siteId ||
        t.date !== slice.date ||
        t.startTime !== timeText(slice.startMinute) ||
        t.endTime !== timeText(slice.endMinute) ||
        t.normalMinutes !== b.normalMinutes ||
        t.otMinutes !== ot ||
        t.breakMinutes !== b.breakMinutes ||
        b.normalMinutes + ot + b.breakMinutes !==
          slice.endMinute - slice.startMinute
      )
        return bad('quantity_rich_times_modified');
      used.add(t.id);
      actualSlices.push({
        timesheetId: t.id,
        date: slice.date,
        siteId: t.siteId,
        startMinute: slice.startMinute,
        endMinute: slice.endMinute,
        raw: metrics(result.rawBuckets).buckets,
        counted: metrics(b).buckets,
      });
      ids.push(t.id);
      approvedMinutes += b.normalMinutes + ot;
    }
    if (ids.length)
      sessions.push({
        key: session.sessionKey,
        businessDate: row.businessDate,
        siteId: session.siteId,
        actualDates: [...actualDates].sort(),
        timesheetIds: ids.sort(),
        approvedMinutes,
      });
  }
  if (used.size !== links.length) return bad('quantity_rich_link_set_changed');
  for (const r of rows) {
    scopes.push(
      { date: r.event.businessDate, siteId: r.event.siteId },
      {
        date: dateAt(
          r.outcome.effectiveAt ?? r.event.receivedAt,
          r.event.timezone
        ),
        siteId: r.outcome.effectiveSiteId,
      }
    );
  }
  rich.actualDates = [...new Set(scopes.map((s) => s.date))].sort();
  rich.status = 'verified';
  rich.raw = metrics(saved.rawBuckets);
  rich.counted = metrics(saved.buckets);
  return { rich, sessions, actualSlices, scopes };
}
