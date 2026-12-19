import assert from 'node:assert/strict';
import test from 'node:test';

import { calculateBusinessDateLeaveCandidate as calc } from '../src/modules/hr/payroll-settlement/roster-payroll-candidate';

const rate = {
  currency: 'SGD',
  minorUnits: 1,
  per: { numerator: 1, denominator: 1 },
  rounding: 'half_up',
} as const;
const segments = [
  {
    requestId: 'r',
    businessDate: '2030-03-31',
    actualDate: '2030-03-31',
    startMinute: 1380,
    endMinute: 1440,
  },
  {
    requestId: 'r',
    businessDate: '2030-03-31',
    actualDate: '2030-04-01',
    startMinute: 0,
    endMinute: 120,
  },
];
const input = {
  attribution: 'business_date' as const,
  roundingBasis: 'per_request_business_date' as const,
  window: { startOn: '2030-03-01', endOn: '2030-03-31' },
  segments,
  rates: { '2030-03-31': rate },
  absenceDates: [],
};
test('business day owns both sides of midnight and the next month cannot pay them again', () => {
  assert.deepEqual(calc(input), [
    {
      requestId: 'r',
      businessDate: '2030-03-31',
      actualDates: ['2030-03-31', '2030-04-01'],
      minutes: 180,
      currency: 'SGD',
      amountCents: 180,
    },
  ]);
  assert.deepEqual(
    calc({ ...input, window: { startOn: '2030-04-01', endOn: '2030-04-30' } }),
    []
  );
});
test('ambiguous absence, overlapping leave, out-of-range attribution and missing rates fail closed', () => {
  assert.throws(() => calc({ ...input, absenceDates: ['2030-04-01'] }));
  assert.throws(() =>
    calc({
      ...input,
      segments: [
        ...segments,
        { ...segments[1], requestId: 'other', startMinute: 30, endMinute: 45 },
      ],
    })
  );
  assert.throws(() =>
    calc({ ...input, segments: [{ ...segments[0], actualDate: '2030-04-02' }] })
  );
  assert.throws(() => calc({ ...input, rates: {} }));
});

test('experimental per-request rounding is explicit and deterministic', () => {
  const rateHalf = { ...rate, per: { numerator: 2, denominator: 1 } };
  const spans = [
    { ...segments[0], requestId: 'a', startMinute: 1380, endMinute: 1381 },
    { ...segments[0], requestId: 'b', startMinute: 1381, endMinute: 1382 },
  ];
  assert.equal(
    calc({
      ...input,
      segments: spans,
      rates: { '2030-03-31': rateHalf },
    }).reduce((n, row) => n + row.amountCents, 0),
    2
  );
});
