import type { ReactNode } from 'react';

import { intlLocale } from '@/config/locale';
import { displayDateTime } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';

import { t } from '../workspace/helpers';

export {
  Empty,
  ErrorNotice,
  Field,
  Toggle,
  panelClass,
  selectClass,
} from '../leave-workspace/common';
export { QueryBody, Summary } from '../roster/common';
export { Notice, Pager, Minutes } from '../scheduling-workspace/common';
export const wt = (key: string) => t('workLimits.' + key);
export function Label({ group, value }: { group: string; value: string }) {
  const label = wt(group + '.' + value);
  return (
    <span>{label.startsWith('hr.workLimits.') ? wt('unknown') : label}</span>
  );
}
export function Status({ value }: { value: string }) {
  return (
    <span
      className={
        'rounded-md border px-2 py-1 text-sm ' +
        (value === 'blocked' ? 'border-destructive text-destructive' : '')
      }
    >
      <Label group="status" value={value} />
    </span>
  );
}
export function Section({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="bg-card space-y-4 rounded-xl border p-5">
      <h2 className="text-xl font-semibold">{title}</h2>
      {children}
    </section>
  );
}
export const workLimitTimeZone = 'Asia/Singapore';
/** Audit and evaluation instants are shown in the policy/company time zone
 * (Asia/Singapore by default), never the viewer's device zone, so they match
 * the business day the limits were checked against. */
export function dateTime(
  value: number | null,
  timeZone: string = workLimitTimeZone,
  locale: string = intlLocale(getLocale())
) {
  if (value === null) return '—';
  try {
    return displayDateTime(new Date(value), locale, { timeZone });
  } catch (error) {
    if (!(error instanceof RangeError) || timeZone === workLimitTimeZone)
      throw error;
    return displayDateTime(new Date(value), locale, {
      timeZone: workLimitTimeZone,
    });
  }
}
