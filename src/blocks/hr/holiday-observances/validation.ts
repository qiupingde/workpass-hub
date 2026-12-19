import type {
  HolidayImpactContext,
  HolidayImpactRecord,
  HolidayScheduleSourceLink,
} from '@/config/hr/holiday-observances';

export function validHolidayDate(v: string) {
  return (
    /^(20|21)\d\d-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v + 'T12:00:00Z')) &&
    new Date(v + 'T12:00:00Z').toISOString().slice(0, 10) === v
  );
}
/** The current YYYY-MM in the company time zone (Asia/Singapore by default).
 * `toISOString()` is UTC, which is still the previous month for the first
 * eight hours of each Singapore month. */
export function currentHolidayMonth(
  timeZone = 'Asia/Singapore',
  now: Date = new Date()
) {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
    })
      .formatToParts(now)
      .filter((p) => p.type === 'year' || p.type === 'month')
      .map((p) => p.value)
      .join('-');
  try {
    return format(timeZone);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return format('Asia/Singapore');
  }
}
export function monthRange(month: string) {
  const from = month + '-01';
  if (!validHolidayDate(from)) return null;
  const d = new Date(from + 'T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return { from, to: d.toISOString().slice(0, 10) };
}
/** Omission preserves server state; only an explicit null requests clearing. */
export function calendarComponentFields(value: string | null | undefined) {
  return value === undefined ? {} : { observanceComponentKey: value };
}
export function impactParams(
  ctx: HolidayImpactContext,
  sourceFingerprint: string,
  page: number,
  recordType = ''
) {
  return Object.fromEntries(
    Object.entries({
      ...ctx,
      sourceFingerprint,
      page: String(page),
      pageSize: '20',
      ...(recordType ? { recordType } : {}),
    })
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)])
  );
}
export function holidayImpactHref(
  companyId: string,
  r: HolidayImpactRecord
): string | null {
  if (!r.canOpenRecord || !r.id) return null;
  const q = new URLSearchParams({ companyId });
  if (r.recordType === 'entitlement_lot') {
    q.set('lotId', r.id);
    return '/hr-leave-entitlements?' + q;
  }
  if (r.recordType === 'quantity_statement') {
    q.set('statementId', r.id);
    return '/hr-work-quantities?' + q;
  }
  return null; // leave/time/payroll require exact authorized adapters, never guessed list routes.
}
export function holidayScheduleParams(s: HolidayScheduleSourceLink) {
  if (
    !s.canOpenRecord ||
    !s.id ||
    !s.personId ||
    !validHolidayDate(s.businessDate) ||
    !['assignment', 'plan_item'].includes(s.recordType)
  )
    return null;
  return {
    view: 'source',
    personId: s.personId,
    businessDate: s.businessDate,
    recordType: s.recordType,
    id: s.id,
  };
}
