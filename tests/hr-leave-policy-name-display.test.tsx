import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { PolicyEditor } from '../src/blocks/hr/leave-workspace/policy-editor';
import type { LeaveManagementConfiguration } from '../src/config/hr/leave-management';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('policy administration list displays its configured translation or original fallback', () => {
  const original = getLocale;
  const configuration = {
    policies: [
      {
        id: 'synthetic',
        version: 1,
        revision: 1,
        status: 'published',
        isCurrent: true,
        definition: {
          name: '原始假期',
          nameTranslations: { en: 'Translated leave', bn: 'অনূদিত ছুটি' },
          code: 'SYNTHETIC',
          leaveType: 'unpaid',
          dailyMinutes: 480,
          workWeek: [1],
          entitlementMode: 'manual',
        },
      },
    ],
    workflows: [],
  } as unknown as LeaveManagementConfiguration;
  try {
    for (const [locale, expected] of [
      ['en', 'Translated leave'],
      ['bn', 'অনূদিত ছুটি'],
      ['th', '原始假期'],
    ] as const) {
      overwriteGetLocale(() => locale);
      const html = renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <PolicyEditor companyId="synthetic" configuration={configuration} />
        </QueryClientProvider>
      );
      assert.ok(html.includes(expected), locale);
      if (locale !== 'th') assert.ok(!html.includes('原始假期'), locale);
    }
  } finally {
    overwriteGetLocale(original);
  }
});
