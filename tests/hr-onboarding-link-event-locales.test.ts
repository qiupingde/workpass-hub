import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { supportedLocales } from '../src/config/locale';
import { hrEventMessageKey } from '../src/lib/hr-display';

test('existing-person onboarding event has a localized timeline label in every supported language', async () => {
  const key = hrEventMessageKey('person_onboarding_linked');
  assert.equal(key, 'hr.event.person_onboarding_linked');
  const labels = [];
  for (const locale of supportedLocales) {
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    assert.equal(typeof messages[key], 'string');
    assert.ok(messages[key].trim());
    labels.push(messages[key]);
  }
  assert.equal(new Set(labels).size, supportedLocales.length);
});

test('completion labels distinguish existing-person links in every language', async () => {
  for (const locale of supportedLocales) {
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    assert.ok(messages['hr.onboarding.completed']?.trim(), locale);
    assert.ok(messages['hr.onboarding.completedExisting']?.trim(), locale);
    assert.ok(messages['hr.onboarding.commitHelp']?.trim(), locale);
    assert.notEqual(
      messages['hr.onboarding.completed'],
      messages['hr.onboarding.completedExisting'],
      locale
    );
  }
});
