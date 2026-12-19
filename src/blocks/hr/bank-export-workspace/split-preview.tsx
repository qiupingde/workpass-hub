import { useEffect, useRef, useState } from 'react';

import { apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';

import { money, today } from '../workspace/helpers';
import type { BankExportView } from './types';

type Preview = {
  payrollId: string;
  payrollVersion: number;
  amountCents: number;
  advisory: true;
  lines: Array<{ key: string; amountCents: number }>;
};
/** Parse decimal user input without floating-point money or percentage arithmetic. */
function decimalHundred(value: string): number | null {
  const match = /^(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
}
export function SplitPreview({
  companyId,
  data,
  canCreate,
}: {
  companyId: string;
  data: BankExportView;
  canCreate: boolean;
}) {
  const payrolls = data.eligiblePayrolls.filter(
    (p) => p.currency === 'SGD' && p.payableCents > 0
  );
  const [selected, setSelected] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentOn, setPaymentOn] = useState(today());
  const [bank, setBank] = useState('100');
  const [bank2, setBank2] = useState('0');
  const [cash, setCash] = useState('0');
  const [cheque, setCheque] = useState('0');
  const [result, setResult] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const generation = useRef(0);
  const row = payrolls.find((p) => p.id === selected);
  const primary = data.beneficiaries.find(
    (b) => b.personId === row?.personId && (b.slot ?? 1) === 1
  );
  const second = data.beneficiaries.find(
    (b) => b.personId === row?.personId && b.slot === 2
  );
  useEffect(() => {
    generation.current++;
    setResult(null);
    setError('');
  }, [
    companyId,
    selected,
    amount,
    paymentOn,
    bank,
    bank2,
    cash,
    cheque,
    row?.version,
    row?.payableCents,
    row?.beneficiaryId,
    row?.beneficiaryConfirmed,
    primary?.id,
    primary?.version,
    primary?.confirmed,
    second?.id,
    second?.version,
    second?.confirmed,
  ]);
  useEffect(
    () => () => {
      generation.current++;
    },
    []
  );
  async function calculate() {
    const cents = decimalHundred(amount),
      b = decimalHundred(bank),
      b2 = decimalHundred(bank2),
      c = decimalHundred(cash),
      q = decimalHundred(cheque);
    if (
      !row ||
      cents === null ||
      cents < 1 ||
      cents > row.payableCents ||
      b === null ||
      b2 === null ||
      c === null ||
      q === null ||
      b + b2 + c + q !== 10000 ||
      (b > 0 && (!row.beneficiaryId || !row.beneficiaryConfirmed)) ||
      (b2 > 0 && (!second || !second.confirmed))
    ) {
      setError(m['hr.bankExport.splitInvalid']());
      setResult(null);
      return;
    }
    const lines = [
      ...(b
        ? [
            {
              key: 'bank',
              method: 'bank',
              beneficiaryId: row.beneficiaryId,
              basisPoints: b,
              remainderPriority: 0,
            },
          ]
        : []),
      ...(b2
        ? [
            {
              key: 'bank2',
              method: 'bank',
              beneficiaryId: second!.id,
              basisPoints: b2,
              remainderPriority: 1,
            },
          ]
        : []),
      ...(c
        ? [
            {
              key: 'cash',
              method: 'cash',
              basisPoints: c,
              remainderPriority: 2,
            },
          ]
        : []),
      ...(q
        ? [
            {
              key: 'cheque',
              method: 'cheque',
              basisPoints: q,
              remainderPriority: 3,
            },
          ]
        : []),
    ];
    const requestGeneration = generation.current;
    setError('');
    setResult(null);
    setPending(true);
    try {
      const value = await apiPost<Preview>('/api/hr/bank-exports', {
        companyId,
        action: 'split.preview',
        payrollId: row.id,
        payrollVersion: row.version,
        amountCents: cents,
        paymentOn,
        rule: { startsOn: paymentOn, endsOn: paymentOn, lines },
      });
      if (generation.current !== requestGeneration) return;
      if (
        !value ||
        value.advisory !== true ||
        value.payrollId !== row.id ||
        value.payrollVersion !== row.version ||
        value.amountCents !== cents ||
        !Array.isArray(value.lines) ||
        value.lines.length !== lines.length ||
        value.lines.some(
          (x) =>
            !Number.isSafeInteger(x.amountCents) ||
            x.amountCents < 0 ||
            !lines.some((line) => line.key === x.key)
        ) ||
        new Set(value.lines.map((x) => x.key)).size !== lines.length ||
        value.lines.reduce((n, x) => n + x.amountCents, 0) !== cents
      )
        throw new Error(m['hr.bankExport.validationFailed']());
      setResult(value);
    } catch (caught) {
      if (generation.current === requestGeneration)
        setError(
          caught instanceof Error
            ? caught.message
            : m['hr.bankExport.validationFailed']()
        );
    } finally {
      setPending(false);
    }
  }
  const disabled = pending || !canCreate;
  return (
    <section className="bg-card space-y-4 rounded-xl border p-5 md:p-6">
      <h2 className="text-xl font-semibold">
        {m['hr.bankExport.splitTitle']()}
      </h2>
      <p className="text-muted-foreground text-sm">
        {m['hr.bankExport.splitDescription']()}
      </p>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span>{m['hr.bankExport.employee']()}</span>
          <select
            className="bg-background w-full rounded-md border p-2"
            value={selected}
            disabled={disabled}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">—</option>
            {payrolls.map((p) => (
              <option key={p.id} value={p.id}>
                {p.employeeName} · {p.period} · {money(p.payableCents)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span>{m['hr.bankExport.amount']()} (SGD)</span>
          <input
            className="bg-background w-full rounded-md border p-2"
            inputMode="decimal"
            value={amount}
            maxLength={10}
            disabled={disabled}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span>{m['hr.bankExport.paymentDate']()}</span>
          <input
            className="bg-background w-full rounded-md border p-2"
            type="date"
            value={paymentOn}
            disabled={disabled}
            onChange={(e) => setPaymentOn(e.target.value)}
          />
        </label>
        {(
          [
            [
              m['hr.bankExport.splitBankLabel']() +
                ' ' +
                m['hr.bankExport.accountSlot']({ slot: 1 }) +
                ' %',
              bank,
              setBank,
            ],
            [
              m['hr.bankExport.splitBankLabel']() +
                ' ' +
                m['hr.bankExport.accountSlot']({ slot: 2 }) +
                ' %',
              bank2,
              setBank2,
            ],
            [m['hr.bankExport.splitCashPercent'](), cash, setCash],
            [m['hr.bankExport.splitChequePercent'](), cheque, setCheque],
          ] as const
        ).map(([label, value, change]) => (
          <label key={label} className="space-y-1 text-sm">
            <span>{label}</span>
            <input
              className="bg-background w-full rounded-md border p-2"
              inputMode="decimal"
              maxLength={6}
              value={value}
              disabled={disabled}
              onChange={(e) => change(e.target.value)}
            />
          </label>
        ))}
      </div>
      <Button
        type="button"
        disabled={disabled || !row}
        onClick={() => void calculate()}
      >
        {m['hr.bankExport.splitPreview']()}
      </Button>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {result && (
        <div role="status" className="space-y-2 rounded-md border p-4">
          <p>{m['hr.bankExport.splitResult']()}</p>
          {result.lines.map((line) => (
            <p key={line.key}>
              {line.key === 'bank'
                ? m['hr.bankExport.splitBankLabel']() +
                  ' ' +
                  m['hr.bankExport.accountSlot']({ slot: 1 })
                : line.key === 'bank2'
                  ? m['hr.bankExport.splitBankLabel']() +
                    ' ' +
                    m['hr.bankExport.accountSlot']({ slot: 2 })
                  : line.key === 'cash'
                    ? m['hr.bankExport.splitCashLabel']()
                    : m['hr.bankExport.splitChequeLabel']()}{' '}
              · {money(line.amountCents)}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
