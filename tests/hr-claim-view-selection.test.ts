import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  claimView,
  initialClaimView,
  isFinanceClaimPage,
  isOwnClaimPage,
  isPayrollClaimPage,
  isPendingClaimPage,
  payrollClaimFocus,
} from '../src/blocks/hr/claims/view-selection';
import { tDynamic } from '../src/core/i18n/dynamic';
import { overwriteGetLocale } from '../src/paraglide/runtime.js';

test('pending links request read-only finance access without granting review, and old clients fall back safely', () => {
  const finance = {
    personId: null,
    capabilities: { readPending: true, review: false, pay: true },
  };
  assert.equal(initialClaimView('?companyId=a&view=pending'), 'review');
  assert.equal(claimView('review', finance), 'review');
  assert.equal(claimView('own', finance), 'finance');
  assert.equal(
    claimView('review', {
      personId: null,
      capabilities: { review: false, pay: true },
    }),
    'finance'
  );
  assert.equal(
    claimView('review', {
      personId: 'employee',
      capabilities: { readPending: false, review: false, pay: false },
    }),
    'own'
  );
  assert.equal(
    claimView('review', {
      personId: 'manager',
      capabilities: { review: true, pay: false },
    }),
    'review'
  );
  assert.equal(
    claimView('own', {
      personId: 'employee',
      capabilities: {
        readOwn: false,
        readPending: false,
        review: false,
        pay: true,
      },
    }),
    'finance'
  );
  assert.equal(
    claimView('own', {
      personId: 'employee',
      capabilities: {
        readOwn: false,
        readPending: true,
        review: false,
        pay: false,
      },
    }),
    'review'
  );
  assert.equal(initialClaimView('?view=finance'), 'own');
});

test('read-only pending label is available in each supported locale', async () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'hi', 'my', 'ta', 'th']) {
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    overwriteGetLocale(() => locale as any);
    assert.ok(messages['hr.claims.pendingReadOnly']);
    assert.ok(messages['hr.claims.pendingPageHelp']);
    assert.ok(messages['hr.claims.financePageHelp']);
    assert.ok(messages['hr.claims.financeLegacyWarning']);
    assert.equal(
      tDynamic('hr.claims.financePageHelp'),
      messages['hr.claims.financePageHelp']
    );
    assert.equal(
      tDynamic('hr.claims.financeLegacyWarning'),
      messages['hr.claims.financeLegacyWarning']
    );
    assert.ok(messages['hr.claims.ownPageHelp']);
    assert.ok(messages['hr.claims.ownLegacyWarning']);
    assert.ok(messages['hr.claims.pendingLegacyWarning']);
    assert.equal(
      tDynamic('hr.claims.pendingPageHelp'),
      messages['hr.claims.pendingPageHelp']
    );
    assert.equal(
      tDynamic('hr.claims.pendingLegacyWarning'),
      messages['hr.claims.pendingLegacyWarning']
    );
    assert.equal(
      tDynamic('hr.claims.pendingReadOnly'),
      messages['hr.claims.pendingReadOnly']
    );
  }
  overwriteGetLocale(() => 'en');
});

test('payroll scope requires a valid employee and ordered month range', () => {
  assert.deepEqual(
    payrollClaimFocus(
      '?view=pending&personId=worker&startMonth=2026-10&endMonth=2026-11'
    ),
    { personId: 'worker', startMonth: '2026-10', endMonth: '2026-11' }
  );
  assert.equal(payrollClaimFocus('?view=pending'), null);
  assert.equal(
    payrollClaimFocus('?view=pending&personId=worker&startMonth=2026-10'),
    'invalid'
  );
  assert.equal(
    payrollClaimFocus(
      '?view=pending&personId=worker&startMonth=2026-12&endMonth=2026-11'
    ),
    'invalid'
  );
  assert.equal(
    payrollClaimFocus(
      '?view=pending&personId=worker&startMonth=2026-01&endMonth=2026-12'
    ),
    'invalid'
  );
});

test('focused results reject a wrong employee, wrong range, or invalid cursor', () => {
  const focus = {
    personId: 'worker',
    startMonth: '2026-10',
    endMonth: '2026-11',
  };
  const page = { ...focus, items: [{ personId: 'worker' }], nextCursor: null };
  assert.equal(isPayrollClaimPage(page, focus), true);
  assert.equal(
    isPayrollClaimPage({ ...page, items: [{ personId: 'other' }] }, focus),
    false
  );
  assert.equal(
    isPayrollClaimPage({ ...page, startMonth: '2026-09' }, focus),
    false
  );
  assert.equal(
    isPayrollClaimPage(
      { ...page, nextCursor: { createdAt: -1, id: 'x' } },
      focus
    ),
    false
  );
  assert.equal(
    isPayrollClaimPage(
      { ...page, nextCursor: { createdAt: 1, id: 'x&y' } },
      focus
    ),
    false
  );
});

test('general pending page rejects a wrong company or malformed cursor', () => {
  const page = {
    companyId: 'company',
    items: [{ personId: 'worker' }],
    nextCursor: null,
  };
  assert.equal(isPendingClaimPage(page, 'company'), true);
  assert.equal(isPendingClaimPage(page, 'other'), false);
  assert.equal(isPendingClaimPage({ ...page, items: [{}] }, 'company'), false);
  assert.equal(
    isPendingClaimPage(
      { ...page, nextCursor: { createdAt: 1, id: 'bad&cursor' } },
      'company'
    ),
    false
  );
});

test('own claim pages require matching company and employee in every record', () => {
  const page = {
    companyId: 'company',
    personId: 'employee',
    items: [{ personId: 'employee' }],
    nextCursor: null,
  };
  assert.equal(isOwnClaimPage(page, 'company', 'employee'), true);
  assert.equal(isOwnClaimPage(page, 'other', 'employee'), false);
  assert.equal(isOwnClaimPage(page, 'company', 'other'), false);
  assert.equal(
    isOwnClaimPage(
      { ...page, items: [{ personId: 'other' }] },
      'company',
      'employee'
    ),
    false
  );
});

test('finance page validates company, status, ordering and cursor continuity', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    id: `claim-${String(20 - i).padStart(2, '0')}`,
    personId: 'worker',
    createdAt: 1000,
    status: i % 2 ? 'paid' : 'approved',
  }));
  const nextCursor = { createdAt: 1000, id: 'claim-01' };
  const page = { companyId: 'company', items: rows, nextCursor };
  assert.equal(isFinanceClaimPage(page, 'company', null), true);
  assert.equal(isFinanceClaimPage(page, 'other', null), false);
  assert.equal(
    isFinanceClaimPage(
      { ...page, items: [{ ...rows[0], status: 'submitted' }] },
      'company',
      null
    ),
    false
  );
  assert.equal(
    isFinanceClaimPage(
      { ...page, items: [rows[1], rows[0]], nextCursor: null },
      'company',
      null
    ),
    false
  );
  assert.equal(
    isFinanceClaimPage(
      { ...page, nextCursor: { createdAt: 1000, id: 'claim-02' } },
      'company',
      null
    ),
    false
  );
  assert.equal(
    isFinanceClaimPage({ ...page, nextCursor: null }, 'company', {
      createdAt: 1000,
      id: 'claim-15',
    }),
    false
  );
});
