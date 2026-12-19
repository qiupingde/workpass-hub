import assert from 'node:assert/strict';
import test from 'node:test';

import { compatibleAdvanceCashRows } from '../src/modules/hr/operations/advance-cash-representation';

test('legacy clients keep numeric shape or receive a clear upgrade error', () => {
  const verified = {
    id: 'a',
    amountCents: 1000,
    remainingCents: 700,
    cashEvidenceStatus: 'verified',
    cashVerified: 1,
  };
  assert.deepEqual(compatibleAdvanceCashRows([verified], null), [
    { id: 'a', amountCents: 1000, remainingCents: 700 },
  ]);
  assert.deepEqual(compatibleAdvanceCashRows([verified], 'verified_v1'), [
    verified,
  ]);
  const unknown = {
    ...verified,
    remainingCents: null,
    cashEvidenceStatus: 'review_required',
    cashVerified: 0,
  };
  assert.throws(
    () => compatibleAdvanceCashRows([unknown], null),
    (error: any) => error.status === 409 && /newer client/i.test(error.message)
  );
  assert.deepEqual(compatibleAdvanceCashRows([unknown], 'verified_v1'), [
    unknown,
  ]);
  assert.throws(
    () => compatibleAdvanceCashRows([verified], 'unexpected'),
    (error: any) => error.status === 400
  );
});
