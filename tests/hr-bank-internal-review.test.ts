import assert from 'node:assert/strict';
import test from 'node:test';

import { internalPaymentReviewXml } from '../src/blocks/hr/bank-export-workspace/internal-review-xml';
import type { EligiblePayroll } from '../src/blocks/hr/bank-export-workspace/types';

test('internal review is a read-only Excel XML snapshot with escaped text and explicit amounts', () => {
  const payroll = {
    id: 'p<&',
    personId: 'person',
    employeeName: '=HYPERLINK("bad")',
    period: '2035-01',
    currency: 'SGD',
    version: 1,
    netCents: 12345,
    paidCents: 2345,
    reservedCents: 1000,
    payableCents: 9000,
    beneficiaryId: null,
    beneficiaryConfirmed: false,
  } satisfies EligiblePayroll;
  const output = internalPaymentReviewXml({
    company: 'Company & Co',
    companyId: 'tenant-a',
    fetchedAt: '2035-01-01T00:00:00Z',
    title: 'Internal only',
    disclaimer: 'Not a bank upload or instruction',
    headers: ['ID'],
    payrolls: [payroll, { ...payroll, id: 'already-paid', payableCents: 0 }],
    people: [{ id: 'person', personnelCode: '0007' }],
  });
  assert.match(output, /ss:Type="String">=HYPERLINK\(&quot;bad&quot;\)/);
  assert.doesNotMatch(output, /ss:Formula|already-paid/);
  assert.match(output, /p&lt;&amp;/);
  assert.match(output, /Company &amp; Co/);
  assert.match(output, /tenant-a/);
  assert.match(output, /ss:Type="String">0007/);
  assert.match(output, /ss:Type="Number">90\.00/);
  assert.match(output, /Not a bank upload/);
  assert.throws(
    () =>
      internalPaymentReviewXml({
        company: 'x',
        companyId: 'tenant-a',
        fetchedAt: 'x',
        title: 'x',
        disclaimer: 'x',
        headers: [],
        payrolls: [{ ...payroll, netCents: NaN }],
        people: [],
      }),
    /Invalid monetary/
  );
});

test('internal review refuses an oversized export instead of omitting records', () => {
  const p = {
    id: 'p',
    personId: 'person',
    employeeName: 'x',
    period: '2035-01',
    currency: 'SGD',
    version: 1,
    netCents: 1,
    paidCents: 0,
    reservedCents: 0,
    payableCents: 1,
    beneficiaryId: null,
    beneficiaryConfirmed: false,
  } satisfies EligiblePayroll;
  assert.throws(
    () =>
      internalPaymentReviewXml({
        company: 'x',
        companyId: 'tenant-a',
        fetchedAt: 'x',
        title: 'x',
        disclaimer: 'x',
        headers: [],
        payrolls: Array.from({ length: 5001 }, () => p),
        people: [],
      }),
    /row limit/
  );
});

test('internal review copy is present for each supported locale with placeholders intact', async () => {
  const { readFile } = await import('node:fs/promises');
  const keys = [
    'internalReview',
    'internalReviewWarning',
    'internalPayrollId',
    'internalEmployeeCode',
    'currency',
    'internalReviewCount',
    'internalReviewFetched',
    'internalReviewDownload',
    'internalReviewTooLarge',
  ];
  for (const locale of ['en', 'zh', 'bn', 'ms', 'my', 'hi', 'ta', 'th']) {
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    for (const key of keys)
      assert.ok(messages[`hr.bankExport.${key}`]?.trim(), `${locale}: ${key}`);
    assert.match(messages['hr.bankExport.internalReviewDownload'], /XLSX/);
    assert.match(messages['hr.bankExport.internalReviewCount'], /\{count\}/);
    assert.match(messages['hr.bankExport.internalReviewFetched'], /\{time\}/);
  }
});
