import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { RECORD_KINDS } from '../src/config/hr/types';
import { localizeHrError } from '../src/server/hr/error-localization';

test('previous employment choice and entry guidance are available in all supported languages', async () => {
  assert.ok(RECORD_KINDS.includes('work_history'));
  const languages = ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my'];
  const catalogs = await Promise.all(
    languages.map(async (language) =>
      JSON.parse(await readFile(`messages/${language}.json`, 'utf8'))
    )
  );
  for (const [index, language] of languages.entries()) {
    assert.equal(
      localizeHrError(
        {
          name: 'HrError',
          message: 'Previous employment requires an employer.',
        },
        language as any
      ),
      catalogs[index]['hr.api.text.f786fdfebfc80ec4']
    );
    for (const key of [
      'hr.record.work_history',
      'hr.recordWorkHistoryHelp',
      'hr.newWorkHistory',
      'hr.editWorkHistory',
      'hr.api.text.f786fdfebfc80ec4',
    ]) {
      assert.ok(
        typeof catalogs[index][key] === 'string' && catalogs[index][key].trim(),
        `${language}: ${key}`
      );
      if (language !== 'en')
        assert.notEqual(
          catalogs[index][key],
          catalogs[0][key],
          `${language}: ${key} should not fall back to English`
        );
    }
  }
});

test('Android work history strings and date placeholders exist in every supported language', async () => {
  for (const suffix of ['', '-zh', '-bn', '-ms', '-th', '-hi', '-ta', '-my']) {
    const xml = await readFile(
      `mobile/android/app/src/main/res/values${suffix}/strings.xml`,
      'utf8'
    );
    for (const name of [
      'work_history_title',
      'work_history_intro',
      'work_history_empty',
      'work_history_error',
      'work_history_unknown',
      'work_history_dates',
    ]) {
      const match = xml.match(
        new RegExp(`<string name="${name}">([^<]+)</string>`)
      );
      assert.ok(match?.[1]?.trim(), `${suffix || 'en'}: ${name}`);
      if (name === 'work_history_dates') {
        assert.ok(
          match![1].includes('%1$s') && match![1].includes('%2$s'),
          `${suffix || 'en'} date placeholders`
        );
      }
    }
  }
});
