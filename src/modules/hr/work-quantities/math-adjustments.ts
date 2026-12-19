import type {
  WorkQuantityAdjustmentDefinition,
  WorkQuantityAdjustmentResult,
  WorkQuantityCalculationInput,
  WorkQuantityIssue,
  WorkQuantityRichMetrics,
} from '@/config/hr/work-quantities';

import { effectivePolicies, totalBuckets, unique } from './math-shared';
import { offsetTargetsUnworkedNormal } from './math-validation';

export function applyAdjustment(
  def: WorkQuantityAdjustmentDefinition,
  source: WorkQuantityRichMetrics,
  counted: WorkQuantityRichMetrics,
  context = {
    policyId: 'example',
    businessDate: '2000-01-01',
    calculationId: 'example',
    timesheetIds: [] as string[],
  }
): WorkQuantityAdjustmentResult {
  const before = { ...counted.buckets },
    remaining = { ...before };
  const result: WorkQuantityAdjustmentResult = {
    ...context,
    before,
    remaining,
    deductedMinutes: 0,
    unappliedMinutes: 0,
    trace: [],
  };
  for (const step of def.steps) {
    const amount =
      step.sourceMetric === 'late_arrival'
        ? source.lateArrivalMinutes
        : step.sourceMetric === 'early_departure'
          ? source.earlyDepartureMinutes
          : step.sourceMetric === 'work'
            ? totalBuckets(source.buckets)
            : step.sourceMetric === 'overtime'
              ? source.buckets.early_ot + source.buckets.late_ot
              : source.buckets.public_holiday;
    const input =
      amount <= step.thresholdMinutes
        ? 0
        : amount - (step.excludeThreshold ? step.thresholdMinutes : 0);
    const count =
      step.segmentMode === 'completed'
        ? Math.floor(input / step.segmentMinutes)
        : Math.ceil(input / step.segmentMinutes);
    const requested = Math.min(
      count * step.deductMinutesPerSegment,
      step.maximumDeductionMinutes ?? Number.MAX_SAFE_INTEGER
    );
    if (!Number.isSafeInteger(requested))
      throw new RangeError('Adjustment quantity overflow');
    let left = requested;
    for (const bucket of step.targetOrder) {
      const applied = Math.min(remaining[bucket], left);
      remaining[bucket] -= applied;
      left -= applied;
      result.trace.push({
        code: 'quantity_adjustment_allocation',
        ruleId: step.id,
        date: context.businessDate,
        bucket,
        appliedMinutes: applied,
      });
    }
    result.deductedMinutes += requested - left;
    result.unappliedMinutes += left;
    result.trace.push({
      code:
        step.kind === 'offset'
          ? 'quantity_offset_step'
          : 'quantity_segment_step',
      ruleId: step.id,
      date: context.businessDate,
      inputMinutes: amount,
      segmentCount: count,
      requestedMinutes: requested,
      appliedMinutes: requested - left,
      unappliedMinutes: left,
    });
  }
  if (totalBuckets(before) !== totalBuckets(remaining) + result.deductedMinutes)
    throw new RangeError('Adjustment conservation failed');
  return result;
}
export function calculateAdjustments(input: WorkQuantityCalculationInput) {
  const adjustments: WorkQuantityAdjustmentResult[] = [],
    blockers: WorkQuantityIssue[] = [];
  const { sources, adjustmentPolicies } = input;
  const issue = (code: string, date: string, policyId: string | null) =>
    blockers.push({ code, date, policyId });
  for (const day of sources.richDays) {
    if (
      day.businessDate < sources.period.startOn ||
      day.businessDate > sources.period.endOn
    )
      continue;
    const selected = effectivePolicies(adjustmentPolicies, day.businessDate);
    if (!selected.length) continue;
    if (selected.length > 1) {
      issue('quantity_adjustment_policy_overlap', day.businessDate, null);
      continue;
    }
    const policy = selected[0];
    if (offsetTargetsUnworkedNormal(policy.definition)) {
      issue('quantity_offset_targets_normal', day.businessDate, policy.id);
      continue;
    }
    if (
      sources.richDays.filter((d) => d.businessDate === day.businessDate)
        .length > 1
    ) {
      issue('quantity_rich_source_ambiguous', day.businessDate, policy.id);
      continue;
    }
    if (day.status !== 'verified' || !day.raw || !day.counted) {
      issue('quantity_rich_source_unavailable', day.businessDate, policy.id);
      continue;
    }
    adjustments.push(
      applyAdjustment(
        policy.definition,
        day[policy.definition.basis]!,
        day.counted,
        {
          policyId: policy.id,
          businessDate: day.businessDate,
          calculationId: day.calculationId,
          timesheetIds: unique(day.timesheetIds),
        }
      )
    );
  }
  const represented = new Set(sources.richDays.flatMap((d) => d.timesheetIds));
  for (const day of sources.days) {
    if (
      day.timesheetIds.some((id) => !represented.has(id)) &&
      effectivePolicies(adjustmentPolicies, day.date).length > 0
    )
      issue('quantity_adjustment_source_missing', day.date, null);
  }
  return { adjustments, blockers };
}
