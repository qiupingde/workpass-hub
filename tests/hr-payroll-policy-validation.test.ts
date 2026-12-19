import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parsePayrollPolicy } from '../src/modules/hr/payroll-settlement/policy-validation';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';

test('salary policy requires explicit choices and parses without mutating inputs', () => {
  const raw = monthlyPayrollPolicy(),
    before = structuredClone(raw);
  const result = parsePayrollPolicy(raw);
  assert.deepEqual(result, raw);
  result.premiumRates[0]!.rate.minorUnits = 9;
  assert.deepEqual(raw, before);
  for (const field of Object.keys(raw)) {
    const missing: any = structuredClone(raw);
    delete missing[field];
    assert.throws(() => parsePayrollPolicy(missing));
  }
  assert.throws(() => parsePayrollPolicy({ ...raw, examples: [] }));
});

test('salary policy validates calendar dates, explicit applicability and supported currency', () => {
  const base = monthlyPayrollPolicy();
  for (const effectiveFrom of [
    '1999-12-31',
    '2200-01-01',
    '2030-02-29',
    '2030-01-01T00:00:00Z',
  ])
    assert.throws(() => parsePayrollPolicy({ ...base, effectiveFrom }));
  parsePayrollPolicy({ ...base, effectiveFrom: '2032-02-29' });
  assert.throws(() =>
    parsePayrollPolicy({ ...base, effectiveUntil: '2029-12-31' })
  );
  assert.throws(() => parsePayrollPolicy({ ...base, applicabilityNote: ' ' }));
  assert.throws(() => parsePayrollPolicy({ ...base, currency: 'USD' }));
});

test('canonical and detailed premium modes reject mixed and duplicate buckets', () => {
  const base = monthlyPayrollPolicy(),
    premium = base.premiumRates[0]!;
  assert.throws(() =>
    parsePayrollPolicy({ ...base, premiumRates: [premium, premium] })
  );
  assert.throws(() =>
    parsePayrollPolicy({
      ...base,
      premiumRates: [{ ...premium, bucket: 'early_ot' }],
    })
  );
  assert.throws(() =>
    parsePayrollPolicy({ ...base, timeBasis: 'rich_counted' })
  );
  parsePayrollPolicy({
    ...base,
    timeBasis: 'rich_counted',
    premiumRates: ['early_ot', 'late_ot', 'rest_day', 'public_holiday'].map(
      (bucket) => ({ ...premium, bucket })
    ),
  });
  // Unmapped positive observed quantities are a source-loader error, not invented zero rates.
  parsePayrollPolicy({ ...base, premiumRates: [] });
});

test('rate quantity and monetary bounds retain explicit zero but reject invalid denominators', () => {
  const base = monthlyPayrollPolicy(),
    premium = base.premiumRates[0]!;
  const change = (rate: unknown) => ({
    ...base,
    premiumRates: [{ ...premium, rate }],
  });
  parsePayrollPolicy(change({ ...premium.rate, minorUnits: 0 }));
  for (const minorUnits of [-1, 0.5, 100_000_001, NaN, Infinity])
    assert.throws(() =>
      parsePayrollPolicy(change({ ...premium.rate, minorUnits }))
    );
  for (const per of [
    { numerator: 0, denominator: 1 },
    { numerator: 1, denominator: 0 },
    { numerator: 1.5, denominator: 1 },
    { numerator: 1, denominator: 1_000_000_001 },
  ])
    assert.throws(() => parsePayrollPolicy(change({ ...premium.rate, per })));
  assert.throws(() =>
    parsePayrollPolicy(change({ ...premium.rate, currency: 'USD' }))
  );
  assert.throws(() =>
    parsePayrollPolicy(change({ ...premium.rate, rounding: 'implicit' }))
  );
});

test('normal-time earnings cannot repeat unpaid or absence deductions', () => {
  const base = monthlyPayrollPolicy(),
    timeBase = {
      kind: 'normal_time',
      unit: 'hour',
      rate: base.premiumRates[0]!.rate,
    };
  assert.throws(() => parsePayrollPolicy({ ...base, base: timeBase }));
  parsePayrollPolicy({
    ...base,
    base: timeBase,
    deductions: { kind: 'not_applicable_to_normal_time' },
  });
  assert.throws(() =>
    parsePayrollPolicy({
      ...base,
      deductions: { kind: 'not_applicable_to_normal_time' },
    })
  );
});

test('normal adjustment is explicit, requires adjusted sources and cannot double-deduct absence', () => {
  const base = monthlyPayrollPolicy(),
    deduction = base.deductions;
  assert.equal(deduction.kind, 'explicit_coverage');
  if (deduction.kind !== 'explicit_coverage') return;
  const rate = base.premiumRates[0]!.rate,
    deductions = {
      ...deduction,
      normalAdjustment: { kind: 'deduct_with_rate', rate },
    };
  assert.throws(() => parsePayrollPolicy({ ...base, deductions }));
  parsePayrollPolicy({
    ...base,
    timeBasis: 'confirmed_adjusted',
    premiumRates: [],
    deductions,
  });
  assert.throws(() =>
    parsePayrollPolicy({
      ...base,
      timeBasis: 'confirmed_adjusted',
      premiumRates: [],
      deductions: { ...deductions, absence: { enabled: true, rate } },
    })
  );
  assert.throws(() =>
    parsePayrollPolicy({
      ...base,
      deductions: { ...deduction, unpaidLeave: { enabled: true, rate: null } },
    })
  );
  assert.throws(() =>
    parsePayrollPolicy({
      ...base,
      deductions: { ...deduction, unpaidLeave: { enabled: false, rate } },
    })
  );
});
