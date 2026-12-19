import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  EmployeeFamilyPanel,
  parseOwnFamily,
} from '../src/blocks/hr/profile-change/employee-family';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

const item = {
  id: 'one',
  personId: 'p',
  version: 1,
  name: 'Synthetic <child>',
  relation: 'child',
  birthDate: '2016-04-03',
  createdAt: 100,
};
const page = {
  companyId: 'c',
  personId: 'p',
  enabled: true,
  items: [item],
  nextCursor: null,
};
test('employee family response rejects wrong identity, disabled data, duplicates and invalid cursors', () => {
  assert.equal(parseOwnFamily(page, 'c', 'p').items[0].id, 'one');
  assert.throws(() => parseOwnFamily(page, 'other', 'p'));
  assert.throws(() => parseOwnFamily(page, 'c', 'other'));
  assert.throws(() =>
    parseOwnFamily(
      { ...page, items: [{ ...item, personId: 'other' }] },
      'c',
      'p'
    )
  );
  assert.throws(() => parseOwnFamily({ ...page, enabled: false }, 'c', 'p'));
  assert.throws(() =>
    parseOwnFamily({ ...page, items: [item, item] }, 'c', 'p')
  );
  assert.throws(() =>
    parseOwnFamily(
      { ...page, nextCursor: { id: 'other', createdAt: 100 } },
      'c',
      'p'
    )
  );
  assert.throws(() =>
    parseOwnFamily(
      { ...page, items: [{ ...item, birthDate: '2016-02-30' }] },
      'c',
      'p'
    )
  );
});
test('family panel is collapsed by default and has labels in eight languages', () => {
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
      const words = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
      for (const key of [
        'description',
        'selfShow',
        'selfHide',
        'selfIntro',
        'selfBirthDate',
      ])
        assert.ok(words['hr.family.' + key]);
      const client = new QueryClient();
      const html = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <EmployeeFamilyPanel
            companyId="c"
            userId="u"
            personId="p"
            sessionId="s"
          />
        </QueryClientProvider>
      );
      assert.ok(html.includes(words['hr.family.selfShow']));
      assert.ok(!html.includes('Synthetic'));
      assert.equal(client.getQueryCache().findAll().length, 1);
      client.clear();
    }
  } finally {
    overwriteGetLocale(original);
  }
});
