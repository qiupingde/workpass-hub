import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { LeaveSnapshot } from '../src/blocks/hr/payroll-settlement/results';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('leave snapshot keeps historical policy identifiable when its name is blank', () => {
  const value = {
    asOf: 1000000,
    effectiveDate: '2030-01-01',
    basis: 'posted_ledger_at_approval',
    balances: [
      {
        policyKey: 'synthetic-policy',
        policyName: '   ',
        fundingKind: 'legacy_aggregate',
        year: 2030,
        unit: 'minute',
        ticksPerUnit: 1,
        grantedTicks: 100,
        accruedTicks: 0,
        adjustedTicks: 0,
        reservedTicks: 0,
        usedTicks: 0,
        availableTicks: 100,
        accrualDueTicks: null,
        accrualDueIssueCode: null,
        includedInAvailable: true,
      },
    ],
  } as any;
  const html = renderToStaticMarkup(<LeaveSnapshot value={value} />);
  assert.match(html, /synthetic-policy/);
  assert.match(html, /100/);
});

test('leave snapshot uses frozen translated name and falls back for an unsupported translation', () => {
  const value = {
    asOf: 1000000,
    effectiveDate: '2030-01-01',
    basis: 'posted_ledger_at_approval',
    balances: [
      {
        policyKey: 'annual',
        policyName: 'Annual leave',
        policyNameTranslations: { zh: '年假' },
        fundingKind: 'legacy_aggregate',
        year: 2030,
        unit: 'minute',
        ticksPerUnit: 1,
        grantedTicks: 100,
        accruedTicks: 0,
        adjustedTicks: 0,
        reservedTicks: 0,
        usedTicks: 0,
        availableTicks: 100,
        accrualDueTicks: null,
        accrualDueIssueCode: null,
        includedInAvailable: true,
      },
    ],
  } as any;
  const previous = getLocale;
  try {
    overwriteGetLocale(() => 'zh');
    assert.match(renderToStaticMarkup(<LeaveSnapshot value={value} />), /年假/);
    overwriteGetLocale(() => 'ta');
    assert.match(
      renderToStaticMarkup(<LeaveSnapshot value={value} />),
      /Annual leave/
    );
  } finally {
    overwriteGetLocale(previous);
  }
});
