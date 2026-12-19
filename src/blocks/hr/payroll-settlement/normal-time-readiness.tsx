import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { ApiError, apiGet } from '@/lib/api-client';
import { hrCalendarDate } from '@/lib/hr-date-display';
import { getLocale } from '@/paraglide/runtime';
import { Button } from '@/components/ui/button';

import { t } from '../workspace/helpers';
import { useProjectTimeRecovery } from '../workspace/project-time-recovery';
import { projectTimeRecoveryText } from '../workspace/project-time-recovery-panel';
import { NormalProjectWage } from './normal-project-wage';
import type { PayrollContext } from './use-payroll';

const tr = (key: string) => t('projectTimeReadiness.' + key);
const count = z.number().int().nonnegative();
const available = z
  .object({
    sourceKey: z.string().min(1),
    state: z.enum(['complete', 'partial', 'unallocated', 'zero_normal']),
    normalMinutes: count,
    assignedNormalMinutes: count,
    unassignedNormalMinutes: count,
    allocations: z
      .array(
        z
          .object({
            projectId: z.string().min(1),
            projectCode: z.string(),
            groupId: z.string().min(1),
            jobId: z.string().min(1),
            normalMinutes: count,
          })
          .strict()
      )
      .max(50),
  })
  .strict()
  .refine((row) => {
    if (
      row.assignedNormalMinutes + row.unassignedNormalMinutes !==
        row.normalMinutes ||
      row.allocations.reduce((sum, item) => sum + item.normalMinutes, 0) !==
        row.assignedNormalMinutes ||
      row.allocations.some((item) => item.normalMinutes === 0) ||
      new Set(row.allocations.map((item) => item.jobId)).size !==
        row.allocations.length
    )
      return false;
    switch (row.state) {
      case 'zero_normal':
        return row.normalMinutes === 0 && row.allocations.length === 0;
      case 'unallocated':
        return row.normalMinutes > 0 && row.assignedNormalMinutes === 0;
      case 'partial':
        return row.assignedNormalMinutes > 0 && row.unassignedNormalMinutes > 0;
      case 'complete':
        return row.normalMinutes > 0 && row.unassignedNormalMinutes === 0;
    }
  });
const unavailable = z
  .object({
    sourceKey: z.string().min(1),
    state: z.enum(['stale_time', 'stale_allocation', 'unsupported_rich_time']),
  })
  .strict();
export const normalTimeReadinessResponse = z
  .object({
    payrollId: z.string().min(1),
    period: z.string(),
    lines: z
      .array(
        z
          .object({
            lineKey: z.string().min(1),
            sourceDates: z.array(z.iso.date()).max(200),
            verification: z.union([
              z
                .object({
                  verified: z.literal(true),
                  normalMinutes: count,
                  normalMinutesComplete: z.boolean(),
                })
                .strict(),
              z
                .object({
                  verified: z.literal(false),
                  reason: z.literal('time_evidence_unavailable'),
                })
                .strict(),
            ]),
            evidence: z
              .object({
                normalMinutesComplete: z.boolean(),
                rows: z.array(z.union([available, unavailable])).max(200),
              })
              .strict(),
          })
          .strict()
      )
      .max(20),
  })
  .strict();

export function NormalTimeReadiness({
  ctx,
  payrollId,
  payrollVersion,
}: {
  ctx: PayrollContext;
  payrollId: string;
  payrollVersion: number;
}) {
  const session = useSession(),
    userId =
      !session.error && session.data?.user.id === ctx.userId ? ctx.userId : '',
    sessionId = userId ? (session.data?.session.id ?? '') : '';
  const recovery = useProjectTimeRecovery(ctx.companyId, userId),
    blocked = !recovery.ready || recovery.tokens.length > 0;
  const client = useQueryClient(),
    [open, setOpen] = useState(false),
    [denied, setDenied] = useState(false),
    [epoch, setEpoch] = useState(0);
  const epochRef = useRef(0),
    identity = JSON.stringify([
      ctx.companyId,
      userId,
      sessionId,
      payrollId,
      payrollVersion,
    ]);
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
  const key = [
    'project-normal-time-readiness',
    userId,
    sessionId,
    ctx.companyId,
    payrollId,
    payrollVersion,
  ];
  const query = useQuery({
    queryKey: key,
    enabled: open && !!sessionId && !blocked && !denied,
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const started = epochRef.current,
        params = new URLSearchParams({ companyId: ctx.companyId, payrollId });
      const data = normalTimeReadinessResponse.parse(
        await apiGet<unknown>(
          '/api/hr/project-normal-time-readiness?' + params,
          { signal }
        )
      );
      if (
        data.payrollId !== payrollId ||
        data.lines.some(
          (line) =>
            line.sourceDates.length !== line.evidence.rows.length ||
            line.evidence.normalMinutesComplete !==
              line.evidence.rows.every(
                (v) => v.state === 'complete' || v.state === 'zero_normal'
              ) ||
            (line.verification.verified &&
              (line.verification.normalMinutesComplete !==
                line.evidence.normalMinutesComplete ||
                line.evidence.rows.some((row) => !('normalMinutes' in row)) ||
                line.verification.normalMinutes !==
                  line.evidence.rows.reduce(
                    (sum, row) =>
                      sum + ('normalMinutes' in row ? row.normalMinutes : 0),
                    0
                  ))) ||
            (!line.verification.verified &&
              line.evidence.rows.every((row) => 'normalMinutes' in row))
        )
      )
        throw Error('Invalid readiness evidence');
      return { data, epoch: started };
    },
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
  const stale = !!query.data && query.data.epoch !== epoch,
    data = query.data?.data;
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <Button
        type="button"
        variant="outline"
        disabled={!sessionId || denied}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {tr('title')}
      </Button>
      {denied && <p role="alert">{tr('unavailable')}</p>}
      {open && !denied && (
        <div className="space-y-3">
          <p className="text-muted-foreground text-sm">{tr('scope')}</p>
          {blocked && (
            <p role="status">
              {projectTimeRecoveryText(
                getLocale(),
                !recovery.ready ? (recovery.error ? 6 : 7) : 8
              )}
            </p>
          )}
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
              <div className="space-y-3">
                <p className="text-muted-foreground text-sm">
                  {tr('snapshot')}
                </p>
                {!data.lines.length && <p>{tr('empty')}</p>}
                {data.lines.map((line, index) => (
                  <div
                    className="space-y-2 rounded-lg border p-3"
                    key={line.lineKey}
                  >
                    <strong>
                      {tr('line')} {index + 1}
                    </strong>
                    <p className="text-sm">
                      {tr(
                        line.verification.verified ? 'verified' : 'unverifiable'
                      )}
                    </p>
                    {line.evidence.rows.map((row, i) => (
                      <div
                        className="bg-muted/40 rounded-md p-3 text-sm"
                        key={row.sourceKey}
                      >
                        <div className="flex flex-wrap justify-between gap-2">
                          <strong>{hrCalendarDate(line.sourceDates[i])}</strong>
                          <span>{tr('state.' + row.state)}</span>
                        </div>
                        {'normalMinutes' in row && (
                          <>
                            <p>
                              {tr('normal')}: {row.normalMinutes} ·{' '}
                              {tr('assigned')}: {row.assignedNormalMinutes} ·{' '}
                              {tr('unassigned')}: {row.unassignedNormalMinutes}{' '}
                              {tr('minutes')}
                            </p>
                            {row.allocations.map((part) => (
                              <p key={part.jobId}>
                                {part.projectCode} · {part.normalMinutes}{' '}
                                {tr('minutes')}
                              </p>
                            ))}
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          <NormalProjectWage
            companyId={ctx.companyId}
            userId={userId}
            sessionId={sessionId}
            payrollId={payrollId}
            payrollVersion={payrollVersion}
            blocked={blocked}
          />
          <NormalProjectWage
            companyId={ctx.companyId}
            userId={userId}
            sessionId={sessionId}
            payrollId={payrollId}
            payrollVersion={payrollVersion}
            blocked={blocked}
            representation="overtime_wage_v1"
          />
        </div>
      )}
    </section>
  );
}
