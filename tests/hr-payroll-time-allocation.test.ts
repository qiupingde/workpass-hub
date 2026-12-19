import assert from 'node:assert/strict';
import { test } from 'node:test';

import type {
  PayrollTimeAllocationInput,
  PayrollWorkBuckets,
} from '../src/config/hr/payroll-calculation';
import { PayrollCalculationError } from '../src/modules/hr/payroll-settlement/math';
import {
  allocatePayrollTime,
  PAYROLL_WORK_BUCKETS,
} from '../src/modules/hr/payroll-settlement/math-time';

const buckets = (normal: number, public_holiday = 0): PayrollWorkBuckets => ({
  normal,
  public_holiday,
  early_ot: 0,
  late_ot: 0,
  rest_day: 0,
});
function fixture(): PayrollTimeAllocationInput {
  return {
    businessDate: '2026-10-31',
    order: 'earliest_first',
    before: buckets(240, 120),
    remaining: buckets(150, 90),
    slices: [
      {
        date: '2026-10-31',
        startMinute: 1320,
        endMinute: 1440,
        sourceKey: 'before-midnight',
        timesheetId: 't1',
        siteId: 's1',
        buckets: buckets(120),
      },
      {
        date: '2026-11-01',
        startMinute: 0,
        endMinute: 240,
        sourceKey: 'after-midnight',
        timesheetId: 't2',
        siteId: 's1',
        buckets: buckets(120, 120),
      },
    ],
  };
}
const code = (expected: string) => (error: unknown) =>
  error instanceof PayrollCalculationError && error.code === expected;

test('whole-business-day adjustment is allocated once before selecting the payroll month', () => {
  const source = fixture(),
    before = structuredClone(source),
    result = allocatePayrollTime(source);
  assert.deepEqual(result.slices[0].remaining, buckets(30));
  assert.deepEqual(result.slices[1].remaining, buckets(120, 90));
  const october = result.slices.filter((s) => s.date.startsWith('2026-10'));
  const november = result.slices.filter((s) => s.date.startsWith('2026-11'));
  for (const key of PAYROLL_WORK_BUCKETS)
    assert.equal(
      [...october, ...november].reduce((sum, s) => sum + s.remaining[key], 0),
      result.remaining[key]
    );
  assert.deepEqual(source, before);
});

test('date allocation order is explicit and changes only the distribution, never total work or deductions', () => {
  const early = allocatePayrollTime(fixture()),
    late = allocatePayrollTime({ ...fixture(), order: 'latest_first' });
  assert.deepEqual(late.slices[0].remaining, buckets(120));
  assert.deepEqual(late.slices[1].remaining, buckets(30, 90));
  assert.deepEqual(early.before, late.before);
  assert.deepEqual(early.remaining, late.remaining);
  assert.deepEqual(early.deducted, late.deducted);
  assert.throws(
    () => allocatePayrollTime({ ...fixture(), order: undefined as never }),
    code('payroll_adjustment_order_required')
  );
});

test('input order and caller-side object mutation cannot change the frozen original slices', () => {
  const source = fixture();
  assert.deepEqual(
    allocatePayrollTime(source),
    allocatePayrollTime({ ...source, slices: [...source.slices].reverse() })
  );
  const output = allocatePayrollTime(source);
  output.slices[0].buckets.normal = 999;
  output.before.normal = 999;
  assert.equal(source.slices[0].buckets.normal, 120);
  assert.equal(source.before.normal, 240);
});

test('partial cross-month sets, duplicates and changed original bucket amounts cannot be adopted', () => {
  const source = fixture();
  assert.throws(
    () => allocatePayrollTime({ ...source, slices: source.slices.slice(0, 1) }),
    code('payroll_time_slice_set_incomplete')
  );
  assert.throws(
    () =>
      allocatePayrollTime({
        ...source,
        slices: [...source.slices, source.slices[0]],
      }),
    code('payroll_time_slice_duplicate')
  );
  assert.throws(
    () => allocatePayrollTime({ ...source, before: buckets(239, 120) }),
    code('payroll_time_slice_set_incomplete')
  );
  assert.throws(
    () => allocatePayrollTime({ ...source, remaining: buckets(241, 90) }),
    code('payroll_adjustment_increases_work')
  );
});

test('invalid intervals, unaccounted minutes and overlapping site slices fail closed', () => {
  const source = fixture();
  assert.throws(
    () =>
      allocatePayrollTime({
        ...source,
        slices: [{ ...source.slices[0], endMinute: 1439 }, source.slices[1]],
      }),
    code('payroll_time_slice_minutes')
  );
  const overlap = {
    ...source.slices[0],
    sourceKey: 'overlap',
    timesheetId: 't3',
    siteId: 'different-site',
    startMinute: 1380,
    buckets: buckets(60),
  };
  assert.throws(
    () =>
      allocatePayrollTime({
        ...source,
        before: buckets(300, 120),
        slices: [...source.slices, overlap],
      }),
    code('payroll_time_slice_overlap')
  );
  assert.throws(
    () =>
      allocatePayrollTime({
        ...source,
        slices: [{ ...source.slices[0], date: '2026-11-02' }, source.slices[1]],
      }),
    code('payroll_time_slice_date')
  );
});

test('zero deductions preserve every source and full deductions remove only eligible buckets', () => {
  const source = fixture();
  const unchanged = allocatePayrollTime({
    ...source,
    remaining: source.before,
  });
  const fully = allocatePayrollTime({ ...source, remaining: buckets(0) });
  assert.deepEqual(
    unchanged.slices.map((s) => s.remaining),
    source.slices.map((s) => s.buckets)
  );
  assert.ok(
    fully.slices.every((s) => Object.values(s.remaining).every((v) => v === 0))
  );
  assert.deepEqual(fully.before, source.before);
});

test('small independent two-date distribution matrix preserves bucket conservation and configured direction', () => {
  let scenarios = 0;
  for (let first = 0; first <= 20; first += 2)
    for (let second = 0; second <= 20; second += 2)
      for (let deduction = 0; deduction <= first + second; deduction++)
        for (const order of ['earliest_first', 'latest_first'] as const) {
          const input = fixture();
          input.order = order;
          input.before = buckets(first + second);
          input.remaining = buckets(first + second - deduction);
          input.slices[0].buckets = buckets(first);
          input.slices[1].buckets = buckets(second);
          const result = allocatePayrollTime(input);
          const expectedFirst =
            order === 'earliest_first'
              ? Math.max(0, first - deduction)
              : first - Math.max(0, deduction - second);
          assert.equal(result.slices[0].remaining.normal, expectedFirst);
          assert.equal(
            result.slices[1].remaining.normal,
            first + second - deduction - expectedFirst
          );
          scenarios++;
        }
  assert.equal(scenarios, 5082);
});
