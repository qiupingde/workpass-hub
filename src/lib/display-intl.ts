import myanmar from './locale-data/myanmar-cldr.json';

/** Display-only CLDR 48 adapter. Never replace global Intl: machine dates and
 * accounting retain their existing native formatters. Myanmar uses the same
 * data on server and client, including browsers whose ICU omits this locale.
 * Native English parts below are numeric/time-zone calculations, not UI text.
 */
const isMyanmar = (locale: string) => /^my(?:-|$)/i.test(locale);
const digits = (value: string) =>
  value.replace(/[0-9]/g, (digit) => myanmar.digits[Number(digit)]);
const dateKeys = new Set([
  'localeMatcher',
  'formatMatcher',
  'calendar',
  'numberingSystem',
  'timeZone',
  'year',
  'month',
  'day',
  'weekday',
  'era',
  'hour',
  'minute',
  'second',
  'hour12',
  'hourCycle',
  'dateStyle',
  'timeStyle',
]);
const numberKeys = new Set([
  'localeMatcher',
  'numberingSystem',
  'style',
  'currency',
  'currencyDisplay',
  'currencySign',
  'useGrouping',
  'minimumIntegerDigits',
  'minimumFractionDigits',
  'maximumFractionDigits',
  'minimumSignificantDigits',
  'maximumSignificantDigits',
  'signDisplay',
  'notation',
  'roundingMode',
  'roundingPriority',
  'roundingIncrement',
  'trailingZeroDisplay',
]);

function assertOptions(options: object, keys: Set<string>) {
  for (const key of Object.keys(options)) {
    if (!keys.has(key))
      throw new RangeError(`Unsupported Myanmar display option: ${key}`);
  }
}

type DateFormatter = Pick<
  Intl.DateTimeFormat,
  'format' | 'formatToParts' | 'formatRange' | 'resolvedOptions'
>;
type DateFields = Record<string, string>;
const widths: Record<string, number> = {
  numeric: 1,
  '2-digit': 2,
  short: 3,
  long: 4,
  narrow: 5,
};
const width = (value: string | undefined) => widths[value ?? 'numeric'] ?? 1;

/** The options used by product displays are deliberately bounded. Unsupported
 * locale-dependent modes fail explicitly instead of silently showing English.
 */
export function displayDateTimeFormat(
  locale: string,
  options: Intl.DateTimeFormatOptions = {}
): DateFormatter {
  if (!isMyanmar(locale)) return new Intl.DateTimeFormat(locale, options);
  assertOptions(options, dateKeys);
  if (options.calendar && options.calendar !== 'gregory')
    throw new RangeError('Myanmar displays require the Gregorian calendar');
  if (
    options.numberingSystem &&
    !['mymr', 'latn'].includes(options.numberingSystem)
  )
    throw new RangeError('Unsupported Myanmar display numbering system');
  if (options.timeStyle === 'long' || options.timeStyle === 'full')
    throw new RangeError('Myanmar long time-zone names are not bundled');

  // Validate native option combinations and time zones, without asking for my.
  const native = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
    ...options,
    calendar: 'gregory',
    numberingSystem: 'latn',
  });
  const o = { ...options };
  if (
    !o.dateStyle &&
    !o.timeStyle &&
    ![
      'year',
      'month',
      'day',
      'weekday',
      'era',
      'hour',
      'minute',
      'second',
    ].some((k) => o[k as keyof Intl.DateTimeFormatOptions] !== undefined)
  )
    Object.assign(o, { year: 'numeric', month: 'numeric', day: 'numeric' });
  const cycle =
    o.hour12 === true
      ? 'h12'
      : o.hour12 === false
        ? 'h23'
        : (o.hourCycle ?? 'h23');
  const hourToken = { h11: 'K', h12: 'h', h23: 'H', h24: 'k' }[cycle];
  const useMyanmarDigits = o.numberingSystem !== 'latn';
  const localDigits = (s: string) => (useMyanmarDigits ? digits(s) : s);
  const token = (letter: string, value: string | undefined) =>
    value ? letter.repeat(width(value)) : '';
  const y = token('y', o.year),
    m = token('M', o.month),
    d = token('d', o.day);
  let datePattern = '';
  if (o.dateStyle) datePattern = myanmar.dateFormats[o.dateStyle];
  else if (m && width(o.month) <= 2) {
    datePattern = d
      ? [d, m, y].filter(Boolean).join('/')
      : y
        ? `${y}-${m.padEnd(2, 'M')}`
        : m;
  } else datePattern = [y, m, d].filter(Boolean).join(' ');
  if (o.weekday)
    datePattern = [datePattern, 'E'.repeat(width(o.weekday))]
      .filter(Boolean)
      .join(' ');
  if (o.era)
    datePattern = ['G'.repeat(width(o.era)), datePattern]
      .filter(Boolean)
      .join(' ');
  let timePattern = '';
  if (o.timeStyle)
    timePattern =
      o.timeStyle === 'short' ? `${hourToken}:mm` : `${hourToken}:mm:ss`;
  else {
    const hour = o.hour
      ? hourToken.repeat(cycle === 'h23' || cycle === 'h24' ? 2 : width(o.hour))
      : '';
    timePattern = [hour, o.minute ? 'mm' : '', o.second ? 'ss' : '']
      .filter(Boolean)
      .join(':');
  }
  if (timePattern && (cycle === 'h11' || cycle === 'h12'))
    timePattern = `a ${timePattern}`;
  const pattern = [datePattern, timePattern].filter(Boolean).join(' ');
  const extractor = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
    timeZone: o.timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    era: 'short',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  });
  const fields = (value: number | Date = Date.now()): DateFields =>
    Object.fromEntries(
      extractor.formatToParts(value).map((p) => [p.type, p.value])
    );
  const render = (p: string, f: DateFields): Intl.DateTimeFormatPart[] => {
    const result: Intl.DateTimeFormatPart[] = [];
    const chunks = p.match(/([yMdEHhKkmsGaLc])\1*|[^yMdEHhKkmsGaLc]+/g) ?? [];
    for (const part of chunks) {
      const char = part[0],
        size = part.length;
      let type: Intl.DateTimeFormatPartTypes = 'literal',
        value = part;
      const numeric = (n: string | number) =>
        localDigits(String(n).padStart(size === 2 ? 2 : 1, '0'));
      if (char === 'y') {
        type = 'year';
        value = numeric(size === 2 ? Number(f.year) % 100 : f.year);
      } else if (char === 'M' || char === 'L') {
        type = 'month';
        value =
          size <= 2
            ? numeric(f.month)
            : (
                myanmar.months[
                  size === 3 ? 'abbreviated' : size === 4 ? 'wide' : 'narrow'
                ] as Record<string, string>
              )[f.month];
      } else if (char === 'd') {
        type = 'day';
        value = numeric(f.day);
      } else if (char === 'E' || char === 'c') {
        type = 'weekday';
        value = (
          myanmar.weekdays[
            size === 5 ? 'narrow' : size === 4 ? 'wide' : 'abbreviated'
          ] as Record<string, string>
        )[f.weekday.toLowerCase()];
      } else if ('HhKk'.includes(char)) {
        type = 'hour';
        const h = Number(f.hour);
        value = numeric(
          char === 'h'
            ? h % 12 || 12
            : char === 'K'
              ? h % 12
              : char === 'k'
                ? h || 24
                : h
        );
      } else if (char === 'm') {
        type = 'minute';
        value = numeric(f.minute);
      } else if (char === 's') {
        type = 'second';
        value = numeric(f.second);
      } else if (char === 'a') {
        type = 'dayPeriod';
        value = myanmar.dayPeriods[Number(f.hour) < 12 ? 'am' : 'pm'];
      } else if (char === 'G') {
        type = 'era';
        const eras =
          myanmar.eras[
            size === 4 ? 'eraNames' : size === 5 ? 'eraNarrow' : 'eraAbbr'
          ];
        value = eras[f.era === 'BC' ? '0' : '1'];
      }
      result.push({ type, value });
    }
    return result;
  };
  const text = (p: string, f: DateFields) =>
    render(p, f)
      .map((v) => v.value)
      .join('');
  const format = (value?: number | Date) => text(pattern, fields(value));
  return {
    format,
    formatToParts: (value?: number | Date) => render(pattern, fields(value)),
    formatRange(start, end) {
      if (typeof start === 'bigint' || typeof end === 'bigint')
        throw new TypeError('Date ranges do not accept BigInt values');
      if (!Number.isFinite(+start) || !Number.isFinite(+end) || +start > +end)
        throw new RangeError('Invalid time range');
      const first = fields(start),
        last = fields(end);
      const a = text(pattern, first),
        b = text(pattern, last);
      if (a === b) return a;
      // CLDR interval sharing for the calendar periods used by payroll. Other
      // combinations use CLDR's explicit full-endpoint interval fallback.
      if (
        !timePattern &&
        y &&
        m &&
        d &&
        width(o.month) >= 3 &&
        first.era === last.era
      ) {
        const differing =
          first.year !== last.year
            ? 'y'
            : first.month !== last.month
              ? 'M'
              : 'd';
        const interval = myanmar.intervalFormats.yMMMd[differing].replace(
          /MMM/g,
          m
        );
        const separator = interval.match(/\s*–\s*/)!;
        const [left, right] = interval.split(/\s*–\s*/);
        return text(left, first) + separator[0] + text(right, last);
      }
      return myanmar.intervalFormats.intervalFormatFallback
        .replace('{0}', a)
        .replace('{1}', b);
    },
    resolvedOptions: () => ({
      ...native.resolvedOptions(),
      locale: 'my-MM',
      calendar: 'gregory',
      numberingSystem: useMyanmarDigits ? 'mymr' : 'latn',
      ...(timePattern
        ? { hourCycle: cycle, hour12: cycle === 'h11' || cycle === 'h12' }
        : {}),
    }),
  };
}

type NumberFormatter = Pick<
  Intl.NumberFormat,
  'format' | 'formatToParts' | 'resolvedOptions'
>;

export function displayNumberFormat(
  locale: string,
  options: Intl.NumberFormatOptions = {}
): NumberFormatter {
  if (!isMyanmar(locale)) return new Intl.NumberFormat(locale, options);
  assertOptions(options, numberKeys);
  if (
    options.style &&
    !['decimal', 'currency', 'percent'].includes(options.style)
  )
    throw new RangeError('Unsupported Myanmar display number style');
  if (options.notation && options.notation !== 'standard')
    throw new RangeError(
      'Myanmar compact/scientific number data is not bundled'
    );
  if (
    options.currencySign === 'accounting' ||
    options.currencyDisplay === 'name'
  )
    throw new RangeError(
      'Myanmar accounting/currency-name patterns are not bundled'
    );
  if (
    options.numberingSystem &&
    !['mymr', 'latn'].includes(options.numberingSystem)
  )
    throw new RangeError('Unsupported Myanmar display numbering system');
  // Native rounding, currency minor units and sign handling remain unchanged.
  // Burmese standard numeric grouping/decimal symbols match these Latin parts.
  const native = new Intl.NumberFormat('en-US-u-nu-latn', {
    ...options,
    numberingSystem: 'latn',
  });
  const resolved = native.resolvedOptions();
  const currency = (
    myanmar.currencies as Record<
      string,
      { symbol: string; narrow: string; name: string }
    >
  )[resolved.currency ?? ''];
  const localDigits =
    options.numberingSystem === 'latn' ? (s: string) => s : digits;
  const symbols: Record<string, string> = {
    nan: myanmar.symbols.nan,
    infinity: myanmar.symbols.infinity,
    decimal: myanmar.symbols.decimal,
    group: myanmar.symbols.group,
    percentSign: myanmar.symbols.percentSign,
    minusSign: myanmar.symbols.minusSign,
    plusSign: myanmar.symbols.plusSign,
  };
  const parts = (
    value: Parameters<Intl.NumberFormat['format']>[0] = NaN
  ): Intl.NumberFormatPart[] => {
    const original = native.formatToParts(value);
    const output = original
      .filter(
        (p) =>
          p.type !== 'currency' &&
          !(options.style === 'currency' && p.type === 'literal')
      )
      .map((p) => ({
        ...p,
        value: localDigits(symbols[p.type] ?? p.value),
      }));
    if (resolved.style === 'currency') {
      const name =
        options.currencyDisplay === 'code'
          ? resolved.currency!
          : options.currencyDisplay === 'name'
            ? currency?.name
            : options.currencyDisplay === 'narrowSymbol'
              ? currency?.narrow
              : currency?.symbol;
      // CLDR Myanmar standard currency pattern: #,##0.00 ¤; negative signs
      // precede the number. The accounting variant is intentionally rejected.
      output.push(
        {
          type: 'literal',
          value:
            myanmar.currencyFormats.currencySpacing.beforeCurrency
              .insertBetween,
        },
        { type: 'currency', value: name ?? resolved.currency! }
      );
    }
    return output;
  };
  return {
    format: (value) =>
      parts(value)
        .map((p) => p.value)
        .join(''),
    formatToParts: parts,
    resolvedOptions: () => ({
      ...resolved,
      locale: 'my-MM',
      numberingSystem: options.numberingSystem === 'latn' ? 'latn' : 'mymr',
    }),
  };
}

export const displayNumber = (
  value: number | bigint,
  locale: string,
  options?: Intl.NumberFormatOptions
) => displayNumberFormat(locale, options).format(value);

// Date.prototype.toLocale* defaults differ from the formatter constructor.
// Preserve invalid-date behavior and native behavior for the other languages.
const dateFields = ['year', 'month', 'day', 'weekday', 'dateStyle'];
const timeFields = [
  'hour',
  'minute',
  'second',
  'dayPeriod',
  'fractionalSecondDigits',
  'timeStyle',
];
function dateDefaults(
  options: Intl.DateTimeFormatOptions | undefined,
  kind: 'date' | 'time' | 'all'
) {
  const result = { ...options };
  const keys =
    kind === 'date'
      ? dateFields
      : kind === 'time'
        ? timeFields
        : [...dateFields, ...timeFields];
  if (
    !keys.some(
      (key) => result[key as keyof Intl.DateTimeFormatOptions] !== undefined
    )
  ) {
    if (kind !== 'time')
      Object.assign(result, {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
      });
    if (kind !== 'date')
      Object.assign(result, {
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
  }
  return result;
}
export function displayDateTime(
  value: Date,
  locale: string,
  options?: Intl.DateTimeFormatOptions
): string {
  if (!isMyanmar(locale)) return value.toLocaleString(locale, options);
  if (!Number.isFinite(value.getTime())) return 'Invalid Date';
  return displayDateTimeFormat(locale, dateDefaults(options, 'all')).format(
    value
  );
}
export function displayDateString(
  value: Date,
  locale: string,
  options?: Intl.DateTimeFormatOptions
): string {
  if (!isMyanmar(locale)) return value.toLocaleDateString(locale, options);
  if (!Number.isFinite(value.getTime())) return 'Invalid Date';
  if (options?.timeStyle)
    throw new TypeError('toLocaleDateString does not accept timeStyle');
  return displayDateTimeFormat(locale, dateDefaults(options, 'date')).format(
    value
  );
}
export function displayTimeString(
  value: Date,
  locale: string,
  options?: Intl.DateTimeFormatOptions
): string {
  if (!isMyanmar(locale)) return value.toLocaleTimeString(locale, options);
  if (!Number.isFinite(value.getTime())) return 'Invalid Date';
  if (options?.dateStyle)
    throw new TypeError('toLocaleTimeString does not accept dateStyle');
  return displayDateTimeFormat(locale, dateDefaults(options, 'time')).format(
    value
  );
}
