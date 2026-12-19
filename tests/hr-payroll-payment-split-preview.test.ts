import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  previewPaymentSplit,
  type PaymentSplitRule,
} from '../src/modules/hr/operations/payment-split-preview';

const rule: PaymentSplitRule = {
  startsOn: '2030-01-01',
  endsOn: '2030-12-31',
  lines: [
    {
      key: 'one',
      method: 'bank',
      beneficiaryId: 'account-1',
      basisPoints: 3333,
      remainderPriority: 1,
    },
    {
      key: 'two',
      method: 'bank',
      beneficiaryId: 'account-2',
      basisPoints: 3333,
      remainderPriority: 0,
    },
    { key: 'cash', method: 'cash', basisPoints: 3334, remainderPriority: 2 },
  ],
};
test('split conserves cents and resolves remainder deterministically regardless of input order', () => {
  const split = previewPaymentSplit(100, '2030-01-01', rule);
  assert.deepEqual(
    split.map((v) => v.amountCents),
    [33, 33, 34]
  );
  const tie = previewPaymentSplit(1, '2030-12-31', rule);
  assert.deepEqual(
    tie.map((v) => v.amountCents),
    [0, 0, 1]
  );
  const exactTie: PaymentSplitRule = {
    ...rule,
    lines: [
      { key: 'a', method: 'cash', basisPoints: 5000, remainderPriority: 1 },
      { key: 'b', method: 'cheque', basisPoints: 5000, remainderPriority: 0 },
    ],
  };
  assert.deepEqual(
    Object.fromEntries(
      previewPaymentSplit(1, '2030-06-01', exactTie).map((x) => [
        x.key,
        x.amountCents,
      ])
    ),
    { a: 0, b: 1 }
  );
  assert.deepEqual(
    Object.fromEntries(
      previewPaymentSplit(1, '2030-06-01', {
        ...exactTie,
        lines: [...exactTie.lines].reverse(),
      }).map((x) => [x.key, x.amountCents])
    ),
    { b: 1, a: 0 }
  );
  for (let amount = 1; amount <= 5000; amount++) {
    const values = previewPaymentSplit(amount, '2030-06-01', rule);
    assert.equal(
      values.reduce((sum, v) => sum + v.amountCents, 0),
      amount
    );
    for (const item of values) assert.ok(item.amountCents >= 0);
  }
  assert.equal(
    previewPaymentSplit(100000000, '2030-06-01', rule).reduce(
      (n, v) => n + v.amountCents,
      0
    ),
    100000000
  );
});
test('invalid amounts, dates, percentages, destinations and tie orders fail closed', () => {
  for (const amount of [0, -1, 0.5, NaN, Infinity, 100000001])
    assert.throws(() => previewPaymentSplit(amount, '2030-01-01', rule));
  for (const day of ['2029-12-31', '2031-01-01', '2030-02-30', 'not-a-date'])
    assert.throws(() => previewPaymentSplit(100, day, rule));
  const variants: PaymentSplitRule[] = [
    {
      ...rule,
      lines: [
        {
          key: 'one',
          method: 'bank',
          beneficiaryId: 'a',
          basisPoints: 3000,
          remainderPriority: 0,
        },
        {
          key: 'two',
          method: 'bank',
          beneficiaryId: 'b',
          basisPoints: 3000,
          remainderPriority: 1,
        },
        {
          key: 'three',
          method: 'bank',
          beneficiaryId: 'c',
          basisPoints: 4000,
          remainderPriority: 2,
        },
      ],
    },
    {
      ...rule,
      lines: [
        {
          key: 'first',
          method: 'cash',
          basisPoints: 5000,
          remainderPriority: 0,
        },
        {
          key: 'second',
          method: 'cash',
          basisPoints: 5000,
          remainderPriority: 1,
        },
      ],
    },
    { ...rule, startsOn: '2030-02-30' },
    { ...rule, endsOn: '2029-01-01' },
    { ...rule, lines: rule.lines.slice(0, 2) },
    {
      ...rule,
      lines: rule.lines.map((x, i) => (i === 0 ? { ...x, basisPoints: 0 } : x)),
    },
    {
      ...rule,
      lines: rule.lines.map((x, i) => (i === 0 ? { ...x, key: 'two' } : x)),
    },
    {
      ...rule,
      lines: rule.lines.map((x, i) =>
        i === 0 ? { ...x, remainderPriority: 0 } : x
      ),
    },
    {
      ...rule,
      lines: rule.lines.map((x, i) =>
        i === 0 ? { ...x, beneficiaryId: 'account-2' } : x
      ),
    },
    {
      ...rule,
      lines: rule.lines.map((x, i) =>
        i === 0 ? { ...x, beneficiaryId: '' } : x
      ),
    },
    {
      ...rule,
      lines: rule.lines.map((x, i) =>
        i === 0 ? { ...x, beneficiaryId: ' account-2 ' } : x
      ),
    },
    {
      ...rule,
      lines: rule.lines.map((x, i) =>
        i === 2 ? { ...x, beneficiaryId: 'account-3' } : x
      ),
    },
  ];
  for (const bad of variants)
    assert.throws(() => previewPaymentSplit(100, '2030-06-01', bad));
});
