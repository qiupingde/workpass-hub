import assert from 'node:assert/strict';
import test from 'node:test';

import { allocateLeaveFunding } from '../src/modules/hr/leave-entitlements/math-funding';
import { EntitlementMathError } from '../src/modules/hr/leave-entitlements/math-shared';
import { chargeRosterMinuteFunding } from '../src/modules/hr/leave-entitlements/roster-minute-funding';
import { calculateRosterLeave } from '../src/modules/hr/leave-management/roster-arithmetic';

const night = {
  businessDate: '2035-12-31',
  eligibility: 'charge' as const,
  roster: 'selected' as const,
  rule: {
    weekday: 1,
    dayType: 'work' as const,
    startMinute: 1260,
    endMinute: 1620,
    breaks: [{ startMinute: 1320, endMinute: 1350 }],
  },
};
const lot = (key: string, expiresOn: string | null, validFrom: string) => ({
  key,
  unit: 'minute' as const,
  validFrom,
  expiresOn,
  grantedTicks: 1000,
  reservedTicks: 0,
  usedTicks: 0,
  expiredTicks: 0,
  revokedTicks: 0,
  transferredOutTicks: 0,
  status: 'active' as const,
  carryGeneration: 0,
});

test('multiple work intervals group per natural date, then allocate the exact minutes', () => {
  const intervals = calculateRosterLeave([night], { unit: 'day' });
  const charge = chargeRosterMinuteFunding([...intervals].reverse());
  assert.deepEqual(charge, {
    unit: 'minute',
    requiredTicks: 330,
    coverageMinutes: 330,
    segments: [
      { date: '2035-12-31', ticks: 150, coverageMinutes: 150 },
      { date: '2036-01-01', ticks: 180, coverageMinutes: 180 },
    ],
  });
  const plan = allocateLeaveFunding({
    charge,
    asOf: '2035-12-30',
    lots: [
      lot('old', '2035-12-31', '2035-01-01'),
      lot('new', null, '2036-01-01'),
    ],
  });
  assert.deepEqual(plan.allocations, [
    { lotKey: 'old', date: '2035-12-31', ticks: 150 },
    { lotKey: 'new', date: '2036-01-01', ticks: 180 },
  ]);
});

test('rejects overlapping, duplicate, mismatched and out-of-range intervals', () => {
  const segment = {
    date: '2035-01-01',
    startMinute: 60,
    endMinute: 120,
    chargeMinutes: 60,
  };
  for (const segments of [
    [segment, segment],
    [segment, { ...segment, startMinute: 90, endMinute: 150 }],
    [{ ...segment, chargeMinutes: 59 }],
    [{ ...segment, date: '2035-02-30' }],
    [segment, { ...segment, date: '2035-02-01' }],
  ])
    assert.throws(() => chargeRosterMinuteFunding(segments));
  assert.equal(
    chargeRosterMinuteFunding([
      segment,
      { ...segment, startMinute: 120, endMinute: 180 },
    ]).requiredTicks,
    120
  );
  assert.throws(
    () => chargeRosterMinuteFunding([null] as any),
    (error: unknown) =>
      error instanceof EntitlementMathError &&
      error.code === 'entitlement_invalid_input'
  );
});
