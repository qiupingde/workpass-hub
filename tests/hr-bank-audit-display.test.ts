import assert from 'node:assert/strict';
import { test } from 'node:test';

import { safeBankAuditJson } from '../src/lib/hr-bank-audit-display';

test('bank audit projection redacts legacy masks without changing unrelated fields', () => {
  const original = JSON.stringify({
    accountMasked: '****1234',
    debitAccountMasked: '****12',
    bankAccount: '1234',
    nested: [{ accountMasked: '****9876', amountCents: 100 }],
    detailsJson: JSON.stringify({
      debitAccountMasked: '****9999',
      label: 'Synthetic',
    }),
    reason: 'Synthetic reason',
  });
  const result = JSON.parse(safeBankAuditJson(original)!);
  assert.equal(result.accountMasked, '****234');
  assert.equal(result.debitAccountMasked, '****');
  assert.equal(result.bankAccount, '****');
  assert.equal(result.nested[0].accountMasked, '****876');
  assert.equal(result.nested[0].amountCents, 100);
  assert.equal(JSON.parse(result.detailsJson).debitAccountMasked, '****999');
  assert.equal(result.reason, 'Synthetic reason');
  assert.ok(original.includes('****1234'));
  assert.equal(safeBankAuditJson('{bad'), null);
  assert.equal(
    JSON.parse(safeBankAuditJson('{"detailsJson":"bad"}')!).detailsJson,
    null
  );
});
