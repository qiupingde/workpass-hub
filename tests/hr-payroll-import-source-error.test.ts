import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AtomicGuardError } from '../src/core/db/atomic';
import { errorResponse } from '../src/server/hr/http';

test('only payroll import source guards emit the refresh reason', async () => {
  for (const message of [
    'Employee records changed. Reload the payroll import preview.',
    'Payroll history changed. Reload the payroll import preview.',
  ]) {
    const response = errorResponse(new AtomicGuardError(message));
    assert.equal(response.status, 409);
    assert.equal(
      (await response.json()).reasonCode,
      'payroll_import_source_changed'
    );
  }
  const other = errorResponse(new AtomicGuardError('Another conflict'));
  assert.equal(other.status, 409);
  assert.equal((await other.json()).reasonCode, undefined);
  const untrusted = errorResponse(
    new Error('Payroll history changed. Reload the payroll import preview.')
  );
  assert.equal((await untrusted.json()).reasonCode, undefined);
});
