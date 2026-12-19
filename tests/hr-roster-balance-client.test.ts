import assert from 'node:assert/strict';
import { test } from 'node:test';

import { balanceFormatCompatible } from '../src/blocks/hr/leave-workspace/balance-format';

test('balances bind employee/year and reject unnegotiated or unknown roster formats', () => {
  const fixed = {
    personId: 'p',
    year: 2026,
    items: [{ personId: 'p', year: 2026 }],
    fundingAccounts: [{ personId: 'p' }],
  };
  assert.equal(balanceFormatCompatible(fixed, 'p', 2026, false), true);
  assert.equal(
    balanceFormatCompatible(
      {
        ...fixed,
        items: [
          {
            personId: 'p',
            year: 2026,
            quotaMode: 'unlimited',
            availableMinutes: 0,
          },
        ],
      },
      'p',
      2026,
      false
    ),
    true
  );
  assert.equal(
    balanceFormatCompatible(
      {
        ...fixed,
        items: [
          {
            personId: 'p',
            year: 2026,
            quotaMode: 'unlimited',
            availableMinutes: 10,
          },
        ],
      },
      'p',
      2026,
      false
    ),
    false
  );
  assert.equal(
    balanceFormatCompatible(
      {
        ...fixed,
        items: [
          {
            personId: 'p',
            year: 2026,
            quotaMode: 'future',
            availableMinutes: 0,
          },
        ],
      },
      'p',
      2026,
      false
    ),
    false
  );
  const roster = {
    ...fixed,
    items: [{ personId: 'p', year: 2026, calculationMode: 'roster' }],
    fundingAccounts: [{ personId: 'p', calculationMode: 'roster' }],
  };
  assert.equal(balanceFormatCompatible(roster, 'p', 2026, false), false);
  assert.equal(balanceFormatCompatible(roster, 'p', 2026, true), true);
  assert.equal(balanceFormatCompatible(roster, 'other', 2026, true), false);
  assert.equal(balanceFormatCompatible(roster, 'p', 2027, true), false);
  assert.equal(
    balanceFormatCompatible(
      { ...roster, items: [{ personId: 'other', year: 2026 }] },
      'p',
      2026,
      true
    ),
    false
  );
  assert.equal(
    balanceFormatCompatible(
      {
        ...roster,
        fundingAccounts: [{ personId: 'p', calculationMode: 'future' }],
      },
      'p',
      2026,
      true
    ),
    false
  );
  assert.equal(
    balanceFormatCompatible({ ...fixed, items: null }, 'p', 2026, false),
    false
  );
});
