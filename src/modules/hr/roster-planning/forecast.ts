import type {
  PlanningForecastWindow,
  PlanningKernelForecast,
  PlanningKernelInput,
} from './kernel-contract';
import {
  dateOf,
  dateRange,
  DAY,
  planningWindow,
  plusDay,
  projectPlanningDuty,
} from './kernel-shared';
import { validatePlanningInput } from './kernel-validation';

/** Current planned quantities only. Empty known dates mean no published planned
 * work, not absence or zero actual attendance. Unknown sources stay null. */
export function forecastRosterPerson(
  input: PlanningKernelInput,
  personId: string
): PlanningKernelForecast {
  validatePlanningInput(input, false);
  const person = input.people.find((row) => row.id === personId);
  if (!person)
    throw new RangeError('Forecast person is outside the supplied scope');
  const amounts = new Map<string, number>(),
    sources = new Map<string, Set<string>>();
  for (const duty of input.fixedDuties.filter(
    (row) => row.personId === personId
  )) {
    for (const slice of projectPlanningDuty(duty.businessDate, duty.rule)
      .slices) {
      amounts.set(slice.date, (amounts.get(slice.date) ?? 0) + slice.minutes);
      const ids = sources.get(slice.date) ?? new Set<string>();
      ids.add(duty.id);
      sources.set(slice.date, ids);
    }
  }
  const unknown = new Map<string, Set<string>>();
  const occupied = input.fixedDuties
    .filter((row) => row.personId === personId)
    .map((row) => projectPlanningDuty(row.businessDate, row.rule))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 0; i < occupied.length; i++)
    for (let j = i + 1; j < occupied.length; j++) {
      const left = occupied[i],
        right = occupied[j];
      if (right.start >= left.end) break;
      const start = Math.max(left.start, right.start),
        end = Math.min(left.end, right.end);
      for (
        let day = Math.floor(start / DAY);
        day <= Math.floor((end - 1) / DAY);
        day++
      ) {
        const date = dateOf(day),
          codes = unknown.get(date) ?? new Set<string>();
        codes.add('overlapping_roster_duties');
        unknown.set(date, codes);
      }
    }
  for (const day of person.unknownDates)
    for (const date of [day.date, plusDay(day.date, 1)]) {
      const codes = unknown.get(date) ?? new Set<string>();
      day.codes.forEach((code) => codes.add(code));
      unknown.set(date, codes);
    }
  const days = dateRange(input.startOn, input.endOn).map((date) => ({
    date,
    plannedNetMinutes: unknown.has(date) ? null : (amounts.get(date) ?? 0),
    sourceIds: [...(sources.get(date) ?? [])].sort(),
    unknownCodes: [...(unknown.get(date) ?? [])].sort(),
  }));
  const windows: PlanningForecastWindow[] = [];
  for (const window of ['day', 'week', 'month'] as const) {
    const distinct = new Map<string, ReturnType<typeof planningWindow>>();
    for (const day of days) {
      const span = planningWindow(
        day.date,
        window,
        input.constraints.weekStartsOn
      );
      distinct.set(span.startOn, span);
    }
    for (const span of distinct.values()) {
      const coverageComplete =
        input.contextStartOn <= plusDay(span.startOn, -1) &&
        input.contextEndOn >= span.endOn;
      const dates = dateRange(span.startOn, span.endOn);
      const plannedNetMinutes =
        coverageComplete && !dates.some((date) => unknown.has(date))
          ? dates.reduce((sum, date) => sum + (amounts.get(date) ?? 0), 0)
          : null;
      const maxMinutes =
        window === 'day'
          ? input.constraints.maxNetMinutesPerDay
          : window === 'week'
            ? input.constraints.maxNetMinutesPerWeek
            : input.constraints.maxNetMinutesPerMonth;
      windows.push({
        window,
        ...span,
        plannedNetMinutes,
        maxMinutes,
        overByMinutes:
          plannedNetMinutes === null || maxMinutes === null
            ? null
            : Math.max(0, plannedNetMinutes - maxMinutes),
        coverageComplete,
      });
    }
  }
  return {
    measurementBasis: 'local_clock_minutes',
    quantity: 'planned_net_minutes',
    personId,
    startOn: input.startOn,
    endOn: input.endOn,
    totalPlannedNetMinutes: days.some((day) => day.plannedNetMinutes === null)
      ? null
      : days.reduce((sum, day) => sum + day.plannedNetMinutes!, 0),
    days,
    windows,
    actualIncluded: false,
  };
}
