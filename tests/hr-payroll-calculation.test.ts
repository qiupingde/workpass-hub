import assert from 'node:assert/strict';
import { test } from 'node:test';

import type {
  PayrollMoneyComponent,
  PayrollRounding,
} from '../src/config/hr/payroll-calculation';
import {
  calculatePayrollAmounts,
  PayrollCalculationError,
} from '../src/modules/hr/payroll-settlement/math';
import { payrollDeductionCoverage } from '../src/modules/hr/payroll-settlement/math-coverage';

const q = (numerator: number, denominator = 1) => ({ numerator, denominator });
function component(
  overrides: Partial<PayrollMoneyComponent> = {}
): PayrollMoneyComponent {
  return {
    key: 'normal',
    label: 'Configured normal work',
    type: 'earning',
    unit: 'minute',
    rate: { currency: 'SGD', minorUnits: 1000, per: q(60) },
    rounding: 'half_up',
    quantities: [{ sourceKey: 'time-a:normal', quantity: q(60) }],
    ...overrides,
  };
}
const calc = (components: PayrollMoneyComponent[], allocatedCents = 0) =>
  calculatePayrollAmounts({ currency: 'SGD', components, allocatedCents });
const code = (expected: string) => (error: unknown) =>
  error instanceof PayrollCalculationError && error.code === expected;

test('configured components preserve exact quantity, currency, gross, deductions and advance recovery', () => {
  const result = calc(
    [
      component({
        quantities: [
          { sourceKey: 'a', quantity: q(31) },
          { sourceKey: 'b', quantity: q(31) },
        ],
      }),
      component({
        key: 'fixed',
        label: 'Explicit fixed pay',
        unit: 'period',
        rate: { currency: 'SGD', minorUnits: 10000, per: q(1) },
        quantities: [{ sourceKey: 'fixed-period', quantity: q(1) }],
      }),
      component({
        key: 'unpaid',
        label: 'Approved unpaid leave',
        type: 'deduction',
        quantities: [{ sourceKey: 'leave-a', quantity: q(30) }],
      }),
    ],
    200
  );
  assert.equal(result.grossCents, 11033);
  assert.equal(result.otherDeductionsCents, 500);
  assert.equal(result.allocatedCents, 200);
  assert.equal(result.netCents, 10333);
  assert.deepEqual(result.lines[0].exactMinorUnits, {
    numerator: '3100',
    denominator: '3',
  });
});

test('rate per fractional day is applied as a rational quantity without minute conversion', () => {
  const result = calc([
    component({
      unit: 'day',
      rate: { currency: 'SGD', minorUnits: 100, per: q(1, 2) },
      quantities: [{ sourceKey: 'day-quantity', quantity: q(3, 2) }],
    }),
  ]);
  assert.equal(result.grossCents, 300);
  assert.deepEqual(result.lines[0].quantity, {
    numerator: '3',
    denominator: '2',
  });
});

test('rounding is explicit, including ties and zero', () => {
  for (const [n, d, down, half, up] of [
    [1, 2, 0, 1, 1],
    [1, 3, 0, 0, 1],
    [2, 3, 0, 1, 1],
    [5, 2, 2, 3, 3],
    [0, 5, 0, 0, 0],
  ]) {
    for (const [rounding, expected] of [
      ['down', down],
      ['half_up', half],
      ['up', up],
    ] as [PayrollRounding, number][]) {
      assert.equal(
        calc([
          component({
            rate: { currency: 'SGD', minorUnits: 1, per: q(1) },
            rounding,
            quantities: [{ sourceKey: 'a', quantity: q(n, d) }],
          }),
        ]).grossCents,
        expected
      );
    }
  }
  assert.throws(
    () => calc([component({ rounding: undefined as never })]),
    code('payroll_rounding_required')
  );
});

test('a component aggregates fractions before rounding and is invariant to splitting and order', () => {
  const partial = [1, 2, 3].map((i) => ({
    sourceKey: `s${i}`,
    quantity: q(1, 3),
  }));
  for (const rounding of ['down', 'half_up', 'up'] as const) {
    const base = component({
      rate: { currency: 'SGD', minorUnits: 1, per: q(1) },
      rounding,
    });
    const split = calc([{ ...base, quantities: partial }]);
    const reversed = calc([{ ...base, quantities: [...partial].reverse() }]);
    const whole = calc([
      { ...base, quantities: [{ sourceKey: 'whole', quantity: q(1) }] },
    ]);
    assert.equal(split.grossCents, 1);
    assert.deepEqual(split, reversed);
    assert.equal(split.grossCents, whole.grossCents);
  }
});

test('independently rounded site costs can exceed the employee payroll component', () => {
  // Synthetic one-cent hourly rate isolates the tie: each half hour is half a
  // cent. A cost report must allocate the single payroll cent rather than
  // silently recalculate and round each site as an independent payroll line.
  const rate = { currency: 'SGD', minorUnits: 1, per: q(60) };
  const quantities = [
    { sourceKey: 'site-a:normal', quantity: q(30) },
    { sourceKey: 'site-b:normal', quantity: q(30) },
  ];
  const employee = calc([component({ rate, quantities })]);
  const separateSites = quantities.map(
    (quantity) => calc([component({ rate, quantities: [quantity] })]).grossCents
  );
  assert.equal(employee.grossCents, 1);
  assert.deepEqual(separateSites, [1, 1]);
  assert.notEqual(separateSites[0] + separateSites[1], employee.grossCents);
});

test('large products use exact integer arithmetic and amount caps reject rather than clamp', () => {
  const big = component({
    rate: {
      currency: 'SGD',
      minorUnits: 100_000_000,
      per: q(999999937, 999999929),
    },
    quantities: [{ sourceKey: 'a', quantity: q(999999937, 999999929) }],
  });
  assert.equal(calc([big]).grossCents, 100_000_000);
  assert.throws(
    () =>
      calc([
        big,
        component({
          key: 'extra',
          rate: { currency: 'SGD', minorUnits: 1, per: q(1) },
          quantities: [{ sourceKey: 'b', quantity: q(1) }],
        }),
      ]),
    code('payroll_amount_limit')
  );
  assert.throws(
    () => calc([{ ...big, quantities: [{ sourceKey: 'a', quantity: q(2) }] }]),
    code('payroll_amount_limit')
  );
});

test('deductions and separate advance recovery cannot create negative net or duplicate automatic recovery', () => {
  const earning = component(),
    deduction = component({
      key: 'd',
      type: 'deduction',
      quantities: [{ sourceKey: 'd', quantity: q(30) }],
    });
  assert.equal(calc([earning, deduction], 500).netCents, 0);
  assert.throws(
    () => calc([earning, deduction], 501),
    code('payroll_deductions_exceed_gross')
  );
  assert.equal(calc([earning], 500).lines.length, 1);
});

test('duplicate source rows, duplicate components, unsafe integers and zero divisors fail closed', () => {
  assert.throws(
    () => calc([component(), component()]),
    code('payroll_component_key')
  );
  assert.throws(
    () =>
      calc([
        component({
          quantities: [
            { sourceKey: 'a', quantity: q(1) },
            { sourceKey: 'a', quantity: q(1) },
          ],
        }),
      ]),
    code('payroll_duplicate_quantity_source')
  );
  for (const quantity of [
    q(1, 0),
    q(-1),
    q(Number.MAX_SAFE_INTEGER + 1),
    q(1.5),
    q(NaN),
  ])
    assert.throws(
      () => calc([component({ quantities: [{ sourceKey: 'a', quantity }] })]),
      code('payroll_invalid_integer')
    );
  assert.throws(
    () =>
      calc([
        component({ rate: { currency: 'SGD', minorUnits: 1, per: q(0) } }),
      ]),
    code('payroll_invalid_integer')
  );
});

test('currency and unit mismatch are not silently converted', () => {
  assert.throws(
    () =>
      calc([
        component({ rate: { currency: 'USD', minorUnits: 100, per: q(1) } }),
      ]),
    code('payroll_currency_mismatch')
  );
  assert.throws(
    () => calc([component({ unit: 'ticks' as never })]),
    code('payroll_quantity_unit')
  );
  assert.throws(
    () =>
      calculatePayrollAmounts({
        currency: 'sgd',
        components: [component()],
        allocatedCents: 0,
      }),
    code('payroll_invalid_currency')
  );
});

test('5000 quantity rows are complete, 5001 and excessive fraction precision are explicit capacity errors', () => {
  const quantities = Array.from({ length: 5000 }, (_, i) => ({
    sourceKey: `s${i}`,
    quantity: q(1),
  }));
  assert.equal(
    calc([
      component({
        quantities,
        rate: { currency: 'SGD', minorUnits: 1, per: q(1) },
      }),
    ]).grossCents,
    5000
  );
  assert.throws(
    () =>
      calc([
        component({
          quantities: [...quantities, { sourceKey: 'extra', quantity: q(1) }],
        }),
      ]),
    code('payroll_quantity_capacity')
  );
  const primes = [
    100000007, 100000037, 100000039, 100000049, 100000073, 100000081, 100000123,
    100000127, 100000193, 100000213, 100000217, 100000223, 100000231, 100000237,
    100000259,
  ];
  assert.throws(
    () =>
      calc([
        component({
          quantities: primes.map((d, i) => ({
            sourceKey: `p${i}`,
            quantity: q(1, d),
          })),
        }),
      ]),
    code('payroll_fraction_capacity')
  );
});

test('calculations do not mutate source quantities or return references to mutable rate input', () => {
  const entry = component();
  const before = structuredClone(entry);
  const output = calc([entry]);
  output.lines[0].rate.per.numerator = 500;
  output.lines[0].sourceKeys.push('not-input');
  assert.deepEqual(entry, before);
});

test('precision capacity is independent of row order, including complementary prime-denominator fractions', () => {
  const primes = [
    100000007, 100000037, 100000039, 100000049, 100000073, 100000081, 100000123,
    100000127, 100000193, 100000213, 100000217, 100000223, 100000231, 100000237,
    100000259,
  ];
  const first = primes.map((p, i) => ({
    sourceKey: `first-${i}`,
    quantity: q(1, p),
  }));
  const rest = primes.map((p, i) => ({
    sourceKey: `rest-${i}`,
    quantity: q(p - 1, p),
  }));
  const grouped = [...first, ...rest];
  const interleaved = first.flatMap((row, i) => [row, rest[i]]);
  const definition = component({
    rate: { currency: 'SGD', minorUnits: 1, per: q(1) },
  });
  for (const quantities of [grouped, interleaved, [...grouped].reverse()]) {
    const result = calc([{ ...definition, quantities }]);
    assert.equal(result.grossCents, 15);
    assert.deepEqual(result.lines[0].quantity, {
      numerator: '15',
      denominator: '1',
    });
  }
  for (const quantities of [first, [...first].reverse()])
    assert.throws(
      () => calc([{ ...definition, quantities }]),
      code('payroll_fraction_capacity')
    );
});

test('small rational matrix matches independent safe-number cross multiplication and rounding oracle', () => {
  let combinations = 0;
  for (let n = 0; n <= 16; n++)
    for (let d = 1; d <= 9; d++)
      for (const price of [0, 1, 7, 31])
        for (const rounding of ['half_up', 'down', 'up'] as const) {
          const numerator = n * price * 3,
            denominator = d * 7;
          const expected =
            rounding === 'down'
              ? Math.floor(numerator / denominator)
              : rounding === 'up'
                ? Math.ceil(numerator / denominator)
                : Math.floor((2 * numerator + denominator) / (2 * denominator));
          const line = calc([
            component({
              rate: { currency: 'SGD', minorUnits: price, per: q(7, 3) },
              rounding,
              quantities: [{ sourceKey: 'oracle', quantity: q(n, d) }],
            }),
          ]).lines[0];
          assert.equal(line.amountCents, expected);
          assert.equal(
            BigInt(line.exactMinorUnits.numerator) * BigInt(denominator),
            BigInt(line.exactMinorUnits.denominator) * BigInt(numerator)
          );
          combinations++;
        }
  assert.equal(combinations, 1836);
});

test('approved unpaid leave owns overlap and removes it from absence exactly once', () => {
  const [day] = payrollDeductionCoverage([
    {
      date: '2026-10-01',
      unpaid: [{ sourceKey: 'leave-1', startMinute: 540, endMinute: 780 }],
      absence: [{ startMinute: 540, endMinute: 1020 }],
    },
  ]);
  assert.deepEqual(
    {
      unpaid: day.unpaidMinutes,
      before: day.originalAbsenceMinutes,
      absence: day.absenceMinutes,
      removed: day.overlapRemovedMinutes,
      total: day.totalDeductibleMinutes,
    },
    { unpaid: 240, before: 480, absence: 240, removed: 240, total: 480 }
  );
  assert.deepEqual(day.slices, [
    {
      startMinute: 540,
      endMinute: 780,
      kind: 'unpaid_leave',
      sourceKey: 'leave-1',
    },
    { startMinute: 780, endMinute: 1020, kind: 'absence', sourceKey: null },
  ]);
});

test('coverage uses half-open intervals and deduplicates repeated portions of the same source', () => {
  const [day] = payrollDeductionCoverage([
    {
      date: '2026-10-01',
      unpaid: [
        { sourceKey: 'a', startMinute: 0, endMinute: 20 },
        { sourceKey: 'a', startMinute: 10, endMinute: 30 },
      ],
      absence: [
        { startMinute: 30, endMinute: 60 },
        { startMinute: 50, endMinute: 80 },
      ],
    },
  ]);
  assert.equal(day.unpaidMinutes, 30);
  assert.equal(day.absenceMinutes, 50);
  assert.equal(day.overlapRemovedMinutes, 0);
  assert.equal(day.totalDeductibleMinutes, 80);
  assert.throws(
    () =>
      payrollDeductionCoverage([
        {
          date: '2026-10-01',
          unpaid: [
            { sourceKey: 'a', startMinute: 0, endMinute: 20 },
            { sourceKey: 'b', startMinute: 19, endMinute: 30 },
          ],
          absence: [],
        },
      ]),
    code('payroll_overlapping_unpaid_sources')
  );
});

test('absence is never inferred from missing work, and dates/intervals cannot normalize silently', () => {
  const [empty] = payrollDeductionCoverage([
    { date: '2024-02-29', unpaid: [], absence: [] },
  ]);
  assert.equal(empty.totalDeductibleMinutes, 0);
  for (const date of ['2026-02-29', '2026-04-31', '2200-01-01', '2026-1-01'])
    assert.throws(
      () => payrollDeductionCoverage([{ date, unpaid: [], absence: [] }]),
      code('payroll_invalid_date')
    );
  assert.throws(
    () =>
      payrollDeductionCoverage([
        {
          date: '2026-01-01',
          unpaid: [],
          absence: [{ startMinute: 100, endMinute: 100 }],
        },
      ]),
    code('payroll_invalid_interval')
  );
  assert.throws(
    () =>
      payrollDeductionCoverage([
        {
          date: '2026-01-01',
          unpaid: [],
          absence: [{ startMinute: 0, endMinute: 1441 }],
        },
      ]),
    code('payroll_invalid_integer')
  );
  assert.throws(
    () =>
      payrollDeductionCoverage([
        { date: '2026-01-01', unpaid: [], absence: [] },
        { date: '2026-01-01', unpaid: [], absence: [] },
      ]),
    code('payroll_invalid_date')
  );
});

test('cross-day coverage retains exact dates and source identifiers without charging midnight twice', () => {
  const input = [
    {
      date: '2026-11-01',
      unpaid: [{ sourceKey: 'crossing', startMinute: 0, endMinute: 60 }],
      absence: [{ startMinute: 0, endMinute: 60 }],
    },
    {
      date: '2026-10-31',
      unpaid: [{ sourceKey: 'crossing', startMinute: 1380, endMinute: 1440 }],
      absence: [{ startMinute: 1380, endMinute: 1440 }],
    },
  ];
  const before = structuredClone(input),
    result = payrollDeductionCoverage(input);
  assert.deepEqual(
    result.map((d) => d.date),
    ['2026-10-31', '2026-11-01']
  );
  assert.equal(
    result.reduce((sum, day) => sum + day.totalDeductibleMinutes, 0),
    120
  );
  assert.equal(
    result.reduce((sum, day) => sum + day.absenceMinutes, 0),
    0
  );
  assert.deepEqual(input, before);
});

test('coverage limits apply across the entire request, not only each day', () => {
  const absence = Array.from({ length: 2500 }, () => ({
    startMinute: 0,
    endMinute: 1,
  }));
  assert.equal(
    payrollDeductionCoverage([
      { date: '2026-01-01', unpaid: [], absence },
      { date: '2026-01-02', unpaid: [], absence },
    ]).length,
    2
  );
  assert.throws(
    () =>
      payrollDeductionCoverage([
        { date: '2026-01-01', unpaid: [], absence },
        {
          date: '2026-01-02',
          unpaid: [],
          absence: [...absence, { startMinute: 1, endMinute: 2 }],
        },
      ]),
    code('payroll_coverage_capacity')
  );
});
