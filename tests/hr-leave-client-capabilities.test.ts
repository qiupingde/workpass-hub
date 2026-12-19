import assert from 'node:assert/strict';
import { test } from 'node:test';

import { negotiateLeaveFormats } from '../src/modules/hr/leave-management/capabilities';

test('format discovery never enables roster and preserves absent legacy declarations', () => {
  assert.deepEqual(negotiateLeaveFormats(undefined), {
    supportedFormats: ['fixed-v1'],
    selectedFormat: 'fixed-v1',
    roster: { read: false, submit: false },
  });
  assert.equal(
    negotiateLeaveFormats('roster-v2,fixed-v1').selectedFormat,
    'fixed-v1'
  );
  assert.equal(negotiateLeaveFormats('roster-v2').selectedFormat, null);
  for (const bad of [
    '',
    ',fixed-v1',
    'fixed-v1,fixed-v1',
    'Fixed-V1',
    'a'.repeat(257),
    null,
    [],
    42,
  ])
    assert.throws(() => negotiateLeaveFormats(bad));
});
