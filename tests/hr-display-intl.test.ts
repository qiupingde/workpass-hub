import assert from 'node:assert/strict';
import { test } from 'node:test';

import { intlLocale, supportedLocales } from '../src/config/locale';
import {
  displayDateString,
  displayDateTime,
  displayDateTimeFormat,
  displayNumber,
  displayNumberFormat,
  displayTimeString,
} from '../src/lib/display-intl';
import {
  hrCalendarDate,
  hrCalendarDates,
  hrCalendarMonth,
  hrCalendarRange,
  hrPayrollPeriod,
  hrRecordTime,
} from '../src/lib/hr-date-display';

const locale = intlLocale('my');
const recordTime = Date.parse('2026-10-29T00:15:00Z');
const NativeDateTimeFormat = Intl.DateTimeFormat;
const NativeNumberFormat = Intl.NumberFormat;

// Model a browser with zh-SG as its default and no Burmese locale data.
// The real browser's ICU coverage remains a separate release-gate check.
function withoutMyanmar(
  dateMissing: boolean,
  numberMissing: boolean,
  run: () => void
) {
  function missing<
    T extends typeof Intl.DateTimeFormat | typeof Intl.NumberFormat,
  >(ctor: T): T {
    return new Proxy(ctor, {
      construct(target, args) {
        const requested = Array.isArray(args[0]) ? args[0] : [args[0]];
        const noLocale =
          args[0] === undefined ||
          requested.some((v) => /^my(?:-|$)/i.test(String(v)));
        return Reflect.construct(target, [
          noLocale ? 'zh-SG' : args[0],
          args[1],
        ]);
      },
      get(target, key, receiver) {
        if (key === 'supportedLocalesOf')
          return (locales: string | string[]) => {
            const requested = Array.isArray(locales) ? locales : [locales];
            return Reflect.apply(target.supportedLocalesOf, target, [
              requested.filter((v) => !/^my(?:-|$)/i.test(v)),
            ]);
          };
        return Reflect.get(target, key, receiver);
      },
    });
  }
  try {
    if (dateMissing) Intl.DateTimeFormat = missing(NativeDateTimeFormat);
    if (numberMissing) Intl.NumberFormat = missing(NativeNumberFormat);
    if (dateMissing) {
      assert.deepEqual(Intl.DateTimeFormat.supportedLocalesOf(locale), []);
      assert.match(new Intl.DateTimeFormat(locale).format(recordTime), /2026/);
      assert.equal(
        new Intl.DateTimeFormat(locale).resolvedOptions().locale,
        'zh-SG'
      );
    }
    if (numberMissing)
      assert.equal(
        new Intl.NumberFormat(locale).resolvedOptions().locale,
        'zh-SG'
      );
    const beforeDate = Intl.DateTimeFormat,
      beforeNumber = Intl.NumberFormat;
    run();
    assert.equal(
      Intl.DateTimeFormat,
      beforeDate,
      'display formatter must not overwrite global DateTimeFormat'
    );
    assert.equal(
      Intl.NumberFormat,
      beforeNumber,
      'display formatter must not overwrite global NumberFormat'
    );
  } finally {
    Intl.DateTimeFormat = NativeDateTimeFormat;
    Intl.NumberFormat = NativeNumberFormat;
  }
}

const actualDisplayOutputs = () => ({
  date: hrCalendarDate('2024-02-29', 'my'),
  month: hrCalendarMonth('2026-06', 'my'),
  range: hrCalendarRange('2026-06-01', '2026-06-30', 'my'),
  crossYear: hrCalendarRange('2026-12-29', '2027-01-04', 'my'),
  record: hrRecordTime(recordTime, 'Asia/Singapore', 'my'),
  money: displayNumberFormat(locale, {
    style: 'currency',
    currency: 'SGD',
  }).format(100000 / 100),
  negative: displayNumberFormat(locale, {
    style: 'currency',
    currency: 'SGD',
  }).format(-12345 / 100),
  decimal: displayNumber(12345.67, locale, { maximumFractionDigits: 2 }),
});

test('Burmese payroll displays have fixed CLDR output independent of native locale support', () => {
  const expected = {
    date: '၂၀၂၄ ဖေဖော်ဝါရီ ၂၉',
    month: '၂၀၂၆ ဇွန်',
    range: '၂၀၂၆ ဇွန် ၁ – ၃၀',
    crossYear: '၂၀၂၆ ဒီဇင်ဘာ ၂၉\u2009–\u2009၂၀၂၇ ဇန်နဝါရီ ၄',
    record: '၂၀၂၆ အောက် ၂၉ ၀၈:၁၅',
    money: '၁,၀၀၀.၀၀\u00a0SGD',
    negative: '-၁၂၃.၄၅\u00a0SGD',
    decimal: '၁၂,၃၄၅.၆၇',
  };
  assert.deepEqual(actualDisplayOutputs(), expected);
  for (const [dateMissing, numberMissing] of [
    [true, false],
    [false, true],
    [true, true],
  ]) {
    withoutMyanmar(dateMissing, numberMissing, () => {
      assert.deepEqual(actualDisplayOutputs(), expected);
      const resolvedDate = displayDateTimeFormat(locale).resolvedOptions();
      const resolvedNumber = displayNumberFormat(locale).resolvedOptions();
      assert.equal(resolvedDate.locale, 'my-MM');
      assert.equal(resolvedDate.calendar, 'gregory');
      assert.equal(resolvedDate.numberingSystem, 'mymr');
      assert.equal(resolvedNumber.locale, 'my-MM');
      assert.equal(resolvedNumber.numberingSystem, 'mymr');
    });
  }
});

test('fixed Burmese date fields preserve business zones, DST, leap days and original ISO inputs', () => {
  withoutMyanmar(true, true, () => {
    const original = Object.freeze(['2024-02-29', '2026-12-31', '2027-01-01']);
    assert.equal(
      hrCalendarDates(original, 'my'),
      '၂၀၂၄ ဖေဖော်ဝါရီ ၂၉ · ၂၀၂၆ ဒီဇင်ဘာ ၃၁ · ၂၀၂၇ ဇန်နဝါရီ ၁'
    );
    assert.deepEqual(original, ['2024-02-29', '2026-12-31', '2027-01-01']);
    assert.equal(
      hrRecordTime(
        Date.parse('2026-03-08T06:59:00Z'),
        'America/New_York',
        'my'
      ),
      '၂၀၂၆ မတ် ၈ ၀၁:၅၉'
    );
    assert.equal(
      hrRecordTime(
        Date.parse('2026-03-08T07:01:00Z'),
        'America/New_York',
        'my'
      ),
      '၂၀၂၆ မတ် ၈ ၀၃:၀၁'
    );
    assert.equal(
      hrRecordTime(Date.parse('2026-10-28T16:00:00Z'), 'Asia/Singapore', 'my'),
      '၂၀၂၆ အောက် ၂၉ ၀၀:၀၀'
    );
    assert.equal(
      hrRecordTime(recordTime, 'Pacific/Kiritimati', 'my'),
      '၂၀၂၆ အောက် ၂၉ ၁၄:၁၅'
    );
    assert.equal(
      hrRecordTime(recordTime, 'America/Los_Angeles', 'my'),
      '၂၀၂၆ အောက် ၂၈ ၁၇:၁၅'
    );
    assert.equal(recordTime, Date.parse('2026-10-29T00:15:00Z'));
    assert.equal(
      hrPayrollPeriod('2024-02-01', '2024-02-29', 'my'),
      '၂၀၂၄ ဖေဖော်ဝါရီ'
    );
    assert.equal(
      hrPayrollPeriod('2024-02-02', '2024-02-29', 'my'),
      '၂၀၂၄ ဖေဖော်ဝါရီ ၂ – ၂၉'
    );
    for (const invalid of ['2026-02-29', '2026-04-31', 'not-a-date'])
      assert.equal(hrCalendarDate(invalid, 'my', 'missing'), 'missing');
    assert.equal(
      hrCalendarRange('2026-06-02', '2026-06-01', 'my', 'missing'),
      'missing'
    );
    assert.equal(
      hrRecordTime(recordTime, 'invalid/zone', 'my', 'missing'),
      'missing'
    );
  });
});

test('Burmese amount display keeps signed cents and native decimal/minor-unit precision', () => {
  withoutMyanmar(false, true, () => {
    const cents = Object.freeze([0, 1, -1, 100000, -12345, 1234567890]);
    const money = displayNumberFormat(locale, {
      style: 'currency',
      currency: 'SGD',
    });
    assert.deepEqual(
      cents.map((n) => money.format(n / 100)),
      [
        '၀.၀၀\u00a0SGD',
        '၀.၀၁\u00a0SGD',
        '-၀.၀၁\u00a0SGD',
        '၁,၀၀၀.၀၀\u00a0SGD',
        '-၁၂၃.၄၅\u00a0SGD',
        '၁၂,၃၄၅,၆၇၈.၉၀\u00a0SGD',
      ]
    );
    assert.deepEqual(cents, [0, 1, -1, 100000, -12345, 1234567890]);
    assert.equal(
      displayNumberFormat(locale, {
        style: 'currency',
        currency: 'JPY',
      }).resolvedOptions().maximumFractionDigits,
      0
    );
    assert.equal(
      displayNumberFormat(locale, {
        style: 'currency',
        currency: 'JPY',
      }).format(1234),
      '၁,၂၃၄\u00a0JP¥'
    );
    assert.equal(
      displayNumberFormat(locale, {
        style: 'currency',
        currency: 'BHD',
      }).resolvedOptions().maximumFractionDigits,
      3
    );
    assert.equal(
      displayNumber(1.26, locale, { maximumFractionDigits: 1 }),
      '၁.၃'
    );
    assert.equal(displayNumber(NaN, locale), 'ဂဏန်းမဟုတ်သော');
    assert.equal(
      displayNumberFormat(locale, {
        useGrouping: false,
        minimumIntegerDigits: 2,
      }).format(8),
      '၀၈'
    );
  });
});

test('all other application locales and machine ISO formatting retain native behavior', () => {
  const dateOptions: Intl.DateTimeFormatOptions = {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  };
  const numberOptions: Intl.NumberFormatOptions = {
    style: 'currency',
    currency: 'SGD',
  };
  const machineOptions: Intl.DateTimeFormatOptions = {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  };
  const machineBefore = new NativeDateTimeFormat(
    'en-CA',
    machineOptions
  ).format(recordTime);
  withoutMyanmar(true, true, () => {
    for (const appLocale of supportedLocales.filter((v) => v !== 'my')) {
      const language = intlLocale(appLocale);
      assert.equal(
        displayDateTimeFormat(language, dateOptions).format(recordTime),
        new NativeDateTimeFormat(language, dateOptions).format(recordTime)
      );
      assert.equal(
        displayNumberFormat(language, numberOptions).format(-1234.56),
        new NativeNumberFormat(language, numberOptions).format(-1234.56)
      );
      assert.equal(
        displayDateTimeFormat(language).resolvedOptions().calendar,
        'gregory'
      );
    }
    assert.equal(
      new Intl.DateTimeFormat('en-CA', machineOptions).format(recordTime),
      machineBefore
    );
  });
});

test('generic date/time wrappers and unsupported Myanmar display modes are explicit', () => {
  const date = new Date(recordTime);
  const previousTimezone = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Singapore';
    assert.equal(displayDateTime(date, locale), '၂၉/၁၀/၂၀၂၆ ၀၈:၁၅:၀၀');
    assert.equal(displayDateTime(date, locale, {}), '၂၉/၁၀/၂၀၂၆ ၀၈:၁၅:၀၀');
    assert.equal(
      displayDateTime(date, locale, { timeZone: 'Asia/Singapore' }),
      '၂၉/၁၀/၂၀၂၆ ၀၈:၁၅:၀၀'
    );
    assert.equal(displayDateString(date, locale), '၂၉/၁၀/၂၀၂၆');
    assert.equal(displayTimeString(date, locale), '၀၈:၁၅:၀၀');
    assert.equal(
      displayDateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Singapore',
      }).format(date),
      '၂၀၂၆ အောက် ၂၉ ၈:၁၅'
    );
    assert.throws(
      () => displayDateTimeFormat(locale, { timeZoneName: 'long' }),
      /Unsupported Myanmar/
    );
    assert.throws(
      () => displayDateTimeFormat(locale, { calendar: 'buddhist' }),
      /Gregorian/
    );
    assert.throws(
      () => displayNumberFormat(locale, { notation: 'compact' }),
      /not bundled/
    );
    assert.throws(
      () => displayNumberFormat(locale, { style: 'unit', unit: 'meter' }),
      /Unsupported Myanmar/
    );
    assert.throws(
      () =>
        displayNumberFormat(locale, {
          style: 'currency',
          currency: 'SGD',
          currencySign: 'accounting',
        }),
      /not bundled/
    );
  } finally {
    if (previousTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimezone;
  }
});
