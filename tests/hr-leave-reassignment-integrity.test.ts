import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  resolveLeaveReplacementHistory,
  validLeaveReplacementHistory,
} from '../src/modules/hr/leave-management/workflow-reassignment-integrity';

type Input = Parameters<typeof validLeaveReplacementHistory>[0];
const task = (
  id: string,
  userId: string,
  stepIndex = 0
): Input['tasks'][number] => ({
  id,
  companyId: 'company',
  requestId: 'request',
  stepIndex,
  userId,
  userName: userId,
  selectorKind: 'users',
  decision: 'pending',
  reason: '',
  decidedAt: null,
});
const event = (
  fromTaskId: string,
  toTaskId: string,
  requestVersion: number
): Input['replacements'][number] => ({
  companyId: 'company',
  requestId: 'request',
  stepIndex: 0,
  fromTaskId,
  toTaskId,
  actorId: 'manager',
  reason: 'Reviewer unavailable',
  requestVersion,
});
const base = (): Input => ({
  companyId: 'company',
  requestId: 'request',
  stages: [
    {
      mode: 'all',
      kind: 'users',
      approvers: [{ userId: 'one' }, { userId: 'two' }],
    },
  ],
  stepCount: 1,
  currentStep: 0,
  requestVersion: 3,
  tasks: [task('a', 'one'), task('b', 'two')],
  replacements: [],
});

test('replacement history preserves original stage slots and existing decisions', () => {
  const input = base();
  input.tasks[1].decision = 'approved';
  input.tasks[1].decidedAt = 10;
  input.tasks.push(task('c', 'three'), task('d', 'four'));
  input.replacements.push(event('a', 'c', 1), event('c', 'd', 2));
  assert.equal(validLeaveReplacementHistory(input), true);
  assert.deepEqual(
    resolveLeaveReplacementHistory(input)?.map((t) => t.userId),
    ['four', 'two']
  );
  assert.deepEqual(
    input.tasks.map((t) => t.userId),
    ['one', 'two', 'three', 'four']
  );
  input.tasks[3].decision = 'approved';
  assert.equal(validLeaveReplacementHistory(input), true);
  // In an any stage, an approval advances the stage atomically, so a current
  // stage containing an approval is inconsistent.
  (input.stages as any)[0].mode = 'any';
  assert.equal(validLeaveReplacementHistory(input), false);
});

test('replacement history rejects forged chains, tenant changes and lost slots', () => {
  const input = base();
  assert.equal(validLeaveReplacementHistory(input), true);
  input.tasks.push(task('c', 'three'), task('d', 'four'));
  input.replacements.push(event('a', 'c', 1), event('c', 'd', 2));
  const cases: Array<(x: Input) => void> = [
    (x) => {
      x.replacements[0].companyId = 'foreign';
    },
    (x) => {
      x.replacements[0].requestId = 'foreign';
    },
    (x) => {
      x.tasks[2].companyId = 'foreign';
    },
    (x) => {
      x.replacements[0].stepIndex = 1;
    },
    (x) => {
      x.replacements[0].reason = ' ';
    },
    (x) => {
      x.replacements[1].requestVersion = 1;
    },
    (x) => {
      x.replacements[1].requestVersion = 3;
    },
    (x) => {
      x.replacements[1].toTaskId = 'a';
    },
    (x) => {
      x.replacements.push(event('a', 'd', 3));
    },
    (x) => {
      x.tasks[0].decision = 'approved';
    },
    (x) => {
      x.tasks[2].selectorKind = 'hr';
    },
    (x) => {
      x.tasks[3].userId = 'two';
    },
    (x) => {
      x.replacements.pop();
    },
    (x) => {
      x.tasks.push(task('extra', 'unexpected'));
    },
    (x) => {
      x.currentStep = -1;
    },
  ];
  for (const change of cases) {
    const bad = structuredClone(input);
    change(bad);
    assert.equal(validLeaveReplacementHistory(bad), false);
  }
});

test('replacement history allows completed stages but never changes a future stage', () => {
  const input = base();
  (input.stages as any).push({
    mode: 'any',
    kind: 'users',
    approvers: [{ userId: 'five' }],
  });
  input.stepCount = 2;
  input.tasks.push(task('e', 'five', 1), task('f', 'six', 1));
  input.replacements.push({ ...event('e', 'f', 1), stepIndex: 1 });
  assert.equal(validLeaveReplacementHistory(input), false);
  input.tasks[0].decision = 'approved';
  input.tasks[1].decision = 'approved';
  input.currentStep = 1;
  assert.equal(validLeaveReplacementHistory(input), true);
});

test('terminal history validates outcomes without changing pending approval rules', () => {
  const input = base();
  (input.stages as any)[0].mode = 'any';
  input.tasks.push(task('c', 'three'));
  input.replacements.push(event('a', 'c', 1));
  input.tasks[2].decision = 'approved';
  input.tasks[2].decidedAt = 10;
  input.tasks[2].reason = 'Approved';
  assert.equal(validLeaveReplacementHistory(input), false);
  assert.equal(
    validLeaveReplacementHistory({ ...input, terminalStatus: 'approved' }),
    true
  );
  assert.equal(
    validLeaveReplacementHistory({ ...input, terminalStatus: 'cancelled' }),
    false
  );
  input.tasks[2].decision = 'rejected';
  input.tasks[2].reason = 'Rejected';
  assert.equal(
    validLeaveReplacementHistory({ ...input, terminalStatus: 'rejected' }),
    true
  );
  input.tasks[1].decision = 'approved';
  input.tasks[1].decidedAt = 11;
  input.tasks[1].reason = 'Approved';
  assert.equal(
    validLeaveReplacementHistory({ ...input, terminalStatus: 'rejected' }),
    false
  );
  input.tasks[1].decision = 'pending';
  input.tasks[1].decidedAt = null;
  input.tasks[1].reason = '';
  input.tasks[2].decision = 'pending';
  input.tasks[2].decidedAt = null;
  input.tasks[2].reason = '';
  assert.equal(
    validLeaveReplacementHistory({ ...input, terminalStatus: 'cancelled' }),
    true
  );
  assert.equal(
    validLeaveReplacementHistory({ ...input, terminalStatus: 'approved' }),
    false
  );
});
