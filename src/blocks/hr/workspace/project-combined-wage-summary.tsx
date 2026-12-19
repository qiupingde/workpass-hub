import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { ApiError, apiGet } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { money } from '../payroll-settlement/common';
import { useProjectSalaryRecovery } from '../payroll-settlement/project-salary-recovery';
import { t, today } from './helpers';
import { ProjectSnapshotLabels } from './project-snapshot-labels';
import { ProjectSummaryPeriodGate } from './project-summary-period-gate';
import { useProjectTimeRecovery } from './project-time-recovery';
import { projectTimeRecoveryText } from './project-time-recovery-panel';

const cents = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const schema = z
  .object({
    period: z.string(),
    currency: z.literal('SGD'),
    payrollCount: cents.max(20),
    fixedCents: cents,
    normalCents: cents,
    overtimeCents: cents,
    totalCents: cents,
    coverage: z.literal('gross_v1'),
    approvedGrossCents: cents,
    excludedGrossEarningsCents: cents,
    assignedCents: cents,
    unallocatedCents: cents,
    fixedUnallocatedCents: cents,
    normalUnallocatedCents: cents,
    overtimeUnallocatedCents: cents,
    partial: z.literal(true),
    labels: z.literal('snapshot_v1').optional(),
    unallocatedTie: z.literal('first'),
    page: z
      .object({
        after: z.string().min(1).max(100).nullable(),
        limit: z.number().int().min(1).max(10),
        payrollIds: z.array(z.string().min(1).max(100)).max(10),
        nextCursor: z.string().min(1).max(100).nullable(),
        consistency: z.literal('independent_query'),
        fullMonth: z.literal(false),
      })
      .strict()
      .optional(),
    projects: z.array(
      z
        .object({
          projectId: z.string().min(1),
          fixedCents: cents,
          normalCents: cents,
          overtimeCents: cents,
          timeProjectCode: z.string().min(1).nullable(),
          timeLabels: z
            .array(
              z
                .object({
                  code: z.string(),
                  name: z.string(),
                  nameTranslations: z.record(z.string(), z.string()),
                })
                .strict()
            )
            .max(200)
            .optional(),
          fixedLabels: z.array(
            z
              .object({
                code: z.string(),
                name: z.string(),
                nameTranslations: z.record(z.string(), z.string()),
              })
              .strict()
          ),
        })
        .strict()
    ),
  })
  .strict();

// SQLite/D1 order text with UTF-8 binary collation. Compare the same bytes
// rather than locale-sensitive labels or UTF-16 code units.
function ascendingPayrollIds(ids: string[], after: string | null) {
  const encoder = new TextEncoder();
  const compare = (a: string, b: string) => {
    const left = encoder.encode(a),
      right = encoder.encode(b);
    for (let i = 0; i < Math.min(left.length, right.length); i++) {
      if (left[i] !== right[i]) return left[i]! - right[i]!;
    }
    return left.length - right.length;
  };
  return ids.every((id, index) => {
    const previous = index === 0 ? after : ids[index - 1]!;
    return previous === null || compare(previous, id) < 0;
  });
}

export function parseProjectCombinedWageSummary(
  raw: unknown,
  period: string,
  expectedPage?: { after: string | null; limit: number },
  requireLabels = false
) {
  const value = schema.parse(raw);
  const ids = new Set(value.projects.map((p) => p.projectId));
  const codes = value.projects.flatMap((p) =>
    p.timeProjectCode ? [p.timeProjectCode] : []
  );
  const fixed = value.projects.reduce((n, p) => n + p.fixedCents, 0);
  const normal = value.projects.reduce((n, p) => n + p.normalCents, 0);
  const overtime = value.projects.reduce((n, p) => n + p.overtimeCents, 0);
  const sum = fixed + normal + overtime;
  if (
    value.period !== period ||
    (requireLabels &&
      (value.labels !== 'snapshot_v1' ||
        value.projects.some(
          (p) =>
            !p.timeLabels ||
            (p.timeProjectCode !== null &&
              (!p.timeLabels.length ||
                p.timeLabels.some(
                  (label) => label.code !== p.timeProjectCode
                ))) ||
            (p.timeProjectCode === null && p.timeLabels.length > 0)
        ))) ||
    !!value.page !== !!expectedPage ||
    (!!value.page &&
      !!expectedPage &&
      (value.page.after !== expectedPage.after ||
        value.page.limit !== expectedPage.limit ||
        value.page.payrollIds.length !== value.payrollCount ||
        new Set(value.page.payrollIds).size !== value.page.payrollIds.length ||
        !ascendingPayrollIds(value.page.payrollIds, value.page.after) ||
        (!!value.page.after &&
          value.page.payrollIds.includes(value.page.after)) ||
        (value.page.nextCursor !== null &&
          (value.page.payrollIds.length !== value.page.limit ||
            value.page.nextCursor !== value.page.payrollIds.at(-1))))) ||
    ids.size !== value.projects.length ||
    new Set(codes).size !== codes.length ||
    ![fixed, normal, overtime, sum].every(Number.isSafeInteger) ||
    value.projects.some(
      (p) =>
        (!p.fixedLabels.length && !p.timeProjectCode) ||
        (p.fixedCents > 0 && p.fixedLabels.length === 0) ||
        ((p.normalCents > 0 || p.overtimeCents > 0) && !p.timeProjectCode)
    ) ||
    fixed + value.fixedUnallocatedCents !== value.fixedCents ||
    normal + value.normalUnallocatedCents !== value.normalCents ||
    overtime + value.overtimeUnallocatedCents !== value.overtimeCents ||
    value.fixedCents + value.normalCents + value.overtimeCents !==
      value.totalCents ||
    !Number.isSafeInteger(
      value.totalCents + value.excludedGrossEarningsCents
    ) ||
    value.totalCents + value.excludedGrossEarningsCents !==
      value.approvedGrossCents ||
    value.fixedUnallocatedCents +
      value.normalUnallocatedCents +
      value.overtimeUnallocatedCents !==
      value.unallocatedCents ||
    sum !== value.assignedCents ||
    sum + value.unallocatedCents !== value.totalCents
  )
    throw Error('Invalid combined project wage summary');
  return value;
}

export function ProjectCombinedWageSummary({
  companyId,
}: {
  companyId: string;
}) {
  const session = useSession();
  const userId = session.error ? '' : (session.data?.user.id ?? '');
  const sessionId = userId ? (session.data?.session.id ?? '') : '';
  const salaryRecovery = useProjectSalaryRecovery(companyId, userId);
  const timeRecovery = useProjectTimeRecovery(companyId, userId);
  const blocked =
    !salaryRecovery.ready ||
    salaryRecovery.tokens.length > 0 ||
    !timeRecovery.ready ||
    timeRecovery.tokens.length > 0;
  const identity = JSON.stringify([companyId, userId, sessionId]);
  const scope = JSON.stringify([companyId, userId]);
  const client = useQueryClient();
  const [open, setOpen] = useState(false),
    [period, setPeriod] = useState(() => today().slice(0, 7)),
    [submitted, setSubmitted] = useState(''),
    [epoch, setEpoch] = useState(0);
  const [denied, setDenied] = useState(false);
  const [pageMode, setPageMode] = useState(false);
  const [pageLimit, setPageLimit] = useState(1);
  const [pageAfter, setPageAfter] = useState<string | null>(null);
  const [pageHistory, setPageHistory] = useState<Array<string | null>>([]);
  const epochRef = useRef(0);
  useEffect(() => {
    setOpen(false);
    setSubmitted('');
    setDenied(false);
    setPageAfter(null);
    setPageHistory([]);
    setPageMode(false);
  }, [identity]);
  useEffect(() => {
    const hide = (event: Event) => {
      if ((event as CustomEvent).detail !== scope) return;
      setDenied(true);
      client.removeQueries({
        queryKey: [
          'project-combined-wage-summary',
          companyId,
          userId,
          sessionId,
        ],
      });
    };
    window.addEventListener('hr:project-salary-access-denied', hide);
    return () =>
      window.removeEventListener('hr:project-salary-access-denied', hide);
  }, [client, identity]);
  useEffect(() => {
    const mark = () => {
      epochRef.current++;
      setEpoch(epochRef.current);
    };
    const storage = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key.startsWith('workpass.project-time-recovery.v1:') ||
        event.key.startsWith('workpass.project-salary-recovery.v1:')
      )
        mark();
    };
    for (const event of [
      'hr:project-time-recovery-changed',
      'hr:project-salary-recovery-changed',
      'hr:project-salary-changed',
    ])
      window.addEventListener(event, mark);
    window.addEventListener('storage', storage);
    return () => {
      for (const event of [
        'hr:project-time-recovery-changed',
        'hr:project-salary-recovery-changed',
        'hr:project-salary-changed',
      ])
        window.removeEventListener(event, mark);
      window.removeEventListener('storage', storage);
    };
  }, []);
  const query = useQuery({
    queryKey: [
      'project-combined-wage-summary',
      companyId,
      userId,
      sessionId,
      submitted,
      pageMode,
      pageAfter,
      pageLimit,
    ],
    enabled: open && !!sessionId && !!submitted && !blocked && !denied,
    queryFn: async ({ signal }) => {
      const started = epochRef.current;
      const params = new URLSearchParams({
        companyId,
        view: pageMode ? 'combined-wage-summary-page' : 'combined-wage-summary',
        period: submitted,
        coverage: 'gross_v1',
        labels: 'snapshot_v1',
      });
      if (pageMode) {
        params.set('limit', String(pageLimit));
        if (pageAfter) params.set('after', pageAfter);
      }
      return {
        value: parseProjectCombinedWageSummary(
          await apiGet<unknown>('/api/hr/project-salary-allocation?' + params, {
            signal,
          }),
          submitted,
          pageMode ? { after: pageAfter, limit: pageLimit } : undefined,
          true
        ),
        epoch: started,
      };
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (
      query.error instanceof ApiError &&
      query.error.responseValidated &&
      [401, 403].includes(query.error.httpStatus ?? 0)
    )
      window.dispatchEvent(
        new CustomEvent('hr:project-salary-access-denied', { detail: scope })
      );
  }, [query.error, identity]);
  const stale = !!query.data && query.data.epoch !== epoch;
  const value =
    !denied &&
    !blocked &&
    !stale &&
    !query.isFetching &&
    !query.isError &&
    sessionId
      ? query.data?.value
      : undefined;
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <Button
        type="button"
        variant="outline"
        disabled={!sessionId || denied}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {t('projectCombinedSummary.title')}
      </Button>
      {denied && <p role="alert">{t('projectTimeSummary.error')}</p>}
      {open && sessionId && !denied && (
        <div className="space-y-3">
          <p className="text-muted-foreground text-sm">
            {t(
              pageMode
                ? 'projectCombinedSummary.pageBaseScope'
                : 'projectCombinedSummary.scope'
            )}
          </p>
          <p className="text-muted-foreground text-sm">
            {t('projectTimeSummary.hostLimit')}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={pageMode ? 'outline' : 'default'}
              aria-pressed={!pageMode}
              onClick={() => {
                setPageMode(false);
                setSubmitted('');
                setPageAfter(null);
                setPageHistory([]);
              }}
            >
              {t('projectCombinedSummary.monthMode')}
            </Button>
            <Button
              type="button"
              variant={pageMode ? 'default' : 'outline'}
              aria-pressed={pageMode}
              onClick={() => {
                setPageMode(true);
                setSubmitted('');
                setPageAfter(null);
                setPageHistory([]);
              }}
            >
              {t('projectCombinedSummary.pageMode')}
            </Button>
          </div>
          {pageMode && (
            <p className="text-muted-foreground text-sm">
              {t('projectCombinedSummary.pageScope')}
            </p>
          )}
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (
                blocked ||
                !/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/.test(period)
              )
                return;
              const alreadyFirst = pageAfter === null;
              setPageAfter(null);
              setPageHistory([]);
              if (submitted === period && (!pageMode || alreadyFirst))
                void query.refetch();
              else setSubmitted(period);
            }}
          >
            <label className="space-y-1 text-sm">
              <span>{t('projectSalary.summaryPeriod')}</span>
              <Input
                type="month"
                value={period}
                required
                onChange={(event) => setPeriod(event.target.value)}
              />
            </label>
            {pageMode && (
              <label className="space-y-1 text-sm">
                <span>{t('projectCombinedSummary.pageSize')}</span>
                <select
                  className="block h-9 rounded-md border bg-transparent px-2"
                  value={pageLimit}
                  onChange={(event) => {
                    setPageLimit(Number(event.target.value));
                    setPageAfter(null);
                    setPageHistory([]);
                    setSubmitted('');
                  }}
                >
                  <option value={1}>1</option>
                  <option value={5}>5</option>
                  <option value={10}>10</option>
                </select>
              </label>
            )}
            <Button type="submit" disabled={blocked}>
              {t('projectSalary.summaryLoad')}
            </Button>
          </form>
          {query.isFetching && (
            <p role="status">{t('projectSalary.pickerLoading')}</p>
          )}
          {query.isError && <p role="alert">{t('projectTimeSummary.error')}</p>}
          {blocked && (
            <p role="status">
              {!salaryRecovery.ready
                ? projectTimeRecoveryText(
                    getLocale(),
                    salaryRecovery.error ? 6 : 7
                  )
                : salaryRecovery.tokens.length
                  ? t('projectSalary.summaryPending')
                  : projectTimeRecoveryText(
                      getLocale(),
                      !timeRecovery.ready ? (timeRecovery.error ? 6 : 7) : 8
                    )}
            </p>
          )}
          {stale && <p role="status">{t('projectSalary.summaryStale')}</p>}
          <ProjectSummaryPeriodGate period={period} submitted={submitted}>
            {value && (
              <div className="space-y-3">
                <p className="text-muted-foreground text-sm">
                  {t('projectSalary.summaryPeriod')}: {value.period} ·{' '}
                  {t('projectSalary.summarySnapshot')} ·{' '}
                  {t('projectSalary.summaryApproved')}: {value.payrollCount}
                </p>
                <dl className="grid gap-2 sm:grid-cols-3">
                  {(
                    [
                      [
                        pageMode
                          ? 'projectCombinedSummary.pageTotal'
                          : 'projectCombinedSummary.total',
                        value.totalCents,
                      ],
                      ['projectSalary.summaryAssigned', value.assignedCents],
                      [
                        'projectSalary.summaryUnallocated',
                        value.unallocatedCents,
                      ],
                    ] as const
                  ).map(([label, amount]) => (
                    <div className="rounded-lg border p-3" key={label}>
                      <dt>{t(label)}</dt>
                      <dd>{money(amount)}</dd>
                    </div>
                  ))}
                </dl>
                <div className="space-y-2 rounded-lg border p-3 text-sm">
                  <p>
                    {t('projectCombinedSummary.approvedGross')}:{' '}
                    {money(value.approvedGrossCents)}
                  </p>
                  <p>
                    {t('projectCombinedSummary.excludedGross')}:{' '}
                    {money(value.excludedGrossEarningsCents)}
                  </p>
                  <p className="text-muted-foreground">
                    {t('projectCombinedSummary.excludedExplanation')}
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        <th className="text-left">
                          {t('projectSalary.project')}
                        </th>
                        <th className="text-right">
                          {t('projectSalary.summaryFixed')}
                        </th>
                        <th className="text-right">
                          {t('projectTimeSummary.normal')}
                        </th>
                        <th className="text-right">
                          {t('projectTimeSummary.overtime')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {value.projects.map((p) => {
                        const snapshots = [
                          ...p.fixedLabels,
                          ...(p.timeLabels ?? []),
                        ].filter(
                          (label, index, all) =>
                            all.findIndex(
                              (other) =>
                                JSON.stringify(other) === JSON.stringify(label)
                            ) === index
                        );
                        const label = snapshots[0];
                        const changed =
                          snapshots.length > 1 ||
                          (!!label &&
                            !!p.timeProjectCode &&
                            label.code !== p.timeProjectCode);
                        return (
                          <tr key={p.projectId}>
                            <td>
                              {label ? (
                                <>
                                  <ProjectSnapshotLabels
                                    labels={snapshots}
                                    locale={getLocale()}
                                  />
                                  {p.timeProjectCode &&
                                  p.timeProjectCode !== label.code
                                    ? ` / ${p.timeProjectCode}`
                                    : ''}
                                </>
                              ) : (
                                p.timeProjectCode
                              )}
                              {changed && (
                                <div className="text-muted-foreground">
                                  {t('projectSalary.summaryLabelsChanged')}
                                </div>
                              )}
                            </td>
                            <td className="text-right">
                              {money(p.fixedCents)}
                            </td>
                            <td className="text-right">
                              {money(p.normalCents)}
                            </td>
                            <td className="text-right">
                              {money(p.overtimeCents)}
                            </td>
                          </tr>
                        );
                      })}
                      <tr>
                        <th className="text-left">
                          {t('projectTimeReadiness.unassigned')}
                        </th>
                        <td className="text-right">
                          {money(value.fixedUnallocatedCents)}
                        </td>
                        <td className="text-right">
                          {money(value.normalUnallocatedCents)}
                        </td>
                        <td className="text-right">
                          {money(value.overtimeUnallocatedCents)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                {value.page && (
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={blocked || pageHistory.length === 0}
                      onClick={() => {
                        setPageAfter(
                          pageHistory[pageHistory.length - 1] ?? null
                        );
                        setPageHistory(pageHistory.slice(0, -1));
                      }}
                    >
                      {t('projectCombinedSummary.previous')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={blocked || !value.page.nextCursor}
                      onClick={() => {
                        if (!value.page?.nextCursor) return;
                        setPageHistory([...pageHistory, pageAfter]);
                        setPageAfter(value.page.nextCursor);
                      }}
                    >
                      {t('projectCombinedSummary.next')}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </ProjectSummaryPeriodGate>
        </div>
      )}
    </section>
  );
}
