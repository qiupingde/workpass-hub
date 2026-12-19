import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import type { WorkQuantityMutationResult } from '@/config/hr/work-quantities';
import { ApiError, apiPost } from '@/lib/api-client';
import { readWorkQuantities } from '@/lib/hr-work-quantities-client';
import { Button } from '@/components/ui/button';

import { readRecovery, writeRecovery } from '../roster/recovery';
import { ErrorNotice, Notice, qt } from './common';
import {
  quantityRecoveryUserPrefix,
  quantityRejectionIsCertain,
  quantityResult,
  snapshotQuantityPending,
  validQuantityPending,
  type QuantityPending,
} from './recovery';

export interface QuantityContext {
  userId: string;
  companyId: string;
}
/** Discard visible configuration/data after a current authorization failure; unknown writes retain their original key. */
export function useQuantityReadGuard(ctx: QuantityContext) {
  const client = useQueryClient();
  return (e: unknown) => {
    if (e instanceof ApiError && [401, 403, 404].includes(e.httpStatus ?? 0))
      void client.invalidateQueries({
        queryKey: ['work-quantities', ctx.userId, ctx.companyId],
      });
  };
}
export function useQuantityQuery<T>(
  ctx: QuantityContext,
  view: string,
  params: Record<string, string> = {},
  enabled = true
) {
  return useQuery({
    queryKey: ['work-quantities', ctx.userId, ctx.companyId, view, params],
    queryFn: ({ signal }) =>
      readWorkQuantities<T>(ctx.companyId, view, params, signal),
    enabled,
    retry: false,
    gcTime: 0,
  });
}
interface Operations {
  busy: boolean;
  unresolved: boolean;
  run: (
    action: QuantityPending['action'],
    data: Record<string, unknown>
  ) => Promise<WorkQuantityMutationResult>;
}
const OperationsContext = createContext<Operations | null>(null);
export function useQuantityWrite() {
  const v = useContext(OperationsContext);
  if (!v) throw Error('Missing quantity operations');
  return v;
}
export function QuantityOperations({
  ctx,
  children,
  onRecovered,
}: {
  ctx: QuantityContext;
  children: ReactNode;
  onRecovered: (
    action: QuantityPending['action'],
    result: WorkQuantityMutationResult
  ) => void;
}) {
  const client = useQueryClient(),
    active = useRef(true),
    lock = useRef(false);
  const storageKey =
    typeof window === 'undefined'
      ? ''
      : quantityRecoveryUserPrefix(ctx.userId) + ctx.companyId;
  const [initial] = useState(() =>
    readRecovery<unknown>(storageKey, ctx.userId, ctx.companyId)
  );
  const [pending, setPending] = useState<QuantityPending | null>(() =>
      validQuantityPending(initial.request, ctx.companyId)
        ? initial.request
        : null
    ),
    pendingRef = useRef(pending);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<Error | null>(null),
    [missing, setMissing] = useState(false),
    [recovered, setRecovered] = useState(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const clear = (key: string) => {
    const old = readRecovery<QuantityPending>(
      storageKey,
      ctx.userId,
      ctx.companyId
    ).request;
    if (old?.data.idempotencyKey === key) {
      try {
        sessionStorage.removeItem(storageKey);
      } catch {}
    }
    pendingRef.current = null;
    if (active.current) {
      setPending(null);
      setMissing(false);
    }
  };
  const refresh = () =>
    client.invalidateQueries({
      queryKey: ['work-quantities', ctx.userId, ctx.companyId],
    });
  const execute = async (request: QuantityPending, firstAttempt: boolean) => {
    if (lock.current || !active.current) throw Error(qt('identityChanged'));
    lock.current = true;
    setBusy(true);
    setError(null);
    setRecovered(false);
    try {
      const result = await apiPost<WorkQuantityMutationResult>(
        '/api/hr/work-quantities',
        {
          companyId: request.companyId,
          action: request.action,
          data: request.data,
        }
      );
      if (!quantityResult(result)) throw Error(qt('invalidResponse'));
      clear(request.data.idempotencyKey);
      if (!active.current) throw Error(qt('identityChanged'));
      await refresh();
      if (!active.current) throw Error(qt('identityChanged'));
      onRecovered(request.action, result);
      return result;
    } catch (e) {
      // A rejected retry cannot establish that the earlier unknown request did
      // not commit. Keep its exact isolated envelope until receipt/success.
      if (quantityRejectionIsCertain(e, firstAttempt))
        clear(request.data.idempotencyKey);
      if (active.current) {
        setError(e instanceof Error ? e : Error(qt('requestFailed')));
        if (
          e instanceof ApiError &&
          [401, 403, 404, 409].includes(e.httpStatus ?? 0)
        )
          await refresh();
      }
      throw e;
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  };
  const run = async (
    action: QuantityPending['action'],
    data: Record<string, unknown>
  ) => {
    if (pendingRef.current || lock.current || !active.current)
      throw Error(qt('resolveFirst'));
    const request = snapshotQuantityPending(
      ctx.companyId,
      action,
      data,
      crypto.randomUUID()
    );
    if (!validQuantityPending(request, ctx.companyId))
      throw Error(qt('invalidRequest'));
    try {
      writeRecovery(storageKey, ctx.userId, ctx.companyId, request);
    } catch {
      throw Error(qt('storageUnavailable'));
    }
    pendingRef.current = request;
    setPending(request);
    return execute(request, true);
  };
  const recover = async (retry: boolean) => {
    const request = pendingRef.current;
    if (!request || lock.current || !active.current) return;
    try {
      let result: WorkQuantityMutationResult | undefined;
      if (retry) result = await execute(request, false);
      else {
        lock.current = true;
        setBusy(true);
        setError(null);
        const receipt = await readWorkQuantities<{
          found: boolean;
          result?: WorkQuantityMutationResult;
        }>(ctx.companyId, 'receipt', {
          requestKey: request.data.idempotencyKey,
        });
        if (!active.current) return;
        if (receipt.found) {
          if (!quantityResult(receipt.result))
            throw Error(qt('invalidResponse'));
          result = receipt.result;
          clear(request.data.idempotencyKey);
          await refresh();
        } else setMissing(true);
      }
      if (result && active.current) {
        setRecovered(true);
        onRecovered(request.action, result);
      }
    } catch (e) {
      if (active.current) {
        setError(e instanceof Error ? e : Error(qt('requestFailed')));
        if (
          e instanceof ApiError &&
          [401, 403, 404].includes(e.httpStatus ?? 0)
        )
          await refresh();
      }
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  };
  return (
    <OperationsContext.Provider value={{ busy, unresolved: !!pending, run }}>
      {(initial.discarded ||
        (!!initial.request &&
          !validQuantityPending(initial.request, ctx.companyId))) && (
        <Notice>{qt('recoveryDiscarded')}</Notice>
      )}
      <ErrorNotice error={error} />
      {recovered && <Notice>{qt('recovered')}</Notice>}
      {pending && (
        <section className="space-y-3 rounded-xl border p-4">
          <Notice>{qt('unknownRequest')}</Notice>
          {missing && <Notice>{qt('receiptMissing')}</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => void recover(false)}
            >
              {qt('checkReceipt')}
            </Button>
            <Button disabled={busy} onClick={() => void recover(true)}>
              {qt('retryOriginal')}
            </Button>
          </div>
        </section>
      )}
      {children}
    </OperationsContext.Provider>
  );
}
