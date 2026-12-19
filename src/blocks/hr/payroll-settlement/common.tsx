import type { ReactNode } from 'react';

import { intlLocale } from '@/config/locale';
import { displayNumberFormat } from '@/lib/display-intl';
import {
  hrCalendarDate,
  hrCalendarDates,
  hrCalendarMonth,
  hrCalendarRange,
  hrPayrollPeriod,
  hrRecordTime,
} from '@/lib/hr-date-display';
import { getLocale } from '@/paraglide/runtime.js';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import {
  ErrorNotice as BaseErrorNotice,
  Field,
} from '../leave-workspace/common';
import { t } from '../workspace/helpers';

export {
  Field,
  selectClass,
  Empty,
  Toggle,
  panelClass,
} from '../leave-workspace/common';
export { QueryBody, Summary } from '../roster/common';
export { Notice, Pager, Minutes } from '../scheduling-workspace/common';
export const pt = (key: string) => t('payrollSettlement.' + key);
export const payrollIssue = (code: string) => {
  const label = pt('issue.' + code);
  return label.startsWith('hr.payrollSettlement.')
    ? pt('sourceUnavailable')
    : label;
};
export function Issues({ codes }: { codes: string[] }) {
  return codes.length ? (
    <ul className="list-inside list-disc space-y-1 text-sm">
      {codes.map((c, i) => (
        <li key={c + i}>{payrollIssue(c)}</li>
      ))}
    </ul>
  ) : null;
}
export function Entry({
  label,
  value,
  onChange,
  type = 'text',
  required = false,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  disabled?: boolean;
}) {
  return (
    <Field label={pt(label)}>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        type={type}
        required={required}
        disabled={disabled}
        maxLength={1000}
        {...(type === 'date' ? { min: '2000-01-01', max: '2199-12-31' } : {})}
      />
    </Field>
  );
}
export function Note({
  label,
  value,
  onChange,
  required = true,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
}) {
  return (
    <Field label={pt(label)}>
      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        maxLength={1000}
      />
    </Field>
  );
}
export function Select({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: ReactNode;
}) {
  return (
    <Field label={pt(label)}>
      <select
        className="border-input bg-background min-h-10 w-full rounded-md border p-2"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
    </Field>
  );
}

export function ErrorNotice({ error }: { error?: unknown }) {
  return (
    <BaseErrorNotice
      error={
        !error
          ? null
          : error instanceof Error || typeof error === 'string'
            ? error
            : pt('requestFailed')
      }
    />
  );
}

export const exactQuantity = (
  v:
    | { numerator: string | number; denominator: string | number }
    | null
    | undefined
) =>
  !v
    ? pt('notRecorded')
    : String(v.denominator) === '1'
      ? String(v.numerator)
      : String(v.numerator) + ' / ' + String(v.denominator);
export const money = (n: number) =>
  displayNumberFormat(intlLocale(getLocale()), {
    style: 'currency',
    currency: 'SGD',
  }).format(n / 100);
export const timestamp = (
  n: number | null | undefined,
  timeZone = 'Asia/Singapore'
) => hrRecordTime(n, timeZone, getLocale(), pt('notRecorded'));
export const calendarDate = (value: string | null | undefined) =>
  hrCalendarDate(value, getLocale(), pt('notRecorded'));
export const calendarMonth = (value: string | null | undefined) =>
  hrCalendarMonth(value, getLocale(), pt('notRecorded'));
export const calendarRange = (start: string, end: string) =>
  hrCalendarRange(start, end, getLocale(), pt('notRecorded'));
export const calendarDates = (values: readonly string[]) =>
  hrCalendarDates(values, getLocale(), pt('notRecorded'));
export const periodLabel = (start: string, end: string) =>
  hrPayrollPeriod(start, end, getLocale(), pt('notRecorded'));
export const clockMinute = (n: number) =>
  n === 1440
    ? '24:00'
    : String(Math.floor(n / 60)).padStart(2, '0') +
      ':' +
      String(n % 60).padStart(2, '0');
