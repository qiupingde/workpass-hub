import type { ReactNode } from 'react';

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
export const ht = (key: string) => t('holidays.' + key);
export const holidayIssue = (code: string) => {
  const label = ht('issue.' + code);
  return label.startsWith('hr.holidays.') ? ht('sourceUnavailable') : label;
};
export function Issues({ codes }: { codes: string[] }) {
  return codes.length ? (
    <ul className="list-inside list-disc space-y-1 text-sm">
      {codes.map((c, i) => (
        <li key={c + i}>{holidayIssue(c)}</li>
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
    <Field label={ht(label)}>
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
    <Field label={ht(label)}>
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
    <Field label={ht(label)}>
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
            : ht('requestFailed')
      }
    />
  );
}
