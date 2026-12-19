import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { CorrectionDetail } from '../src/blocks/hr/attendance-workspace/corrections';
import { attendanceQueryKey } from '../src/blocks/hr/attendance-workspace/use-attendance';
import { hrCalendarDate } from '../src/lib/hr-date-display';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { hrDictionary } from '../src/server/hr/localized-text';

test('changed attendance evidence explains the next step for each role in all supported languages', () => {
  const old = getLocale;
  const ctx = { companyId: 'synthetic-company', userId: 'synthetic-user' };
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  });
  const base = {
    id: 'synthetic-correction',
    version: 1,
    personId: 'synthetic-person',
    personName: 'Synthetic',
    businessDate: '2026-11-09',
    requestedByName: 'Synthetic',
    createdAt: 1,
    status: 'pending',
    reason: 'Synthetic',
    reviewReason: null,
    reviewedByName: null,
    reviewedAt: null,
    before: [],
    operations: [],
    attachments: [],
    blockedReasonCodes: ['source_changed'],
    canReview: false,
  };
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
      for (const [role, canReject, canCancel] of [
        ['Reviewer', true, false],
        ['Requester', false, true],
        ['Observer', false, false],
      ] as const) {
        client.setQueryData(
          attendanceQueryKey(ctx, 'correction', { id: base.id }),
          { ...base, canReject, canCancel }
        );
        const html = renderToStaticMarkup(
          <QueryClientProvider client={client}>
            <CorrectionDetail
              ctx={ctx}
              id={base.id}
              timezone="Asia/Singapore"
              onClose={() => {}}
              onDay={() => {}}
            />
          </QueryClientProvider>
        );
        const expected =
          hrDictionary(locale)[`hr.attendance.correctionSourceChanged${role}`];
        assert.ok(expected && html.includes(expected), `${locale} ${role}`);
        assert.ok(
          html.includes(hrCalendarDate(base.businessDate, locale)),
          `${locale} date`
        );
        assert.ok(
          !html.includes(`>${base.businessDate}</`),
          `${locale} raw date`
        );
        assert.ok(
          !html.includes('hr.attendance.correctionSourceChanged'),
          `${locale} ${role}`
        );
        const approve = hrDictionary(locale)['hr.attendance.approve'];
        const reject = hrDictionary(locale)['hr.attendance.reject'];
        if (canReject) {
          assert.match(
            html,
            new RegExp(`<button[^>]*disabled[^>]*>${approve}</button>`)
          );
          assert.ok(html.includes(`>${reject}</button>`));
        } else {
          assert.ok(!html.includes(`>${approve}</button>`));
          assert.ok(!html.includes(`>${reject}</button>`));
        }
      }
    }
  } finally {
    overwriteGetLocale(old);
    client.clear();
  }
});
