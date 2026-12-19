import { useState } from 'react';

import type {
  PayrollSettlementPage,
  PayrollSettlementReadResult,
} from '@/config/hr/payroll-settlement';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';

import { claimPickerText as text } from './claim-picker-copy';
import { usePayrollQuery, type PayrollContext } from './use-payroll';

type Candidate =
  PayrollSettlementReadResult['claimCandidates']['items'][number];
export function ClaimPicker({
  ctx,
  personId,
  selected,
  onChange,
  blocked = false,
}: {
  ctx: PayrollContext;
  personId: string;
  selected: string[];
  onChange: (ids: string[]) => void;
  blocked?: boolean;
}) {
  const [page, setPage] = useState(1);
  const query = usePayrollQuery<PayrollSettlementPage<Candidate>>(
    ctx,
    'claimCandidates',
    { personId, locale: getLocale(), page: String(page), pageSize: '20' }
  );
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <h3 className="font-semibold">{text('title')}</h3>
      <p className="text-muted-foreground text-sm">{text('help')}</p>
      <p
        className="text-muted-foreground text-sm"
        role={blocked ? 'alert' : undefined}
      >
        {text('manualConflict')}
      </p>
      <p>
        {text('selected')}: {selected.length} / 5
      </p>
      {selected.length > 0 && (
        <Button variant="outline" onClick={() => onChange([])}>
          {text('clear')}
        </Button>
      )}
      {query.isPending && <p role="status">{text('loading')}</p>}
      {query.error && <p role="alert">{text('error')}</p>}
      {!query.isFetching &&
        !query.error &&
        query.data?.items.map((item) => {
          const checked = selected.includes(item.id);
          return (
            <label
              key={item.id}
              className="flex items-center gap-3 rounded-lg border p-3"
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={!checked && (blocked || selected.length >= 5)}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? [...selected, item.id]
                      : selected.filter((id) => id !== item.id)
                  )
                }
              />
              <span className="min-w-0 flex-1">
                {item.display.nameResolution.text}
              </span>
              <strong>
                {new Intl.NumberFormat(getLocale(), {
                  style: 'currency',
                  currency: item.currency,
                }).format(item.amountCents / 100)}
              </strong>
            </label>
          );
        })}
      {!query.isFetching && !query.error && query.data?.items.length === 0 && (
        <p>{text('none')}</p>
      )}
      {query.data && (
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            {text('previous')}
          </Button>
          <span>
            {text('page')} {page}
          </span>
          <Button
            variant="outline"
            disabled={page * query.data.pageSize >= query.data.total}
            onClick={() => setPage(page + 1)}
          >
            {text('next')}
          </Button>
        </div>
      )}
    </section>
  );
}
