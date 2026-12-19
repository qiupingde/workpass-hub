import { useState } from 'react';

import type { PayrollAdjustmentRateChange } from '@/config/hr/payroll-adjustments';
import { Button } from '@/components/ui/button';

import { calendarDates, pt } from '../payroll-settlement/common';
import { RateFields } from '../payroll-settlement/fields';
import { systemPayrollLineKey } from '../payroll-settlement/validation';
import { at, Empty, Entry, Note, Notice, Pager, QueryBody } from './common';
import { AdjustmentLine } from './results';
import { useAdjustmentQuery, type AdjustmentContext } from './use-adjustments';

function SelectedLine({
  ctx,
  originalId,
  originalLineId,
}: {
  ctx: AdjustmentContext;
  originalId: string;
  originalLineId: string;
}) {
  const q = useAdjustmentQuery(ctx, 'originalLines', {
    id: originalId,
    originalLineId,
    page: '1',
    pageSize: '1',
  });
  return (
    <QueryBody query={q}>
      {(data) => {
        const line = data.items[0];
        if (!line || line.originalLineId !== originalLineId)
          return <Empty>{at('sourceUnavailable')}</Empty>;
        const key = systemPayrollLineKey({
          kind: 'calculated',
          category: line.category,
          label: line.label,
        });
        return (
          <p>
            {key ? pt(key) : line.label} · {calendarDates(line.actualDates)}
          </p>
        );
      }}
    </QueryBody>
  );
}

export function RateEditor({
  ctx,
  originalId,
  value,
  onChange,
  maximum,
}: {
  ctx: AdjustmentContext;
  originalId: string;
  value: PayrollAdjustmentRateChange[];
  onChange: (value: PayrollAdjustmentRateChange[]) => void;
  maximum: number;
}) {
  const [page, setPage] = useState(1);
  const q = useAdjustmentQuery(ctx, 'originalLines', {
    id: originalId,
    page: String(page),
    pageSize: '20',
  });
  const update = (index: number, change: PayrollAdjustmentRateChange) =>
    onChange(value.map((item, i) => (i === index ? change : item)));
  return (
    <section className="space-y-4">
      <h3 className="font-semibold">{at('newRates')}</h3>
      <Notice>{at('rateHelp')}</Notice>
      <QueryBody query={q}>
        {(data) => (
          <>
            {data.items.map((line) => (
              <div className="space-y-2" key={line.id}>
                <AdjustmentLine value={line} management />
                <Button
                  variant="outline"
                  disabled={
                    value.length >= maximum ||
                    !line.actualDates.length ||
                    !line.rate
                  }
                  onClick={() => {
                    if (!line.rate) return;
                    onChange([
                      ...value,
                      {
                        originalLineId: line.originalLineId,
                        effectiveFrom: line.actualDates[0],
                        effectiveUntil:
                          line.actualDates[line.actualDates.length - 1],
                        rate: structuredClone(line.rate),
                        employeeExplanation: '',
                      },
                    ]);
                  }}
                >
                  {at('addRateChange')}
                </Button>
              </div>
            ))}
            {!data.items.length && <Empty>{at('emptyLines')}</Empty>}
            <Pager
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
      {value.map((change, index) => (
        <section key={index} className="space-y-3 rounded border p-4">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <strong>
              {at('rateChange')} {index + 1}
            </strong>
            <Button
              variant="outline"
              onClick={() => onChange(value.filter((_, i) => index !== i))}
            >
              {at('remove')}
            </Button>
          </header>
          <SelectedLine
            ctx={ctx}
            originalId={originalId}
            originalLineId={change.originalLineId}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Entry
              label="effectiveFrom"
              type="date"
              value={change.effectiveFrom}
              onChange={(effectiveFrom) =>
                update(index, { ...change, effectiveFrom })
              }
              required
            />
            <Entry
              label="effectiveUntil"
              type="date"
              value={change.effectiveUntil}
              onChange={(effectiveUntil) =>
                update(index, { ...change, effectiveUntil })
              }
              required
            />
          </div>
          <RateFields
            value={{ ...change.rate, currency: 'SGD' }}
            onChange={({ currency: _currency, ...rate }) =>
              update(index, { ...change, rate })
            }
          />
          <Note
            label="employeeExplanation"
            value={change.employeeExplanation}
            onChange={(employeeExplanation) =>
              update(index, { ...change, employeeExplanation })
            }
          />
        </section>
      ))}
    </section>
  );
}
