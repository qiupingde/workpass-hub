import assert from 'node:assert/strict';
import { test } from 'node:test';

import { contractorSnapshotStatus } from '../src/blocks/hr/workspace/contractor-snapshot-status';

test('contractor snapshot comparison does not invent history', () => {
  assert.equal(
    contractorSnapshotStatus('{"application":{}}', 'Current'),
    'notRetained'
  );
  assert.equal(
    contractorSnapshotStatus('{"application":{"mainContractor":"A"}}', 'A'),
    'matches'
  );
  assert.equal(
    contractorSnapshotStatus('{"application":{"mainContractor":"A"}}', 'B'),
    'changed'
  );
  assert.equal(contractorSnapshotStatus('invalid', 'A'), 'unknown');
  assert.equal(contractorSnapshotStatus('{}', 'A'), 'unknown');
  assert.equal(
    contractorSnapshotStatus(
      '{"application":{"arrivalOn":"2026-09-15"}}',
      '2026-09-15',
      'arrivalOn'
    ),
    'matches'
  );
  assert.equal(
    contractorSnapshotStatus(
      '{"application":{"arrivalOn":"2026-09-15"}}',
      null,
      'arrivalOn'
    ),
    'changed'
  );
  assert.equal(
    contractorSnapshotStatus('{"application":{}}', '2026-09-15', 'arrivalOn'),
    'notRetained'
  );
});
