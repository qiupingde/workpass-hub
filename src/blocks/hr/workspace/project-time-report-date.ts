import { displayDateTimeFormat } from '@/lib/display-intl';

/** Display the device's offset at the time of the read, including DST. */
export function projectReportReadTime(locale: string, timestamp: number) {
  const date = new Date(timestamp);
  const minutes = -date.getTimezoneOffset();
  const offset = `${minutes < 0 ? '-' : '+'}${String(Math.floor(Math.abs(minutes) / 60)).padStart(2, '0')}:${String(Math.abs(minutes) % 60).padStart(2, '0')}`;
  return `${displayDateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)} (UTC${offset})`;
}
