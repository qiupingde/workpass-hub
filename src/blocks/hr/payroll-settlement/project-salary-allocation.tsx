import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { configuredText } from '@/lib/hr-config-text';
import { hrCalendarDate } from '@/lib/hr-date-display';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t } from '../workspace/helpers';
import { projectTimeRecoveryText } from '../workspace/project-time-recovery-panel';
import { money, pt } from './common';
import { useProjectSalaryRecovery } from './project-salary-recovery';
import { salaryCancelText } from './project-salary-safe-cancel-text';
import type { PayrollContext } from './use-payroll';

const tr = (key: string) => t('projectSalary.' + key);
const identifier = z.string().min(1).max(100);
const project = z
  .object({
    id: identifier,
    version: z.number().int().positive(),
    code: z.string(),
    name: z.string(),
    nameTranslations: z.record(z.string(), z.string()),
  })
  .strict();
const allocation = z
  .object({
    projectId: identifier,
    amountCents: z.number().int().positive(),
    project,
  })
  .strict();
const row = z
  .object({
    source: z
      .object({
        payrollId: identifier,
        calculationId: identifier,
        lineId: identifier,
        personId: identifier,
        period: z.string(),
        currency: z.string(),
        amountCents: z.number().int().nonnegative(),
        window: z
          .object({
            id: identifier,
            version: z.number().int().positive(),
            startOn: z.iso.date(),
            endOn: z.iso.date(),
            postingMonth: z.string(),
            scheduledPayOn: z.iso.date(),
            timezone: z.string().min(1),
          })
          .strict()
          .optional(),
      })
      .strict(),
    payrollVersion: z.number().int().positive(),
    revision: z.number().int().nonnegative(),
    allocations: z.array(allocation).max(50),
    unallocatedCents: z.number().int().nonnegative(),
  })
  .strict();
const response = z
  .object({ payrollId: identifier, items: z.array(row).max(20) })
  .strict();
const projectPage = z
  .object({
    items: z.array(project).max(100),
    nextCursor: identifier.nullable(),
  })
  .strict();
type SalaryRow = z.infer<typeof row>;
type Project = z.infer<typeof project>;
type Draft = { projectId: string; amount: string };
type SalaryRequest = {
  payrollId: string;
  lineId: string;
  expectedPayrollVersion: number;
  expectedRevision: number;
  allocations: { projectId: string; amountCents: number }[];
  idempotencyKey: string;
  recoveryVersion: 2;
};

/** Parse decimal currency without floating point rounding or locale-dependent guessing. */
export function salaryAmountCents(value: string): number | null {
  const match = /^(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const amount =
    Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 100_000_000
    ? amount
    : null;
}
const centsText = (n: number) =>
  `${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`;
async function loadProjects(companyId: string, signal: AbortSignal) {
  const out: Project[] = [],
    cursors = new Set<string>();
  let after: string | undefined;
  do {
    const query = new URLSearchParams({
      companyId,
      view: 'projects',
      limit: '100',
    });
    if (after) query.set('after', after);
    const page = projectPage.parse(
      await apiGet<unknown>('/api/hr/project-salary-allocation?' + query, {
        signal,
      })
    );
    out.push(...page.items);
    if (out.length > 1000 || (page.nextCursor && cursors.has(page.nextCursor)))
      throw Error('project list unavailable');
    if (page.nextCursor) cursors.add(page.nextCursor);
    after = page.nextCursor ?? undefined;
  } while (after);
  if (new Set(out.map((v) => v.id)).size !== out.length)
    throw Error('project list unavailable');
  return out;
}
function useSalaryDraftGuard(dirty: boolean, pending: boolean) {
  const shouldBlockFn = useCallback(
    () => pending || !window.confirm(tr('discard')),
    [pending]
  );
  useBlocker({
    shouldBlockFn,
    disabled: !dirty && !pending,
    enableBeforeUnload: false,
  });
  useEffect(() => {
    if (!dirty && !pending) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const navigate = (event: Event) => {
      if (shouldBlockFn()) event.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('hr:workspace-draft-navigation', navigate);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('hr:workspace-draft-navigation', navigate);
    };
  }, [dirty, pending, shouldBlockFn]);
}

export function SalaryAllocationEditor({
  value,
  projects,
  companyId,
  sessionId,
  close,
  saved,
  accessDenied,
  recovery,
}: {
  value: SalaryRow;
  projects: Project[];
  companyId: string;
  sessionId: string;
  close: () => void;
  saved: () => Promise<boolean>;
  accessDenied: (uncertain: boolean) => void;
  recovery: ReturnType<typeof useProjectSalaryRecovery>;
}) {
  const [rows, setRows] = useState<Draft[]>(() =>
    value.allocations.map((v) => ({
      projectId: v.projectId,
      amount: centsText(v.amountCents),
    }))
  );
  const [busy, setBusy] = useState(false),
    [pending, setPending] = useState<SalaryRequest | null>(null),
    [error, setError] = useState(''),
    [needsRefresh, setNeedsRefresh] = useState(false);
  const flight = useRef(false);
  const amounts = rows.map((v) => salaryAmountCents(v.amount));
  const total = amounts.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const dirty =
    JSON.stringify(rows) !==
    JSON.stringify(
      value.allocations.map((v) => ({
        projectId: v.projectId,
        amount: centsText(v.amountCents),
      }))
    );
  const valid =
    !needsRefresh &&
    rows.length <= 50 &&
    new Set(rows.map((v) => v.projectId)).size === rows.length &&
    rows.every(
      (v, i) =>
        projects.some((p) => p.id === v.projectId) && amounts[i] !== null
    ) &&
    total <= value.source.amountCents;
  useSalaryDraftGuard(dirty, busy || !!pending);
  const change = (index: number, patch: Partial<Draft>) =>
    setRows((v) => v.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const send = async (data: SalaryRequest, uncertain: boolean) => {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setError('');
    if (!uncertain) {
      try {
        recovery.remember(data.idempotencyKey, 2);
      } catch {
        flight.current = false;
        setBusy(false);
        setError(projectTimeRecoveryText(getLocale(), 6));
        return;
      }
    }
    setPending(data);
    window.dispatchEvent(new Event('hr:project-salary-changed'));
    try {
      z.object({ id: identifier, revision: z.number().int().positive() })
        .strict()
        .parse(
          await apiPost<unknown>('/api/hr/project-salary-allocation', {
            companyId,
            expectedSessionId: sessionId,
            data,
          })
        );
      recovery.forget(data.idempotencyKey);
      setPending(null);
      if (await saved().catch(() => false)) close();
      else setError(tr('unavailable'));
    } catch (e) {
      const definite =
        e instanceof ApiError &&
        e.responseValidated &&
        !!e.httpStatus &&
        e.httpStatus >= 400 &&
        e.httpStatus < 500 &&
        e.httpStatus !== 408 &&
        e.httpStatus !== 429;
      if (
        definite &&
        e instanceof ApiError &&
        [401, 403].includes(e.httpStatus ?? 0)
      ) {
        if (!uncertain) {
          try {
            recovery.forget(data.idempotencyKey);
          } catch {
            /* Retain reminder if storage is unavailable. */
          }
        }
        accessDenied(uncertain);
        return;
      }
      if (definite && !uncertain) {
        try {
          recovery.forget(data.idempotencyKey);
        } catch {
          /* Retain reminder if storage is unavailable. */
        }
        setPending(null);
        setNeedsRefresh(true);
        setError(tr('unavailable'));
      } else {
        setPending(data);
        setError(tr('unknown'));
      }
    } finally {
      flight.current = false;
      setBusy(false);
    }
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!valid || busy || pending || flight.current) {
      setError(tr('invalid'));
      return;
    }
    void send(
      {
        payrollId: value.source.payrollId,
        lineId: value.source.lineId,
        expectedPayrollVersion: value.payrollVersion,
        expectedRevision: value.revision,
        allocations: rows.map((v, i) => ({
          projectId: v.projectId,
          amountCents: amounts[i]!,
        })),
        idempotencyKey: crypto.randomUUID(),
        recoveryVersion: 2,
      },
      false
    );
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border p-4">
      <p className="text-sm">
        {tr('unallocated')}:{' '}
        {total <= value.source.amountCents
          ? money(value.source.amountCents - total)
          : tr('invalid')}
      </p>
      {rows.map((entry, index) => {
        const historic = value.allocations.find(
          (v) => v.projectId === entry.projectId
        )?.project;
        const available = projects.some((v) => v.id === entry.projectId);
        return (
          <div
            key={index}
            className="grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_10rem_auto]"
          >
            <label className="space-y-1 text-sm">
              <span>{tr('project')}</span>
              <select
                aria-label={tr('project') + ' ' + (index + 1)}
                className="border-input bg-background w-full rounded-md border p-2"
                value={entry.projectId}
                disabled={busy || !!pending}
                onChange={(e) => change(index, { projectId: e.target.value })}
              >
                <option value="">{tr('project')}</option>
                {!available && historic && (
                  <option value={historic.id}>
                    {configuredText(
                      historic.name,
                      historic.nameTranslations,
                      getLocale()
                    )}{' '}
                    · {tr('archived')}
                  </option>
                )}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {configuredText(p.name, p.nameTranslations, getLocale())} ·{' '}
                    {p.code}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span>{tr('amount')}</span>
              <Input
                aria-label={tr('amount') + ' ' + (index + 1)}
                inputMode="decimal"
                value={entry.amount}
                disabled={busy || !!pending}
                onChange={(e) => change(index, { amount: e.target.value })}
              />
            </label>
            <Button
              type="button"
              variant="outline"
              disabled={busy || !!pending}
              onClick={() => setRows((v) => v.filter((_, i) => i !== index))}
            >
              {tr('remove')}
            </Button>
            {!available && entry.projectId && (
              <p className="text-destructive text-sm sm:col-span-3">
                {tr('archived')}
              </p>
            )}
          </div>
        );
      })}
      {!projects.length && (
        <p className="text-muted-foreground text-sm">{tr('noProjects')}</p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy || !!pending || rows.length >= 50 || !projects.length}
          onClick={() => setRows((v) => [...v, { projectId: '', amount: '' }])}
        >
          {tr('add')}
        </Button>
        {needsRefresh && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (!dirty || window.confirm(tr('discard')))
                void saved().then((ok) => {
                  if (ok) close();
                });
            }}
          >
            {pt('refresh')}
          </Button>
        )}
        {!pending && (
          <Button type="submit" disabled={busy || !valid}>
            {tr('save')}
          </Button>
        )}
        {pending && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => void send(pending, true)}
          >
            {tr('retry')}
          </Button>
        )}
        {pending && !busy && (
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              if (flight.current || !sessionId) return;
              flight.current = true;
              setBusy(true);
              setError('');
              try {
                const reply = z
                  .object({ outcome: z.enum(['confirmed', 'cancelled']) })
                  .strict()
                  .parse(
                    await apiPost('/api/hr/project-salary-receipt', {
                      companyId,
                      requestKey: pending.idempotencyKey,
                      recoveryVersion: 2,
                      expectedSessionId: sessionId,
                      action: 'cancel',
                    })
                  );
                recovery.forget(pending.idempotencyKey);
                setPending(null);
                setNeedsRefresh(true);
                window.dispatchEvent(new Event('hr:project-salary-changed'));
                setError(
                  salaryCancelText(
                    getLocale(),
                    reply.outcome === 'cancelled' ? 1 : 2
                  )
                );
              } catch (e) {
                if (
                  e instanceof ApiError &&
                  e.responseValidated &&
                  [401, 403].includes(e.httpStatus ?? 0)
                )
                  accessDenied(true);
                setError(salaryCancelText(getLocale(), 3));
              } finally {
                flight.current = false;
                setBusy(false);
              }
            }}
          >
            {salaryCancelText(getLocale(), 0)}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={busy || !!pending}
          onClick={() => {
            if (!dirty || window.confirm(tr('discard'))) close();
          }}
        >
          {tr('close')}
        </Button>
      </div>
    </form>
  );
}

export function SalaryRecoveryPanel({
  companyId,
  sessionId,
  recovery,
  refreshed,
  onAccessDenied,
}: {
  companyId: string;
  sessionId: string;
  recovery: ReturnType<typeof useProjectSalaryRecovery>;
  refreshed: () => void;
  onAccessDenied?: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [result, setResult] = useState<
      'confirmed' | 'unresolved' | 'cancelled' | 'error' | null
    >(null);
  const flight = useRef(false);
  const trRecovery = (index: number) =>
    projectTimeRecoveryText(getLocale(), index);
  if (!recovery.ready)
    return <p role="alert">{trRecovery(recovery.error ? 6 : 7)}</p>;
  return (
    <section className="space-y-2" aria-live="polite">
      {result === 'confirmed' && <p role="status">{tr('saved')}</p>}
      {result === 'cancelled' && (
        <p role="status">{salaryCancelText(getLocale(), 1)}</p>
      )}
      {recovery.tokens.length > 0 && <p>{trRecovery(0)}</p>}
      {recovery.tokens.map((key) => {
        let version: 1 | 2 | null = null;
        try {
          version = recovery.versionFor(key);
        } catch {
          /* Keep the reminder if storage changes. */
        }
        const run = async (cancel: boolean) => {
          if (flight.current || !sessionId || !version) return;
          flight.current = true;
          setBusy(true);
          setResult(null);
          try {
            const reply = z
              .object({
                outcome: z.enum(['confirmed', 'unresolved', 'cancelled']),
              })
              .strict()
              .parse(
                await apiPost('/api/hr/project-salary-receipt', {
                  companyId,
                  requestKey: key,
                  ...(version === 2
                    ? {
                        recoveryVersion: 2,
                        expectedSessionId: sessionId,
                        action: cancel ? 'cancel' : 'check',
                      }
                    : {}),
                })
              );
            if (
              (version === 1 && reply.outcome === 'cancelled') ||
              (cancel && reply.outcome === 'unresolved')
            )
              throw Error('Invalid recovery response');
            if (reply.outcome !== 'unresolved') {
              recovery.forget(key);
              window.dispatchEvent(new Event('hr:project-salary-changed'));
              refreshed();
            }
            setResult(reply.outcome);
          } catch (error) {
            if (
              error instanceof ApiError &&
              error.responseValidated &&
              [401, 403].includes(error.httpStatus ?? 0)
            )
              onAccessDenied?.();
            setResult('error');
          } finally {
            flight.current = false;
            setBusy(false);
          }
        };
        return (
          <div key={key} className="space-y-2 rounded-md border p-3">
            <code>{key.slice(0, 8)}</code>{' '}
            <Button
              type="button"
              disabled={busy || !sessionId || !version}
              onClick={() => void run(false)}
            >
              {trRecovery(1)}
            </Button>{' '}
            {version === 2 ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy || !sessionId}
                onClick={() => void run(true)}
              >
                {salaryCancelText(getLocale(), 0)}
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={busy || !version}
                onClick={() => {
                  if (!window.confirm(tr('abandonConfirm'))) return;
                  try {
                    recovery.forget(key);
                    refreshed();
                    setResult(null);
                  } catch {
                    setResult('error');
                  }
                }}
              >
                {trRecovery(3)}
              </Button>
            )}
            {result === 'unresolved' && <p role="status">{trRecovery(2)}</p>}
            {(result === 'error' || !version) && (
              <p role="alert">
                {version === 2
                  ? salaryCancelText(getLocale(), 3)
                  : trRecovery(5)}
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}

export function ProjectSalaryAllocation({
  ctx,
  payrollId,
  payrollVersion,
  refreshPayroll,
  onAccessDenied,
}: {
  ctx: PayrollContext;
  payrollId: string;
  payrollVersion: number;
  refreshPayroll: () => void;
  onAccessDenied?: () => void;
}) {
  const session = useSession();
  const recovery = useProjectSalaryRecovery(ctx.companyId, ctx.userId);
  const queryClient = useQueryClient();
  const sessionId =
    !session.error && session.data?.user.id === ctx.userId
      ? session.data.session.id
      : '';
  const [open, setOpen] = useState(false),
    [editing, setEditing] = useState<string | null>(null),
    [denied, setDenied] = useState<'unknown' | 'unavailable' | null>(null);
  const identity = JSON.stringify([
    ctx.companyId,
    ctx.userId,
    sessionId,
    payrollId,
    payrollVersion,
  ]);
  useEffect(() => {
    setOpen(false);
    setEditing(null);
    setDenied(null);
  }, [identity]);
  const queryKey = [
    'project-salary',
    ctx.userId,
    sessionId,
    ctx.companyId,
    payrollId,
    payrollVersion,
  ];
  const query = useQuery({
    queryKey,
    enabled: open && !!sessionId && !session.isPending,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        companyId: ctx.companyId,
        payrollId,
      });
      const [result, projects] = await Promise.all([
        apiGet<unknown>('/api/hr/project-salary-allocation?' + params, {
          signal,
        }),
        loadProjects(ctx.companyId, signal),
      ]);
      const value = response.parse(result);
      if (
        value.payrollId !== payrollId ||
        value.items.some(
          (v) =>
            v.source.payrollId !== payrollId ||
            v.source.currency !== 'SGD' ||
            (!!v.source.window &&
              (v.source.window.postingMonth !== v.source.period ||
                v.source.window.startOn > v.source.window.endOn)) ||
            v.payrollVersion !== payrollVersion ||
            v.allocations.reduce((sum, a) => sum + a.amountCents, 0) +
              v.unallocatedCents !==
              v.source.amountCents
        )
      )
        throw Error('salary data changed');
      return { items: value.items, projects };
    },
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (
      query.error instanceof ApiError &&
      query.error.responseValidated &&
      [401, 403].includes(query.error.httpStatus ?? 0)
    ) {
      setDenied('unavailable');
      setEditing(null);
      setOpen(false);
      queryClient.removeQueries({ queryKey, exact: true });
      onAccessDenied?.();
    }
  }, [query.error, queryClient, identity]);
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <Button
        type="button"
        variant="outline"
        aria-expanded={open}
        disabled={!sessionId || !!editing || !!denied}
        onClick={() => setOpen((v) => !v)}
      >
        {tr('title')}
      </Button>
      {denied && <p role="alert">{tr(denied)}</p>}
      {!editing && sessionId && (
        <SalaryRecoveryPanel
          companyId={ctx.companyId}
          sessionId={sessionId}
          recovery={recovery}
          onAccessDenied={onAccessDenied}
          refreshed={() => {
            void queryClient.invalidateQueries({ queryKey, exact: true });
          }}
        />
      )}
      {open && !denied && (
        <div className="space-y-3">
          <p className="text-muted-foreground text-sm">{tr('description')}</p>
          {query.isFetching && <p role="status">{pt('loading')}</p>}
          {query.isError && (
            <div role="alert">
              <p>{tr('unavailable')}</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  refreshPayroll();
                  void query.refetch();
                }}
              >
                {pt('refresh')}
              </Button>
            </div>
          )}
          {!query.isError && !query.isFetching && query.data && (
            <>
              {!query.data.items.length && <p>{tr('empty')}</p>}
              {query.data.items.map((v, index) => (
                <div
                  key={v.source.lineId}
                  className="space-y-2 rounded-lg border p-4"
                >
                  <div className="flex flex-wrap justify-between gap-2">
                    <strong>
                      {tr('fixed')} {index + 1}
                    </strong>
                    <span>{money(v.source.amountCents)}</span>
                  </div>
                  <p className="text-sm">
                    {tr('unallocated')}: {money(v.unallocatedCents)}
                  </p>
                  {v.source.window && (
                    <>
                      <p className="text-sm">
                        {pt('readability.period')}:{' '}
                        {hrCalendarDate(v.source.window.startOn)} –{' '}
                        {hrCalendarDate(v.source.window.endOn)}
                      </p>
                      <p className="text-muted-foreground text-sm">
                        {tr('summaryScope')}
                      </p>
                    </>
                  )}
                  {editing === v.source.lineId ? (
                    <SalaryAllocationEditor
                      key={v.source.lineId + ':' + v.revision}
                      value={v}
                      projects={query.data.projects}
                      companyId={ctx.companyId}
                      sessionId={sessionId}
                      close={() => setEditing(null)}
                      saved={async () => !(await query.refetch()).isError}
                      accessDenied={(uncertain) => {
                        setDenied(uncertain ? 'unknown' : 'unavailable');
                        queryClient.removeQueries({ queryKey, exact: true });
                        setEditing(null);
                        setOpen(false);
                        onAccessDenied?.();
                      }}
                      recovery={recovery}
                    />
                  ) : (
                    <>
                      {v.allocations.map((a) => (
                        <p key={a.projectId} className="text-sm">
                          {configuredText(
                            a.project.name,
                            a.project.nameTranslations,
                            getLocale()
                          )}{' '}
                          · {money(a.amountCents)}
                        </p>
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        disabled={
                          !!editing ||
                          !recovery.ready ||
                          recovery.tokens.length > 0
                        }
                        onClick={() => setEditing(v.source.lineId)}
                      >
                        {tr('assign')}
                      </Button>
                    </>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </section>
  );
}
