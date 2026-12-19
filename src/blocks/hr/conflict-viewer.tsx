import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { useSession } from '@/core/auth/client';
import type {
  LeaveAttendanceConflictRecord,
  LeaveAttendanceConflicts,
} from '@/config/hr/leave-management';
import { apiGet } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import { ct, type ConflictSource } from './conflicts/common';
import { ConflictRecordDetail } from './conflicts/record-detail';
import { ConflictSummary } from './conflicts/record-summary';
import { Empty, ErrorNotice } from './leave-workspace/common';
import { managementUrl } from './leave-workspace/use-leave-management';
import { stamp, t } from './workspace/helpers';

function ConflictPanel({
  companyId,
  userId,
  source,
}: {
  companyId: string;
  userId: string;
  source: ConflictSource;
}) {
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<LeaveAttendanceConflictRecord | null>(
    null
  );
  const conflicts = useQuery({
    queryKey: [
      'hr-conflicts',
      userId,
      companyId,
      source.recordType,
      source.id,
      page,
    ],
    queryFn: () =>
      apiGet<LeaveAttendanceConflicts>(
        managementUrl(companyId, 'conflicts', {
          sourceType: source.recordType,
          sourceId: source.id,
          page: String(page),
          pageSize: '20',
        })
      ),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
  });
  useEffect(() => {
    if (conflicts.data && !conflicts.isFetching && !conflicts.error) {
      const lastPage = Math.max(1, conflicts.data.pages);
      if (page > lastPage) setPage(lastPage);
    }
  }, [conflicts.data, conflicts.isFetching, conflicts.error, page]);
  if (target)
    return (
      <div className="space-y-4">
        <Button
          variant="outline"
          onClick={() => {
            setTarget(null);
            void conflicts.refetch();
          }}
        >
          {ct('back')}
        </Button>
        <h3 className="font-semibold">{ct('detail')}</h3>
        <ConflictRecordDetail
          key={target.recordType + ':' + target.id}
          companyId={companyId}
          userId={userId}
          record={target}
        />
      </div>
    );
  return (
    <div className="space-y-4">
      <Button
        variant="outline"
        disabled={conflicts.isFetching}
        onClick={() => void conflicts.refetch()}
      >
        {t('refresh')}
      </Button>
      <ErrorNotice error={conflicts.error} />
      {conflicts.isFetching || conflicts.isPending ? (
        <p role="status">{t('loading')}</p>
      ) : (
        !conflicts.error &&
        conflicts.data && (
          <>
            <section className="bg-muted/30 space-y-3 rounded-xl border p-4">
              <h3 className="font-semibold">{ct('source')}</h3>
              <ConflictSummary record={conflicts.data.source} />
            </section>
            <p className="text-muted-foreground text-xs">
              {t('refresh')}: {stamp(conflicts.data.checkedAt)}
            </p>
            {!conflicts.data.total ? (
              <Empty>{ct('empty')}</Empty>
            ) : (
              <div className="space-y-3">
                {conflicts.data.items.map((record) => (
                  <article
                    key={record.recordType + ':' + record.id}
                    className="space-y-4 rounded-xl border p-4"
                  >
                    <ConflictSummary record={record} />
                    {record.canOpenRecord ? (
                      <Button
                        variant="outline"
                        onClick={() => setTarget(record)}
                      >
                        {ct('openRecord')}
                      </Button>
                    ) : (
                      <p className="text-muted-foreground text-sm leading-6">
                        {ct('contactHr')}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            )}
            {conflicts.data.pages > 1 && (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((value) => value - 1)}
                >
                  {t('leave.previous')}
                </Button>
                <span>
                  {conflicts.data.page} / {conflicts.data.pages} ·{' '}
                  {conflicts.data.total}
                </span>
                <Button
                  variant="outline"
                  disabled={page >= conflicts.data.pages}
                  onClick={() => setPage((value) => value + 1)}
                >
                  {t('leave.next')}
                </Button>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}

export function ConflictButton({
  companyId,
  source,
  failed = false,
}: {
  companyId: string;
  source: ConflictSource;
  failed?: boolean;
}) {
  const session = useSession();
  const [open, setOpen] = useState(false);
  if (!companyId || !session.data?.user.id) return null;
  return (
    <div className="space-y-2">
      {failed && <p className="text-destructive text-sm">{ct('retryHelp')}</p>}
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        {ct('view')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{ct('title')}</DialogTitle>
            <DialogDescription>{ct('help')}</DialogDescription>
          </DialogHeader>
          {open && (
            <ConflictPanel
              key={[
                session.data.user.id,
                companyId,
                source.recordType,
                source.id,
              ].join(':')}
              companyId={companyId}
              userId={session.data.user.id}
              source={source}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
