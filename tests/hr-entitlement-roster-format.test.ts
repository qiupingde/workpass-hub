import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  snapshotEntitlementPending,
  validEntitlementPending,
} from '../src/blocks/hr/leave-entitlements/recovery';
import {
  entitlementChildMatches,
  entitlementRepresentationCompatible,
} from '../src/blocks/hr/leave-entitlements/representation';

test('entitlement representation rejects unknown formats and validates roster business-date intervals', () => {
  const roster = {
    calculationMode: 'roster',
    coverageMinutes: 180,
    segments: [
      {
        date: '2030-01-07',
        businessDate: '2030-01-07',
        startMinute: 1320,
        endMinute: 1440,
        chargeMinutes: 120,
      },
      {
        date: '2030-01-08',
        businessDate: '2030-01-07',
        startMinute: 0,
        endMinute: 60,
        chargeMinutes: 60,
      },
    ],
  };
  assert.equal(
    entitlementRepresentationCompatible({ items: [{ id: 'old' }] }, false),
    true
  );
  assert.equal(entitlementRepresentationCompatible(roster, false), false);
  assert.equal(entitlementRepresentationCompatible(roster, true), true);
  assert.equal(
    entitlementRepresentationCompatible(
      { ...roster, coverageMinutes: 179 },
      true
    ),
    false
  );
  assert.equal(
    entitlementRepresentationCompatible(
      {
        ...roster,
        segments: [{ ...roster.segments[0], businessDate: '2030-01-09' }],
      },
      true
    ),
    false
  );
  assert.equal(
    entitlementRepresentationCompatible(
      { account: { calculationMode: 'future' } },
      true
    ),
    false
  );
  assert.equal(
    entitlementRepresentationCompatible(
      { account: { calculationMode: 'roster' } },
      false
    ),
    false
  );
  assert.equal(entitlementRepresentationCompatible(null, true), false);
  assert.equal(
    entitlementChildMatches(
      { id: 'a', calculationMode: 'roster' },
      { accountId: 'a', calculationMode: 'roster' }
    ),
    true
  );
  assert.equal(
    entitlementChildMatches(
      { id: 'a', calculationMode: 'roster' },
      { accountId: 'a' }
    ),
    false
  );
  assert.equal(
    entitlementChildMatches({ id: 'a' }, { accountId: 'foreign' }),
    false
  );
});
test('entitlement roster actions retain exact format and key across recovery', () => {
  for (const action of [
    'grant.confirm',
    'grant.reverse',
    'accrual.apply',
    'maintenance.apply',
    'legacyTransfer.confirm',
    'revocation.request',
    'revocation.review',
    'revocation.cancel',
  ] as const) {
    const value = snapshotEntitlementPending(
      'c',
      action,
      { id: 'synthetic' },
      'stable-key-123',
      'roster-v2'
    );
    assert.equal(
      validEntitlementPending(JSON.parse(JSON.stringify(value)), 'c'),
      true
    );
    assert.equal(value.format, 'roster-v2');
    assert.equal(value.data.idempotencyKey, 'stable-key-123');
    assert.equal(validEntitlementPending(value, 'another-company'), false);
  }
});
