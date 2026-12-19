import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { PendingSourcesNotice } from '../src/blocks/hr/payroll-settlement/pending-sources-notice';
import { overwriteGetLocale } from '../src/paraglide/runtime.js';

const text = (value: any) =>
  renderToStaticMarkup(
    <PendingSourcesNotice
      companyId="tenant & 1"
      personId="p1"
      startOn="2026-10-15"
      endOn="2026-11-14"
      value={value}
    />
  ).replace(/<[^>]*>/g, '');
test('payroll advisory renders scoped warnings in all languages and never substitutes zero for unavailable', async () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const messages = JSON.parse(
      await readFile(`messages/${locale}.json`, 'utf8')
    );
    overwriteGetLocale(() => locale as any);
    const html = text({ visiblePendingLeave: 7, submittedClaimsInMonths: 11 });
    for (const key of [
      'pendingSourcesHelp',
      'visiblePendingLeave',
      'submittedClaimsInMonths',
      'pendingSourceUnavailable',
      'pendingSourceNavigationHelp',
      'openLeaveWorkspace',
      'openClaimsWorkspace',
    ])
      assert.ok(messages[`hr.payrollSettlement.${key}`], `${locale}:${key}`);
    for (const key of [
      'pendingSourcesHelp',
      'visiblePendingLeave',
      'submittedClaimsInMonths',
      'pendingSourceNavigationHelp',
      'openLeaveWorkspace',
      'openClaimsWorkspace',
    ])
      assert.ok(
        html.includes(messages[`hr.payrollSettlement.${key}`]),
        `${locale}:${key}`
      );
    assert.ok(html.includes('7') && html.includes('11'));
    const unknown = text(undefined);
    assert.equal(
      unknown.split(messages['hr.payrollSettlement.pendingSourceUnavailable'])
        .length - 1,
      2,
      locale
    );
    const bad = text({
      visiblePendingLeave: -1,
      submittedClaimsInMonths: null,
    });
    assert.equal(
      bad.split(messages['hr.payrollSettlement.pendingSourceUnavailable'])
        .length - 1,
      2,
      locale
    );
  }
  overwriteGetLocale(() => 'en');
});

test('workspace links preserve the selected company and open safely in a new tab', () => {
  overwriteGetLocale(() => 'zh');
  const html = renderToStaticMarkup(
    <PendingSourcesNotice
      companyId="tenant & 1"
      personId="p1"
      startOn="2026-10-15"
      endOn="2026-11-14"
      value={null}
    />
  );
  const links = [...html.matchAll(/<a\b[^>]*>/g)].map((match) => match[0]);
  assert.equal(links.length, 2);
  for (const link of links) {
    assert.match(link, /target="_blank"/);
    assert.match(link, /rel="noopener noreferrer"/);
    assert.match(link, /companyId=tenant%20%26%201/);
    assert.match(link, /\/zh\/hr-/);
  }
  assert.match(links[0]!, /hr-leave/);
  assert.match(links[0]!, /scope=review/);
  assert.match(links[1]!, /hr-claims/);
  assert.match(links[1]!, /view=pending/);
  assert.match(links[1]!, /personId=p1/);
  assert.match(links[1]!, /startMonth=2026-10/);
  assert.match(links[1]!, /endMonth=2026-11/);
  overwriteGetLocale(() => 'en');
});
