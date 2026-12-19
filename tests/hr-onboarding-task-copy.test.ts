import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { hrTaskTitle } from '../src/lib/hr-display';

test('onboarding task labels use each locale and never interpret unknown metadata', async () => {
  const fields = [
    'chineseName',
    'profileEmail',
    'homeCountryAddress',
    'singaporeAddress',
    'emergencyContactName',
    'emergencyContactRelationship',
    'emergencyContactPhone',
    'fatherName',
    'motherName',
    'previousEmployer',
  ];
  for (const locale of ['en', 'zh', 'bn', 'ms', 'hi', 'ta', 'th', 'my']) {
    const catalog = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    ) as Record<string, string>;
    for (const field of fields) {
      assert.ok(catalog['hr.field.' + field]);
      const translated = hrTaskTitle(
        {
          title: 'stored title',
          onboardingDraftId: 'draft',
          onboardingProfileField: field,
        },
        (key) => catalog['hr.' + key]
      );
      assert.equal(
        translated,
        catalog['hr.onboarding.profileFollowUp'] +
          ' · ' +
          catalog['hr.field.' + field]
      );
    }
    assert.equal(
      hrTaskTitle({
        title: 'Manual title',
        onboardingDraftId: null,
        onboardingProfileField: null,
      }),
      'Manual title'
    );
    assert.equal(
      hrTaskTitle({
        title: 'Old task',
        onboardingDraftId: 'draft',
        onboardingProfileField: 'unknown',
      }),
      'Old task'
    );
  }
});
