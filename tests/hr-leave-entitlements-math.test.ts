import assert from 'node:assert/strict';
import test from 'node:test';

import type { EntitlementCarryRule } from '../src/config/hr/leave-entitlements';
import type {
  EntitlementAutomaticInput,
  EntitlementMathLot,
  FundingCharge,
} from '../src/modules/hr/leave-entitlements/kernel-contract';
import {
  allocateLeaveFunding,
  chargeLeaveFunding,
  entitlementExpiryOn,
  EntitlementMathError,
  entitlementTicksPerUnit,
  planAutomaticEntitlements,
  planEntitlementMaintenance,
  refundLeaveFunding,
} from '../src/modules/hr/leave-entitlements/math';

const lot = (patch: Partial<EntitlementMathLot> = {}): EntitlementMathLot => ({
  key: 'a',
  unit: 'minute',
  validFrom: '2026-01-01',
  expiresOn: '2026-12-31',
  grantedTicks: 100,
  reservedTicks: 0,
  usedTicks: 0,
  expiredTicks: 0,
  revokedTicks: 0,
  transferredOutTicks: 0,
  status: 'active',
  carryGeneration: 0,
  ...patch,
});
const rule = (
  patch: Partial<EntitlementCarryRule> = {}
): EntitlementCarryRule => ({
  enabled: true,
  ratioBasisPoints: 10000,
  capTicks: null,
  validMonths: 6,
  maxGenerations: 1,
  ...patch,
});
const charge = (ticks = 10, date = '2026-06-01'): FundingCharge => ({
  unit: 'minute',
  requiredTicks: ticks,
  coverageMinutes: ticks,
  segments: [{ date, ticks, coverageMinutes: ticks }],
});
const auto = (
  patch: Partial<EntitlementAutomaticInput> = {}
): EntitlementAutomaticInput => ({
  unit: 'day',
  mode: 'annual',
  grantTicks: 28,
  grantStartOn: '2026-01-01',
  accountStartOn: '2026-01-01',
  asOf: '2026-10-28',
  expiry: { kind: 'calendar_year_end' },
  employment: [{ startOn: '2025-01-01', endOn: null }],
  postedPeriodKeys: [],
  cycles: [],
  ...patch,
});
const throwsCode = (fn: () => unknown, code = 'entitlement_invalid_input') =>
  assert.throws(
    fn,
    (e: unknown) => e instanceof EntitlementMathError && e.code === code
  );

test('C3D quantities preserve independent minute/day scales and explicit coverage', () => {
  assert.equal(entitlementTicksPerUnit('minute'), 1);
  assert.equal(entitlementTicksPerUnit('day'), 2);
  const segments = [
    {
      date: '2026-06-01',
      startMinute: 480,
      endMinute: 810,
      chargeMinutes: 330,
    },
  ];
  assert.deepEqual(
    chargeLeaveFunding({
      unit: 'day',
      requestUnit: 'half_day',
      dailyMinutes: 660,
      segments,
    }),
    {
      unit: 'day',
      requiredTicks: 1,
      coverageMinutes: 330,
      segments: [{ date: '2026-06-01', ticks: 1, coverageMinutes: 330 }],
    }
  );
  assert.equal(
    chargeLeaveFunding({
      unit: 'minute',
      requestUnit: 'half_day',
      dailyMinutes: 660,
      segments,
    }).requiredTicks,
    330
  );
  throwsCode(
    () =>
      chargeLeaveFunding({
        unit: 'day',
        requestUnit: 'hours',
        dailyMinutes: 660,
        segments,
      }),
    'entitlement_unit_mismatch'
  );
});
test('C3D rejects duplicate dates, fractional half coverage, invalid interval, and excessive spans', () => {
  const base = {
    unit: 'day' as const,
    requestUnit: 'day' as const,
    dailyMinutes: 600,
    segments: [
      {
        date: '2026-06-01',
        startMinute: 480,
        endMinute: 1080,
        chargeMinutes: 600,
      },
    ],
  };
  throwsCode(() =>
    chargeLeaveFunding({
      ...base,
      segments: [...base.segments, ...base.segments],
    })
  );
  throwsCode(() =>
    chargeLeaveFunding({ ...base, requestUnit: 'half_day', dailyMinutes: 601 })
  );
  throwsCode(() =>
    chargeLeaveFunding({
      ...base,
      segments: [{ ...base.segments[0], chargeMinutes: 599 }],
    })
  );
  throwsCode(
    () =>
      chargeLeaveFunding({
        ...base,
        segments: [
          base.segments[0],
          { ...base.segments[0], date: '2026-07-02' },
        ],
      }),
    'entitlement_capacity'
  );
  throwsCode(() =>
    chargeLeaveFunding({
      ...base,
      segments: [{ ...base.segments[0], date: '2026-02-30' }],
    })
  );
});
test('C3D FEFO is deterministic, freezes per-date allocations, and never mutates source lots', () => {
  const inventory = [
    lot({ key: 'forever', expiresOn: null }),
    lot({ key: 'b', grantedTicks: 6, expiresOn: '2026-06-01' }),
    lot({ key: 'a', grantedTicks: 3, expiresOn: '2026-06-01' }),
  ];
  const before = structuredClone(inventory);
  const plan = allocateLeaveFunding({
    charge: charge(),
    asOf: '2026-06-01',
    lots: inventory,
  });
  assert.deepEqual(plan, {
    requiredTicks: 10,
    availableTicks: 109,
    allocations: [
      { lotKey: 'a', date: '2026-06-01', ticks: 3 },
      { lotKey: 'b', date: '2026-06-01', ticks: 6 },
      { lotKey: 'forever', date: '2026-06-01', ticks: 1 },
    ],
  });
  assert.deepEqual(inventory, before);
  assert.deepEqual(
    allocateLeaveFunding({
      charge: charge(),
      asOf: '2026-06-01',
      lots: [...inventory].reverse(),
    }),
    plan
  );
});
test('C3D validity is inclusive, expired credits cannot fund a backdated request, and future credits need covered dates', () => {
  assert.equal(
    allocateLeaveFunding({
      charge: charge(),
      asOf: '2026-06-01',
      lots: [lot({ expiresOn: '2026-06-01' })],
    }).requiredTicks,
    10
  );
  throwsCode(
    () =>
      allocateLeaveFunding({
        charge: charge(),
        asOf: '2026-06-02',
        lots: [lot({ expiresOn: '2026-06-01' })],
      }),
    'entitlement_insufficient'
  );
  throwsCode(
    () =>
      allocateLeaveFunding({
        charge: charge(),
        asOf: '2026-05-01',
        lots: [lot({ validFrom: '2026-06-02' })],
      }),
    'entitlement_insufficient'
  );
  assert.equal(
    allocateLeaveFunding({
      charge: charge(10, '2026-06-02'),
      asOf: '2026-05-01',
      lots: [lot({ validFrom: '2026-06-02' })],
    }).availableTicks,
    100
  );
});
test('C3D aggregate availability does not erase restrictions on individual request dates', () => {
  const request = charge(2);
  request.segments = [
    { date: '2026-06-01', ticks: 1, coverageMinutes: 1 },
    { date: '2026-06-02', ticks: 1, coverageMinutes: 1 },
  ];
  throwsCode(
    () =>
      allocateLeaveFunding({
        charge: request,
        asOf: '2026-06-01',
        lots: [lot({ validFrom: '2026-06-02', grantedTicks: 2 })],
      }),
    'entitlement_insufficient'
  );
});
test('C3D rejects corrupt buckets, mixed units, duplicate keys, and forged charge totals', () => {
  const run = (inventory: EntitlementMathLot[]) =>
    allocateLeaveFunding({
      charge: charge(),
      asOf: '2026-06-01',
      lots: inventory,
    });
  throwsCode(() => run([lot({ reservedTicks: 101 })]));
  throwsCode(() => run([lot({ unit: 'day' })]), 'entitlement_unit_mismatch');
  throwsCode(() => run([lot(), lot()]));
  throwsCode(() => run([lot({ status: 'reversed' })]));
  throwsCode(() => run([lot({ usedTicks: 0.5 })]));
  throwsCode(() =>
    allocateLeaveFunding({
      charge: { ...charge(), requiredTicks: 1 },
      asOf: '2026-06-01',
      lots: [lot()],
    })
  );
});

// Exhaustive small-state oracle assigns one integer token at a time and explores
// all choices; it neither sorts FEFO nor imports the production helpers.
function feasible(
  tokens: number[],
  expiry: number[],
  start: number[],
  demands: number[]
): boolean {
  const search = (
    dateIndex: number,
    remaining: number,
    supply: number[]
  ): boolean => {
    if (!remaining)
      return (
        dateIndex === demands.length - 1 ||
        search(dateIndex + 1, demands[dateIndex + 1], supply)
      );
    for (let i = 0; i < supply.length; i++)
      if (supply[i] && start[i] <= dateIndex && expiry[i] >= dateIndex) {
        const next = [...supply];
        next[i]--;
        if (search(dateIndex, remaining - 1, next)) return true;
      }
    return false;
  };
  return search(0, demands[0], tokens);
}
test('C3D allocation agrees with independent exhaustive token oracle for 1,458 constrained inventories', () => {
  let count = 0;
  for (let a = 0; a <= 2; a++)
    for (let b = 0; b <= 2; b++)
      for (let c = 0; c <= 2; c++)
        for (let shape = 0; shape < 27; shape++)
          for (const demands of [
            [1, 1],
            [1, 2],
          ]) {
            let state = shape;
            const expiry: number[] = [],
              start: number[] = [];
            for (let i = 0; i < 3; i++) {
              const value = state % 3;
              state = Math.floor(state / 3);
              start.push(value === 2 ? 1 : 0);
              expiry.push(value === 0 ? 0 : 1);
            }
            const inventory = [a, b, c].map((ticks, i) =>
              lot({
                key: `lot-${i}`,
                grantedTicks: Math.max(ticks, 1),
                usedTicks: ticks === 0 ? 1 : 0,
                validFrom: `2026-06-0${start[i] + 1}`,
                expiresOn: `2026-06-0${expiry[i] + 1}`,
              })
            );
            const request: FundingCharge = {
              unit: 'minute',
              requiredTicks: demands[0] + demands[1],
              coverageMinutes: demands[0] + demands[1],
              segments: demands.map((ticks, i) => ({
                date: `2026-06-0${i + 1}`,
                ticks,
                coverageMinutes: ticks,
              })),
            };
            const expected = feasible([a, b, c], expiry, start, demands);
            try {
              const result = allocateLeaveFunding({
                charge: request,
                asOf: '2026-06-01',
                lots: inventory,
              });
              assert.equal(expected, true);
              assert.equal(
                result.allocations.reduce((sum, row) => sum + row.ticks, 0),
                request.requiredTicks
              );
              const used = [0, 0, 0];
              for (const row of result.allocations) {
                const i = Number(row.lotKey.at(-1)),
                  d = Number(row.date.at(-1)) - 1;
                assert.ok(start[i] <= d && expiry[i] >= d);
                used[i] += row.ticks;
              }
              assert.ok(used.every((used, i) => used <= [a, b, c][i]));
            } catch (error) {
              if (!(error instanceof EntitlementMathError)) throw error;
              assert.equal(error.code, 'entitlement_insufficient');
              assert.equal(expected, false);
            }
            count++;
          }
  assert.equal(count, 1458);
});
test('C3D original allocation refunds conserve quantity and expire instead of reviving old credits', () => {
  const inventory = [
    lot({ key: 'old', usedTicks: 10, expiresOn: '2026-06-01' }),
    lot({ key: 'valid', usedTicks: 7 }),
  ];
  const result = refundLeaveFunding({
    unit: 'minute',
    asOf: '2026-06-02',
    mode: 'reverse_used',
    lots: inventory,
    cycles: [],
    allocations: [
      { lotKey: 'old', ticks: 4 },
      { lotKey: 'old', ticks: 6 },
      { lotKey: 'valid', ticks: 7 },
    ],
  });
  assert.equal(result.refundedTicks, 17);
  assert.equal(result.expiredRefundTicks, 10);
  assert.equal(result.availableRefundTicks, 7);
  assert.deepEqual(result.deltas, [
    { lotKey: 'old', reservedDelta: 0, usedDelta: -10, expiredDelta: 10 },
    { lotKey: 'valid', reservedDelta: 0, usedDelta: -7, expiredDelta: 0 },
  ]);
  throwsCode(() =>
    refundLeaveFunding({
      unit: 'minute',
      asOf: '2026-06-02',
      mode: 'reverse_used',
      lots: inventory,
      cycles: [],
      allocations: [{ lotKey: 'old', ticks: 11 }],
    })
  );
});
test('C3D pending release uses only reserved bucket and inclusive expiry boundary', () => {
  const input = {
    unit: 'day' as const,
    mode: 'release_reserved' as const,
    lots: [
      lot({
        unit: 'day',
        grantedTicks: 2,
        reservedTicks: 1,
        expiresOn: '2026-06-01',
      }),
    ],
    cycles: [],
    allocations: [{ lotKey: 'a', ticks: 1 }],
  };
  assert.equal(
    refundLeaveFunding({ ...input, asOf: '2026-06-01' }).availableRefundTicks,
    1
  );
  assert.equal(
    refundLeaveFunding({ ...input, asOf: '2026-06-02' }).expiredRefundTicks,
    1
  );
  throwsCode(() =>
    refundLeaveFunding({ ...input, asOf: '2026-06-01', mode: 'reverse_used' })
  );
});
test('C3D refund into a past year-end lot stays available until its open cycle settles', () => {
  const input = {
    unit: 'minute' as const,
    asOf: '2027-01-03',
    mode: 'release_reserved' as const,
    lots: [lot({ reservedTicks: 20, usedTicks: 80 })],
    allocations: [{ lotKey: 'a', ticks: 20 }],
  };
  const open = refundLeaveFunding({
    ...input,
    cycles: [{ year: 2026, status: 'open', rule: rule() }],
  });
  assert.equal(open.availableRefundTicks, 20);
  assert.equal(open.expiredRefundTicks, 0);
  assert.deepEqual(open.deltas, [
    { lotKey: 'a', reservedDelta: -20, usedDelta: 0, expiredDelta: 0 },
  ]);
  const reversed = refundLeaveFunding({
    ...input,
    mode: 'reverse_used',
    allocations: [{ lotKey: 'a', ticks: 30 }],
    cycles: [{ year: 2026, status: 'open', rule: rule() }],
  });
  assert.equal(reversed.availableRefundTicks, 30);
  // The refunded ticks then reach the frozen cycle's eligible carry pool.
  const settlement = planEntitlementMaintenance({
    unit: 'minute',
    asOf: '2027-01-03',
    lots: [lot({ usedTicks: 80 })],
    cycles: [
      { year: 2026, status: 'open', rule: rule({ ratioBasisPoints: 5000 }) },
    ],
    settleYear: 2026,
  });
  assert.equal(settlement.settlementEligibleTicks, 20);
  assert.equal(settlement.carryTicks, 10);
  assert.equal(settlement.expiryTicks, 10);
  // A settled (or missing) cycle cannot take new ticks, so they expire.
  for (const cycles of [
    [{ year: 2026, status: 'settled' as const, rule: rule() }],
    [],
  ])
    assert.equal(
      refundLeaveFunding({ ...input, cycles }).expiredRefundTicks,
      20
    );
  // Mid-year lots keep ordinary expiry regardless of the cycle.
  assert.equal(
    refundLeaveFunding({
      ...input,
      lots: [lot({ expiresOn: '2026-06-30', reservedTicks: 20 })],
      cycles: [{ year: 2026, status: 'open', rule: rule() }],
    }).expiredRefundTicks,
    20
  );
});
test('C3D ordinary expiry preserves reservations and never consumes pending annual settlement', () => {
  const result = planEntitlementMaintenance({
    unit: 'minute',
    asOf: '2027-01-01',
    lots: [
      lot({
        key: 'mid',
        expiresOn: '2026-06-30',
        reservedTicks: 20,
        usedTicks: 5,
      }),
      lot(),
    ],
    cycles: [{ year: 2026, status: 'open', rule: rule() }],
  });
  assert.equal(result.expiryTicks, 75);
  assert.equal(result.carryTicks, 0);
  assert.deepEqual(result.otherSettlementDueYears, [2026]);
  assert.deepEqual(result.items, [
    { lotKey: 'mid', expireTicks: 75, carryTicks: 0 },
  ]);
});
test('C3D annual carry rounds once then caps, preserves reserved rights, and respects generations', () => {
  const result = planEntitlementMaintenance({
    unit: 'minute',
    asOf: '2027-01-01',
    settleYear: 2026,
    lots: [
      lot({ key: 'a', grantedTicks: 5, reservedTicks: 2 }),
      lot({ key: 'b', grantedTicks: 3 }),
      lot({ key: 'z', grantedTicks: 10, carryGeneration: 1 }),
    ],
    cycles: [
      {
        year: 2026,
        status: 'open',
        rule: rule({ ratioBasisPoints: 5000, capTicks: 2 }),
      },
    ],
  });
  assert.equal(result.settlementEligibleTicks, 6);
  assert.equal(result.carryTicks, 2);
  assert.equal(result.expiryTicks, 14);
  assert.deepEqual(result.children, [
    {
      parentLotKey: 'a',
      ticks: 2,
      carryGeneration: 1,
      validFrom: '2027-01-01',
      expiresOn: '2027-06-30',
      immediatelyExpired: false,
    },
  ]);
  assert.equal(
    result.items.reduce((s, row) => s + row.expireTicks + row.carryTicks, 0),
    16
  );
});
test('C3D carry null/zero cap and disabled policy have distinct explicit meaning', () => {
  const run = (r: EntitlementCarryRule) =>
    planEntitlementMaintenance({
      unit: 'day',
      asOf: '2027-01-01',
      settleYear: 2026,
      lots: [lot({ unit: 'day', grantedTicks: 3 })],
      cycles: [{ year: 2026, status: 'open', rule: r }],
    });
  assert.equal(run(rule()).carryTicks, 3);
  assert.equal(run(rule({ capTicks: 0 })).carryTicks, 0);
  assert.equal(run(rule({ enabled: false })).expiryTicks, 3);
  assert.equal(run(rule({ maxGenerations: 0 })).carryTicks, 0);
});
test('C3D carry agrees with independent integer accumulator oracle for 1,372 split/cap cases', () => {
  let count = 0;
  for (let a = 1; a <= 7; a++)
    for (let b = 1; b <= 7; b++)
      for (const bps of [0, 3333, 5000, 10000])
        for (const cap of [null, 0, 1, 2, 3, 7, 99]) {
          // Accumulate fractional credit in base 10000 once per eligible token.
          let remainder = 0,
            whole = 0;
          for (let i = 0; i < a + b; i++) {
            remainder += bps;
            while (remainder >= 10000) {
              whole++;
              remainder -= 10000;
            }
          }
          const expected = cap === null ? whole : Math.min(whole, cap);
          const input = {
            unit: 'minute' as const,
            asOf: '2027-01-01',
            settleYear: 2026,
            lots: [
              lot({ key: 'a', grantedTicks: a }),
              lot({ key: 'b', grantedTicks: b }),
            ],
            cycles: [
              {
                year: 2026,
                status: 'open' as const,
                rule: rule({ ratioBasisPoints: bps, capTicks: cap }),
              },
            ],
          };
          const actual = planEntitlementMaintenance(input);
          assert.equal(actual.carryTicks, expected);
          assert.equal(actual.expiryTicks, a + b - expected);
          assert.equal(
            actual.children.reduce((s, row) => s + row.ticks, 0),
            expected
          );
          const merged = planEntitlementMaintenance({
            ...input,
            lots: [lot({ grantedTicks: a + b })],
          });
          assert.equal(merged.carryTicks, expected);
          count++;
        }
  assert.equal(count, 1372);
});
test('C3D late carry expires in its fixed period without granting a new window', () => {
  const result = planEntitlementMaintenance({
    unit: 'day',
    asOf: '2027-07-01',
    settleYear: 2026,
    lots: [lot({ unit: 'day', grantedTicks: 3 })],
    cycles: [{ year: 2026, status: 'open', rule: rule() }],
  });
  assert.equal(result.carryValidFrom, '2027-01-01');
  assert.equal(result.carryExpiresOn, '2027-06-30');
  assert.equal(result.carriedImmediatelyExpiredTicks, 3);
  assert.equal(result.children[0].immediatelyExpired, true);
});
test('C3D missing/finalized cycles and premature annual settlement are rejected', () => {
  const input = {
    unit: 'minute' as const,
    asOf: '2027-01-01',
    settleYear: 2026,
    lots: [lot()],
    cycles: [],
  };
  throwsCode(
    () => planEntitlementMaintenance(input),
    'entitlement_cycle_required'
  );
  throwsCode(
    () =>
      planEntitlementMaintenance({
        ...input,
        cycles: [{ year: 2026, status: 'settled', rule: rule() }],
      }),
    'entitlement_cycle_settled'
  );
  throwsCode(() =>
    planEntitlementMaintenance({
      ...input,
      asOf: '2026-12-31',
      cycles: [{ year: 2026, status: 'open', rule: rule() }],
    })
  );
});
test('C3D explicit month expiry handles month end and leap day without timezone arithmetic', () => {
  const cases = [
    ['2026-01-31', 1, '2026-02-28'],
    ['2028-01-31', 1, '2028-02-29'],
    ['2028-02-29', 12, '2029-02-28'],
    ['2026-01-01', 6, '2026-06-30'],
    ['2026-01-15', 1, '2026-02-14'],
  ] as const;
  for (const [start, months, expected] of cases)
    assert.equal(
      entitlementExpiryOn(start, { kind: 'months_after_grant', months }),
      expected
    );
  assert.equal(entitlementExpiryOn('2026-03-01', { kind: 'none' }), null);
  assert.equal(
    entitlementExpiryOn('2026-03-01', { kind: 'calendar_year_end' }),
    '2026-12-31'
  );
  throwsCode(() => entitlementExpiryOn('2026-02-29', { kind: 'none' }));
  throwsCode(() =>
    entitlementExpiryOn('2199-12-31', { kind: 'months_after_grant', months: 1 })
  );
});
test('C3D annual accrual uses first eligible employment date and no hidden prorating', () => {
  const result = planAutomaticEntitlements(
    auto({ employment: [{ startOn: '2026-06-17', endOn: null }] })
  );
  assert.deepEqual(result, {
    totalTicks: 28,
    periods: [
      {
        key: '2026',
        validFrom: '2026-06-17',
        expiresOn: '2026-12-31',
        ticks: 28,
        immediatelyExpired: false,
      },
    ],
  });
  assert.equal(
    planAutomaticEntitlements(auto({ accountStartOn: '2026-08-01' })).periods[0]
      .validFrom,
    '2026-08-01'
  );
  assert.equal(
    planAutomaticEntitlements(
      auto({ employment: [{ startOn: '2026-11-01', endOn: null }] })
    ).totalTicks,
    0
  );
  assert.equal(
    planAutomaticEntitlements(
      auto({
        employment: [{ startOn: '2026-01-01', endOn: '2026-02-01' }],
        accountStartOn: '2026-02-02',
      })
    ).totalTicks,
    0
  );
});
test('C3D automatic periods are never repeated after expiry/reversal or policy amount change', () => {
  assert.equal(
    planAutomaticEntitlements(
      auto({ postedPeriodKeys: ['2026'], grantTicks: 40 })
    ).totalTicks,
    0
  );
  const result = planAutomaticEntitlements(
    auto({
      grantStartOn: '2025-01-01',
      accountStartOn: '2025-01-01',
      postedPeriodKeys: ['2025'],
    })
  );
  assert.deepEqual(
    result.periods.map((p) => p.key),
    ['2026']
  );
});

test('C3D zero automatic period is an explicit durable claim without a fake zero lot', () => {
  const zero = planAutomaticEntitlements(auto({ grantTicks: 0 }));
  assert.equal(zero.totalTicks, 0);
  assert.equal(zero.periods.length, 1);
  assert.equal(zero.periods[0].key, '2026');
  assert.equal(zero.periods[0].ticks, 0);
  assert.equal(
    planAutomaticEntitlements(
      auto({ grantTicks: 40, postedPeriodKeys: zero.periods.map((p) => p.key) })
    ).periods.length,
    0
  );
});
test('C3D monthly accrual requires complete ended months and continuous confirmed employment', () => {
  const result = planAutomaticEntitlements(
    auto({
      mode: 'monthly',
      grantTicks: 2,
      asOf: '2026-04-01',
      employment: [
        { startOn: '2026-01-15', endOn: '2026-02-14' },
        { startOn: '2026-02-15', endOn: '2026-03-15' },
      ],
    })
  );
  assert.deepEqual(
    result.periods.map(({ key, validFrom }) => ({ key, validFrom })),
    [{ key: '2026-02', validFrom: '2026-03-01' }]
  );
  const gap = planAutomaticEntitlements(
    auto({
      mode: 'monthly',
      grantTicks: 2,
      asOf: '2026-03-01',
      employment: [
        { startOn: '2026-01-01', endOn: '2026-02-13' },
        { startOn: '2026-02-15', endOn: null },
      ],
    })
  );
  assert.deepEqual(
    gap.periods.map((p) => p.key),
    ['2026-01']
  );
  assert.equal(
    planAutomaticEntitlements(
      auto({ mode: 'monthly', grantTicks: 2, asOf: '2026-01-31' })
    ).totalTicks,
    0
  );
  assert.deepEqual(
    planAutomaticEntitlements(
      auto({ mode: 'monthly', grantTicks: 2, asOf: '2026-02-01' })
    ).periods.map((p) => p.key),
    ['2026-01']
  );
});
test('C3D past-due automatic credits distinguish midyear expiry and year-end cycle', () => {
  const expired = planAutomaticEntitlements(
    auto({ expiry: { kind: 'months_after_grant', months: 3 } })
  );
  assert.equal(expired.periods[0].immediatelyExpired, true);
  const prior = auto({
    grantStartOn: '2025-01-01',
    accountStartOn: '2025-01-01',
  });
  assert.equal(
    planAutomaticEntitlements(prior).periods[0].immediatelyExpired,
    false
  );
  throwsCode(
    () =>
      planAutomaticEntitlements({
        ...prior,
        cycles: [{ year: 2025, status: 'settled', rule: rule() }],
      }),
    'entitlement_cycle_settled'
  );
  assert.deepEqual(
    planAutomaticEntitlements({
      ...prior,
      cycles: [{ year: 2025, status: 'settled', rule: rule() }],
      postedPeriodKeys: ['2025'],
    }).periods.map((p) => p.key),
    ['2026']
  );
});
test('C3D automatic invalid period keys, impossible employment dates, and manual amounts are rejected', () => {
  throwsCode(() =>
    planAutomaticEntitlements(auto({ postedPeriodKeys: ['2026-01'] }))
  );
  throwsCode(() =>
    planAutomaticEntitlements(auto({ postedPeriodKeys: ['2026', '2026'] }))
  );
  throwsCode(() =>
    planAutomaticEntitlements(
      auto({ employment: [{ startOn: '2026-02-01', endOn: '2026-01-01' }] })
    )
  );
  throwsCode(() =>
    planAutomaticEntitlements(auto({ mode: 'manual', grantTicks: 1 }))
  );
  assert.deepEqual(
    planAutomaticEntitlements(auto({ mode: 'manual', grantTicks: 0 })),
    { totalTicks: 0, periods: [] }
  );
});
test('C3D bounded operations reject overflow and excess inventory without silent truncation', () => {
  const inventory = Array.from({ length: 250 }, (_, i) =>
    lot({ key: `${i}`, grantedTicks: 1 })
  );
  assert.equal(
    allocateLeaveFunding({
      charge: charge(250),
      asOf: '2026-06-01',
      lots: inventory,
    }).allocations.length,
    250
  );
  throwsCode(
    () =>
      allocateLeaveFunding({
        charge: charge(),
        asOf: '2026-06-01',
        lots: [...inventory, lot({ key: 'extra' })],
      }),
    'entitlement_capacity'
  );
  throwsCode(
    () =>
      allocateLeaveFunding({
        charge: charge(),
        asOf: '2026-06-01',
        lots: [
          lot({ key: 'a', grantedTicks: 2147483647 }),
          lot({ key: 'b', grantedTicks: 1 }),
        ],
      }),
    'entitlement_capacity'
  );
  const refunds = Array.from({ length: 500 }, () => ({
    lotKey: 'a',
    ticks: 1,
  }));
  assert.equal(
    refundLeaveFunding({
      unit: 'minute',
      asOf: '2026-06-01',
      mode: 'release_reserved',
      lots: [lot({ grantedTicks: 500, reservedTicks: 500 })],
      cycles: [],
      allocations: refunds,
    }).refundedTicks,
    500
  );
  throwsCode(
    () =>
      refundLeaveFunding({
        unit: 'minute',
        asOf: '2026-06-01',
        mode: 'release_reserved',
        lots: [lot({ grantedTicks: 501, reservedTicks: 501 })],
        cycles: [],
        allocations: [...refunds, { lotKey: 'a', ticks: 1 }],
      }),
    'entitlement_capacity'
  );
});
test('C3D 200-year monthly boundary remains finite and preserves exact period ordering', () => {
  const result = planAutomaticEntitlements(
    auto({
      mode: 'monthly',
      grantTicks: 1,
      grantStartOn: '2000-01-01',
      accountStartOn: '2000-01-01',
      asOf: '2199-12-31',
      expiry: { kind: 'none' },
      employment: [{ startOn: '2000-01-01', endOn: null }],
    })
  );
  assert.equal(result.totalTicks, 2399);
  assert.equal(result.periods[0].key, '2000-01');
  assert.equal(result.periods.at(-1)!.key, '2199-11');
});
