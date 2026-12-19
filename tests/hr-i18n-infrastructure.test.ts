import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { leaveHalfLabelKey } from '../src/config/hr/leave-management';
import {
  intlLocale,
  isAppLocale,
  localeNames,
  supportedLocales,
} from '../src/config/locale';
import { localeUrlPatterns } from '../src/core/i18n/url-patterns';
import { BankExportValidationError } from '../src/modules/hr/bank-export/formats/validation';
import {
  deLocalizeUrl,
  locales,
  localizeUrl,
} from '../src/paraglide/runtime.js';
import { bankExportErrorResponse } from '../src/server/hr/bank-export-errors';
import {
  genericHrError,
  hrRequestLocale,
  localizeHrError,
  localizeOnboardingIssue,
} from '../src/server/hr/error-localization';
import { errorResponse, HttpError } from '../src/server/hr/http';
import { localizeEntitlementResult } from '../src/server/hr/leave-entitlement-errors';
import { hrDictionary, hrTextKey } from '../src/server/hr/localized-text';

const request = (locale: string, extra: HeadersInit = {}) =>
  new Request('https://workpass.example/api/hr/command', {
    headers: { 'X-HR-Locale': locale, ...extra },
  });

test('face shift evidence upgrade error is localized in every supported language', () => {
  const message =
    'This shift requires attendance location evidence. Update the app and start a new verification.';
  for (const locale of supportedLocales) {
    const translation = hrDictionary(locale)[hrTextKey(message)];
    assert.ok(translation?.trim(), locale);
    assert.equal(localizeHrError(new Error(message), locale), translation);
  }
});

test('roster policy draft controls have complete copy in every supported language', () => {
  assert.equal(leaveHalfLabelKey(undefined, 'am'), 'half.am');
  assert.equal(leaveHalfLabelKey(undefined, 'pm'), 'half.pm');
  assert.equal(leaveHalfLabelKey('roster', 'am'), 'rosterFirstHalf');
  assert.equal(leaveHalfLabelKey('roster', 'pm'), 'rosterSecondHalf');
  const keys = [
    'calculationMode',
    'rosterMode',
    'rosterModeHelp',
    'rosterClientUpgrade',
    'rosterClientReadUpgrade',
    'rosterHoliday',
    'rosterHolidayExclude',
    'rosterHolidayInclude',
    'rosterHalfDay',
    'rosterHalfDisabled',
    'rosterHalfPaidMinutes',
    'rosterRulesHelp',
    'rosterYear',
    'rosterYearUnselected',
    'rosterYearNatural',
    'rosterYearBusiness',
    'rosterYearHelp',
    'rosterFirstHalf',
    'rosterSecondHalf',
  ];
  for (const locale of supportedLocales) {
    const messages = JSON.parse(
      readFileSync(`messages/${locale}.json`, 'utf8')
    );
    for (const key of keys)
      assert.ok(
        typeof messages[`hr.leaveManagement.${key}`] === 'string' &&
          messages[`hr.leaveManagement.${key}`].trim().length > 0,
        `${locale}: ${key}`
      );
    assert.equal(
      localizeHrError(
        new Error(
          'This roster draft requires an updated configuration client.'
        ),
        locale
      ),
      messages['hr.leaveManagement.rosterClientUpgrade']
    );
    assert.equal(
      localizeHrError(
        new Error(
          'Roster leave policies cannot be published until the feature is enabled.'
        ),
        locale
      ),
      messages['hr.leaveManagement.rosterModeHelp']
    );
    assert.equal(
      localizeHrError(
        new Error('Update your client to view this leave request.'),
        locale
      ),
      messages['hr.leaveManagement.rosterClientReadUpgrade']
    );
    const androidDir = locale === 'en' ? 'values' : `values-${locale}`;
    const android = readFileSync(
      `mobile/android/app/src/main/res/${androidDir}/strings.xml`,
      'utf8'
    );
    assert.match(
      android,
      /<string name="leave_half_roster_first">[^<]+<\/string>/
    );
    assert.match(
      android,
      /<string name="leave_half_roster_second">[^<]+<\/string>/
    );
  }
});

test('all eight language declarations and generated runtime agree; display keeps the Gregorian business year', () => {
  const settings = JSON.parse(
    readFileSync('project.inlang/settings.json', 'utf8')
  );
  assert.deepEqual(settings.locales, supportedLocales);
  assert.deepEqual(
    locales,
    supportedLocales,
    'Compile Paraglide after catalog changes before testing the runtime.'
  );
  assert.deepEqual(Object.keys(localeNames), supportedLocales);
  for (const locale of supportedLocales) {
    assert.ok(isAppLocale(locale));
    assert.equal(
      new Intl.DateTimeFormat(intlLocale(locale)).resolvedOptions().calendar,
      'gregory'
    );
    assert.ok(localeNames[locale].length > 0);
  }
  for (const invalid of [
    'zh-CN',
    '../../my',
    'en_US',
    'constructor',
    '',
    undefined,
  ])
    assert.equal(isAppLocale(invalid), false);
  const thaiDate = new Intl.DateTimeFormat(intlLocale('th'), {
    year: 'numeric',
    timeZone: 'UTC',
  }).formatToParts(new Date('2026-10-28T00:00:00Z'));
  assert.equal(thaiDate.find((part) => part.type === 'year')?.value, '2026');
  assert.equal(
    new Intl.NumberFormat(intlLocale('th'), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(750),
    '750.00'
  );
});

test('localized page URLs round-trip with query/hash while every locale leaves API URLs unchanged', () => {
  assert.deepEqual(
    localeUrlPatterns[0].localized.map(([locale]) => locale),
    supportedLocales
  );
  for (const locale of supportedLocales) {
    for (const path of [
      '/',
      '/hr',
      '/hr-leave?companyId=demo&view=mine#details',
    ]) {
      const original = new URL(path, 'https://workpass.example');
      const localized = localizeUrl(original, { locale });
      assert.equal(
        localized.pathname,
        locale === 'en'
          ? original.pathname
          : `/${locale}${original.pathname === '/' ? '' : original.pathname}`
      );
      assert.equal(localized.search, original.search);
      assert.equal(localized.hash, original.hash);
      assert.equal(deLocalizeUrl(localized).href, original.href);
    }
    for (const path of [
      '/api/hr/mobile?companyId=demo',
      '/api/auth/sign-out',
    ]) {
      const url = new URL(path, 'https://workpass.example');
      assert.equal(localizeUrl(url, { locale }).href, url.href);
    }
  }
});

test('HR locale precedence is request-local and rejects unsupported tags or foreign referrers', async () => {
  await Promise.all(
    supportedLocales.map(async (locale) => {
      assert.equal(
        hrRequestLocale(request(locale, { cookie: 'PARAGLIDE_LOCALE=zh' })),
        locale
      );
      assert.equal(
        hrRequestLocale(
          request('unsupported', { cookie: `PARAGLIDE_LOCALE=${locale}` })
        ),
        locale
      );
      assert.equal(
        hrRequestLocale(
          request('unsupported', {
            referer: `https://workpass.example/${locale}/hr`,
          })
        ),
        locale
      );
      assert.equal(
        hrRequestLocale(
          request('unsupported', {
            referer: `https://attacker.example/${locale}/hr`,
          })
        ),
        'en'
      );
    })
  );
  assert.equal(
    hrRequestLocale(
      request('../../private', { cookie: 'PARAGLIDE_LOCALE=../th' })
    ),
    'en'
  );
  for (const referer of [
    'https://attacker.example/th/hr',
    'http://workpass.example/th/hr',
    'https://workpass.example:9443/th/hr',
  ]) {
    assert.equal(
      hrRequestLocale(
        request('unsupported', {
          referer,
          origin: 'https://workpass.example',
        })
      ),
      'en',
      'An Origin header must not make a foreign referrer trusted.'
    );
  }
  assert.equal(
    hrRequestLocale(
      request('unsupported', { origin: 'https://workpass.example/th' })
    ),
    'en',
    'Origin is not a source for selecting a language.'
  );
});

test('known errors and parameterized onboarding use each catalog; unknown diagnostics never become public text', () => {
  const known = 'Company, employee number or password is incorrect.';
  const template = '{field} is required before confirming.';
  for (const locale of supportedLocales) {
    const dictionary = hrDictionary(locale);
    assert.ok(dictionary[hrTextKey(known)]);
    assert.equal(
      localizeHrError(new Error(known), locale),
      dictionary[hrTextKey(known)]
    );
    if (locale !== 'en')
      assert.notEqual(localizeHrError(new Error(known), locale), known);
    const issue = localizeOnboardingIssue(
      {
        field: 'passportNumber',
        message: 'passportNumber is required before creating the person.',
      },
      locale
    );
    assert.equal(
      issue.message,
      dictionary[hrTextKey(template)].replace(
        '{field}',
        dictionary['hr.field.passportNumber']
      )
    );
    for (const unknown of [
      '__proto__',
      'constructor',
      'toString',
      'Failed query SELECT private_passport FROM hr_person',
      'ENOENT C:/private/secret.txt',
      '未知中文 / untrusted injected detail',
    ])
      assert.equal(
        localizeHrError(new Error(unknown), locale),
        genericHrError(locale)
      );
    const original = {
      blockers: ['unknown internal SECRET'],
      notes: 'My English note · 私人备注',
      description: 'manual_confirmation',
    };
    const result = localizeEntitlementResult(original, locale);
    assert.equal(result.notes, original.notes);
    assert.doesNotMatch(result.blockers[0], /SECRET|unknown internal/);
    assert.equal(original.description, 'manual_confirmation');
  }
});

test('common HR error envelopes expose the actual selected language while preserving failure status and reason codes', async () => {
  const cases: [number, string][] = [
    [400, 'Amount must be positive'],
    [401, 'Please sign in.'],
    [403, 'Cross-origin requests are not allowed.'],
    [429, 'Too many updates. Please retry in one minute.'],
  ];
  for (const locale of supportedLocales) {
    for (const [status, message] of cases) {
      const response = errorResponse(
        new HttpError(message, status),
        request(locale)
      );
      assert.equal(response.status, status, locale);
      assert.equal(response.headers.get('content-language'), locale);
      assert.match(response.headers.get('cache-control')!, /private.*no-store/);
      assert.deepEqual(await response.json(), {
        code: -1,
        message: hrDictionary(locale)[hrTextKey(message)],
      });
    }
    const message = 'Change your initial employee password before continuing.';
    const error = Object.assign(new HttpError(message, 403), {
      reasonCode: 'employee_password_change_required',
    });
    const response = errorResponse(error, request(locale));
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('content-language'), locale);
    assert.deepEqual(await response.json(), {
      code: -1,
      message: hrDictionary(locale)[hrTextKey(message)],
      reasonCode: 'employee_password_change_required',
    });
  }
});

test('bank errors retain status and language without exposing unknown typed or runtime detail', async () => {
  for (const locale of supportedLocales) {
    const response = bankExportErrorResponse(
      new BankExportValidationError([
        'employeeName: only printable ASCII is supported; text will not be transliterated',
        'secretAccount: DATABASE_PASSWORD=private-value',
      ]),
      request(locale)
    );
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('content-language'), locale);
    const body = await response.json();
    assert.equal(body.data.fieldErrors.length, 2);
    assert.doesNotMatch(
      JSON.stringify(body),
      /DATABASE_PASSWORD|private-value|secretAccount/
    );
    assert.ok(
      body.data.fieldErrors[0].includes(
        hrDictionary(locale)[
          hrTextKey(
            'only printable ASCII is supported; text will not be transliterated'
          )
        ]
      )
    );
  }
});

test('future advance cash rejection is translated in every supported locale', () => {
  const message =
    'Advance disbursement is dated in the future and cannot yet fund payroll.';
  for (const locale of supportedLocales) {
    const text = hrDictionary(locale)[hrTextKey(message)];
    assert.ok(text, locale);
    assert.equal(localizeHrError(new Error(message), locale), text, locale);
    if (locale !== 'en') assert.notEqual(text, message, locale);
  }
});
