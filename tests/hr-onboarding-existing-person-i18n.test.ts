import assert from 'node:assert/strict';
import { test } from 'node:test';

import { localizeHrError } from '../src/server/hr/error-localization';
import { hrDictionary, hrTextKey } from '../src/server/hr/localized-text';

test('existing person link interface and service errors are localized in each supported language', () => {
  const names = [
    'linkTitle',
    'linkExplanation',
    'linkSelect',
    'linkSearch',
    'linkNoMatch',
    'linkRefine',
    'linkClear',
    'linkCompare',
    'linkExisting',
    'linkDraft',
    'linkReason',
    'linkConfirm',
    'linkRequireReview',
    'linkCommittedElsewhere',
  ];
  const errors = [
    'This draft was committed to another person.',
    'Person changed. Reload and review identity again.',
    'Identity numbers do not confirm the selected person.',
    'Personnel code does not match the selected person.',
    'Person not found in this company.',
  ];
  for (const locale of [
    'en',
    'zh',
    'bn',
    'ms',
    'th',
    'hi',
    'ta',
    'my',
  ] as const) {
    const messages = hrDictionary(locale);
    for (const name of names)
      assert.ok(messages[`hr.onboarding.${name}`]?.trim(), `${locale} ${name}`);
    for (const error of errors) {
      const expected = messages[hrTextKey(error)];
      assert.ok(expected?.trim(), `${locale} ${error}`);
      assert.equal(
        localizeHrError(new Error(error), locale),
        expected,
        `${locale} ${error}`
      );
      if (locale !== 'en')
        assert.notEqual(expected, error, `${locale} ${error}`);
    }
  }
});
