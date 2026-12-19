import { useEffect, useRef, useState } from 'react';

import type { PayrollWindowInput } from '@/config/hr/payroll-windows';
import {
  previewPayrollWindows,
  readPayrollWindows,
} from '@/lib/hr-payroll-windows-client';
import { Button } from '@/components/ui/button';

import { batchCreateDraft, type BatchCreateDraft } from './batch-create-model';
import { BatchPersonIdentity } from './batch-person-identity';
import {
  runBatchPreviews,
  type BatchPreviewPerson,
  type BatchPreviewRow,
} from './batch-preview';
import { Issues, money, Notice, pt } from './common';
import { PendingSourcesNotice } from './pending-sources-notice';
import { usePayrollReadGuard, type PayrollContext } from './use-payroll';
import { WindowFields } from './window-fields';
import { initialWindowIntent, windowErrors } from './window-validation';

export function BatchReviewMessage({
  row,
}: {
  row: Extract<BatchPreviewRow, { state: 'needs_review' | 'not_checked' }>;
}) {
  return (
    <div className="space-y-1">
      <p>
        {pt(
          row.state === 'needs_review' ? 'batchNeedsReview' : 'batchNotChecked'
        )}
      </p>
      {row.state === 'needs_review' && row.reason && (
        <p className="text-sm">{row.reason}</p>
      )}
    </div>
  );
}

export function PayrollBatchMultiPreview({
  ctx,
  people,
  startOn,
  endOn,
  onPrepare,
  onReady,
}: {
  ctx: PayrollContext;
  onReady: (draft: BatchCreateDraft | null) => void;
  people: BatchPreviewPerson[];
  startOn: string;
  endOn: string;
  onPrepare: (value: {
    personId: string;
    name: string;
    startOn: string;
    endOn: string;
  }) => void;
}) {
  const [window, setWindow] = useState<PayrollWindowInput>(
    () => initialWindowIntent({ personId: '', startOn, endOn }).window
  );
  const [confirmed, setConfirmed] = useState(false);
  const [rows, setRows] = useState<BatchPreviewRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [acknowledged, setAcknowledged] = useState<Record<string, boolean>>({});
  const current = useRef<AbortController | null>(null);
  const guard = usePayrollReadGuard(ctx, 'batchMultiPreview');
  useEffect(
    () => () => {
      current.current?.abort();
    },
    []
  );
  useEffect(() => {
    onReady(
      batchCreateDraft(window, people, rows, acknowledged, confirmed && !busy)
    );
  }, [window, people, rows, acknowledged, confirmed, busy, onReady]);
  useEffect(() => () => onReady(null), [onReady]);
  const reset = () => {
    onReady(null);
    setAcknowledged({});
    current.current?.abort();
    current.current = null;
    setBusy(false);
    setFailed(false);
    setRows([]);
  };
  const canRun =
    people.length > 0 &&
    window.startOn === startOn &&
    window.endOn === endOn &&
    windowErrors(window).length === 0 &&
    confirmed;
  const run = async () => {
    if (!canRun || busy) return;
    reset();
    const abort = new AbortController();
    current.current = abort;
    setBusy(true);
    try {
      await runBatchPreviews(
        people,
        window,
        (intent, signal) =>
          previewPayrollWindows(ctx.companyId, { intent }, signal),
        async (signal) => {
          const config = await readPayrollWindows(
            ctx.companyId,
            'configuration',
            {},
            signal
          );
          return config.canCreate && config.canReadManagement;
        },
        abort.signal,
        (row) => {
          if (!abort.signal.aborted) setRows((previous) => [...previous, row]);
        }
      );
    } catch (error) {
      if (!abort.signal.aborted) {
        setRows([]);
        setFailed(true);
        guard(error);
      }
    } finally {
      if (!abort.signal.aborted && current.current === abort) {
        current.current = null;
        setBusy(false);
      }
    }
  };
  return (
    <section className="space-y-4 rounded-xl border p-4">
      <h3 className="font-semibold">{pt('batchMultiTitle')}</h3>
      <Notice>{pt('batchMultiHelp')}</Notice>
      <p>
        {pt('batchSelected')}: {people.length}
      </p>
      <WindowFields
        value={window}
        confirmed={confirmed}
        onChange={(value) => {
          reset();
          setConfirmed(false);
          setWindow(value);
        }}
        onConfirm={(value) => {
          reset();
          setConfirmed(value);
        }}
      />
      {(window.startOn !== startOn || window.endOn !== endOn) && (
        <Notice>{pt('batchRangeChanged')}</Notice>
      )}
      <Button disabled={!canRun || busy} onClick={() => void run()}>
        {pt('batchRunPreview')}
      </Button>
      {busy && (
        <p role="status">
          {pt('loading')} {rows.length}/{people.length}
        </p>
      )}
      {failed && <Notice>{pt('batchNotChecked')}</Notice>}
      {!busy &&
        rows.map((row) => (
          <article
            key={row.person.personId}
            className="space-y-2 rounded-lg border p-4"
          >
            <BatchPersonIdentity person={row.person} />
            {row.state === 'checked' ? (
              <>
                <p>
                  {pt(
                    row.value.status === 'ready' && !row.value.canCreate
                      ? 'batchNeedsReview'
                      : row.value.status
                  )}
                </p>
                {row.value.totals && (
                  <p>
                    {pt('net')}: {money(row.value.totals.netCents)}
                  </p>
                )}
                <Issues codes={row.value.issues.map((issue) => issue.code)} />
                {row.value.unapprovedTime ? (
                  <p>
                    {pt('batchPendingTime')}:{' '}
                    {row.value.unapprovedTime.draft +
                      row.value.unapprovedTime.submitted +
                      row.value.unapprovedTime.rejected +
                      row.value.unapprovedTime.other}
                  </p>
                ) : (
                  <p>{pt('unapprovedTimeUnavailable')}</p>
                )}
                <PendingSourcesNotice
                  companyId={ctx.companyId}
                  personId={row.value.personId}
                  startOn={row.value.period.startOn}
                  endOn={row.value.period.endOn}
                  value={row.value.pendingSources}
                />
                {row.value.unapprovedTime &&
                  row.value.unapprovedTime.draft +
                    row.value.unapprovedTime.submitted +
                    row.value.unapprovedTime.rejected +
                    row.value.unapprovedTime.other >
                    0 && (
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={acknowledged[row.person.personId] === true}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          onReady(null);
                          setAcknowledged((previous) => ({
                            ...previous,
                            [row.person.personId]: checked,
                          }));
                        }}
                      />
                      <span>{pt('batchCreatePendingAck')}</span>
                    </label>
                  )}
              </>
            ) : (
              <BatchReviewMessage row={row} />
            )}
            <Button
              variant="outline"
              type="button"
              onClick={() =>
                onPrepare({
                  personId: row.person.personId,
                  name: row.person.name,
                  startOn,
                  endOn,
                })
              }
            >
              {pt('batchPreparePerson')}
            </Button>
          </article>
        ))}
    </section>
  );
}
