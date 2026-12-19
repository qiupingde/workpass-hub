import { useState } from 'react';

import type {
  PayrollSettlementPage,
  PayrollSettlementPolicy,
} from '@/config/hr/payroll-settlement';
import { Button } from '@/components/ui/button';

import {
  calendarDate,
  Empty,
  ErrorNotice,
  Notice,
  Pager,
  pt,
  QueryBody,
  Toggle,
} from './common';
import { PersonPicker } from './person-picker';
import { PayrollPolicyEditor } from './policy-editor';
import { PolicyReference } from './results';
import {
  usePayrollQuery,
  usePayrollWrite,
  type PayrollContext,
} from './use-payroll';

export function PayrollPolicies({
  ctx,
  initialId,
}: {
  ctx: PayrollContext;
  initialId?: string;
}) {
  const [person, setPerson] = useState<{ id: string; name: string } | null>(
      null
    ),
    [page, setPage] = useState(1),
    [edit, setEdit] = useState<string | null>(initialId || null);
  const q = usePayrollQuery<PayrollSettlementPage<PayrollSettlementPolicy>>(
    ctx,
    'policies',
    { personId: person?.id ?? '', page: String(page), pageSize: '20' },
    !!person
  );
  return (
    <div className="space-y-4">
      {edit && edit !== 'new' ? (
        <ExactPolicy ctx={ctx} id={edit} close={() => setEdit(null)} />
      ) : (
        <>
          <PersonPicker
            ctx={ctx}
            value={person}
            onChange={(v) => {
              setPerson(v);
              setPage(1);
              setEdit(null);
            }}
          />
          {person && (
            <>
              {!q.isFetching && !q.error && q.data?.total === 0 && (
                <Button onClick={() => setEdit('new')}>
                  {pt('newPolicy')}
                </Button>
              )}
              {edit === 'new' ? (
                <PayrollPolicyEditor
                  ctx={ctx}
                  personId={person.id}
                  policy={null}
                  onClose={() => setEdit(null)}
                />
              ) : (
                <QueryBody query={q}>
                  {(d) => (
                    <>
                      <div className="space-y-3">
                        {d.items.map((x) => (
                          <article
                            key={x.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded border p-4"
                          >
                            <span>
                              {x.definition.name} · v{x.revision} ·{' '}
                              {pt(x.status)} ·{' '}
                              {calendarDate(x.definition.effectiveFrom)} –
                              {x.definition.effectiveUntil
                                ? calendarDate(x.definition.effectiveUntil)
                                : pt('openEnded')}
                            </span>
                            <Button
                              variant="outline"
                              onClick={() => setEdit(x.id)}
                            >
                              {pt('open')}
                            </Button>
                          </article>
                        ))}
                      </div>
                      {!d.items.length && <Empty>{pt('noPolicy')}</Empty>}
                      <Pager
                        page={d.page}
                        total={d.total}
                        pageSize={d.pageSize}
                        onPage={setPage}
                      />
                    </>
                  )}
                </QueryBody>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
function ExactPolicy({
  ctx,
  id,
  close,
}: {
  ctx: PayrollContext;
  id: string;
  close: () => void;
}) {
  const q = usePayrollQuery<PayrollSettlementPolicy>(ctx, 'policy', { id });
  const [editing, setEditing] = useState(false),
    [check, setCheck] = useState(false),
    [error, setError] = useState<unknown>();
  const ops = usePayrollWrite();
  return (
    <QueryBody query={q}>
      {(x) =>
        editing && x.canEdit ? (
          <PayrollPolicyEditor
            key={x.id + ':' + x.version}
            ctx={ctx}
            personId={x.personId}
            policy={x}
            onClose={() => setEditing(false)}
          />
        ) : (
          <section className="space-y-4 rounded-xl border p-5">
            <h2>
              {x.personName} · {x.definition.name} · v{x.revision} ·{' '}
              {pt(x.status)}
            </h2>
            <p>
              {calendarDate(x.definition.effectiveFrom)} –{' '}
              {x.definition.effectiveUntil
                ? calendarDate(x.definition.effectiveUntil)
                : pt('openEnded')}
            </p>
            <p>
              {pt(x.definition.base.kind)} · {pt(x.definition.timeBasis)} ·{' '}
              {pt(x.definition.actualDateAllocation)}
            </p>
            <Notice>{x.definition.applicabilityNote}</Notice>
            <PolicyReference
              showAppliedDates={false}
              value={{
                id: x.id,
                key: x.key,
                revision: x.revision,
                name: x.definition.name,
                effectiveFrom: x.definition.effectiveFrom,
                effectiveUntil: x.definition.effectiveUntil,
                appliedDates: [],
                timeBasis: x.definition.timeBasis,
                actualDateAllocation: x.definition.actualDateAllocation,
                base: x.definition.base,
                premiumRates: x.definition.premiumRates,
                deductions: x.definition.deductions,
                ...(x.definition.rosterUnpaid
                  ? { rosterUnpaid: x.definition.rosterUnpaid }
                  : {}),
              }}
            />
            <p>
              {pt('allowances')} · {pt(x.definition.allowances.rounding)}
            </p>
            <ErrorNotice error={error} />
            {x.canEdit && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                {pt(x.status === 'published' ? 'newRevision' : 'edit')}
              </Button>
            )}
            {x.canPublish && (
              <>
                <Toggle
                  checked={check}
                  onChange={setCheck}
                  label={pt('confirmApplicable')}
                />
                <Button
                  disabled={!check || ops.busy || ops.unresolved}
                  onClick={() =>
                    void ops
                      .run('policy.publish', {
                        id: x.id,
                        version: x.version,
                        expectedLatestPublishedId: x.latestPublishedId,
                        confirmedApplicable: true,
                      })
                      .catch(setError)
                  }
                >
                  {pt('publishPolicy')}
                </Button>
              </>
            )}
            <Button variant="ghost" onClick={close}>
              {pt('back')}
            </Button>
          </section>
        )
      }
    </QueryBody>
  );
}
