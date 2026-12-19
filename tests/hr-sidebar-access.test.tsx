import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router';
import { renderToStaticMarkup } from 'react-dom/server';

import { ExpiryList } from '../src/blocks/hr/expiry-list';
import { ForemanNavigation } from '../src/blocks/hr/foreman-navigation';
import { ROLE_PERMISSIONS } from '../src/config/hr/permissions';
import { Link } from '../src/core/i18n/navigation';
import {
  deLocalizeUrl,
  localizeUrl,
  overwriteGetLocale,
} from '../src/paraglide/runtime.js';

overwriteGetLocale(() => 'zh');
const router = createRouter({
  routeTree: createRootRoute(),
  history: createMemoryHistory({ initialEntries: ['/zh/hr'] }),
  rewrite: {
    input: ({ url }) => deLocalizeUrl(url),
    output: ({ url }) => localizeUrl(url),
  },
});
await router.load();

test('HR links retain the locale, company and localized sign-in destination', () => {
  const html = renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <Link href="/hr-claims?companyId=demo" />
      <Link href="/hr/bank-exports?companyId=demo" />
      <Link href="/sign-in?callbackUrl=%2Fhr%2Fsetup%3FcompanyId%3Ddemo" />
    </RouterContextProvider>
  );
  assert.ok(html.includes('/zh/hr-claims?companyId=demo'));
  assert.ok(html.includes('/zh/hr/bank-exports?companyId=demo'));
  assert.ok(
    html.includes(
      '/zh/sign-in?callbackUrl=%2Fzh%2Fhr%2Fsetup%3FcompanyId%3Ddemo'
    )
  );
});

test('foreman shortcuts use the same self-service access as the sidebar', () => {
  const render = (personId: string | null) =>
    renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <ForemanNavigation
          companyId="demo"
          permissions={ROLE_PERMISSIONS.foreman}
          personId={personId}
        />
      </RouterContextProvider>
    );
  const unbound = render(null);
  assert.ok(unbound.includes('/zh/hr-time-batches?companyId=demo'));
  const bound = render('worker');
  for (const path of ['/hr-leave-entitlements', '/hr-holiday-observances']) {
    assert.equal(unbound.includes(path), false);
    assert.equal(bound.includes(path), true);
  }
});

test('compact reminders only offer navigation when the viewer can open the list', () => {
  const render = (onViewAll?: () => void) =>
    renderToStaticMarkup(
      <ExpiryList
        compact
        rows={[]}
        people={[]}
        today="2026-12-06"
        onPerson={() => {}}
        onSource={() => {}}
        onViewAll={onViewAll}
      />
    );
  assert.doesNotMatch(render(), /查看全部提醒/);
  assert.match(
    render(() => {}),
    /查看全部提醒/
  );
});
