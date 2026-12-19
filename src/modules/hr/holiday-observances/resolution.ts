import type {
  HolidaySourceReference,
  PersonalCalendarDay,
} from '@/config/hr/holiday-observances';

export interface PersonalCalendarOccurrence {
  id: string;
  version: number;
  originalOn: string;
  status: 'active' | 'retired';
}
/** Only current confirmed rows belonging to the caller's already authorized person. */
export interface PersonalCalendarObservance {
  id: string;
  version: number;
  occurrenceId: string;
  originalOn: string;
  observedOn: string;
}
export interface PersonalCalendarResolutionInput {
  dates: readonly string[];
  calendar: {
    timezone: string;
    holidays: readonly string[];
    workingDates: readonly string[];
  };
  occurrences: readonly PersonalCalendarOccurrence[];
  observances: readonly PersonalCalendarObservance[];
}

function date(value: string): void {
  if (
    !/^(20|21)\d{2}-(0[1-9]|1[0-2])-([012]\d|3[01])$/.test(value) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
  )
    throw new RangeError('Invalid personal calendar date');
}
const validVersion = (value: number) =>
  Number.isSafeInteger(value) && value > 0;
const sourceOrder = (a: HolidaySourceReference, b: HolidaySourceReference) =>
  a.originalOn.localeCompare(b.originalOn) ||
  a.observedOn.localeCompare(b.observedOn) ||
  (a.observanceId ?? '').localeCompare(b.observanceId ?? '') ||
  (a.occurrenceId ?? '').localeCompare(b.occurrenceId ?? '');

/**
 * Pure date classification. No permissions, schedules, attendance, accrual or pay.
 * The loader supplies all confirmed relationships touching either side of the
 * requested dates; missing relationships must not be inferred from a paged list.
 * A legacy company date can lack a materialized occurrence. A personal override
 * cannot. Broken or competing sources mark both affected dates unknown.
 */
export function resolvePersonalCalendarDays(
  input: PersonalCalendarResolutionInput
): PersonalCalendarDay[] {
  if (input.dates.length > 366)
    throw new RangeError(
      'Personal calendar resolution is limited to 366 dates'
    );
  const dates = [...new Set(input.dates)],
    holidays = new Set(input.calendar.holidays),
    working = new Set(input.calendar.workingDates);
  for (const value of [...dates, ...holidays, ...working]) date(value);
  const occurrencesById = new Map<string, PersonalCalendarOccurrence[]>(),
    occurrencesByDate = new Map<string, PersonalCalendarOccurrence[]>();
  for (const occurrence of input.occurrences) {
    date(occurrence.originalOn);
    occurrencesById.set(occurrence.id, [
      ...(occurrencesById.get(occurrence.id) ?? []),
      occurrence,
    ]);
    occurrencesByDate.set(occurrence.originalOn, [
      ...(occurrencesByDate.get(occurrence.originalOn) ?? []),
      occurrence,
    ]);
  }
  const rows = new Map<string, PersonalCalendarDay>();
  for (const value of dates) {
    const matches = occurrencesByDate.get(value) ?? [],
      occurrence = matches.length === 1 ? matches[0] : undefined,
      holiday = holidays.has(value),
      override = working.has(value);
    rows.set(value, {
      date: value,
      timezone: input.calendar.timezone,
      holiday: holiday && !override,
      workingOverride: override,
      classification: override
        ? 'working_override'
        : holiday
          ? 'public_holiday'
          : 'ordinary',
      sources: holiday
        ? [
            {
              occurrenceId: occurrence?.id ?? null,
              occurrenceVersion: occurrence?.version ?? null,
              originalOn: value,
              observedOn: value,
              kind: 'company_calendar',
              observanceId: null,
              observanceVersion: null,
              canOpenRecord: false,
            },
          ]
        : [],
      reasonCodes: [
        override
          ? 'company_working_override'
          : holiday
            ? 'company_public_holiday'
            : 'ordinary_calendar_date',
      ],
    });
  }
  const conflict = (affected: readonly string[], code: string) => {
    for (const value of affected) {
      const row = rows.get(value);
      if (!row) continue;
      row.holiday = null;
      row.workingOverride = null;
      row.classification = 'conflict';
      row.reasonCodes.push(code);
    }
  };
  for (const value of dates) {
    const matches = occurrencesByDate.get(value) ?? [];
    if (
      holidays.has(value) &&
      matches.length &&
      (matches.length !== 1 ||
        matches[0].status !== 'active' ||
        !matches[0].id ||
        !validVersion(matches[0].version) ||
        occurrencesById.get(matches[0].id)?.length !== 1)
    )
      conflict([value], 'holiday_occurrence_conflict');
  }
  const countBy = (key: (row: PersonalCalendarObservance) => string) => {
    const counts = new Map<string, number>();
    for (const row of input.observances)
      counts.set(key(row), (counts.get(key(row)) ?? 0) + 1);
    return counts;
  };
  const ids = countBy((v) => v.id),
    roots = countBy((v) => v.occurrenceId),
    origins = countBy((v) => v.originalOn),
    targets = countBy((v) => v.observedOn);
  for (const observed of input.observances) {
    date(observed.originalOn);
    date(observed.observedOn);
    const affected = [observed.originalOn, observed.observedOn],
      matches = occurrencesById.get(observed.occurrenceId) ?? [],
      occurrence = matches.length === 1 ? matches[0] : undefined,
      codes: string[] = [];
    if (
      !observed.id ||
      !validVersion(observed.version) ||
      !occurrence ||
      !validVersion(occurrence.version) ||
      occurrence.status !== 'active' ||
      occurrence.originalOn !== observed.originalOn ||
      (occurrencesByDate.get(observed.originalOn)?.length ?? 0) !== 1 ||
      !holidays.has(observed.originalOn) ||
      working.has(observed.originalOn) ||
      observed.originalOn === observed.observedOn
    )
      codes.push('holiday_observance_source_conflict');
    if (
      ids.get(observed.id)! > 1 ||
      roots.get(observed.occurrenceId)! > 1 ||
      origins.get(observed.originalOn)! > 1 ||
      targets.get(observed.observedOn)! > 1
    )
      codes.push('holiday_observance_collision');
    if (holidays.has(observed.observedOn))
      codes.push('holiday_target_already_public_holiday');
    if (working.has(observed.observedOn))
      codes.push('holiday_target_working_override');
    const source: HolidaySourceReference = {
      occurrenceId: occurrence?.id ?? null,
      occurrenceVersion: occurrence?.version ?? null,
      originalOn: observed.originalOn,
      observedOn: observed.observedOn,
      kind: 'personal_observance',
      observanceId: observed.id,
      observanceVersion: observed.version,
      canOpenRecord: false,
    };
    for (const value of affected) {
      const row = rows.get(value);
      if (!row) continue;
      row.sources = row.sources.filter(
        (v) =>
          v.kind !== 'company_calendar' || v.originalOn !== observed.originalOn
      );
      row.sources.push({ ...source });
    }
    if (codes.length) {
      for (const code of codes) conflict(affected, code);
      continue;
    }
    const origin = rows.get(observed.originalOn),
      target = rows.get(observed.observedOn);
    if (origin && origin.classification !== 'conflict') {
      origin.holiday = false;
      origin.classification = 'ordinary';
      origin.reasonCodes = ['holiday_moved_to_personal_date'];
    }
    if (target && target.classification !== 'conflict') {
      target.holiday = true;
      target.classification = 'public_holiday';
      target.reasonCodes = ['personal_holiday_observed'];
    }
  }
  return [...rows.values()].map((row) => ({
    ...row,
    sources: row.sources.sort(sourceOrder),
    reasonCodes: [...new Set(row.reasonCodes)].sort(),
  }));
}

/** Semantic identity excludes UI permissions, row versions and late materialization.
 * Atomic freshness is a separate loader guard over exact rows and day revisions. */
export function personalCalendarSemantics(
  days: readonly PersonalCalendarDay[]
) {
  return days.map(
    ({
      date,
      timezone,
      holiday,
      workingOverride,
      classification,
      sources,
      reasonCodes,
    }) => ({
      date,
      timezone,
      holiday,
      workingOverride,
      classification,
      sources: sources.map(({ kind, originalOn, observedOn }) => ({
        kind,
        originalOn,
        observedOn,
      })),
      reasonCodes: [...reasonCodes],
    })
  );
}
