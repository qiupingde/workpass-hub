import assert from 'node:assert/strict';
import { test } from 'node:test';

import { draftSchema } from '../src/modules/hr/claims/validation';

test('receipt and mileage dates reject invalid calendar values as validation errors', () => {
  const receipt = {
    occurredOn: '2024-02-29',
    merchant: 'Test merchant',
    receiptNumber: '',
    originalCurrency: 'SGD',
    originalCents: 100,
    entryMode: 'manual',
    confirmedFields: true,
    attachmentIds: [],
  };
  const withReceipt = (occurredOn: string) => ({
    purpose: 'Test',
    receipts: [{ ...receipt, occurredOn }],
  });
  const withMileage = (occurredOn: string) => ({
    purpose: 'Test',
    receipts: [],
    mileage: { meters: 1000, occurredOn, route: 'Test route' },
  });
  for (const draft of [withReceipt, withMileage]) {
    assert.equal(draftSchema.safeParse(draft('2024-02-29')).success, true);
    for (const invalid of ['2999-12-31', '2023-02-29', '2024-13-01', '2024-00-01', 'bad']) {
      const result = draftSchema.safeParse(draft(invalid));
      assert.equal(result.success, false, invalid);
    }
  }
});
