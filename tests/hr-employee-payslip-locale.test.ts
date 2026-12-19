import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('employee payslip access controls have messages for every supported locale', async () => {
  const keys = ['title', 'help', 'on', 'off', 'disable', 'enable'];
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    for (const key of keys)
      assert.ok(
        messages[`hr.employee_access.payslip_access_${key}`]?.trim(),
        `${locale}:${key}`
      );
  }
});
