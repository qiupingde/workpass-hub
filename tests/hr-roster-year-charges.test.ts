import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rosterYearCharges } from '../src/modules/hr/leave-entitlements/roster-year-charges';

const segments = [
  {
    date: '2030-12-31',
    businessDate: '2030-12-31',
    startMinute: 1320,
    endMinute: 1440,
    chargeMinutes: 120,
  },
  {
    date: '2031-01-01',
    businessDate: '2030-12-31',
    startMinute: 0,
    endMinute: 360,
    chargeMinutes: 360,
  },
];
test('explicit natural-date and business-date year choices preserve the same payable minutes', () => {
  const natural = rosterYearCharges('natural_date', segments);
  assert.deepEqual(
    natural.years.map((y) => [y.year, y.charge.requiredTicks]),
    [
      [2030, 120],
      [2031, 360],
    ]
  );
  const business = rosterYearCharges('business_date', segments);
  assert.deepEqual(
    business.years.map((y) => [y.year, y.charge.requiredTicks]),
    [[2030, 480]]
  );
  assert.equal(natural.totalMinutes, business.totalMinutes);
});
test('missing choice, invalid attribution, overlap and corrupt minutes fail closed', () => {
  assert.throws(() => rosterYearCharges(undefined as any, segments));
  assert.throws(() =>
    rosterYearCharges('natural_date', [
      segments[0],
      { ...segments[1], businessDate: '2030-12-30' },
    ])
  );
  assert.throws(() =>
    rosterYearCharges('natural_date', [segments[0], segments[0]])
  );
  assert.throws(() =>
    rosterYearCharges('natural_date', [
      segments[0],
      { ...segments[1], chargeMinutes: 361 },
    ])
  );
});
