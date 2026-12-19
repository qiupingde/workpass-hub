import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import type { PlanningMutationResult } from '@/config/hr/roster-planning';
import { ApiError, apiPost } from '@/lib/api-client';
import { readRosterPlanning } from '@/lib/hr-roster-planning-client';
import { Button } from '@/components/ui/button';

import { readRecovery, writeRecovery } from '../roster/recovery';
import { ErrorNotice, Notice, pt } from './common';
import {
  planningRecoveryUserPrefix,
  planningRejectionIsCertain,
  planningResult,
  snapshotPlanningPending,
  validPlanningPending,
  type PlanningPending,
} from './recovery';

export interface PlanningContext {
  userId: string;
  companyId: string;
}
/** Discard visible configuration/data after a current authorization failure; unknown writes retain their original key. */
export function usePlanningReadGuard(ctx: PlanningContext) {
  const client = useQueryClient();
  return (e: unknown) => {
    if (e instanceof ApiError && [401, 403, 404].includes(e.httpStatus ?? 0))
      void client.invalidateQueries({
        queryKey: ['roster-planning', ctx.userId, ctx.companyId],
      });
  };
}
export function usePlanningQuery<T>(
  ctx: PlanningContext,
  view: string,
  params: Record<string, string> = {},
  enabled = true
) {
  return useQuery({
    queryKey: ['roster-planning', ctx.userId, ctx.companyId, view, params],
    queryFn: ({ signal }) =>
      readRosterPlanning<T>(ctx.companyId, view, params, signal),
    enabled,
    retry: false,
    gcTime: 0,
  });
}
interface Operations {
  busy: boolean;
  unresolved: boolean;
  run: (
    action: PlanningPending['action'],
    data: Record<string, unknown>
  ) => Promise<PlanningMutationResult>;
}
const OperationsContext = createContext<Operations | null>(null);
export function usePlanningWrite() {
  const v = useContext(OperationsContext);
  if (!v) throw Error('Missing planning operations');
  return v;
}
export function PlanningOperations({
  ctx,
  children,
  onRecovered,
  canManage,
  accessLost,
}: {
  ctx: PlanningContext;
  children: ReactNode;
  canManage: boolean;
  accessLost: boolean;
  onRecovered: (
    action: PlanningPending['action'],
    result: PlanningMutationResult
  ) => void;
}) {
  const allowed = useRef(canManage);
  allowed.current = canManage;
  const client = useQueryClient(),
    active = useRef(true),
    lock = useRef(false);
  const storageKey =
    typeof window === 'undefined'
      ? ''
      : planningRecoveryUserPrefix(ctx.userId) + ctx.companyId;
  const [initial] = useState(() =>
    readRecovery<unknown>(storageKey, ctx.userId, ctx.companyId)
  );
  const [pending, setPending] = useState<PlanningPending | null>(() =>
      validPlanningPending(initial.request, ctx.companyId)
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
    const old = readRecovery<PlanningPending>(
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
      queryKey: ['roster-planning', ctx.userId, ctx.companyId],
    });
  useEffect(() => {
    if (accessLost) {
      const request = pendingRef.current;
      if (request) clear(request.data.idempotencyKey);
      setError(null);
      setRecovered(false);
    }
  }, [accessLost]);
  const execute = async (request: PlanningPending) => {
    if (lock.current || !active.current || !allowed.current)
      throw Error(pt('identityChanged'));
    lock.current = true;
    setBusy(true);
    setError(null);
    setRecovered(false);
    try {
      const result = await apiPost<PlanningMutationResult>(
        '/api/hr/roster-planning',
        {
          companyId: request.companyId,
          action: request.action,
          data: request.data,
        }
      );
      if (!planningResult(result)) throw Error(pt('invalidResponse'));
      clear(request.data.idempotencyKey);
      if (!active.current) throw Error(pt('identityChanged'));
      await refresh();
      if (!active.current) throw Error(pt('identityChanged'));
      onRecovered(request.action, result);
      return result;
    } catch (e) {
      if (planningRejectionIsCertain(e)) clear(request.data.idempotencyKey);
      if (active.current) {
        setError(e instanceof Error ? e : Error(pt('requestFailed')));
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
    action: PlanningPending['action'],
    data: Record<string, unknown>
  ) => {
    if (
      pendingRef.current ||
      lock.current ||
      !active.current ||
      !allowed.current
    )
      throw Error(pt('resolveFirst'));
    const request = snapshotPlanningPending(
      ctx.companyId,
      action,
      data,
      crypto.randomUUID()
    );
    if (!validPlanningPending(request, ctx.companyId))
      throw Error(pt('invalidRequest'));
    try {
      writeRecovery(storageKey, ctx.userId, ctx.companyId, request);
    } catch {
      throw Error(pt('storageUnavailable'));
    }
    pendingRef.current = request;
    setPending(request);
    return execute(request);
  };
  const recover = async (retry: boolean) => {
    const request = pendingRef.current;
    if (!request || lock.current || !active.current || !allowed.current) return;
    try {
      let result: PlanningMutationResult | undefined;
      if (retry) result = await execute(request);
      else {
        lock.current = true;
        setBusy(true);
        setError(null);
        try {
          const receipt = await readRosterPlanning<PlanningMutationResult>(
            ctx.companyId,
            'receipt',
            { requestKey: request.data.idempotencyKey }
          );
          if (!active.current) return;
          if (!planningResult(receipt)) throw Error(pt('invalidResponse'));
          result = receipt;
          clear(request.data.idempotencyKey);
          await refresh();
        } catch (e) {
          if (
            e instanceof ApiError &&
            e.responseValidated &&
            e.httpStatus === 404
          ) {
            if (active.current) setMissing(true);
          } else {
            throw e;
          }
        }
      }
      if (result && active.current) {
        setRecovered(true);
        onRecovered(request.action, result);
      }
    } catch (e) {
      if (active.current) {
        setError(e instanceof Error ? e : Error(pt('requestFailed')));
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
          !validPlanningPending(initial.request, ctx.companyId))) && (
        <Notice>{pt('recoveryDiscarded')}</Notice>
      )}
      <ErrorNotice error={error} />
      {recovered && <Notice>{pt('recovered')}</Notice>}
      {pending && canManage && (
        <section className="space-y-3 rounded-xl border p-4">
          <Notice>{pt(busy ? 'requestRunning' : 'unknownRequest')}</Notice>
          {missing && <Notice>{pt('receiptMissing')}</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => void recover(false)}
            >
              {pt('checkReceipt')}
            </Button>
            <Button disabled={busy} onClick={() => void recover(true)}>
              {pt('retryOriginal')}
            </Button>
          </div>
        </section>
      )}
      {children}
    </OperationsContext.Provider>
  );
}
