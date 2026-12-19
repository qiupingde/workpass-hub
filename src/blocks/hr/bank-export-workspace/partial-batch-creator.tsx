import { useRef, useState } from 'react';

import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';

import { money, today } from '../workspace/helpers';
import {
  profileReady,
  type BankExportView,
  type SubmitBankCommand,
} from './types';

const inputClass = 'bg-background w-full rounded-md border p-2';
function cents(value: string): number | null {
  const match = /^(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
}

/** One explicit bank instruction. It does not apply the separate split preview. */
export function PartialBatchCreator({
  data,
  busy,
  canCreate,
  submit,
  onCreated,
}: {
  data: BankExportView;
  busy: boolean;
  canCreate: boolean;
  submit: SubmitBankCommand;
  onCreated: (id: string) => void;
}) {
  const [payrollId, setPayrollId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [profileId, setProfileId] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(today());
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const selected = useRef<{
    payrollVersion: number;
    beneficiaryVersion: number;
    beneficiaryId: string;
  } | null>(null);
  const payrolls = data.eligiblePayrolls.filter(
    (row) => row.currency === 'SGD' && row.payableCents > 0
  );
  const payroll = payrolls.find((row) => row.id === payrollId);
  const accounts = data.beneficiaries.filter(
    (row) => row.personId === payroll?.personId && row.confirmed
  );
  const account = accounts.find((row) => row.id === accountId);
  const profiles = data.profiles.filter(profileReady);
  const disabled = busy || pending || !canCreate;
  async function createInstruction() {
    const value = cents(amount);
    if (
      !payroll ||
      !account ||
      !selected.current ||
      !profiles.some((p) => p.id === profileId) ||
      !reference.trim() ||
      reference.trim().length > 100 ||
      value === null ||
      value < 1 ||
      value > 100_000_000 ||
      value > payroll.payableCents ||
      !paymentDate
    ) {
      setError(m['hr.bankExport.partialInvalid']());
      return;
    }
    if (
      selected.current.payrollVersion !== payroll.version ||
      selected.current.beneficiaryId !== account.id ||
      selected.current.beneficiaryVersion !== account.version
    ) {
      selected.current = null;
      setAccountId('');
      setError(m['hr.bankExport.validationFailed']());
      return;
    }
    setError('');
    setPending(true);
    try {
      const result = await submit({
        action: 'batch.createPartial',
        profileId,
        payrollIds: [payroll.id],
        paymentDate,
        reference: reference.trim(),
        expectedRecipients: [
          {
            payrollId: payroll.id,
            payrollVersion: payroll.version,
            beneficiaryId: account.id,
            beneficiaryVersion: account.version,
            amountCents: value,
          },
        ],
      });
      if (result.id) onCreated(result.id);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : m['hr.bankExport.validationFailed']()
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="bg-card space-y-4 rounded-xl border p-5 md:p-6">
      <h2 className="text-xl font-semibold">
        {m['hr.bankExport.partialTitle']()}
      </h2>
      <p className="text-muted-foreground text-sm leading-6">
        {m['hr.bankExport.partialHelp']()}
      </p>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void createInstruction();
        }}
      >
        <div className="grid gap-3 md:grid-cols-3">
          <label className="space-y-1 text-sm">
            <span>{m['hr.bankExport.employee']()}</span>
            <select
              className={inputClass}
              value={payrollId}
              disabled={disabled}
              onChange={(e) => {
                setPayrollId(e.target.value);
                setAccountId('');
                selected.current = null;
              }}
            >
              <option value="">—</option>
              {payrolls.map((row) => (
                <option value={row.id} key={row.id}>
                  {row.employeeName} · {row.period} · {money(row.payableCents)}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>{m['hr.bankExport.partialAccount']()}</span>
            <select
              className={inputClass}
              value={accountId}
              disabled={disabled || !payroll}
              onChange={(e) => {
                const next = accounts.find((row) => row.id === e.target.value);
                setAccountId(e.target.value);
                selected.current =
                  next && payroll
                    ? {
                        payrollVersion: payroll.version,
                        beneficiaryVersion: next.version,
                        beneficiaryId: next.id,
                      }
                    : null;
              }}
            >
              <option value="">—</option>
              {accounts.map((row) => (
                <option value={row.id} key={row.id}>
                  {m['hr.bankExport.accountSlot']({ slot: row.slot ?? 1 })} ·{' '}
                  {row.bankBic} · {row.accountMasked}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>{m['hr.bankExport.amount']()} (SGD)</span>
            <input
              className={inputClass}
              inputMode="decimal"
              maxLength={10}
              value={amount}
              disabled={disabled}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span>{m['hr.bankExport.payerProfile']()}</span>
            <select
              className={inputClass}
              value={profileId}
              disabled={disabled}
              onChange={(e) => setProfileId(e.target.value)}
            >
              <option value="">—</option>
              {profiles.map((row) => (
                <option value={row.id} key={row.id}>
                  {row.label} · {row.bankId} · r{row.revision} ·{' '}
                  {row.debitAccountMasked}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>{m['hr.bankExport.paymentDate']()}</span>
            <input
              className={inputClass}
              type="date"
              value={paymentDate}
              disabled={disabled}
              onChange={(e) => setPaymentDate(e.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span>{m['hr.bankExport.reference']()}</span>
            <input
              className={inputClass}
              maxLength={100}
              value={reference}
              disabled={disabled}
              onChange={(e) => setReference(e.target.value)}
            />
          </label>
        </div>
        <Button type="submit" disabled={disabled}>
          {m['hr.bankExport.previewBatch']()}
        </Button>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}
