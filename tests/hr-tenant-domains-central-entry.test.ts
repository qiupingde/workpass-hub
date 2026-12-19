import assert from 'node:assert/strict';
import { test } from 'node:test';

import { centralDomainSettingsUrl } from '../src/blocks/hr/tenant-domains/central-entry';
import { envConfigs } from '../src/config';
import { supportedLocales } from '../src/config/locale';

test('central recovery carries all eight locales without copying another host or sensitive URL state', () => {
  const previous = envConfigs.app_url;
  try {
    envConfigs.app_url =
      'https://central.example/old?token=discard&callbackURL=https://other.example#discard';
    for (const locale of supportedLocales) {
      const url = new URL(
        centralDomainSettingsUrl('synthetic-company', locale)!
      );
      assert.equal(url.origin, 'https://central.example');
      assert.equal(
        url.pathname,
        `${locale === 'en' ? '' : `/${locale}`}/hr/domains`
      );
      assert.deepEqual(
        [...url.searchParams],
        [['companyId', 'synthetic-company']]
      );
      assert.equal(url.hash, '');
    }
    for (const locale of [
      '//other.example',
      '../sign-up',
      'ta?token=x',
      'en/../../',
      '',
      null,
    ]) {
      const url = new URL(
        centralDomainSettingsUrl('id&token=not-a-token', locale)!
      );
      assert.equal(url.origin, 'https://central.example');
      assert.equal(url.pathname, '/hr/domains');
      assert.deepEqual(
        [...url.searchParams],
        [['companyId', 'id&token=not-a-token']]
      );
    }
  } finally {
    envConfigs.app_url = previous;
  }
});

test('central recovery rejects unsafe configured origins and preserves explicit loopback ports', () => {
  const previous = envConfigs.app_url;
  try {
    for (const operatorUrl of [
      'https://user:password@central.example',
      'http://central.example',
      'javascript:alert(1)',
      'data:text/plain,hello',
      '//central.example',
    ]) {
      envConfigs.app_url = operatorUrl;
      assert.equal(centralDomainSettingsUrl('synthetic-company', 'ta'), null);
    }
    envConfigs.app_url = 'http://127.0.0.1:3318/old?token=discard';
    assert.equal(
      centralDomainSettingsUrl(undefined, 'ta'),
      'http://127.0.0.1:3318/ta/hr/domains'
    );
  } finally {
    envConfigs.app_url = previous;
  }
});
