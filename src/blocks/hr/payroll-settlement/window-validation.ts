import type { PayrollSettlementIntent } from '@/config/hr/payroll-settlement';
import type {
  PayrollWindowInput,
  PayrollWindowsIntent,
} from '@/config/hr/payroll-windows';

import { intentErrors, validDate, validPeriod } from './validation';

export type PayrollFormIntent = PayrollSettlementIntent | PayrollWindowsIntent;
/** A precheck only supplies identity and coverage; amounts and settlement facts are never copied. */
export function initialWindowIntent(selection?: {
  personId: string;
  startOn: string;
  endOn: string;
}): PayrollWindowsIntent {
  return {
    personId: selection?.personId ?? '',
    window: {
      kind: 'regular',
      startOn: selection?.startOn ?? '',
      endOn: selection?.endOn ?? '',
      postingMonth: '',
      scheduledPayOn: '',
      fixedAllowancePosting: 'month_end',
    },
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    absenceDays: [],
    manualLines: [],
    employeeNote: '',
    managementNote: '',
  };
}
export const isWindowIntent = (
  i: PayrollFormIntent
): i is PayrollWindowsIntent => 'window' in i;
export const inclusiveDays = (start: string, end: string): number | null =>
  !validDate(start) || !validDate(end) || start > end
    ? null
    : (Date.parse(end + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) /
        86400000 +
      1;
export function naturalMonths(start: string, end: string): string[] {
  const days = inclusiveDays(start, end);
  if (days === null || days > 31) return [];
  const months = new Set<string>();
  for (let n = 0; n < days; n++)
    months.add(
      new Date(Date.parse(start + 'T00:00:00Z') + n * 86400000)
        .toISOString()
        .slice(0, 7)
    );
  return [...months];
}
export function periodTemplate(
  kind: 'month' | 'first' | 'second',
  month: string,
  cutoff: string
): { startOn: string; endOn: string } | null {
  if (!validPeriod(month)) return null;
  const [year, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const day = Number(cutoff);
  if (kind !== 'month' && (!/^\d{1,2}$/.test(cutoff) || day < 1 || day >= last))
    return null;
  const date = (d: number) => `${month}-${String(d).padStart(2, '0')}`;
  return {
    startOn: date(kind === 'second' ? day + 1 : 1),
    endOn: date(kind === 'first' ? day : last),
  };
}
export function windowErrors(w: PayrollWindowInput): string[] {
  const out: string[] = [];
  const days = inclusiveDays(w.startOn, w.endOn);
  if (
    days === null ||
    days < 1 ||
    days > 31 ||
    naturalMonths(w.startOn, w.endOn).length > 3
  )
    out.push('invalidWindow');
  if (
    w.kind !== 'regular' ||
    !validPeriod(w.postingMonth) ||
    !validDate(w.scheduledPayOn) ||
    w.fixedAllowancePosting !== 'month_end'
  )
    out.push('required');
  return out;
}
export function payrollFormErrors(i: PayrollFormIntent): string[] {
  if (!isWindowIntent(i)) return intentErrors(i);
  // Reuse invariant validations without making postingMonth the source date scope.
  const errors = intentErrors({
    ...i,
    period: i.window.startOn.slice(0, 7),
    absenceDays: [],
  });
  for (const day of i.absenceDays) {
    if (
      day.date < i.window.startOn ||
      day.date > i.window.endOn ||
      intentErrors({
        ...i,
        period: day.date.slice(0, 7),
        absenceDays: [day],
      }).includes('invalidAbsence')
    )
      errors.push('invalidAbsence');
  }
  if (new Set(i.absenceDays.map((x) => x.date)).size !== i.absenceDays.length)
    errors.push('invalidAbsence');
  return [...new Set([...errors, ...windowErrors(i.window)])];
}
