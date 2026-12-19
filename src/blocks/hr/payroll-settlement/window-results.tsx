import { useState } from 'react';

import { Link } from '@/core/i18n/navigation';
import type { PayrollSettlementScope } from '@/config/hr/payroll-settlement';
import type {
  PayrollWindowDeferredAllowance,
  PayrollWindowRounding,
  PayrollWindowsReadResult,
} from '@/config/hr/payroll-windows';
import { buttonVariants } from '@/components/ui/button';

import {
  calendarMonth,
  Empty,
  ErrorNotice,
  exactQuantity,
  Issues,
  money,
  Notice,
  Pager,
  pt,
  QueryBody,
  Summary,
  timestamp,
} from './common';
import { usePayrollQuery, type PayrollContext } from './use-payroll';

export function WindowRounding({ value: r }: { value: PayrollWindowRounding }) {
  return (
    <details className="space-y-3 rounded border p-3 text-sm">
      <summary>
        {pt('monthlyRounding')} · {calendarMonth(r.naturalMonth)}
      </summary>
      <div className="space-y-3 pt-3">
        <Notice>{pt('monthlyRoundingHelp')}</Notice>
        <Summary
          rows={[
            [pt('exactMinorUnits'), exactQuantity(r.current.exactMinorUnits)],
            [pt('standaloneRounded'), money(r.current.standaloneRoundedCents)],
            [pt('allocatedThisWindow'), money(r.current.allocatedCents)],
            [
              pt('roundingAdjustment'),
              money(r.current.roundingAdjustmentCents),
            ],
            [pt('rounding'), pt(r.rounding)],
          ]}
        />
        {r.disclosure === 'complete' && r.prior && r.cumulative && (
          <Summary
            rows={[
              [pt('priorExact'), exactQuantity(r.prior.exactMinorUnits)],
              [pt('priorRounded'), money(r.prior.roundedCents)],
              [
                pt('cumulativeExact'),
                exactQuantity(r.cumulative.exactMinorUnits),
              ],
              [pt('cumulativeRounded'), money(r.cumulative.roundedCents)],
            ]}
          />
        )}
      </div>
    </details>
  );
}

export function DeferredAllowance({
  ctx,
  value: v,
}: {
  ctx: PayrollContext;
  value: PayrollWindowDeferredAllowance;
}) {
  return (
    <article className="space-y-3 rounded border p-4">
      <h4 className="font-medium">
        {v.label} · {calendarMonth(v.naturalMonth)}
      </h4>
      <Issues codes={[v.reasonCode]} />
      {v.canOpenRecord ? (
        <Link
          className={buttonVariants({ variant: 'outline' })}
          href={
            '/hr-work-quantities?' +
            new URLSearchParams({
              companyId: ctx.companyId,
              statementId: v.statementId,
            })
          }
        >
          {pt('openSource')}
        </Link>
      ) : (
        <Notice>{pt('sourceSummaryOnly')}</Notice>
      )}
    </article>
  );
}

export function WindowDetailPages({
  ctx,
  id,
  scope,
  view,
  calculationId,
  expectedPublicationId,
  expectedPublicationContentVersion,
  expectedPayrollVersion,
  requirePublicationBinding = false,
  timezone = 'Asia/Singapore',
}: {
  ctx: PayrollContext;
  id: string;
  scope: PayrollSettlementScope;
  view: 'roundingAllocations' | 'deferredAllowances';
  calculationId?: string;
  expectedPublicationId?: string;
  expectedPublicationContentVersion?: number;
  expectedPayrollVersion?: number;
  requirePublicationBinding?: boolean;
  timezone?: string;
}) {
  const [page, setPage] = useState(1);
  const missingBinding =
    requirePublicationBinding &&
    (!expectedPublicationId ||
      !expectedPublicationContentVersion ||
      !calculationId);
  const q = usePayrollQuery<PayrollWindowsReadResult[typeof view]>(
    ctx,
    view,
    {
      id,
      scope,
      page: String(page),
      pageSize: '20',
      ...(calculationId ? { calculationId } : {}),
      ...(expectedPublicationId && expectedPublicationContentVersion
        ? {
            expectedPublicationId,
            expectedPublicationContentVersion: String(
              expectedPublicationContentVersion
            ),
          }
        : {}),
      ...(expectedPayrollVersion
        ? { expectedPayrollVersion: String(expectedPayrollVersion) }
        : {}),
    },
    !missingBinding
  );
  if (missingBinding)
    return <ErrorNotice error={new Error(pt('sourceUnavailable'))} />;
  return (
    <QueryBody query={q}>
      {(d) => (
        <section className="space-y-3">
          {view === 'deferredAllowances'
            ? (d as PayrollWindowsReadResult['deferredAllowances']).items.map(
                (x) => (
                  <DeferredAllowance
                    key={x.statementId + ':' + x.occurrenceKey + ':' + x.code}
                    ctx={ctx}
                    value={x}
                  />
                )
              )
            : (d as PayrollWindowsReadResult['roundingAllocations']).items.map(
                (x) => (
                  <article key={x.id} className="space-y-2 rounded border p-4">
                    <p>
                      {pt('roundingKind.' + x.kind)} ·{' '}
                      {timestamp(x.createdAt, timezone)}
                    </p>
                    <WindowRounding value={x.rounding} />
                  </article>
                )
              )}
          {!d.items.length && <Empty>{pt('empty')}</Empty>}
          <Pager
            page={d.page}
            pageSize={d.pageSize}
            total={d.total}
            onPage={setPage}
          />
        </section>
      )}
    </QueryBody>
  );
}
