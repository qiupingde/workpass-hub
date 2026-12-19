import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import type { LeaveAttendanceConflictRecord } from '@/config/hr/leave-management';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { Empty, ErrorNotice } from '../leave-workspace/common';
import {
  RequestCard,
  type LeaveRow,
  type LeaveWrite,
} from '../leave-workspace/request-card';
import { hours, t } from '../workspace/helpers';
import { ct, refreshConflictRecords, type TimeDetail } from './common';
import { TimeConflictActions } from './time-actions';

export function ConflictRecordDetail({
  companyId,
  userId,
  record,
}: {
  companyId: string;
  userId: string;
  record: LeaveAttendanceConflictRecord;
}) {
  const qc = useQueryClient();
  const isLeave = record.recordType === 'leave';
  const detail = useQuery({
    queryKey: [
      'hr-conflict-detail',
      userId,
      companyId,
      record.recordType,
      record.id,
      record.detailScope,
    ],
    queryFn: async () => {
      const params = new URLSearchParams({
        companyId,
        id: record.id,
        page: '1',
        pageSize: '1',
      });
      if (isLeave) params.set('scope', record.detailScope!);
      const result = await apiGet<{ items: Array<LeaveRow | TimeDetail> }>(
        `/api/hr/mobile/${isLeave ? 'leave' : 'timesheets'}?` + params
      );
      // This is an exact-id query, not a scan of a recent list. Empty means the
      // server no longer permits the detail or the record no longer exists.
      return result.items.find((row) => row.id === record.id) ?? null;
    },
    enabled: record.canOpenRecord && (!isLeave || !!record.detailScope),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
  });
  const leaveWrite = useMutation({
    mutationFn: (command: LeaveWrite) =>
      apiPost('/api/hr/mobile/leave', { companyId, ...command }),
    onSuccess: async () => {
      toast.success(t('leave.saved'));
      await refreshConflictRecords(qc);
    },
    onError: async (error: Error) => {
      toast.error(error.message);
      if (
        error instanceof ApiError &&
        [401, 403, 404].includes(error.httpStatus ?? 0)
      ) {
        await refreshConflictRecords(qc);
      }
    },
  });
  if (!record.canOpenRecord || (isLeave && !record.detailScope))
    return <Empty>{ct('contactHr')}</Empty>;
  // A permission failure must hide any older cached record immediately.
  if (detail.isError)
    return (
      <div className="space-y-3">
        <ErrorNotice error={detail.error} />
        <Button variant="outline" onClick={() => void detail.refetch()}>
          {t('retry')}
        </Button>
      </div>
    );
  if (detail.isFetching || detail.isPending)
    return <p role="status">{t('loading')}</p>;
  if (!detail.data) return <Empty>{t('sourceUnavailable')}</Empty>;
  if (isLeave) {
    const row = detail.data as LeaveRow;
    return (
      <div className="space-y-3">
        <p className="text-muted-foreground text-sm break-all">
          {ct('recordId')}: {row.id}
        </p>
        <ErrorNotice error={leaveWrite.error} />
        <RequestCard
          row={row}
          companyId={companyId}
          busy={leaveWrite.isPending}
          submit={leaveWrite.mutate}
        />
        {row.status === 'approved' && (
          <p className="text-muted-foreground text-sm">
            {ct('approvedLeaveHelp')}
          </p>
        )}
      </div>
    );
  }
  const row = detail.data as TimeDetail;
  return (
    <div className="space-y-5">
      <div className="rounded-xl border p-4 text-sm">
        <div className="flex flex-wrap justify-between gap-2">
          <strong>{row.personName}</strong>
          <span>{t('status.' + row.status)}</span>
        </div>
        <p className="text-muted-foreground mt-2 break-all">
          {ct('recordId')}: {row.id}
        </p>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">{t('field.date')}</dt>
            <dd>{row.date}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('field.siteId')}</dt>
            <dd>{row.siteName}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{ct('interval')}</dt>
            <dd>
              {row.startTime && row.endTime
                ? `${row.startTime} – ${row.endTime}`
                : ct('unknownInterval')}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('field.breakMinutes')}</dt>
            <dd>
              {row.breakMinutes} {t('minuteUnit')}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('field.normalHours')}</dt>
            <dd>{hours(row.normalMinutes)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t('field.otHours')}</dt>
            <dd>{hours(row.otMinutes)}</dd>
          </div>
          {row.remark && (
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">{t('field.remark')}</dt>
              <dd className="whitespace-pre-wrap">{row.remark}</dd>
            </div>
          )}
          {row.reviewReason && (
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">
                {t('leave.reviewReason')}
              </dt>
              <dd className="whitespace-pre-wrap">{row.reviewReason}</dd>
            </div>
          )}
        </dl>
      </div>
      <TimeConflictActions
        key={row.id + ':' + row.version}
        companyId={companyId}
        row={row}
      />
    </div>
  );
}
