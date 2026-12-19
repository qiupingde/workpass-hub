import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';

import { money, today } from '../workspace/helpers';
import { SplitPlanDrafts } from './split-plan-drafts';
import type { BankExportView, SubmitBankCommand } from './types';

type RuleLine = {
  key: string;
  method: 'bank' | 'cash' | 'cheque';
  beneficiaryId?: string;
};
type Rule = {
  id: string;
  version: number;
  revision: number;
  isCurrent: boolean;
  startsOn: string;
  endsOn: string | null;
  lines: RuleLine[];
  expectedAccounts: { id: string; version: number }[];
};
type Result = {
  payrollId: string;
  payrollVersion: number;
  amountCents: number;
  paymentOn: string;
  advisory: true;
  ruleId: string;
  ruleVersion: number;
  ruleRevision: number;
  lines: Array<RuleLine & { amountCents: number }>;
};
const fieldClass = 'bg-background w-full rounded-md border p-2';
function cents(s: string): number | null {
  const match = /^(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/.exec(s.trim());
  return match
    ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'))
    : null;
}
export function SavedSplitPreview({
  companyId,
  identityScope,
  data,
  canCreate,
  busy,
  submit,
}: {
  companyId: string;
  identityScope: string;
  data: BankExportView;
  canCreate: boolean;
  busy: boolean;
  submit: SubmitBankCommand;
}) {
  const [payrollId, setPayrollId] = useState('');
  const [ruleId, setRuleId] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentOn, setPaymentOn] = useState(today());
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const generation = useRef(0);
  // Keep settled rows selectable so an unreserved draft can still be cancelled.
  const payrolls = data.eligiblePayrolls.filter((p) => p.currency === 'SGD');
  const payroll = payrolls.find((p) => p.id === payrollId);
  const rules = useQuery({
    queryKey: ['hr-split-rules', identityScope, companyId, payroll?.personId],
    queryFn: () =>
      apiPost<Rule[]>('/api/hr/bank-exports', {
        companyId,
        action: 'splitRule.list',
        personId: payroll!.personId,
      }),
    enabled: !!identityScope && !!payroll && canCreate,
    gcTime: 0,
    retry: false,
  });
  const rulesUsable =
    canCreate && !rules.isFetching && !rules.error && !!rules.data;
  const current =
    (rulesUsable ? rules.data : undefined)?.filter(
      (r) =>
        r.isCurrent &&
        r.startsOn <= paymentOn &&
        (!r.endsOn || r.endsOn >= paymentOn)
    ) ?? [];
  const rule = current.find((r) => r.id === ruleId);
  const accountState = data.beneficiaries
    .filter((a) => a.personId === payroll?.personId)
    .map((a) => `${a.id}:${a.version}:${a.confirmed}`)
    .sort()
    .join('|');
  useEffect(() => {
    generation.current++;
    setResult(null);
    setError('');
  }, [
    companyId,
    payrollId,
    ruleId,
    amount,
    paymentOn,
    payroll?.version,
    payroll?.payableCents,
    rules.dataUpdatedAt,
    rules.isFetching,
    rules.isError,
    canCreate,
    accountState,
  ]);
  useEffect(
    () => () => {
      generation.current++;
    },
    []
  );
  async function calculate() {
    const amountCents = cents(amount);
    if (
      !payroll ||
      !rule ||
      amountCents === null ||
      amountCents < 1 ||
      amountCents > 100_000_000 ||
      amountCents > payroll.payableCents
    ) {
      setError(m['hr.bankExport.splitInvalid']());
      setResult(null);
      return;
    }
    const token = generation.current;
    setError('');
    setResult(null);
    setPending(true);
    try {
      const value = await apiPost<Result>('/api/hr/bank-exports', {
        companyId,
        action: 'splitRule.preview',
        payrollId: payroll.id,
        payrollVersion: payroll.version,
        ruleId: rule.id,
        ruleVersion: rule.version,
        amountCents,
        paymentOn,
      });
      if (generation.current !== token) return;
      if (
        !value ||
        value.advisory !== true ||
        value.payrollId !== payroll.id ||
        value.payrollVersion !== payroll.version ||
        value.ruleId !== rule.id ||
        value.ruleVersion !== rule.version ||
        value.ruleRevision !== rule.revision ||
        value.amountCents !== amountCents ||
        value.paymentOn !== paymentOn ||
        !Array.isArray(value.lines) ||
        value.lines.length !== rule.lines.length ||
        value.lines.some(
          (x) =>
            !Number.isSafeInteger(x.amountCents) ||
            x.amountCents < 0 ||
            !rule.lines.some(
              (l) =>
                l.key === x.key &&
                l.method === x.method &&
                l.beneficiaryId === x.beneficiaryId
            )
        ) ||
        new Set(value.lines.map((x) => x.key)).size !== rule.lines.length ||
        value.lines.reduce((n, x) => n + x.amountCents, 0) !== amountCents
      )
        throw new Error(m['hr.bankExport.validationFailed']());
      setResult(value);
    } catch (caught) {
      if (generation.current === token)
        setError(
          caught instanceof Error
            ? caught.message
            : m['hr.bankExport.validationFailed']()
        );
    } finally {
      setPending(false);
    }
  }
  const disabled = busy || pending || !canCreate;
  return (
    <section className="bg-card space-y-4 rounded-xl border p-5 md:p-6">
      <h2 className="text-xl font-semibold">
        {m['hr.bankExport.savedPreviewTitle']()}
      </h2>
      <p className="text-muted-foreground text-sm leading-6">
        {m['hr.bankExport.savedPreviewHelp']()}
      </p>
      <div className="grid gap-3 md:grid-cols-4">
        <label className="space-y-1 text-sm">
          <span>{m['hr.bankExport.employee']()}</span>
          <select
            className={fieldClass}
            value={payrollId}
            disabled={disabled}
            onChange={(e) => {
              setPayrollId(e.target.value);
              setRuleId('');
            }}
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
          <span>{m['hr.bankExport.paymentDate']()}</span>
          <input
            className={fieldClass}
            type="date"
            value={paymentOn}
            disabled={disabled}
            onChange={(e) => {
              setPaymentOn(e.target.value);
              setRuleId('');
            }}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span>{m['hr.bankExport.savedPreviewRule']()}</span>
          <select
            className={fieldClass}
            value={ruleId}
            disabled={disabled || !payroll || !rulesUsable}
            onChange={(e) => setRuleId(e.target.value)}
          >
            <option value="">—</option>
            {current.map((r) => (
              <option key={r.id} value={r.id}>
                {r.startsOn} — {r.endsOn || '∞'} · r{r.revision}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span>{m['hr.bankExport.amount']()} (SGD)</span>
          <input
            className={fieldClass}
            inputMode="decimal"
            maxLength={10}
            value={amount}
            disabled={disabled}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
      </div>
      {rules.error && (
        <div role="alert" className="text-destructive space-y-2 text-sm">
          <p>{m['hr.bankExport.ruleLoadFailed']()}</p>
          <Button
            type="button"
            variant="outline"
            disabled={rules.isFetching || !canCreate}
            onClick={() => void rules.refetch()}
          >
            {m['hr.bankExport.retry']()}
          </Button>
        </div>
      )}
      <Button
        type="button"
        disabled={disabled || !payroll || !rule}
        onClick={() => void calculate()}
      >
        {m['hr.bankExport.splitPreview']()}
      </Button>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {rulesUsable && result && (
        <div role="status" className="space-y-2 rounded-md border p-4">
          <p>
            {m['hr.bankExport.splitResult']()} · r{result.ruleRevision}
          </p>
          {result.lines.map((line) => {
            const a = data.beneficiaries.find(
              (b) =>
                b.id === line.beneficiaryId && b.personId === payroll?.personId
            );
            const label =
              line.method === 'bank'
                ? m['hr.bankExport.splitBankLabel']() +
                  ' ' +
                  (a
                    ? m['hr.bankExport.accountSlot']({ slot: a.slot ?? 1 }) +
                      ' · ' +
                      a.accountMasked
                    : '')
                : line.method === 'cash'
                  ? m['hr.bankExport.splitCashLabel']()
                  : m['hr.bankExport.splitChequeLabel']();
            return (
              <p key={line.key}>
                {label} · {money(line.amountCents)}
              </p>
            );
          })}
        </div>
      )}
      <SplitPlanDrafts
        identityScope={identityScope}
        key={payrollId}
        companyId={companyId}
        data={data}
        payroll={payroll}
        preview={
          rulesUsable &&
          result &&
          rule &&
          result.ruleId === rule.id &&
          result.ruleVersion === rule.version &&
          result.payrollId === payroll?.id &&
          result.payrollVersion === payroll?.version &&
          result.amountCents === cents(amount) &&
          result.paymentOn === paymentOn
            ? result
            : null
        }
        paymentOn={paymentOn}
        canCreate={canCreate}
        busy={busy}
        submit={submit}
        currentRules={rulesUsable ? rules.data : undefined}
      />
    </section>
  );
}
