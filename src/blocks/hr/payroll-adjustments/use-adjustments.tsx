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
  PayrollAdjustmentMutationResult,
  PayrollAdjustmentQueryResult,
} from '@/config/hr/payroll-adjustments';
import { ApiError, apiPost } from '@/lib/api-client';
import {
  payrollAdjustmentsPath,
  readPayrollAdjustments,
} from '@/lib/hr-payroll-adjustments-client';
import { Button } from '@/components/ui/button';

import { readRecovery, writeRecovery } from '../roster/recovery';
import { at, ErrorNotice, Notice } from './common';
import {
  adjustmentRecoveryUserPrefix,
  adjustmentRejectionIsCertain,
  adjustmentResult,
  snapshotAdjustmentPending,
  validAdjustmentPending,
  type AdjustmentPending,
  type AdjustmentWriteAction,
} from './recovery';

export interface AdjustmentContext {
  userId: string;
  companyId: string;
}
const denied = (error: unknown) =>
  error instanceof ApiError &&
  error.responseValidated &&
  [401, 403, 404].includes(error.httpStatus ?? 0);
export function useAdjustmentReadGuard(ctx: AdjustmentContext, target: string) {
  const client = useQueryClient();
  return (error: unknown) => {
    const gate = [
      'adjustment-access-rechecked',
      ctx.userId,
      ctx.companyId,
      target,
    ];
    if (!error) client.removeQueries({ queryKey: gate, exact: true });
    else if (denied(error) && !client.getQueryData(gate)) {
      client.setQueryData(gate, true);
      void client.invalidateQueries({
        queryKey: [
          'payroll-adjustments',
          ctx.userId,
          ctx.companyId,
          'configuration',
        ],
      });
    }
  };
}
export function useAdjustmentQuery<
  V extends keyof PayrollAdjustmentQueryResult,
>(
  ctx: AdjustmentContext,
  view: V,
  params: Record<string, string> = {},
  enabled = true
) {
  const guard = useAdjustmentReadGuard(
    ctx,
    view + ':' + JSON.stringify(params)
  );
  const query = useQuery({
    queryKey: ['payroll-adjustments', ctx.userId, ctx.companyId, view, params],
    queryFn: ({ signal }) =>
      readPayrollAdjustments(ctx.companyId, view, params, signal),
    enabled,
    retry: false,
    gcTime: 0,
  });
  useEffect(() => {
    if (view !== 'configuration' && (query.error || query.data !== undefined))
      guard(query.error);
  }, [
    query.error,
    query.data,
    view,
    ctx.userId,
    ctx.companyId,
    JSON.stringify(params),
  ]);
  return query;
}
interface Operations {
  busy: boolean;
  unresolved: boolean;
  run: (
    action: AdjustmentWriteAction,
    data: Record<string, unknown>,
    targetCaseId?: string
  ) => Promise<PayrollAdjustmentMutationResult>;
}
const OperationsContext = createContext<Operations | null>(null);
export function useAdjustmentWrite() {
  const operations = useContext(OperationsContext);
  if (!operations) throw Error('Missing adjustment operations');
  return operations;
}
export function AdjustmentOperations({
  ctx,
  canWrite,
  accessLost,
  onRecovered,
  children,
}: {
  ctx: AdjustmentContext;
  canWrite: boolean;
  accessLost: boolean;
  onRecovered: (
    result: PayrollAdjustmentMutationResult,
    action: AdjustmentWriteAction
  ) => void;
  children: ReactNode;
}) {
  const allowed = useRef(canWrite);
  allowed.current = canWrite;
  const client = useQueryClient(),
    active = useRef(true),
    lock = useRef(false);
  const storageKey =
    typeof window === 'undefined'
      ? ''
      : adjustmentRecoveryUserPrefix(ctx.userId) + ctx.companyId;
  const [initial] = useState(() =>
    readRecovery<unknown>(storageKey, ctx.userId, ctx.companyId)
  );
  const [pending, setPending] = useState<AdjustmentPending | null>(() =>
    validAdjustmentPending(initial.request, ctx.companyId)
      ? initial.request
      : null
  );
  const pendingRef = useRef(pending);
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
  useEffect(() => {
    if (accessLost) {
      setError(null);
      setRecovered(false);
    }
  }, [accessLost]);
  const clear = (key: string) => {
    const previous = readRecovery<AdjustmentPending>(
      storageKey,
      ctx.userId,
      ctx.companyId
    ).request;
    if (previous?.data.idempotencyKey === key)
      try {
        sessionStorage.removeItem(storageKey);
      } catch {}
    pendingRef.current = null;
    if (active.current) {
      setPending(null);
      setMissing(false);
    }
  };
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({
        queryKey: ['payroll-adjustments', ctx.userId, ctx.companyId],
      }),
      client.invalidateQueries({
        queryKey: ['payroll-settlement', ctx.userId, ctx.companyId],
      }),
      client.invalidateQueries({ queryKey: ['employee-payroll'] }),
      client.invalidateQueries({ queryKey: ['hr'] }),
    ]);
  const execute = async (
    request: AdjustmentPending,
    attempt: 'initial' | 'recovery'
  ) => {
    if (lock.current || !active.current || !allowed.current)
      throw Error(at('identityChanged'));
    lock.current = true;
    setBusy(true);
    setError(null);
    setRecovered(false);
    try {
      const raw = await apiPost<unknown>(payrollAdjustmentsPath, {
        companyId: request.companyId,
        action: request.action,
        data: request.data,
      });
      if (!adjustmentResult(raw, request)) throw Error(at('invalidResponse'));
      clear(request.data.idempotencyKey);
      if (!active.current) throw Error(at('identityChanged'));
      await refresh();
      if (!active.current) throw Error(at('identityChanged'));
      onRecovered(raw, request.action);
      return raw;
    } catch (e) {
      if (adjustmentRejectionIsCertain(e, attempt))
        clear(request.data.idempotencyKey);
      if (active.current) {
        setError(e instanceof Error ? e : Error(at('requestFailed')));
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
  const run: Operations['run'] = async (action, data, targetCaseId) => {
    if (
      pendingRef.current ||
      lock.current ||
      !active.current ||
      !allowed.current
    )
      throw Error(at('resolveFirst'));
    const request = snapshotAdjustmentPending(
      ctx.companyId,
      action,
      data,
      crypto.randomUUID(),
      targetCaseId
    );
    try {
      writeRecovery(storageKey, ctx.userId, ctx.companyId, request);
    } catch {
      throw Error(at('storageUnavailable'));
    }
    pendingRef.current = request;
    setPending(request);
    return execute(request, 'initial');
  };
  const recover = async (retry: boolean) => {
    const request = pendingRef.current;
    if (!request || lock.current || !active.current || !allowed.current) return;
    try {
      let result: PayrollAdjustmentMutationResult | undefined;
      if (retry) result = await execute(request, 'recovery');
      else {
        lock.current = true;
        setBusy(true);
        setError(null);
        try {
          const raw = await readPayrollAdjustments(ctx.companyId, 'receipt', {
            idempotencyKey: request.data.idempotencyKey,
          });
          if (!active.current) return;
          if (!adjustmentResult(raw, request))
            throw Error(at('invalidResponse'));
          result = raw;
          clear(request.data.idempotencyKey);
          await refresh();
        } catch (e) {
          if (
            e instanceof ApiError &&
            e.responseValidated &&
            e.httpStatus === 404
          ) {
            if (active.current) setMissing(true);
            await refresh();
          } else throw e;
        }
      }
      if (result && active.current) {
        setRecovered(true);
        if (!retry) onRecovered(result, request.action);
      }
    } catch (e) {
      if (active.current) {
        setError(e instanceof Error ? e : Error(at('requestFailed')));
        if (denied(e)) await refresh();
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
          !validAdjustmentPending(initial.request, ctx.companyId))) && (
        <Notice>{at('recoveryDiscarded')}</Notice>
      )}
      <ErrorNotice error={error} />
      {recovered && <Notice>{at('recovered')}</Notice>}
      {pending && canWrite && (
        <section className="space-y-3 rounded-xl border p-4">
          <Notice>{at(busy ? 'requestRunning' : 'unknownRequest')}</Notice>
          {missing && <Notice>{at('receiptMissing')}</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => void recover(false)}
            >
              {at('checkReceipt')}
            </Button>
            <Button disabled={busy} onClick={() => void recover(true)}>
              {at('retryOriginal')}
            </Button>
          </div>
        </section>
      )}
      {children}
    </OperationsContext.Provider>
  );
}
