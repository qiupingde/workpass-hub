import { useEffect, useRef, useState } from 'react';

import type { PayrollWindowsPreview } from '@/config/hr/payroll-windows';
import {
  cancelPayrollBatch,
  listPayrollBatches,
  previewPayrollBatchItem,
  readPayrollBatch,
  savePayrollBatchItem,
  type BatchCursor,
  type BatchDetail,
  type BatchList,
} from '@/lib/hr-payroll-batches-client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import {
  cancelBatchSchema,
  clearBatchCancel,
  readBatchCancel,
  verifyBatchCancel,
  writeBatchCancel,
  type BatchCancelRequest,
} from './batch-cancel-storage';
import { BatchPersonIdentity } from './batch-person-identity';
import { calendarRange, Issues, Notice, Pager, pt, timestamp } from './common';
import { PendingSourcesNotice } from './pending-sources-notice';
import { Coverage, LineCard, SourceCard, Totals } from './results';
import { usePayrollReadGuard, type PayrollContext } from './use-payroll';
import { WindowSummary } from './window-fields';
import { DeferredAllowance } from './window-results';

/** Each item creates a separate payroll draft; an interrupted request can be safely checked again. */
export function PayrollBatchRecovery({
  ctx,
  onMutationAttempt,
}: {
  ctx: PayrollContext;
  onMutationAttempt?: () => void;
}) {
  const [list, setList] = useState<BatchList | null>(null);
  const [detail, setDetail] = useState<BatchDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<{
    itemId: string;
    value: PayrollWindowsPreview;
  } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [cancelLoaded, setCancelLoaded] = useState(false);
  const [cancelBlocked, setCancelBlocked] = useState(false);
  const [pendingCancel, setPendingCancel] = useState<BatchCancelRequest | null>(
    null
  );
  const [cancelReason, setCancelReason] = useState('');
  const [cancelConfirmed, setCancelConfirmed] = useState(false);
  const [cancelInspected, setCancelInspected] = useState(false);
  const [cancelAbandon, setCancelAbandon] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const guard = usePayrollReadGuard(ctx, 'batchRecovery');
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    []
  );
  useEffect(() => {
    try {
      setPendingCancel(
        readBatchCancel(sessionStorage, window.location.origin, ctx)
      );
    } catch {
      setCancelBlocked(true);
    }
    setCancelLoaded(true);
  }, [ctx.userId, ctx.companyId]);
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setFailed(false);
    try {
      await work(abort.signal);
    } catch (error) {
      if (!abort.signal.aborted) {
        setList(null);
        setDetail(null);
        setReview(null);
        setConfirmed(false);
        setFailed(true);
        guard(error);
      }
    } finally {
      if (!abort.signal.aborted) {
        setBusy(false);
        busyRef.current = false;
        controller.current = null;
      }
    }
  }
  const loadList = (cursor?: BatchCursor) =>
    void run(async (signal) => {
      const value = await listPayrollBatches(ctx.companyId, cursor, signal);
      if (!signal.aborted) {
        setList(value);
        setDetail(null);
        setReview(null);
        setConfirmed(false);
        setCancelInspected(false);
        setCancelAbandon(false);
      }
    });
  const open = (batchId: string) =>
    void run(async (signal) => {
      const value = await readPayrollBatch(ctx.companyId, batchId, signal);
      if (value.id !== batchId) throw new Error('Invalid batch response');
      if (!signal.aborted) {
        setDetail(value);
        setReview(null);
        setConfirmed(false);
        setCancelReason('');
        setCancelConfirmed(false);
        setCancelAbandon(false);
        setCancelInspected(pendingCancel?.id === value.id);
      }
    });
  const preview = (
    batch: BatchDetail,
    item: BatchDetail['items'][number],
    linePage = 1,
    sourcePage = 1,
    deferredPage = 1
  ) =>
    void run(async (signal) => {
      if (!cancelLoaded || cancelBlocked || pendingCancel)
        throw new Error('Unresolved cancellation');
      setReview(null);
      setConfirmed(false);
      const value = await previewPayrollBatchItem(
        ctx.companyId,
        batch,
        item,
        { linePage, sourcePage, deferredPage },
        signal
      );
      if (!signal.aborted) setReview({ itemId: item.id, value });
    });
  const save = (batchId: string, itemId: string) => {
    if (
      !confirmed ||
      review?.itemId !== itemId ||
      !cancelLoaded ||
      cancelBlocked ||
      pendingCancel
    )
      return;
    onMutationAttempt?.();
    void run(async (signal) => {
      setConfirmed(false);
      setReview(null);
      const receipt = await savePayrollBatchItem(
        ctx.companyId,
        batchId,
        itemId,
        signal
      );
      const value = await readPayrollBatch(ctx.companyId, batchId, signal);
      if (
        value.id !== batchId ||
        !value.items.some(
          (item) =>
            item.id === itemId &&
            item.state === 'created' &&
            item.payrollId === receipt.id
        )
      )
        throw new Error('Invalid batch response');
      if (!signal.aborted) setDetail(value);
    });
  };
  const sendCancel = (data: BatchCancelRequest) =>
    void run(async (signal) => {
      onMutationAttempt?.();
      setReview(null);
      setConfirmed(false);
      setCancelInspected(false);
      setCancelAbandon(false);
      try {
        verifyBatchCancel(sessionStorage, window.location.origin, ctx, data);
      } catch (error) {
        setCancelBlocked(true);
        throw error;
      }
      const receipt = await cancelPayrollBatch(ctx.companyId, data, signal);
      const value = await readPayrollBatch(ctx.companyId, data.id, signal);
      if (
        value.id !== data.id ||
        value.status !== 'cancelled' ||
        value.version !== receipt.version
      )
        throw new Error('Cancellation status mismatch');
      if (signal.aborted) return;
      clearBatchCancel(sessionStorage, window.location.origin, ctx, data);
      setPendingCancel(null);
      setDetail(value);
      setCancelReason('');
      setCancelConfirmed(false);
    });
  const startCancel = () => {
    if (
      busyRef.current ||
      !cancelLoaded ||
      cancelBlocked ||
      pendingCancel ||
      !detail ||
      detail.status !== 'active' ||
      !cancelConfirmed
    )
      return;
    try {
      const data = cancelBatchSchema.parse({
        id: detail.id,
        version: detail.version,
        reason: cancelReason,
        idempotencyKey: crypto.randomUUID(),
      });
      writeBatchCancel(sessionStorage, window.location.origin, ctx, data);
      setPendingCancel(data);
      sendCancel(data);
    } catch {
      setCancelBlocked(true);
    }
  };
  const discardCancel = () => {
    if (
      busyRef.current ||
      !pendingCancel ||
      !cancelInspected ||
      !cancelAbandon ||
      detail?.id !== pendingCancel.id
    )
      return;
    try {
      clearBatchCancel(
        sessionStorage,
        window.location.origin,
        ctx,
        pendingCancel
      );
      setPendingCancel(null);
      setCancelInspected(false);
      setCancelAbandon(false);
      setReview(null);
      setConfirmed(false);
    } catch {
      setCancelBlocked(true);
    }
  };
  return (
    <section className="space-y-4 rounded-xl border p-4">
      <h3 className="font-semibold">{pt('batchRecoveryTitle')}</h3>
      <Notice>{pt('batchRecoveryHelp')}</Notice>
      {cancelBlocked && <Notice>{pt('batchCancelStorageError')}</Notice>}
      {pendingCancel && (
        <section className="space-y-3 rounded-lg border p-3">
          <Notice>{pt('batchCancelUnknown')}</Notice>
          <Button
            type="button"
            disabled={busy || cancelBlocked}
            onClick={() => sendCancel(pendingCancel)}
          >
            {pt('batchCancelRetry')}
          </Button>
          {cancelInspected && detail?.id === pendingCancel.id && (
            <>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={cancelAbandon}
                  disabled={busy || cancelBlocked}
                  onChange={(event) => setCancelAbandon(event.target.checked)}
                />
                <span>{pt('batchCancelAbandonConfirm')}</span>
              </label>
              <Button
                type="button"
                variant="outline"
                disabled={busy || cancelBlocked || !cancelAbandon}
                onClick={discardCancel}
              >
                {pt('batchCancelAbandon')}
              </Button>
            </>
          )}
        </section>
      )}

      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => loadList()}
      >
        {pt('batchRecoveryLoad')}
      </Button>
      {busy && <p role="status">{pt('loading')}</p>}
      {failed && <Notice>{pt('batchRecoveryError')}</Notice>}
      {list && !detail && (
        <div className="space-y-2">
          {list.items.length === 0 && <p>{pt('batchRecoveryEmpty')}</p>}
          {list.items.map((batch) => (
            <div
              key={batch.id}
              className="flex flex-wrap items-center gap-3 rounded-lg border p-3"
            >
              <span>
                {pt('batchRecoveryBatch')}: {timestamp(batch.createdAt)}
              </span>
              <span>
                {pt(
                  batch.status === 'active'
                    ? 'batchRecoveryActive'
                    : 'batchRecoveryCancelled'
                )}
              </span>
              <span>{batch.itemCount}</span>
              {pendingCancel?.id === batch.id && (
                <span>{pt('batchCancelTarget')}</span>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => open(batch.id)}
              >
                {pt('batchRecoveryOpen')}
              </Button>
            </div>
          ))}
          {list.nextCursor && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => loadList(list.nextCursor!)}
            >
              {pt('batchRecoveryMore')}
            </Button>
          )}
        </div>
      )}
      {detail && (
        <div className="space-y-3">
          <p>{calendarRange(detail.window.startOn, detail.window.endOn)}</p>
          {detail.status === 'active' && !pendingCancel && (
            <section className="space-y-2 rounded-lg border p-3">
              <Notice>{pt('batchCancelHelp')}</Notice>
              <label className="block" htmlFor="batch-cancel-reason">
                {pt('batchCancelReason')}
              </label>
              <Textarea
                id="batch-cancel-reason"
                maxLength={2000}
                value={cancelReason}
                disabled={busy || !cancelLoaded || cancelBlocked}
                onChange={(event) => {
                  setCancelReason(event.target.value);
                  setCancelConfirmed(false);
                }}
              />
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={cancelConfirmed}
                  disabled={busy || !cancelLoaded || cancelBlocked}
                  onChange={(event) => setCancelConfirmed(event.target.checked)}
                />
                <span>{pt('batchCancelConfirm')}</span>
              </label>
              <Button
                type="button"
                variant="outline"
                disabled={
                  busy ||
                  !cancelLoaded ||
                  cancelBlocked ||
                  !cancelConfirmed ||
                  !cancelReason.trim()
                }
                onClick={startCancel}
              >
                {pt('batchCancelAction')}
              </Button>
            </section>
          )}

          {detail.items.map((item) => (
            <article key={item.id} className="space-y-2 rounded-lg border p-3">
              <BatchPersonIdentity
                person={{
                  personId: item.personId,
                  name: item.personName,
                  personCode: item.personCode,
                }}
              />
              <p>
                {pt(
                  item.state === 'created'
                    ? 'batchRecoveryCreated'
                    : item.state === 'needs_review'
                      ? 'batchRecoveryNeedsReview'
                      : item.state === 'cancelled'
                        ? 'batchRecoveryCancelled'
                        : 'batchRecoveryPending'
                )}
              </p>
              {item.pendingTimeCount > 0 && (
                <p>
                  {pt('batchPendingTime')}: {item.pendingTimeCount}
                </p>
              )}
              {item.state === 'pending' && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    busy || !cancelLoaded || cancelBlocked || !!pendingCancel
                  }
                  onClick={() => preview(detail, item)}
                >
                  {pt('preview')}
                </Button>
              )}
              {review?.itemId === item.id && (
                <div className="bg-muted/40 space-y-3 rounded-lg p-3">
                  <Notice>{pt('batchMultiHelp')}</Notice>
                  <WindowSummary value={review.value.period} />
                  {review.value.unapprovedTime && (
                    <Notice>
                      <p>{pt('unapprovedTimeHelp')}</p>
                      <p>
                        {pt('draft')}: {review.value.unapprovedTime.draft} ·{' '}
                        {pt('unapprovedTimeSubmitted')}:{' '}
                        {review.value.unapprovedTime.submitted} ·{' '}
                        {pt('unapprovedTimeRejected')}:{' '}
                        {review.value.unapprovedTime.rejected} · {pt('other')}:{' '}
                        {review.value.unapprovedTime.other}
                      </p>
                    </Notice>
                  )}
                  <PendingSourcesNotice
                    companyId={ctx.companyId}
                    personId={review.value.personId}
                    startOn={review.value.period.startOn}
                    endOn={review.value.period.endOn}
                    value={review.value.pendingSources}
                  />

                  <Issues
                    codes={review.value.issues.map((issue) => issue.code)}
                  />
                  {review.value.totals && (
                    <Totals value={review.value.totals} />
                  )}
                  <Coverage rows={review.value.deductionCoverage} />
                  <h4>
                    {pt('lines')} · {review.value.lines.total}
                  </h4>
                  {review.value.lines.items.map((line) => (
                    <LineCard key={line.id} value={line} />
                  ))}
                  <Pager
                    page={review.value.lines.page}
                    pageSize={review.value.lines.pageSize}
                    total={review.value.lines.total}
                    busy={busy}
                    onPage={(n) =>
                      preview(
                        detail,
                        item,
                        n,
                        review.value.sources.page,
                        review.value.deferredAllowances.page
                      )
                    }
                  />
                  <h4>
                    {pt('sources')} · {review.value.sources.total}
                  </h4>
                  {review.value.sources.items.map((source) => (
                    <SourceCard
                      key={source.reference.key}
                      ctx={ctx}
                      value={source}
                    />
                  ))}
                  <Pager
                    page={review.value.sources.page}
                    pageSize={review.value.sources.pageSize}
                    total={review.value.sources.total}
                    busy={busy}
                    onPage={(n) =>
                      preview(
                        detail,
                        item,
                        review.value.lines.page,
                        n,
                        review.value.deferredAllowances.page
                      )
                    }
                  />
                  <h4>
                    {pt('deferredAllowances')} ·{' '}
                    {review.value.deferredAllowances.total}
                  </h4>
                  {review.value.deferredAllowances.items.map((row) => (
                    <DeferredAllowance
                      key={
                        row.statementId +
                        ':' +
                        row.code +
                        ':' +
                        row.occurrenceKey
                      }
                      ctx={ctx}
                      value={row}
                    />
                  ))}
                  <Pager
                    page={review.value.deferredAllowances.page}
                    pageSize={review.value.deferredAllowances.pageSize}
                    total={review.value.deferredAllowances.total}
                    busy={busy}
                    onPage={(n) =>
                      preview(
                        detail,
                        item,
                        review.value.lines.page,
                        review.value.sources.page,
                        n
                      )
                    }
                  />
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      disabled={busy}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
                    <span>{pt('batchRecoveryConfirm')}</span>
                  </label>
                  <Button
                    type="button"
                    disabled={
                      busy ||
                      !confirmed ||
                      !cancelLoaded ||
                      cancelBlocked ||
                      !!pendingCancel
                    }
                    onClick={() => save(detail.id, item.id)}
                  >
                    {pt('batchRecoverySave')}
                  </Button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
