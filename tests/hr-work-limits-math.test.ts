import assert from 'node:assert/strict';
import { test } from 'node:test';

import type {
  WorkLimitPolicySpec,
  WorkLimitRule,
  WorkLimitTimeSnapshot,
} from '../src/config/hr/work-limits';
import {
  countedStatuses,
  evaluateWindow,
  makeWindowDeltas,
  parseWorkLimitPolicy,
  windowFor,
} from '../src/modules/hr/work-limits/math';

const rule: WorkLimitRule = {
  window: 'week',
  metric: 'work_minutes',
  maxMinutes: 2400,
  mode: 'block',
};
const policy: WorkLimitPolicySpec = {
  enforcementStage: 'submit',
  weekStartsOn: 1,
  rules: [rule],
};
const time = (
  overrides: Partial<WorkLimitTimeSnapshot> = {}
): WorkLimitTimeSnapshot => ({
  id: 'entry-1',
  personId: 'person-1',
  date: '2026-10-27',
  normalMinutes: 480,
  otMinutes: 60,
  status: 'submitted',
  ...overrides,
});

test('calendar windows use business dates, including leap months and configurable week boundaries', () => {
  assert.deepEqual(windowFor('2024-02-29', 'month', 1), {
    startDate: '2024-02-01',
    endDate: '2024-02-29',
  });
  assert.deepEqual(windowFor('2100-02-28', 'month', 0), {
    startDate: '2100-02-01',
    endDate: '2100-02-28',
  });
  assert.deepEqual(windowFor('2026-01-01', 'week', 1), {
    startDate: '2025-12-29',
    endDate: '2026-01-04',
  });
  assert.deepEqual(windowFor('2026-01-01', 'week', 0), {
    startDate: '2025-12-28',
    endDate: '2026-01-03',
  });
  assert.deepEqual(windowFor('2026-10-27', 'day', 6), {
    startDate: '2026-10-27',
    endDate: '2026-10-27',
  });
});

test('all seven week starts partition a leap year into inclusive seven-day windows', () => {
  for (let weekStartsOn = 0; weekStartsOn < 7; weekStartsOn++) {
    for (let offset = 0; offset < 366; offset++) {
      const current = new Date(Date.UTC(2024, 0, 1 + offset)),
        date = current.toISOString().slice(0, 10),
        window = windowFor(date, 'week', weekStartsOn),
        start = new Date(`${window.startDate}T00:00:00Z`),
        end = new Date(`${window.endDate}T00:00:00Z`);
      assert.equal(start.getUTCDay(), weekStartsOn);
      assert.equal((end.getTime() - start.getTime()) / 86400000, 6);
      assert.ok(window.startDate <= date && date <= window.endDate);
      assert.deepEqual(
        windowFor(window.startDate, 'week', weekStartsOn),
        window
      );
      assert.deepEqual(windowFor(window.endDate, 'week', weekStartsOn), window);
    }
  }
});

test('invalid and overflowing calendar inputs fail rather than silently normalizing', () => {
  for (const date of [
    '2026-02-29',
    '2100-02-29',
    '2026-04-31',
    '2026-13-01',
    '2026-00-01',
    '2026-1-01',
    '0000-01-01',
    'garbage',
  ])
    assert.throws(() => windowFor(date, 'day', 1));
  for (const day of [-1, 7, 1.5, NaN])
    assert.throws(() => windowFor('2026-01-01', 'week', day));
  assert.throws(() => windowFor('0001-01-01', 'week', 0), /supported calendar/);
  assert.throws(() => windowFor('9999-12-31', 'week', 1), /supported calendar/);
});

test('policies require explicit stage, week and limits with no legal default', () => {
  for (const bad of [
    {},
    { ...policy, enforcementStage: undefined },
    { ...policy, weekStartsOn: undefined },
    { ...policy, rules: [] },
    { ...policy, rules: [rule, rule] },
    { ...policy, rules: [{ ...rule, maxMinutes: 10081 }] },
    { ...policy, rules: [{ ...rule, maxMinutes: 0.5 }] },
    { ...policy, rules: [{ ...rule, maxMinutes: -1 }] },
    { ...policy, rules: [{ ...rule, window: 'rolling' }] },
    { ...policy, states: ['draft'] },
  ])
    assert.throws(() => parseWorkLimitPolicy(bad));
  assert.equal(
    parseWorkLimitPolicy({ ...policy, rules: [{ ...rule, maxMinutes: 0 }] })
      .rules[0].maxMinutes,
    0
  );
});

test('normalization makes rule order irrelevant and never mutates the supplied policy', () => {
  const rules = [
    { ...rule, window: 'month' as const },
    { ...rule, window: 'day' as const, maxMinutes: 600 },
    rule,
  ];
  const first = parseWorkLimitPolicy({ ...policy, rules }),
    second = parseWorkLimitPolicy({ ...policy, rules: [...rules].reverse() });
  assert.deepEqual(first, second);
  assert.equal(rules[0].window, 'month');
});

test('the chosen enforcement stage has one immutable counting definition', () => {
  assert.deepEqual(countedStatuses('save'), ['draft', 'submitted', 'approved']);
  assert.deepEqual(countedStatuses('submit'), ['submitted', 'approved']);
  assert.deepEqual(countedStatuses('approve'), ['approved']);
  const copy = countedStatuses('save') as string[];
  copy.push('void');
  assert.deepEqual(countedStatuses('save'), ['draft', 'submitted', 'approved']);
});

test('submit-stage approval is not double counted and rejected or void entries release minutes', () => {
  for (const status of ['approved', 'rejected', 'void'] as const) {
    const [delta] = makeWindowDeltas(policy, [
      { before: time(), after: time({ status }) },
    ]);
    assert.equal(delta.deltaMinutes, status === 'approved' ? 0 : -540);
  }
  const [submitted] = makeWindowDeltas(policy, [
    { before: time({ status: 'draft' }), after: time() },
  ]);
  assert.equal(submitted.deltaMinutes, 540);
  const [saved] = makeWindowDeltas({ ...policy, enforcementStage: 'save' }, [
    { before: time({ status: 'rejected' }), after: time({ status: 'draft' }) },
  ]);
  assert.equal(saved.deltaMinutes, 540);
});

test('approve-stage only reserves approved minutes while drafts are visible as zero deltas', () => {
  const p = { ...policy, enforcementStage: 'approve' as const };
  assert.equal(
    makeWindowDeltas(p, [{ after: time({ status: 'draft' }) }])[0].deltaMinutes,
    0
  );
  assert.equal(
    makeWindowDeltas(p, [
      { before: time(), after: time({ status: 'approved' }) },
    ])[0].deltaMinutes,
    540
  );
});

test('an atomic unit sums all changes for one person and window before evaluating', () => {
  const changes = [
    {
      before: time({ normalMinutes: 600, otMinutes: 0 }),
      after: time({ normalMinutes: 480, otMinutes: 0 }),
    },
    {
      before: time({
        id: 'entry-2',
        date: '2026-10-28',
        normalMinutes: 300,
        otMinutes: 0,
      }),
      after: time({
        id: 'entry-2',
        date: '2026-10-28',
        normalMinutes: 420,
        otMinutes: 0,
      }),
    },
  ];
  const result = makeWindowDeltas(policy, changes);
  assert.equal(result.length, 1);
  assert.equal(result[0].previousContributionMinutes, 900);
  assert.equal(result[0].proposedContributionMinutes, 900);
  assert.equal(result[0].deltaMinutes, 0);
  assert.equal(
    evaluateWindow(rule, 3000, result[0].deltaMinutes).outcome,
    'allowed'
  );
  assert.deepEqual(makeWindowDeltas(policy, [...changes].reverse()), result);
});

test('separate people, dates and metrics do not overwrite each other or reset at a site boundary', () => {
  const p = {
    ...policy,
    rules: [
      rule,
      { ...rule, metric: 'overtime_minutes' as const, maxMinutes: 600 },
      { ...rule, window: 'day' as const, maxMinutes: 600 },
    ],
  };
  const result = makeWindowDeltas(p, [
    { after: time() },
    { after: time({ id: 'entry-2', date: '2026-10-28' }) },
    { after: time({ id: 'entry-3', personId: 'person-2' }) },
  ]);
  assert.equal(result.length, 7);
  assert.equal(
    result.find(
      (x) =>
        x.personId === 'person-1' &&
        x.window === 'week' &&
        x.metric === 'work_minutes'
    )?.deltaMinutes,
    1080
  );
  assert.equal(
    result.find(
      (x) =>
        x.personId === 'person-1' &&
        x.window === 'week' &&
        x.metric === 'overtime_minutes'
    )?.deltaMinutes,
    120
  );
  assert.equal(
    result.find(
      (x) =>
        x.personId === 'person-2' &&
        x.window === 'week' &&
        x.metric === 'work_minutes'
    )?.deltaMinutes,
    540
  );
});

test('exact thresholds pass, warnings stay warnings, and only positive over-limit changes block', () => {
  assert.deepEqual(evaluateWindow(rule, 2300, 100), {
    previousMinutes: 2300,
    proposedMinutes: 2400,
    overByMinutes: 0,
    worsening: true,
    outcome: 'allowed',
  });
  assert.equal(evaluateWindow(rule, 2300, 101).outcome, 'blocked');
  assert.equal(
    evaluateWindow({ ...rule, mode: 'warn' }, 2300, 101).outcome,
    'warning'
  );
  assert.deepEqual(evaluateWindow(rule, 3000, -60), {
    previousMinutes: 3000,
    proposedMinutes: 2940,
    overByMinutes: 540,
    worsening: false,
    outcome: 'allowed',
  });
  assert.equal(evaluateWindow(rule, 3000, 0).outcome, 'allowed');
  assert.equal(evaluateWindow(rule, 3000, 1).outcome, 'blocked');
});

test('zero overtime threshold blocks the first overtime minute without blocking normal work', () => {
  const p = {
    ...policy,
    rules: [{ ...rule, metric: 'overtime_minutes' as const, maxMinutes: 0 }],
  };
  const [normal] = makeWindowDeltas(p, [{ after: time({ otMinutes: 0 }) }]),
    [overtime] = makeWindowDeltas(p, [{ after: time({ otMinutes: 1 }) }]);
  assert.equal(
    evaluateWindow(p.rules[0], 0, normal.deltaMinutes).outcome,
    'allowed'
  );
  assert.equal(
    evaluateWindow(p.rules[0], 0, overtime.deltaMinutes).outcome,
    'blocked'
  );
});

test('malformed canonical changes, repeated targets and oversized units fail closed', () => {
  for (const bad of [
    [],
    [{}],
    [{ after: time() }, { after: time() }],
    [{ before: time(), after: time({ personId: 'person-2' }) }],
    [{ before: time(), after: time({ date: '2026-10-28' }) }],
    [{ before: time(), after: time({ id: 'different' }) }],
    [{ after: time({ normalMinutes: -1 }) }],
    [{ after: time({ otMinutes: 0.1 }) }],
    [{ after: time({ normalMinutes: 1440, otMinutes: 1 }) }],
    Array.from({ length: 11 }, (_, i) => ({
      after: time({ id: `item-${i}` }),
    })),
  ])
    assert.throws(() => makeWindowDeltas(policy, bad));
  assert.equal(
    makeWindowDeltas(
      policy,
      Array.from({ length: 10 }, (_, i) => ({
        after: time({ id: `item-${i}` }),
      }))
    )[0].deltaMinutes,
    5400
  );
});

test('invalid aggregates cannot manufacture capacity or lose integer precision', () => {
  for (const [previous, delta] of [
    [-1, 1],
    [0, -1],
    [0.5, 1],
    [1, NaN],
    [Infinity, 1],
    [Number.MAX_SAFE_INTEGER, 1],
  ])
    assert.throws(() => evaluateWindow(rule, previous, delta));
});
