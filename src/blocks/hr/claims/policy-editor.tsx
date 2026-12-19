import { useState } from 'react';

import { Button } from '@/components/ui/button';

import { mileageText } from './mileage';
import { pct } from './policy-copy';

type Limit = { mode: 'unset' | 'unlimited' | 'limited'; cents?: number };
export type ClaimCategory = {
  category: string;
  currency: string;
  policyRevision: number;
  definition: {
    name: string;
    currency: string;
    mode: string;
    mileageRateCentsPerKm?: number;
    perClaim: Limit;
    monthly: Limit;
    yearly: Limit;
    prorate: boolean;
    receiptRequired: boolean;
    nameText?: { translations?: Record<string, string> };
  };
  display: { nameResolution: { text: string } };
};
type LimitName = 'perClaim' | 'monthly' | 'yearly';
const cls = 'border-input bg-background w-full rounded-md border px-3 py-2';
const locales = ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta'];
function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1 text-sm">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function ClaimPolicyEditor({
  categories,
  disabled,
  onPublish,
}: {
  categories: ClaimCategory[];
  disabled: boolean;
  onPublish: (
    input: Record<string, unknown>,
    done: (version: number) => void
  ) => void;
}) {
  const [choice, setChoice] = useState(''),
    [code, setCode] = useState(''),
    [name, setName] = useState(''),
    [currency, setCurrency] = useState('SGD'),
    [translations, setTranslations] = useState<Record<string, string>>({}),
    [receiptRequired, setReceiptRequired] = useState(true),
    [mode, setMode] = useState<'receipt' | 'mileage'>('receipt'),
    [rate, setRate] = useState(''),
    [prorate, setProrate] = useState(false),
    [limits, setLimits] = useState<Record<LimitName, Limit>>({
      perClaim: { mode: 'unset' },
      monthly: { mode: 'unset' },
      yearly: { mode: 'unset' },
    }),
    [saved, setSaved] = useState<number | null>(null),
    [invalid, setInvalid] = useState(false);
  function select(value: string) {
    setChoice(value);
    setSaved(null);
    setInvalid(false);
    const item = categories.find((c) => c.category === value);
    if (!item) {
      setCode('');
      setName('');
      setCurrency('SGD');
      setMode('receipt');
      setRate('');
      setTranslations({});
      setReceiptRequired(true);
      setProrate(false);
      setLimits({
        perClaim: { mode: 'unset' },
        monthly: { mode: 'unset' },
        yearly: { mode: 'unset' },
      });
      return;
    }
    const d = item.definition;
    setCode(item.category);
    setName(d.name);
    setCurrency(d.currency);
    setMode(d.mode === 'mileage' ? 'mileage' : 'receipt');
    setRate(d.mileageRateCentsPerKm?.toString() || '');
    setTranslations(d.nameText?.translations || {});
    setReceiptRequired(d.receiptRequired);
    setProrate(d.prorate);
    setLimits({ perClaim: d.perClaim, monthly: d.monthly, yearly: d.yearly });
  }
  function changeLimit(k: LimitName, value: Limit) {
    setSaved(null);
    setLimits((old) => ({ ...old, [k]: value }));
  }
  function publish() {
    const existing = categories.find((c) => c.category === choice);
    if (
      !/^[a-zA-Z0-9_.:-]{1,120}$/.test(code) ||
      !name.trim() ||
      !/^[A-Z]{3}$/.test(currency) ||
      (mode === 'mileage' &&
        (!/^[0-9]+$/.test(rate) ||
          !Number.isSafeInteger(Number(rate)) ||
          Number(rate) < 1 ||
          Number(rate) > 1_000_000_000)) ||
      Object.values(limits).some(
        (l) =>
          l.mode === 'limited' &&
          (!Number.isSafeInteger(l.cents) ||
            l.cents! < 0 ||
            l.cents! > 1_000_000_000)
      )
    ) {
      setInvalid(true);
      return;
    }
    const nameTranslations = Object.fromEntries(
      Object.entries(translations)
        .filter(([, v]) => v.trim())
        .map(([k, v]) => [k, v.trim()])
    );
    setInvalid(false);
    setSaved(null);
    onPublish(
      {
        category: code,
        expectedVersion: existing?.policyRevision || 0,
        definition: {
          name: name.trim(),
          currency,
          perClaim: limits.perClaim,
          monthly: limits.monthly,
          yearly: limits.yearly,
          prorate,
          receiptRequired: mode === 'receipt' && receiptRequired,
          mode,
          ...(mode === 'mileage'
            ? { mileageRateCentsPerKm: Number(rate) }
            : {}),
        },
        nameTranslations,
      },
      (v) => {
        setSaved(v);
        setChoice(code);
      }
    );
  }
  return (
    <section className="space-y-4 rounded-xl border p-5">
      <h2 className="text-xl font-semibold">{pct(0)}</h2>
      <p className="text-muted-foreground text-sm">
        {pct(19)} {pct(18)}
      </p>
      <Field label={pct(0)}>
        <select
          className={cls}
          value={choice}
          disabled={disabled}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">{pct(1)}</option>
          {categories.map((c) => (
            <option key={c.category} value={c.category}>
              {c.display.nameResolution.text}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={mileageText(0)}>
          <select
            className={cls}
            value={mode}
            disabled={disabled || !!choice}
            onChange={(e) => setMode(e.target.value as 'receipt' | 'mileage')}
          >
            <option value="receipt">{mileageText(1)}</option>
            <option value="mileage">{mileageText(2)}</option>
          </select>
        </Field>
        {mode === 'mileage' && (
          <Field label={`${mileageText(3)} · ${currency}`}>
            <input
              className={cls}
              inputMode="numeric"
              value={rate}
              disabled={disabled}
              onChange={(e) => setRate(e.target.value)}
            />
          </Field>
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label={pct(2)}>
          <input
            className={cls}
            value={code}
            disabled={disabled || !!choice}
            onChange={(e) => setCode(e.target.value)}
          />
        </Field>
        <Field label={pct(3)}>
          <input
            className={cls}
            value={name}
            disabled={disabled}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label={pct(4)}>
          <input
            className={cls}
            value={currency}
            disabled={disabled || !!choice}
            maxLength={3}
            onChange={(e) => setCurrency(e.target.value.toUpperCase())}
          />
        </Field>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {(['perClaim', 'monthly', 'yearly'] as const).map((key, i) => (
          <div key={key} className="space-y-2">
            <Field label={pct(5 + i)}>
              <select
                className={cls}
                value={limits[key].mode}
                disabled={disabled}
                onChange={(e) =>
                  changeLimit(
                    key,
                    e.target.value === 'limited'
                      ? { mode: 'limited', cents: 0 }
                      : { mode: e.target.value as 'unset' | 'unlimited' }
                  )
                }
              >
                <option value="unset">{pct(8)}</option>
                <option value="unlimited">{pct(9)}</option>
                <option value="limited">{pct(10)}</option>
              </select>
            </Field>
            {limits[key].mode === 'limited' && (
              <Field label={pct(11)}>
                <input
                  className={cls}
                  type="number"
                  min="0"
                  step="1"
                  disabled={disabled}
                  value={limits[key].cents ?? ''}
                  onChange={(e) =>
                    changeLimit(key, {
                      mode: 'limited',
                      cents:
                        e.target.value === ''
                          ? undefined
                          : Number(e.target.value),
                    })
                  }
                />
              </Field>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        {mode === 'receipt' && (
          <label>
            <input
              type="checkbox"
              checked={receiptRequired}
              disabled={disabled}
              onChange={(e) => setReceiptRequired(e.target.checked)}
            />{' '}
            {pct(12)}
          </label>
        )}
        <label>
          <input
            type="checkbox"
            checked={prorate}
            disabled={disabled}
            onChange={(e) => setProrate(e.target.checked)}
          />{' '}
          {pct(13)}
        </label>
      </div>
      <details>
        <summary>{pct(15)}</summary>
        <div className="grid gap-2 md:grid-cols-4">
          {locales.map((l) => (
            <Field key={l} label={l.toUpperCase()}>
              <input
                className={cls}
                maxLength={100}
                value={translations[l] || ''}
                disabled={disabled}
                onChange={(e) =>
                  setTranslations((v) => ({ ...v, [l]: e.target.value }))
                }
              />
            </Field>
          ))}
        </div>
      </details>
      {invalid && (
        <p role="alert">
          {pct(2)} / {pct(3)} / {pct(4)} / {pct(11)}
        </p>
      )}
      {saved !== null && (
        <p role="status">
          {pct(16)} · {pct(17)} {saved}
        </p>
      )}
      <Button disabled={disabled} onClick={publish}>
        {pct(14)}
      </Button>
    </section>
  );
}
