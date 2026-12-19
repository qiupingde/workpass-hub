import assert from 'node:assert/strict';
import test from 'node:test';

import { advanceRosterPreview } from '../src/blocks/hr/roster/preview-runner.ts';
import {
  readRecovery,
  recoveryMaxBytes,
  recoveryTtlMs,
  recoveryUserPrefix,
  writeRecovery,
} from '../src/blocks/hr/roster/recovery.ts';
import { rangeDays, validDate } from '../src/blocks/hr/roster/validation.ts';

const plan = (overrides = {}) => ({
  id: 'plan-a',
  version: 1,
  selectionHash: 'fixed-list',
  counts: { personDays: 250 },
  previewProcessed: 0,
  previewComplete: false,
  canPreview: true,
  ...overrides,
});
test('roster date validation rejects rollover dates and respects the 2000–2199 calendar range', () => {
  for (const date of ['2000-02-29', '2028-02-29', '2199-12-31'])
    assert.equal(validDate(date), true, date);
  for (const date of [
    '2026-02-31',
    '2100-02-29',
    '2026-13-01',
    '1999-12-31',
    '2200-01-01',
    '2026-2-01',
  ])
    assert.equal(validDate(date), false, date);
  assert.equal(rangeDays('2026-02-31', '2026-03-05'), 0);
  assert.equal(rangeDays('2028-02-28', '2028-03-01'), 3);
});
test('automatic preview advances with POST then reads the new version, rather than polling GET for progress', async () => {
  let server = plan();
  const calls = [],
    progress = [];
  const result = await advanceRosterPreview({
    initial: server,
    restart: false,
    stopped: () => false,
    post: async (current, restart) => {
      assert.equal(current.version, server.version);
      assert.equal(restart, false);
      calls.push('POST:' + current.version);
      const processed = Math.min(250, server.previewProcessed + 100);
      server = {
        ...server,
        version: server.version + 1,
        previewProcessed: processed,
        previewComplete: processed === 250,
      };
      return { id: server.id, version: server.version };
    },
    read: async () => {
      calls.push('GET:' + server.version);
      return server;
    },
    onProgress: (p) => progress.push(p.previewProcessed),
  });
  assert.deepEqual(calls, [
    'POST:1',
    'GET:2',
    'POST:2',
    'GET:3',
    'POST:3',
    'GET:4',
  ]);
  assert.deepEqual(progress, [100, 200, 250]);
  assert.equal(result.previewComplete, true);
});
test('restart is sent once and permits a reset cursor before continuing the fixed plan', async () => {
  let server = plan({ previewProcessed: 250, previewComplete: true });
  const resets = [];
  await advanceRosterPreview({
    initial: server,
    restart: true,
    stopped: () => false,
    post: async (current, restart) => {
      resets.push(restart);
      const processed = restart
        ? 100
        : Math.min(250, server.previewProcessed + 100);
      server = {
        ...server,
        version: server.version + 1,
        previewProcessed: processed,
        previewComplete: processed === 250,
      };
      return { id: server.id, version: server.version };
    },
    read: async () => server,
    onProgress: () => {},
  });
  assert.deepEqual(resets, [true, false, false]);
});
test('leaving during a POST stops further reads and writes without pretending the in-flight request was cancelled', async () => {
  let stop = false,
    reads = 0,
    posts = 0;
  const value = await advanceRosterPreview({
    initial: plan(),
    restart: false,
    stopped: () => stop,
    post: async () => {
      posts++;
      stop = true;
      return { id: 'plan-a', version: 2 };
    },
    read: async () => {
      reads++;
      return plan();
    },
    onProgress: () => assert.fail('late progress'),
  });
  assert.equal(value, null);
  assert.equal(posts, 1);
  assert.equal(reads, 0);
});
test('an uncertain POST or failed read stops automatic continuation and never starts a replacement write', async () => {
  for (const phase of ['post', 'read']) {
    let posts = 0;
    await assert.rejects(() =>
      advanceRosterPreview({
        initial: plan(),
        restart: false,
        stopped: () => false,
        post: async () => {
          posts++;
          if (phase === 'post') throw new Error('response lost');
          return { id: 'plan-a', version: 2 };
        },
        read: async () => {
          throw new Error('read failed');
        },
        onProgress: () => assert.fail('progress'),
      })
    );
    assert.equal(posts, 1);
  }
});
test('a changed capture, unexpected version, or stalled cursor blocks the next automatic POST', async () => {
  for (const change of [
    { selectionHash: 'other-list' },
    { counts: { personDays: 251 } },
    { version: 3 },
    { previewProcessed: 0 },
  ]) {
    let posts = 0;
    await assert.rejects(
      () =>
        advanceRosterPreview({
          initial: plan(),
          restart: false,
          stopped: () => false,
          post: async () => {
            posts++;
            return { id: 'plan-a', version: 2 };
          },
          read: async () =>
            plan({ version: 2, previewProcessed: 100, ...change }),
          onProgress: () => assert.fail('changed plan accepted'),
        }),
      /preview_changed/
    );
    assert.equal(posts, 1);
  }
});

// Browser-storage substitute only: these tests are not actual UI, TCP or backend receipt tests.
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
  action: 'plan.create',
  data: {
    selection: {
      mode: 'explicit',
      personIds: Array.from({ length: 26 }, (_, i) => 'p' + i),
    },
    sourceKind: 'person',
    startOn: '2026-11-01',
    endOn: '2026-11-30',
    template: { kind: 'shift', shiftId: 'shift-a' },
    idempotencyKey: 'unchanged-request-key',
  },
};
test('unconfirmed roster request keeps the exact key, payload and full selection after reload', () => {
  values.clear();
  writeRecovery(key, 'user-a', 'company-a', request);
  assert.deepEqual(readRecovery(key, 'user-a', 'company-a'), {
    request,
    discarded: false,
  });
});
test('roster recovery is isolated by user, company and server origin', () => {
  for (const [user, company] of [
    ['user-b', 'company-a'],
    ['user-a', 'company-b'],
  ]) {
    writeRecovery(key, 'user-a', 'company-a', request);
    assert.equal(readRecovery(key, user, company).request, null);
  }
  writeRecovery(key, 'user-a', 'company-a', request);
  window.location.origin = 'https://other.invalid';
  assert.equal(readRecovery(key, 'user-a', 'company-a').request, null);
  window.location.origin = 'https://qa.invalid';
});
test('expired, damaged and unsupported roster recovery records do not produce a retry payload', () => {
  for (const mutate of [
    (v) => (v.createdAt = Date.now() - recoveryTtlMs - 1),
    (v) => (v.createdAt = Date.now() + 600000),
    (v) => (v.version = 9),
  ]) {
    writeRecovery(key, 'user-a', 'company-a', request);
    const value = JSON.parse(values.get(key));
    mutate(value);
    values.set(key, JSON.stringify(value));
    assert.equal(readRecovery(key, 'user-a', 'company-a').request, null);
    assert.equal(values.has(key), false);
  }
  values.set(key, '{bad');
  assert.equal(readRecovery(key, 'user-a', 'company-a').discarded, true);
});
test('oversized recovery is refused before sending a roster mutation', () => {
  values.clear();
  assert.throws(() =>
    writeRecovery(key, 'user-a', 'company-a', {
      ...request,
      large: 'x'.repeat(recoveryMaxBytes),
    })
  );
  assert.equal(values.has(key), false);
});
