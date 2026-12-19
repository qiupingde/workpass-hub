import { useState } from 'react';

import { Link } from '@/core/i18n/navigation';
import type {
  PayrollAdjustmentDetail,
  PayrollAdjustmentQueryResult,
  PayrollAdjustmentScope,
} from '@/config/hr/payroll-adjustments';

import { SourceCard } from '../payroll-settlement/results';
import { ReverseCashReturn } from './cash-returns';
import {
  amount,
  at,
  Empty,
  Notice,
  Pager,
  QueryBody,
  Summary,
  timestamp,
} from './common';
import { AdjustmentLine } from './results';
import { useAdjustmentQuery, type AdjustmentContext } from './use-adjustments';

export type AdjustmentDetailTab =
  | 'lines'
  | 'sources'
  | 'publications'
  | 'cashReturns';
export function AdjustmentDetailPages({
  ctx,
  scope,
  value,
  view,
}: {
  ctx: AdjustmentContext;
  scope: PayrollAdjustmentScope;
  value: PayrollAdjustmentDetail;
  view: AdjustmentDetailTab;
}) {
  const [page, setPage] = useState(1);
  const q = useAdjustmentQuery(ctx, view, {
    id: value.id,
    scope,
    page: String(page),
    pageSize: '20',
    ...(view === 'lines' || view === 'sources'
      ? { calculationId: value.calculationId }
      : {}),
  });
  return (
    <QueryBody query={q}>
      {(data) => (
        <section className="space-y-3">
          {view === 'lines'
            ? (data as PayrollAdjustmentQueryResult['lines']).items.map(
                (item) => (
                  <AdjustmentLine
                    key={item.id}
                    value={item}
                    management={scope === 'management'}
                  />
                )
              )
            : view === 'sources'
              ? (data as PayrollAdjustmentQueryResult['sources']).items.map(
                  (item) => (
                    <SourceCard
                      key={item.reference.key}
                      ctx={ctx}
                      value={item}
                    />
                  )
                )
              : view === 'publications'
                ? (
                    data as PayrollAdjustmentQueryResult['publications']
                  ).items.map((item) => (
                    <article
                      className="space-y-3 rounded border p-4"
                      key={item.id}
                    >
                      <Summary
                        rows={[
                          [at('revision'), item.revision],
                          [at('status'), at('status.' + item.status)],
                          [at('publishedAt'), timestamp(item.publishedAt)],
                          [at('withdrawnAt'), timestamp(item.withdrawnAt)],
                          [
                            at('acknowledgedAt'),
                            item.acknowledgement
                              ? timestamp(item.acknowledgement.acknowledgedAt)
                              : at('notAcknowledged'),
                          ],
                        ]}
                      />
                    </article>
                  ))
                : (
                    data as PayrollAdjustmentQueryResult['cashReturns']
                  ).items.map((item) => (
                    <article
                      key={item.id}
                      className="space-y-3 rounded border p-4"
                    >
                      <Summary
                        rows={[
                          [at('kind'), at('cashKind.' + item.kind)],
                          [at('status'), at('status.' + item.status)],
                          [at('amount'), amount(item.amountCents)],
                          [at('occurredOn'), item.occurredOn],
                          [at('method'), at('method.' + item.method)],
                        ]}
                      />
                      {scope === 'management' && (
                        <>
                          {item.reference && (
                            <p>
                              {at('reference')}: {item.reference}
                            </p>
                          )}
                          {item.reason && (
                            <p>
                              {at('reason')}: {item.reason}
                            </p>
                          )}
                          <ReverseCashReturn
                            value={item}
                            lineageVersion={value.currentSettlement.version}
                          />
                          {item.caseId !== value.id && (
                            <Link
                              href={
                                '/hr-payroll-adjustments?' +
                                new URLSearchParams({
                                  companyId: ctx.companyId,
                                  id: item.caseId,
                                  scope,
                                })
                              }
                              className="text-primary underline"
                            >
                              {at('openAdjustment')}
                            </Link>
                          )}
                        </>
                      )}
                    </article>
                  ))}
          {!data.items.length && <Empty>{at('empty')}</Empty>}
          {view === 'cashReturns' && <Notice>{at('cashHistoryHelp')}</Notice>}
          <Pager
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPage={setPage}
          />
        </section>
      )}
    </QueryBody>
  );
}
