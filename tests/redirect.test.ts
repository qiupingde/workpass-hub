import assert from 'node:assert/strict';
import test from 'node:test';

import {
  currentPathWithQuery,
  isAllowedAppProtocolUrl,
  resolveAfterAuthUrl,
  safeInternalPath,
} from '../src/lib/redirect';
import {
  getLocale,
  getUrlOrigin,
  locales,
  localizeHref,
  overwriteGetLocale,
  overwriteGetUrlOrigin,
} from '../src/paraglide/runtime.js';

const origin = 'https://central.example:8443';

function withBrowser(path: string, check: () => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: new URL(path, origin) },
  });
  try {
    check();
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
}

test('internal paths are normalized without losing query, fragment or encoded route data', () => {
  withBrowser('/sign-in', () => {
    for (const [input, expected] of [
      ['/hr?companyId=demo#payroll', '/hr?companyId=demo#payroll'],
      ['/a/../settings?tab=profile#name', '/settings?tab=profile#name'],
      [
        '/files/a%2Fb?note=line%0Abreak#details',
        '/files/a%2Fb?note=line%0Abreak#details',
      ],
      [
        '/hr?next=https://other.invalid/path',
        '/hr?next=https://other.invalid/path',
      ],
      ['settings?tab=billing#balance', '/settings?tab=billing#balance'],
      [
        `${origin}/zh/hr?companyId=demo#payroll`,
        '/zh/hr?companyId=demo#payroll',
      ],
    ])
      assert.equal(safeInternalPath(input), expected, input);
  });
});

test('external, protocol-relative, control and backslash targets are rejected', () => {
  withBrowser('/sign-in', () => {
    for (const input of [
      'https://attacker.invalid/hr',
      'https://central.example/hr',
      'http://central.example:8443/hr',
      '//attacker.invalid/hr',
      `//central.example:8443/hr`,
      '/\\attacker.invalid',
      '\\attacker.invalid',
      '/a\\..\\\\attacker.invalid',
      '/safe\n/../settings',
      '/safe\t/settings',
      '/settings\u0000',
      '/settings\u007f',
      '/%5cattacker.invalid',
      '/%0asettings',
      '/malformed%zz',
      'javascript:alert(1)',
      'data:text/html,example',
    ])
      assert.equal(safeInternalPath(input), null, JSON.stringify(input));
  });
});

test('dot segments and locale removal cannot create an authority path', () => {
  withBrowser('/sign-in', () => {
    for (const input of [
      '/a/..//attacker.invalid',
      '/a/%2e%2e//attacker.invalid',
      '/a/.%2E//attacker.invalid',
      '/zh/ta//attacker.invalid',
      `${origin}/a/..//attacker.invalid`,
      ...locales.flatMap((locale) => [
        `/${locale}//attacker.invalid`,
        `/${locale}/a/..//attacker.invalid`,
        `/${locale.toUpperCase()}//attacker.invalid`,
        `/${locale}//central.example:8443/settings`,
      ]),
    ])
      assert.equal(safeInternalPath(input), null, input);
  });
});

test('auth loops are blocked for all eight locales and router case variants', () => {
  withBrowser('/sign-in', () => {
    for (const name of [
      'sign-in',
      'sign-up',
      'verify-email',
      'forgot-password',
      'reset-password',
      'auth-callback',
    ]) {
      for (const prefix of ['', ...locales.map((locale) => `/${locale}`)]) {
        for (const input of [
          `${prefix}/${name}`,
          `${prefix}/${name}/?callbackUrl=%2Fhr#next`,
          `${prefix.toUpperCase()}/${name.toUpperCase()}`,
          `${prefix}/a/../${name}`,
          `${prefix}/ta/${name}`,
          `${origin}${prefix}/${name}`,
          `${prefix}/%${name.charCodeAt(0).toString(16)}${name.slice(1)}`,
        ])
          assert.equal(safeInternalPath(input), null, input);
      }
    }
    assert.equal(
      safeInternalPath('/sign-in-help?next=/sign-in'),
      '/sign-in-help?next=/sign-in'
    );
  });
});

test('SSR accepts only rooted internal paths against its reserved fallback origin', () => {
  assert.equal(typeof window, 'undefined');
  assert.equal(
    safeInternalPath('/a/../hr?companyId=demo#payroll'),
    '/hr?companyId=demo#payroll'
  );
  for (const input of [
    `${origin}/hr`,
    'https://redirect.invalid/hr',
    'hr',
    '?tab=profile',
    '//attacker.invalid',
    '/a/..//attacker.invalid',
    '/zh//attacker.invalid',
    '/TA/SIGN-IN',
  ])
    assert.equal(safeInternalPath(input), null, input);
  assert.equal(currentPathWithQuery('/fallback'), '/fallback');
});

test('actual generated localization keeps accepted and fallback redirects same-origin in every locale', () => {
  const originalGetLocale = getLocale;
  const originalGetUrlOrigin = getUrlOrigin;
  try {
    overwriteGetUrlOrigin(() => origin);
    withBrowser('/sign-in', () => {
      for (const locale of locales) {
        overwriteGetLocale(() => locale);
        const malicious = [
          '/a/..//attacker.invalid',
          '/a/%2e%2e//attacker.invalid',
          ...locales.map((prefix) => `/${prefix}//attacker.invalid`),
        ];
        for (const input of malicious) {
          const resolved = resolveAfterAuthUrl({
            callbackUrl: input,
            redirect: input,
            fallback: '/hr?companyId=demo',
          });
          assert.equal(resolved, '/hr?companyId=demo', input);
          assert.equal(
            new URL(localizeHref(resolved), origin).origin,
            origin,
            `${locale}: ${input}`
          );
        }
        for (const input of [
          '/hr?companyId=demo#payroll',
          '/a/../settings?tab=profile#name',
          ...locales.map((prefix) => `/${prefix}/hr?companyId=demo#payroll`),
        ]) {
          const resolved = safeInternalPath(input);
          assert.ok(resolved, input);
          const destination = new URL(localizeHref(resolved), origin);
          assert.equal(destination.origin, origin, `${locale}: ${input}`);
          assert.equal(destination.search, new URL(input, origin).search);
          assert.equal(destination.hash, new URL(input, origin).hash);
        }
      }
    });
  } finally {
    overwriteGetLocale(originalGetLocale);
    overwriteGetUrlOrigin(originalGetUrlOrigin);
  }
});

test('allowed app-protocol detours and current localized path behavior are preserved', () => {
  const target = 'workpass://auth/callback?state=demo';
  assert.equal(isAllowedAppProtocolUrl(target, 'workpass, workpass-dev'), true);
  assert.equal(isAllowedAppProtocolUrl(target, 'other-app'), false);
  assert.equal(
    isAllowedAppProtocolUrl('javascript:alert(1)', 'javascript'),
    false
  );
  assert.equal(
    resolveAfterAuthUrl({ redirect: target, callbackUrl: '/hr' }),
    `/auth-callback?redirect=${encodeURIComponent(target)}`
  );
  withBrowser('/ta/hr?companyId=demo#payroll', () => {
    assert.equal(currentPathWithQuery('/fallback'), '/hr?companyId=demo');
    assert.equal(
      resolveAfterAuthUrl({ callbackUrl: '/settings', redirect: '/hr' }),
      '/settings'
    );
  });
});
