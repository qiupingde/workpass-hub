import {
  Bell,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';

import { tDynamic } from '@/core/i18n/dynamic';
import { hrCalendarDate } from '@/lib/hr-date-display';
import { localizeHref } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TabsContent } from '@/components/ui/tabs';

import { t } from './shared';
import type { ReadyState } from './state';

export function InboxPanel(
  ctx: Pick<
    ReadyState,
    | 'filter'
    | 'setFilter'
    | 'setPage'
    | 'search'
    | 'setSearch'
    | 'v'
    | 'openSource'
    | 'busy'
    | 'run'
    | 'props'
  >
) {
  const {
    filter,
    setFilter,
    setPage,
    search,
    setSearch,
    v,
    openSource,
    busy,
    run,
    props,
  } = ctx;
  return (
    <TabsContent value="inbox" className="space-y-4 pt-3">
      <div className="flex flex-wrap gap-2">
        {['all', 'unread', 'important'].map((x) => (
          <Button
            key={x}
            variant={filter === x ? 'default' : 'outline'}
            size="sm"
            onClick={() => {
              setFilter(x);
              setPage(1);
            }}
          >
            {t(x)}
          </Button>
        ))}
      </div>
      <Input
        aria-label={t('search')}
        placeholder={t('search')}
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(1);
        }}
      />
      {v.reassignmentReviewerTruncated && (
        <p role="status" className="text-sm">
          {t('reassignmentReviewerTruncated')}{' '}
          <a
            className="underline"
            href={localizeHref(
              '/hr-leave?' +
                new URLSearchParams({
                  companyId: props.companyId,
                  scope: 'review',
                })
            )}
          >
            {t('openRecord')}
          </a>
        </p>
      )}
      {v.reassignmentOwnerTruncated && (
        <p role="status" className="text-sm">
          {t('reassignmentOwnerTruncated')}{' '}
          <a
            className="underline"
            href={localizeHref(
              '/hr-leave?' +
                new URLSearchParams({
                  companyId: props.companyId,
                  scope: 'mine',
                })
            )}
          >
            {t('openRecord')}
          </a>
        </p>
      )}
      <div className="divide-y">
        {v.items.length ? (
          v.items.map((item) => (
            <article key={item.id} className="space-y-2 py-4">
              <div className="flex min-w-0 items-start gap-3">
                <Bell
                  className={
                    'mt-1 size-4 shrink-0 ' +
                    (item.severity === 'important'
                      ? 'text-orange-600'
                      : 'text-muted-foreground')
                  }
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-medium">
                      {t('kind.' + item.kind)}
                    </h3>
                    {item.severity === 'important' && (
                      <span className="text-xs text-orange-700 dark:text-orange-300">
                        {t('important')}
                      </span>
                    )}
                    {!item.readAt && (
                      <span
                        className="bg-primary size-1.5 rounded-full"
                        aria-label={t('unread')}
                      />
                    )}
                  </div>
                  <p className="mt-1 text-sm break-words">
                    {item.data.name}{' '}
                    {item.sourceType === 'leave_evidence' && item.data.date
                      ? tDynamic('hr.leaveManagement.proofDueOn') +
                        ': ' +
                        hrCalendarDate(item.data.date)
                      : item.data.date}
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {item.sourceType === 'leave_evidence'
                      ? t('leaveEvidenceRequired')
                      : item.sourceType === 'leave_reassignment'
                        ? t('leaveReassignmentReviewer')
                        : item.sourceType === 'leave_reassignment_owner'
                          ? t('leaveReassignmentOwner')
                          : item.sourceType === 'leave_revocation'
                            ? t('leaveRevocationNotice')
                            : t('event.' + item.kind)}
                    {item.kind === 'leave' &&
                    item.data.status &&
                    ['pending', 'approved', 'rejected', 'cancelled'].includes(
                      item.data.status
                    )
                      ? ' · ' + tDynamic('hr.leave.status.' + item.data.status)
                      : ''}
                    {item.acknowledgedAt ? ' · ' + t('acknowledged') : ''}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void openSource(item.id)}
                    >
                      {t(
                        item.sourceType === 'profile_review'
                          ? 'openProfileQueue'
                          : 'openRecord'
                      )}
                      <ChevronRight className="size-3" />
                    </Button>
                    {!item.acknowledgedAt && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          void run('acknowledge', { id: item.id }).catch(
                            () => {}
                          )
                        }
                      >
                        <CheckCheck className="size-3" />
                        {t('acknowledge')}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </article>
          ))
        ) : (
          <div className="py-12 text-center">
            <Check className="text-primary mx-auto mb-3 size-6" />
            <p className="text-sm">{t('empty')}</p>
          </div>
        )}
      </div>
      <div className="text-muted-foreground flex items-center justify-between gap-2 text-xs">
        <span>
          {v.total} {t('items')} · {v.page}/{v.pages}
        </span>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={v.page <= 1}
            aria-label={t('previous')}
            onClick={() => setPage(v.page - 1)}
          >
            <ChevronLeft />
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={v.page >= v.pages}
            aria-label={t('next')}
            onClick={() => setPage(v.page + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
    </TabsContent>
  );
}
