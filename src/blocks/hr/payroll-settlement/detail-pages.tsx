import { useState } from 'react';

import type {
  PayrollSettlementDetail,
  PayrollSettlementReadResult,
  PayrollSettlementScope,
} from '@/config/hr/payroll-settlement';

import { ReleaseAllocation } from './advance-allocation';
import {
  calendarDate,
  Empty,
  ErrorNotice,
  money,
  Notice,
  Pager,
  pt,
  QueryBody,
  Summary,
  timestamp,
} from './common';
import { ReversePayment } from './finance-actions';
import { LineCard, ProvenanceCard, SliceCard, SourceCard } from './results';
import { usePayrollQuery, type PayrollContext } from './use-payroll';

type View =
  | 'lines'
  | 'sources'
  | 'timeProvenances'
  | 'timeSlices'
  | 'allocations'
  | 'payments';
export function DetailPages({
  ctx,
  scope,
  id,
  view,
  calculationId,
  expectedPublicationId,
  expectedPublicationContentVersion,
  expectedPayrollVersion,
  requirePublicationBinding = false,
  timezone = 'Asia/Singapore',
}: {
  ctx: PayrollContext;
  scope: PayrollSettlementScope;
  id: string;
  view: View;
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
  const q = usePayrollQuery<PayrollSettlementReadResult[View]>(
    ctx,
    view,
    {
      scope,
      id,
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
      page: String(page),
      pageSize: '20',
    },
    !missingBinding
  );
  if (missingBinding)
    return <ErrorNotice error={new Error(pt('sourceUnavailable'))} />;
  return (
    <QueryBody query={q}>
      {(d) => (
        <section className="space-y-3">
          {view === 'lines'
            ? (['earning', 'deduction'] as const).map((kind) => {
                const rows = (
                  d as PayrollSettlementReadResult['lines']
                ).items.filter((x) => x.type === kind);
                return rows.length ? (
                  <section key={kind} className="space-y-3">
                    <h3 className="border-b pb-3 text-lg font-semibold">
                      {pt(
                        'readability.' +
                          (kind === 'earning' ? 'earnings' : 'deductions')
                      )}
                    </h3>
                    {rows.map((x) => (
                      <LineCard key={x.id} value={x} />
                    ))}
                  </section>
                ) : null;
              })
            : view === 'sources'
              ? (d as PayrollSettlementReadResult['sources']).items.map((x) => (
                  <SourceCard key={x.reference.key} ctx={ctx} value={x} />
                ))
              : view === 'timeProvenances'
                ? (
                    d as PayrollSettlementReadResult['timeProvenances']
                  ).items.map((x) => <ProvenanceCard key={x.id} value={x} />)
                : view === 'timeSlices'
                  ? (d as PayrollSettlementReadResult['timeSlices']).items.map(
                      (x) => <SliceCard key={x.id} value={x} />
                    )
                  : view === 'allocations'
                    ? (
                        d as PayrollSettlementReadResult['allocations']
                      ).items.map((x) => (
                        <article
                          key={x.id}
                          className="space-y-3 rounded border p-4"
                        >
                          <Summary
                            rows={[
                              [pt('amount'), money(x.amountCents)],
                              [
                                pt('adoptedAmount'),
                                x.adoptedAmountCents === null
                                  ? pt('notRecorded')
                                  : money(x.adoptedAmountCents),
                              ],
                              [pt('status'), pt(x.currentStatus)],
                              [
                                pt('adoptedAt'),
                                timestamp(x.adoptedAt, timezone),
                              ],
                              [
                                pt('observedAt'),
                                timestamp(x.observedAt, timezone),
                              ],
                              [
                                pt('installment'),
                                x.installment
                                  ? `${x.installment.number}/${x.installment.count}`
                                  : pt('noInstallment'),
                              ],
                            ]}
                          />
                          <ReleaseAllocation value={x} payrollId={id} />
                        </article>
                      ))
                    : (d as PayrollSettlementReadResult['payments']).items.map(
                        (x) => (
                          <article
                            key={x.id}
                            className="space-y-3 rounded border p-4"
                          >
                            <Summary
                              rows={[
                                [pt('kind'), pt(x.kind)],
                                [pt('amount'), money(x.amountCents)],
                                [pt('paidOn'), calendarDate(x.paidOn)],
                                [pt('method'), pt(x.method)],
                                [pt('status'), pt(x.status)],
                              ]}
                            />
                            <ReversePayment value={x} payrollId={id} />
                            {x.managementReference && (
                              <p>
                                {pt('reference')}: {x.managementReference}
                              </p>
                            )}
                            {x.managementReason && (
                              <p>
                                {pt('managementReason')}: {x.managementReason}
                              </p>
                            )}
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
