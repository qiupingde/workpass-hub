import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { InboxPanel } from '../src/blocks/hr/notification-center/InboxPanel';
import {
  parseProfilePage,
  profileChanges,
} from '../src/blocks/hr/profile-change/data';
import { ProfileChangeReview } from '../src/blocks/hr/profile-change/review';
import { Tabs } from '../src/components/ui/tabs';
import { overwriteGetLocale } from '../src/paraglide/runtime.js';

const row = {
  id: 'request-a',
  companyId: 'company-a',
  personId: 'person-a',
  applicantId: 'worker-a',
  personName: 'Synthetic <employee>',
  personnelCode: 'A-1',
  snapshotFingerprint: 'a'.repeat(64),
  beforeJson: JSON.stringify({ phone: '111' }),
  changesJson: JSON.stringify({ phone: '222' }),
  reason: 'Synthetic <reason>',
  status: 'pending',
  version: 1,
  createdAt: 1800000000000,
  reviewReason: null,
};
const page = { items: [row], nextCursor: null };
function render(
  value: unknown,
  userId = 'reviewer',
  personId: string | null = null,
  focusId: string | null = null
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(
    [
      'profile-change-review',
      userId,
      'company-a',
      'pending',
      null,
      null,
      ...(focusId ? [focusId] : []),
    ],
    value
  );
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ProfileChangeReview
        companyId="company-a"
        userId={userId}
        personId={personId}
        timezone="Asia/Singapore"
        focusId={focusId}
        onShowAll={() => {}}
        onChanged={() => {}}
      />
    </QueryClientProvider>
  );
}
test('review data rejects cross-tenant, malformed and mismatched snapshots', () => {
  const valid = parseProfilePage(page, 'company-a');
  assert.equal(profileChanges(valid.items[0])?.[0].after, '222');
  assert.equal(
    profileChanges({ ...valid.items[0], changesJson: '{"phone":""}' })?.[0]
      .after,
    ''
  );
  assert.equal(
    profileChanges({ ...valid.items[0], changesJson: '{"phone":" "}' }),
    null
  );
  assert.throws(() => parseProfilePage(page, 'company-b'));
  assert.throws(() => parseProfilePage(page, 'company-a', 'other-request'));
  assert.equal(
    parseProfilePage(page, 'company-a', 'request-a').items[0].id,
    'request-a'
  );
  assert.throws(() =>
    parseProfilePage(
      { ...page, items: [{ ...row, snapshotFingerprint: 'bad' }] },
      'company-a'
    )
  );
  for (const changesJson of [
    '{}',
    '{"bankAccount":"123"}',
    '{"phone":null}',
    'not json',
  ])
    assert.equal(profileChanges({ ...valid.items[0], changesJson }), null);
  assert.equal(profileChanges({ ...valid.items[0], beforeJson: '{}' }), null);
});
test('all eight languages have review labels and static view escapes tenant data', async () => {
  const keys = [
    'title',
    'help',
    'pending',
    'history',
    'empty',
    'next',
    'first',
    'unknownPerson',
    'requestReason',
    'before',
    'after',
    'willClear',
    'reject',
    'reviewReason',
    'confirm',
    'self',
    'invalid',
    'loadError',
    'uncertain',
    'resolved',
    'phone',
    'homeAddress',
    'localAddress',
    'emergencyName',
    'emergencyRelation',
    'emergencyPhone',
    'cancelled',
  ];
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    for (const key of keys)
      assert.ok(
        messages[`hr.profileChange.${key}`]?.trim(),
        `${locale}:${key}`
      );
    overwriteGetLocale(() => locale as any);
    const html = render(page);
    assert.ok(html.includes(messages['hr.profileChange.title']), locale);
    assert.ok(html.includes(messages['hr.profileChange.before']), locale);
    assert.ok(html.includes('Synthetic &lt;employee&gt;'), locale);
    assert.ok(html.includes('Synthetic &lt;reason&gt;'), locale);
    assert.ok(!html.includes('Synthetic <employee>'), locale);
    const focused = render(page, 'reviewer', null, 'request-a');
    assert.ok(
      focused.includes(messages['hr.profileChange.focusTitle']),
      locale
    );
    assert.ok(focused.includes(messages['hr.profileChange.showAll']), locale);
    const missing = render(
      { items: [], nextCursor: null },
      'reviewer',
      null,
      'request-a'
    );
    assert.ok(
      missing.includes(messages['hr.profileChange.focusUnavailable']),
      locale
    );
    const clearing = render({
      items: [{ ...row, changesJson: '{"phone":""}' }],
      nextCursor: null,
    });
    assert.ok(
      clearing.includes(messages['hr.profileChange.willClear']),
      locale
    );
  }
  overwriteGetLocale(() => 'en');
  const own = render(page, 'worker-a', 'person-a');
  assert.ok(!own.includes('>Approve</button>'));
  const corrupted = render({
    items: [{ ...row, changesJson: '{}' }],
    nextCursor: null,
  });
  assert.match(
    corrupted,
    /<button\b(?=[^>]*\bdisabled="")[^>]*>Approve<\/button>/
  );
  assert.ok(corrupted.includes('>Reject</button>'));
  const missingPerson = render({
    items: [{ ...row, personName: null }],
    nextCursor: null,
  });
  assert.ok(!missingPerson.includes('>Approve</button>'));
  assert.ok(!missingPerson.includes('>Reject</button>'));
});

test('reviewer inbox renders localized profile work without contact data', async () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    overwriteGetLocale(() => locale as any);
    const html = renderToStaticMarkup(
      <Tabs defaultValue="inbox">
        <InboxPanel
          {...({
            filter: 'all',
            setFilter() {},
            setPage() {},
            search: '',
            setSearch() {},
            busy: false,
            openSource() {},
            run() {},
            v: {
              total: 1,
              page: 1,
              pages: 1,
              items: [
                {
                  id: 'notice',
                  kind: 'profile',
                  sourceType: 'profile_review',
                  sourceId: 'request',
                  severity: 'normal',
                  readAt: null,
                  acknowledgedAt: null,
                  data: { name: 'Synthetic <person>', status: 'pending' },
                },
              ],
            },
          } as any)}
        />
      </Tabs>
    );
    for (const key of ['kind.profile', 'event.profile', 'openProfileQueue'])
      assert.ok(
        html.includes(messages[`hr.notifications.${key}`]),
        `${locale}:${key}`
      );
    assert.ok(html.includes('Synthetic &lt;person&gt;'));
  }
  overwriteGetLocale(() => 'en');
});

test('incomplete reassignment notices show localized links to both complete leave lists', async () => {
  try {
    for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
      const messages = JSON.parse(
        await readFile(`messages/${locale}.json`, 'utf8')
      );
      overwriteGetLocale(() => locale as any);
      const html = renderToStaticMarkup(
        <Tabs defaultValue="inbox">
          <InboxPanel
            {...({
              filter: 'all',
              setFilter() {},
              setPage() {},
              search: '',
              setSearch() {},
              busy: false,
              openSource() {},
              run() {},
              props: { companyId: 'synthetic-company' },
              v: {
                total: 0,
                page: 1,
                pages: 1,
                items: [],
                reassignmentReviewerTruncated: true,
                reassignmentOwnerTruncated: true,
              },
            } as any)}
          />
        </Tabs>
      );
      assert.ok(
        html.includes(
          messages['hr.notifications.reassignmentReviewerTruncated']
        ),
        locale
      );
      assert.ok(
        html.includes(messages['hr.notifications.reassignmentOwnerTruncated']),
        locale
      );
      assert.match(html, /scope=review/);
      assert.match(html, /scope=mine/);
      assert.match(html, /companyId=synthetic-company/);
    }
  } finally {
    overwriteGetLocale(() => 'en');
  }
});
