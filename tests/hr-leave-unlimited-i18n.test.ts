import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('unlimited quota labels are supplied in all supported Web and Android languages', async () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    assert.ok(messages['hr.leaveManagement.unlimitedQuota']);
    assert.ok(messages['hr.leaveManagement.unlimitedQuotaHelp']);
    const folder = locale === 'en' ? 'values' : `values-${locale}`;
    const xml = await readFile(
      `mobile/android/app/src/main/res/${folder}/strings.xml`,
      'utf8'
    );
    assert.match(xml, /<string name="leave_unlimited_quota">[^<]+<\/string>/);
  }
});
