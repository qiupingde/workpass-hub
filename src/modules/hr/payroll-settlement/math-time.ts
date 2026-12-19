import type {
  PayrollTimeAllocationInput,
  PayrollTimeAllocationResult,
  PayrollWorkBucket,
  PayrollWorkBuckets,
} from '@/config/hr/payroll-calculation';

import { fail, integer } from './math-fractions';

export const PAYROLL_WORK_BUCKETS: readonly PayrollWorkBucket[] = [
  'normal',
  'early_ot',
  'late_ot',
  'rest_day',
  'public_holiday',
];
const empty = (): PayrollWorkBuckets => ({
  normal: 0,
  early_ot: 0,
  late_ot: 0,
  rest_day: 0,
  public_holiday: 0,
});
function buckets(value: PayrollWorkBuckets) {
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).sort().join(',') !==
      [...PAYROLL_WORK_BUCKETS].sort().join(',')
  )
    fail('payroll_invalid_buckets');
  const result = empty();
  for (const key of PAYROLL_WORK_BUCKETS)
    result[key] = integer(value[key], 0, 2880);
  if (Object.values(result).reduce((sum, n) => sum + n, 0) > 2880)
    fail('payroll_invalid_buckets');
  return result;
}
const identifier = (value: unknown) => {
  if (typeof value !== 'string' || !value.trim() || value.length > 300)
    fail('payroll_time_source_invalid');
};
/**
 * A nonlinear adjustment is already evaluated once for the whole business day.
 * This explicitly configured allocation distributes its bucket deductions over
 * verified actual-date slices. It never invents timestamps for the deduction,
 * re-evaluates the adjustment separately per month, or changes canonical work.
 */
export function allocatePayrollTime(
  input: PayrollTimeAllocationInput
): PayrollTimeAllocationResult {
  if (
    !input ||
    typeof input.businessDate !== 'string' ||
    !/^(20|21)\d{2}-\d{2}-\d{2}$/.test(input.businessDate)
  )
    fail('payroll_invalid_date');
  const start = Date.parse(input.businessDate + 'T00:00:00Z');
  if (
    !Number.isFinite(start) ||
    new Date(start).toISOString().slice(0, 10) !== input.businessDate
  )
    fail('payroll_invalid_date');
  const next = new Date(start + 86400000).toISOString().slice(0, 10);
  if (!['earliest_first', 'latest_first'].includes(input.order))
    fail('payroll_adjustment_order_required');
  if (
    !Array.isArray(input.slices) ||
    input.slices.length < 1 ||
    input.slices.length > 64
  )
    fail('payroll_time_slice_capacity');
  const before = buckets(input.before),
    remaining = buckets(input.remaining),
    deducted = empty(),
    total = empty();
  for (const key of PAYROLL_WORK_BUCKETS) {
    if (remaining[key] > before[key]) fail('payroll_adjustment_increases_work');
    deducted[key] = before[key] - remaining[key];
  }
  const sources = new Set<string>(),
    times = new Set<string>();
  const slices = input.slices
    .map((slice) => {
      if (!slice || (slice.date !== input.businessDate && slice.date !== next))
        fail('payroll_time_slice_date');
      identifier(slice.sourceKey);
      identifier(slice.timesheetId);
      identifier(slice.siteId);
      if (sources.has(slice.sourceKey) || times.has(slice.timesheetId))
        fail('payroll_time_slice_duplicate');
      sources.add(slice.sourceKey);
      times.add(slice.timesheetId);
      const first = integer(slice.startMinute, 0, 1439),
        last = integer(slice.endMinute, 1, 1440);
      if (last <= first) fail('payroll_invalid_interval');
      const original = buckets(slice.buckets);
      if (Object.values(original).reduce((sum, n) => sum + n, 0) > last - first)
        fail('payroll_time_slice_minutes');
      for (const key of PAYROLL_WORK_BUCKETS) total[key] += original[key];
      return {
        ...slice,
        buckets: original,
        remaining: { ...original },
        deducted: empty(),
      };
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.startMinute - b.startMinute ||
        a.endMinute - b.endMinute ||
        a.sourceKey.localeCompare(b.sourceKey)
    );
  for (let i = 1; i < slices.length; i++)
    if (
      slices[i].date === slices[i - 1].date &&
      slices[i].startMinute < slices[i - 1].endMinute
    )
      fail('payroll_time_slice_overlap');
  for (const key of PAYROLL_WORK_BUCKETS)
    if (total[key] !== before[key]) fail('payroll_time_slice_set_incomplete');
  const ordered =
    input.order === 'earliest_first' ? slices : [...slices].reverse();
  for (const key of PAYROLL_WORK_BUCKETS) {
    let left = deducted[key];
    for (const slice of ordered) {
      const amount = Math.min(left, slice.buckets[key]);
      slice.deducted[key] = amount;
      slice.remaining[key] -= amount;
      left -= amount;
    }
    if (left !== 0) fail('payroll_time_slice_set_incomplete');
  }
  return {
    businessDate: input.businessDate,
    order: input.order,
    before,
    remaining,
    deducted,
    slices,
  };
}
