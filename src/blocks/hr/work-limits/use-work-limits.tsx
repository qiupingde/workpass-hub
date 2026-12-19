import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import type { WorkLimitReceipt } from '@/config/hr/work-limits';
import { ApiError, apiPost } from '@/lib/api-client';
import {
  clearWorkLimitIdentity,
  currentWorkLimitGeneration,
  currentWorkLimitIdentity,
  setWorkLimitIdentity,
  workLimitExecutedEvent,
  type WorkLimitIntent,
} from '@/lib/hr-work-limit-intent';
import { readWorkLimits } from '@/lib/hr-work-limits-client';
import { Button } from '@/components/ui/button';

import { readRecovery, writeRecovery } from '../roster/recovery';
import { ErrorNotice, Notice, wt } from './common';

export interface WorkLimitsContext {
  userId: string;
  companyId: string;
}
export function useWorkLimitScope(
  userId: string | undefined,
  companyId: string
) {
  useLayoutEffect(() => {
    const generation = setWorkLimitIdentity(userId || '', companyId);
    return () => clearWorkLimitIdentity(generation);
  }, [userId, companyId]);
}
/** Only a successful authorized original command can close its originating form. */
export function useWorkLimitExecuted(
  companyId: string,
  callback: (value: WorkLimitIntent) => void
) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;
  useEffect(() => {
    const receive = (event: Event) => {
      const value = (event as CustomEvent<WorkLimitIntent>).detail;
      if (value && currentWorkLimitGeneration(value, companyId))
        callbackRef.current(value);
    };
    window.addEventListener(workLimitExecutedEvent, receive);
    return () => window.removeEventListener(workLimitExecutedEvent, receive);
  }, [companyId]);
}
export function useWorkLimitsQuery<T>(
  ctx: WorkLimitsContext,
  view: string,
  params: Record<string, string> = {},
  enabled = true
) {
  return useQuery({
    queryKey: ['work-limits', ctx.userId, ctx.companyId, view, params],
    queryFn: ({ signal }) =>
      readWorkLimits<T>(ctx.companyId, view, params, signal),
    enabled,
    retry: false,
    gcTime: 0,
  });
}
export const workLimitRecoveryPrefix = 'workpass-work-limit-pending:';
export const workLimitRecoveryUserPrefix = (userId: string) =>
  workLimitRecoveryPrefix +
  encodeURIComponent(window.location.origin) +
  ':' +
  userId +
  ':';
type Pending = {
  url: string;
  companyId: string;
  action: string;
  data: Record<string, unknown> & { idempotencyKey: string };
};
type Result = Record<string, unknown>;
const actions = [
  'policy.save',
  'policy.publish',
  'policy.deactivate',
  'evaluation.create',
  'exception.request',
  'exception.review',
  'exception.cancel',
];
const validPending = (p: Pending | null, companyId: string): p is Pending =>
  !!p &&
  p.companyId === companyId &&
  typeof p.data?.idempotencyKey === 'string' &&
  ((p.url === '/api/hr/work-limits' && actions.includes(p.action)) ||
    (p.url === '/api/hr/command' &&
      ['time.save', 'time.submit', 'time.approve'].includes(p.action)) ||
    (p.url === '/api/hr/time-batches' &&
      ['unit.save', 'unit.submit'].includes(p.action)) ||
    (p.url === '/api/hr/attendance' && p.action === 'drafts.create'));
interface Operations {
  busy: boolean;
  unresolved: boolean;
  run: (
    action: string,
    data: Record<string, unknown>,
    url?: string
  ) => Promise<Result>;
}
const Context = createContext<Operations | null>(null);
export const useWorkLimitsWrite = () => {
  const value = useContext(Context);
  if (!value) throw new Error('Work limit operations missing');
  return value;
};
export function WorkLimitsOperations({
  ctx,
  children,
  onRecovered,
}: {
  ctx: WorkLimitsContext;
  children: ReactNode;
  onRecovered?: (action: string, result: Result) => void;
}) {
  const client = useQueryClient();
  const storageKey =
    typeof window === 'undefined'
      ? ''
      : workLimitRecoveryUserPrefix(ctx.userId) + ctx.companyId;
  const [initial] = useState(() =>
    readRecovery<Pending>(storageKey, ctx.userId, ctx.companyId)
  );
  const [pending, setPending] = useState<Pending | null>(() =>
    validPending(initial.request, ctx.companyId) ? initial.request : null
  );
  const ref = useRef(pending),
    active = useRef(true),
    locked = useRef(false);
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
  const sameIdentity = () => {
    const i = currentWorkLimitIdentity();
    return i.userId === ctx.userId && i.companyId === ctx.companyId;
  };
  const clear = (key: string) => {
    const old = readRecovery<Pending>(
      storageKey,
      ctx.userId,
      ctx.companyId
    ).request;
    if (old?.data.idempotencyKey === key) {
      try {
        sessionStorage.removeItem(storageKey);
      } catch {}
    }
    ref.current = null;
    if (active.current) {
      setPending(null);
      setMissing(false);
    }
  };
  const refresh = async (configuration = false) => {
    if (!active.current || !sameIdentity()) return;
    await client.invalidateQueries({
      predicate: (q) => {
        const kind = String(q.queryKey[0]);
        if (kind === 'work-limits')
          return (
            q.queryKey[1] === ctx.userId &&
            q.queryKey[2] === ctx.companyId &&
            (configuration || q.queryKey[3] !== 'configuration')
          );
        return [
          'hr-workspace',
          'time-batches',
          'attendance',
          'hr-conflicts',
          'hr-conflict-detail',
        ].includes(kind);
      },
    });
  };
  const execute = async (request: Pending): Promise<Result> => {
    if (locked.current || !active.current || !sameIdentity())
      throw new Error(wt('identityChanged'));
    const generation = currentWorkLimitIdentity().generation;
    locked.current = true;
    setBusy(true);
    setError(null);
    setRecovered(false);
    try {
      const value = await apiPost<Result>(request.url, {
        companyId: request.companyId,
        action: request.action,
        data: request.data,
      });
      if (
        !value ||
        typeof value !== 'object' ||
        (request.url === '/api/hr/work-limits' &&
          (typeof value.id !== 'string' || !Number.isInteger(value.version)))
      )
        throw new Error(wt('invalidResponse'));
      clear(request.data.idempotencyKey);
      if (
        !active.current ||
        !sameIdentity() ||
        generation !== currentWorkLimitIdentity().generation
      )
        throw new Error(wt('identityChanged'));
      if (value.outcome === 'blocked') {
        await refresh();
        throw new Error(wt('originalBlocked'));
      }
      await refresh(request.action.startsWith('policy.'));
      return value;
    } catch (cause) {
      const failure =
        cause instanceof Error ? cause : new Error(wt('requestFailed'));
      if (
        cause instanceof ApiError &&
        cause.responseValidated &&
        [400, 401, 403, 404, 409, 413, 422, 429].includes(cause.httpStatus ?? 0)
      )
        clear(request.data.idempotencyKey);
      if (active.current && sameIdentity()) setError(failure);
      if (
        cause instanceof ApiError &&
        [401, 403, 404, 409].includes(cause.httpStatus ?? 0)
      )
        await refresh([401, 403, 404].includes(cause.httpStatus ?? 0));
      throw failure;
    } finally {
      locked.current = false;
      if (active.current) setBusy(false);
    }
  };
  const run = async (
    action: string,
    data: Record<string, unknown>,
    url = '/api/hr/work-limits'
  ) => {
    if (ref.current || locked.current) throw new Error(wt('resolveFirst'));
    const request: Pending = {
      url,
      companyId: ctx.companyId,
      action,
      data: { ...data, idempotencyKey: crypto.randomUUID() },
    };
    if (!validPending(request, ctx.companyId) || !sameIdentity())
      throw new Error(wt('identityChanged'));
    try {
      writeRecovery(storageKey, ctx.userId, ctx.companyId, request);
    } catch {
      throw new Error(wt('storageUnavailable'));
    }
    ref.current = request;
    setPending(request);
    return execute(request);
  };
  const recover = async (retry: boolean) => {
    const request = ref.current;
    if (!request || busy || !sameIdentity()) return;
    try {
      if (retry) {
        const value = await execute(request);
        if (active.current && sameIdentity()) {
          setRecovered(true);
          onRecovered?.(request.action, value);
        }
      } else {
        setBusy(true);
        setError(null);
        const receipt = await readWorkLimits<WorkLimitReceipt>(
          ctx.companyId,
          'receipt',
          { requestKey: request.data.idempotencyKey }
        );
        if (!active.current || !sameIdentity()) return;
        if (receipt.found && receipt.result) {
          clear(request.data.idempotencyKey);
          setRecovered(true);
          await refresh();
          onRecovered?.(request.action, { ...receipt.result });
        } else setMissing(true);
      }
    } catch (cause) {
      if (active.current && sameIdentity())
        setError(
          cause instanceof Error ? cause : new Error(wt('requestFailed'))
        );
    } finally {
      if (active.current) setBusy(false);
    }
  };
  return (
    <Context.Provider value={{ busy, unresolved: !!pending, run }}>
      {initial.discarded && <Notice>{wt('recoveryDiscarded')}</Notice>}
      <ErrorNotice error={error} />
      {recovered && <Notice>{wt('recovered')}</Notice>}
      {pending && (
        <div className="space-y-3 rounded-xl border p-4">
          <Notice>{wt('unknownRequest')}</Notice>
          {missing && <Notice>{wt('receiptMissing')}</Notice>}
          <div className="flex flex-wrap gap-2">
            {pending.url === '/api/hr/work-limits' && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void recover(false)}
              >
                {wt('checkReceipt')}
              </Button>
            )}
            <Button disabled={busy} onClick={() => void recover(true)}>
              {wt('retryOriginalRequest')}
            </Button>
          </div>
        </div>
      )}
      {children}
    </Context.Provider>
  );
}
