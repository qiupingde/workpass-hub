import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { RosterTenantSetting } from '../src/blocks/hr/leave-workspace/roster-tenant-setting';

test('roster setting starts disabled until an authorized server response is loaded', () => {
  const html = renderToStaticMarkup(
    <RosterTenantSetting companyId="synthetic" />
  );
  assert.match(html, /<select[^>]*disabled/);
  assert.doesNotMatch(html, /<button/);
});

test('roster setting has all supported locale messages', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    const messages = JSON.parse(
      readFileSync(`messages/${locale}.json`, 'utf8')
    );
    for (const key of [
      'title',
      'unavailable',
      'testHelp',
      'enabled',
      'disabled',
      'save',
      'testOnly',
    ])
      assert.ok(
        messages[`hr.leaveManagement.rosterSetting.${key}`],
        `${locale}: ${key}`
      );
  }
});
