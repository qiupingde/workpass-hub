import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';

import { money } from '../workspace/helpers';
import type { SubmitBankCommand } from './types';

type OpenPlan = {
  id: string;
  version: number;
  payrollId: string;
  employeeName: string;
  period: string;
  payrollStatus: string;
  paymentOn: string;
  amountCents: number;
};
type Cursor = { createdAt: number; id: string };
type Page = { items: OpenPlan[]; nextCursor: Cursor | null };
function PlanRow({
  plan,
  busy,
  submit,
}: {
  plan: OpenPlan;
  busy: boolean;
  submit: SubmitBankCommand;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  async function cancel() {
    if (!reason.trim()) {
      setError(m['hr.bankExport.draftReasonRequired']());
      return;
    }
    setError('');
    try {
      await submit({
        action: 'splitPlan.cancel',
        id: plan.id,
        version: plan.version,
        reason: reason.trim(),
      });
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : m['hr.bankExport.validationFailed']()
      );
    }
  }
  return (
    <article className="space-y-2 rounded-lg border p-3 text-sm">
      <p className="font-medium">
        {plan.employeeName} · {plan.period} · {plan.paymentOn} ·{' '}
        {money(plan.amountCents)}
      </p>
      {plan.payrollStatus !== 'approved' && (
        <p className="text-destructive">
          {m['hr.bankExport.openDraftUnavailable']()}
        </p>
      )}
      <label className="block space-y-1">
        <span>{m['hr.bankExport.draftReason']()}</span>
        <input
          className="bg-background w-full rounded-md border p-2"
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <Button type="button" disabled={busy} onClick={() => void cancel()}>
        {m['hr.bankExport.draftCancel']()}
      </Button>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </article>
  );
}
export function OpenSplitPlans({
  companyId,
  identityScope,
  canCreate,
  busy,
  submit,
}: {
  companyId: string;
  identityScope: string;
  canCreate: boolean;
  busy: boolean;
  submit: SubmitBankCommand;
}) {
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  const cursor = cursors[cursors.length - 1];
  const plans = useQuery({
    queryKey: ['hr-open-split-plans', identityScope, companyId, cursor],
    staleTime: 0,
    refetchOnMount: 'always',
    queryFn: () =>
      apiPost<Page>('/api/hr/bank-exports', {
        companyId,
        action: 'splitPlan.openPage',
        ...(cursor ? { cursor } : {}),
      }),
    enabled: canCreate && !!identityScope,
    gcTime: 0,
    retry: false,
  });
  if (!canCreate) return null;
  return (
    <section className="bg-card space-y-3 rounded-xl border p-5">
      <h2 className="text-xl font-semibold">
        {m['hr.bankExport.openDraftTitle']()}
      </h2>
      <p className="text-muted-foreground text-sm">
        {m['hr.bankExport.openDraftHelp']()}
      </p>
      {plans.isFetching ? (
        <p role="status" className="text-sm">
          {m['hr.bankExport.loading']()}
        </p>
      ) : plans.error ? (
        <p role="alert" className="text-destructive">
          {m['hr.bankExport.draftLoadFailed']()}
        </p>
      ) : plans.data?.items.length === 0 ? (
        <p className="text-sm">{m['hr.bankExport.openDraftEmpty']()}</p>
      ) : (
        plans.data?.items.map((p) => (
          <PlanRow
            key={p.id}
            plan={p}
            busy={busy || plans.isFetching}
            submit={submit}
          />
        ))
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={plans.isFetching || cursors.length === 1}
          onClick={() => setCursors((current) => current.slice(0, -1))}
        >
          {m['hr.bankExport.openDraftPrevious']()}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={plans.isFetching || !plans.data?.nextCursor}
          onClick={() => {
            if (plans.data?.nextCursor)
              setCursors((current) => [...current, plans.data!.nextCursor!]);
          }}
        >
          {m['hr.bankExport.openDraftNext']()}
        </Button>
      </div>
    </section>
  );
}
