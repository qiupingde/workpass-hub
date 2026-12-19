import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { ApiError, apiGet } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { t } from '../workspace/helpers';
import { lt } from './common';

const resultSchema = z
  .object({ status: z.enum(['not_detected', 'needs_attention', 'unknown']) })
  .strict();

/** A user-initiated snapshot; never retain a result when identity or request version changes. */
export function ApprovalHelp({
  companyId,
  userId,
  requestId,
  version,
  refreshing,
  onRefresh,
}: {
  companyId: string;
  userId: string;
  requestId: string;
  version: number;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const session = useSession();
  const sessionId =
    !session.isPending && !session.error && session.data?.user.id === userId
      ? session.data.session.id
      : '';
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    if (!sessionId) setChecked(false);
  }, [sessionId]);
  const query = useQuery({
    queryKey: [
      'leave-approval-availability',
      companyId,
      userId,
      sessionId,
      requestId,
      version,
    ],
    queryFn: async () =>
      resultSchema.parse(
        await apiGet<unknown>(
          '/api/hr/mobile/leave?' +
            new URLSearchParams({
              companyId,
              view: 'approval-availability',
              requestId,
              version: String(version),
            })
        )
      ),
    enabled: false,
    retry: false,
    gcTime: 0,
  });
  const status = query.isError
    ? approvalCheckFailure(query.error)
    : query.data?.status;
  return (
    <ApprovalHelpContent
      ready={!!sessionId}
      loading={query.isFetching}
      checked={checked && !!sessionId}
      status={sessionId ? status : undefined}
      refreshing={refreshing}
      onRefresh={() => {
        setChecked(false);
        onRefresh();
      }}
      onClose={() => setChecked(false)}
      onCheck={() => {
        setChecked(true);
        void query.refetch();
      }}
    />
  );
}

export function approvalCheckFailure(error: unknown) {
  return error instanceof ApiError && error.httpStatus === 409
    ? ('changed' as const)
    : ('unknown' as const);
}

export function ApprovalHelpContent({
  ready,
  loading,
  checked,
  status,
  onClose,
  onCheck,
  refreshing,
  onRefresh,
}: {
  ready: boolean;
  loading: boolean;
  checked: boolean;
  status?: 'not_detected' | 'needs_attention' | 'unknown' | 'changed';
  onClose: () => void;
  onCheck: () => void;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  return (
    <details
      className="space-y-2 text-sm"
      onToggle={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
    >
      <summary className="cursor-pointer font-medium">
        {lt('workflow.approvalHelp')}
      </summary>
      <p className="text-muted-foreground">{lt('workflow.reviewerChanges')}</p>
      <Button
        variant="outline"
        size="sm"
        disabled={!ready || loading}
        onClick={onCheck}
      >
        {lt('workflow.approvalCheck')}
      </Button>
      {checked && loading && <p role="status">{lt('loading')}</p>}
      {checked && !loading && status === 'changed' && (
        <Button
          variant="outline"
          size="sm"
          disabled={!ready || refreshing}
          onClick={onRefresh}
        >
          {t('face.refresh')}
        </Button>
      )}
      {checked && !loading && status && (
        <p role="status">
          {lt(
            status === 'needs_attention'
              ? 'workflow.approvalNeedsAttention'
              : status === 'not_detected'
                ? 'workflow.approvalNotDetected'
                : status === 'changed'
                  ? 'workflow.approvalChanged'
                  : 'workflow.approvalUnknown'
          )}
        </p>
      )}
    </details>
  );
}
