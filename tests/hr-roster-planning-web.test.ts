import assert from 'node:assert/strict';
import test from 'node:test';

import {
  planningRejectionIsCertain,
  planningResult,
  snapshotPlanningPending,
  validPlanningPending,
} from '../src/blocks/hr/roster-planning/recovery';
import {
  planningChoiceSource,
  planningMonths,
  validPlanningSelection,
} from '../src/blocks/hr/roster-planning/validation';
import {
  readRecovery,
  recoveryMaxBytes,
  recoveryTtlMs,
  writeRecovery,
} from '../src/blocks/hr/roster/recovery';
import { ApiError, apiPost } from '../src/lib/api-client';

test('published choice exact reads use the authorized plan item or frozen source without inventing a version', () => {
  assert.deepEqual(
    planningChoiceSource({
      canOpenRecord: true,
      source: null,
      planItemId: 'published-item',
    }),
    { recordType: 'plan_item', id: 'published-item' }
  );
  assert.deepEqual(
    planningChoiceSource({
      canOpenRecord: true,
      source: { recordType: 'assignment', id: 'fixed-assignment', version: 7 },
      planItemId: null,
    }),
    { recordType: 'assignment', id: 'fixed-assignment' }
  );
  assert.equal(
    planningChoiceSource({
      canOpenRecord: false,
      source: { recordType: 'plan_item', id: 'private-item', version: 2 },
      planItemId: 'private-item',
    }),
    null
  );
  assert.equal(
    planningChoiceSource({
      canOpenRecord: true,
      source: null,
      planItemId: null,
    }),
    null
  );
});

test('planning writes capture one immutable full JSON payload and allow only dedicated persistent actions', () => {
  const input = {
    demands: [
      {
        id: 'demand-1',
        businessDate: '2026-10-27',
        siteId: 'site-1',
        shiftId: 'shift-1',
        requiredSkillIds: ['skill-a'],
        headcount: 2,
      },
    ],
    definition: { minRestMinutes: 480, maxNetMinutesPerDay: null },
    optional: undefined,
  };
  const captured = snapshotPlanningPending(
    'company-a',
    'profile.save',
    input,
    'original-key'
  );
  input.definition.minRestMinutes = 600;
  input.demands[0].requiredSkillIds.push('skill-b');
  assert.equal(
    (captured.data.definition as typeof input.definition).minRestMinutes,
    480
  );
  assert.equal(
    (captured.data.definition as typeof input.definition).maxNetMinutesPerDay,
    null
  );
  assert.deepEqual(
    (captured.data.demands as typeof input.demands)[0].requiredSkillIds,
    ['skill-a']
  );
  assert.equal(captured.data.idempotencyKey, 'original-key');
  assert.equal('optional' in captured.data, false);
  assert.equal(validPlanningPending(captured, 'company-b'), false);
  for (const action of [
    'preview',
    'policy.test',
    'time.approve',
    'https://example.invalid',
  ])
    assert.equal(
      validPlanningPending({ ...captured, action }, 'company-a'),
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
          apiPost('/api/hr/roster-planning', {
            companyId: 'a',
            action: 'run.publish',
            data: {
              id: 's',
              version: 1,
              reason: 'QA',
              idempotencyKey: 'same-key',
            },
          }),
          (error) => {
            assert.equal(planningRejectionIsCertain(error), false);
            return true;
          }
        );
      }
    globalThis.fetch = async () =>
      Response.json({ code: -1, message: 'Source changed' }, { status: 409 });
    await assert.rejects(apiPost('/api/hr/roster-planning', {}), (error) => {
      assert.equal(planningRejectionIsCertain(error), true);
      return true;
    });
    assert.equal(
      planningRejectionIsCertain(
        new ApiError(-1, 'Unavailable', undefined, 503, undefined, true)
      ),
      false
    );
  } finally {
    globalThis.fetch = old;
  }
});

test('only a complete id/version receipt is treated as a committed planning mutation', () => {
  for (const value of [
    null,
    {},
    { id: 's' },
    { id: '', version: 1 },
    { id: 's', version: 0 },
    { id: 's', version: 1.5 },
  ])
    assert.equal(planningResult(value), false);
  assert.equal(planningResult({ id: 's', version: 2 }), true);
});

test('pending planning recovery isolates origin/user/company and expires or rejects oversized inputs', () => {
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
    const request = snapshotPlanningPending(
      'a',
      'run.publish',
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

test('31-day supervisor selection includes every month including the middle month and rejects invalid dates', () => {
  assert.deepEqual(planningMonths('2027-01-31', '2027-03-02'), [
    '2027-01',
    '2027-02',
    '2027-03',
  ]);
  assert.deepEqual(planningMonths('2026-10-26', '2026-11-25'), [
    '2026-10',
    '2026-11',
  ]);
  assert.deepEqual(planningMonths('2026-02-31', '2026-03-01'), []);
  assert.deepEqual(planningMonths('2026-01-01', '2026-02-01'), []);
});
test('fixed selection accepts explicit cross-page IDs or all matching, never duplicate, over-limit, empty explicit or arbitrary modes', () => {
  const ids = Array.from({ length: 26 }, (_, i) => `person-${i}`);
  assert.equal(
    validPlanningSelection({ mode: 'explicit', personIds: ids }),
    true
  );
  assert.equal(
    validPlanningSelection({
      mode: 'all_matching',
      search: 'QA',
      excludedPersonIds: ['p'],
    }),
    true
  );
  for (const v of [
    { mode: 'visible_page', personIds: ids },
    { mode: 'explicit', personIds: [] },
    { mode: 'explicit', personIds: ['p', 'p'] },
    {
      mode: 'explicit',
      personIds: Array.from({ length: 101 }, (_, i) => String(i)),
    },
    { mode: 'all_matching', excludedPersonIds: [null] },
  ])
    assert.equal(validPlanningSelection(v), false);
});
