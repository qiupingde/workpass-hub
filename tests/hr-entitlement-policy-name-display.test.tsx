import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { PolicyPicker } from '../src/blocks/hr/leave-entitlements/pickers';
import type { EntitlementPolicyReference } from '../src/config/hr/leave-entitlements';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('entitlement policy picker uses the requested name and falls back for old responses', () => {
  const original = getLocale;
  const policy = {
    id: 'synthetic',
    name: '原名',
    nameTranslations: { en: 'Paid leave', bn: 'বেতনসহ ছুটি' },
    revision: 1,
    unit: 'minute',
  } as EntitlementPolicyReference;
  try {
    for (const [locale, expected] of [
      ['en', 'Paid leave'],
      ['bn', 'বেতনসহ ছুটি'],
      ['th', '原名'],
    ] as const) {
      overwriteGetLocale(() => locale);
      const html = renderToStaticMarkup(
        <PolicyPicker
          policies={[policy]}
          value="synthetic"
          onChange={() => {}}
        />
      );
      assert.ok(html.includes(expected), locale);
      if (locale !== 'th') assert.ok(!html.includes('原名'), locale);
    }
  } finally {
    overwriteGetLocale(original);
  }
});
