import assert from 'node:assert/strict';
import test from 'node:test';

import {
  readRecovery,
  recoveryMaxBytes,
  recoveryTtlMs,
  recoveryUserPrefix,
  writeRecovery,
} from '../src/blocks/hr/time-batches/recovery.ts';

const values = new Map();
globalThis.window = { location: { origin: 'https://qa.invalid' } };
globalThis.sessionStorage = {
  getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value),
  removeItem: (key) => values.delete(key),
};
const key = recoveryUserPrefix('user-a') + 'company-a';
const request = {
  companyId: 'company-a',
  action: 'batch.create',
  data: {
    siteId: 'site-a',
    date: '2026-11-01',
    selection: {
      mode: 'explicit',
      personIds: Array.from({ length: 26 }, (_, i) => 'p' + i),
    },
    template: null,
    idempotencyKey: 'fixed-request-key',
  },
};
test('unconfirmed request survives reload with the exact key, selected IDs and empty template', () => {
  values.clear();
  writeRecovery(key, 'user-a', 'company-a', request);
  const result = readRecovery(key, 'user-a', 'company-a');
  assert.equal(result.discarded, false);
  assert.deepEqual(result.request, request);
  assert.equal(result.request.data.template, null);
});
test('different user, company or server never recovers another identity payload', () => {
  for (const [user, company] of [
    ['user-b', 'company-a'],
    ['user-a', 'company-b'],
  ]) {
    writeRecovery(key, 'user-a', 'company-a', request);
    assert.deepEqual(readRecovery(key, user, company), {
      request: null,
      discarded: true,
    });
  }
  writeRecovery(key, 'user-a', 'company-a', request);
  window.location.origin = 'https://other.invalid';
  assert.equal(readRecovery(key, 'user-a', 'company-a').request, null);
  window.location.origin = 'https://qa.invalid';
});
test('expired, future-dated, damaged and unknown-version entries are removed without a retry payload', () => {
  for (const mutate of [
    (v) => (v.createdAt = Date.now() - recoveryTtlMs - 1),
    (v) => (v.createdAt = Date.now() + 600000),
    (v) => (v.version = 2),
  ]) {
    writeRecovery(key, 'user-a', 'company-a', request);
    const v = JSON.parse(values.get(key));
    mutate(v);
    values.set(key, JSON.stringify(v));
    assert.deepEqual(readRecovery(key, 'user-a', 'company-a'), {
      request: null,
      discarded: true,
    });
    assert.equal(values.has(key), false);
  }
  values.set(key, '{bad');
  assert.equal(readRecovery(key, 'user-a', 'company-a').discarded, true);
});
test('oversize payloads are refused before a request can be sent and existing oversize entries are discarded', () => {
  values.clear();
  assert.throws(() =>
    writeRecovery(key, 'user-a', 'company-a', {
      ...request,
      large: 'x'.repeat(recoveryMaxBytes),
    })
  );
  assert.equal(values.has(key), false);
  values.set(
    key,
    JSON.stringify({
      version: 1,
      origin: window.location.origin,
      userId: 'user-a',
      companyId: 'company-a',
      createdAt: Date.now(),
      request: { large: 'x'.repeat(recoveryMaxBytes) },
    })
  );
  assert.equal(readRecovery(key, 'user-a', 'company-a').discarded, true);
});
