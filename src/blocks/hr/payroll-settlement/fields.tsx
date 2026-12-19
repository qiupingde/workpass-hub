import { useEffect, useState } from 'react';

import type { PayrollSettlementRate } from '@/config/hr/payroll-settlement';
import { Input } from '@/components/ui/input';

import { Entry, Field, pt, Select } from './common';
import { decimalMoney, parseMoney } from './validation';

export function MoneyInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
}) {
  const [text, setText] = useState(
    Number.isFinite(value) ? decimalMoney(value) : ''
  );
  useEffect(() => {
    if (Number.isFinite(value) && parseMoney(text) !== value)
      setText(decimalMoney(value));
  }, [value]);
  return (
    <Field label={pt(label)}>
      <Input
        type="text"
        inputMode="decimal"
        required
        value={text}
        aria-invalid={parseMoney(text) === null}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseMoney(e.target.value) ?? NaN);
        }}
      />
      {parseMoney(text) === null && (
        <small role="alert">{pt('invalidAmount')}</small>
      )}
    </Field>
  );
}
export function RoundSelect({
  value,
  onChange,
}: {
  value: PayrollSettlementRate['rounding'];
  onChange: (v: PayrollSettlementRate['rounding']) => void;
}) {
  return (
    <Select
      label="rounding"
      value={value}
      onChange={(v) => onChange(v as PayrollSettlementRate['rounding'])}
    >
      {['half_up', 'down', 'up'].map((x) => (
        <option key={x} value={x}>
          {pt(x)}
        </option>
      ))}
    </Select>
  );
}
export const emptyRate = (): PayrollSettlementRate => ({
  currency: 'SGD',
  minorUnits: NaN,
  per: { numerator: 1, denominator: 1 },
  rounding: 'half_up',
});
export function RateFields({
  value,
  onChange,
}: {
  value: PayrollSettlementRate;
  onChange: (v: PayrollSettlementRate) => void;
}) {
  return (
    <div className="grid gap-3 md:grid-cols-4">
      <MoneyInput
        label="rateAmount"
        value={value.minorUnits}
        onChange={(minorUnits) => onChange({ ...value, minorUnits })}
      />
      <Entry
        label="perNumerator"
        type="number"
        value={String(value.per.numerator)}
        onChange={(v) =>
          onChange({ ...value, per: { ...value.per, numerator: Number(v) } })
        }
        required
      />
      <Entry
        label="perDenominator"
        type="number"
        value={String(value.per.denominator)}
        onChange={(v) =>
          onChange({ ...value, per: { ...value.per, denominator: Number(v) } })
        }
        required
      />
      <RoundSelect
        value={value.rounding}
        onChange={(rounding) => onChange({ ...value, rounding })}
      />
    </div>
  );
}
