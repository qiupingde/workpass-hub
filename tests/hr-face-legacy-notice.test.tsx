import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { LegacyFaceCompatibilityNotice } from '../src/blocks/hr/face-legacy-notice';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('face admin warning shows enabled, hidden and unknown states in all supported languages', async () => {
  const original = getLocale;
  try {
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
      overwriteGetLocale(() => locale);
      const messages = JSON.parse(
        await readFile(`messages/${locale}.json`, 'utf8')
      );
      const enabled = renderToStaticMarkup(
        <LegacyFaceCompatibilityNotice allowed={true} />
      );
      const unknown = renderToStaticMarkup(<LegacyFaceCompatibilityNotice />);
      const disabled = renderToStaticMarkup(
        <LegacyFaceCompatibilityNotice allowed={false} />
      );
      assert.match(enabled, /role="alert"/);
      assert.ok(
        enabled.includes(
          messages['hr.face.legacyClockInWarning'].replaceAll('&', '&amp;')
        )
      );
      assert.ok(
        unknown.includes(
          messages['hr.face.legacyClockInUnknown'].replaceAll('&', '&amp;')
        )
      );
      assert.equal(disabled, '');
    }
  } finally {
    overwriteGetLocale(original);
  }
});
