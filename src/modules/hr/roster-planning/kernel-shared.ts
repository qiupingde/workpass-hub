import type {
  PlanningConstraintIssue,
  PlanningDutyRule,
  PlanningFixedDuty,
  PlanningKernelConstraints,
  PlanningKernelDemand,
  PlanningKernelInput,
  PlanningKernelPerson,
  PlanningRejectionCode,
} from './kernel-contract';

export const DAY = 1440;
export function dayNumber(value: string) {
  const stamp = Date.parse(`${value}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(stamp) ||
    new Date(stamp).toISOString().slice(0, 10) !== value ||
    value < '1999-01-01' ||
    value > '2200-12-31'
  )
    throw new RangeError('Invalid planning date');
  return stamp / 86_400_000;
}
export function dateOf(day: number) {
  const text = new Date(day * 86_400_000).toISOString().slice(0, 10);
  dayNumber(text);
  return text;
}
export const plusDay = (date: string, amount: number) =>
  dateOf(dayNumber(date) + amount);
export function dateRange(start: string, end: string) {
  const first = dayNumber(start),
    last = dayNumber(end);
  if (last < first || last - first > 150)
    throw new RangeError('Invalid planning range');
  return Array.from({ length: last - first + 1 }, (_, i) => dateOf(first + i));
}
export function planningWindow(
  date: string,
  kind: 'day' | 'week' | 'month',
  weekStartsOn: number
) {
  const value = dayNumber(date);
  if (kind === 'day') return { startOn: date, endOn: date };
  if (kind === 'week') {
    const weekday = new Date(value * 86_400_000).getUTCDay();
    const first = value - ((weekday - weekStartsOn + 7) % 7);
    return { startOn: dateOf(first), endOn: dateOf(first + 6) };
  }
  const first = new Date(value * 86_400_000);
  first.setUTCDate(1);
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return {
    startOn: first.toISOString().slice(0, 10),
    endOn: last.toISOString().slice(0, 10),
  };
}
/** C2 and this planner measure company-local clock minutes. This is not an
 * assertion about UTC elapsed rest across a timezone offset transition. */
export function projectPlanningDuty(
  businessDate: string,
  rule: PlanningDutyRule
) {
  const origin = dayNumber(businessDate) * DAY;
  const { startMinute, endMinute } = rule;
  if (
    !Number.isInteger(startMinute) ||
    !Number.isInteger(endMinute) ||
    startMinute < 0 ||
    startMinute >= DAY ||
    endMinute <= startMinute ||
    endMinute > DAY * 2 ||
    endMinute - startMinute > DAY ||
    !Array.isArray(rule.breaks) ||
    rule.breaks.length > 12
  )
    throw new RangeError('Invalid planned duty interval');
  const breaks = [...rule.breaks]
    .map((part) => {
      if (
        !Number.isInteger(part.startMinute) ||
        !Number.isInteger(part.endMinute) ||
        part.startMinute < startMinute ||
        part.endMinute > endMinute ||
        part.endMinute <= part.startMinute
      )
        throw new RangeError('Invalid planned break');
      return { ...part };
    })
    .sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
  const merged: typeof breaks = [];
  for (const part of breaks) {
    const previous = merged.at(-1);
    if (previous && part.startMinute <= previous.endMinute)
      previous.endMinute = Math.max(previous.endMinute, part.endMinute);
    else merged.push(part);
  }
  const net: Array<{ start: number; end: number }> = [];
  let cursor = startMinute;
  for (const part of merged) {
    if (part.startMinute > cursor)
      net.push({ start: origin + cursor, end: origin + part.startMinute });
    cursor = part.endMinute;
  }
  if (cursor < endMinute)
    net.push({ start: origin + cursor, end: origin + endMinute });
  const byDate = new Map<string, number>();
  for (const interval of net) {
    let from = interval.start;
    while (from < interval.end) {
      const day = Math.floor(from / DAY),
        to = Math.min(interval.end, (day + 1) * DAY),
        date = dateOf(day);
      byDate.set(date, (byDate.get(date) ?? 0) + to - from);
      from = to;
    }
  }
  return {
    start: origin + startMinute,
    end: origin + endMinute,
    net,
    slices: [...byDate].map(([date, minutes]) => ({ date, minutes })),
    totalMinutes: [...byDate.values()].reduce(
      (sum, minutes) => sum + minutes,
      0
    ),
    occupancyDates: dateRange(
      dateOf(Math.floor((origin + startMinute) / DAY)),
      dateOf(Math.floor((origin + endMinute - 1) / DAY))
    ),
    normalizedRule: { startMinute, endMinute, breaks: merged },
  };
}
export function requiredPlanningContext(
  startOn: string,
  endOn: string,
  constraints: PlanningKernelConstraints,
  includeDisplayWindows = true
) {
  const tail = plusDay(endOn, 1);
  const margin = Math.max(
    1,
    Math.ceil(constraints.minRestMinutes / DAY),
    constraints.maxConsecutiveDays ?? 0
  );
  // The boundary date itself can contain work from an overnight duty that
  // started one business day earlier. Load that origin as well.
  let first = plusDay(startOn, -margin - 1),
    last = plusDay(tail, margin);
  for (const kind of ['week', 'month'] as const) {
    if (
      !includeDisplayWindows &&
      (kind === 'week'
        ? constraints.maxNetMinutesPerWeek
        : constraints.maxNetMinutesPerMonth) === null
    )
      continue;
    const left = planningWindow(startOn, kind, constraints.weekStartsOn),
      right = planningWindow(tail, kind, constraints.weekStartsOn);
    // A duty starting the previous evening can contribute after midnight.
    const windowSourceStart = plusDay(left.startOn, -1);
    if (windowSourceStart < first) first = windowSourceStart;
    if (right.endOn > last) last = right.endOn;
  }
  return { startOn: first, endOn: last };
}
export function covered(
  date: string,
  windows: ReadonlyArray<{ startOn: string; endOn: string | null }>
) {
  return windows.some(
    (window) =>
      window.startOn <= date && (window.endOn === null || window.endOn >= date)
  );
}
export function sameRule(
  left: PlanningDutyRule,
  right: PlanningDutyRule,
  date: string
) {
  return (
    JSON.stringify(projectPlanningDuty(date, left).normalizedRule) ===
    JSON.stringify(projectPlanningDuty(date, right).normalizedRule)
  );
}
export function fixedFor(
  input: PlanningKernelInput,
  personId: string,
  date: string
) {
  return (
    input.fixedDuties.find(
      (duty) => duty.personId === personId && duty.businessDate === date
    ) ?? null
  );
}
/** A positive return is a constraint rejection, not an authorization decision. */
export function staticRejection(
  input: PlanningKernelInput,
  person: PlanningKernelPerson,
  demand: PlanningKernelDemand
): PlanningRejectionCode | null {
  if (!person.active) return 'inactive_person';
  const projected = projectPlanningDuty(demand.businessDate, demand.rule);
  if (
    projected.occupancyDates.some(
      (date) =>
        !covered(
          date,
          person.sites.filter((site) => site.siteId === demand.siteId)
        )
    )
  )
    return 'site_unavailable';
  if (
    demand.requiredSkillIds.some((skillId) =>
      projected.occupancyDates.some(
        (date) =>
          !covered(
            date,
            person.qualifications.filter((skill) => skill.skillId === skillId)
          )
      )
    )
  )
    return 'skill_unavailable';
  const context = requiredPlanningContext(
    demand.businessDate,
    demand.businessDate,
    input.constraints,
    false
  );
  if (
    person.unknownDates.some(
      (day) => day.date >= context.startOn && day.date <= context.endOn
    )
  )
    return 'unknown_context';
  const fixed = fixedFor(input, person.id, demand.businessDate);
  if (
    fixed &&
    (fixed.siteId !== demand.siteId ||
      fixed.shiftId !== demand.shiftId ||
      !sameRule(fixed.rule, demand.rule, demand.businessDate))
  )
    return 'fixed_duty_mismatch';
  if (
    !fixed &&
    person.unavailable.some((day) => day.date === demand.businessDate)
  )
    return 'unavailable_day';
  for (const absence of input.absences) {
    if (absence.personId !== person.id) continue;
    const origin = dayNumber(absence.date) * DAY;
    if (
      projected.net.some(
        (part) =>
          part.start < origin + absence.endMinute &&
          part.end > origin + absence.startMinute
      )
    )
      return 'approved_leave';
  }
  return null;
}
export function workByDate(duties: readonly PlanningFixedDuty[]) {
  const result = new Map<string, number>();
  for (const duty of duties)
    for (const part of projectPlanningDuty(duty.businessDate, duty.rule).slices)
      result.set(part.date, (result.get(part.date) ?? 0) + part.minutes);
  return result;
}
/** Checks the complete result, including both neighbors and full cap windows.
 * Baseline contradictions in the affected horizon are reported, never waived. */
export function constraintIssues(
  input: PlanningKernelInput,
  personId: string,
  duties: readonly PlanningFixedDuty[]
): PlanningConstraintIssue[] {
  const c = input.constraints,
    issues: PlanningConstraintIssue[] = [];
  const first = dayNumber(input.startOn),
    last = dayNumber(input.endOn) + 1;
  const projected = duties
    .map((duty) => ({
      duty,
      value: projectPlanningDuty(duty.businessDate, duty.rule),
    }))
    .sort((a, b) => a.value.start - b.value.start || a.value.end - b.value.end);
  const relevant = (start: number, end: number) =>
    Math.floor(start / DAY) <= last && Math.floor((end - 1) / DAY) >= first;
  const add = (
    code: PlanningRejectionCode,
    startOn: string,
    endOn: string,
    observed: number,
    limit: number
  ) => issues.push({ code, personId, startOn, endOn, observed, limit });
  // Every overlapping pair matters; a long outer interval can contain a short one.
  for (let i = 0; i < projected.length; i++)
    for (let j = i + 1; j < projected.length; j++) {
      const left = projected[i].value,
        right = projected[j].value;
      const gap = right.start - left.end;
      if (gap >= c.minRestMinutes) break;
      if (!relevant(left.start, right.end)) continue;
      if (gap < 0)
        add(
          'overlapping_duty',
          projected[i].duty.businessDate,
          projected[j].duty.businessDate,
          -gap,
          0
        );
      else
        add(
          'minimum_rest',
          projected[i].duty.businessDate,
          projected[j].duty.businessDate,
          gap,
          c.minRestMinutes
        );
    }
  const amounts = workByDate(duties);
  if (c.maxConsecutiveDays !== null) {
    const working = [...amounts]
      .filter(([, minutes]) => minutes > 0)
      .map(([date]) => dayNumber(date))
      .sort((a, b) => a - b);
    let start = 0;
    for (let i = 0; i < working.length; i++) {
      if (i === 0 || working[i] !== working[i - 1] + 1) start = i;
      const endOfStreak =
        i === working.length - 1 || working[i + 1] !== working[i] + 1;
      if (
        endOfStreak &&
        i - start + 1 > c.maxConsecutiveDays &&
        working[start] <= last &&
        working[i] >= first
      )
        add(
          'consecutive_days',
          dateOf(working[start]),
          dateOf(working[i]),
          i - start + 1,
          c.maxConsecutiveDays
        );
    }
  }
  for (const kind of ['day', 'week', 'month'] as const) {
    const limit =
      kind === 'day'
        ? c.maxNetMinutesPerDay
        : kind === 'week'
          ? c.maxNetMinutesPerWeek
          : c.maxNetMinutesPerMonth;
    if (limit === null) continue;
    const windows = new Map<string, ReturnType<typeof planningWindow>>();
    for (const date of dateRange(input.startOn, plusDay(input.endOn, 1))) {
      const window = planningWindow(date, kind, c.weekStartsOn);
      windows.set(window.startOn, window);
    }
    for (const window of windows.values()) {
      const total = [...amounts]
        .filter(([date]) => date >= window.startOn && date <= window.endOn)
        .reduce((sum, [, minutes]) => sum + minutes, 0);
      if (total > limit)
        add(`${kind}_limit`, window.startOn, window.endOn, total, limit);
    }
  }
  return issues;
}
