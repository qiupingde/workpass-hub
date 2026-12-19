import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { Link } from '@/core/i18n/navigation';
import type {
  HolidayImpactRecord,
  HolidayScheduleSourceLink,
} from '@/config/hr/holiday-observances';
import type { RosterSourceDetail } from '@/config/hr/roster';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button, buttonVariants } from '@/components/ui/button';

import type { TimeDetail } from '../conflicts/common';
import { TimeConflictActions } from '../conflicts/time-actions';
import {
  RequestCard,
  type LeaveRow,
  type LeaveWrite,
} from '../leave-workspace/request-card';
import { rt } from '../roster/common';
import { intervalLabel } from '../scheduling-workspace/common';
import { Empty, ErrorNotice, ht, Notice, QueryBody, Summary } from './common';
import { useHolidayReadGuard, type HolidayContext } from './use-holidays';
import { holidayImpactHref, holidayScheduleParams } from './validation';

export function ScheduleSource({
  ctx,
  source,
}: {
  ctx: HolidayContext;
  source: HolidayScheduleSourceLink;
}) {
  const [opened, setOpened] = useState(false),
    params = holidayScheduleParams(source),
    guard = useHolidayReadGuard(
      ctx,
      'source:' + source.recordType + ':' + source.id
    );
  const q = useQuery({
    queryKey: [
      'holiday-observances',
      ctx.userId,
      ctx.companyId,
      'schedule-source',
      params,
    ],
    queryFn: async ({ signal }) => {
      try {
        const result = await apiGet<RosterSourceDetail>(
          '/api/hr/roster?' +
            new URLSearchParams({ companyId: ctx.companyId, ...params! }),
          { signal }
        );
        guard(null);
        return result;
      } catch (e) {
        guard(e);
        throw e;
      }
    },
    enabled: opened && !!params,
    retry: false,
    gcTime: 0,
  });
  return params ? (
    <section className="space-y-3">
      <Button
        type="button"
        variant="outline"
        onClick={() => setOpened(!opened)}
      >
        {ht(opened ? 'closeSource' : 'openScheduleSource')}
      </Button>
      {opened && (
        <QueryBody query={q}>
          {(d) => (
            <div className="space-y-2 rounded border p-3">
              <p>
                {rt('source.' + d.source.kind)} ·{' '}
                {configuredText(
                  d.source.label,
                  d.source.labelTranslations,
                  getLocale()
                )}
              </p>
              <p>
                {d.rule
                  ? intervalLabel(d.rule.startMinute, d.rule.endMinute)
                  : ht('schedule.unassigned')}
              </p>
            </div>
          )}
        </QueryBody>
      )}
    </section>
  ) : (
    <Notice>{ht('restrictedSource')}</Notice>
  );
}
function ExactImpact({
  ctx,
  row,
}: {
  ctx: HolidayContext;
  row: HolidayImpactRecord;
}) {
  const isLeave = row.recordType === 'leave',
    guard = useHolidayReadGuard(ctx, 'impact:' + row.recordType + ':' + row.id),
    qc = useQueryClient();
  const q = useQuery({
    queryKey: [
      'hr-conflict-detail',
      ctx.userId,
      ctx.companyId,
      'holiday-impact',
      row.recordType,
      row.id,
      row.leaveDetailScope,
    ],
    queryFn: async ({ signal }) => {
      try {
        const params = new URLSearchParams({
          companyId: ctx.companyId,
          id: row.id!,
          ...(isLeave ? { scope: row.leaveDetailScope! } : {}),
        });
        const d = await apiGet<{ items: (LeaveRow | TimeDetail)[] }>(
          '/api/hr/mobile/' + (isLeave ? 'leave' : 'timesheets') + '?' + params,
          { signal }
        );
        guard(null);
        return d.items.find((v) => v.id === row.id) ?? null;
      } catch (e) {
        guard(e);
        throw e;
      }
    },
    enabled:
      row.canOpenRecord && !!row.id && (!isLeave || !!row.leaveDetailScope),
    retry: false,
    gcTime: 0,
  });
  const write = useMutation({
    mutationFn: (command: LeaveWrite) =>
      apiPost('/api/hr/mobile/leave', { companyId: ctx.companyId, ...command }),
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ['hr-conflict-detail'] });
      await qc.invalidateQueries({
        queryKey: ['holiday-observances', ctx.userId, ctx.companyId],
      });
    },
  });
  return (
    <QueryBody query={q}>
      {(d) =>
        !d ? (
          <Empty>{ht('sourceUnavailable')}</Empty>
        ) : isLeave ? (
          <>
            <ErrorNotice error={write.error} />
            <RequestCard
              row={d as LeaveRow}
              companyId={ctx.companyId}
              busy={write.isPending}
              submit={write.mutate}
            />
          </>
        ) : (
          <>
            <Summary
              rows={[
                [ht('person'), d.personName],
                [ht('businessDate'), (d as TimeDetail).date],
                [ht('status'), (d as TimeDetail).status],
                [ht('normalMinutes'), (d as TimeDetail).normalMinutes],
                [ht('overtimeMinutes'), (d as TimeDetail).otMinutes],
                [ht('breakMinutes'), (d as TimeDetail).breakMinutes],
              ]}
            />
            <TimeConflictActions
              companyId={ctx.companyId}
              row={d as TimeDetail}
            />
          </>
        )
      }
    </QueryBody>
  );
}
export function ImpactSource({
  ctx,
  row,
}: {
  ctx: HolidayContext;
  row: HolidayImpactRecord;
}) {
  const [opened, setOpened] = useState(false),
    href = holidayImpactHref(ctx.companyId, row),
    exact =
      ['leave', 'timesheet'].includes(row.recordType) &&
      !!row.id &&
      (row.recordType !== 'leave' || !!row.leaveDetailScope);
  if (!row.canOpenRecord) return <Notice>{ht('restrictedSource')}</Notice>;
  if (href)
    return (
      <Link className={buttonVariants({ variant: 'outline' })} href={href}>
        {ht('openSource')}
      </Link>
    );
  if (!exact) return <Notice>{ht('restrictedSource')}</Notice>;
  return (
    <section className="space-y-3">
      <Button
        type="button"
        variant="outline"
        onClick={() => setOpened(!opened)}
      >
        {ht(opened ? 'closeSource' : 'openSource')}
      </Button>
      {opened && <ExactImpact ctx={ctx} row={row} />}
    </section>
  );
}
