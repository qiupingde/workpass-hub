import { useEffect, useRef, useState } from 'react';

import type { TimeBatchDetail } from '@/config/hr/time-batches';
import type {
  WorkLimitEvaluation,
  WorkLimitEvaluationSummary,
  WorkLimitOperation,
  WorkLimitPage,
  WorkLimitPreview,
} from '@/config/hr/work-limits';
import { apiGet } from '@/lib/api-client';
import { previewWorkLimits } from '@/lib/hr-work-limits-client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import { Assessment } from './assessment';
import {
  dateTime,
  ErrorNotice,
  Field,
  Notice,
  Pager,
  QueryBody,
  Section,
  selectClass,
  Status,
  wt,
} from './common';
import {
  useWorkLimitsQuery,
  useWorkLimitsWrite,
  type WorkLimitsContext,
} from './use-work-limits';

/** C1 records a blocked attempt in its header. Refresh only that header while preserving the exact unit input. */
export async function currentOperation(
  ctx: WorkLimitsContext,
  operation: WorkLimitOperation
): Promise<WorkLimitOperation> {
  if (!operation.action.startsWith('batch.')) return operation;
  const batch = await apiGet<TimeBatchDetail>(
    '/api/hr/time-batches?' +
      new URLSearchParams({
        companyId: ctx.companyId,
        view: 'batch',
        id: String(operation.data.id),
      })
  );
  const unit = batch.units.find((u) => u.id === operation.data.unitId);
  if (!unit || unit.inputHash !== operation.data.expectedInputHash)
    throw new Error(wt('batchInputChanged'));
  return {
    action: operation.action,
    data: {
      ...operation.data,
      version: batch.version,
      unitRevision: unit.revision,
      expectedInputHash: unit.inputHash,
    },
  };
}
export function OperationPreview({
  ctx,
  operation,
  onEvaluation,
}: {
  ctx: WorkLimitsContext;
  operation: WorkLimitOperation;
  onEvaluation: (id: string) => void;
}) {
  const [preview, setPreview] = useState<WorkLimitPreview | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<Error | null>(null);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const write = useWorkLimitsWrite();
  const inspect = async (persist: boolean) => {
    setError(null);
    setPreview(null);
    setBusy(true);
    try {
      const current = await currentOperation(ctx, operation);
      if (!active.current) return;
      if (persist) {
        const result = await write.run('evaluation.create', {
          operation: current,
        });
        if (active.current) onEvaluation(String(result.id));
      } else {
        const result = await previewWorkLimits(ctx.companyId, current);
        if (active.current) setPreview(result);
      }
    } catch (e) {
      if (active.current)
        setError(e instanceof Error ? e : new Error(wt('requestFailed')));
    } finally {
      if (active.current) setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <Notice>{wt('intentHelp')}</Notice>
      <p>{wt('action.' + operation.action)}</p>
      <ErrorNotice error={error} />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={busy || write.busy || write.unresolved}
          onClick={() => void inspect(false)}
        >
          {wt('preview')}
        </Button>
        <Button
          disabled={
            busy ||
            write.busy ||
            write.unresolved ||
            preview?.canCreateEvaluation === false
          }
          onClick={() => void inspect(true)}
        >
          {wt('createEvaluation')}
        </Button>
      </div>
      {busy && <p role="status">{wt('loading')}</p>}
      {preview && !busy && <Assessment value={preview} />}
    </div>
  );
}
export function EvaluationDetail({
  ctx,
  id,
  onException,
}: {
  ctx: WorkLimitsContext;
  id: string;
  onException: (id: string) => void;
}) {
  const query = useWorkLimitsQuery<WorkLimitEvaluation>(ctx, 'evaluation', {
    id,
  });
  const write = useWorkLimitsWrite();
  const [reason, setReason] = useState(''),
    [error, setError] = useState<Error | null>(null);
  const request = async () => {
    setError(null);
    try {
      const result = await write.run('exception.request', {
        evaluationId: id,
        reason,
      });
      onException(String(result.id));
    } catch (e) {
      setError(e instanceof Error ? e : new Error(wt('requestFailed')));
    }
  };
  return (
    <QueryBody query={query}>
      {(value) => (
        <div className="space-y-4">
          <p className="text-sm break-all">
            {wt('evaluationId')}: {value.id}
          </p>
          <Notice>
            {wt(value.sourceCurrent ? 'sourceCurrent' : 'sourceChanged')}
          </Notice>
          <Assessment value={value} />
          {value.exceptionId ? (
            <Button
              variant="outline"
              onClick={() => onException(value.exceptionId!)}
            >
              {wt('viewException')}
            </Button>
          ) : value.canRequestException && value.sourceCurrent ? (
            <Section title={wt('requestException')}>
              <Notice>{wt('requestHelp')}</Notice>
              <Field label={wt('reason')}>
                <Textarea
                  maxLength={1000}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
              <ErrorNotice error={error} />
              <Button
                disabled={!reason.trim() || write.busy || write.unresolved}
                onClick={() => void request()}
              >
                {wt('requestException')}
              </Button>
            </Section>
          ) : (
            <Notice>{wt('cannotRequest')}</Notice>
          )}
        </div>
      )}
    </QueryBody>
  );
}
export function Evaluations({
  ctx,
  canReview,
  onOpen,
  timeZone,
}: {
  ctx: WorkLimitsContext;
  canReview: boolean;
  onOpen: (id: string) => void;
  timeZone?: string;
}) {
  const [scope, setScope] = useState('mine'),
    [page, setPage] = useState(1);
  const query = useWorkLimitsQuery<WorkLimitPage<WorkLimitEvaluationSummary>>(
    ctx,
    'evaluations',
    { scope: canReview ? scope : 'mine', page: String(page), pageSize: '20' }
  );
  return (
    <Section title={wt('evaluations')}>
      {canReview && (
        <Field label={wt('scope')}>
          <select
            className={selectClass}
            value={scope}
            onChange={(e) => {
              setScope(e.target.value);
              setPage(1);
            }}
          >
            <option value="mine">{wt('mine')}</option>
            <option value="review">{wt('reviewScope')}</option>
          </select>
        </Field>
      )}
      <QueryBody query={query}>
        {(data) => (
          <>
            {!data.items.length ? (
              <Notice>{wt('noEvaluations')}</Notice>
            ) : (
              data.items.map((e) => (
                <article key={e.id} className="space-y-3 rounded-lg border p-4">
                  <p>
                    {dateTime(e.createdAt, timeZone)} ·{' '}
                    {wt('action.' + e.action)}
                  </p>
                  <Status value={e.status} />
                  <p>
                    {wt('requester')}: {e.requestedByName} · {wt('targetCount')}
                    : {e.targetCount}
                  </p>
                  <p>{e.people.map((p) => p.name).join(' / ')}</p>
                  <Notice>{wt('openToCheckSources')}</Notice>
                  <Button variant="outline" onClick={() => onOpen(e.id)}>
                    {wt('openEvaluation')}
                  </Button>
                </article>
              ))
            )}
            <Pager
              page={data.page}
              total={data.total}
              pageSize={data.pageSize}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
    </Section>
  );
}
