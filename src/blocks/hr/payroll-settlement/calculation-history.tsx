import { useState } from 'react';

import type {
  PayrollSettlementCalculationVersion,
  PayrollSettlementReadResult,
} from '@/config/hr/payroll-settlement';
import { Button } from '@/components/ui/button';

import { Empty, Notice, Pager, pt, QueryBody, timestamp } from './common';
import { DetailPages } from './detail-pages';
import { Totals } from './results';
import { usePayrollQuery, type PayrollContext } from './use-payroll';
import { WindowDetailPages } from './window-results';

export function CalculationHistory({
  ctx,
  id,
  expectedPayrollVersion,
  window = false,
  timezone = 'Asia/Singapore',
}: {
  ctx: PayrollContext;
  id: string;
  expectedPayrollVersion: number;
  window?: boolean;
  timezone?: string;
}) {
  const [page, setPage] = useState(1),
    [selected, setSelected] =
      useState<PayrollSettlementCalculationVersion | null>(null),
    [tab, setTab] = useState<
      | 'lines'
      | 'sources'
      | 'timeProvenances'
      | 'timeSlices'
      | 'deferredAllowances'
    >('lines');
  const q = usePayrollQuery<PayrollSettlementReadResult['calculations']>(
    ctx,
    'calculations',
    {
      scope: 'management',
      id,
      expectedPayrollVersion: String(expectedPayrollVersion),
      page: String(page),
      pageSize: '20',
    }
  );
  return (
    <section className="space-y-4">
      <Notice>{pt('historyHelp')}</Notice>
      <QueryBody query={q}>
        {(d) => (
          <>
            {d.items.map((x) => (
              <article key={x.id} className="space-y-2 rounded border p-4">
                <h4>
                  {pt('calculationRevision')} {x.revision} ·{' '}
                  {timestamp(x.createdAt, timezone)} ·{' '}
                  {pt(x.isCurrent ? 'latestCalculation' : 'savedCalculation')}
                </h4>
                {x.canOpenRecord && (
                  <Button variant="outline" onClick={() => setSelected(x)}>
                    {pt('open')}
                  </Button>
                )}
              </article>
            ))}
            {!d.items.length && <Empty>{pt('empty')}</Empty>}
            <Pager
              page={d.page}
              pageSize={d.pageSize}
              total={d.total}
              onPage={(n) => {
                setSelected(null);
                setPage(n);
              }}
            />
            {selected &&
              d.items.some((x) => x.id === selected.id && x.canOpenRecord) && (
                <section className="space-y-4 rounded-xl border p-4">
                  <h3>
                    {pt('savedCalculation')} · {selected.revision}
                  </h3>
                  <Totals value={selected.totals} />
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        'lines',
                        'sources',
                        'timeProvenances',
                        'timeSlices',
                        ...(window ? ['deferredAllowances' as const] : []),
                      ] as const
                    ).map((x) => (
                      <Button
                        key={x}
                        variant={tab === x ? 'secondary' : 'outline'}
                        onClick={() => setTab(x)}
                      >
                        {pt(x)}
                      </Button>
                    ))}
                  </div>
                  {tab === 'deferredAllowances' ? (
                    <WindowDetailPages
                      key={selected.id + tab}
                      ctx={ctx}
                      id={id}
                      scope="management"
                      view={tab}
                      calculationId={selected.id}
                      expectedPayrollVersion={expectedPayrollVersion}
                      timezone={timezone}
                    />
                  ) : (
                    <DetailPages
                      key={selected.id + tab}
                      ctx={ctx}
                      id={id}
                      scope="management"
                      view={tab}
                      calculationId={selected.id}
                      expectedPayrollVersion={expectedPayrollVersion}
                      timezone={timezone}
                    />
                  )}
                </section>
              )}
          </>
        )}
      </QueryBody>
    </section>
  );
}
