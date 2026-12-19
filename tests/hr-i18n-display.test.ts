import assert from 'node:assert/strict';
import { test } from 'node:test';

import { money as settlementMoney } from '../src/blocks/hr/payroll-settlement/common';
import { money as workspaceMoney } from '../src/blocks/hr/workspace/helpers';
import { intlLocale, supportedLocales } from '../src/config/locale';
import { formatDateTime } from '../src/lib/time';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('display timestamps use the selected application language and Gregorian calendar without mutating the timestamp', () => {
  const originalGetLocale = getLocale;
  const timestamp = new Date('2026-10-28T09:37:21Z');
  const originalMillis = timestamp.getTime();
  const displays = new Set<string>();
  try {
    for (const locale of supportedLocales) {
      overwriteGetLocale(() => locale);
      const expected = new Intl.DateTimeFormat(intlLocale(locale), {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
      const displayed = formatDateTime(timestamp);
      assert.equal(displayed, expected.format(timestamp), locale);
      assert.equal(expected.resolvedOptions().calendar, 'gregory', locale);
      assert.equal(timestamp.getTime(), originalMillis);
      assert.equal(timestamp.toISOString(), '2026-10-28T09:37:21.000Z');
      displays.add(displayed);
    }
    assert.ok(
      displays.size > 2,
      'Display must not always use the OS language.'
    );
    assert.equal(formatDateTime(null), '—');
    assert.equal(formatDateTime('not-a-date'), '—');
  } finally {
    overwriteGetLocale(originalGetLocale);
  }
});

// Map every decimal digit an app locale may render back to ASCII, independently
// of the formatters under test, so their real output can be compared.
const asciiDigits = new Map<string, string>();
for (const system of [
  'latn',
  'arab',
  'beng',
  'deva',
  'mymr',
  'tamldec',
  'thai',
])
  for (let n = 0; n < 10; n++)
    asciiDigits.set(
      new Intl.NumberFormat(`en-u-nu-${system}`).format(n),
      String(n)
    );
const ascii = (value: string) =>
  [...value]
    .map((character) => asciiDigits.get(character) ?? character)
    .join('');

test('app money formatters show the same two-decimal SGD value from cents in every language', () => {
  const originalGetLocale = getLocale;
  const formatters = {
    workspace: workspaceMoney,
    settlement: settlementMoney,
  };
  try {
    for (const locale of supportedLocales) {
      overwriteGetLocale(() => locale);
      for (const [name, money] of Object.entries(formatters)) {
        const label = `${name} ${locale}`;
        for (const [amountCents, expected] of [
          [123456789, '123456789'],
          [5, '005'],
          [100, '100'],
        ] as const) {
          const shown = ascii(money(amountCents));
          // Grouping differs by locale (for example Indian lakh grouping), but
          // the digits, two fraction digits and a decimal separator must not.
          assert.equal(shown.replace(/\D/g, ''), expected, label);
          assert.match(shown, /\d\D\d{2}(?!\d)\D*$/, label);
        }
        assert.match(money(100), /\$|SGD/, label);
      }
      if (locale === 'my')
        assert.match(workspaceMoney(123456789), /[\u1040-\u1049]/, locale);
    }
    assert.equal(ascii(workspaceMoney(null)).replace(/\D/g, ''), '000');
  } finally {
    overwriteGetLocale(originalGetLocale);
  }
});
