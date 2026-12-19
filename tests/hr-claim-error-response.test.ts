import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AtomicGuardError } from '../src/core/db/atomic';
import { ClaimError } from '../src/modules/hr/claims/types';
import { claimErrorResponse } from '../src/server/hr/claim-error-response';

test('confirmed rollback returns a stable code without exposing guard details', async () => {
  const request = new Request('http://localhost/api/hr/claims');
  const response = claimErrorResponse(
    new AtomicGuardError('private guard detail'),
    request
  );
  assert.equal(response.status, 409);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await response.json(), {
    code: -1,
    message: 'CLAIM_STATE_CHANGED',
  });
  const specific = claimErrorResponse(
    new ClaimError('CLAIM_QUOTA_CORRUPT', 409),
    request
  );
  assert.equal(specific.status, 409);
  assert.deepEqual(await specific.json(), {
    code: -1,
    message: 'CLAIM_QUOTA_CORRUPT',
  });
  const unknown = claimErrorResponse(
    new Error('private runtime details'),
    request
  );
  assert.notEqual((await unknown.json()).message, 'CLAIM_STATE_CHANGED');
});
