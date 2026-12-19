import assert from 'node:assert/strict';
import test from 'node:test';

import {
  evaluateAdvancePartial,
  type AdvanceCashMovement,
} from '../src/modules/hr/operations/advance-partial-ledger';

const base = {
  companyId: 'company',
  personId: 'worker',
  advanceId: 'advance',
  currency: 'SGD',
  approvedCents: 100_00,
  advanceOn: '2030-01-01',
  reservedCents: 0,
  settledCents: 0,
  movements: [] as AdvanceCashMovement[],
};
const movement = (
  id: string,
  kind: AdvanceCashMovement['kind'],
  amountCents: number,
  paidOn: string,
  status: AdvanceCashMovement['status'] = 'posted'
): AdvanceCashMovement => ({
  id,
  kind,
  amountCents,
  paidOn,
  status,
  companyId: base.companyId,
  personId: base.personId,
  advanceId: base.advanceId,
  currency: base.currency,
});

test('instalments consume the approval ceiling; repayments do not recreate approval', () => {
  const result = evaluateAdvancePartial({
    ...base,
    reservedCents: 500,
    settledCents: 1000,
    movements: [
      movement('first', 'advance_disbursement', 4000, '2030-01-02'),
      movement('repay', 'advance_refund', 500, '2030-01-03'),
      movement('second', 'advance_disbursement', 2000, '2030-01-04'),
    ],
  });
  assert.deepEqual(result, {
    disbursedCents: 6000,
    undisbursedCents: 4000,
    refundedCents: 500,
    reservedCents: 500,
    settledCents: 1000,
    outstandingCents: 4500,
    availableCents: 4000,
    status: 'partially_disbursed',
  });
  assert.throws(
    () =>
      evaluateAdvancePartial({
        ...base,
        movements: [
          movement('a', 'advance_disbursement', 10000, '2030-01-01'),
          movement('b', 'advance_refund', 4000, '2030-01-02'),
          movement('c', 'advance_disbursement', 1, '2030-01-03'),
        ],
      }),
    /approved/
  );
});
test('refunds and allocations require real posted funds and cannot use a later disbursement', () => {
  assert.throws(
    () =>
      evaluateAdvancePartial({
        ...base,
        movements: [
          movement('a', 'advance_disbursement', 1000, '2030-01-02'),
          movement('refund', 'advance_refund', 1500, '2030-01-03'),
          movement('later', 'advance_disbursement', 1000, '2030-01-04'),
        ],
      }),
    /predates/
  );
  assert.throws(
    () =>
      evaluateAdvancePartial({
        ...base,
        settledCents: 1001,
        movements: [movement('a', 'advance_disbursement', 1000, '2030-01-02')],
      }),
    /Allocations/
  );
  assert.equal(
    evaluateAdvancePartial({
      ...base,
      movements: [
        movement('repay', 'advance_refund', 100, '2030-01-02'),
        movement('paid', 'advance_disbursement', 100, '2030-01-02'),
      ],
    }).availableCents,
    0
  );
});
test('reversal removes only its original cash and fails closed if it uncovers repayment or allocations', () => {
  const first = movement('a', 'advance_disbursement', 4000, '2030-01-02');
  const second = movement('b', 'advance_disbursement', 6000, '2030-01-03');
  assert.equal(
    evaluateAdvancePartial({ ...base, movements: [first, second] }).status,
    'disbursed'
  );
  assert.equal(
    evaluateAdvancePartial({
      ...base,
      movements: [first, { ...second, status: 'reversed' }],
    }).availableCents,
    4000
  );
  assert.throws(
    () =>
      evaluateAdvancePartial({
        ...base,
        reservedCents: 5000,
        movements: [first, { ...second, status: 'reversed' }],
      }),
    /Allocations/
  );
  assert.throws(
    () =>
      evaluateAdvancePartial({
        ...base,
        movements: [
          { ...first, status: 'reversed' },
          movement('refund', 'advance_refund', 1000, '2030-01-02'),
          second,
        ],
      }),
    /predates/
  );
});
test('missing or corrupt history is never inferred as paid', () => {
  assert.equal(evaluateAdvancePartial(base).undisbursedCents, 10000);
  assert.throws(
    () => evaluateAdvancePartial({ ...base, settledCents: 1 }),
    /Allocations/
  );
  for (const bad of [
    movement('x', 'advance_disbursement', 1, '2030-02-30'),
    {
      ...movement('x', 'advance_disbursement', 1, '2030-01-02'),
      companyId: 'other',
    },
    {
      ...movement('x', 'advance_disbursement', 1, '2030-01-02'),
      currency: 'USD',
    },
    movement('x', 'advance_disbursement', 1, '2029-12-31'),
  ])
    assert.throws(
      () => evaluateAdvancePartial({ ...base, movements: [bad] }),
      /Invalid/
    );
  const duplicate = movement('x', 'advance_disbursement', 1, '2030-01-01');
  assert.throws(
    () =>
      evaluateAdvancePartial({ ...base, movements: [duplicate, duplicate] }),
    /Invalid/
  );
});
