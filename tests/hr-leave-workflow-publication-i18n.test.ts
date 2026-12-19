import assert from 'node:assert/strict';
import { test } from 'node:test';

import { localizeHrError } from '../src/server/hr/error-localization';
import { hrDictionary, hrTextKey } from '../src/server/hr/localized-text';

test('workflow publication failure uses existing route guidance in all supported languages', () => {
  const message = 'Only the final route may be unconditional.';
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
    const expected =
      hrDictionary(locale)['hr.leaveManagement.workflow.earlyFallback'];
    assert.ok(expected?.trim(), locale);
    assert.equal(hrDictionary(locale)[hrTextKey(message)], expected);
    assert.equal(localizeHrError(new Error(message), locale), expected);
  }
});
