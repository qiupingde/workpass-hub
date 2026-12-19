import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { ReassignmentCandidateInbox } from '../src/blocks/hr/leave-workspace/reassignment-candidate-inbox';
import { supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { hrDictionary } from '../src/server/hr/localized-text';

test('reassignment inbox stays hidden when unavailable and renders translated candidate data when enabled', () => {
  const previous = getLocale;
  try {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    const discoveryKey = [
      'leave-reassign-discovery',
      'user',
      'session',
      'company',
    ];
    const inboxKey = [
      'leave-reassign-inbox',
      'user',
      'session',
      'company',
      undefined,
      '',
    ];
    const render = () =>
      renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client },
          createElement(ReassignmentCandidateInbox, {
            companyId: 'company',
            userId: 'user',
            sessionId: 'session',
          })
        )
      );
    client.setQueryData(discoveryKey, { available: false });
    assert.equal(render(), '');
    client.setQueryData(discoveryKey, { available: true });
    client.setQueryData(inboxKey, {
      items: [
        {
          id: 'leave',
          personName: 'Synthetic worker',
          leaveType: 'annual',
          startOn: '2030-01-07',
          endOn: '2030-01-07',
          reason: '<synthetic>',
          version: 2,
          durationMinutes: 480,
          policyName: 'Annual leave',
          policyNameTranslations: { zh: '年假' },
          currentStep: 1,
          stepCount: 2,
        },
      ],
      nextCursor: null,
    });
    overwriteGetLocale(() => 'en');
    const english = render();
    assert.match(english, /Synthetic worker/);
    assert.match(english, /Annual leave/);
    assert.match(english, /&lt;synthetic&gt;/);
    assert.doesNotMatch(english, /<synthetic>/);
    overwriteGetLocale(() => 'zh');
    const chinese = render();
    assert.match(chinese, /年假/);
    assert.doesNotMatch(chinese, /Annual leave/);
  } finally {
    overwriteGetLocale(previous);
  }
});

test('reassignment notification labels exist in all supported languages', () => {
  for (const locale of supportedLocales) {
    const dict = hrDictionary(locale);
    assert.ok(dict['hr.notifications.leaveReassignmentReviewer'], locale);
    assert.ok(dict['hr.notifications.leaveReassignmentOwner'], locale);
  }
});
