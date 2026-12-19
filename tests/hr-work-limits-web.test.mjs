import assert from 'node:assert/strict';
import test from 'node:test';

import {
  clearWorkLimitIdentity,
  currentWorkLimitIdentity,
  isWorkLimitReason,
  notifyWorkLimitSuccess,
  originalWorkLimitRequest,
  presentWorkLimitIntent,
  safeWorkLimitWarnings,
  setWorkLimitIdentity,
  workLimitExecutedEvent,
  workLimitIntentEvent,
  workLimitOperation,
  workLimitWarningEvent,
} from '../src/lib/hr-work-limit-intent.ts';

test('work limit intent captures only exact allowlisted original POST endpoints and business actions', () => {
  const data = { id: 'time-a', version: 3 };
  for (const [url, action] of [
    ['/api/hr/command', 'time.void'],
    ['/api/hr/work-limits', 'exception.review'],
    ['https://other.invalid/api/hr/command', 'time.submit'],
    ['/api/hr/command?copy=1', 'time.submit'],
    ['/api/hr/attendance', 'event.record'],
  ])
    assert.equal(
      workLimitOperation(url, { companyId: 'a', action, data }),
      null
    );
  assert.equal(
    workLimitOperation('/api/hr/command', {
      companyId: 'a',
      action: 'time.submit',
      data,
    }).operation.action,
    'time.submit'
  );
});
test('work limit intent snapshots the actual input and removes old authorization and execution key', () => {
  const body = {
    companyId: 'a',
    action: 'time.save',
    data: {
      personId: 'p',
      normalMinutes: 60,
      nested: { value: 'original' },
      idempotencyKey: 'old',
      workLimitAuthorization: { evaluationId: 'old', exceptionId: 'old' },
    },
  };
  const intent = workLimitOperation('/api/hr/command', body);
  body.data.normalMinutes = 120;
  body.data.nested.value = 'edited';
  assert.equal(intent.operation.data.normalMinutes, 60);
  assert.equal(intent.operation.data.nested.value, 'original');
  assert.equal('idempotencyKey' in intent.operation.data, false);
  assert.equal('workLimitAuthorization' in intent.operation.data, false);
});
test('original endpoint mapping preserves namespaced batch and attendance actions without creating a new execution path', () => {
  const batch = workLimitOperation('/api/hr/time-batches', {
    companyId: 'a',
    action: 'unit.submit',
    data: { id: 'batch', unitId: 'unit' },
  }).operation;
  assert.equal(batch.action, 'batch.unit.submit');
  assert.deepEqual(originalWorkLimitRequest(batch), {
    url: '/api/hr/time-batches',
    action: 'unit.submit',
  });
  const attendance = workLimitOperation('/api/hr/attendance', {
    companyId: 'a',
    action: 'drafts.create',
    data: { calculationId: 'c' },
  }).operation;
  assert.deepEqual(originalWorkLimitRequest(attendance), {
    url: '/api/hr/attendance',
    action: 'drafts.create',
  });
  assert.throws(() =>
    originalWorkLimitRequest({ action: 'policy.publish', data: {} })
  );
});
test('only the two fixed reason codes enable work-limit assistance, not an error-supplied action or nested payload', () => {
  assert.equal(isWorkLimitReason({ reasonCode: 'work_limit_exceeded' }), true);
  assert.equal(
    isWorkLimitReason({ reasonCode: 'work_limit_source_changed' }),
    true
  );
  assert.equal(
    isWorkLimitReason({
      reasonCode: 'permission_denied',
      action: 'time.approve',
    }),
    false
  );
  assert.equal(
    isWorkLimitReason({
      data: { reasonCode: 'work_limit_exceeded' },
      action: 'time.save',
    }),
    false
  );
  assert.equal(isWorkLimitReason(null), false);
});
test('late work-limit responses cannot reopen input after switching company or returning to the original company', () => {
  const oldWindow = globalThis.window;
  const surface = new EventTarget();
  globalThis.window = surface;
  try {
    const received = [];
    surface.addEventListener(workLimitIntentEvent, (e) =>
      received.push(e.detail)
    );
    setWorkLimitIdentity('u', 'a');
    const old = currentWorkLimitIdentity();
    setWorkLimitIdentity('u', 'b');
    assert.equal(
      presentWorkLimitIntent(
        { action: 'time.save', data: { personId: 'p' } },
        'a',
        old
      ),
      false
    );
    setWorkLimitIdentity('u', 'a');
    assert.equal(
      presentWorkLimitIntent(
        { action: 'time.save', data: { personId: 'p' } },
        'a',
        old
      ),
      false
    );
    assert.equal(received.length, 0);
    assert.equal(
      presentWorkLimitIntent(
        { action: 'time.save', data: { personId: 'p' } },
        'a'
      ),
      true
    );
    assert.equal(received.length, 1);
  } finally {
    setWorkLimitIdentity('', '');
    globalThis.window = oldWindow;
  }
});
test('logout, account change, and stale component cleanup cannot reuse or clear the current identity generation', () => {
  const oldWindow = globalThis.window;
  globalThis.window = new EventTarget();
  try {
    const oldGeneration = setWorkLimitIdentity('u', 'a'),
      old = currentWorkLimitIdentity();
    setWorkLimitIdentity('v', 'a');
    clearWorkLimitIdentity(oldGeneration);
    assert.equal(currentWorkLimitIdentity().userId, 'v');
    assert.equal(
      presentWorkLimitIntent(
        { action: 'time.submit', data: { id: 'x' } },
        'a',
        old
      ),
      false
    );
    setWorkLimitIdentity('', '');
    assert.equal(
      presentWorkLimitIntent({ action: 'time.submit', data: { id: 'x' } }, 'a'),
      false
    );
  } finally {
    setWorkLimitIdentity('', '');
    globalThis.window = oldWindow;
  }
});

test('successful warning receipts are display only and blocked or late receipts cannot emit success', () => {
  const oldWindow = globalThis.window;
  const surface = new EventTarget();
  globalThis.window = surface;
  try {
    const warnings = [],
      executed = [];
    surface.addEventListener(workLimitWarningEvent, (e) =>
      warnings.push(e.detail)
    );
    surface.addEventListener(workLimitExecutedEvent, (e) =>
      executed.push(e.detail)
    );
    setWorkLimitIdentity('u', 'a');
    const captured = currentWorkLimitIdentity();
    const warning = {
      personId: 'p',
      window: 'day',
      metric: 'work_minutes',
      startDate: '2026-10-27',
      endDate: '2026-10-27',
      maxMinutes: 480,
      previousMinutes: 420,
      proposedMinutes: 540,
      overByMinutes: 60,
    };
    const operation = {
      action: 'time.save',
      data: { personId: 'p', normalMinutes: 120 },
    };
    notifyWorkLimitSuccess(
      { outcome: 'blocked', workLimitWarnings: [warning] },
      'a',
      captured,
      operation,
      true
    );
    assert.equal(warnings.length, 0);
    assert.equal(executed.length, 0);
    notifyWorkLimitSuccess(
      { id: 'saved', workLimitWarnings: [warning] },
      'a',
      captured,
      operation,
      false
    );
    assert.equal(warnings.length, 1);
    assert.equal(executed.length, 0);
    notifyWorkLimitSuccess({ id: 'saved' }, 'a', captured, operation, true);
    assert.equal(executed.length, 1);
    assert.deepEqual(executed[0].operation, operation);
    setWorkLimitIdentity('u', 'b');
    setWorkLimitIdentity('u', 'a');
    notifyWorkLimitSuccess(
      { id: 'saved', workLimitWarnings: [warning] },
      'a',
      captured,
      operation,
      true
    );
    assert.equal(warnings.length, 1);
    assert.equal(executed.length, 1);
  } finally {
    setWorkLimitIdentity('', '');
    globalThis.window = oldWindow;
  }
});

test('warning renderer accepts bounded aggregate fields and rejects negative, unsafe and arbitrary kinds', () => {
  const warning = {
    personId: 'p',
    window: 'week',
    metric: 'overtime_minutes',
    startDate: '2026-10-26',
    endDate: '2026-11-01',
    maxMinutes: 0,
    previousMinutes: 0,
    proposedMinutes: 60,
    overByMinutes: 60,
  };
  assert.deepEqual(safeWorkLimitWarnings([warning]), [warning]);
  assert.deepEqual(
    safeWorkLimitWarnings([
      { ...warning, window: 'arbitrary' },
      { ...warning, overByMinutes: -1 },
      { ...warning, proposedMinutes: Number.MAX_SAFE_INTEGER + 1 },
    ]),
    []
  );
  assert.deepEqual(
    safeWorkLimitWarnings(Array.from({ length: 513 }, () => warning)),
    []
  );
});
