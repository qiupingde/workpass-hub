import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('payroll overlap warning is aligned on web and Android in all supported languages', async () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const web = JSON.parse(await readFile(`messages/${locale}.json`, 'utf8'));
    const folder = locale === 'en' ? 'values' : `values-${locale}`;
    const android = await readFile(
      `mobile/android/app/src/main/res/${folder}/strings.xml`,
      'utf8'
    );
    const text = android.match(
      /<string name="leave_payroll_protected">([^<]*)<\/string>/
    )?.[1];
    assert.ok(text, `${locale} Android warning missing`);
    assert.equal(text, web['hr.leaveManagement.payrollProtected'], locale);
    if (locale === 'en') assert.doesNotMatch(text, /not yet supported/i);
    if (locale === 'zh') assert.doesNotMatch(text, /尚未支持/);
  }
});
