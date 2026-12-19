import assert from 'node:assert/strict';
import test from 'node:test';

import {
  adjustmentRecoveryAllowed,
  entitlementRejectionIsCertain,
  entitlementResult,
  snapshotEntitlementPending,
  validEntitlementPending,
} from '../src/blocks/hr/leave-entitlements/recovery';
import {
  buildFunding,
  entitlementAccrualAccess,
  fundingDraft,
  quantityTicks,
} from '../src/blocks/hr/leave-entitlements/validation';
import {
  readRecovery,
  recoveryTtlMs,
  writeRecovery,
} from '../src/blocks/hr/roster/recovery';
import { ApiError, apiPost } from '../src/lib/api-client';

test('legacy adjustment recovery freezes key and parameters and requires its original session and current manager access', () => {
  const input = {
    personId: 'person-a',
    policyId: 'policy-a',
    year: 2026,
    version: 1,
    mode: 'adjust',
    minutes: 60,
    reason: 'synthetic reason',
  };
  const pending = snapshotEntitlementPending(
    'company-a',
    'entitlement.adjust',
    input,
    'original-key',
    undefined,
    'session-a'
  );
  input.minutes = 90;
  assert.equal(pending.data.minutes, 60);
  assert.equal(pending.data.idempotencyKey, 'original-key');
  assert.equal(validEntitlementPending(pending, 'company-b'), false);
  assert.equal(adjustmentRecoveryAllowed(pending, 'session-a', true), true);
  assert.equal(adjustmentRecoveryAllowed(pending, 'session-b', true), false);
  assert.equal(adjustmentRecoveryAllowed(pending, 'session-a', false), false);
  assert.equal(
    validEntitlementPending({ ...pending, sessionId: undefined }, 'company-a'),
    false
  );
  assert.equal(
    entitlementResult({ id: 'balance-a' }, 'entitlement.adjust'),
    true
  );
});

test('unknown legacy adjustment is retained past the normal recovery deadline', () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    'sessionStorage'
  );
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { origin: 'https://example.invalid' } },
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      setItem: (k: string, v: string) => store.set(k, v),
      getItem: (k: string) => store.get(k) ?? null,
      removeItem: (k: string) => store.delete(k),
    },
  });
  try {
    const request = snapshotEntitlementPending(
      'company-a',
      'entitlement.adjust',
      { personId: 'p', reason: 'synthetic' },
      'original-key',
      undefined,
      'session-a'
    );
    writeRecovery('pending', 'user-a', 'company-a', request);
    const envelope = JSON.parse(store.get('pending')!);
    envelope.createdAt = Date.now() - recoveryTtlMs - 1000;
    store.set('pending', JSON.stringify(envelope));
    const restored = readRecovery(
      'pending',
      'user-a',
      'company-a',
      (v) =>
        validEntitlementPending(v, 'company-a') &&
        v.action === 'entitlement.adjust'
    );
    assert.deepEqual(restored.request, request);
    assert.ok(store.has('pending'));
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (oldStorage)
      Object.defineProperty(globalThis, 'sessionStorage', oldStorage);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

test('self accrual uses the current binding, never an injected or previous manager target, and removes access after unbinding', () => {
  assert.deepEqual(
    entitlementAccrualAccess({ canManage: false, personId: 'self-a' }, 'other'),
    { allowed: true, canChoosePerson: false, personId: 'self-a' }
  );
  assert.deepEqual(
    entitlementAccrualAccess(
      { canManage: false, personId: 'self-b' },
      'self-a'
    ),
    { allowed: true, canChoosePerson: false, personId: 'self-b' }
  );
  assert.deepEqual(
    entitlementAccrualAccess({ canManage: false, personId: null }, 'self-a'),
    { allowed: false, canChoosePerson: false, personId: '' }
  );
});
test('manager accrual permits an explicit target, but a revoked manager cannot retain the earlier target', () => {
  assert.deepEqual(
    entitlementAccrualAccess({ canManage: true, personId: null }, 'managed'),
    { allowed: true, canChoosePerson: true, personId: 'managed' }
  );
  assert.equal(
    entitlementAccrualAccess({ canManage: true, personId: 'self' }).personId,
    ''
  );
  assert.deepEqual(
    entitlementAccrualAccess({ canManage: false, personId: 'self' }, 'managed'),
    { allowed: true, canChoosePerson: false, personId: 'self' }
  );
});

test('entitlement form quantities preserve minutes and half-days without a minutes-per-day conversion', () => {
  assert.equal(quantityTicks('480', 'minute'), 480);
  assert.equal(quantityTicks('0.5', 'day'), 1);
  assert.equal(quantityTicks('2.5', 'day'), 5);
  assert.equal(quantityTicks('0', 'day'), 0);
  for (const [value, unit] of [
    ['0.5', 'minute'],
    ['0.25', 'day'],
    ['-1', 'day'],
    ['1e3', 'minute'],
    ['Infinity', 'day'],
    ['', 'minute'],
    ['9007199254740992', 'minute'],
  ] as const)
    assert.throws(() => quantityTicks(value, unit));
});
test('funding forms distinguish zero carry cap from unlimited, exact percentage and disabled carry', () => {
  const d = {
    ...fundingDraft(),
    enabled: true,
    unit: 'day' as const,
    amount: '1.5',
    start: '2026-01-01',
    carry: true,
    ratio: '29.77',
    cap: '0',
    validMonths: '6',
    generations: '0',
    group: 'company-component',
    note: 'Explicit internal applicability',
  };
  const f = buildFunding(d, 'annual')!;
  assert.equal(f.grantTicks, 3);
  assert.equal(f.carry.ratioBasisPoints, 2977);
  assert.equal(f.carry.capTicks, 0);
  assert.equal(f.carry.maxGenerations, 0);
  assert.equal(
    buildFunding({ ...d, unlimited: true }, 'annual')!.carry.capTicks,
    null
  );
  assert.equal(
    buildFunding(
      {
        ...d,
        carry: false,
        ratio: '',
        validMonths: '',
        generations: '',
        cap: '',
      },
      'manual'
    )!.grantTicks,
    0
  );
  assert.throws(() => buildFunding({ ...d, start: '2026-02-31' }, 'annual'));
  assert.throws(() => buildFunding({ ...d, ratio: '100.01' }, 'annual'));
  assert.throws(() => buildFunding({ ...d, ratio: '1.001' }, 'annual'));
  assert.throws(() => buildFunding({ ...d, validMonths: '121' }, 'annual'));
});
test('unknown funded leave submit freezes complete original intent and funding fingerprint under an action/company allowlist', () => {
  const data = {
    policyId: 'policy-1',
    fundingFingerprint: 'frozen-funding',
    reason: 'reason',
    unit: 'half_day',
    startOn: '2026-11-02',
    parts: [{ ticks: 1 }],
  };
  const captured = snapshotEntitlementPending(
    'company-a',
    'leave.submit',
    data,
    'original-submit-key'
  );
  data.parts[0].ticks = 2;
  data.fundingFingerprint = 'changed';
  assert.equal(captured.data.fundingFingerprint, 'frozen-funding');
  assert.deepEqual(captured.data.parts, [{ ticks: 1 }]);
  assert.equal(captured.data.idempotencyKey, 'original-submit-key');
  assert.equal(validEntitlementPending(captured, 'company-b'), false);
  for (const action of [
    'grant.preview',
    'maintenance.preview',
    'time.approve',
    'https://example.invalid',
  ])
    assert.equal(
      validEntitlementPending({ ...captured, action }, 'company-a'),
      false
    );
});
test('entitlement write receipts require versions while M1 submit and policy receipts retain their actual id-only contract', () => {
  assert.equal(entitlementResult({ id: 'lot' }, 'grant.confirm'), false);
  assert.equal(
    entitlementResult({ id: 'lot', version: 2 }, 'grant.confirm'),
    true
  );
  assert.equal(entitlementResult({ id: 'leave' }, 'leave.submit'), true);
  assert.equal(entitlementResult({ id: 'policy' }, 'policy.save'), true);
  assert.equal(
    entitlementResult({ id: 'x', version: 0 }, 'grant.reverse'),
    false
  );
  assert.equal(
    entitlementResult({ id: 'x', version: 1.5 }, 'accrual.apply'),
    false
  );
  assert.equal(entitlementResult({ found: true }, 'leave.submit'), false);
});
test('bounded entitlement recovery is isolated by user/company and expires without creating a replacement key', () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { origin: 'https://example.invalid' } },
  });
  const old = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  });
  try {
    const p = snapshotEntitlementPending(
      'company-a',
      'maintenance.apply',
      { accountId: 'account', fingerprint: 'original' },
      'fixed-key-123'
    );
    writeRecovery('slot', 'user-a', 'company-a', p);
    assert.deepEqual(readRecovery('slot', 'user-a', 'company-a').request, p);
    assert.equal(readRecovery('slot', 'user-b', 'company-a').request, null);
    writeRecovery('slot', 'user-a', 'company-a', p);
    assert.equal(readRecovery('slot', 'user-a', 'company-b').request, null);
    writeRecovery('slot', 'user-a', 'company-a', p);
    const row = JSON.parse(store.get('slot')!);
    row.createdAt = Date.now() - recoveryTtlMs - 1;
    store.set('slot', JSON.stringify(row));
    assert.equal(readRecovery('slot', 'user-a', 'company-a').request, null);
  } finally {
    if (old) Object.defineProperty(globalThis, 'sessionStorage', old);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
test('truncated or malformed entitlement write responses retain unknown outcome; only validated application rejection is definitive', async () => {
  const original = globalThis.fetch;
  try {
    for (const status of [200, 403, 409, 503]) {
      globalThis.fetch = async () =>
        new Response('{"code":', {
          status,
          headers: { 'content-type': 'application/json' },
        });
      await assert.rejects(
        apiPost('/api/hr/leave-entitlements', {
          action: 'grant.confirm',
          data: {},
        }),
        (e: unknown) => {
          assert.ok(e instanceof ApiError);
          assert.equal(e.responseValidated, false);
          assert.equal(entitlementRejectionIsCertain(e), false);
          return true;
        }
      );
    }
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ code: -1, message: 'Current identity denied' }),
        { status: 403 }
      );
    await assert.rejects(
      apiPost('/api/hr/leave-entitlements', {}),
      (e: unknown) => {
        assert.equal(entitlementRejectionIsCertain(e), true);
        return true;
      }
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('a later receipt or unchanged retry rejection cannot erase an already unknown committed request', async () => {
  const original = globalThis.fetch;
  const request = snapshotEntitlementPending(
    'company-a',
    'grant.confirm',
    { fingerprint: 'frozen-source', quantityTicks: 2 },
    'original-unknown-grant-key'
  );
  const frozen = JSON.stringify(request);
  try {
    // The first response can be lost after the server commits; a later access
    // or source rejection only describes that later attempt.
    for (const status of [400, 401, 403, 404, 409, 413, 422, 429]) {
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ code: -1, message: 'Rejected now' }), {
          status,
        });
      await assert.rejects(
        apiPost('/api/hr/leave-entitlements', request),
        (e: unknown) => {
          assert.equal(entitlementRejectionIsCertain(e, 'initial'), true);
          assert.equal(entitlementRejectionIsCertain(e, 'recovery'), false);
          assert.equal(JSON.stringify(request), frozen);
          return true;
        }
      );
    }
    globalThis.fetch = async () => {
      throw new TypeError('Connection interrupted');
    };
    await assert.rejects(
      apiPost('/api/hr/leave-entitlements', request),
      (e) => {
        assert.equal(entitlementRejectionIsCertain(e, 'recovery'), false);
        return true;
      }
    );
    assert.equal(
      entitlementResult({ id: 'confirmed-lot', version: 1 }, request.action),
      true
    );
    assert.equal(JSON.stringify(request), frozen);
  } finally {
    globalThis.fetch = original;
  }
});
