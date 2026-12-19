import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PayrollRounding } from '../src/config/hr/payroll-calculation';
import { PayrollCalculationError } from '../src/modules/hr/payroll-settlement/math-fractions';
import {
  allocatePayrollWindowComponent,
  PAYROLL_MONTH_COMPONENT_MAX_CENTS,
  type PayrollWindowComponentAllocationInput,
} from '../src/modules/hr/payroll-windows/rounding';

const fraction = (
  numerator: string | number,
  denominator: string | number = 1
) => ({
  numerator: String(numerator),
  denominator: String(denominator),
});
const input = (
  overrides: Partial<PayrollWindowComponentAllocationInput> = {}
): PayrollWindowComponentAllocationInput => ({
  priorExactMinorUnits: fraction(0),
  priorRoundedCents: 0,
  currentExactMinorUnits: fraction(1, 2),
  rounding: 'half_up',
  ...overrides,
});
const code = (value: string) => (error: unknown) =>
  error instanceof PayrollCalculationError && error.code === value;

test('one cent split into two halves is allocated once, with the second rounding effect visible', () => {
  const first = allocatePayrollWindowComponent(input());
  const second = allocatePayrollWindowComponent(
    input({
      priorExactMinorUnits: first.cumulative.exactMinorUnits,
      priorRoundedCents: first.cumulative.roundedCents,
    })
  );
  assert.equal(first.current.allocatedCents, 1);
  assert.equal(second.current.standaloneRoundedCents, 1);
  assert.equal(second.current.allocatedCents, 0);
  assert.equal(second.current.roundingAdjustmentCents, -1);
  assert.deepEqual(second.cumulative, {
    exactMinorUnits: fraction(1),
    roundedCents: 1,
  });
});

test('a 300000-cent October salary divided after day 15 totals exactly the original monthly amount', () => {
  const first = allocatePayrollWindowComponent(
    input({ currentExactMinorUnits: fraction(4500000, 31) })
  );
  const second = allocatePayrollWindowComponent(
    input({
      priorExactMinorUnits: first.cumulative.exactMinorUnits,
      priorRoundedCents: first.cumulative.roundedCents,
      currentExactMinorUnits: fraction(4800000, 31),
    })
  );
  assert.equal(first.current.allocatedCents, 145161);
  assert.equal(second.current.allocatedCents, 154839);
  assert.equal(second.cumulative.roundedCents, 300000);
});

test('later dates may be approved first without producing negative allocation or extra cents', () => {
  const later = allocatePayrollWindowComponent(
    input({ currentExactMinorUnits: fraction(16, 31) })
  );
  const earlier = allocatePayrollWindowComponent(
    input({
      priorExactMinorUnits: later.cumulative.exactMinorUnits,
      priorRoundedCents: later.cumulative.roundedCents,
      currentExactMinorUnits: fraction(15, 31),
    })
  );
  assert.equal(later.current.allocatedCents, 1);
  assert.equal(earlier.current.allocatedCents, 0);
  assert.equal(earlier.cumulative.roundedCents, 1);
});

test('configured down and up allocate three thirds without rounding each into a new entitlement', () => {
  for (const [rounding, expected] of [
    ['down', [0, 0, 1]],
    ['up', [1, 0, 0]],
  ] as const) {
    let prior = fraction(0),
      cents = 0;
    const actual = [];
    for (let i = 0; i < 3; i++) {
      const next = allocatePayrollWindowComponent(
        input({
          priorExactMinorUnits: prior,
          priorRoundedCents: cents,
          currentExactMinorUnits: fraction(1, 3),
          rounding,
        })
      );
      actual.push(next.current.allocatedCents);
      prior = next.cumulative.exactMinorUnits;
      cents = next.cumulative.roundedCents;
    }
    assert.deepEqual(actual, expected);
    assert.equal(cents, 1);
  }
});

test('equivalent fractions produce the same normalized saved arithmetic', () => {
  const a = allocatePayrollWindowComponent(
    input({
      priorExactMinorUnits: fraction(2, 6),
      currentExactMinorUnits: fraction(4, 6),
    })
  );
  const b = allocatePayrollWindowComponent(
    input({
      priorExactMinorUnits: fraction(1, 3),
      currentExactMinorUnits: fraction(2, 3),
    })
  );
  assert.deepEqual(a, b);
  assert.equal(a.current.allocatedCents, 1);
});

test('the monthly cumulative limit exceeds 32-bit cents while the current payroll retains its original limit', () => {
  assert.equal(PAYROLL_MONTH_COMPONENT_MAX_CENTS, 3100000000);
  const result = allocatePayrollWindowComponent(
    input({
      priorExactMinorUnits: fraction(3000000000),
      priorRoundedCents: 3000000000,
      currentExactMinorUnits: fraction(100000000),
    })
  );
  assert.equal(result.current.allocatedCents, 100000000);
  assert.equal(result.cumulative.roundedCents, 3100000000);
  assert.equal(result.current.roundingAdjustmentCents, 0);
});

test('a forged previous rounded balance cannot manufacture a current allocation', () => {
  assert.throws(
    () =>
      allocatePayrollWindowComponent(
        input({
          priorExactMinorUnits: fraction(1, 2),
          priorRoundedCents: 0,
        })
      ),
    code('payroll_window_rounding_changed')
  );
  assert.throws(
    () =>
      allocatePayrollWindowComponent(
        input({
          priorExactMinorUnits: fraction(1),
          priorRoundedCents: 2,
        })
      ),
    code('payroll_window_rounding_changed')
  );
});

test('per-payroll and cumulative excesses are rejected independently before any result is returned', () => {
  assert.throws(
    () =>
      allocatePayrollWindowComponent(
        input({
          currentExactMinorUnits: fraction(100000001),
        })
      ),
    code('payroll_amount_limit')
  );
  assert.throws(
    () =>
      allocatePayrollWindowComponent(
        input({
          priorExactMinorUnits: fraction(3100000000),
          priorRoundedCents: 3100000000,
          currentExactMinorUnits: fraction(1),
        })
      ),
    code('payroll_window_component_capacity')
  );
  // A fraction may independently round down to the limit, while its cumulative
  // allocation would exceed that limit by one cent.
  assert.throws(
    () =>
      allocatePayrollWindowComponent(
        input({
          priorExactMinorUnits: fraction(3, 5),
          priorRoundedCents: 0,
          currentExactMinorUnits: fraction(500000002, 5),
          rounding: 'down',
        })
      ),
    code('payroll_amount_limit')
  );
});

test('malformed exact values and unsafe numeric balances cannot enter the ledger', () => {
  for (const value of [
    fraction('-1'),
    fraction('01'),
    fraction('1.0'),
    fraction('1e2'),
    fraction(' 1'),
    fraction(1, 0),
    fraction(1, '-2'),
    fraction('9'.repeat(81)),
    { numerator: 1, denominator: '2' },
  ]) {
    assert.throws(
      () =>
        allocatePayrollWindowComponent(
          input({
            currentExactMinorUnits:
              value as unknown as PayrollWindowComponentAllocationInput['currentExactMinorUnits'],
          })
        ),
      code('payroll_invalid_fraction')
    );
  }
  for (const value of [NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(
      () => allocatePayrollWindowComponent(input({ priorRoundedCents: value })),
      code('payroll_invalid_integer')
    );
  }
});

test('combined exact precision is bounded even when both fractions individually fit', () => {
  assert.throws(
    () =>
      allocatePayrollWindowComponent(
        input({
          priorExactMinorUnits: fraction(1, String(10n ** 79n - 1n)),
          currentExactMinorUnits: fraction(1, String(10n ** 79n - 3n)),
          rounding: 'down',
        })
      ),
    code('payroll_fraction_capacity')
  );
});

test('zero current quantity does not reallocate the previous fraction', () => {
  const result = allocatePayrollWindowComponent(
    input({
      priorExactMinorUnits: fraction(1, 2),
      priorRoundedCents: 1,
      currentExactMinorUnits: fraction(0, 99),
    })
  );
  assert.deepEqual(result.current.exactMinorUnits, fraction(0));
  assert.equal(result.current.allocatedCents, 0);
  assert.deepEqual(result.prior, result.cumulative);
});

test('rounding must be explicit and supported; it does not fall back to a default', () => {
  assert.throws(
    () =>
      allocatePayrollWindowComponent(
        input({ rounding: 'nearest' as PayrollRounding })
      ),
    code('payroll_rounding_required')
  );
});
