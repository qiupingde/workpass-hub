import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { ApiError, apiPost } from '@/lib/api-client';
import { readPayrollSettlement } from '@/lib/hr-payroll-settlement-client';
import { readPayrollWindows } from '@/lib/hr-payroll-windows-client';
import { Button } from '@/components/ui/button';

import { readRecovery, writeRecovery } from '../roster/recovery';
import { ErrorNotice, Notice, pt } from './common';
import {
  legacyFinanceAction,
  payrollRecoveryUserPrefix,
  payrollRejectionIsCertain,
  payrollRequestPath,
  payrollResponseForRequest,
  payrollResult,
  snapshotPayrollPending,
  validPayrollPending,
  type PayrollPending,
} from './recovery';

type PayrollWriteResult = ReturnType<typeof payrollResponseForRequest>;

export interface PayrollContext {
  userId: string;
  companyId: string;
}
/** Discard visible configuration/data after a current authorization failure; unknown writes retain their original key. */
export function usePayrollReadGuard(ctx: PayrollContext, target = 'default') {
  const client = useQueryClient();
  return (e: unknown) => {
    const gate = ['payroll-read-rechecked', ctx.userId, ctx.companyId, target];
    if (!e) {
      client.removeQueries({ queryKey: gate, exact: true });
      return;
    }
    if (
      e instanceof ApiError &&
      e.responseValidated &&
      [401, 403, 404].includes(e.httpStatus ?? 0)
    ) {
      if (!client.getQueryData(gate)) {
        client.setQueryData(gate, true);
        void client.invalidateQueries({
          queryKey: [
            'payroll-settlement',
            ctx.userId,
            ctx.companyId,
            'configuration',
          ],
        });
      }
    }
  };
}
export function usePayrollQuery<T>(
  ctx: PayrollContext,
  view: string,
  params: Record<string, string> = {},
  enabled = true
) {
  const client = useQueryClient();
  const useV1 =
    ['policies', 'policy', 'claimCandidates', 'batchCandidates'].includes(
      view
    ) ||
    (view === 'quantityCandidates' && !!params.period);
  const query = useQuery({
    queryKey: [
      'payroll-settlement',
      ctx.userId,
      ctx.companyId,
      view,
      params,
      useV1 ? 'v1' : 'v2',
    ],
    queryFn: ({ signal }) =>
      (useV1
        ? readPayrollSettlement(
            ctx.companyId,
            view as keyof import('@/config/hr/payroll-settlement').PayrollSettlementReadResult,
            params,
            signal
          )
        : readPayrollWindows(
            ctx.companyId,
            view as keyof import('@/config/hr/payroll-windows').PayrollWindowsReadResult,
            params,
            signal
          )) as Promise<T>,
    enabled,
    retry: false,
    gcTime: 0,
  });
  useEffect(() => {
    const gateKey = [
      'payroll-access-rechecked',
      ctx.userId,
      ctx.companyId,
      view,
      params,
    ];
    if (!query.error && query.data !== undefined)
      client.removeQueries({ queryKey: gateKey, exact: true });
    if (
      view !== 'configuration' &&
      query.error instanceof ApiError &&
      query.error.responseValidated &&
      [401, 403, 404].includes(query.error.httpStatus ?? 0) &&
      !client.getQueryData(gateKey)
    ) {
      // Revalidate the parent once per failed target, avoiding a refetch/remount loop for a persistent 404.
      client.setQueryData(gateKey, true);
      void client.invalidateQueries({
        queryKey: [
          'payroll-settlement',
          ctx.userId,
          ctx.companyId,
          'configuration',
        ],
      });
    }
  }, [
    query.error,
    query.data,
    client,
    ctx.userId,
    ctx.companyId,
    view,
    JSON.stringify(params),
  ]);
  return query;
}
interface Operations {
  busy: boolean;
  unresolved: boolean;
  run: (
    action: PayrollPending['action'],
    data: Record<string, unknown>,
    targetPayrollId?: string,
    endpoint?: PayrollPending['endpoint']
  ) => Promise<PayrollWriteResult>;
}
const OperationsContext = createContext<Operations | null>(null);
export const useOptionalPayrollWrite = () => useContext(OperationsContext);
export function usePayrollWrite() {
  const v = useContext(OperationsContext);
  if (!v) throw Error('Missing payroll operations');
  return v;
}
export function PayrollOperations({
  ctx,
  children,
  onRecovered,
  canWrite,
  accessLost,
}: {
  ctx: PayrollContext;
  children: ReactNode;
  canWrite: boolean;
  accessLost: boolean;
  onRecovered: (
    action: PayrollPending['action'],
    result: PayrollWriteResult
  ) => void;
}) {
  const allowed = useRef(canWrite);
  allowed.current = canWrite;
  const client = useQueryClient(),
    active = useRef(true),
    lock = useRef(false);
  const storageKey =
    typeof window === 'undefined'
      ? ''
      : payrollRecoveryUserPrefix(ctx.userId) + ctx.companyId;
  const [initial] = useState(() =>
    readRecovery<unknown>(storageKey, ctx.userId, ctx.companyId)
  );
  const [pending, setPending] = useState<PayrollPending | null>(() =>
      validPayrollPending(initial.request, ctx.companyId)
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
    const old = readRecovery<PayrollPending>(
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
    Promise.all([
      client.invalidateQueries({
        queryKey: ['payroll-settlement', ctx.userId, ctx.companyId],
      }),
      client.invalidateQueries({ queryKey: ['employee-payroll'] }),
      client.invalidateQueries({ queryKey: ['hr'] }),
    ]);
  useEffect(() => {
    if (accessLost) {
      // Company access denial hides the UI; it does not establish whether an
      // earlier unknown write committed. Keep the origin/user/company envelope.
      // Explicit logout, another identity and expiry are handled separately.
      setError(null);
      setRecovered(false);
    }
  }, [accessLost]);
  const execute = async (
    request: PayrollPending,
    attempt: 'initial' | 'recovery'
  ) => {
    if (lock.current || !active.current || !allowed.current)
      throw Error(pt('identityChanged'));
    lock.current = true;
    setBusy(true);
    setError(null);
    setRecovered(false);
    try {
      const raw = await apiPost<unknown>(payrollRequestPath(request), {
        companyId: request.companyId,
        action: request.action,
        data: request.data,
      });
      let result: PayrollWriteResult;
      try {
        result = payrollResponseForRequest(raw, request);
      } catch {
        throw Error(pt('invalidResponse'));
      }
      clear(request.data.idempotencyKey);
      if (!active.current) throw Error(pt('identityChanged'));
      await refresh();
      if (!active.current) throw Error(pt('identityChanged'));
      onRecovered(request.action, result);
      return result;
    } catch (e) {
      if (payrollRejectionIsCertain(e, attempt))
        clear(request.data.idempotencyKey);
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
    action: PayrollPending['action'],
    data: Record<string, unknown>,
    targetPayrollId?: string,
    endpoint?: PayrollPending['endpoint']
  ) => {
    if (
      typeof window !== 'undefined' &&
      !window.dispatchEvent(
        new Event('hr:workspace-draft-navigation', { cancelable: true })
      )
    )
      throw Error(pt('resolveFirst'));
    if (
      pendingRef.current ||
      lock.current ||
      !active.current ||
      !allowed.current
    )
      throw Error(pt('resolveFirst'));
    const request = snapshotPayrollPending(
      ctx.companyId,
      action,
      data,
      crypto.randomUUID(),
      targetPayrollId,
      legacyFinanceAction(action) || action.startsWith('policy.')
        ? undefined
        : (endpoint ?? 'windows_v2')
    );
    if (!validPayrollPending(request, ctx.companyId))
      throw Error(pt('invalidRequest'));
    try {
      writeRecovery(storageKey, ctx.userId, ctx.companyId, request);
    } catch {
      throw Error(pt('storageUnavailable'));
    }
    pendingRef.current = request;
    setPending(request);
    return execute(request, 'initial');
  };
  const recover = async (retry: boolean) => {
    const request = pendingRef.current;
    if (!request || lock.current || !active.current || !allowed.current) return;
    try {
      let result: PayrollWriteResult | undefined;
      if (retry) result = await execute(request, 'recovery');
      else {
        if (legacyFinanceAction(request.action)) return;
        lock.current = true;
        setBusy(true);
        setError(null);
        try {
          const params = { requestKey: request.data.idempotencyKey };
          const receipt =
            request.endpoint === 'windows_v2'
              ? await readPayrollWindows(ctx.companyId, 'receipt', params)
              : await readPayrollSettlement(ctx.companyId, 'receipt', params);
          if (!active.current) return;
          if (!payrollResult(receipt, request.action))
            throw Error(pt('invalidResponse'));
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
        if (!retry) onRecovered(request.action, result);
      }
    } catch (e) {
      // A receipt/read failure cannot disprove the earlier write. Revalidate
      // current access and hide details, retaining the original request only in
      // its bounded identity-isolated recovery slot until positively resolved.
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
          !validPayrollPending(initial.request, ctx.companyId))) && (
        <Notice>{pt('recoveryDiscarded')}</Notice>
      )}
      <ErrorNotice error={error} />
      {recovered && <Notice>{pt('recovered')}</Notice>}
      {pending && canWrite && (
        <section className="space-y-3 rounded-xl border p-4">
          <Notice>{pt(busy ? 'requestRunning' : 'unknownRequest')}</Notice>
          {missing && <Notice>{pt('receiptMissing')}</Notice>}
          <div className="flex flex-wrap gap-2">
            {!legacyFinanceAction(pending.action) && (
              <Button
                disabled={busy}
                variant="outline"
                onClick={() => void recover(false)}
              >
                {pt('checkReceipt')}
              </Button>
            )}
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
