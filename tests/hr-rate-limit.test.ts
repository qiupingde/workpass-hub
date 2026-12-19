import assert from 'node:assert/strict';
import { test } from 'node:test';

import { allowHrWrite } from '../src/server/hr/rate-limit';

test('multi-step imports may burst; limit expires and is independent per user', () => {
  for (let i = 0; i < 120; i++) assert.equal(allowHrWrite('one', 120, 1), true);
  assert.equal(allowHrWrite('one', 120, 1), false);
  assert.equal(allowHrWrite('two', 120, 1), true);
  assert.equal(allowHrWrite('one', 120, 60000), false);
  assert.equal(allowHrWrite('one', 120, 60001), true);
});
