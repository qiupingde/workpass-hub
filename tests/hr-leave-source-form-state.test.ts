import assert from 'node:assert/strict';
import test from 'node:test';

import {
  adjustmentNavVariant,
  emptyLeaveSourceCashState,
  leaveSourceCashReducer,
} from '../src/blocks/hr/payroll-adjustments/leave-source-state';

test('refund and reversal fields and confirmations remain independent', () => {
  let s = emptyLeaveSourceCashState();
  s = leaveSourceCashReducer(s, {
    type: 'record.update',
    field: 'amount',
    value: '40',
  });
  s = leaveSourceCashReducer(s, {
    type: 'record.update',
    field: 'date',
    value: '2026-10-29',
  });
  s = leaveSourceCashReducer(s, {
    type: 'record.update',
    field: 'reason',
    value: 'Record actual receipt',
  });
  s = leaveSourceCashReducer(s, { type: 'reversal.open', id: 'first-return' });
  s = leaveSourceCashReducer(s, {
    type: 'reversal.update',
    field: 'date',
    value: '2026-10-28',
  });
  s = leaveSourceCashReducer(s, {
    type: 'reversal.update',
    field: 'reason',
    value: 'Correct mistaken receipt',
  });
  s = leaveSourceCashReducer(s, { type: 'reversal.confirm', value: true });
  assert.deepEqual(s.record, {
    amount: '40',
    date: '2026-10-29',
    method: 'bank_transfer',
    reference: '',
    reason: 'Record actual receipt',
    confirmed: false,
  });
  assert.deepEqual(s.reversal, {
    id: 'first-return',
    date: '2026-10-28',
    reason: 'Correct mistaken receipt',
    confirmed: true,
  });
  s = leaveSourceCashReducer(s, { type: 'record.confirm', value: true });
  s = leaveSourceCashReducer(s, {
    type: 'record.update',
    field: 'reference',
    value: 'receipt-1',
  });
  assert.equal(s.record.confirmed, false);
  assert.equal(s.reversal.confirmed, true);
  s = leaveSourceCashReducer(s, { type: 'reversal.open', id: 'second-return' });
  assert.deepEqual(s.reversal, {
    id: 'second-return',
    date: '',
    reason: '',
    confirmed: false,
  });
  assert.equal(s.record.reason, 'Record actual receipt');
  assert.deepEqual(
    leaveSourceCashReducer(s, { type: 'reset' }),
    emptyLeaveSourceCashState()
  );
});

test('active navigation follows the actual adjustment page', () => {
  for (const view of ['list', 'detail', 'new', 'leave-source'] as const) {
    const tabs = ['list', 'new', 'leave-source'] as const;
    const active = tabs.filter(
      (tab) => adjustmentNavVariant(view, tab) === 'default'
    );
    assert.deepEqual(active, [view === 'detail' ? 'list' : view]);
  }
});
