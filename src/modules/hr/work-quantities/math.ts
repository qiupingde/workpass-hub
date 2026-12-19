import type {
  WorkQuantityAdjustmentDefinition,
  WorkQuantityAllowanceDefinition,
  WorkQuantityCalculationInput,
  WorkQuantityCalculationResult,
  WorkQuantityExampleEvaluation,
  WorkQuantityIssue,
  WorkQuantityPolicy,
  WorkQuantityPolicyKind,
} from '@/config/hr/work-quantities';

import { applyAdjustment, calculateAdjustments } from './math-adjustments';
import { calculateAllowances, sumAllowanceQuantities } from './math-allowances';
import { compareQuantity, QUANTITY_BUCKETS } from './math-shared';
import {
  parseAdjustmentDefinition,
  parseAllowanceDefinition,
  parseQuantitySources,
} from './math-validation';

export {
  parseAdjustmentDefinition,
  parseAllowanceDefinition,
} from './math-validation';

const distinctIssues = (issues: WorkQuantityIssue[]) => [
  ...new Map(
    issues.map((i) => [`${i.code}:${i.date}:${i.policyId}`, i])
  ).values(),
];
/** Pure, deterministic quantity interpretation. No time mutation, SQL or payroll amounts. */
export function calculateWorkQuantities(
  raw: WorkQuantityCalculationInput
): WorkQuantityCalculationResult {
  const input: WorkQuantityCalculationInput = {
    sources: parseQuantitySources(raw.sources),
    adjustmentPolicies: raw.adjustmentPolicies.map((p) => ({
      ...p,
      definition: parseAdjustmentDefinition(p.definition, { stored: true }),
    })),
    allowancePolicies: raw.allowancePolicies.map((p) => ({
      ...p,
      definition: parseAllowanceDefinition(p.definition),
    })),
  };
  if (
    input.adjustmentPolicies.length > 64 ||
    input.allowancePolicies.length > 128
  )
    throw new RangeError('Too many quantity policy versions');
  if (
    new Set(
      [...input.adjustmentPolicies, ...input.allowancePolicies].map((p) => p.id)
    ).size !==
    input.adjustmentPolicies.length + input.allowancePolicies.length
  )
    throw new RangeError('Quantity policy IDs must be distinct');
  const adjusted = calculateAdjustments(input),
    allowed = calculateAllowances(input, adjusted.adjustments);
  return {
    adjustments: adjusted.adjustments,
    allowances: allowed.allowances,
    blockers: distinctIssues([...adjusted.blockers, ...allowed.blockers]),
    warnings: distinctIssues(
      input.sources.reasonCodes.map((code) => ({
        code,
        date: null,
        policyId: null,
      }))
    ),
  };
}
function samplePolicy<T>(definition: T): WorkQuantityPolicy<T> {
  return {
    id: 'policy-example',
    key: 'policy-example',
    revision: 1,
    version: 1,
    status: 'published',
    retiredAt: null,
    deactivatedFrom: null,
    definition,
    createdAt: 0,
    publishedAt: 0,
  };
}
/** Examples validate the stated formula, not legal applicability or an external payroll result. */
export function evaluatePolicyExamples(
  kind: WorkQuantityPolicyKind,
  raw: WorkQuantityAdjustmentDefinition | WorkQuantityAllowanceDefinition
): WorkQuantityExampleEvaluation[] {
  const output: WorkQuantityExampleEvaluation[] = [];
  if (kind === 'adjustment') {
    const def = parseAdjustmentDefinition(raw);
    for (const [index, example] of def.examples.entries()) {
      const result = applyAdjustment(def, example.input, example.input);
      const mismatch =
        QUANTITY_BUCKETS.some(
          (key) => result.remaining[key] !== example.expectedRemaining[key]
        ) ||
        result.deductedMinutes !== example.expectedDeductedMinutes ||
        result.unappliedMinutes !== example.expectedUnappliedMinutes;
      const issues: WorkQuantityIssue[] = mismatch
        ? [
            {
              code: `quantity_example_mismatch_${index + 1}`,
              date: null,
              policyId: null,
            },
          ]
        : [];
      output.push({
        name: example.name,
        passed: !mismatch,
        expected: {
          remaining: example.expectedRemaining,
          deductedMinutes: example.expectedDeductedMinutes,
          unappliedMinutes: example.expectedUnappliedMinutes,
        },
        actual: {
          remaining: result.remaining,
          deductedMinutes: result.deductedMinutes,
          unappliedMinutes: result.unappliedMinutes,
        },
        issues,
      });
    }
  } else {
    const def = parseAllowanceDefinition(raw);
    for (const [index, example] of def.examples.entries()) {
      const sources = parseQuantitySources(example.sources);
      // Allowance examples declare their qualification input. The combined adjustment pipeline is separately tested.
      const adjustments =
        def.measurement === 'adjusted_eligible'
          ? sources.richDays
              .filter((d) => d.status === 'verified' && d.counted)
              .map((d) => ({
                policyId: 'qualification-example',
                businessDate: d.businessDate,
                calculationId: d.calculationId,
                timesheetIds: d.timesheetIds,
                before: d.counted!.buckets,
                remaining: d.counted!.buckets,
                deductedMinutes: 0,
                unappliedMinutes: 0,
                trace: [],
              }))
          : [];
      const formula = {
        ...def,
        effectiveFrom: sources.period.startOn,
        effectiveUntil: sources.period.endOn,
      };
      const result = calculateAllowances(
        {
          sources,
          adjustmentPolicies: [],
          allowancePolicies: [samplePolicy(formula)],
        },
        adjustments
      );
      const quantity = sumAllowanceQuantities(result.allowances);
      const mismatch =
        result.blockers.length > 0 ||
        compareQuantity(quantity, example.expectedQuantity) !== 0;
      const issues: WorkQuantityIssue[] = mismatch
        ? [
            ...result.blockers,
            {
              code: `quantity_example_mismatch_${index + 1}`,
              date: null,
              policyId: null,
            },
          ]
        : [];
      output.push({
        name: example.name,
        passed: !mismatch,
        expected: { quantity: example.expectedQuantity },
        actual: { quantity },
        issues,
      });
    }
  }
  return output;
}
export function validatePolicyExamples(
  kind: WorkQuantityPolicyKind,
  raw: WorkQuantityAdjustmentDefinition | WorkQuantityAllowanceDefinition
): WorkQuantityIssue[] {
  const def =
    kind === 'adjustment'
      ? parseAdjustmentDefinition(raw, { forPublish: true })
      : parseAllowanceDefinition(raw, { forPublish: true });
  return evaluatePolicyExamples(kind, def).flatMap((e) => e.issues);
}
