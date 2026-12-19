import assert from 'node:assert/strict';
import { test } from 'node:test';

import { localizeHrError } from '../src/server/hr/error-localization';
import { hrDictionary, hrTextKey } from '../src/server/hr/localized-text';

test('source integrity and replacement errors use all supported language catalogues', () => {
  const messages = [
    'Source file integrity check failed. Review or restore the original.',
    'Source file changed. Refresh and review it again.',
    'Second source document changed. Reload the draft.',
  ];
  for (const message of messages) {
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
      assert.ok(expected?.trim(), `${locale}: ${message}`);
      assert.equal(localizeHrError(new Error(message), locale), expected);
    }
  }
});
