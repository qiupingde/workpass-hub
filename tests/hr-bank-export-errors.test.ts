import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';

import { BankExportValidationError } from '../src/modules/hr/bank-export/formats/validation';
import { HrError } from '../src/modules/hr/core';
import { bankExportErrorResponse } from '../src/server/hr/bank-export-errors';

const chinese = new Request('http://localhost/api/hr/bank-exports', {
  headers: { 'X-HR-Locale': 'zh' },
});

test('bank export validation errors preserve actionable fields and private cache policy', async () => {
  const response = bankExportErrorResponse(
    new BankExportValidationError([
      'item.employeeName: exceeds fixed field width',
    ]),
    chinese
  );
  assert.equal(response.status, 400);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const body = await response.json();
  assert.match(body.message, /超出定长字段宽度/);
  assert.deepEqual(body.data.fieldErrors, [
    'item.employeeName: 超出定长字段宽度',
  ]);
});

test('unexpected database errors and key configuration details never reach the client', async () => {
  const response = bankExportErrorResponse(
    new Error('SQLITE_ERROR private account 0099998888'),
    chinese
  );
  assert.doesNotMatch(
    JSON.stringify(await response.json()),
    /SQLITE|0099998888/
  );
  const encryption = bankExportErrorResponse(
    new HrError(
      'Bank export requires CONFIG_ENCRYPTION_KEY with at least 32 characters.'
    ),
    chinese
  );
  const body = await encryption.json();
  assert.match(body.message, /联系管理员/);
  assert.doesNotMatch(body.message, /CONFIG_ENCRYPTION_KEY/);
});

test('invalid request errors identify fields without echoing supplied account values', async () => {
  const result = z
    .object({ bankAccount: z.string().regex(/^\d+$/) })
    .safeParse({ bankAccount: 'private-value' });
  assert.equal(result.success, false);
  if (result.success) return;
  const body = await bankExportErrorResponse(result.error, chinese).json();
  assert.match(body.message, /bankAccount/);
  assert.doesNotMatch(body.message, /private-value/);
});
