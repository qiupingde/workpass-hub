import assert from 'node:assert/strict';
import test from 'node:test';

import {
  payrollSettlementReturnPath,
  payrollSignInReturnPath,
} from '../src/blocks/hr/payroll-adjustments/navigation';

test('returning from adjustments preserves company and employee scope without carrying correction identifiers', () => {
  const href = payrollSettlementReturnPath('tenant + one', 'mine');
  const url = new URL(href, 'https://example.test');
  assert.equal(url.pathname, '/hr-payroll-settlement');
  assert.equal(url.searchParams.get('companyId'), 'tenant + one');
  assert.equal(url.searchParams.get('scope'), 'mine');
  assert.equal(url.searchParams.has('id'), false);
  assert.equal(url.searchParams.has('originalPayrollId'), false);
});

test('management and unknown scopes do not invent an employee scope', () => {
  assert.equal(
    payrollSettlementReturnPath('company', 'management'),
    '/hr-payroll-settlement?companyId=company'
  );
  assert.equal(
    payrollSettlementReturnPath('', 'unexpected'),
    '/hr-payroll-settlement'
  );
});

test('sign-in return retains supported employee and correction deep-link context', () => {
  const adjustment = new URL(
    payrollSignInReturnPath(
      'adjustments',
      '?companyId=c1&scope=mine&id=case1&leaveRequestId=req1&unrelated=discard'
    ),
    'https://example.test'
  );
  assert.equal(adjustment.searchParams.get('companyId'), 'c1');
  assert.equal(adjustment.searchParams.get('scope'), 'mine');
  assert.equal(adjustment.searchParams.get('id'), 'case1');
  assert.equal(adjustment.searchParams.get('leaveRequestId'), 'req1');
  assert.equal(adjustment.searchParams.has('unrelated'), false);
  const settlement = new URL(
    payrollSignInReturnPath(
      'settlement',
      '?companyId=c1&scope=mine&id=pay1&originalPayrollId=other'
    ),
    'https://example.test'
  );
  assert.equal(settlement.searchParams.get('id'), 'pay1');
  assert.equal(settlement.searchParams.get('scope'), 'mine');
  assert.equal(settlement.searchParams.has('originalPayrollId'), false);
});
