import assert from 'node:assert/strict';
import { test } from 'node:test';

import { canContinueEmploymentWarning } from '../src/blocks/hr/leave-workspace/employment-warning';

test('employment warning requires a successful check and acknowledgement', () => {
  for (const ack of [true, false]) {
    assert.equal(canContinueEmploymentWarning('pending', ack), false);
    assert.equal(canContinueEmploymentWarning('unavailable', ack), false);
    assert.equal(canContinueEmploymentWarning('clear', ack), true);
  }
  assert.equal(canContinueEmploymentWarning('warning', false), false);
  assert.equal(canContinueEmploymentWarning('warning', true), true);
});
