import type { ReactNode } from 'react';

import { intlLocale } from '@/config/locale';
import { displayNumberFormat } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { Field } from '../leave-workspace/common';
import { t } from '../workspace/helpers';

export {
  Empty,
  ErrorNotice,
  Field,
  panelClass,
  selectClass,
  Toggle,
} from '../leave-workspace/common';
export { QueryBody, Summary } from '../roster/common';
export { Notice, Pager } from '../scheduling-workspace/common';
export { exactQuantity, timestamp } from '../payroll-settlement/common';

export const at = (key: string) => t('payrollAdjustments.' + key);
export function amount(value: number | null | undefined, currency = 'SGD') {
  return value == null || !Number.isSafeInteger(value)
    ? at('unavailable')
    : displayNumberFormat(intlLocale(getLocale()), {
        style: 'currency',
        currency,
      }).format(value / 100);
}

/** Financial unknowns must never become a zero balance in a display. */
export function Effect({
  direction,
  amountCents,
  currency = 'SGD',
}: {
  direction: 'payable' | 'recoverable' | 'none';
  amountCents: number;
  currency?: string;
}) {
  return (
    <span className="font-medium tabular-nums">
      {at('direction.' + direction)} · {amount(amountCents, currency)}
    </span>
  );
}

export function Entry({
  label,
  value,
  onChange,
  type = 'text',
  required = false,
  disabled = false,
  maxLength = 1000,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
  disabled?: boolean;
  maxLength?: number;
}) {
  return (
    <Field label={at(label)}>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        type={type}
        required={required}
        disabled={disabled}
        maxLength={maxLength}
        {...(type === 'date' ? { min: '2000-01-01', max: '2199-12-31' } : {})}
        {...(type === 'month' ? { min: '2000-01', max: '2199-12' } : {})}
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
  onChange: (value: string) => void;
  required?: boolean;
}) {
  return (
    <Field label={at(label)}>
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
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <Field label={at(label)}>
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

export function Issues({ codes }: { codes: readonly string[] }) {
  if (!codes.length) return null;
  return (
    <ul className="list-inside list-disc space-y-1 text-sm" role="status">
      {codes.map((code, index) => {
        const translated = at('issue.' + code);
        return (
          <li key={code + index}>
            {translated.startsWith('hr.payrollAdjustments.')
              ? at('cannotProceed')
              : translated}
          </li>
        );
      })}
    </ul>
  );
}
