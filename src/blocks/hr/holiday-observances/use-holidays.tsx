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
import { readHolidays } from '@/lib/hr-holiday-observances-client';
import { Button } from '@/components/ui/button';

import { readRecovery, writeRecovery } from '../roster/recovery';
import { ErrorNotice, ht, Notice } from './common';
import {
  holidayRecoveryUserPrefix,
  holidayRejectionIsCertain,
  holidayResult,
  snapshotHolidayPending,
  validHolidayPending,
  type HolidayPending,
} from './recovery';

type HolidayWriteResult = { id: string; version?: number };

export interface HolidayContext {
  userId: string;
  companyId: string;
}
/** Discard visible configuration/data after a current authorization failure; unknown writes retain their original key. */
export function useHolidayReadGuard(ctx: HolidayContext, target = 'default') {
  const client = useQueryClient();
  return (e: unknown) => {
    const gate = ['holiday-read-rechecked', ctx.userId, ctx.companyId, target];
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
            'holiday-observances',
            ctx.userId,
            ctx.companyId,
            'configuration',
          ],
        });
      }
    }
  };
}
export function useHolidayQuery<T>(
  ctx: HolidayContext,
  view: string,
  params: Record<string, string> = {},
  enabled = true
) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['holiday-observances', ctx.userId, ctx.companyId, view, params],
    queryFn: ({ signal }) =>
      readHolidays<T>(ctx.companyId, view, params, signal),
    enabled,
    retry: false,
    gcTime: 0,
  });
  useEffect(() => {
    const gateKey = [
      'holiday-access-rechecked',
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
          'holiday-observances',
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
    action: HolidayPending['action'],
    data: Record<string, unknown>
  ) => Promise<HolidayWriteResult>;
}
const OperationsContext = createContext<Operations | null>(null);
export const useOptionalHolidayWrite = () => useContext(OperationsContext);
export function useHolidayWrite() {
  const v = useContext(OperationsContext);
  if (!v) throw Error('Missing holiday operations');
  return v;
}
export function HolidayOperations({
  ctx,
  children,
  onRecovered,
  canWrite,
  accessLost,
}: {
  ctx: HolidayContext;
  children: ReactNode;
  canWrite: boolean;
  accessLost: boolean;
  onRecovered: (
    action: HolidayPending['action'],
    result: HolidayWriteResult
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
      : holidayRecoveryUserPrefix(ctx.userId) + ctx.companyId;
  const [initial] = useState(() =>
    readRecovery<unknown>(storageKey, ctx.userId, ctx.companyId)
  );
  const [pending, setPending] = useState<HolidayPending | null>(() =>
      validHolidayPending(initial.request, ctx.companyId)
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
    const old = readRecovery<HolidayPending>(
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
        queryKey: ['holiday-observances', ctx.userId, ctx.companyId],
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
    request: HolidayPending,
    attempt: 'initial' | 'recovery'
  ) => {
    if (lock.current || !active.current || !allowed.current)
      throw Error(ht('identityChanged'));
    lock.current = true;
    setBusy(true);
    setError(null);
    setRecovered(false);
    try {
      const result = await apiPost<HolidayWriteResult>(
        '/api/hr/holiday-observances',
        {
          companyId: request.companyId,
          action: request.action,
          data: request.data,
        }
      );
      if (!holidayResult(result, request.action))
        throw Error(ht('invalidResponse'));
      clear(request.data.idempotencyKey);
      if (!active.current) throw Error(ht('identityChanged'));
      await refresh();
      if (!active.current) throw Error(ht('identityChanged'));
      onRecovered(request.action, result);
      return result;
    } catch (e) {
      if (holidayRejectionIsCertain(e, attempt))
        clear(request.data.idempotencyKey);
      if (active.current) {
        setError(e instanceof Error ? e : Error(ht('requestFailed')));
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
    action: HolidayPending['action'],
    data: Record<string, unknown>
  ) => {
    if (
      pendingRef.current ||
      lock.current ||
      !active.current ||
      !allowed.current
    )
      throw Error(ht('resolveFirst'));
    const request = snapshotHolidayPending(
      ctx.companyId,
      action,
      data,
      crypto.randomUUID()
    );
    if (!validHolidayPending(request, ctx.companyId))
      throw Error(ht('invalidRequest'));
    try {
      writeRecovery(storageKey, ctx.userId, ctx.companyId, request);
    } catch {
      throw Error(ht('storageUnavailable'));
    }
    pendingRef.current = request;
    setPending(request);
    return execute(request, 'initial');
  };
  const recover = async (retry: boolean) => {
    const request = pendingRef.current;
    if (!request || lock.current || !active.current || !allowed.current) return;
    try {
      let result: HolidayWriteResult | undefined;
      if (retry) result = await execute(request, 'recovery');
      else {
        lock.current = true;
        setBusy(true);
        setError(null);
        try {
          const receipt = await readHolidays<HolidayWriteResult>(
            ctx.companyId,
            'receipt',
            { requestKey: request.data.idempotencyKey }
          );
          if (!active.current) return;
          if (!holidayResult(receipt, request.action))
            throw Error(ht('invalidResponse'));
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
        setError(e instanceof Error ? e : Error(ht('requestFailed')));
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
          !validHolidayPending(initial.request, ctx.companyId))) && (
        <Notice>{ht('recoveryDiscarded')}</Notice>
      )}
      <ErrorNotice error={error} />
      {recovered && <Notice>{ht('recovered')}</Notice>}
      {pending && canWrite && (
        <section className="space-y-3 rounded-xl border p-4">
          <Notice>{ht(busy ? 'requestRunning' : 'unknownRequest')}</Notice>
          {missing && <Notice>{ht('receiptMissing')}</Notice>}
          <div className="flex flex-wrap gap-2">
            {
              <Button
                disabled={busy}
                variant="outline"
                onClick={() => void recover(false)}
              >
                {ht('checkReceipt')}
              </Button>
            }
            <Button disabled={busy} onClick={() => void recover(true)}>
              {ht('retryOriginal')}
            </Button>
          </div>
        </section>
      )}
      {children}
    </OperationsContext.Provider>
  );
}
