import type { ReactNode } from 'react';

import { intlLocale } from '@/config/locale';
import { displayDateTime } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Input } from '@/components/ui/input';

import { Field, selectClass } from '../leave-workspace/common';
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
export { Section } from '../work-limits/common';
export const qt = (key: string) => t('workQuantities.' + key);
export function Label({ group, value }: { group: string; value: string }) {
  const text = qt(group + '.' + value);
  return (
    <span>{text.startsWith('hr.workQuantities.') ? qt('unknown') : text}</span>
  );
}
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  group,
  disabled = false,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
  group: string;
  disabled?: boolean;
}) {
  return (
    <Field label={label}>
      <select
        className={selectClass}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map((v) => (
          <option key={v} value={v}>
            {qt(group + '.' + v)}
          </option>
        ))}
      </select>
    </Field>
  );
}
export function NumberField({
  label,
  value,
  onChange,
  min = 0,
  max = 44640,
  hint,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      <Input
        type="number"
        min={min}
        max={max}
        step={1}
        required
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) =>
          onChange(e.target.value === '' ? NaN : Number(e.target.value))
        }
      />
    </Field>
  );
}
export function Id({ children }: { children: ReactNode }) {
  return (
    <span className="text-muted-foreground font-mono text-xs break-all">
      {children}
    </span>
  );
}
export const dateTime = (v: number | null) =>
  v === null ? '—' : displayDateTime(new Date(v), intlLocale(getLocale()));
