import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimErrorFor } from '../src/blocks/hr/claims/error-copy';
import { duplicateCopyFor } from '../src/blocks/hr/claims/duplicate-copy';
import { validContactPhone } from '../src/lib/hr-contact-phone';

test('optional phones require six digits and only phone punctuation', () => {
  for (const v of ['', '+65 (123) 456-78.90']) assert.ok(validContactPhone(v));
  for (const v of ['ssjsj', '12345', '123456a', '1'.repeat(31)]) assert.ok(!validContactPhone(v));
});
test('claim warnings and validation have localized and fallback text', () => {
  for (const locale of ['en','zh','fr']) {
    assert.match(claimErrorFor(locale,'RECEIPT_SIZE'), /3 MiB/);
    assert.ok(claimErrorFor(locale,'FUTURE_EXPENSE_DATE'));
    assert.match(claimErrorFor(locale,'RECEIPT_TYPE'), /PNG/);
    assert.match(duplicateCopyFor(locale,3), /重复收据|Duplicate receipt/);
    assert.equal(claimErrorFor(locale,'internal'), '');
  }
});
