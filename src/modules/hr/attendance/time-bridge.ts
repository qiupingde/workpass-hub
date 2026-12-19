import type { AttendanceInterval } from '@/config/hr/attendance';
import type { ScheduleInterval } from '@/config/hr/scheduling';

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
export interface AttendanceTimeBridgeInput {
  businessDate: string;
  timezone: string;
  workIntervals: readonly AttendanceInterval[];
  breakIntervals: readonly AttendanceInterval[];
}
export interface AttendanceTimeBridgeResult {
  observed: ScheduleInterval[];
  actualBreaks: ScheduleInterval[];
  /** Full UTC work minutes after actual breaks, before any fixed schedule breaks. */
  elapsedMinutes: number | null;
  observedElapsedMinutes: number | null;
  workSlices: Array<
    AttendanceInterval & {
      date: string;
      startMinute: number;
      endMinute: number;
    }
  >;
  blockers: string[];
  warnings: string[];
}

function validateIntervals(items: readonly AttendanceInterval[]) {
  if (!Array.isArray(items) || items.length > 10000)
    throw new Error('Invalid attendance intervals.');
  for (const item of items) {
    if (
      !Number.isSafeInteger(item.startAt) ||
      !Number.isSafeInteger(item.endAt) ||
      item.startAt < Date.UTC(2000, 0, 1) ||
      item.endAt >= Date.UTC(2200, 0, 1) ||
      item.endAt <= item.startAt ||
      !Array.isArray(item.eventIds) ||
      !item.eventIds.length ||
      item.eventIds.some((id: unknown) => typeof id !== 'string' || !id.length)
    )
      throw new Error('Invalid attendance interval.');
  }
}

function union(items: readonly AttendanceInterval[]): AttendanceInterval[] {
  const result: AttendanceInterval[] = [];
  for (const item of [...items].sort(
    (a, b) => a.startAt - b.startAt || a.endAt - b.endAt
  )) {
    const previous = result.at(-1);
    if (previous && item.startAt <= previous.endAt) {
      previous.endAt = Math.max(previous.endAt, item.endAt);
      previous.eventIds = [
        ...new Set([...previous.eventIds, ...item.eventIds]),
      ].sort();
    } else
      result.push({ ...item, eventIds: [...new Set(item.eventIds)].sort() });
  }
  return result;
}
function intersection(
  a: readonly AttendanceInterval[],
  b: readonly AttendanceInterval[]
) {
  const result: AttendanceInterval[] = [];
  let i = 0,
    j = 0;
  while (i < a.length && j < b.length) {
    const left = a[i]!,
      right = b[j]!;
    const startAt = Math.max(left.startAt, right.startAt),
      endAt = Math.min(left.endAt, right.endAt);
    if (endAt > startAt)
      result.push({
        startAt,
        endAt,
        eventIds: [...new Set([...left.eventIds, ...right.eventIds])].sort(),
      });
    if (left.endAt <= right.endAt) i++;
    else j++;
  }
  return union(result);
}
const total = (intervals: readonly AttendanceInterval[]) =>
  intervals.reduce((n, x) => n + x.endAt - x.startAt, 0) / MINUTE;

/**
 * Quantize evidence conservatively: credit only complete UTC minutes of work;
 * any actual break touching such a minute excludes that minute. Source millis
 * remain on the immutable events. Civil-minute payroll rules are a separate step.
 */
export function bridgeAttendanceTime(
  input: AttendanceTimeBridgeInput
): AttendanceTimeBridgeResult {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.businessDate))
    throw new Error('Invalid business date.');
  const origin = Date.parse(`${input.businessDate}T00:00:00Z`);
  if (
    !Number.isFinite(origin) ||
    new Date(origin).toISOString().slice(0, 10) !== input.businessDate ||
    origin < Date.UTC(2000, 0, 1) ||
    origin >= Date.UTC(2200, 0, 1)
  )
    throw new Error('Invalid business date.');
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: input.timezone,
    calendar: 'iso8601',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  validateIntervals(input.workIntervals);
  validateIntervals(input.breakIntervals);
  const warnings: string[] = [],
    blockers: string[] = [];
  const rawWork = union(input.workIntervals),
    rawBreaks = union(input.breakIntervals);
  const containedBreaks = intersection(rawWork, rawBreaks);
  if (total(rawBreaks) > total(containedBreaks))
    warnings.push('break_outside_observed_ignored');
  if (
    [...rawWork, ...containedBreaks].some(
      (x) => x.startAt % MINUTE !== 0 || x.endAt % MINUTE !== 0
    )
  )
    warnings.push('subminute_truncated');
  const work = union(
    rawWork
      .map((x) => ({
        ...x,
        startAt: Math.ceil(x.startAt / MINUTE) * MINUTE,
        endAt: Math.floor(x.endAt / MINUTE) * MINUTE,
      }))
      .filter((x) => x.endAt > x.startAt)
  );
  const breaks = intersection(
    work,
    union(
      containedBreaks.map((x) => ({
        ...x,
        startAt: Math.floor(x.startAt / MINUTE) * MINUTE,
        endAt: Math.ceil(x.endAt / MINUTE) * MINUTE,
      }))
    )
  );
  const result: AttendanceTimeBridgeResult = {
    observed: [],
    actualBreaks: [],
    workSlices: [],
    observedElapsedMinutes: total(work),
    elapsedMinutes: total(work) - total(breaks),
    blockers,
    warnings,
  };
  if (!rawWork.length) {
    blockers.push('no_closed_work_intervals');
    return result;
  }
  if (!work.length) {
    blockers.push('no_complete_work_minutes');
    return result;
  }
  function local(at: number) {
    const fields = Object.fromEntries(
      format.formatToParts(at).map((x) => [x.type, x.value])
    );
    const date = `${fields.year}-${fields.month}-${fields.day}`;
    const day = Date.parse(`${date}T00:00:00Z`);
    const minute = Number(fields.hour) * 60 + Number(fields.minute);
    return {
      date,
      minute,
      relative: (day - origin) / MINUTE + minute,
      offset: day + minute * MINUTE - at,
    };
  }
  // M2-A accepts at most the business date and the following civil date.
  const lastDate = new Date(origin + DAY).toISOString().slice(0, 10);
  const usedDates = new Set<string>();
  for (const item of rawWork) {
    const start = local(Math.floor(item.startAt / MINUTE) * MINUTE);
    const end = local(Math.ceil(item.endAt / MINUTE) * MINUTE);
    if (
      start.relative < 0 ||
      start.relative >= 2880 ||
      end.relative < 0 ||
      end.relative > 2880 ||
      item.endAt - item.startAt > 3 * DAY
    ) {
      blockers.push('outside_business_window');
      return result;
    }
    usedDates.add(start.date);
    usedDates.add(local(Math.floor((item.endAt - 1) / MINUTE) * MINUTE).date);
  }
  // Reject the whole used civil date if its clock repeats or skips. Even an
  // interval wholly inside the repeated hour cannot safely feed wall-clock bins.
  let previous = local(origin - DAY);
  for (let at = origin - DAY + MINUTE; at <= origin + 3 * DAY; at += MINUTE) {
    const next = local(at);
    if (
      next.offset !== previous.offset &&
      (usedDates.has(next.date) || usedDates.has(previous.date))
    ) {
      blockers.push('dst_transition_requires_review');
      return result;
    }
    previous = next;
  }
  function project(
    items: AttendanceInterval[],
    slices: boolean
  ): ScheduleInterval[] {
    const projected: ScheduleInterval[] = [];
    for (const interval of items) {
      let segmentStart = interval.startAt,
        segmentLocal = local(segmentStart);
      for (
        let at = interval.startAt + MINUTE;
        at <= interval.endAt;
        at += MINUTE
      ) {
        const point = local(at);
        if (
          point.relative !==
          segmentLocal.relative + (at - segmentStart) / MINUTE
        ) {
          if (!blockers.includes('dst_transition_requires_review'))
            blockers.push('dst_transition_requires_review');
          return [];
        }
        if (at === interval.endAt || point.date !== segmentLocal.date) {
          projected.push({
            startMinute: segmentLocal.relative,
            endMinute: point.relative,
          });
          if (slices)
            result.workSlices.push({
              date: segmentLocal.date,
              startAt: segmentStart,
              endAt: at,
              startMinute: segmentLocal.minute,
              endMinute: segmentLocal.minute + (at - segmentStart) / MINUTE,
              eventIds: [...interval.eventIds],
            });
          segmentStart = at;
          segmentLocal = point;
        }
      }
    }
    return projected;
  }
  result.observed = project(work, true);
  result.actualBreaks = project(breaks, false);
  if (blockers.length) {
    result.observed = [];
    result.actualBreaks = [];
    result.workSlices = [];
  }
  // Defensive invariant: a slice never smuggles a third date into draft sources.
  if (
    result.workSlices.some(
      (x) => x.date !== input.businessDate && x.date !== lastDate
    )
  ) {
    result.observed = [];
    result.actualBreaks = [];
    result.workSlices = [];
    blockers.push('outside_business_window');
  }
  return result;
}
