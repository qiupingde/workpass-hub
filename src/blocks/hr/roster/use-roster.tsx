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
  RosterAction,
  RosterCommand,
  RosterCommandData,
  RosterMutationResult,
} from '@/config/hr/roster';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { ErrorNotice, Notice, panelClass, rt } from './common';
import { readRecovery, recoveryUserPrefix, writeRecovery } from './recovery';

export interface RosterContext {
  userId: string;
  companyId: string;
}
export type RosterDraftCommand = {
  [A in RosterAction]: {
    action: A;
    data: Omit<RosterCommandData[A], 'idempotencyKey'>;
  };
}[RosterAction];
export const rosterUrl = (
  companyId: string,
  view: string,
  params: Record<string, string> = {}
) => '/api/hr/roster?' + new URLSearchParams({ companyId, view, ...params });
export function useRosterQuery<T>(
  ctx: RosterContext,
  view: string,
  params: Record<string, string> = {},
  enabled = true
) {
  return useQuery({
    queryKey: ['roster', ctx.userId, ctx.companyId, view, params],
    queryFn: ({ signal }) =>
      apiGet<T>(rosterUrl(ctx.companyId, view, params), { signal }),
    enabled,
    gcTime: 0,
    retry: false,
  });
}
export function useExactQuery<T>(
  ctx: RosterContext,
  endpoint: string,
  params: Record<string, string>,
  enabled = true
) {
  return useQuery({
    queryKey: ['roster', ctx.userId, ctx.companyId, 'exact', endpoint, params],
    queryFn: ({ signal }) =>
      apiGet<T>(
        endpoint +
          '?' +
          new URLSearchParams({ companyId: ctx.companyId, ...params }),
        { signal }
      ),
    enabled,
    gcTime: 0,
    retry: false,
  });
}
interface Operations {
  busy: boolean;
  unresolved: boolean;
  run: (command: RosterDraftCommand) => Promise<RosterMutationResult>;
}
const Context = createContext<Operations | null>(null);
export function useRosterOperations() {
  const value = useContext(Context);
  if (!value) throw new Error('Roster operations missing');
  return value;
}
const actions: RosterAction[] = [
  'team.save',
  'member.save',
  'plan.create',
  'plan.copy',
  'plan.withdraw',
  'plan.update',
  'plan.preview',
  'plan.publish',
  'plan.cancel',
  'day.lock',
  'day.unlock',
];
export function RosterOperations({
  ctx,
  canManage,
  onRecovered,
  children,
}: {
  ctx: RosterContext;
  canManage: boolean;
  onRecovered: (command: RosterCommand, result: RosterMutationResult) => void;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const storageKey =
    typeof window === 'undefined'
      ? ''
      : recoveryUserPrefix(ctx.userId) + ctx.companyId;
  const [initial] = useState(() =>
    readRecovery<RosterCommand>(storageKey, ctx.userId, ctx.companyId)
  );
  const valid =
    canManage &&
    initial.request?.companyId === ctx.companyId &&
    actions.includes(initial.request.action) &&
    typeof initial.request.data?.idempotencyKey === 'string';
  const [pending, setPending] = useState<RosterCommand | null>(
    valid ? initial.request : null
  );
  const pendingRef = useRef(pending),
    active = useRef(true),
    locked = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<Error | null>(null),
    [missing, setMissing] = useState(false),
    [result, setResult] = useState<RosterMutationResult | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const refresh = async (includeConfiguration = false) => {
    if (active.current)
      await client.invalidateQueries({
        predicate: (q) =>
          ['roster', 'scheduling', 'attendance'].includes(
            String(q.queryKey[0])
          ) &&
          q.queryKey[1] === ctx.userId &&
          q.queryKey[2] === ctx.companyId &&
          (includeConfiguration || q.queryKey[3] !== 'configuration'),
      });
  };
  const clear = (key: string) => {
    const old = readRecovery<RosterCommand>(
      storageKey,
      ctx.userId,
      ctx.companyId
    ).request;
    if (old?.data?.idempotencyKey === key)
      sessionStorage.removeItem(storageKey);
    pendingRef.current = null;
    if (active.current) {
      setPending(null);
      setMissing(false);
    }
  };
  const execute = async (command: RosterCommand) => {
    if (locked.current) throw new Error(rt('busy'));
    locked.current = true;
    if (active.current) {
      setBusy(true);
      setError(null);
      setResult(null);
    }
    try {
      const value = await apiPost<RosterMutationResult>(
        '/api/hr/roster',
        command
      );
      if (
        typeof value.id !== 'string' ||
        !value.id ||
        !Number.isInteger(value.version) ||
        value.version < 1
      )
        throw new Error(rt('invalidResponse'));
      clear(command.data.idempotencyKey);
      if (!active.current) throw new Error(rt('identityChanged'));
      setResult(value);
      await refresh();
      if (!active.current) throw new Error(rt('identityChanged'));
      return value;
    } catch (cause) {
      const failure =
        cause instanceof Error ? cause : new Error(rt('requestFailed'));
      if (
        cause instanceof ApiError &&
        [400, 401, 403, 404, 409, 413, 422, 429].includes(cause.httpStatus ?? 0)
      )
        clear(command.data.idempotencyKey);
      if (active.current) setError(failure);
      if (cause instanceof ApiError) {
        if ([401, 403, 404].includes(cause.httpStatus ?? 0))
          await refresh(true);
        else if (cause.httpStatus === 409) await refresh();
      }
      throw failure;
    } finally {
      locked.current = false;
      if (active.current) setBusy(false);
    }
  };
  const run = async (command: RosterDraftCommand) => {
    if (!active.current || !canManage || pendingRef.current || locked.current) {
      const failure = new Error(
        rt(!canManage ? 'notPermitted' : 'resolveFirst')
      );
      if (active.current) setError(failure);
      throw failure;
    }
    const request = {
      ...command,
      companyId: ctx.companyId,
      data: { ...command.data, idempotencyKey: crypto.randomUUID() },
    } as RosterCommand;
    try {
      writeRecovery(storageKey, ctx.userId, ctx.companyId, request);
    } catch {
      const failure = new Error(rt('storageUnavailable'));
      setError(failure);
      throw failure;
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
        const value = await execute(command);
        if (active.current) onRecovered(command, value);
      } catch {}
      return;
    }
    locked.current = true;
    setBusy(true);
    setError(null);
    try {
      const value = await apiGet<RosterMutationResult>(
        rosterUrl(ctx.companyId, 'receipt', {
          requestKey: command.data.idempotencyKey,
        })
      );
      if (
        typeof value.id !== 'string' ||
        !value.id ||
        !Number.isInteger(value.version) ||
        value.version < 1
      )
        throw new Error(rt('invalidResponse'));
      clear(command.data.idempotencyKey);
      if (active.current) {
        setResult(value);
        onRecovered(command, value);
      }
      await refresh();
    } catch (cause) {
      if (cause instanceof ApiError && cause.httpStatus === 404) {
        if (active.current) setMissing(true);
      } else {
        if (
          cause instanceof ApiError &&
          [401, 403].includes(cause.httpStatus ?? 0)
        )
          clear(command.data.idempotencyKey);
        if (active.current)
          setError(
            cause instanceof Error ? cause : new Error(rt('requestFailed'))
          );
        await refresh(
          cause instanceof ApiError &&
            [401, 403].includes(cause.httpStatus ?? 0)
        );
      }
    } finally {
      locked.current = false;
      if (active.current) setBusy(false);
    }
  };
  return (
    <Context.Provider value={{ busy, unresolved: !!pending, run }}>
      <ErrorNotice error={error} />
      {(initial.discarded || (initial.request && !valid)) && (
        <Notice>{rt('discardedRecovery')}</Notice>
      )}
      {result && (
        <Notice>
          {rt('saved')}
          {result.futurePublishedPersonDays !== undefined && (
            <>
              {' '}
              · {rt('futureImpact')}: {result.futurePublishedPersonDays}.{' '}
              {rt('membershipDoesNotWithdraw')}
            </>
          )}
        </Notice>
      )}
      {pending && !busy && (
        <section className={panelClass}>
          <h2 className="font-semibold">{rt('unconfirmed')}</h2>
          <Notice>{rt('unconfirmedHelp')}</Notice>
          {missing && <p role="status">{rt('receiptMissing')}</p>}
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => void recover(false)}>
              {rt('checkReceipt')}
            </Button>
            <Button variant="outline" onClick={() => void recover(true)}>
              {rt('retryOriginal')}
            </Button>
          </div>
        </section>
      )}
      {busy && <p role="status">{rt('working')}</p>}
      {children}
    </Context.Provider>
  );
}
