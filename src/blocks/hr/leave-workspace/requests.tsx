import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import type { LeaveManagementConfiguration } from '@/config/hr/leave-management';
import { apiGet, apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { ConflictButton } from '../conflict-viewer';
import { useOptionalEntitlementWrite } from '../leave-entitlements/use-entitlements';
import { t } from '../workspace/helpers';
import type { LeaveCapabilities } from './capabilities';
import { Empty, ErrorNotice, selectClass } from './common';
import { fixedLeavePreviewCompatible } from './preview-mode';
import { ReassignmentCandidateInbox } from './reassignment-candidate-inbox';
import { RequestCard, type LeaveRow, type LeaveWrite } from './request-card';
import { RequestForm } from './request-form';
import { rosterDisplay } from './roster-display-model';
import { unsupportedLeaveText } from './unsupported-format';

export function Requests({
  companyId,
  userId,
  sessionId,
  capability,
  configuration,
}: {
  companyId: string;
  userId: string;
  sessionId: string;
  capability: LeaveCapabilities;
  configuration: LeaveManagementConfiguration;
}) {
  const qc = useQueryClient();
  const entitlements = useOptionalEntitlementWrite();
  const [scope, setScope] = useState(
    configuration.personId ? 'mine' : 'review'
  );
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [requestId, setRequestId] = useState('');
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get('scope');
    if (requested === 'review' && configuration.canReview) setScope('review');
    if (requested === 'mine' && configuration.personId) setScope('mine');
    const id = params.get('requestId');
    if (
      id &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    )
      setRequestId(id);
  }, [companyId, configuration.canReview, configuration.personId]);
  const allowed = !!configuration.personId || configuration.canReview;
  const list = useQuery({
    queryKey: [
      'leave',
      userId,
      sessionId,
      companyId,
      capability.selectedFormat,
      scope,
      status,
      page,
      requestId,
    ],
    queryFn: async () => {
      const result = await apiGet<{
        items: LeaveRow[];
        total: number;
        canReview: boolean;
      }>(
        '/api/hr/mobile/leave?' +
          new URLSearchParams({
            companyId,
            scope,
            status,
            page: String(page),
            pageSize: '20',
            ...(requestId ? { id: requestId } : {}),
          }),
        capability.roster.read && capability.selectedFormat === 'roster-v2'
          ? { headers: { 'X-WorkPass-Leave-Format': 'roster-v2' } }
          : undefined
      );
      if (
        !Array.isArray(result.items) ||
        result.items.some(
          (row) =>
            !fixedLeavePreviewCompatible(row) &&
            !rosterDisplay(
              row,
              capability,
              row.calculationMode,
              row.policyId || ''
            )
        )
      )
        throw new Error(unsupportedLeaveText());
      return result;
    },
    enabled: allowed,
  });
  const write = useMutation({
    mutationFn: (command: LeaveWrite) =>
      command.action === 'submit' && configuration.managed && entitlements
        ? entitlements.run('leave.submit', command.data, command.format)
        : apiPost<{ id: string }>(
            '/api/hr/mobile/leave',
            {
              companyId,
              action: command.action,
              data: command.data,
            },
            command.format === 'roster-v2'
              ? { headers: { 'X-WorkPass-Leave-Format': 'roster-v2' } }
              : undefined
          ),
    onSuccess: async () => {
      toast.success(t('leave.saved'));
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['leave'] }),
        qc.invalidateQueries({ queryKey: ['leave-management'] }),
        qc.invalidateQueries({ queryKey: ['hr-mobile-inbox'] }),
        qc.invalidateQueries({ queryKey: ['hr-conflicts'] }),
        qc.invalidateQueries({ queryKey: ['hr-conflict-detail'] }),
      ]);
    },
    onError: (error: Error) => {
      toast.error(error.message);
      void qc.invalidateQueries({ queryKey: ['leave'] });
      void qc.invalidateQueries({
        queryKey: ['leave-management', userId, companyId, 'configuration'],
      });
    },
  });
  return (
    <div className="space-y-6">
      <ReassignmentCandidateInbox
        key={`${companyId}:${userId}:${sessionId}`}
        companyId={companyId}
        userId={userId}
        sessionId={sessionId}
        requestId={scope === 'review' ? requestId : ''}
      />
      {configuration.personId && (
        <RequestForm
          companyId={companyId}
          configuration={configuration}
          capability={capability}
          busy={
            write.isPending ||
            !!entitlements?.busy ||
            !!entitlements?.unresolved
          }
          submit={write.mutateAsync}
        />
      )}
      {!allowed ? (
        <Empty kind="leave">{t('leave.unbound')}</Empty>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            {configuration.personId && (
              <Button
                variant={scope === 'mine' ? 'default' : 'outline'}
                onClick={() => {
                  setScope('mine');
                  setPage(1);
                  setRequestId('');
                }}
              >
                {t('leave.mine')}
              </Button>
            )}
            {configuration.canReview && (
              <Button
                variant={scope === 'review' ? 'default' : 'outline'}
                onClick={() => {
                  setScope('review');
                  setPage(1);
                  setRequestId('');
                }}
              >
                {t('leave.review')}
              </Button>
            )}
            <select
              className={selectClass + ' sm:w-auto'}
              aria-label={t('leave.statusLabel')}
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              {['', 'pending', 'approved', 'rejected', 'cancelled'].map(
                (value) => (
                  <option key={value} value={value}>
                    {t('leave.status.' + (value || 'all'))}
                  </option>
                )
              )}
            </select>
            <Button
              variant="outline"
              disabled={list.isFetching}
              onClick={() => void list.refetch()}
            >
              {t('face.refresh')}
            </Button>
          </div>
          {requestId && (
            <Button
              variant="outline"
              onClick={() => {
                setRequestId('');
                setPage(1);
              }}
            >
              {t('leave.showAllRequests')}
            </Button>
          )}
          <ErrorNotice error={list.error || (write.variables?.action !== 'submit' ? write.error : null)} />
          {list.isPending ? (
            <p role="status">{t('loading')}</p>
          ) : !list.error && list.data?.items.length ? (
            <div className="grid items-start gap-4 lg:grid-cols-2">
              {list.data.items.map((row) => (
                <RequestCard
                  key={JSON.stringify([companyId, userId, row.id])}
                  row={row}
                  capability={capability}
                  companyId={companyId}
                  companyTimezone={configuration.calendar.timezone}
                  userId={userId}
                  canPreparePayrollCorrection={
                    configuration.canPreparePayrollCorrection === true
                  }
                  isOwner={configuration.personId === row.personId}
                  busy={write.isPending}
                  refreshing={list.isFetching}
                  onRefresh={() => void list.refetch()}
                  submit={write.mutate}
                  footer={
                    <ConflictButton
                      companyId={companyId}
                      source={{ recordType: 'leave', id: row.id }}
                    />
                  }
                />
              ))}
            </div>
          ) : (
            !list.error && <Empty kind="leave">{t('leave.empty')}</Empty>
          )}
          {list.data && list.data.total > 20 && (
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                disabled={page === 1 || list.isFetching}
                onClick={() => setPage((value) => value - 1)}
              >
                {t('leave.previous')}
              </Button>
              <span>
                {page} / {Math.ceil(list.data.total / 20)}
              </span>
              <Button
                variant="outline"
                disabled={page * 20 >= list.data.total || list.isFetching}
                onClick={() => setPage((value) => value + 1)}
              >
                {t('leave.next')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
