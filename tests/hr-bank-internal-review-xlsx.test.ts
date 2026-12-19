import assert from 'node:assert/strict';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';

import { internalPaymentReviewXlsx } from '../src/blocks/hr/bank-export-workspace/internal-review-xlsx';
import type { EligiblePayroll } from '../src/blocks/hr/bank-export-workspace/types';

const p: EligiblePayroll = {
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
};
const review = {
  company: 'A & B',
  companyId: 'tenant-a',
  fetchedAt: '2035-01-01T00:00:00Z',
  title: 'Internal review',
  disclaimer: 'Not a bank upload or payment instruction',
  headers: [
    'Payroll',
    'Code',
    'Employee',
    'Period',
    'Currency',
    'Net',
    'Paid',
    'Reserved',
    'Available',
  ],
  payrolls: [p, { ...p, id: 'paid', payableCents: 0 }],
  people: [{ id: 'person', personnelCode: '0007' }],
};

test('XLSX contains a literal review snapshot without formula cells', () => {
  const zip = unzipSync(internalPaymentReviewXlsx(review));
  assert.ok(zip['[Content_Types].xml']);
  assert.ok(zip['xl/workbook.xml']);
  const sheet = strFromU8(zip['xl/worksheets/sheet1.xml']);
  assert.match(
    sheet,
    /t="inlineStr"><is><t xml:space="preserve">=HYPERLINK\(&quot;bad&quot;\)/
  );
  assert.doesNotMatch(sheet, /<f[ >]|>paid</);
  assert.match(sheet, /A &amp; B/);
  assert.match(sheet, />0007<\/t>/);
  assert.match(sheet, /<v>90\.00<\/v>/);
  assert.match(sheet, /Not a bank upload/);
  assert.throws(
    () =>
      internalPaymentReviewXlsx({
        ...review,
        payrolls: [{ ...p, netCents: NaN }],
      }),
    /Invalid monetary/
  );
  assert.throws(
    () =>
      internalPaymentReviewXlsx({
        ...review,
        payrolls: [{ ...p, netCents: 1_000_000_000_000_000 }],
      }),
    /Invalid monetary/
  );
});
test('XLSX refuses oversized export instead of truncating', () => {
  assert.throws(
    () =>
      internalPaymentReviewXlsx({
        ...review,
        payrolls: Array.from({ length: 5001 }, () => p),
      }),
    /row limit/
  );
});

test('XLSX includes all 5000 rows at its documented limit', () => {
  const result = internalPaymentReviewXlsx({
    ...review,
    payrolls: Array.from({ length: 5000 }, (_, i) => ({ ...p, id: `id-${i}` })),
  });
  const sheet = strFromU8(unzipSync(result)['xl/worksheets/sheet1.xml']);
  assert.equal((sheet.match(/<row>/g) || []).length, 5004);
  assert.match(sheet, />id-4999<\/t>/);
});
