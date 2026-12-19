import { useState } from 'react';

import type {
  WorkLimitException,
  WorkLimitExceptionSummary,
  WorkLimitPage,
} from '@/config/hr/work-limits';
import { originalWorkLimitRequest } from '@/lib/hr-work-limit-intent';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import { AttendanceTimeDetail } from '../attendance-workspace/time-detail';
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
  Summary,
  wt,
} from './common';
import {
  useWorkLimitsQuery,
  useWorkLimitsWrite,
  type WorkLimitsContext,
} from './use-work-limits';

export function Exceptions({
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
    [status, setStatus] = useState(''),
    [page, setPage] = useState(1);
  const query = useWorkLimitsQuery<WorkLimitPage<WorkLimitExceptionSummary>>(
    ctx,
    'exceptions',
    {
      scope: canReview ? scope : 'mine',
      ...(status ? { status } : {}),
      page: String(page),
      pageSize: '20',
    }
  );
  return (
    <Section title={wt('exceptions')}>
      <div className="grid gap-3 sm:grid-cols-2">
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
        <Field label={wt('status')}>
          <select
            className={selectClass}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{wt('all')}</option>
            {['pending', 'approved', 'rejected', 'cancelled', 'consumed'].map(
              (s) => (
                <option key={s} value={s}>
                  {wt('status.' + s)}
                </option>
              )
            )}
          </select>
        </Field>
      </div>
      <QueryBody query={query}>
        {(data) => (
          <>
            {!data.items.length ? (
              <Notice>{wt('noExceptions')}</Notice>
            ) : (
              data.items.map((e) => (
                <article key={e.id} className="space-y-3 rounded-lg border p-4">
                  <p>
                    {dateTime(e.createdAt, timeZone)} · {e.requestedByName}
                  </p>
                  <Status value={e.status} />
                  <p>
                    {wt('action.' + e.action)} · {wt('targetCount')}:{' '}
                    {e.targetCount}
                  </p>
                  <p>{e.people.map((p) => p.name).join(' / ')}</p>
                  <Notice>{wt('openToCheckSources')}</Notice>
                  <Button variant="outline" onClick={() => onOpen(e.id)}>
                    {wt('viewException')}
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
export function ExceptionDetail({
  ctx,
  id,
  timeZone,
}: {
  ctx: WorkLimitsContext;
  id: string;
  timeZone?: string;
}) {
  const query = useWorkLimitsQuery<WorkLimitException>(ctx, 'exception', {
    id,
  });
  const write = useWorkLimitsWrite();
  const [reason, setReason] = useState(''),
    [confirm, setConfirm] = useState<
      'approved' | 'rejected' | 'cancel' | 'execute' | null
    >(null),
    [error, setError] = useState<Error | null>(null),
    [timeId, setTimeId] = useState(''),
    [executed, setExecuted] = useState(false);
  const action = async (value: WorkLimitException) => {
    if (!confirm) return;
    setError(null);
    try {
      if (confirm === 'execute') {
        if (
          !value.canExecute ||
          !value.sourceCurrent ||
          !value.evaluation.sourceCurrent ||
          !value.authorization
        )
          throw new Error(wt('cannotExecute'));
        const original = originalWorkLimitRequest(value.evaluation.operation);
        await write.run(
          original.action,
          {
            ...value.evaluation.operation.data,
            workLimitAuthorization: value.authorization,
          },
          original.url
        );
        setExecuted(true);
      } else
        await write.run(
          confirm === 'cancel' ? 'exception.cancel' : 'exception.review',
          {
            id: value.id,
            version: value.version,
            reason,
            ...(confirm === 'cancel' ? {} : { decision: confirm }),
          }
        );
      setConfirm(null);
      setReason('');
    } catch (e) {
      setError(e instanceof Error ? e : new Error(wt('requestFailed')));
    }
  };
  return (
    <QueryBody query={query}>
      {(value) => (
        <div className="space-y-4">
          <Section title={wt('exceptionDetail')}>
            <Status value={value.status} />
            <Summary
              rows={[
                [wt('requester'), value.requestedByName],
                [wt('createdAt'), dateTime(value.createdAt, timeZone)],
                [wt('reviewedAt'), dateTime(value.reviewedAt, timeZone)],
                [wt('consumedAt'), dateTime(value.consumedAt, timeZone)],
              ]}
            />
            <Field label={wt('reason')}>
              <p className="break-words whitespace-pre-wrap">{value.reason}</p>
            </Field>
            {value.reviewReason && (
              <Field label={wt('reviewReason')}>
                <p className="break-words whitespace-pre-wrap">
                  {value.reviewReason}
                </p>
              </Field>
            )}
            <Notice>
              {wt(value.sourceCurrent ? 'sourceCurrent' : 'sourceChanged')}
            </Notice>
            {value.status === 'approved' && (
              <Notice>{wt('approvedNotExecuted')}</Notice>
            )}
            {(executed || value.status === 'consumed') && (
              <Notice>{wt('executed')}</Notice>
            )}
            <div className="flex flex-wrap gap-2">
              {value.canReview &&
                value.sourceCurrent &&
                (['approved', 'rejected'] as const).map((decision) => (
                  <Button
                    key={decision}
                    disabled={write.busy || write.unresolved}
                    variant={decision === 'approved' ? 'default' : 'outline'}
                    onClick={() => {
                      setConfirm(decision);
                      setReason('');
                    }}
                  >
                    {wt(
                      decision === 'approved'
                        ? 'approveException'
                        : 'rejectException'
                    )}
                  </Button>
                ))}
              {value.canCancel && (
                <Button
                  variant="outline"
                  disabled={write.busy || write.unresolved}
                  onClick={() => {
                    setConfirm('cancel');
                    setReason('');
                  }}
                >
                  {wt('cancelException')}
                </Button>
              )}
              {value.canExecute &&
                value.sourceCurrent &&
                value.evaluation.sourceCurrent &&
                value.authorization && (
                  <Button
                    disabled={write.busy || write.unresolved}
                    onClick={() => setConfirm('execute')}
                  >
                    {wt('executeOriginal')}
                  </Button>
                )}
            </div>
            {confirm && (
              <div className="space-y-3 rounded-lg border p-4">
                <Notice>
                  {wt(confirm === 'execute' ? 'executeHelp' : 'reviewHelp')}
                </Notice>
                {confirm !== 'execute' && (
                  <Field label={wt('reviewReason')}>
                    <Textarea
                      maxLength={1000}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </Field>
                )}
                <ErrorNotice error={error} />
                <div className="flex gap-2">
                  <Button
                    disabled={
                      write.busy ||
                      write.unresolved ||
                      (confirm !== 'execute' && !reason.trim())
                    }
                    onClick={() => void action(value)}
                  >
                    {wt('confirm')}
                  </Button>
                  <Button variant="outline" onClick={() => setConfirm(null)}>
                    {wt('cancel')}
                  </Button>
                </div>
              </div>
            )}
            {(value.status === 'consumed' || executed) && (
              <div className="flex flex-wrap gap-2">
                {value.evaluation.targets
                  .filter((t) => t.timesheetId)
                  .map((t) => (
                    <Button
                      key={t.timesheetId}
                      variant="outline"
                      onClick={() => setTimeId(t.timesheetId!)}
                    >
                      {wt('viewTimesheet')} · {t.personName} · {t.date}
                    </Button>
                  ))}
              </div>
            )}
          </Section>
          <Assessment value={value.evaluation} />
          {timeId && (
            <AttendanceTimeDetail
              key={timeId}
              ctx={ctx}
              id={timeId}
              onClose={() => setTimeId('')}
            />
          )}
        </div>
      )}
    </QueryBody>
  );
}
