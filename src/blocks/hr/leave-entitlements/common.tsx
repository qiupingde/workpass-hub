import type { ReactNode } from 'react';

import type {
  EntitlementUnit,
  LeaveFundingProjection,
} from '@/config/hr/leave-entitlements';
import { intlLocale } from '@/config/locale';
import { displayNumber } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { Field, selectClass } from '../leave-workspace/common';
import { t } from '../workspace/helpers';

export {
  Field,
  selectClass,
  Empty,
  ErrorNotice,
  Toggle,
  panelClass,
} from '../leave-workspace/common';
export { QueryBody, Summary } from '../roster/common';
export { Notice, Pager, Minutes } from '../scheduling-workspace/common';
export const et = (key: string) => t('entitlements.' + key);
export function entitlementIssue(code: string) {
  if (!code.startsWith('entitlement_')) return code;
  const label = et('issue.' + code);
  return label.startsWith('hr.entitlements.') ? et('sourceUnavailable') : label;
}
export function sourceLabel(source: { kind: string; label: string }) {
  return source.label === source.kind &&
    [
      'manual_confirmation',
      'public_holiday',
      'approved_ph_work',
      'automatic',
      'carry_in',
      'legacy_transfer',
      'legacy_refund',
    ].includes(source.kind)
    ? et('source.' + source.kind)
    : source.label;
}
export function quantity(
  ticks: number | null | undefined,
  unit: EntitlementUnit,
  scale: number = unit === 'day' ? 2 : 1
) {
  if (ticks == null) return et('unknown');
  return (
    displayNumber(ticks / scale, intlLocale(getLocale()), {
      maximumFractionDigits: 1,
    }) +
    ' ' +
    et('unit.' + unit)
  );
}
export function Qty({
  ticks,
  unit,
  scale,
}: {
  ticks: number | null | undefined;
  unit: EntitlementUnit;
  scale?: number;
}) {
  return <span className="tabular-nums">{quantity(ticks, unit, scale)}</span>;
}
export function Entry({
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
  required = false,
  min,
  max,
  step,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  required?: boolean;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  return (
    <Field label={et(label)}>
      <Input
        value={value}
        type={type}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
      />
    </Field>
  );
}
export function Reason({
  value,
  onChange,
  label = 'reason',
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  return (
    <Field label={et(label)}>
      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={1000}
        required
      />
    </Field>
  );
}
export function Select({
  label,
  value,
  onChange,
  children,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <Field label={et(label)}>
      <select
        className={selectClass}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
      >
        {children}
      </select>
    </Field>
  );
}
export function Blockers({ items }: { items: string[] }) {
  return items.length ? (
    <ul className="text-destructive list-inside list-disc text-sm" role="alert">
      {items.map((s, i) => (
        <li key={i}>{entitlementIssue(s)}</li>
      ))}
    </ul>
  ) : null;
}
export function FundingSummary({
  funding,
  companyId,
  history = false,
}: {
  funding: LeaveFundingProjection;
  companyId: string;
  history?: boolean;
}) {
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <h3 className="font-semibold">
        {et(history ? 'savedAllocation' : 'fundingPreview')}
      </h3>
      <p>
        {et('coverage')}:{' '}
        {displayNumber(funding.coverageMinutes, intlLocale(getLocale()))}{' '}
        {et('unit.minute')} · {et('requiredQuantity')}:{' '}
        <Qty
          ticks={funding.requiredTicks}
          unit={funding.unit}
          scale={funding.ticksPerUnit}
        />
      </p>
      {!history && (
        <p>
          {et('postedAvailable')}:{' '}
          <Qty ticks={funding.postedAvailableTicks} unit={funding.unit} /> ·{' '}
          {et('accrualDue')}:{' '}
          <Qty ticks={funding.accrualDueTicks} unit={funding.unit} /> ·{' '}
          {et('requestAvailable')}:{' '}
          <Qty ticks={funding.availableTicks} unit={funding.unit} />
        </p>
      )}
      <p className="text-muted-foreground text-sm">
        {et(funding.unit === 'day' ? 'dayBalanceHelp' : 'minuteBalanceHelp')}
      </p>
      <Blockers items={funding.blockers} />
      <details>
        <summary className="cursor-pointer">{et('allocations')}</summary>
        <ul className="space-y-2 pt-3">
          {funding.allocations.map((a, i) => (
            <li key={i} className="rounded border p-2 text-sm">
              {a.date} · <Qty ticks={a.ticks} unit={funding.unit} /> ·{' '}
              {et('validity')}: {a.validFrom} → {a.expiresOn || et('noExpiry')}
              <p>{et(a.lotId ? 'postedCredit' : 'pendingAccrualCredit')}</p>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
