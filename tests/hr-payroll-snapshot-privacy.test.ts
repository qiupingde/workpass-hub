import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  safePayrollIdentity,
  safePayrollSnapshotJson,
} from '../src/lib/hr-payroll-snapshot-display';

test('payroll projections conservatively hide legacy account masks without changing source', () => {
  for (const [stored, expected] of [
    ['****1', '****'],
    ['****123', '****'],
    ['****1234', '****234'],
    ['****', '****'],
    ['123456789', '****'],
  ]) {
    const identity = {
      companyName: 'Synthetic',
      personName: 'Synthetic',
      personCode: 'E1',
      beneficiary: {
        id: 'b',
        version: 1,
        accountMasked: stored,
        capturedAt: 1,
      },
    };
    const original = JSON.stringify({ frozenIdentity: identity, lines: [1] });
    assert.equal(
      safePayrollIdentity(identity)?.beneficiary?.accountMasked,
      expected
    );
    assert.equal(identity.beneficiary.accountMasked, stored);
    assert.equal(
      JSON.parse(safePayrollSnapshotJson(original)!).frozenIdentity.beneficiary
        .accountMasked,
      expected
    );
    assert.deepEqual(JSON.parse(safePayrollSnapshotJson(original)!).lines, [1]);
  }
  assert.equal(safePayrollSnapshotJson('{invalid'), null);
  assert.equal(safePayrollSnapshotJson('{"legacy":true}'), '{"legacy":true}');
});
