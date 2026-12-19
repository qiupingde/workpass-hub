import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { readLeaveEntitlements } from '@/lib/hr-leave-entitlements-client';
import { Button } from '@/components/ui/button';

import { readRecovery, writeRecovery } from '../roster/recovery';
import { ErrorNotice, et, Notice } from './common';
import {
  adjustmentRecoveryAllowed,
  entitlementRecoveryUserPrefix,
  entitlementRejectionIsCertain,
  entitlementResult,
  snapshotEntitlementPending,
  validEntitlementPending,
  type EntitlementPending,
} from './recovery';
import { entitlementRepresentationCompatible } from './representation';

type EntitlementWriteResult = { id: string; version?: number };

export interface EntitlementContext {
  userId: string;
  companyId: string;
  sessionId?: string;
  format?: 'roster-v2';
  rosterRevocationReview?: boolean;
}
/** Discard visible configuration/data after a current authorization failure; unknown writes retain their original key. */
export function useEntitlementReadGuard(ctx: EntitlementContext) {
  const client = useQueryClient();
  return (e: unknown) => {
    if (e instanceof ApiError && [401, 403, 404].includes(e.httpStatus ?? 0))
      void client.invalidateQueries({
        queryKey: ['leave-entitlements', ctx.userId, ctx.companyId],
      });
  };
}
export function useEntitlementQuery<T>(
  ctx: EntitlementContext,
  view: string,
  params: Record<string, string> = {},
  enabled = true
) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [
      'leave-entitlements',
      ctx.userId,
      ctx.companyId,
      view,
      ctx.sessionId,
      ctx.format,
      params,
    ],
    queryFn: async ({ signal }) => {
      const result = await readLeaveEntitlements<T>(
        ctx.companyId,
        view,
        params,
        signal,
        ctx.format
      );
      if (
        !entitlementRepresentationCompatible(result, ctx.format === 'roster-v2')
      )
        throw Error(et('invalidResponse'));
      return result;
    },
    enabled,
    retry: false,
    gcTime: 0,
  });
  useEffect(() => {
    const gateKey = [
      'entitlement-access-rechecked',
      ctx.userId,
      ctx.companyId,
      view,
      ctx.sessionId,
      ctx.format,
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
          'leave-entitlements',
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
    ctx.sessionId,
    ctx.format,
    view,
    JSON.stringify(params),
  ]);
  return query;
}
interface Operations {
  busy: boolean;
  unresolved: boolean;
  run: (
    action: EntitlementPending['action'],
    data: Record<string, unknown>,
    format?: 'roster-v2'
  ) => Promise<EntitlementWriteResult>;
}
const OperationsContext = createContext<Operations | null>(null);
export const useOptionalEntitlementWrite = () => useContext(OperationsContext);
export function useEntitlementWrite() {
  const v = useContext(OperationsContext);
  if (!v) throw Error('Missing entitlement operations');
  return v;
}
export function EntitlementOperations({
  ctx,
  children,
  onRecovered,
  canWrite,
  accessLost,
  canAdjustLegacy = false,
}: {
  ctx: EntitlementContext;
  children: ReactNode;
  canWrite: boolean;
  accessLost: boolean;
  canAdjustLegacy?: boolean;
  onRecovered: (
    action: EntitlementPending['action'],
    result: EntitlementWriteResult
  ) => void;
}) {
  const allowed = useRef(canWrite);
  allowed.current = canWrite;
  const adjustmentAllowed = useRef(canAdjustLegacy);
  adjustmentAllowed.current = canAdjustLegacy;
  const client = useQueryClient(),
    active = useRef(true),
    lock = useRef(false);
  const storageKey =
    typeof window === 'undefined'
      ? ''
      : entitlementRecoveryUserPrefix(ctx.userId) + ctx.companyId;
  const [initial] = useState(() =>
    readRecovery<unknown>(
      storageKey,
      ctx.userId,
      ctx.companyId,
      (v) =>
        validEntitlementPending(v, ctx.companyId) &&
        v.action === 'entitlement.adjust'
    )
  );
  const [pending, setPending] = useState<EntitlementPending | null>(() =>
      validEntitlementPending(initial.request, ctx.companyId)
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
    const old = readRecovery<EntitlementPending>(
      storageKey,
      ctx.userId,
      ctx.companyId,
      (v) =>
        validEntitlementPending(v, ctx.companyId) &&
        v.action === 'entitlement.adjust'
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
        queryKey: ['leave-entitlements', ctx.userId, ctx.companyId],
      }),
      client.invalidateQueries({ queryKey: ['leave-management'] }),
      client.invalidateQueries({ queryKey: ['leave'] }),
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
    request: EntitlementPending,
    attempt: 'initial' | 'recovery'
  ) => {
    if (
      lock.current ||
      !active.current ||
      !allowed.current ||
      !adjustmentRecoveryAllowed(
        request,
        ctx.sessionId,
        adjustmentAllowed.current
      )
    )
      throw Error(et('identityChanged'));
    lock.current = true;
    setBusy(true);
    setError(null);
    setRecovered(false);
    try {
      if (request.action === 'entitlement.adjust') {
        const params = new URLSearchParams({
          companyId: ctx.companyId,
          view: 'configuration',
        });
        const latest = await apiGet<{ canManage?: boolean }>(
          '/api/hr/leave-management?' + params,
          request.format
            ? { headers: { 'X-WorkPass-Leave-Format': request.format } }
            : undefined
        );
        if (
          !active.current ||
          !allowed.current ||
          !adjustmentAllowed.current ||
          latest.canManage !== true
        )
          throw Error(et('identityChanged'));
      }
      const result = await apiPost<EntitlementWriteResult>(
        request.action === 'leave.submit'
          ? '/api/hr/mobile/leave'
          : request.action.startsWith('policy.') ||
              request.action === 'entitlement.adjust'
            ? '/api/hr/leave-management'
            : '/api/hr/leave-entitlements',
        {
          companyId: request.companyId,
          action: request.action === 'leave.submit' ? 'submit' : request.action,
          data: request.data,
        },
        request.format
          ? { headers: { 'X-WorkPass-Leave-Format': request.format } }
          : undefined
      );
      if (!entitlementResult(result, request.action))
        throw Error(et('invalidResponse'));
      clear(request.data.idempotencyKey);
      if (!active.current) throw Error(et('identityChanged'));
      await refresh();
      if (!active.current) throw Error(et('identityChanged'));
      onRecovered(request.action, result);
      return result;
    } catch (e) {
      if (entitlementRejectionIsCertain(e, attempt))
        clear(request.data.idempotencyKey);
      if (active.current) {
        setError(e instanceof Error ? e : Error(et('requestFailed')));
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
    action: EntitlementPending['action'],
    data: Record<string, unknown>,
    format?: 'roster-v2'
  ) => {
    if (
      pendingRef.current ||
      lock.current ||
      !active.current ||
      !allowed.current ||
      (action === 'entitlement.adjust' && !adjustmentAllowed.current)
    )
      throw Error(et('resolveFirst'));
    const request = snapshotEntitlementPending(
      ctx.companyId,
      action,
      data,
      crypto.randomUUID(),
      format ?? (action.startsWith('policy.') ? undefined : ctx.format),
      ctx.sessionId
    );
    if (!validEntitlementPending(request, ctx.companyId))
      throw Error(et('invalidRequest'));
    try {
      writeRecovery(storageKey, ctx.userId, ctx.companyId, request);
    } catch {
      throw Error(et('storageUnavailable'));
    }
    pendingRef.current = request;
    setPending(request);
    return execute(request, 'initial');
  };
  const recover = async (retry: boolean) => {
    const request = pendingRef.current;
    if (
      !request ||
      lock.current ||
      !active.current ||
      !allowed.current ||
      !adjustmentRecoveryAllowed(
        request,
        ctx.sessionId,
        adjustmentAllowed.current
      )
    )
      return;
    try {
      let result: EntitlementWriteResult | undefined;
      if (retry) result = await execute(request, 'recovery');
      else {
        lock.current = true;
        setBusy(true);
        setError(null);
        try {
          const receipt =
            request.action === 'entitlement.adjust'
              ? await apiGet<EntitlementWriteResult>(
                  '/api/hr/leave-management?' +
                    new URLSearchParams({
                      companyId: ctx.companyId,
                      view: 'adjustmentReceipt',
                      requestKey: request.data.idempotencyKey,
                    })
                )
              : await readLeaveEntitlements<EntitlementWriteResult>(
                  ctx.companyId,
                  request.action === 'leave.submit'
                    ? 'leaveReceipt'
                    : 'receipt',
                  { requestKey: request.data.idempotencyKey },
                  undefined,
                  request.format
                );
          if (!active.current) return;
          if (!entitlementResult(receipt, request.action))
            throw Error(et('invalidResponse'));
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
      // A receipt/read failure cannot disprove the earlier write. Revalidate
      // current access and hide details, retaining the original request only in
      // its bounded identity-isolated recovery slot until positively resolved.
      if (active.current) {
        setError(e instanceof Error ? e : Error(et('requestFailed')));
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
          !validEntitlementPending(initial.request, ctx.companyId))) && (
        <Notice>{et('recoveryDiscarded')}</Notice>
      )}
      <ErrorNotice error={error} />
      {recovered && <Notice>{et('recovered')}</Notice>}
      {pending?.action === 'entitlement.adjust' &&
        pending.sessionId !== ctx.sessionId && (
          <Notice>{et('identityChanged')}</Notice>
        )}
      {pending &&
        canWrite &&
        adjustmentRecoveryAllowed(pending, ctx.sessionId, canAdjustLegacy) && (
          <section className="space-y-3 rounded-xl border p-4">
            <Notice>{et(busy ? 'requestRunning' : 'unknownRequest')}</Notice>
            {missing && <Notice>{et('receiptMissing')}</Notice>}
            <div className="flex flex-wrap gap-2">
              {!pending.action.startsWith('policy.') && (
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() => void recover(false)}
                >
                  {et('checkReceipt')}
                </Button>
              )}
              <Button disabled={busy} onClick={() => void recover(true)}>
                {et('retryOriginal')}
              </Button>
            </div>
          </section>
        )}
      {children}
    </OperationsContext.Provider>
  );
}
