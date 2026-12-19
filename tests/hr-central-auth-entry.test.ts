import assert from 'node:assert/strict';
import test from 'node:test';

import {
  centralAuthEntryUrl,
  type CentralAuthPath,
} from '../src/blocks/hr/employee-sign-in/central-auth-entry';

test('central auth entries preserve only the configured HTTPS origin and fixed path', () => {
  for (const path of ['/sign-in', '/forgot-password'] as const) {
    const result = centralAuthEntryUrl(
      'https://central.example:8443/old/path?email=synthetic&token=synthetic&redirect=https://untrusted.invalid#secret',
      path
    );
    assert.equal(result, `https://central.example:8443${path}`);
    const url = new URL(result!);
    assert.equal(url.search, '');
    assert.equal(url.hash, '');
  }
});

test('HTTP is limited to exact loopback development hosts', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]'])
    assert.equal(
      centralAuthEntryUrl(`http://${host}:3108/base`, '/sign-in'),
      `http://${host}:3108/sign-in`
    );
  for (const host of ['central.example', 'localhost.evil.example', '127.0.0.2'])
    assert.equal(centralAuthEntryUrl(`http://${host}`, '/sign-in'), null);
});

test('malformed URLs and executable or non-web schemes never produce a link', () => {
  for (const value of [
    '',
    '/relative',
    '//central.example',
    'javascript:alert(1)',
    'data:text/html,hi',
    'file:///tmp/test',
    'ftp://central.example',
  ])
    assert.equal(centralAuthEntryUrl(value, '/sign-in'), null);
});

test('configured URL credentials are rejected', () => {
  for (const value of [
    'https://user@central.example',
    'https://user:password@central.example',
    'https://:password@central.example',
  ])
    assert.equal(centralAuthEntryUrl(value, '/sign-in'), null);
});

test('runtime callers cannot inject a path, callback, query or alternate origin', () => {
  for (const path of [
    '/settings',
    '/sign-up',
    '//untrusted.invalid',
    '/sign-in?token=synthetic',
    '/sign-in#secret',
    'https://untrusted.invalid',
    '/\\untrusted.invalid',
  ])
    assert.equal(
      centralAuthEntryUrl('https://central.example', path as CentralAuthPath),
      null
    );
});

test('all eight exact supported locales preserve the configured origin across both auth paths', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    for (const path of ['/sign-in', '/forgot-password'] as const) {
      const result = centralAuthEntryUrl(
        'https://central.example:8443/old/path?email=synthetic&token=synthetic&callbackUrl=%2Fhr#secret',
        path,
        locale
      );
      assert.equal(
        result,
        `https://central.example:8443${locale === 'en' ? '' : '/' + locale}${path}`
      );
      const url = new URL(result!);
      assert.equal(url.search, '');
      assert.equal(url.hash, '');
      assert.equal(url.username, '');
      assert.equal(url.password, '');
    }
  }
  assert.equal(
    centralAuthEntryUrl('http://127.0.0.1:3108/zh', '/sign-in', 'ta'),
    'http://127.0.0.1:3108/ta/sign-in'
  );
});

test('unsupported or injected locale values cannot add paths, query values or alternate origins', () => {
  for (const locale of [
    '',
    'EN',
    'en-SG',
    'zh-CN',
    'fr',
    ' zh',
    'zh ',
    '/zh',
    '../en',
    'zh/../sign-up',
    '//untrusted.invalid',
    'https://untrusted.invalid',
    'zh?token=synthetic',
    'zh#secret',
    'zh%2Fsign-in',
    'zh\\sign-in',
    null,
    7,
    {},
    true,
  ]) {
    for (const path of ['/sign-in', '/forgot-password'] as const)
      assert.equal(
        centralAuthEntryUrl('https://central.example', path, locale as string),
        null
      );
  }
});
