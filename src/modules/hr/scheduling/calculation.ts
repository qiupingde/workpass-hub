import type {
  ScheduleCalculationInput,
  ScheduleCalculationResult,
  ScheduleInterval,
  ScheduleMinuteBuckets,
  ScheduleRoundingRule,
  ScheduleTrace,
} from '@/config/hr/scheduling';

type Interval = ScheduleInterval;

/** Half-open local-clock intervals. Sorting/merging never changes caller inputs. */
function union(values: readonly Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const value of [...values].sort(
    (a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute
  )) {
    if (
      !Number.isInteger(value.startMinute) ||
      !Number.isInteger(value.endMinute) ||
      value.startMinute < 0 ||
      value.endMinute > 2880 ||
      value.startMinute >= value.endMinute
    )
      throw new RangeError('Invalid schedule minute interval');
    const previous = out.at(-1);
    if (previous && value.startMinute <= previous.endMinute)
      previous.endMinute = Math.max(previous.endMinute, value.endMinute);
    else out.push({ ...value });
  }
  return out;
}

function intersect(left: readonly Interval[], right: readonly Interval[]) {
  const out: Interval[] = [];
  for (const a of left)
    for (const b of right) {
      const startMinute = Math.max(a.startMinute, b.startMinute);
      const endMinute = Math.min(a.endMinute, b.endMinute);
      if (startMinute < endMinute) out.push({ startMinute, endMinute });
    }
  return union(out);
}

function subtract(left: readonly Interval[], right: readonly Interval[]) {
  let out = union(left);
  for (const cut of union(right))
    out = out.flatMap((part) => {
      if (
        cut.endMinute <= part.startMinute ||
        cut.startMinute >= part.endMinute
      )
        return [part];
      const kept: Interval[] = [];
      if (cut.startMinute > part.startMinute)
        kept.push({
          startMinute: part.startMinute,
          endMinute: cut.startMinute,
        });
      if (cut.endMinute < part.endMinute)
        kept.push({ startMinute: cut.endMinute, endMinute: part.endMinute });
      return kept;
    });
  return out;
}

const duration = (values: readonly Interval[]) =>
  values.reduce(
    (total, interval) => total + interval.endMinute - interval.startMinute,
    0
  );

/**
 * Fixed-break minutes that stay deducted. In 'actual_when_recorded' mode a punched
 * break inside the shift but outside the fixed breaks relocates that much of the
 * fixed break (earliest minutes first), so a moved lunch is neutral. Skipping a
 * fixed break never adds normal time beyond the contracted shift: the rest stays
 * deducted and is flagged as worked through. Independent of observations, so
 * per-session slices and the whole day deduct the same minutes.
 */
export function retainedFixedBreaks(
  definition: Pick<ScheduleCalculationInput['definition'], 'breakDeduction'>,
  fixedBreaks: readonly Interval[],
  plannedWindow: readonly Interval[],
  actualBreaks: readonly Interval[]
): Interval[] {
  const fixed = union(fixedBreaks);
  if (
    definition.breakDeduction !== 'actual_when_recorded' ||
    !actualBreaks.length
  )
    return fixed;
  let released = duration(
    subtract(intersect(union(actualBreaks), plannedWindow), fixed)
  );
  const kept: Interval[] = [];
  for (const part of fixed) {
    const cut = Math.min(released, part.endMinute - part.startMinute);
    released -= cut;
    if (part.startMinute + cut < part.endMinute)
      kept.push({
        startMinute: part.startMinute + cut,
        endMinute: part.endMinute,
      });
  }
  return kept;
}

function emptyBuckets(): ScheduleMinuteBuckets {
  return {
    normalMinutes: 0,
    earlyOvertimeMinutes: 0,
    lateOvertimeMinutes: 0,
    restDayMinutes: 0,
    publicHolidayMinutes: 0,
    nonWorkingDayMinutes: 0,
    unconfirmedEarlyMinutes: 0,
    unconfirmedLateMinutes: 0,
    breakMinutes: 0,
    leaveOverlapMinutes: 0,
    lateArrivalMinutes: 0,
    earlyDepartureMinutes: 0,
  };
}

function rounded(raw: number, rule: ScheduleRoundingRule) {
  if (
    !Number.isInteger(rule.minimumMinutes) ||
    rule.minimumMinutes < 0 ||
    ![1, 5, 10, 15, 30, 60].includes(rule.roundingMinutes) ||
    !['floor', 'ceil', 'nearest'].includes(rule.rounding)
  )
    throw new RangeError('Invalid schedule rounding rule');
  if (raw < rule.minimumMinutes) return 0;
  const units = raw / rule.roundingMinutes;
  return (
    (rule.rounding === 'floor'
      ? Math.floor(units)
      : rule.rounding === 'ceil'
        ? Math.ceil(units)
        : Math.round(units)) * rule.roundingMinutes
  );
}

/** Pure simulation. No persistence, device verification, attendance approval or money. */
export function calculateSchedule(
  input: ScheduleCalculationInput
): ScheduleCalculationResult {
  const { rule, definition } = input;
  const date = new Date(input.businessDate + 'T00:00:00.000Z');
  if (
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== input.businessDate
  )
    throw new RangeError('Invalid schedule business date');
  const nextDate = new Date(date.valueOf() + 86400000)
    .toISOString()
    .slice(0, 10);
  if (
    (rule.startMinute === null) !== (rule.endMinute === null) ||
    (rule.dayType === 'work' && rule.startMinute === null)
  )
    throw new RangeError('Working schedule requires a complete interval');
  const plannedWindow =
    rule.startMinute === null
      ? []
      : union([
          {
            startMinute: rule.startMinute,
            endMinute: rule.endMinute!,
          },
        ]);
  if (
    plannedWindow.length &&
    (plannedWindow[0].startMinute >= 1440 || duration(plannedWindow) > 1440)
  )
    throw new RangeError('Invalid planned shift length');
  const fixedBreaks = union(rule.breaks);
  if (duration(subtract(fixedBreaks, plannedWindow)) > 0)
    throw new RangeError('Fixed breaks must be inside the shift');
  const planned =
    rule.dayType === 'work' ? subtract(plannedWindow, fixedBreaks) : [];
  const leave = union(
    input.approvedLeave.flatMap((item) => {
      if (item.date !== input.businessDate && item.date !== nextDate) return [];
      if (item.startMinute < 0 || item.endMinute > 1440)
        throw new RangeError('Leave interval must use calendar-day minutes');
      const offset = item.date === nextDate ? 1440 : 0;
      return [
        {
          startMinute: offset + item.startMinute,
          endMinute: offset + item.endMinute,
        },
      ];
    })
  );
  const afterLeave = subtract(planned, leave);
  // A public holiday (without a working-date override) suspends the scheduled work
  // for that calendar day: nothing is expected, so no absence, lateness or short work
  // is measured against it. Worked minutes are still classified as holiday work below.
  const suspended = [input.businessDate, nextDate].flatMap((day, i) => {
    const calendar = input.calendar.find((v) => v.date === day);
    return calendar?.holiday && !calendar.workingOverride
      ? [{ startMinute: i * 1440, endMinute: (i + 1) * 1440 }]
      : [];
  });
  const expected = subtract(afterLeave, suspended);
  const trace: ScheduleTrace[] = [
    { code: 'planned_minutes', minutes: duration(planned) },
    {
      code: 'leave_deduction',
      minutes: duration(planned) - duration(afterLeave),
    },
  ];
  if (duration(afterLeave) > duration(expected))
    trace.push({
      code: 'holiday_suspension',
      minutes: duration(afterLeave) - duration(expected),
    });
  const result: ScheduleCalculationResult = {
    measurementBasis: 'local_clock_minutes',
    plannedMinutes: duration(planned),
    expectedMinutes: duration(expected),
    observedMinutes: null,
    netObservedMinutes: null,
    roundingDeltaMinutes: null,
    rawBuckets: null,
    buckets: null,
    trace,
    blockers: [],
    warnings: [],
  };
  if (!input.observed.length) {
    result.blockers.push('missing_observations');
    return result;
  }
  const observed = union(input.observed);
  const actualBreaks = union(input.actualBreaks);
  // Saved evidence carries only dates that the shift/observations/breaks use.
  // An unused next day must not be invented just to reconstruct a day shift.
  const reachesNextDate =
    Math.max(
      rule.endMinute ?? 0,
      ...observed.map((v) => v.endMinute),
      ...actualBreaks.map((v) => v.endMinute)
    ) > 1440;
  const calendars = (
    reachesNextDate ? [input.businessDate, nextDate] : [input.businessDate]
  ).map((day) => input.calendar.find((v) => v.date === day));
  if (calendars.some((day) => !day)) {
    result.blockers.push('missing_calendar_day');
    return result;
  }
  // 'actual_when_recorded': punched breaks are the record of rest and replace the
  // fixed breaks. Default 'fixed_plus_actual' deducts both (each once) and warns when
  // attendance covered a fixed break that was still deducted.
  const replaceFixed =
    definition.breakDeduction === 'actual_when_recorded' &&
    actualBreaks.length > 0;
  const retainedBreaks = retainedFixedBreaks(
    definition,
    fixedBreaks,
    plannedWindow,
    actualBreaks
  );
  const net = subtract(observed, [...retainedBreaks, ...actualBreaks]);
  if (
    actualBreaks.length &&
    duration(subtract(intersect(observed, retainedBreaks), actualBreaks)) > 0
  )
    result.warnings.push('worked_through_fixed_break');
  const raw = emptyBuckets();
  result.observedMinutes = duration(observed);
  result.netObservedMinutes = duration(net);
  raw.breakMinutes = result.observedMinutes - result.netObservedMinutes;
  raw.leaveOverlapMinutes = duration(intersect(net, leave));
  trace.push(
    { code: 'observed_union', minutes: result.observedMinutes },
    { code: 'break_union', minutes: raw.breakMinutes }
  );
  if (replaceFixed && fixedBreaks.length)
    trace.push({ code: 'actual_breaks_replace_fixed' });
  if (raw.leaveOverlapMinutes) result.blockers.push('approved_leave_overlap');
  if (!net.length) result.warnings.push('no_work_observations');

  // Calendar classification and shift category are distinct. A working-date
  // override suppresses a holiday; it cannot invent hours or replace a rest rule.
  for (let i = 0; i < calendars.length; i++) {
    const calendar = calendars[i]!;
    const parts = intersect(net, [
      { startMinute: i * 1440, endMinute: (i + 1) * 1440 },
    ]);
    const minutes = duration(parts);
    if (!minutes) continue;
    trace.push({ code: 'calendar_day_split', date: calendar.date, minutes });
    if (calendar.holiday && !calendar.workingOverride)
      raw.publicHolidayMinutes += minutes;
    else if (rule.dayType === 'rest') raw.restDayMinutes += minutes;
    else if (rule.dayType === 'non_work') raw.nonWorkingDayMinutes += minutes;
    else {
      raw.normalMinutes += duration(intersect(parts, plannedWindow));
      const early =
        rule.startMinute! > 0
          ? duration(
              intersect(parts, [
                { startMinute: 0, endMinute: rule.startMinute! },
              ])
            )
          : 0;
      const late =
        rule.endMinute! < 2880
          ? duration(
              intersect(parts, [
                { startMinute: rule.endMinute!, endMinute: 2880 },
              ])
            )
          : 0;
      raw[
        input.earlyOvertimeConfirmed
          ? 'earlyOvertimeMinutes'
          : 'unconfirmedEarlyMinutes'
      ] += early;
      raw[
        input.lateOvertimeConfirmed
          ? 'lateOvertimeMinutes'
          : 'unconfirmedLateMinutes'
      ] += late;
    }
  }
  if (raw.unconfirmedEarlyMinutes)
    result.warnings.push('unconfirmed_early_overtime');
  if (raw.unconfirmedLateMinutes)
    result.warnings.push('unconfirmed_late_overtime');
  if (
    definition.maxWorkMinutes !== null &&
    result.netObservedMinutes > definition.maxWorkMinutes
  )
    result.warnings.push('max_work_exceeded');

  // Missing expected work before the first/after the last net observation.
  // Approved leave and fixed breaks are excluded; internal gaps are not late/early.
  if (net.length && expected.length) {
    if (net[0].startMinute > 0)
      raw.lateArrivalMinutes = duration(
        intersect(expected, [{ startMinute: 0, endMinute: net[0].startMinute }])
      );
    if (net.at(-1)!.endMinute < 2880)
      raw.earlyDepartureMinutes = duration(
        intersect(expected, [
          { startMinute: net.at(-1)!.endMinute, endMinute: 2880 },
        ])
      );
  }
  const buckets = { ...raw };
  const policies = [
    ['earlyOvertimeMinutes', 'early', definition.earlyOvertime],
    ['lateOvertimeMinutes', 'late', definition.lateOvertime],
    ['restDayMinutes', 'rest', definition.restDay],
    ['publicHolidayMinutes', 'holiday', definition.publicHoliday],
  ] as const;
  for (const [key, prefix, policy] of policies) {
    buckets[key] = rounded(raw[key], policy);
    if (raw[key] > 0)
      trace.push(
        { code: `${prefix}_minimum`, minutes: policy.minimumMinutes },
        { code: `${prefix}_rounding`, minutes: buckets[key] }
      );
  }
  buckets.lateArrivalMinutes =
    raw.lateArrivalMinutes <= definition.lateGraceMinutes
      ? 0
      : raw.lateArrivalMinutes;
  buckets.earlyDepartureMinutes =
    raw.earlyDepartureMinutes <= definition.earlyLeaveGraceMinutes
      ? 0
      : raw.earlyDepartureMinutes;
  trace.push({ code: 'grace_anomaly_only' });
  result.rawBuckets = raw;
  result.buckets = buckets;
  result.roundingDeltaMinutes = policies.reduce(
    (sum, [key]) => sum + buckets[key] - raw[key],
    0
  );
  return result;
}
