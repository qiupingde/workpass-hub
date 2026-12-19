import { useState } from 'react';

import type { PayrollBatchCandidates } from '@/config/hr/payroll-settlement';
import { Button } from '@/components/ui/button';

import { PayrollBatchCreate } from './batch-create';
import type { BatchCreateDraft } from './batch-create-model';
import { PayrollBatchMultiPreview } from './batch-multi-preview';
import {
  batchPersonAccessibleLabel,
  BatchPersonIdentity,
} from './batch-person-identity';
import { MAX_BATCH_PREVIEW, type BatchPreviewPerson } from './batch-preview';
import { PayrollBatchRecovery } from './batch-recovery';
import { Empty, Entry, Notice, Pager, pt, QueryBody } from './common';
import { usePayrollQuery, type PayrollContext } from './use-payroll';

/** Candidate inspection and explicit batch preparation; payrolls remain independent. */
export function PayrollBatchCandidates({
  ctx,
  onPrepare,
}: {
  ctx: PayrollContext;
  onPrepare: (selection: {
    personId: string;
    name: string;
    startOn: string;
    endOn: string;
  }) => void;
}) {
  const [startOn, setStartOn] = useState('');
  const [endOn, setEndOn] = useState('');
  const [selected, setSelected] = useState<BatchPreviewPerson[]>([]);
  const [prepared, setPrepared] = useState<BatchCreateDraft | null>(null);
  const [request, setRequest] = useState<{
    startOn: string;
    endOn: string;
    page: number;
  } | null>(null);
  const q = usePayrollQuery<PayrollBatchCandidates>(
    ctx,
    'batchCandidates',
    {
      startOn: request?.startOn ?? '',
      endOn: request?.endOn ?? '',
      page: String(request?.page ?? 1),
      pageSize: '20',
    },
    !!request
  );
  return (
    <section className="space-y-5">
      <h2 className="text-xl font-semibold">{pt('batchCandidateTitle')}</h2>
      <Notice>{pt('batchCandidateHelp')}</Notice>
      <PayrollBatchCreate
        key={ctx.userId + '::' + ctx.companyId}
        ctx={ctx}
        draft={request && !q.error && !q.isFetching ? prepared : null}
        onCreated={() => setPrepared(null)}
      />
      <PayrollBatchRecovery
        key={ctx.userId + ':' + ctx.companyId}
        ctx={ctx}
        onMutationAttempt={() => {
          setRequest(null);
          setSelected([]);
          setPrepared(null);
        }}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Entry
          label="batchStart"
          value={startOn}
          type="date"
          onChange={(v) => {
            setStartOn(v);
            setRequest(null);
            setSelected([]);
            setPrepared(null);
          }}
        />
        <Entry
          label="batchEnd"
          value={endOn}
          type="date"
          onChange={(v) => {
            setEndOn(v);
            setRequest(null);
            setSelected([]);
            setPrepared(null);
          }}
        />
      </div>
      <Button
        disabled={!startOn || !endOn || q.isFetching}
        onClick={() => {
          if (
            request?.startOn === startOn &&
            request.endOn === endOn &&
            request.page === 1
          )
            void q.refetch();
          else setRequest({ startOn, endOn, page: 1 });
        }}
      >
        {pt('batchInspect')}
      </Button>
      {request && q.isFetching && <p role="status">{pt('loading')}</p>}
      {request && !q.isFetching && (
        <QueryBody query={q}>
          {(result) => (
            <div className="space-y-4">
              <Notice>{pt('batchSelectHelp')}</Notice>
              {result.items.length === 0 && (
                <Empty>{pt('batchNoPeople')}</Empty>
              )}
              {result.items.map((item) => (
                <article
                  key={item.id}
                  className="space-y-2 rounded-lg border p-4"
                >
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`${pt('batchSelectPerson')} ${batchPersonAccessibleLabel({ personId: item.id, name: item.name, personCode: item.personCode })}`}
                      checked={selected.some((p) => p.personId === item.id)}
                      disabled={
                        !selected.some((p) => p.personId === item.id) &&
                        selected.length >= MAX_BATCH_PREVIEW
                      }
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setPrepared(null);
                        setSelected((previous) =>
                          checked
                            ? [
                                ...previous,
                                {
                                  personId: item.id,
                                  name: item.name,
                                  personCode: item.personCode,
                                },
                              ]
                            : previous.filter((p) => p.personId !== item.id)
                        );
                      }}
                    />
                    <span>{pt('batchSelectPerson')}</span>
                  </label>
                  <BatchPersonIdentity
                    person={{
                      personId: item.id,
                      name: item.name,
                      personCode: item.personCode,
                    }}
                  />
                  <dl className="grid gap-2 text-sm sm:grid-cols-2">
                    <div>
                      <dt>{pt('batchEmployment')}</dt>
                      <dd>{item.overlappingEmploymentCount}</dd>
                    </div>
                    <div>
                      <dt>{pt('batchUnknownEnd')}</dt>
                      <dd>{item.unknownEndedEmploymentCount}</dd>
                    </div>
                    <div>
                      <dt>{pt('batchOverlap')}</dt>
                      <dd>{item.overlappingPayrollCount}</dd>
                    </div>
                    <div>
                      <dt>{pt('batchPendingTime')}</dt>
                      <dd>{item.unapprovedTimesheetCount}</dd>
                    </div>
                  </dl>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      onPrepare({
                        personId: item.id,
                        name: item.name,
                        startOn: result.startOn,
                        endOn: result.endOn,
                      })
                    }
                  >
                    {pt('batchPreparePerson')}
                  </Button>
                </article>
              ))}
              <Pager
                page={result.page}
                pageSize={result.pageSize}
                total={result.total}
                busy={q.isFetching}
                onPage={(page) => setRequest({ ...request, page })}
              />
            </div>
          )}
        </QueryBody>
      )}
      {request && !q.error && !q.isFetching && selected.length > 0 && (
        <PayrollBatchMultiPreview
          key={`${ctx.userId}:${ctx.companyId}:${request.startOn}:${request.endOn}:${selected.map((p) => p.personId).join(',')}`}
          ctx={ctx}
          people={selected}
          startOn={request.startOn}
          endOn={request.endOn}
          onPrepare={onPrepare}
          onReady={setPrepared}
        />
      )}
    </section>
  );
}
