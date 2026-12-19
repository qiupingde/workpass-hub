import type { PayrollSettlementTimeSlice } from '@/config/hr/payroll-settlement';
import type { WorkQuantityBuckets } from '@/config/hr/work-quantities';

import { PAYROLL_WORK_BUCKETS } from '../payroll-settlement/math-time';

type Attribution = {
  sliceId: string;
  projectId: string;
  groupId: string;
  jobId: string;
};
const empty = (): WorkQuantityBuckets => ({
  normal: 0,
  early_ot: 0,
  late_ot: 0,
  rest_day: 0,
  public_holiday: 0,
});
const identifier = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 300 &&
  value === value.trim();
const validDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^(20|21)\d\d-\d\d-\d\d$/.test(value))
    return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
};
function checkedBuckets(value: WorkQuantityBuckets): WorkQuantityBuckets {
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).sort().join(',') !==
      [...PAYROLL_WORK_BUCKETS].sort().join(',')
  )
    throw new Error('cost_invalid_time_buckets');
  for (const key of PAYROLL_WORK_BUCKETS)
    if (
      !Number.isSafeInteger(value[key]) ||
      value[key] < 0 ||
      value[key] > 1440
    )
      throw new Error('cost_invalid_time_buckets');
  return value;
}

/**
 * Review-only projection of a single employee's verified frozen slices. The
 * caller must authenticate the snapshot, date range, employee and hierarchy.
 * Missing assignments remain explicit; no money or OT multiplier is inferred.
 * A slice may have only one assignment; split work must be recorded upstream.
 */
export function projectCandidateTime(input: {
  periodStart: string;
  periodEnd: string;
  slices: PayrollSettlementTimeSlice[];
  assignments: Attribution[];
}) {
  if (
    !input ||
    !validDate(input.periodStart) ||
    !validDate(input.periodEnd) ||
    input.periodStart > input.periodEnd ||
    !Array.isArray(input.slices) ||
    !Array.isArray(input.assignments) ||
    input.slices.length > 10000 ||
    input.assignments.length > 10000
  )
    throw new Error('cost_invalid_time_input');
  const ids = new Set<string>();
  const included = new Map<string, PayrollSettlementTimeSlice>();
  for (const slice of input.slices) {
    if (
      !slice ||
      !identifier(slice.id) ||
      !identifier(slice.timesheetId) ||
      !identifier(slice.provenanceId) ||
      !identifier(slice.siteId) ||
      !identifier(slice.policyId) ||
      ids.has(slice.id) ||
      !Number.isSafeInteger(slice.timesheetVersion) ||
      slice.timesheetVersion < 1 ||
      !validDate(slice.businessDate) ||
      !validDate(slice.actualDate) ||
      typeof slice.includedInPeriod !== 'boolean' ||
      !Number.isInteger(slice.startMinute) ||
      !Number.isInteger(slice.endMinute) ||
      slice.startMinute < 0 ||
      slice.endMinute > 1440 ||
      slice.startMinute >= slice.endMinute
    )
      throw new Error('cost_invalid_time_slice');
    ids.add(slice.id);
    const nextDate = new Date(
      Date.parse(`${slice.businessDate}T00:00:00Z`) + 86400000
    )
      .toISOString()
      .slice(0, 10);
    if (
      (slice.actualDate !== slice.businessDate &&
        slice.actualDate !== nextDate) ||
      slice.includedInPeriod !==
        (slice.actualDate >= input.periodStart &&
          slice.actualDate <= input.periodEnd)
    )
      throw new Error('cost_invalid_time_period');
    const before = checkedBuckets(slice.before),
      after = checkedBuckets(slice.after),
      deduction = checkedBuckets(slice.deduction);
    let minutes = 0;
    for (const bucket of PAYROLL_WORK_BUCKETS) {
      if (before[bucket] !== after[bucket] + deduction[bucket])
        throw new Error('cost_invalid_time_slice');
      minutes += before[bucket];
    }
    if (minutes > slice.endMinute - slice.startMinute)
      throw new Error('cost_invalid_time_slice');
    if (slice.includedInPeriod) included.set(slice.id, slice);
  }
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const ordered = [...included.values()].sort(
    (a, b) =>
      compare(a.actualDate, b.actualDate) ||
      a.startMinute - b.startMinute ||
      a.endMinute - b.endMinute ||
      compare(a.id, b.id)
  );
  for (let i = 1; i < ordered.length; i++) {
    const previous = ordered[i - 1]!,
      current = ordered[i]!;
    if (
      current.actualDate === previous.actualDate &&
      current.startMinute < previous.endMinute
    )
      throw new Error('cost_overlapping_time_slices');
  }
  const bySlice = new Map<string, Attribution>();
  for (const assignment of input.assignments) {
    if (
      !assignment ||
      !identifier(assignment.sliceId) ||
      !identifier(assignment.projectId) ||
      !identifier(assignment.groupId) ||
      !identifier(assignment.jobId) ||
      bySlice.has(assignment.sliceId) ||
      !included.has(assignment.sliceId)
    )
      throw new Error('cost_invalid_time_attribution');
    bySlice.set(assignment.sliceId, assignment);
  }
  const unassigned = ordered.filter((s) => !bySlice.has(s.id)).map((s) => s.id);
  const totals = new Map<
    string,
    {
      projectId: string;
      groupId: string;
      jobId: string;
      minutes: WorkQuantityBuckets;
    }
  >();
  for (const slice of ordered) {
    const assigned = bySlice.get(slice.id);
    if (!assigned) continue;
    const key = JSON.stringify([
      assigned.projectId,
      assigned.groupId,
      assigned.jobId,
    ]);
    const group = totals.get(key) ?? {
      projectId: assigned.projectId,
      groupId: assigned.groupId,
      jobId: assigned.jobId,
      minutes: empty(),
    };
    for (const bucket of PAYROLL_WORK_BUCKETS)
      group.minutes[bucket] += slice.after[bucket];
    totals.set(key, group);
  }
  return {
    allProvidedSlicesAssigned: ordered.length > 0 && unassigned.length === 0,
    noTimeSlices: ordered.length === 0,
    unassignedSliceIds: unassigned,
    jobs: [...totals.values()].sort((a, b) =>
      compare(
        JSON.stringify([a.projectId, a.groupId, a.jobId]),
        JSON.stringify([b.projectId, b.groupId, b.jobId])
      )
    ),
  };
}
