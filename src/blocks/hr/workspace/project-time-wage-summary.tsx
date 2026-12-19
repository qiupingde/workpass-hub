import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { apiGet } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { money } from '../payroll-settlement/common';
import { t, today } from './helpers';
import { ProjectSnapshotLabels } from './project-snapshot-labels';
import { ProjectSummaryPeriodGate } from './project-summary-period-gate';
import { useProjectTimeRecovery } from './project-time-recovery';
import { projectTimeRecoveryText } from './project-time-recovery-panel';

const cents = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const response = z
  .object({
    period: z.string(),
    currency: z.literal('SGD'),
    payrollCount: cents.max(20),
    lineCount: cents,
    normalCents: cents,
    overtimeCents: cents,
    normalUnallocatedCents: cents,
    overtimeUnallocatedCents: cents,
    partial: z.literal(true),
    labels: z.literal('snapshot_v1').optional(),
    unallocatedTie: z.literal('first'),
    projects: z.array(
      z
        .object({
          projectId: z.string().min(1),
          projectCode: z.string().min(1),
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
            .min(1)
            .max(200)
            .optional(),
          normalCents: cents,
          overtimeCents: cents,
        })
        .strict()
    ),
  })
  .strict();

export function parseProjectTimeWageSummary(
  raw: unknown,
  period: string,
  requireLabels = false
) {
  const value = response.parse(raw);
  const ids = new Set(value.projects.map((p) => p.projectId));
  const codes = new Set(value.projects.map((p) => p.projectCode));
  const normal = value.projects.reduce((n, p) => n + p.normalCents, 0);
  const overtime = value.projects.reduce((n, p) => n + p.overtimeCents, 0);
  if (
    value.period !== period ||
    (requireLabels &&
      (value.labels !== 'snapshot_v1' ||
        value.projects.some(
          (p) =>
            !p.labels?.length ||
            p.labels.some((label) => label.code !== p.projectCode)
        ))) ||
    ids.size !== value.projects.length ||
    codes.size !== value.projects.length ||
    !Number.isSafeInteger(normal) ||
    !Number.isSafeInteger(overtime) ||
    normal + value.normalUnallocatedCents !== value.normalCents ||
    overtime + value.overtimeUnallocatedCents !== value.overtimeCents
  )
    throw Error('Invalid project time wage summary');
  return value;
}

export function ProjectTimeWageSummary({ companyId }: { companyId: string }) {
  const session = useSession();
  const userId = session.error ? '' : (session.data?.user.id ?? '');
  const sessionId = userId ? (session.data?.session.id ?? '') : '';
  const recovery = useProjectTimeRecovery(companyId, userId);
  const blocked = !recovery.ready || recovery.tokens.length > 0;
  const identity = JSON.stringify([companyId, userId, sessionId]);
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState(() => today().slice(0, 7));
  const [submitted, setSubmitted] = useState('');
  const [epoch, setEpoch] = useState(0);
  const epochRef = useRef(0);
  useEffect(() => {
    setOpen(false);
    setSubmitted('');
  }, [identity]);
  useEffect(() => {
    const mark = () => {
      epochRef.current++;
      setEpoch(epochRef.current);
    };
    const storage = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key.startsWith('workpass.project-time-recovery.v1:')
      )
        mark();
    };
    window.addEventListener('hr:project-time-recovery-changed', mark);
    window.addEventListener('storage', storage);
    return () => {
      window.removeEventListener('hr:project-time-recovery-changed', mark);
      window.removeEventListener('storage', storage);
    };
  }, []);
  const query = useQuery({
    queryKey: [
      'project-time-wage-summary',
      companyId,
      userId,
      sessionId,
      submitted,
    ],
    enabled: open && !!sessionId && !!submitted && !blocked,
    queryFn: async ({ signal }) => {
      const started = epochRef.current;
      const params = new URLSearchParams({
        companyId,
        view: 'time-wage-summary',
        period: submitted,
        labels: 'snapshot_v1',
      });
      const value = parseProjectTimeWageSummary(
        await apiGet<unknown>('/api/hr/project-salary-allocation?' + params, {
          signal,
        }),
        submitted,
        true
      );
      return { value, epoch: started };
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const stale = !!query.data && query.data.epoch !== epoch;
  const value =
    !blocked && !stale && !query.isFetching && !query.isError && sessionId
      ? query.data?.value
      : undefined;
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <Button
        type="button"
        variant="outline"
        disabled={!sessionId}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {t('projectTimeSummary.title')}
      </Button>
      {open && sessionId && (
        <div className="space-y-3">
          <p className="text-muted-foreground text-sm">
            {t('projectTimeSummary.scope')}
          </p>
          <p className="text-muted-foreground text-sm">
            {t('projectTimeSummary.hostLimit')}
          </p>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (
                blocked ||
                !/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/.test(period)
              )
                return;
              if (submitted === period) void query.refetch();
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
              {projectTimeRecoveryText(
                getLocale(),
                !recovery.ready ? (recovery.error ? 6 : 7) : 8
              )}
            </p>
          )}
          {stale && <p role="status">{t('projectTimeReadiness.stale')}</p>}
          <ProjectSummaryPeriodGate period={period} submitted={submitted}>
            {value && (
              <div className="space-y-3">
                <p className="text-muted-foreground text-sm">
                  {t('projectSalary.summaryPeriod')}: {value.period} ·{' '}
                  {t('projectSalary.summarySnapshot')} ·{' '}
                  {t('projectSalary.summaryApproved')}: {value.payrollCount}
                </p>
                <dl className="grid gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border p-3">
                    <dt>{t('projectTimeSummary.normal')}</dt>
                    <dd>{money(value.normalCents)}</dd>
                  </div>
                  <div className="rounded-lg border p-3">
                    <dt>{t('projectTimeSummary.overtime')}</dt>
                    <dd>{money(value.overtimeCents)}</dd>
                  </div>
                </dl>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        <th className="text-left">
                          {t('projectSalary.project')}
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
                      {value.projects.map((p) => (
                        <tr key={p.projectId}>
                          <td>
                            <ProjectSnapshotLabels
                              labels={p.labels ?? []}
                              locale={getLocale()}
                            />
                          </td>
                          <td className="text-right">{money(p.normalCents)}</td>
                          <td className="text-right">
                            {money(p.overtimeCents)}
                          </td>
                        </tr>
                      ))}
                      <tr>
                        <th className="text-left">
                          {t('projectTimeReadiness.unassigned')}
                        </th>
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
              </div>
            )}
          </ProjectSummaryPeriodGate>
        </div>
      )}
    </section>
  );
}
