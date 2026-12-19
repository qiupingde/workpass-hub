import assert from 'node:assert/strict';
import { test } from 'node:test';

import { localizeHrError } from '../src/server/hr/error-localization';
import { hrDictionary, hrTextKey } from '../src/server/hr/localized-text';

test('batch receipt inconsistency has an actionable message in each supported locale', () => {
  for (const message of [
    'Batch receipt requires review.',
    'Payroll receipt requires review.',
  ]) {
    for (const locale of [
      'en',
      'zh',
      'bn',
      'ms',
      'th',
      'hi',
      'my',
      'ta',
    ] as const) {
      const expected = hrDictionary(locale)[hrTextKey(message)];
      assert.ok(expected?.trim(), locale);
      assert.equal(localizeHrError(new Error(message), locale), expected);
    }
  }
});
