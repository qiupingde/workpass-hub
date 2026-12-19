import type { PayrollSettlementTimeSlice } from '@/config/hr/payroll-settlement';
import type { WorkQuantityBuckets } from '@/config/hr/work-quantities';

import { PAYROLL_WORK_BUCKETS } from '../payroll-settlement/math-time';
import { projectCandidateTime } from './candidate-time-attribution';

type Segment = {
  sliceId: string;
  projectId: string;
  groupId: string;
  jobId: string;
  startMinute: number;
  endMinute: number;
  minutes: WorkQuantityBuckets;
};
const empty = (): WorkQuantityBuckets => ({
  normal: 0,
  early_ot: 0,
  late_ot: 0,
  rest_day: 0,
  public_holiday: 0,
});
const id = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 300 &&
  value.trim() === value;
/**
 * Review-only reconciliation of explicitly attested segments against frozen
 * slice totals. A caller must separately authenticate the complete snapshot,
 * segment evidence, company/employee and project hierarchy. Category amounts
 * and deduction positions cannot be inferred or proven from slice totals.
 * Never use this candidate to calculate or publish payroll/cost amounts.
 */
export function reconcileCandidateSplitTime(input: {
  periodStart: string;
  periodEnd: string;
  slices: PayrollSettlementTimeSlice[];
  segments: Segment[];
}) {
  if (!input || !Array.isArray(input.segments) || input.segments.length > 10000)
    throw new Error('cost_invalid_segment_input');
  // Reuse existing date, bucket, overlap and frozen-slice validation.
  projectCandidateTime({ ...input, assignments: [] });
  const included = input.slices.filter((s) => s.includedInPeriod);
  const byId = new Map(included.map((s) => [s.id, s]));
  const ranges = new Map<string, Segment[]>();
  const assigned = new Map<string, WorkQuantityBuckets>();
  const totals = new Map<
    string,
    {
      projectId: string;
      groupId: string;
      jobId: string;
      minutes: WorkQuantityBuckets;
    }
  >();
  for (const seg of input.segments) {
    if (
      !seg ||
      !id(seg.sliceId) ||
      !id(seg.projectId) ||
      !id(seg.groupId) ||
      !id(seg.jobId)
    )
      throw new Error('cost_invalid_segment');
    const slice = byId.get(seg.sliceId);
    if (
      !slice ||
      !Number.isInteger(seg.startMinute) ||
      !Number.isInteger(seg.endMinute) ||
      seg.startMinute < slice.startMinute ||
      seg.endMinute > slice.endMinute ||
      seg.startMinute >= seg.endMinute ||
      !seg.minutes ||
      Object.keys(seg.minutes).sort().join(',') !==
        [...PAYROLL_WORK_BUCKETS].sort().join(',')
    )
      throw new Error('cost_invalid_segment');
    const sum = assigned.get(seg.sliceId) ?? empty();
    let duration = 0;
    for (const key of PAYROLL_WORK_BUCKETS) {
      const n = seg.minutes[key];
      if (!Number.isSafeInteger(n) || n < 0)
        throw new Error('cost_invalid_segment');
      duration += n;
      sum[key] += n;
      if (sum[key] > slice.after[key])
        throw new Error('cost_segment_exceeds_slice');
    }
    if (!duration || duration > seg.endMinute - seg.startMinute)
      throw new Error('cost_invalid_segment');
    assigned.set(seg.sliceId, sum);
    const list = ranges.get(seg.sliceId) ?? [];
    list.push(seg);
    ranges.set(seg.sliceId, list);
    const key = JSON.stringify([seg.projectId, seg.groupId, seg.jobId]);
    const row = totals.get(key) ?? {
      projectId: seg.projectId,
      groupId: seg.groupId,
      jobId: seg.jobId,
      minutes: empty(),
    };
    for (const bucket of PAYROLL_WORK_BUCKETS)
      row.minutes[bucket] += seg.minutes[bucket];
    totals.set(key, row);
  }
  for (const segments of ranges.values()) {
    segments.sort(
      (a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute
    );
    for (let i = 1; i < segments.length; i++)
      if (segments[i]!.startMinute < segments[i - 1]!.endMinute)
        throw new Error('cost_overlapping_segments');
  }
  const remaining = included.map((slice) => {
    const used = assigned.get(slice.id) ?? empty(),
      minutes = empty();
    for (const key of PAYROLL_WORK_BUCKETS)
      minutes[key] = slice.after[key] - used[key];
    return { sliceId: slice.id, minutes };
  });
  return {
    // Equality only reconciles the declared totals; it does not authenticate them.
    declaredMinutesReconciled:
      included.length > 0 &&
      remaining.every((r) =>
        PAYROLL_WORK_BUCKETS.every((k) => r.minutes[k] === 0)
      ),
    remaining,
    jobs: [...totals.values()].sort((a, b) =>
      JSON.stringify([a.projectId, a.groupId, a.jobId]).localeCompare(
        JSON.stringify([b.projectId, b.groupId, b.jobId])
      )
    ),
  };
}
