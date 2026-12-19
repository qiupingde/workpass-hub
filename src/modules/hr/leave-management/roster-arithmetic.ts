import type { LeaveSegmentDto } from '@/config/hr/leave-management';
import type { ScheduleDayRule, ScheduleInterval } from '@/config/hr/scheduling';

/** Internal arithmetic only. Not wired to leave preview/submission: the current
 * persisted leave model and guards cannot yet represent multiple intervals per day. */
export type RosterLeaveDay = {
  businessDate: string;
  eligibility: 'charge' | 'exclude' | 'unknown';
  roster: 'selected' | 'unassigned' | 'conflict';
  rule: ScheduleDayRule | null;
};
type Selection =
  | { unit: 'day' }
  | { unit: 'half_day'; half: 'first' | 'second'; split: 'paid_minutes' }
  | {
      unit: 'hours';
      startMinute: number;
      endMinute: number;
      basis: 'business_date';
      breakTreatment: 'exclude';
    };

function validDate(date: string) {
  const value = new Date(`${date}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !Number.isNaN(value.valueOf()) &&
    value.toISOString().slice(0, 10) === date
  );
}
function nextDate(date: string) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}
function whole(n: number) {
  return Number.isInteger(n);
}
function plannedIntervals(rule: ScheduleDayRule): ScheduleInterval[] {
  if (
    !['work', 'rest', 'non_work'].includes(rule.dayType) ||
    !Array.isArray(rule.breaks)
  )
    throw new Error('Invalid roster rule.');
  if (rule.dayType !== 'work') {
    if (
      rule.startMinute !== null ||
      rule.endMinute !== null ||
      rule.breaks.length
    )
      throw new Error('Invalid non-working roster rule.');
    return [];
  }
  const { startMinute: start, endMinute: end } = rule;
  if (
    start === null ||
    end === null ||
    !whole(start) ||
    !whole(end) ||
    start < 0 ||
    start >= 1440 ||
    end <= start ||
    end > 2880 ||
    end - start > 1440
  )
    throw new Error('Invalid roster work interval.');
  const breaks = [...rule.breaks].sort(
    (a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute
  );
  let cursor = start;
  const out: ScheduleInterval[] = [];
  for (const item of breaks) {
    if (
      !whole(item.startMinute) ||
      !whole(item.endMinute) ||
      item.startMinute < cursor ||
      item.endMinute <= item.startMinute ||
      item.endMinute > end
    )
      throw new Error('Invalid or overlapping roster breaks.');
    if (cursor < item.startMinute)
      out.push({ startMinute: cursor, endMinute: item.startMinute });
    cursor = item.endMinute;
  }
  if (cursor < end) out.push({ startMinute: cursor, endMinute: end });
  if (!out.length) throw new Error('Roster has no chargeable working time.');
  return out;
}
function halfIntervals(
  intervals: ScheduleInterval[],
  half: 'first' | 'second'
) {
  const total = intervals.reduce(
    (sum, item) => sum + item.endMinute - item.startMinute,
    0
  );
  if (total % 2)
    throw new Error(
      'Half-day requires an even number of scheduled working minutes.'
    );
  const midpoint = total / 2;
  let cursor = 0;
  return intervals.flatMap((item) => {
    const length = item.endMinute - item.startMinute;
    const from = half === 'first' ? 0 : midpoint;
    const to = half === 'first' ? midpoint : total;
    const low = Math.max(cursor, from),
      high = Math.min(cursor + length, to);
    const segment =
      low < high
        ? [
            {
              startMinute: item.startMinute + low - cursor,
              endMinute: item.startMinute + high - cursor,
            },
          ]
        : [];
    cursor += length;
    return segment;
  });
}

/** Calculates real paid schedule intervals using explicit upstream decisions.
 * Business dates select shift starts; endMinute can extend into the next day.
 * Half-day means half of paid minutes, not a civil morning/afternoon. This
 * arithmetic does not establish permission, schedule freshness, policy, public
 * holiday, balance or write safety and must not be used as a submission path. */
export function calculateRosterLeaveWithOrigins(
  days: RosterLeaveDay[],
  selection: Selection
): Array<LeaveSegmentDto & { businessDate: string }> {
  if (
    !selection ||
    !['day', 'half_day', 'hours'].includes(selection.unit) ||
    (selection.unit === 'half_day' &&
      (selection.split !== 'paid_minutes' ||
        !['first', 'second'].includes(selection.half))) ||
    (selection.unit === 'hours' &&
      (selection.basis !== 'business_date' ||
        selection.breakTreatment !== 'exclude'))
  )
    throw new Error('Unsupported leave calculation selection.');
  if (
    !days.length ||
    days.length > 31 ||
    (selection.unit !== 'day' && days.length !== 1)
  )
    throw new Error('Invalid requested roster days.');
  const seen = new Set<string>();
  const result: Array<LeaveSegmentDto & { businessDate: string }> = [];
  for (const day of days) {
    if (!validDate(day.businessDate) || seen.has(day.businessDate))
      throw new Error('Invalid or duplicate business date.');
    seen.add(day.businessDate);
    if (!['charge', 'exclude'].includes(day.eligibility))
      throw new Error('Calendar eligibility is unknown.');
    if (day.eligibility === 'exclude') continue;
    if (day.roster !== 'selected' || !day.rule)
      throw new Error('A resolved roster is required.');
    if (
      (new Date(`${day.businessDate}T00:00:00Z`).getUTCDay() || 7) !==
      day.rule.weekday
    )
      throw new Error('Roster weekday does not match the business date.');
    let intervals = plannedIntervals(day.rule);
    if (selection.unit === 'half_day')
      intervals = halfIntervals(intervals, selection.half);
    if (selection.unit === 'hours') {
      if (
        !whole(selection.startMinute) ||
        !whole(selection.endMinute) ||
        selection.startMinute < 0 ||
        selection.endMinute > 2880 ||
        selection.startMinute >= selection.endMinute
      )
        throw new Error('Invalid hourly leave interval.');
      if (
        day.rule.dayType !== 'work' ||
        day.rule.startMinute === null ||
        day.rule.endMinute === null ||
        selection.startMinute < day.rule.startMinute ||
        selection.endMinute > day.rule.endMinute
      )
        throw new Error('Hourly leave must fit the roster shift.');
      intervals = intervals.flatMap((v) => {
        const start = Math.max(v.startMinute, selection.startMinute),
          end = Math.min(v.endMinute, selection.endMinute);
        return start < end ? [{ startMinute: start, endMinute: end }] : [];
      });
    }
    for (const interval of intervals) {
      const boundaries =
        interval.startMinute < 1440 && interval.endMinute > 1440
          ? [
              { startMinute: interval.startMinute, endMinute: 1440 },
              { startMinute: 1440, endMinute: interval.endMinute },
            ]
          : [interval];
      for (const part of boundaries) {
        const next = part.startMinute >= 1440,
          startMinute = part.startMinute - (next ? 1440 : 0),
          endMinute = part.endMinute - (next ? 1440 : 0);
        result.push({
          date: next ? nextDate(day.businessDate) : day.businessDate,
          businessDate: day.businessDate,
          startMinute,
          endMinute,
          chargeMinutes: endMinute - startMinute,
        });
      }
    }
  }
  result.sort(
    (a, b) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute
  );
  for (let i = 1; i < result.length; i++)
    if (
      result[i].date === result[i - 1].date &&
      result[i].startMinute < result[i - 1].endMinute
    )
      throw new Error('Roster work intervals overlap.');
  if (!result.length)
    throw new Error('The requested dates contain no chargeable working time.');
  return result;
}

/** Compatibility for existing internal comparisons. The source-aware result
 * retains the actual roster business date, including after midnight. */
export function calculateRosterLeave(
  days: RosterLeaveDay[],
  selection: Selection
): LeaveSegmentDto[] {
  return calculateRosterLeaveWithOrigins(days, selection).map(
    ({ businessDate: _businessDate, ...segment }) => segment
  );
}
