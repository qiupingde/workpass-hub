import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isExpirySnoozed } from '../src/lib/hr-expiry-snooze';

test('a snooze expires on time and applies only to the exact owner and deadline', () => {
  const owner = { companyId: 'a', userId: 'u' };
  const deadline = {
    id: 'document:d',
    personId: 'p',
    kind: 'insurance',
    date: '2030-01-01',
    title: '',
    source: { type: 'document' as const, id: 'd' },
  };
  const snooze = {
    id: 's',
    companyId: 'a',
    userId: 'u',
    personId: 'p',
    sourceType: 'document',
    sourceId: 'd',
    deadlineKind: 'insurance',
    dueOn: '2030-01-01',
    untilAt: 5000,
    clearedAt: null,
    reason: 'Review',
    version: 1,
    createdAt: 1,
    updatedAt: 1,
  };
  assert.equal(isExpirySnoozed(owner, deadline, snooze, 4999), true);
  assert.equal(isExpirySnoozed(owner, deadline, snooze, 5000), false);
  assert.equal(
    isExpirySnoozed(owner, deadline, { ...snooze, clearedAt: 10 }, 10),
    false
  );
  for (const patch of [
    { companyId: 'b' },
    { userId: 'v' },
    { personId: 'q' },
    { sourceType: 'record' },
    { sourceId: 'other' },
    { deadlineKind: 'contract' },
    { dueOn: '2030-02-01' },
  ])
    assert.equal(
      isExpirySnoozed(owner, deadline, { ...snooze, ...patch }, 1),
      false
    );
  assert.equal(isExpirySnoozed(owner, deadline, snooze, Number.NaN), false);
});
