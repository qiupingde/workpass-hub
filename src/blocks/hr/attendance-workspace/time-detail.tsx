import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { apiGet } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import type { TimeDetail } from '../conflicts/common';
import { TimeConflictActions } from '../conflicts/time-actions';
import { Minutes } from '../scheduling-workspace/common';
import {
  at,
  attendanceDate,
  Empty,
  panelClass,
  QueryBody,
  Summary,
} from './common';
import type { AttendanceContext } from './use-attendance';

export function AttendanceTimeDetail({
  ctx,
  id,
  onClose,
}: {
  ctx: AttendanceContext;
  id: string;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const priorVersion = useRef<number | null>(null);
  const query = useQuery({
    queryKey: [
      'hr-conflict-detail',
      ctx.userId,
      ctx.companyId,
      'timesheet',
      id,
    ],
    queryFn: async ({ signal }) => {
      const result = await apiGet<{ items: TimeDetail[] }>(
        '/api/hr/mobile/timesheets?' +
          new URLSearchParams({
            companyId: ctx.companyId,
            id,
            page: '1',
            pageSize: '1',
          }),
        { signal }
      );
      return result.items.find((x) => x.id === id) ?? null;
    },
    gcTime: 0,
    retry: false,
  });
  useEffect(() => {
    const version = query.data?.version;
    if (version != null) {
      if (priorVersion.current != null && priorVersion.current !== version)
        void client.invalidateQueries({
          queryKey: ['attendance', ctx.userId, ctx.companyId],
        });
      priorVersion.current = version;
    }
  }, [query.data?.version, client, ctx.userId, ctx.companyId]);
  return (
    <section className={panelClass}>
      <div className="flex justify-between gap-3">
        <h3 className="text-lg font-semibold">{at('timesheet')}</h3>
        <Button variant="outline" onClick={onClose}>
          {at('close')}
        </Button>
      </div>
      <QueryBody query={query}>
        {(record) =>
          !record ? (
            <Empty>{at('recordUnavailable')}</Empty>
          ) : (
            <>
              <Summary
                rows={[
                  [at('person'), record.personName],
                  [at('site'), record.siteName],
                  [at('businessDate'), attendanceDate(record.date)],
                  [at('status'), at('status.' + record.status)],
                  [
                    at('normalMinutes'),
                    <Minutes value={record.normalMinutes} />,
                  ],
                  [at('overtimeMinutes'), <Minutes value={record.otMinutes} />],
                  [at('breakMinutes'), <Minutes value={record.breakMinutes} />],
                  [
                    at('period'),
                    `${record.startTime || '—'} – ${record.endTime || '—'}`,
                  ],
                  [at('timesheetId'), record.id],
                ]}
              />
              <TimeConflictActions companyId={ctx.companyId} row={record} />
            </>
          )
        }
      </QueryBody>
    </section>
  );
}
