import assert from 'node:assert/strict';
import { test } from 'node:test';

import type {
  HrAllocation,
  HrPayment,
  HrPayroll,
} from '../src/config/db/hr-operations-schema';
import { supportedLocales } from '../src/config/locale';
import { hrDictionary, hrTextKey } from '../src/server/hr/localized-text';
import {
  payrollStatementView,
  renderPayrollStatement,
} from '../src/server/hr/payslip';

const stamp = {
  createdAt: 1000,
  updatedAt: 1000,
  version: 1,
  createdBy: 'finance-user',
};
const lines = [
  { type: 'earning', label: 'Basic pay', amountCents: 100000 },
  { type: 'deduction', label: 'Authorized deduction', amountCents: 5000 },
];
const snapshot = {
  person: { id: 'person-1', fullName: 'Original Person', personnelCode: '' },
  company: { id: 'company-1', name: 'Original Employer', uen: '' },
  payrollId: 'payroll-1',
  period: '2026-10',
  currency: 'SGD',
  lines,
  grossCents: 100000,
  otherDeductionsCents: 5000,
  allocatedCents: 20000,
  netCents: 75000,
  allocations: [
    { id: 'allocation-1', advanceId: 'advance-1', amountCents: 20000 },
  ],
  reviewedAt: 1000000,
  reviewedBy: 'finance-user',
};
function fixture() {
  const payroll: HrPayroll = {
    id: 'payroll-1',
    companyId: 'company-1',
    personId: 'person-1',
    period: '2026-10',
    grossCents: 100000,
    otherDeductionsCents: 5000,
    allocatedCents: 20000,
    paidCents: 25000,
    bankReservedCents: 0,
    currency: 'SGD',
    status: 'approved',
    mode: 'legacy_manual',
    currentCalculationId: null,
    periodControlId: null,
    windowId: null,
    adjustmentCaseId: null,
    replacesPayrollId: null,
    notes: '',
    linesJson: JSON.stringify(lines),
    snapshotJson: JSON.stringify(snapshot),
    reviewedBy: 'finance-user',
    reviewedAt: 1000000,
    ruleReviewNote: 'Reviewed',
    voidReason: null,
    ...stamp,
  };
  const allocation: HrAllocation = {
    id: 'allocation-1',
    companyId: 'company-1',
    personId: 'person-1',
    advanceId: 'advance-1',
    payrollId: 'payroll-1',
    amountCents: 20000,
    status: 'settled',
    reversedAt: null,
    reversedBy: null,
    reversalReason: null,
    ...stamp,
  };
  const payment: HrPayment = {
    id: 'payment-1',
    companyId: 'company-1',
    personId: 'person-1',
    advanceId: null,
    payrollId: 'payroll-1',
    kind: 'payroll_payment',
    amountCents: 25000,
    currency: 'SGD',
    paidOn: '2026-10-31',
    method: 'bank',
    reference: 'REF-1',
    reason: '',
    status: 'posted',
    reversesPaymentId: null,
    ...stamp,
  };
  return {
    payroll,
    person: {
      id: 'person-1',
      fullName: 'Renamed Person',
      personnelCode: 'NEW-CODE',
    },
    company: { id: 'company-1', name: 'Renamed Employer', uen: 'NEW-UEN' },
    allocations: [allocation],
    payments: [payment],
  };
}

test('approved print uses frozen identities, lines and amounts while payments remain live', () => {
  const input = fixture();
  input.payroll.linesJson = JSON.stringify([
    { type: 'earning', label: 'Wrong live line', amountCents: 999 },
  ]);
  input.payroll.period = '2026-11';
  input.payroll.grossCents = 999;
  const view = payrollStatementView(input);
  assert.equal(view.person.fullName, 'Original Person');
  assert.equal(view.person.personnelCode, '');
  assert.equal(view.company.uen, '');
  assert.equal(view.company.name, 'Original Employer');
  assert.equal(view.period, '2026-10');
  assert.equal(view.netCents, 75000);
  assert.equal(view.outstandingCents, 50000);
  const html = renderPayrollStatement(input);
  assert.match(html, /Original Person/);
  assert.match(html, /Basic pay/);
  assert.doesNotMatch(html, /NEW-CODE|NEW-UEN|Wrong live line|Renamed/);
});

test('legacy print formats business dates in English without shifting or changing stored values', () => {
  const input = fixture();
  input.payroll.snapshotJson = JSON.stringify({
    ...snapshot,
    leaveSnapshot: {
      asOf: 1000000,
      effectiveDate: '2026-10-31',
      basis: 'posted_ledger_at_approval',
      balances: [],
    },
  });
  const before = JSON.stringify(input);
  const englishApprovedAt = renderPayrollStatement(input, 'en').match(
    /<p class="muted">Approved at:[\s\S]*?<\/p>/
  )?.[0];
  assert.ok(englishApprovedAt);
  const englishTime = englishApprovedAt.match(/: ([^<]+) SGT/)?.[1];
  assert.ok(englishTime);
  for (const locale of supportedLocales) {
    const html = renderPayrollStatement(input, locale);
    assert.match(html, /October 2026/);
    assert.ok(html.includes(`${englishTime} SGT`));
    assert.match(html, /Original Employer · UEN —/);
    assert.match(html, /Personnel code[^<]*: —<\/p>/);
    assert.equal(
      (html.match(/<time datetime="2026-10-31">31 October 2026<\/time>/g) ?? [])
        .length,
      2
    );
  }
  assert.equal(JSON.stringify(input), before);
  input.payments[0].paidOn = '2026-02-30';
  assert.match(
    renderPayrollStatement(input),
    /<time datetime="2026-02-30">2026-02-30<\/time>/
  );
  input.payments[0].paidOn = '<img src=x>';
  assert.doesNotMatch(renderPayrollStatement(input), /<img src=x>/);
  assert.match(renderPayrollStatement(input), /&lt;img src=x&gt;/);
});

test('void preserves original approved recovery and net with zero current payable', () => {
  const input = fixture();
  input.payroll.status = 'void';
  input.payroll.allocatedCents = 0;
  input.payroll.paidCents = 0;
  input.payroll.voidReason = 'Replaced settlement';
  input.allocations[0].status = 'reversed';
  input.payments[0].status = 'reversed';
  input.payments.push({
    ...input.payments[0],
    id: 'reversal-1',
    kind: 'payroll_reversal',
    status: 'posted',
    reversesPaymentId: 'payment-1',
    paidOn: '2026-11-01',
    reason: 'Payment returned',
  });
  const view = payrollStatementView(input);
  assert.equal(view.allocatedCents, 20000);
  assert.equal(view.allocations.length, 1);
  assert.equal(view.netCents, 75000);
  assert.equal(view.outstandingCents, 0);
  assert.equal(
    view.payments.reduce((n, p) => n + p.signedAmountCents, 0),
    0
  );
  const html = renderPayrollStatement(input);
  assert.match(html, /Original approved net/);
  assert.match(html, /advance-1/);
  assert.match(html, /Reverses: payment-1/);
  assert.match(html, /Replaced settlement/);
  assert.match(html, /VOID/);
});

test('draft amounts are estimates, never payable, and user content is escaped', () => {
  const input = fixture();
  input.payroll.status = 'draft';
  input.payroll.snapshotJson = null;
  input.payroll.paidCents = 0;
  input.person.fullName = '<script>alert(1)</script>';
  input.payroll.notes = '<img src=x onerror=alert(2)>';
  const view = payrollStatementView(input);
  assert.equal(view.outstandingCents, 0);
  assert.equal(view.netCents, 75000);
  const html = renderPayrollStatement(input);
  assert.match(html, /Draft net estimate/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>alert|<img src=x/);
});

test('invalid or mismatched approved snapshots fail instead of printing current data as history', () => {
  const input = fixture();
  input.payroll.snapshotJson = null;
  assert.throws(() => payrollStatementView(input), /missing/);
  input.payroll.snapshotJson = JSON.stringify({
    ...snapshot,
    payrollId: 'another-payroll',
  });
  assert.throws(() => payrollStatementView(input), /does not match/);
  input.payroll.snapshotJson = JSON.stringify({ ...snapshot, netCents: 90000 });
  assert.throws(() => payrollStatementView(input), /inconsistent/);
});

test('payslip headings follow all eight locales without changing frozen data or payment amounts', () => {
  const input = fixture();
  const original = JSON.stringify(input);
  for (const locale of supportedLocales) {
    const html = renderPayrollStatement(input, locale);
    assert.ok(html.includes('<html lang="en">'));
    assert.ok(html.includes('Payroll statement'));
    assert.ok(
      html.includes(hrDictionary(locale)[hrTextKey('Payroll statement')])
    );
    assert.ok(html.includes('Original Person'));
    assert.ok(html.includes('Basic pay'));
    if (locale === 'th') assert.ok(html.includes('S$750.00'));
    assert.equal(payrollStatementView(input).netCents, 75000);
    assert.equal(JSON.stringify(input), original);
  }
});

test('legacy print uses only explicitly saved translations and escapes them', () => {
  const input = fixture();
  input.payroll.snapshotJson = JSON.stringify({
    ...snapshot,
    lines: [
      {
        type: 'earning',
        label: '奖金',
        amountCents: 100000,
        labelTranslations: { en: 'Bonus', bn: '<bonus>' },
      },
      { type: 'deduction', label: 'Gross pay', amountCents: 5000 },
    ],
  });
  const html = renderPayrollStatement(input, 'bn');
  assert.match(html, /Bonus \/ &lt;bonus&gt;/);
  assert.doesNotMatch(html, /<bonus>/);
  assert.match(html, />Gross pay<\/td>/);
  assert.match(renderPayrollStatement(input, 'en'), />Bonus<\/td>/);
  assert.match(renderPayrollStatement(input, 'zh'), />Bonus<\/td>/);
  assert.match(renderPayrollStatement(input, 'th'), />Bonus<\/td>/);
});

test('legacy payroll translation guidance is available in every supported language', () => {
  for (const locale of supportedLocales) {
    assert.ok(hrDictionary(locale)['hr.legacyPayroll.translationHelp']);
  }
});

test('the printable payslip carries the leave balance frozen at approval, matching the in-app snapshot', () => {
  const input = fixture();
  const leaveSnapshot = {
    asOf: 1000000,
    effectiveDate: '2026-10-31',
    basis: 'posted_ledger_at_approval',
    balances: [
      {
        fundingKind: 'entitlement_lots',
        policyKey: 'annual',
        policyName: 'Annual <leave>',
        unit: 'day',
        ticksPerUnit: 2,
        grantedTicks: 28,
        reservedTicks: 2,
        usedTicks: 5,
        availableTicks: 21,
        includedInAvailable: true,
      },
      {
        fundingKind: 'legacy_aggregate',
        policyKey: 'old',
        policyName: 'Closed legacy row',
        unit: 'minute',
        ticksPerUnit: 1,
        grantedTicks: 480,
        reservedTicks: 0,
        usedTicks: 0,
        availableTicks: 480,
        includedInAvailable: false,
      },
    ],
  };
  input.payroll.snapshotJson = JSON.stringify({ ...snapshot, leaveSnapshot });
  assert.deepEqual(
    payrollStatementView(input).leaveSnapshot?.balances.map(
      (b) => b.availableTicks
    ),
    [21, 480]
  );
  const html = renderPayrollStatement(input);
  assert.match(html, /Leave balance at approval/);
  assert.match(html, /Annual &lt;leave&gt;/);
  // 21 half-day ticks = 10.5 days available; 14 granted; 2.5 used.
  assert.match(html, /10\.5 days/);
  assert.match(html, /14 days/);
  assert.match(html, /2\.5 days/);
  assert.match(html, /2026-10-31/);
  assert.doesNotMatch(html, /Closed legacy row/);
  for (const locale of supportedLocales)
    assert.ok(
      renderPayrollStatement(input, locale).includes(
        hrDictionary(locale)[hrTextKey('Leave balance at approval')]
      )
    );
  // Legacy manual payroll has no leave snapshot and prints no leave section.
  assert.doesNotMatch(renderPayrollStatement(fixture()), /Leave balance/);
});
