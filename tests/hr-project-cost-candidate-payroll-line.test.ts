import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PayrollMoneyComponent } from '../src/config/hr/payroll-calculation';
import { calculatePayrollAmounts } from '../src/modules/hr/payroll-settlement/math';
import { allocateCandidatePayrollLine } from '../src/modules/hr/project-cost/candidate-payroll-line';

const component: PayrollMoneyComponent = {
  key: 'normal',
  label: 'Synthetic work',
  type: 'earning',
  unit: 'hour',
  rate: {
    currency: 'SGD',
    minorUnits: 1,
    per: { numerator: 1, denominator: 1 },
  },
  rounding: 'half_up',
  quantities: [
    { sourceKey: 'site-a', quantity: { numerator: 1, denominator: 2 } },
    { sourceKey: 'site-b', quantity: { numerator: 1, denominator: 2 } },
    { sourceKey: 'zero-source', quantity: { numerator: 0, denominator: 1 } },
  ],
};
const line = calculatePayrollAmounts({
  currency: 'SGD',
  components: [component],
  allocatedCents: 0,
}).lines[0]!;
const assignments = [
  { sourceKey: 'site-a', projectId: 'project-a', projectCode: 'A' },
  { sourceKey: 'site-b', projectId: 'project-b', projectCode: 'B' },
  { sourceKey: 'zero-source', projectId: 'project-a', projectCode: 'A' },
];

test('candidate uses actual payroll calculation sources and conserves the frozen line', () => {
  const result = allocateCandidatePayrollLine({ component, line, assignments });
  assert.equal(line.amountCents, 1);
  assert.equal(
    result.allocations.reduce((sum, row) => sum + row.allocatedCents, 0),
    1
  );
  assert.deepEqual(
    result.allocations.map((row) => row.allocatedCents),
    [1, 0, 0]
  );
  assert.equal(result.currency, 'SGD');
});

test('candidate requires every frozen source, including zero-valued sources, with no extras', () => {
  assert.throws(
    () =>
      allocateCandidatePayrollLine({
        component,
        line,
        assignments: assignments.slice(0, 2),
      }),
    /cost_incomplete_source_assignments/
  );
  assert.throws(
    () =>
      allocateCandidatePayrollLine({
        component,
        line,
        assignments: [
          ...assignments,
          { sourceKey: 'extra', projectId: 'project-a', projectCode: 'A' },
        ],
      }),
    /cost_incomplete_source_assignments/
  );
  assert.throws(
    () =>
      allocateCandidatePayrollLine({
        component,
        line,
        assignments: [assignments[0]!, assignments[0]!, assignments[2]!],
      }),
    /cost_invalid_attribution/
  );
});

test('candidate rejects changed frozen amounts, source identity and rate', () => {
  assert.throws(
    () =>
      allocateCandidatePayrollLine({
        component,
        line: { ...line, amountCents: 2 },
        assignments,
      }),
    /cost_payroll_snapshot_mismatch/
  );
  assert.throws(
    () =>
      allocateCandidatePayrollLine({
        component,
        line: { ...line, sourceKeys: ['site-a', 'site-b'] },
        assignments,
      }),
    /cost_payroll_snapshot_mismatch/
  );
  assert.throws(
    () =>
      allocateCandidatePayrollLine({
        component: { ...component, rate: { ...component.rate, minorUnits: 2 } },
        line,
        assignments,
      }),
    /cost_payroll_snapshot_mismatch/
  );
});

test('candidate retains the earning or deduction classification', () => {
  const deduction: PayrollMoneyComponent = {
    ...component,
    key: 'deduction',
    type: 'deduction',
  };
  const result = calculatePayrollAmounts({
    currency: 'SGD',
    components: [component, deduction],
    allocatedCents: 0,
  });
  const allocated = allocateCandidatePayrollLine({
    component: deduction,
    line: result.lines[1]!,
    assignments,
  });
  assert.equal(allocated.type, 'deduction');
  assert.equal(
    allocated.allocations.reduce((sum, row) => sum + row.allocatedCents, 0),
    1
  );
});

test('payroll adapter applies project-code tie order after summing sources', () => {
  const input: PayrollMoneyComponent = {
    ...component,
    quantities: [
      { sourceKey: 'z1', quantity: { numerator: 1, denominator: 4 } },
      { sourceKey: 'z2', quantity: { numerator: 1, denominator: 4 } },
      { sourceKey: 'a1', quantity: { numerator: 1, denominator: 2 } },
    ],
  };
  const line = calculatePayrollAmounts({
    currency: 'SGD',
    components: [input],
    allocatedCents: 0,
  }).lines[0]!;
  const result = allocateCandidatePayrollLine({
    component: input,
    line,
    assignments: [
      { sourceKey: 'z1', projectId: 'uuid-z', projectCode: 'A' },
      { sourceKey: 'z2', projectId: 'uuid-z', projectCode: 'A' },
      { sourceKey: 'a1', projectId: 'uuid-a', projectCode: 'B' },
    ],
  });
  assert.equal(
    result.allocations
      .filter((r) => r.projectId === 'uuid-z')
      .reduce((sum, r) => sum + r.allocatedCents, 0),
    1
  );
  assert.equal(
    result.allocations.find((r) => r.projectId === 'uuid-a')!.allocatedCents,
    0
  );
});
