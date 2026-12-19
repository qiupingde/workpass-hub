import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parsePayrollComparison } from '../src/lib/payroll-comparison-contract';

const available = (postingMonth: string, netCents: number) => ({
  postingMonth,
  state: 'available',
  reason: null,
  personCount: 1,
  basePayrollCount: 1,
  netCents,
  grossCents: netCents + 20,
  otherDeductionsCents: 10,
  allocatedCents: 10,
  items: [
    {
      type: 'earning',
      category: 'monthly_salary',
      label: 'Salary',
      systemLabel: null,
      amountCents: netCents + 20,
      payrollIds: ['payroll'],
      adjustmentIds: [],
      leaveSourceIds: [],
    },
  ],
});
const empty = (postingMonth: string) => ({
  postingMonth,
  state: 'empty',
  reason: null,
  personCount: null,
  basePayrollCount: null,
  netCents: null,
  grossCents: null,
  otherDeductionsCents: null,
  allocatedCents: null,
  items: [],
});
const result = () => ({
  basis: 'approved_original_and_verified_adjustment_posting_month_v2',
  currency: 'SGD',
  previous: available('2030-12', 100),
  current: available('2031-01', 150),
  changePercent: 50,
});

test('comparison rejects incompatible basis, wrong month, incorrect totals and fabricated rates', () => {
  const value = result();
  assert.deepEqual(parsePayrollComparison(value, '2031-01'), value);
  assert.throws(() =>
    parsePayrollComparison({ ...value, basis: 'old' }, '2031-01')
  );
  assert.throws(() =>
    parsePayrollComparison(
      { ...value, current: { ...value.current, postingMonth: '2031-02' } },
      '2031-01'
    )
  );
  assert.throws(() =>
    parsePayrollComparison(
      { ...value, current: { ...value.current, grossCents: 999 } },
      '2031-01'
    )
  );
  assert.throws(() =>
    parsePayrollComparison({ ...value, changePercent: 49 }, '2031-01')
  );
  assert.throws(() =>
    parsePayrollComparison(
      { ...value, previous: empty('2030-12'), changePercent: 0 },
      '2031-01'
    )
  );
  assert.deepEqual(
    parsePayrollComparison(
      { ...value, previous: empty('2030-12'), changePercent: null },
      '2031-01'
    ).previous,
    empty('2030-12')
  );
  assert.throws(() =>
    parsePayrollComparison(
      {
        ...value,
        previous: { ...empty('2030-12'), state: 'unsupported' },
        changePercent: null,
      },
      '2031-01'
    )
  );
  const correctionOnly = { ...value.current, basePayrollCount: 0 };
  assert.equal(
    parsePayrollComparison(
      { ...value, current: correctionOnly, changePercent: null },
      '2031-01'
    ).current.basePayrollCount,
    0
  );
  assert.throws(() =>
    parsePayrollComparison(
      { ...value, previous: available('2030-12', 0), changePercent: 0 },
      '2031-01'
    )
  );
});
