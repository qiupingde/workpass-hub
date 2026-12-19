import { useEffect, useRef, useState } from 'react';

import { createPayrollBatch } from '@/lib/hr-payroll-batches-client';
import { Button } from '@/components/ui/button';

import {
  batchCreateSchema,
  type BatchCreateDraft,
  type BatchCreateRequest,
} from './batch-create-model';
import {
  clearBatchCreate,
  readBatchCreate,
  verifyBatchCreate,
  writeBatchCreate,
} from './batch-create-storage';
import { calendarRange, Notice, pt } from './common';
import { usePayrollReadGuard, type PayrollContext } from './use-payroll';

export function PayrollBatchCreate({
  ctx,
  draft,
  onCreated,
}: {
  ctx: PayrollContext;
  draft: BatchCreateDraft | null;
  onCreated: () => void;
}) {
  const [loaded, setLoaded] = useState(false),
    [blocked, setBlocked] = useState(false),
    [pending, setPending] = useState<BatchCreateRequest | null>(null),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false),
    [done, setDone] = useState(false),
    [abandon, setAbandon] = useState(false);
  const running = useRef(false),
    controller = useRef<AbortController | null>(null);
  const guard = usePayrollReadGuard(ctx, 'batchCreate');
  useEffect(() => {
    try {
      setPending(readBatchCreate(sessionStorage, window.location.origin, ctx));
    } catch {
      setBlocked(true);
    }
    setLoaded(true);
    return () => controller.current?.abort();
  }, [ctx.userId, ctx.companyId]);
  async function send(data: BatchCreateRequest) {
    if (running.current) return;
    running.current = true;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setFailed(false);
    setDone(false);
    try {
      try {
        verifyBatchCreate(sessionStorage, window.location.origin, ctx, data);
      } catch (error) {
        setBlocked(true);
        throw error;
      }
      await createPayrollBatch(ctx.companyId, data, abort.signal);
      if (abort.signal.aborted) return;
      clearBatchCreate(sessionStorage, window.location.origin, ctx, data);
      setPending(null);
      setAbandon(false);
      setDone(true);
      onCreated();
    } catch (error) {
      if (!abort.signal.aborted) {
        setFailed(true);
        guard(error);
      }
    } finally {
      if (!abort.signal.aborted) {
        running.current = false;
        controller.current = null;
        setBusy(false);
      }
    }
  }
  function create() {
    if (!draft || busy || running.current || pending || blocked || !loaded)
      return;
    try {
      const data = batchCreateSchema.parse({
        ...structuredClone(draft),
        idempotencyKey: crypto.randomUUID(),
      });
      writeBatchCreate(sessionStorage, window.location.origin, ctx, data);
      setPending(data);
      void send(data);
    } catch {
      setBlocked(true);
    }
  }
  function discard() {
    if (!pending || !abandon || busy) return;
    try {
      clearBatchCreate(sessionStorage, window.location.origin, ctx, pending);
      setPending(null);
      setAbandon(false);
      setFailed(false);
      onCreated();
    } catch {
      setBlocked(true);
    }
  }
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <h3 className="font-semibold">{pt('batchCreateTitle')}</h3>
      <Notice>{pt('batchCreateHelp')}</Notice>
      {blocked && <Notice>{pt('batchCreateStorageError')}</Notice>}
      {pending && (
        <div className="space-y-3">
          <Notice>{pt('batchCreateUnknown')}</Notice>
          <p>
            {pending.items.length} ·{' '}
            {calendarRange(pending.window.startOn, pending.window.endOn)}
          </p>
          <Button
            type="button"
            disabled={busy || blocked}
            onClick={() => void send(pending)}
          >
            {pt('batchCreateRetry')}
          </Button>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={abandon}
              disabled={busy || blocked}
              onChange={(e) => setAbandon(e.target.checked)}
            />
            <span>{pt('batchCreateAbandonConfirm')}</span>
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={busy || blocked || !abandon}
            onClick={discard}
          >
            {pt('batchCreateAbandon')}
          </Button>
        </div>
      )}
      {!pending && (
        <Button
          type="button"
          disabled={!loaded || blocked || busy || !draft}
          onClick={create}
        >
          {pt('batchCreateAction')}
        </Button>
      )}
      {busy && <p role="status">{pt('loading')}</p>}
      {failed && <Notice>{pt('batchCreateUnknown')}</Notice>}
      {done && <Notice>{pt('batchCreateSuccess')}</Notice>}
    </section>
  );
}
