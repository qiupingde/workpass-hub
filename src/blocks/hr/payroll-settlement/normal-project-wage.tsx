import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { intlLocale } from '@/config/locale';
import { ApiError, apiGet } from '@/lib/api-client';
import { displayNumberFormat } from '@/lib/display-intl';
import { configuredText } from '@/lib/hr-config-text';
import { hrCalendarDate } from '@/lib/hr-date-display';
import {
  projectWageHierarchySchema,
  validateProjectWageHierarchy,
} from '@/lib/hr-project-wage-hierarchy';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';

import { t } from '../workspace/helpers';
import { useProjectTimeRecovery } from '../workspace/project-time-recovery';
import { projectTimeRecoveryText } from '../workspace/project-time-recovery-panel';
import type { PayrollContext } from './use-payroll';

const tr = (key: string) => t('projectTimeReadiness.' + key);
const integer = z.number().int().nonnegative().max(100_000_000);
const wage = z.discriminatedUnion('available', [
  z
    .object({
      available: z.literal(false),
      reason: z.literal('time_evidence_unavailable'),
    })
    .strict(),
  z
    .object({
      available: z.literal(true),
      frozenCents: integer,
      unallocatedCents: integer,
      unallocatedMinutes: integer,
      projects: z
        .array(
          z
            .object({
              projectId: z.string().min(1),
              projectCode: z.string().min(1),
              minutes: integer,
              amountCents: integer,
            })
            .strict()
        )
        .max(10000),
    })
    .strict(),
]);
const response = z
  .object({
    payrollId: z.string(),
    period: z.string(),
    detailVersion: z.literal('hierarchy_v1'),
    currency: z.string().regex(/^[A-Z]{3}$/),
    representation: z.enum([
      'normal_wage_v1',
      'normal_wage_windows_v2',
      'overtime_wage_v1',
      'overtime_wage_windows_v1',
    ]),
    lines: z
      .array(
        z
          .object({
            lineKey: z.string(),
            wage,
            sourceDates: z.array(z.iso.date()).max(200),
            hierarchy: projectWageHierarchySchema.nullable(),
            windowRounding: z
              .object({
                standaloneCents: integer,
                adjustmentCents: z
                  .number()
                  .int()
                  .min(-100_000_000)
                  .max(100_000_000),
              })
              .strict()
              .optional(),
          })
          .passthrough()
      )
      .max(20),
  })
  .passthrough();

export function NormalWindowProjectWage({
  ctx,
  payrollId,
  payrollVersion,
}: {
  ctx: PayrollContext;
  payrollId: string;
  payrollVersion: number;
}) {
  const session = useSession();
  const userId =
    !session.error && session.data?.user.id === ctx.userId ? ctx.userId : '';
  const sessionId = userId ? (session.data?.session.id ?? '') : '';
  const recovery = useProjectTimeRecovery(ctx.companyId, userId);
  const blocked = !recovery.ready || recovery.tokens.length > 0;
  return (
    <div className="space-y-2">
      {blocked && (
        <p role="status">
          {projectTimeRecoveryText(
            getLocale(),
            !recovery.ready ? (recovery.error ? 6 : 7) : 8
          )}
        </p>
      )}
      <NormalProjectWage
        companyId={ctx.companyId}
        userId={userId}
        sessionId={sessionId}
        payrollId={payrollId}
        payrollVersion={payrollVersion}
        blocked={blocked}
        representation="normal_wage_windows_v2"
      />
      <NormalProjectWage
        companyId={ctx.companyId}
        userId={userId}
        sessionId={sessionId}
        payrollId={payrollId}
        payrollVersion={payrollVersion}
        blocked={blocked}
        representation="overtime_wage_windows_v1"
      />
    </div>
  );
}

export function NormalProjectWage({
  companyId,
  userId,
  sessionId,
  payrollId,
  payrollVersion,
  blocked,
  representation = 'normal_wage_v1',
}: {
  companyId: string;
  userId: string;
  sessionId: string;
  payrollId: string;
  payrollVersion: number;
  blocked: boolean;
  representation?:
    | 'normal_wage_v1'
    | 'normal_wage_windows_v2'
    | 'overtime_wage_v1'
    | 'overtime_wage_windows_v1';
}) {
  const [open, setOpen] = useState(false),
    [denied, setDenied] = useState(false),
    [epoch, setEpoch] = useState(0);
  const epochRef = useRef(0),
    client = useQueryClient();
  const overtime = representation.startsWith('overtime_');
  const isWindow = representation.includes('_windows_');
  const identity = JSON.stringify([
    companyId,
    userId,
    sessionId,
    payrollId,
    payrollVersion,
    representation,
  ]);
  const key = [
    'project-normal-wage',
    representation,
    companyId,
    userId,
    sessionId,
    payrollId,
    payrollVersion,
  ];
  useEffect(() => {
    setOpen(false);
    setDenied(false);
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
    queryKey: key,
    enabled: open && !blocked && !denied && !!sessionId,
    queryFn: async ({ signal }) => {
      const started = epochRef.current;
      const params = new URLSearchParams({
        companyId,
        payrollId,
        representation,
        detail: 'hierarchy_v1',
      });
      const data = response.parse(
        await apiGet<unknown>(
          '/api/hr/project-normal-time-readiness?' + params,
          { signal }
        )
      );
      if (
        data.payrollId !== payrollId ||
        data.representation !== representation ||
        data.lines.some(
          (line) =>
            !validateProjectWageHierarchy(
              line.wage,
              line.hierarchy,
              line.sourceDates
            )
        ) ||
        data.lines.some((line) =>
          isWindow
            ? !line.windowRounding ||
              (line.wage.available &&
                line.windowRounding.standaloneCents +
                  line.windowRounding.adjustmentCents !==
                  line.wage.frozenCents)
            : !!line.windowRounding
        ) ||
        new Set(data.lines.map((line) => line.lineKey)).size !==
          data.lines.length ||
        data.lines.some(
          ({ wage: w }) =>
            w.available &&
            (w.projects.some((p) => p.minutes === 0) ||
              new Set(w.projects.map((p) => p.projectId)).size !==
                w.projects.length ||
              w.projects.reduce(
                (sum, p) => sum + p.amountCents,
                w.unallocatedCents
              ) !== w.frozenCents)
        )
      )
        throw Error('Invalid wage allocation');
      return { data, epoch: started };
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
      setDenied(true);
      client.removeQueries({ queryKey: key, exact: true });
    }
  }, [query.error, client, identity]);
  const data = query.data?.data,
    stale = query.data && query.data.epoch !== epoch;
  const money = (value: number) =>
    `${data?.currency ?? ''} ${displayNumberFormat(intlLocale(getLocale()), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value / 100)}`;
  return (
    <section className="space-y-3 rounded-lg border p-3">
      <Button
        type="button"
        variant="outline"
        disabled={!sessionId || denied || blocked}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {tr(overtime ? 'overtimeWageTitle' : 'wageTitle')}
      </Button>
      {denied && <p role="alert">{tr('unavailable')}</p>}
      {open && !denied && (
        <div className="space-y-3">
          <p className="text-muted-foreground text-sm">
            {tr(overtime ? 'overtimeWageScope' : 'wageScope')}
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={blocked || query.isFetching}
            onClick={() => void query.refetch()}
          >
            {tr('refresh')}
          </Button>
          {query.isFetching && <p role="status">{tr('loading')}</p>}
          {query.isError && <p role="alert">{tr('unavailable')}</p>}
          {stale && <p role="status">{tr('stale')}</p>}
          {!blocked &&
            !stale &&
            !query.isFetching &&
            !query.isError &&
            data && (
              <>
                {!data.lines.length && (
                  <p>{tr(overtime ? 'overtimeWageEmpty' : 'empty')}</p>
                )}
                {data.lines.map((line, index) => (
                  <article
                    key={line.lineKey}
                    className="space-y-2 rounded-lg border p-3"
                  >
                    <strong>
                      {tr(overtime ? 'overtimeWageLine' : 'line')} {index + 1}
                    </strong>
                    {!line.wage.available ? (
                      <p>{tr('unverifiable')}</p>
                    ) : (
                      <>
                        <p>
                          {tr('wageTotal')}: {money(line.wage.frozenCents)}
                        </p>
                        {line.windowRounding && (
                          <div className="text-muted-foreground text-sm">
                            <p>{tr('wageWindowExplanation')}</p>
                            <p>
                              {tr('wageWindowStandalone')}:{' '}
                              {money(line.windowRounding.standaloneCents)} ·{' '}
                              {tr('wageWindowAdjustment')}:{' '}
                              {money(line.windowRounding.adjustmentCents)}
                            </p>
                          </div>
                        )}
                        {(line.hierarchy ?? []).length > 0 && (
                          <p className="text-muted-foreground text-sm">
                            {tr('wageHierarchyScope')}
                          </p>
                        )}
                        {(line.hierarchy ?? []).map((project) => (
                          <details
                            className="rounded-md border p-2"
                            key={project.projectId}
                          >
                            <summary className="cursor-pointer font-medium">
                              {project.projectCode} ·{' '}
                              {project.labels
                                .map((label) =>
                                  configuredText(
                                    label.name,
                                    label.nameTranslations,
                                    getLocale()
                                  )
                                )
                                .join(' / ')}{' '}
                              · {project.minutes} {tr('minutes')} ·{' '}
                              {money(project.amountCents)}
                            </summary>
                            {project.groups.map((group) => (
                              <div
                                className="mt-3 space-y-2 border-l pl-3"
                                key={group.id}
                              >
                                <p>
                                  <strong>{tr('wageGroup')}</strong>{' '}
                                  {group.code} ·{' '}
                                  {group.labels
                                    .map((label) =>
                                      configuredText(
                                        label.name,
                                        label.nameTranslations,
                                        getLocale()
                                      )
                                    )
                                    .join(' / ')}{' '}
                                  · {group.minutes} {tr('minutes')} ·{' '}
                                  {money(group.amountCents)}
                                </p>
                                {group.jobs.map((job) => (
                                  <div
                                    className="space-y-1 border-l pl-3"
                                    key={job.id}
                                  >
                                    <p>
                                      <strong>{tr('wageJob')}</strong>{' '}
                                      {job.code} ·{' '}
                                      {job.labels
                                        .map((label) =>
                                          configuredText(
                                            label.name,
                                            label.nameTranslations,
                                            getLocale()
                                          )
                                        )
                                        .join(' / ')}{' '}
                                      · {job.minutes} {tr('minutes')} ·{' '}
                                      {money(job.amountCents)}
                                    </p>
                                    {job.dates.map((day) => (
                                      <p
                                        className="text-muted-foreground text-sm"
                                        key={day.date}
                                      >
                                        {hrCalendarDate(day.date)} ·{' '}
                                        {day.minutes} {tr('minutes')} ·{' '}
                                        {money(day.amountCents)}
                                      </p>
                                    ))}
                                  </div>
                                ))}
                              </div>
                            ))}
                          </details>
                        ))}
                        <p>
                          {tr('unassigned')}: {line.wage.unallocatedMinutes}{' '}
                          {tr('minutes')} · {money(line.wage.unallocatedCents)}
                        </p>
                      </>
                    )}
                  </article>
                ))}
              </>
            )}
        </div>
      )}
    </section>
  );
}
