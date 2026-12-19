import { intlLocale } from '@/config/locale';
import { displayDateTimeFormat } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';

/** A business date is a calendar value, never an instant in the device timezone. */
function calendarDate(value: string | null | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date
    : null;
}

export function hrCalendarDate(
  value: string | null | undefined,
  locale: string = getLocale(),
  empty = '—'
): string {
  const date = calendarDate(value);
  return date
    ? displayDateTimeFormat(intlLocale(locale), {
        timeZone: 'UTC',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }).format(date)
    : empty;
}

export function hrCalendarMonth(
  value: string | null | undefined,
  locale: string = getLocale(),
  empty = '—'
): string {
  const date =
    value && /^\d{4}-\d{2}$/.test(value) ? calendarDate(value + '-01') : null;
  return date
    ? displayDateTimeFormat(intlLocale(locale), {
        timeZone: 'UTC',
        year: 'numeric',
        month: 'long',
      }).format(date)
    : empty;
}

export function hrCalendarRange(
  start: string | null | undefined,
  end: string | null | undefined,
  locale: string = getLocale(),
  empty = '—'
): string {
  const from = calendarDate(start),
    until = calendarDate(end);
  if (!from || !until || from > until) return empty;
  const format = displayDateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  if (from.getTime() === until.getTime()) return format.format(from);
  return format.formatRange(from, until);
}

/** Only an exact full calendar month gets a month-only heading. */
export function hrPayrollPeriod(
  start: string,
  end: string,
  locale: string = getLocale(),
  empty = '—'
): string {
  const from = calendarDate(start),
    until = calendarDate(end);
  if (!from || !until || from > until) return empty;
  const next = new Date(until.getTime() + 86_400_000);
  return from.getUTCDate() === 1 &&
    start.slice(0, 7) === end.slice(0, 7) &&
    next.getUTCDate() === 1
    ? hrCalendarMonth(start.slice(0, 7), locale, empty)
    : hrCalendarRange(start, end, locale, empty);
}

export function hrRecordTime(
  value: number | null | undefined,
  timeZone = 'Asia/Singapore',
  locale: string = getLocale(),
  empty = '—'
): string {
  if (value == null || !Number.isFinite(value)) return empty;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return empty;
  try {
    return displayDateTimeFormat(intlLocale(locale), {
      timeZone,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(date);
  } catch {
    return empty;
  }
}

/** Preserve each supplied date; never merge gaps into a continuous interval. */
export function hrCalendarDates(
  values: readonly string[],
  locale: string = getLocale(),
  empty = '—'
): string {
  return values.length
    ? values.map((value) => hrCalendarDate(value, locale, empty)).join(' · ')
    : empty;
}
