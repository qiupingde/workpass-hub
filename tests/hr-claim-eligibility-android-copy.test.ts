import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { eligibilityText } from '../src/blocks/hr/claims/eligibility';

test('Android eligibility labels match reviewed web copy in all eight languages', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const dir = locale === 'en' ? 'values' : `values-${locale}`;
    const xml = readFileSync(
      `mobile/android/app/src/main/res/${dir}/claim_eligibility.xml`,
      'utf8'
    );
    for (let i = 0; i < 17; i++) {
      const match = xml.match(
        new RegExp(`<string name="claim_eligibility_${i}">([^<]+)</string>`)
      );
      assert.ok(match, `${locale}:${i}`);
      assert.equal(match[1], eligibilityText(locale, i), `${locale}:${i}`);
    }
  }
});
