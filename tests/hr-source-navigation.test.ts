import assert from 'node:assert/strict';
import test from 'node:test';

import { payrollWindowSourceHref } from '../src/lib/hr-source-navigation';

test('window notifications and agent references open the exact company/id management reader without a list lookup', () => {
  const companyId = '11111111-1111-4111-8111-111111111111',
    id = '22222222-2222-4222-8222-222222222222';
  const href = payrollWindowSourceHref(companyId, {
    type: 'payroll_window',
    id,
  });
  const u = new URL(href!, 'https://synthetic.example');
  assert.equal(u.pathname, '/hr-payroll-settlement');
  assert.deepEqual(
    [...u.searchParams.entries()],
    [
      ['companyId', companyId],
      ['id', id],
      ['scope', 'management'],
    ]
  );
  for (const type of [
    'payroll',
    'payment',
    'advance',
    'https://untrusted.example',
  ])
    assert.equal(payrollWindowSourceHref(companyId, { type, id }), null);
  for (const invalid of [
    '',
    'other?scope=mine',
    'https://untrusted.example/id',
  ]) {
    assert.equal(
      payrollWindowSourceHref(invalid, { type: 'payroll_window', id }),
      null
    );
    assert.equal(
      payrollWindowSourceHref(companyId, {
        type: 'payroll_window',
        id: invalid,
      }),
      null
    );
  }
});
