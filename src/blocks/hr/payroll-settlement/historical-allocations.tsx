import { useState } from 'react';

import type { PayrollWindowsReadResult } from '@/config/hr/payroll-windows';

import {
  Empty,
  ErrorNotice,
  money,
  Pager,
  pt,
  QueryBody,
  timestamp,
} from './common';
import { usePayrollQuery, type PayrollContext } from './use-payroll';

export function HistoricalAllocations({
  ctx,
  id,
  calculationId,
  expectedPublicationId,
  expectedPublicationContentVersion,
  timezone,
}: {
  ctx: PayrollContext;
  id: string;
  calculationId?: string;
  expectedPublicationId?: string;
  expectedPublicationContentVersion?: number;
  timezone: string;
}) {
  const [page, setPage] = useState(1);
  const missingBinding =
    !calculationId ||
    !expectedPublicationId ||
    !expectedPublicationContentVersion;
  const q = usePayrollQuery<PayrollWindowsReadResult['historicalAllocations']>(
    ctx,
    'historicalAllocations',
    {
      scope: 'mine',
      id,
      calculationId: calculationId ?? '',
      expectedPublicationId: expectedPublicationId ?? '',
      expectedPublicationContentVersion: String(
        expectedPublicationContentVersion ?? ''
      ),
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
          {d.items.map((x) => (
            <article key={x.id} className="rounded border p-4 text-sm">
              <p>
                {pt('adoptedAmount')}: {money(x.amountCents)}
              </p>
              <p>
                {pt('adoptedAt')}: {timestamp(x.adoptedAt, timezone)}
              </p>
            </article>
          ))}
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
