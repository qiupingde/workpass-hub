import assert from 'node:assert/strict';
import { test } from 'node:test';

import { intlLocale, supportedLocales } from '../src/config/locale';
import {
  hrCalendarDate,
  hrCalendarDates,
  hrCalendarMonth,
  hrCalendarRange,
  hrPayrollPeriod,
  hrRecordTime,
} from '../src/lib/hr-date-display';

test('date-only payroll values stay on the same Gregorian day across locales and device timezones', () => {
  const previousTimezone = process.env.TZ;
  try {
    for (const timezone of [
      'America/Los_Angeles',
      'Pacific/Kiritimati',
      'Asia/Singapore',
    ]) {
      process.env.TZ = timezone;
      for (const locale of supportedLocales) {
        for (const iso of ['2024-02-29', '2026-12-31', '2027-01-01']) {
          const formatter = new Intl.DateTimeFormat(intlLocale(locale), {
            timeZone: 'UTC',
            year: 'numeric',
            month: 'long',
            day: 'numeric',
          });
          assert.equal(formatter.resolvedOptions().calendar, 'gregory');
          assert.equal(
            hrCalendarDate(iso, locale),
            formatter.format(new Date(iso + 'T00:00:00Z'))
          );
        }
      }
    }
  } finally {
    if (previousTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimezone;
  }
});

test('only full months collapse to a month heading; partial and cross-year boundaries remain explicit', () => {
  for (const locale of supportedLocales) {
    assert.equal(
      hrPayrollPeriod('2024-02-01', '2024-02-29', locale),
      hrCalendarMonth('2024-02', locale)
    );
    assert.equal(
      hrPayrollPeriod('2026-10-01', '2026-10-31', locale),
      hrCalendarMonth('2026-10', locale)
    );
    assert.equal(
      hrPayrollPeriod('2026-10-01', '2026-10-30', locale),
      hrCalendarRange('2026-10-01', '2026-10-30', locale)
    );
    assert.equal(
      hrCalendarRange('2026-10-28', '2026-10-28', locale),
      hrCalendarDate('2026-10-28', locale)
    );
  }
  const crossed = hrPayrollPeriod('2026-12-29', '2027-01-04', 'en');
  assert.match(crossed, /2026/);
  assert.match(crossed, /2027/);
  assert.match(crossed, /29/);
  assert.match(crossed, /4/);
  assert.match(hrCalendarMonth('2026-10', 'th'), /2026/);
  assert.doesNotMatch(hrCalendarMonth('2026-10', 'th'), /2569/);
});

test('invalid, absent and reversed dates are explicit missing values, never normalized or Invalid Date', () => {
  for (const value of [
    null,
    undefined,
    '',
    '2026-02-29',
    '2026-13-01',
    '2026-04-31',
    '2026-10-28T00:00:00Z',
  ]) {
    assert.equal(hrCalendarDate(value, 'en', 'missing'), 'missing');
  }
  assert.equal(hrCalendarMonth('2026-00', 'en', 'missing'), 'missing');
  assert.equal(
    hrCalendarRange('2027-01-01', '2026-12-31', 'en', 'missing'),
    'missing'
  );
  assert.equal(
    hrRecordTime(null, 'Asia/Singapore', 'en', 'missing'),
    'missing'
  );
  assert.equal(hrRecordTime(NaN, 'Asia/Singapore', 'en', 'missing'), 'missing');
  assert.equal(hrRecordTime(0, 'Invalid/Zone', 'en', 'missing'), 'missing');
});

test('record timestamps use their business timezone with a complete date and minute precision', () => {
  const instant = Date.parse('2026-12-31T18:30:20.123Z');
  for (const locale of supportedLocales) {
    for (const timeZone of ['Asia/Singapore', 'America/New_York']) {
      const expected = new Intl.DateTimeFormat(intlLocale(locale), {
        timeZone,
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(instant);
      assert.equal(hrRecordTime(instant, timeZone, locale), expected);
      assert.doesNotMatch(
        hrRecordTime(instant, timeZone, locale),
        /T\d{2}:|\.123|Invalid Date/
      );
    }
  }
  assert.equal(instant, Date.parse('2026-12-31T18:30:20.123Z'));
});

test('sparse source dates remain separate and the source list is not changed', () => {
  const values = Object.freeze(['2026-10-01', '2026-10-03', '2026-10-09']);
  for (const locale of supportedLocales) {
    assert.equal(
      hrCalendarDates(values, locale),
      values.map((v) => hrCalendarDate(v, locale)).join(' · ')
    );
  }
  assert.deepEqual(values, ['2026-10-01', '2026-10-03', '2026-10-09']);
  assert.equal(hrCalendarDates([], 'en', 'missing'), 'missing');
});
