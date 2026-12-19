import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { RequestCard } from '../src/blocks/hr/leave-workspace/request-card';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('damaged workflow card explains the issue and suppresses actions in English and Chinese', () => {
  const row = {
    id: 'synthetic',
    personId: 'person',
    personName: 'Synthetic',
    leaveType: 'annual',
    startOn: '2030-01-07',
    endOn: '2030-01-07',
    reason: 'Test',
    status: 'pending',
    version: 1,
    managed: true,
    snapshotIssue: true,
    canCancel: true,
    canReview: true,
  } as any;
  const previous = getLocale;
  try {
    for (const [locale, expected] of [
      ['en', 'Leave approval tasks are inconsistent. Contact HR.'],
      ['zh', '请假审批任务记录不一致，请联系人事核查。'],
    ] as const) {
      overwriteGetLocale(() => locale);
      const html = renderToStaticMarkup(
        <RequestCard row={row} busy={false} submit={() => {}} />
      );
      assert.ok(html.includes(expected));
      assert.doesNotMatch(html, /<button/);
      assert.doesNotMatch(html, /undefined/);
    }
  } finally {
    overwriteGetLocale(previous);
  }
});
