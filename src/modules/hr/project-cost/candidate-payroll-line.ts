import { isDeepStrictEqual } from 'node:util';

import type {
  PayrollCalculatedLine,
  PayrollMoneyComponent,
} from '@/config/hr/payroll-calculation';

import { calculatePayrollAmounts } from '../payroll-settlement/math';
import {
  exact,
  fraction,
  serialize,
} from '../payroll-settlement/math-fractions';
import { allocateCandidateFrozenLine } from './candidate-allocation';

/**
 * Review-only adapter for a standalone payroll calculation line. Both inputs
 * must come from the same authenticated immutable snapshot. This checks their
 * consistency but does not fetch the snapshot, authorize access, validate
 * project ownership or resolve historical attribution. Window cumulative
 * allocations and subsequent adjustments require their own verified facts.
 */
export function allocateCandidatePayrollLine(input: {
  component: PayrollMoneyComponent;
  line: PayrollCalculatedLine;
  assignments: Array<{
    sourceKey: string;
    projectId: string;
    projectCode: string;
  }>;
}) {
  const { component, line, assignments } = input;
  if (!component || !line || !Array.isArray(assignments))
    throw new Error('cost_invalid_snapshot');
  // Calculate a single earning to validate the original quantity and rate even
  // when the saved component represents a deduction. Its amount is unchanged.
  const recalculated = calculatePayrollAmounts({
    currency: component.rate?.currency,
    components: [{ ...component, type: 'earning' }],
    allocatedCents: 0,
  }).lines[0];
  const expected = { ...recalculated, type: component.type };
  if (
    !['earning', 'deduction'].includes(component.type) ||
    !recalculated ||
    !isDeepStrictEqual(expected, line)
  )
    throw new Error('cost_payroll_snapshot_mismatch');
  const bySource = new Map<
    string,
    { projectId: string; projectCode: string }
  >();
  for (const assignment of assignments) {
    if (
      !assignment ||
      typeof assignment.sourceKey !== 'string' ||
      bySource.has(assignment.sourceKey)
    )
      throw new Error('cost_invalid_attribution');
    bySource.set(assignment.sourceKey, {
      projectId: assignment.projectId,
      projectCode: assignment.projectCode,
    });
  }
  if (
    bySource.size !== line.sourceKeys.length ||
    line.sourceKeys.some((key) => !bySource.has(key))
  )
    throw new Error('cost_incomplete_source_assignments');
  const per = fraction(component.rate.per, true);
  const shares = component.quantities.map((row) => {
    const quantity = fraction(row.quantity);
    const amount = serialize(
      exact(
        quantity.n * BigInt(component.rate.minorUnits) * per.d,
        quantity.d * per.n
      )
    );
    return {
      sourceId: row.sourceKey,
      ...bySource.get(row.sourceKey)!,
      exactNumerator: amount.numerator,
      exactDenominator: amount.denominator,
    };
  });
  return {
    componentKey: line.key,
    type: line.type,
    currency: line.rate.currency,
    allocations: allocateCandidateFrozenLine({
      frozenCents: line.amountCents,
      frozenExactNumerator: line.exactMinorUnits.numerator,
      frozenExactDenominator: line.exactMinorUnits.denominator,
      shares,
    }),
  };
}
