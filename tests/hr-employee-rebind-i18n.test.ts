import assert from 'node:assert/strict';
import { test } from 'node:test';

import { localizeHrError } from '../src/server/hr/error-localization';
import { hrDictionary, hrTextKey } from '../src/server/hr/localized-text';

test('issued employee rebind denial is localized in all supported languages', () => {
  const message =
    'Issued employee account cannot be reassigned. Create a separate account.';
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
});
