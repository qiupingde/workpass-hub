import { useState } from 'react';

import type {
  PayrollSettlementAllocation,
  PayrollSettlementReadResult,
} from '@/config/hr/payroll-settlement';
import type { PayrollWindowsDetail as PayrollSettlementDetail } from '@/config/hr/payroll-windows';
import { Button } from '@/components/ui/button';

import {
  Empty,
  ErrorNotice,
  money,
  Note,
  Notice,
  Pager,
  pt,
  QueryBody,
  Toggle,
} from './common';
import { MoneyInput } from './fields';
import {
  usePayrollQuery,
  usePayrollWrite,
  type PayrollContext,
} from './use-payroll';

export function AdvanceAllocation({
  ctx,
  value: d,
}: {
  ctx: PayrollContext;
  value: PayrollSettlementDetail;
}) {
  const [opened, setOpened] = useState(false),
    [page, setPage] = useState(1),
    [selected, setSelected] = useState<
      PayrollSettlementReadResult['advanceCandidates']['items'][number] | null
    >(null),
    [amount, setAmount] = useState(NaN),
    [check, setCheck] = useState(false),
    [error, setError] = useState<unknown>();
  const ops = usePayrollWrite();
  const q = usePayrollQuery<PayrollSettlementReadResult['advanceCandidates']>(
    ctx,
    'advanceCandidates',
    {
      personId: d.personId,
      payrollId: d.id,
      advanceCashRepresentation: 'verified_v1',
      page: String(page),
      pageSize: '20',
    },
    opened && d.canAllocate
  );
  if (!d.canAllocate) return null;
  return (
    <section className="space-y-3">
      <Button
        variant="outline"
        disabled={ops.busy || ops.unresolved}
        onClick={() => setOpened(!opened)}
      >
        {pt('allocateAdvance')}
      </Button>
      {opened && (
        <section className="space-y-3 rounded border p-4">
          <Notice>{pt('allocationHelp')}</Notice>
          <QueryBody query={q}>
            {(r) => (
              <>
                {r.items.map((x) => (
                  <Button
                    key={x.id}
                    variant={selected?.id === x.id ? 'secondary' : 'outline'}
                    disabled={!x.canSelect}
                    onClick={() => {
                      setSelected(x);
                      setAmount(NaN);
                      setCheck(false);
                    }}
                  >
                    {x.requestedOn} · {pt('advanceAvailable')}:{' '}
                    {x.availableCents === null
                      ? pt('advanceCashReview')
                      : money(x.availableCents)}
                  </Button>
                ))}
                {!r.items.length && <Empty>{pt('noAdvances')}</Empty>}
                <Pager
                  page={r.page}
                  pageSize={r.pageSize}
                  total={r.total}
                  onPage={(n) => {
                    setSelected(null);
                    setPage(n);
                  }}
                />
                {selected &&
                  r.items.some((x) => x.id === selected.id && x.canSelect) && (
                    <>
                      <p>
                        {pt('advanceDate')}: {selected.requestedOn} ·{' '}
                        {selected.availableCents === null
                          ? pt('advanceCashReview')
                          : money(selected.availableCents)}
                      </p>
                      <MoneyInput
                        label="amount"
                        value={amount}
                        onChange={(n) => {
                          setAmount(n);
                          setCheck(false);
                        }}
                      />
                      <Toggle
                        checked={check}
                        onChange={setCheck}
                        label={pt('confirmAction')}
                      />
                      <ErrorNotice error={error} />
                      <Button
                        disabled={
                          !check ||
                          !Number.isSafeInteger(amount) ||
                          amount <= 0 ||
                          selected.availableCents === null ||
                          amount > selected.availableCents ||
                          ops.busy ||
                          ops.unresolved
                        }
                        onClick={() =>
                          void ops
                            .run(
                              'payroll.allocate',
                              {
                                payrollId: d.id,
                                version: d.version,
                                advanceId: selected.id,
                                advanceVersion: selected.version,
                                amountCents: amount,
                              },
                              d.id
                            )
                            .then(() => setOpened(false))
                            .catch(setError)
                        }
                      >
                        {pt('confirm')}
                      </Button>
                    </>
                  )}
              </>
            )}
          </QueryBody>
        </section>
      )}
    </section>
  );
}
export function ReleaseAllocation({
  value: a,
  payrollId,
}: {
  value: PayrollSettlementAllocation;
  payrollId: string;
}) {
  const [opened, setOpened] = useState(false),
    [reason, setReason] = useState(''),
    [check, setCheck] = useState(false),
    [error, setError] = useState<unknown>();
  const ops = usePayrollWrite();
  if (!a.canUnallocate) return null;
  return (
    <section className="space-y-3">
      <Button
        variant="outline"
        disabled={ops.busy || ops.unresolved}
        onClick={() => setOpened(!opened)}
      >
        {pt('removeAllocation')}
      </Button>
      {opened && (
        <>
          <Notice>{pt('allocationHelp')}</Notice>
          <Note label="reason" value={reason} onChange={setReason} />
          <Toggle
            checked={check}
            onChange={setCheck}
            label={pt('confirmAction')}
          />
          <ErrorNotice error={error} />
          <Button
            disabled={!check || !reason.trim() || ops.busy || ops.unresolved}
            onClick={() =>
              void ops
                .run(
                  'payroll.unallocate',
                  { id: a.id, version: a.version, reason },
                  payrollId
                )
                .then(() => setOpened(false))
                .catch(setError)
            }
          >
            {pt('confirm')}
          </Button>
        </>
      )}
    </section>
  );
}
