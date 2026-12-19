import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  TimeBatchMutationResult,
  TimeBatchReceipt,
  TimeBatchUnitResult,
} from '@/config/hr/time-batches';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { bt, ErrorNotice, Notice, panelClass } from './common';
import { readRecovery, recoveryUserPrefix, writeRecovery } from './recovery';

export interface BatchContext {
  userId: string;
  companyId: string;
}
export type BatchAction =
  | 'batch.create'
  | 'batch.update'
  | 'batch.preview'
  | 'batch.cancel'
  | 'unit.save'
  | 'unit.submit'
  | 'unit.refresh';
type Command = { action: BatchAction; data: Record<string, unknown> };
type PendingCommand = Command & {
  companyId: string;
  data: Record<string, unknown> & { idempotencyKey: string };
};
export type BatchResult = TimeBatchMutationResult | TimeBatchUnitResult;
export const batchUrl = (
  companyId: string,
  view: string,
  params: Record<string, string> = {}
) =>
  '/api/hr/time-batches?' + new URLSearchParams({ companyId, view, ...params });
export function useBatchQuery<T>(
  ctx: BatchContext,
  view: string,
  params: Record<string, string> = {},
  enabled = true
) {
  return useQuery({
    queryKey: ['time-batches', ctx.userId, ctx.companyId, view, params],
    queryFn: ({ signal }) =>
      apiGet<T>(batchUrl(ctx.companyId, view, params), { signal }),
    enabled,
    gcTime: 0,
    retry: false,
  });
}
interface Operations {
  busy: boolean;
  unresolved: boolean;
  run: (command: Command) => Promise<BatchResult>;
}
const OperationsContext = createContext<Operations | null>(null);
export const useBatchOperations = () => {
  const value = useContext(OperationsContext);
  if (!value) throw new Error('Batch operations context missing');
  return value;
};

/** A same-tab recovery journal, never a replacement for server-side drafts. */
export function BatchOperations({
  ctx,
  onRecovered,
  children,
}: {
  ctx: BatchContext;
  onRecovered: (id: string) => void;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const storageKey =
    typeof window === 'undefined'
      ? ''
      : recoveryUserPrefix(ctx.userId) + ctx.companyId;
  const [recovered] = useState(() =>
    readRecovery<PendingCommand>(storageKey, ctx.userId, ctx.companyId)
  );
  const validRecovery =
    recovered.request?.companyId === ctx.companyId &&
    typeof recovered.request.data?.idempotencyKey === 'string' &&
    [
      'batch.create',
      'batch.update',
      'batch.preview',
      'batch.cancel',
      'unit.save',
      'unit.submit',
      'unit.refresh',
    ].includes(recovered.request.action);
  const [pending, setPending] = useState<PendingCommand | null>(
    validRecovery ? recovered.request : null
  );
  const pendingRef = useRef(pending);
  const active = useRef(true);
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [outcome, setOutcome] = useState<TimeBatchUnitResult | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const refresh = async () => {
    if (active.current)
      await queryClient.invalidateQueries({
        predicate: (query) =>
          query.queryKey[0] === 'time-batches' &&
          query.queryKey[1] === ctx.userId &&
          query.queryKey[2] === ctx.companyId &&
          ['batch', 'batches', 'items'].includes(String(query.queryKey[3])),
      });
  };
  const clear = (requestKey: string) => {
    const current = readRecovery<PendingCommand>(
      storageKey,
      ctx.userId,
      ctx.companyId
    ).request;
    if (current?.data.idempotencyKey === requestKey)
      sessionStorage.removeItem(storageKey);
    pendingRef.current = null;
    if (active.current) {
      setPending(null);
      setNotFound(false);
    }
  };
  const execute = async (command: PendingCommand): Promise<BatchResult> => {
    if (locked.current) throw new Error(bt('operationBusy'));
    locked.current = true;
    if (active.current) {
      setBusy(true);
      setError(null);
      setOutcome(null);
    }
    try {
      const result = await apiPost<BatchResult>(
        '/api/hr/time-batches',
        command
      );
      clear(command.data.idempotencyKey);
      if (active.current && 'outcome' in result) setOutcome(result);
      await refresh();
      return result;
    } catch (cause) {
      const failure =
        cause instanceof Error ? cause : new Error(bt('requestFailed'));
      if (
        failure instanceof ApiError &&
        [400, 401, 403, 404, 409, 413, 422, 429].includes(
          failure.httpStatus ?? 0
        )
      )
        clear(command.data.idempotencyKey);
      if (active.current) setError(failure);
      await refresh();
      if (
        active.current &&
        failure instanceof ApiError &&
        [401, 403, 404].includes(failure.httpStatus ?? 0)
      )
        await queryClient.invalidateQueries({
          queryKey: [
            'time-batches',
            ctx.userId,
            ctx.companyId,
            'configuration',
          ],
        });
      throw failure;
    } finally {
      locked.current = false;
      if (active.current) setBusy(false);
    }
  };
  const run = async (command: Command) => {
    if (pendingRef.current || locked.current)
      throw new Error(bt('resolveFirst'));
    const request: PendingCommand = {
      ...command,
      companyId: ctx.companyId,
      data: { ...command.data, idempotencyKey: crypto.randomUUID() },
    };
    try {
      writeRecovery(storageKey, ctx.userId, ctx.companyId, request);
    } catch {
      throw new Error(bt('storageUnavailable'));
    }
    pendingRef.current = request;
    setPending(request);
    return execute(request);
  };
  const recover = async (retry: boolean) => {
    const command = pendingRef.current;
    if (!command || locked.current) return;
    if (retry) {
      try {
        const result = await execute(command);
        if (active.current) onRecovered(result.id);
      } catch {
        /* Error is visible above. */
      }
      return;
    }
    locked.current = true;
    setBusy(true);
    setError(null);
    try {
      const receipt = await apiGet<TimeBatchReceipt>(
        batchUrl(ctx.companyId, 'receipt', {
          requestKey: command.data.idempotencyKey,
        })
      );
      if (receipt.found && receipt.result) {
        clear(command.data.idempotencyKey);
        if (active.current && 'outcome' in receipt.result)
          setOutcome(receipt.result);
        await refresh();
        if (active.current) onRecovered(receipt.result.id);
      } else if (active.current) setNotFound(true);
    } catch (cause) {
      if (
        cause instanceof ApiError &&
        [401, 403, 404].includes(cause.httpStatus ?? 0)
      )
        clear(command.data.idempotencyKey);
      if (active.current)
        setError(
          cause instanceof Error ? cause : new Error(bt('requestFailed'))
        );
      await refresh();
      if (
        active.current &&
        cause instanceof ApiError &&
        [401, 403, 404].includes(cause.httpStatus ?? 0)
      )
        await queryClient.invalidateQueries({
          queryKey: [
            'time-batches',
            ctx.userId,
            ctx.companyId,
            'configuration',
          ],
        });
    } finally {
      locked.current = false;
      if (active.current) setBusy(false);
    }
  };
  return (
    <OperationsContext.Provider value={{ busy, unresolved: !!pending, run }}>
      <ErrorNotice error={error} />
      {(recovered.discarded || (recovered.request && !validRecovery)) && (
        <Notice>{bt('discardedRecovery')}</Notice>
      )}
      {outcome && (
        <Notice>
          {bt('outcome.' + outcome.outcome)} · {bt('unit')} {outcome.unitId}
          {outcome.issues.length > 0 && (
            <span className="block">
              {outcome.issues.map((issue) => issue.message).join(' · ')}
            </span>
          )}
        </Notice>
      )}
      {pending && !busy && (
        <section className={panelClass}>
          <h2 className="font-semibold">{bt('unconfirmedTitle')}</h2>
          <Notice>{bt('unconfirmedHelp')}</Notice>
          {notFound && (
            <p role="status" className="text-sm">
              {bt('receiptNotFound')}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void recover(false)}>
              {bt('checkReceipt')}
            </Button>
            <Button variant="outline" onClick={() => void recover(true)}>
              {bt('retryOriginal')}
            </Button>
          </div>
        </section>
      )}
      {busy && <p role="status">{bt('working')}</p>}
      {children}
    </OperationsContext.Provider>
  );
}
