import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';

import { money } from '../workspace/helpers';
import type {
  BankExportView,
  EligiblePayroll,
  SubmitBankCommand,
} from './types';

type PlanLine = {
  key: string;
  method: 'bank' | 'cash' | 'cheque';
  beneficiaryId?: string;
  amountCents: number;
};
type Plan = {
  id: string;
  version: number;
  status: 'draft' | 'cancelled';
  paymentOn: string;
  amountCents: number;
  payrollVersion: number;
  ruleId: string;
  ruleVersion: number;
  ruleRevision: number;
  snapshot: {
    rule: { expectedAccounts: { id: string; version: number }[] };
    allocations: PlanLine[];
  };
};
type Cursor = { createdAt: number; id: string };
type PlanPage = {
  active: Plan | null;
  items: Plan[];
  nextCursor: Cursor | null;
};
type Preview = {
  payrollId: string;
  payrollVersion: number;
  ruleId: string;
  ruleVersion: number;
  amountCents: number;
  advisory: true;
};
export function SplitPlanDrafts({
  companyId,
  identityScope,
  data,
  payroll,
  preview,
  paymentOn,
  canCreate,
  busy,
  submit,
  currentRules,
}: {
  companyId: string;
  identityScope: string;
  data: BankExportView;
  payroll?: EligiblePayroll;
  preview: Preview | null;
  paymentOn: string;
  canCreate: boolean;
  busy: boolean;
  submit: SubmitBankCommand;
  currentRules?: { id: string; version: number; isCurrent: boolean }[];
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const scope = `${companyId}:${payroll?.id ?? ''}`;
  const [paging, setPaging] = useState<{
    scope: string;
    cursors: Array<Cursor | null>;
  }>({ scope, cursors: [null] });
  const cursors = paging.scope === scope ? paging.cursors : [null];
  const cursor = cursors[cursors.length - 1];
  const plans = useQuery({
    queryKey: ['hr-split-plans', identityScope, companyId, payroll?.id, cursor],
    queryFn: () =>
      apiPost<PlanPage>('/api/hr/bank-exports', {
        companyId,
        action: 'splitPlan.page',
        payrollId: payroll!.id,
        ...(cursor ? { cursor } : {}),
      }),
    enabled: !!identityScope && !!payroll && canCreate,
    gcTime: 0,
    retry: false,
  });
  // A cached draft must not remain visible while access is being rechecked or
  // after the server denies it. The query may retain data on a refetch error.
  const visiblePlans =
    !plans.isFetching && !plans.error ? plans.data : undefined;
  const active = visiblePlans?.active;
  const disabled =
    busy ||
    pending ||
    !canCreate ||
    plans.isLoading ||
    plans.isFetching ||
    !!plans.error;
  async function save() {
    if (
      !payroll ||
      !preview ||
      preview.payrollId !== payroll.id ||
      preview.payrollVersion !== payroll.version ||
      active
    ) {
      setError(m['hr.bankExport.validationFailed']());
      return;
    }
    setPending(true);
    setError('');
    try {
      await submit({
        action: 'splitPlan.draft',
        ruleId: preview.ruleId,
        ruleVersion: preview.ruleVersion,
        payrollId: preview.payrollId,
        payrollVersion: preview.payrollVersion,
        amountCents: preview.amountCents,
        paymentOn,
      });
      await plans.refetch();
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
  async function cancel() {
    if (!active || !reason.trim()) {
      setError(m['hr.bankExport.draftReasonRequired']());
      return;
    }
    setPending(true);
    setError('');
    try {
      await submit({
        action: 'splitPlan.cancel',
        id: active.id,
        version: active.version,
        reason: reason.trim(),
      });
      setReason('');
      await plans.refetch();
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
  if (!payroll || !canCreate) return null;
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <h3 className="font-semibold">{m['hr.bankExport.draftTitle']()}</h3>
      <p className="text-muted-foreground text-sm leading-6">
        {m['hr.bankExport.draftHelp']()}
      </p>
      {plans.error && (
        <div role="alert" className="text-destructive space-y-2 text-sm">
          <p>{m['hr.bankExport.draftLoadFailed']()}</p>
          <Button
            type="button"
            variant="outline"
            disabled={plans.isFetching}
            onClick={() => void plans.refetch()}
          >
            {m['hr.bankExport.retry']()}
          </Button>
        </div>
      )}
      {visiblePlans &&
        (active ? (
          <div className="space-y-2 text-sm">
            <p className="font-medium">
              {m['hr.bankExport.draftActive']()} · {active.paymentOn} ·{' '}
              {money(active.amountCents)} · r{active.ruleRevision}
            </p>
            {(active.payrollVersion !== payroll.version ||
              (currentRules &&
                !currentRules.some(
                  (r) =>
                    r.id === active.ruleId &&
                    r.version === active.ruleVersion &&
                    r.isCurrent
                ))) && (
              <p role="status" className="text-destructive">
                {m['hr.bankExport.draftStale']()}
              </p>
            )}
            {active.snapshot.allocations.map((line) => {
              const expected = active.snapshot.rule.expectedAccounts.find(
                (a) => a.id === line.beneficiaryId
              );
              const account = data.beneficiaries.find(
                (a) =>
                  a.id === line.beneficiaryId &&
                  a.personId === payroll.personId &&
                  a.version === expected?.version &&
                  a.confirmed
              );
              const label =
                line.method === 'bank'
                  ? m['hr.bankExport.splitBankLabel']() +
                    (account
                      ? ' ' +
                        m['hr.bankExport.accountSlot']({
                          slot: account.slot ?? 1,
                        }) +
                        ' · ' +
                        account.accountMasked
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
            {active.snapshot.rule.expectedAccounts.some(
              (old) =>
                !data.beneficiaries.some(
                  (a) =>
                    a.id === old.id &&
                    a.personId === payroll.personId &&
                    a.version === old.version &&
                    a.confirmed
                )
            ) && (
              <p role="status" className="text-destructive">
                {m['hr.bankExport.ruleAccountChanged']()}
              </p>
            )}
            <label className="block space-y-1">
              <span>{m['hr.bankExport.draftReason']()}</span>
              <input
                className="bg-background w-full rounded-md border p-2"
                maxLength={500}
                value={reason}
                disabled={disabled}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => void cancel()}
            >
              {m['hr.bankExport.draftCancel']()}
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={disabled || !preview}
            onClick={() => void save()}
          >
            {m['hr.bankExport.draftSave']()}
          </Button>
        ))}
      {visiblePlans &&
        (visiblePlans.items.length ||
          cursors.length > 1 ||
          visiblePlans.nextCursor) && (
          <details className="text-sm">
            <summary>{m['hr.bankExport.draftHistory']()}</summary>
            {visiblePlans.items.map((p) => (
              <p key={p.id}>
                {p.paymentOn} · {money(p.amountCents)} · r{p.ruleRevision} ·{' '}
                {m['hr.bankExport.draftCancelled']()}
              </p>
            ))}
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={plans.isFetching || cursors.length === 1}
                onClick={() =>
                  setPaging({ scope, cursors: cursors.slice(0, -1) })
                }
              >
                {m['hr.bankExport.openDraftPrevious']()}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={plans.isFetching || !visiblePlans.nextCursor}
                onClick={() => {
                  if (visiblePlans.nextCursor)
                    setPaging({
                      scope,
                      cursors: [...cursors, visiblePlans.nextCursor],
                    });
                }}
              >
                {m['hr.bankExport.openDraftNext']()}
              </Button>
            </div>
          </details>
        )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
