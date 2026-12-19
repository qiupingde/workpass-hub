import type {
  WorkQuantityAdjustmentDefinition,
  WorkQuantityAllowanceDefinition,
  WorkQuantityBuckets,
  WorkQuantityRichMetrics,
  WorkQuantitySourceDay,
} from '@/config/hr/work-quantities';

export const quantityBuckets = [
  'normal',
  'early_ot',
  'late_ot',
  'rest_day',
  'public_holiday',
] as const;
export const zeroBuckets = (): WorkQuantityBuckets => ({
  normal: 0,
  early_ot: 0,
  late_ot: 0,
  rest_day: 0,
  public_holiday: 0,
});
export const zeroMetrics = (): WorkQuantityRichMetrics => ({
  buckets: zeroBuckets(),
  lateArrivalMinutes: 0,
  earlyDepartureMinutes: 0,
});
export const emptyAdjustment = (
  date: string
): WorkQuantityAdjustmentDefinition => ({
  code: '',
  name: '',
  effectiveFrom: date,
  effectiveUntil: null,
  applicabilityNote: '',
  basis: 'counted',
  steps: [],
  examples: [],
});
export const emptyAllowance = (
  date: string
): WorkQuantityAllowanceDefinition => ({
  code: '',
  name: '',
  effectiveFrom: date,
  effectiveUntil: null,
  applicabilityNote: '',
  measurement: 'canonical_work',
  unit: 'occurrence',
  occurrence: 'calendar_date',
  perSite: false,
  minimumMinutes: 0,
  dayMode: 'whole',
  dailyMinutes: 1,
  fixedPeriod: 'calendar_month',
  proration: 'calendar_days',
  maximumQuantity: null,
  stackingGroup: '',
  allowStacking: false,
  rate: { currency: '', minorUnits: 0, per: { numerator: 1, denominator: 1 } },
  examples: [],
});
export function finiteInputs(value: unknown): boolean {
  if (typeof value === 'number') return Number.isSafeInteger(value);
  if (Array.isArray(value)) return value.every(finiteInputs);
  if (value && typeof value === 'object')
    return Object.values(value).every(finiteInputs);
  return true;
}
/** Example source days are keyed by date (the server rejects duplicates, and
 * rich days and sessions link to a day by businessDate), so a new day takes
 * the first date of the period that no other day uses, or null when none is
 * free. */
export function nextExampleDate(
  period: { startOn: string; endOn: string },
  days: Pick<WorkQuantitySourceDay, 'date'>[]
): string | null {
  const used = new Set(days.map((d) => d.date));
  const start = Date.parse(period.startOn + 'T00:00:00Z'),
    end = Date.parse(period.endOn + 'T00:00:00Z');
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  for (let t = start, n = 0; t <= end && n < 400; t += 86_400_000, n++) {
    const date = new Date(t).toISOString().slice(0, 10);
    if (!used.has(date)) return date;
  }
  return null;
}
/** True when another example day already uses this date, so renaming day
 * `index` to it would merge its rich data and sessions into that day. */
export function exampleDateTaken(
  days: Pick<WorkQuantitySourceDay, 'date'>[],
  index: number,
  date: string
) {
  return days.some((d, i) => i !== index && d.date === date);
}
export function sumExampleDay(
  day: WorkQuantitySourceDay
): WorkQuantitySourceDay {
  return {
    ...day,
    normalMinutes: day.sites.reduce((n, s) => n + s.normalMinutes, 0),
    overtimeMinutes: day.sites.reduce((n, s) => n + s.overtimeMinutes, 0),
    timesheetIds: day.sites.flatMap((s) => s.timesheetIds),
  };
}
export function moveItem<T>(
  rows: readonly T[],
  index: number,
  delta: number
): T[] {
  const out = [...rows];
  const next = index + delta;
  if (index < 0 || index >= out.length || next < 0 || next >= out.length)
    return out;
  [out[index], out[next]] = [out[next], out[index]];
  return out;
}

/** Only supports source allocations the server can prove; never invent a site/session split. */
export function changeAllowanceMeasurement(
  value: WorkQuantityAllowanceDefinition,
  measurement: WorkQuantityAllowanceDefinition['measurement']
): WorkQuantityAllowanceDefinition {
  return {
    ...value,
    measurement,
    ...(measurement === 'adjusted_eligible'
      ? { perSite: false, occurrence: 'calendar_date' as const }
      : measurement === 'canonical_overtime'
        ? { occurrence: 'calendar_date' as const }
        : {}),
  };
}
export function changeAllowanceUnit(
  value: WorkQuantityAllowanceDefinition,
  unit: WorkQuantityAllowanceDefinition['unit']
): WorkQuantityAllowanceDefinition {
  return {
    ...value,
    unit,
    ...(unit === 'fixed_period' ? { perSite: false } : {}),
    ...(unit !== 'day'
      ? {
          dailyMinutes: Number.isFinite(value.dailyMinutes)
            ? value.dailyMinutes
            : 1,
        }
      : {}),
  };
}
