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
import { ProjectSalaryHistory } from './project-salary-history';
import { ProjectSnapshotLabels } from './project-snapshot-labels';
import { ProjectSummaryPeriodGate } from './project-summary-period-gate';
import { projectTimeRecoveryText } from './project-time-recovery-panel';

const tr = (key: string) => t('projectSalary.' + key);
const nonnegative = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const summary = z
  .object({
    period: z.string(),
    currency: z.literal('SGD'),
    approvedPayrollCount: nonnegative,
    includedPayrollCount: nonnegative,
    outsideScopePayrollCount: nonnegative,
    payrollsWithoutFixedLine: nonnegative,
    fixedLineCount: nonnegative,
    fixedCents: nonnegative,
    assignedCents: nonnegative,
    unallocatedCents: nonnegative,
    partial: z.literal(true),
    representation: z.literal('regular_windows_v1'),
    projects: z.array(
      z
        .object({
          projectId: z.string().min(1),
          amountCents: nonnegative,
          labels: z
            .array(
              z
                .object({
                  code: z.string(),
                  name: z.string(),
                  nameTranslations: z.record(z.string(), z.string()),
                })
                .strict()
            )
            .min(1),
        })
        .strict()
    ),
  })
  .strict();

export function ProjectSalarySummary({ companyId }: { companyId: string }) {
  const session = useSession();
  const userId = session.error ? '' : (session.data?.user.id ?? '');
  const sessionId = userId ? (session.data?.session.id ?? '') : '';
  const recovery = useProjectSalaryRecovery(companyId, userId);
  const blocked = !recovery.ready || recovery.tokens.length > 0;
  const client = useQueryClient();
  const [open, setOpen] = useState(false),
    [period, setPeriod] = useState(() => today().slice(0, 7)),
    [submitted, setSubmitted] = useState(''),
    [denied, setDenied] = useState(false),
    [epoch, setEpoch] = useState(0);
  const epochRef = useRef(0);
  const identity = JSON.stringify([companyId, userId, sessionId]);
  const scope = JSON.stringify([companyId, userId]);
  useEffect(() => {
    const hide = (event: Event) => {
      if ((event as CustomEvent).detail !== scope) return;
      setDenied(true);
      client.removeQueries({
        queryKey: [
          'project-fixed-salary-summary',
          userId,
          sessionId,
          companyId,
        ],
      });
    };
    window.addEventListener('hr:project-salary-access-denied', hide);
    return () =>
      window.removeEventListener('hr:project-salary-access-denied', hide);
  }, [client, identity]);
  useEffect(() => {
    setOpen(false);
    setSubmitted('');
    setDenied(false);
  }, [identity]);
  useEffect(() => {
    const invalidate = () => {
      epochRef.current++;
      setEpoch(epochRef.current);
    };
    const storage = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key.startsWith('workpass.project-salary-recovery.v1:')
      )
        invalidate();
    };
    window.addEventListener('hr:project-salary-changed', invalidate);
    window.addEventListener('storage', storage);
    return () => {
      window.removeEventListener('hr:project-salary-changed', invalidate);
      window.removeEventListener('storage', storage);
    };
  }, []);
  const key = [
    'project-fixed-salary-summary',
    userId,
    sessionId,
    companyId,
    submitted,
  ];
  const query = useQuery({
    queryKey: key,
    enabled: open && !!sessionId && !!submitted && !denied && !blocked,
    queryFn: async ({ signal }) => {
      const started = epochRef.current;
      const params = new URLSearchParams({
        companyId,
        view: 'fixed-summary',
        period: submitted,
        representation: 'regular_windows_v1',
      });
      const value = summary.parse(
        await apiGet<unknown>('/api/hr/project-salary-allocation?' + params, {
          signal,
        })
      );
      if (
        value.period !== submitted ||
        value.assignedCents + value.unallocatedCents !== value.fixedCents ||
        value.projects.reduce((sum, p) => sum + p.amountCents, 0) !==
          value.assignedCents ||
        value.includedPayrollCount +
          value.outsideScopePayrollCount +
          value.payrollsWithoutFixedLine !==
          value.approvedPayrollCount
      )
        throw Error('Invalid summary');
      return { value, epoch: started };
    },
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const stale = !!query.data && query.data.epoch !== epoch;
  const data = query.data?.value;
  useEffect(() => {
    if (
      query.error instanceof ApiError &&
      query.error.responseValidated &&
      [401, 403].includes(query.error.httpStatus ?? 0)
    ) {
      window.dispatchEvent(
        new CustomEvent('hr:project-salary-access-denied', { detail: scope })
      );
    }
  }, [query.error, client, identity]);
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <Button
        type="button"
        variant="outline"
        disabled={!sessionId || denied}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {tr('summaryTitle')}
      </Button>
      {denied && <p role="alert">{tr('unavailable')}</p>}
      {open && !denied && (
        <div className="space-y-3">
          <p className="text-muted-foreground text-sm">{tr('summaryScope')}</p>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (blocked || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return;
              if (submitted === period) void query.refetch();
              else setSubmitted(period);
            }}
          >
            <label className="space-y-1 text-sm">
              <span>{tr('pickerPeriod')}</span>
              <Input
                aria-label={tr('summaryPeriod')}
                type="month"
                value={period}
                required
                onChange={(event) => setPeriod(event.target.value)}
              />
            </label>
            <Button type="submit" disabled={blocked}>
              {tr('summaryLoad')}
            </Button>
          </form>
          {query.isFetching && <p role="status">{tr('pickerLoading')}</p>}
          {query.isError && <p role="alert">{tr('unavailable')}</p>}
          {blocked && (
            <p role="status">
              {!recovery.ready
                ? projectTimeRecoveryText(getLocale(), recovery.error ? 6 : 7)
                : tr('summaryPending')}
            </p>
          )}
          {stale && <p role="status">{tr('summaryStale')}</p>}
          <ProjectSummaryPeriodGate period={period} submitted={submitted}>
            {!blocked &&
              !stale &&
              !query.isFetching &&
              !query.isError &&
              data && (
                <div className="space-y-3">
                  <p className="text-muted-foreground text-sm">
                    {tr('summaryPeriod')}: {data.period} ·{' '}
                    {tr('summarySnapshot')}
                  </p>
                  <dl className="grid gap-2 sm:grid-cols-3">
                    {(
                      [
                        ['summaryFixed', data.fixedCents],
                        ['summaryAssigned', data.assignedCents],
                        ['summaryUnallocated', data.unallocatedCents],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label} className="rounded-lg border p-3">
                        <dt className="text-muted-foreground text-sm">
                          {tr(label)}
                        </dt>
                        <dd className="text-lg font-semibold">
                          {money(value)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <p className="text-muted-foreground text-sm">
                    {tr('summaryApproved')}: {data.approvedPayrollCount} ·{' '}
                    {tr('summaryIncluded')}: {data.includedPayrollCount} ·{' '}
                    {tr('summaryOutside')}: {data.outsideScopePayrollCount} ·{' '}
                    {tr('summaryNoFixed')}: {data.payrollsWithoutFixedLine}
                  </p>
                  {!data.projects.length && <p>{tr('summaryNoProjects')}</p>}
                  {data.projects.map((project) => (
                    <div
                      className="rounded-lg border p-3"
                      key={project.projectId}
                    >
                      <div className="flex justify-between gap-3">
                        <strong>
                          <ProjectSnapshotLabels
                            labels={project.labels}
                            locale={getLocale()}
                          />
                        </strong>
                        <span>{money(project.amountCents)}</span>
                      </div>
                      {project.labels.length > 1 && (
                        <p className="text-muted-foreground text-sm">
                          {tr('summaryLabelsChanged')}
                        </p>
                      )}
                    </div>
                  ))}
                  <ProjectSalaryHistory
                    key={identity + submitted}
                    companyId={companyId}
                    userId={userId}
                    sessionId={sessionId}
                    period={submitted}
                  />
                </div>
              )}
          </ProjectSummaryPeriodGate>
        </div>
      )}
    </section>
  );
}
