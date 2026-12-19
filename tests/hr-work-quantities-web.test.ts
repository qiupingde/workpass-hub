import assert from 'node:assert/strict';
import test from 'node:test';

import {
  readRecovery,
  recoveryMaxBytes,
  recoveryTtlMs,
  writeRecovery,
} from '../src/blocks/hr/roster/recovery';
import {
  changeAllowanceMeasurement,
  changeAllowanceUnit,
  emptyAllowance,
  finiteInputs,
  moveItem,
  sumExampleDay,
} from '../src/blocks/hr/work-quantities/editor-model';
import {
  quantityRejectionIsCertain,
  quantityResult,
  snapshotQuantityPending,
  validQuantityPending,
} from '../src/blocks/hr/work-quantities/recovery';
import { ApiError, apiPost } from '../src/lib/api-client';

test('quantity writes capture one immutable full JSON payload and allow only dedicated persistent actions', () => {
  const input = {
    definition: {
      steps: [{ sourceMetric: 'late_arrival', maximumDeductionMinutes: null }],
    },
    optional: undefined,
  };
  const captured = snapshotQuantityPending(
    'company-a',
    'adjustmentPolicy.save',
    input,
    'original-key'
  );
  input.definition.steps[0].sourceMetric = 'public_holiday';
  assert.equal(
    (captured.data.definition as typeof input.definition).steps[0].sourceMetric,
    'late_arrival'
  );
  assert.equal(
    (captured.data.definition as typeof input.definition).steps[0]
      .maximumDeductionMinutes,
    null
  );
  assert.equal(captured.data.idempotencyKey, 'original-key');
  assert.equal('optional' in captured.data, false);
  assert.equal(validQuantityPending(captured, 'company-b'), false);
  for (const action of [
    'preview',
    'policy.test',
    'time.approve',
    'https://example.invalid',
  ])
    assert.equal(
      validQuantityPending({ ...captured, action }, 'company-a'),
      false
    );
});

test('malformed 409/200/503 write responses retain unknown result while a valid business rejection is definitive', async () => {
  const old = globalThis.fetch;
  try {
    for (const status of [409, 200, 503])
      for (const body of [
        '{"code":-1,"message":',
        'null',
        '{"code":-1}',
        '<html>proxy</html>',
      ]) {
        globalThis.fetch = async () => new Response(body, { status });
        await assert.rejects(
          apiPost('/api/hr/work-quantities', {
            companyId: 'a',
            action: 'statement.confirm',
            data: {
              id: 's',
              version: 1,
              reason: 'QA',
              idempotencyKey: 'same-key',
            },
          }),
          (error) => {
            assert.equal(quantityRejectionIsCertain(error), false);
            return true;
          }
        );
      }
    globalThis.fetch = async () =>
      Response.json({ code: -1, message: 'Source changed' }, { status: 409 });
    await assert.rejects(apiPost('/api/hr/work-quantities', {}), (error) => {
      assert.equal(quantityRejectionIsCertain(error), true);
      return true;
    });
    assert.equal(
      quantityRejectionIsCertain(
        new ApiError(-1, 'Unavailable', undefined, 503, undefined, true)
      ),
      false
    );
  } finally {
    globalThis.fetch = old;
  }
});

test('only a complete id/version receipt is treated as a committed quantity mutation', () => {
  for (const value of [
    null,
    {},
    { id: 's' },
    { id: '', version: 1 },
    { id: 's', version: 0 },
    { id: 's', version: 1.5 },
  ])
    assert.equal(quantityResult(value), false);
  assert.equal(quantityResult({ id: 's', version: 2 }), true);
});

test('an unknown allowance-only write keeps its exact purpose/key after every validated recovery rejection', async () => {
  const old = globalThis.fetch;
  const input = {
    personId: 'person',
    startOn: '2030-03-01',
    endOn: '2030-03-31',
    mode: 'allowance_only',
    expectedFingerprint: 'fixed',
  };
  const request = snapshotQuantityPending(
    'company',
    'statement.create',
    input,
    'same-original-key'
  );
  const original = JSON.stringify(request);
  input.mode = 'all';
  try {
    for (const status of [400, 401, 403, 404, 409, 413, 422, 429]) {
      globalThis.fetch = async (_url, init) => {
        assert.equal(init?.body, original);
        return Response.json(
          { code: -1, message: 'Currently rejected' },
          { status }
        );
      };
      await assert.rejects(
        apiPost('/api/hr/work-quantities', request),
        (error) => {
          assert.equal(quantityRejectionIsCertain(error, true), true);
          assert.equal(quantityRejectionIsCertain(error, false), false);
          assert.equal(quantityResult(error), false);
          return true;
        }
      );
      assert.equal(JSON.stringify(request), original);
      assert.equal(request.data.mode, 'allowance_only');
    }
  } finally {
    globalThis.fetch = old;
  }
});

test('nonpersistent preview and policy test accept AbortSignal without changing existing POST bodies', async () => {
  const old = globalThis.fetch;
  const controller = new AbortController();
  let captured: RequestInit | undefined;
  try {
    globalThis.fetch = async (_url, init) => {
      captured = init;
      return Response.json({ code: 0, data: { valid: true } });
    };
    const body = {
      companyId: 'a',
      action: 'policy.test',
      data: { kind: 'adjustment', definition: {} },
    };
    await apiPost('/api/hr/work-quantities', body, {
      signal: controller.signal,
    });
    assert.equal(captured?.signal, controller.signal);
    assert.equal(captured?.method, 'POST');
    assert.deepEqual(JSON.parse(String(captured?.body)), body);
  } finally {
    globalThis.fetch = old;
  }
});

test('pending quantity recovery isolates origin/user/company and expires or rejects oversized inputs', () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    'sessionStorage'
  );
  const values = new Map<string, string>();
  const storage = {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  };
  Object.defineProperty(globalThis, 'window', {
    value: { location: { origin: 'https://qa.invalid' } },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: storage,
    configurable: true,
  });
  try {
    const request = snapshotQuantityPending(
      'a',
      'statement.confirm',
      { id: 's', version: 2, reason: 'synthetic' },
      'same-original-key'
    );
    writeRecovery('q', 'u', 'a', request);
    assert.deepEqual(readRecovery('q', 'u', 'a').request, request);
    assert.equal(readRecovery('q', 'other', 'a').request, null);
    assert.equal(values.has('q'), false);
    writeRecovery('q', 'u', 'a', request);
    assert.equal(readRecovery('q', 'u', 'b').request, null);
    writeRecovery('q', 'u', 'a', request);
    const expired = JSON.parse(values.get('q')!);
    expired.createdAt = Date.now() - recoveryTtlMs - 1;
    values.set('q', JSON.stringify(expired));
    assert.equal(readRecovery('q', 'u', 'a').discarded, true);
    assert.throws(() =>
      writeRecovery('q', 'u', 'a', { text: 'x'.repeat(recoveryMaxBytes) })
    );
  } finally {
    if (previousWindow)
      Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (previousStorage)
      Object.defineProperty(globalThis, 'sessionStorage', previousStorage);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

test('unsupported adjusted/site/session and fixed/site combinations are cleared by actual editor transitions', () => {
  const value = {
    ...emptyAllowance('2026-10-01'),
    perSite: true,
    occurrence: 'attendance_session' as const,
  };
  const adjusted = changeAllowanceMeasurement(value, 'adjusted_eligible');
  assert.equal(adjusted.perSite, false);
  assert.equal(adjusted.occurrence, 'calendar_date');
  assert.equal(value.perSite, true);
  const overtime = changeAllowanceMeasurement(value, 'canonical_overtime');
  assert.equal(overtime.occurrence, 'calendar_date');
  const fixed = changeAllowanceUnit(value, 'fixed_period');
  assert.equal(fixed.perSite, false);
  assert.equal(fixed.unit, 'fixed_period');
  assert.equal(
    changeAllowanceUnit({ ...value, dailyMinutes: NaN }, 'hour').dailyMinutes,
    1
  );
});

test('example day totals use all site sources without collapsing IDs or turning missing numbers into zero', () => {
  const value = sumExampleDay({
    date: '2026-10-01',
    normalMinutes: 0,
    overtimeMinutes: 0,
    timesheetIds: [],
    sites: [
      {
        siteId: 'a',
        normalMinutes: 420,
        overtimeMinutes: 15,
        timesheetIds: ['t1'],
      },
      {
        siteId: 'b',
        normalMinutes: 30,
        overtimeMinutes: 5,
        timesheetIds: ['t2'],
      },
    ],
  });
  assert.equal(value.normalMinutes, 450);
  assert.equal(value.overtimeMinutes, 20);
  assert.deepEqual(value.timesheetIds, ['t1', 't2']);
  assert.equal(
    finiteInputs({ maximum: null, quantity: { numerator: 0, denominator: 1 } }),
    true
  );
  assert.equal(finiteInputs({ steps: [{ minutes: NaN }] }), false);
  assert.equal(finiteInputs({ rate: Infinity }), false);
  assert.equal(finiteInputs({ minutes: 1.5 }), false);
});

test('moving targets preserves every distinct bucket and rejects movement outside list bounds', () => {
  const targets = ['early_ot', 'late_ot', 'normal'];
  assert.deepEqual(moveItem(targets, 0, 1), ['late_ot', 'early_ot', 'normal']);
  assert.deepEqual(moveItem(targets, 0, -1), targets);
  assert.deepEqual(targets, ['early_ot', 'late_ot', 'normal']);
});
