import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isImmutableTaskApplication } from '../src/blocks/hr/workspace/CommonForms';

test('existing task application is read-only while new tasks can select it', () => {
  assert.equal(
    isImmutableTaskApplication('task.save', true, 'applicationId'),
    true
  );
  assert.equal(
    isImmutableTaskApplication('task.save', false, 'applicationId'),
    false
  );
  assert.equal(isImmutableTaskApplication('task.save', true, 'status'), false);
  assert.equal(
    isImmutableTaskApplication('application.save', true, 'applicationId'),
    false
  );
});
