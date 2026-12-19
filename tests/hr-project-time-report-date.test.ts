import assert from 'node:assert/strict';
import { test } from 'node:test';

import { projectReportReadTime } from '../src/blocks/hr/workspace/project-time-report-date';
import { supportedLocales } from '../src/config/locale';

test('read time renders in every supported locale, including Myanmar', () => {
  for (const locale of supportedLocales) {
    const result = projectReportReadTime(locale, Date.UTC(2026, 9, 28, 12, 30));
    assert.match(result, /\(UTC[+-]\d{2}:\d{2}\)$/);
    assert.ok(result.length > 15, locale);
  }
  assert.match(
    projectReportReadTime('my', Date.UTC(2026, 9, 28, 12, 30)),
    /[၀-၉]/
  );
});
