import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { claimPickerText } from '../src/blocks/hr/payroll-settlement/claim-picker-copy';

test('Android payroll claim labels match the published Web text in eight languages', async () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const folder = locale === 'en' ? 'values' : `values-${locale}`;
    const xml = await readFile(
      `mobile/android/app/src/main/res/${folder}/payroll_claim_labels.xml`,
      'utf8'
    );
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    const read = (name: string) => {
      const value = xml.match(
        new RegExp(`<string name="${name}">([^<]*)</string>`)
      )?.[1];
      assert.ok(value, `${locale}:${name}`);
      return value
        .replaceAll('&amp;', '&')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll("\\'", "'");
    };
    assert.equal(
      read('payroll_approved_reimbursement'),
      claimPickerText('approvedClaim', locale)
    );
    assert.equal(
      read('payroll_reimbursement'),
      messages['hr.payrollSettlement.reimbursement']
    );
    if (locale !== 'en')
      assert.notEqual(
        read('payroll_approved_reimbursement'),
        claimPickerText('approvedClaim', 'en')
      );
  }
});
