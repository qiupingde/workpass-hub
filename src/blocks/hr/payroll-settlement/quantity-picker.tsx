import { useState } from 'react';

import type {
  PayrollSettlementPage,
  PayrollSettlementQuantityCandidate,
} from '@/config/hr/payroll-settlement';
import { Button } from '@/components/ui/button';

import { Empty, Issues, Notice, Pager, pt, QueryBody, Toggle } from './common';
import { usePayrollQuery, type PayrollContext } from './use-payroll';

export function QuantityPicker({
  ctx,
  personId,
  period,
  range,
  selected,
  onChange,
}: {
  ctx: PayrollContext;
  personId: string;
  period?: string;
  range?: { startOn: string; endOn: string };
  selected: string[];
  onChange: (v: string[]) => void;
}) {
  const [page, setPage] = useState(1);
  const q = usePayrollQuery<
    PayrollSettlementPage<PayrollSettlementQuantityCandidate>
  >(ctx, 'quantityCandidates', {
    personId,
    ...(range
      ? { startOn: range.startOn, endOn: range.endOn }
      : { period: period ?? '' }),
    page: String(page),
    pageSize: '20',
  });
  return (
    <section className="space-y-3">
      <h3 className="font-semibold">{pt('quantities')}</h3>
      <Notice>
        {pt('quantityHelp')} · {pt('selectedCount')}: {selected.length}
      </Notice>
      {selected.length > 0 && (
        <Button variant="outline" onClick={() => onChange([])}>
          {pt('clearQuantitySelection')}
        </Button>
      )}
      <QueryBody query={q}>
        {(d) => (
          <>
            {d.items.map((x) => (
              <article key={x.id} className="space-y-2 rounded border p-3">
                <Toggle
                  checked={selected.includes(x.id)}
                  disabled={!x.canSelect && !selected.includes(x.id)}
                  label={`${x.startOn} – ${x.endOn} · ${pt('adjustments')}: ${x.adjustmentCount} · ${pt('allowances')}: ${x.allowanceCount}`}
                  onChange={(v) =>
                    onChange(
                      v
                        ? [...selected.filter((id) => id !== x.id), x.id]
                        : selected.filter((id) => id !== x.id)
                    )
                  }
                />
                <Issues codes={x.unavailableCodes} />
              </article>
            ))}
            {!d.items.length && <Empty>{pt('noQuantities')}</Empty>}
            <Pager
              page={d.page}
              pageSize={d.pageSize}
              total={d.total}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
    </section>
  );
}
