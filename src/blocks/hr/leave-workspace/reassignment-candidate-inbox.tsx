import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import type { AppLocale } from '@/config/locale';
import { apiGet, apiPost } from '@/lib/api-client';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import { t } from '../workspace/helpers';
import { ErrorNotice, Minutes, panelClass } from './common';
import { managementUrl } from './use-leave-management';

type Candidate = {
  id: string;
  personName: string;
  leaveType: string;
  startOn: string;
  endOn: string;
  reason: string;
  version: number;
  durationMinutes: number;
  policyName: string;
  policyNameTranslations?: Partial<Record<AppLocale, string>>;
  currentStep: number;
  stepCount: number;
};
type Inbox = { items: Candidate[]; nextCursor: string | null };

/** Hidden unless the server explicitly exposes the isolated test candidate. */
export function ReassignmentCandidateInbox({
  companyId,
  userId,
  sessionId,
  requestId = '',
}: {
  companyId: string;
  userId: string;
  sessionId: string;
  requestId?: string;
}) {
  const qc = useQueryClient();
  const [cursors, setCursors] = useState<string[]>([]);
  const [draft, setDraft] = useState({ id: '', version: 0, reason: '' });
  useEffect(() => {
    setCursors([]);
    setDraft({ id: '', version: 0, reason: '' });
  }, [companyId, userId, sessionId, requestId]);
  const cursor = cursors.at(-1);
  const discovery = useQuery({
    queryKey: ['leave-reassign-discovery', userId, sessionId, companyId],
    queryFn: () =>
      apiGet<{ available: boolean }>(
        managementUrl(companyId, 'reassignmentCandidate')
      ),
    retry: false,
    gcTime: 0,
  });
  const inbox = useQuery({
    queryKey: [
      'leave-reassign-inbox',
      userId,
      sessionId,
      companyId,
      cursor,
      requestId,
    ],
    queryFn: async () => {
      const value = await apiGet<Inbox>(
        '/api/hr/mobile/leave?' +
          new URLSearchParams({
            companyId,
            view: 'reassignment-candidate',
            ...(requestId ? { id: requestId } : cursor ? { cursor } : {}),
          }),
        { headers: { 'X-WorkPass-Leave-Reassignment': 'v1' } }
      );
      if (
        !Array.isArray(value.items) ||
        (requestId &&
          (value.nextCursor !== null ||
            value.items.some((item) => item.id !== requestId)))
      )
        throw new Error('Invalid reassignment response');
      return value;
    },
    enabled: discovery.data?.available === true,
    retry: false,
    gcTime: 0,
  });
  const decision = useMutation({
    mutationFn: (data: {
      id: string;
      version: number;
      decision: 'approved' | 'rejected';
      reason: string;
    }) =>
      apiPost<{ id: string }>(
        '/api/hr/mobile/leave',
        { companyId, action: 'review', data },
        { headers: { 'X-WorkPass-Leave-Reassignment': 'v1' } }
      ),
    onSuccess: async () => {
      setDraft({ id: '', version: 0, reason: '' });
      setCursors([]);
      toast.success(t('leave.saved'));
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['leave-reassign-inbox'] }),
        qc.invalidateQueries({ queryKey: ['leave'] }),
        qc.invalidateQueries({ queryKey: ['hr-mobile-inbox'] }),
      ]);
    },
    onError: async (error: Error) => {
      toast.error(error.message);
      await qc.invalidateQueries({ queryKey: ['leave-reassign-inbox'] });
    },
  });
  if (discovery.data?.available !== true) return null;
  return (
    <section className="space-y-3" aria-label={t('leave.review')}>
      <h2 className="text-lg font-semibold">{t('leave.review')}</h2>
      {inbox.isLoading && <p role="status">{t('leaveManagement.loading')}</p>}
      <ErrorNotice error={inbox.error} />
      {inbox.data?.items.map((row) => {
        const reason =
          draft.id === row.id && draft.version === row.version
            ? draft.reason
            : '';
        return (
          <article key={row.id} className={panelClass}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <strong>{row.personName}</strong>
              <span>
                {row.currentStep} / {row.stepCount}
              </span>
            </div>
            <p className="text-sm">
              {row.policyName
                ? configuredText(
                    row.policyName,
                    row.policyNameTranslations,
                    getLocale()
                  )
                : t('leave.type.' + row.leaveType)}{' '}
              · {row.startOn} → {row.endOn} ·{' '}
              <Minutes value={row.durationMinutes} />
            </p>
            <p className="text-muted-foreground text-sm whitespace-pre-wrap">
              {row.reason}
            </p>
            <Textarea
              aria-label={t('leave.reviewReason')}
              placeholder={t('leave.reviewReason')}
              value={reason}
              maxLength={1000}
              disabled={decision.isPending || inbox.isFetching}
              onChange={(event) =>
                setDraft({
                  id: row.id,
                  version: row.version,
                  reason: event.target.value,
                })
              }
            />
            <div className="flex gap-2">
              {(['approved', 'rejected'] as const).map((value) => (
                <Button
                  key={value}
                  variant={value === 'approved' ? 'default' : 'outline'}
                  disabled={
                    decision.isPending || inbox.isFetching || !reason.trim()
                  }
                  onClick={() =>
                    decision.mutate({
                      id: row.id,
                      version: row.version,
                      decision: value,
                      reason: reason.trim(),
                    })
                  }
                >
                  {t('leave.' + value)}
                </Button>
              ))}
            </div>
          </article>
        );
      })}
      <div className="flex gap-2">
        {cursors.length > 0 && (
          <Button
            variant="outline"
            onClick={() => setCursors(cursors.slice(0, -1))}
          >
            {t('leave.previous')}
          </Button>
        )}
        {inbox.data?.nextCursor && (
          <Button
            variant="outline"
            onClick={() => setCursors([...cursors, inbox.data!.nextCursor!])}
          >
            {t('leave.next')}
          </Button>
        )}
      </div>
    </section>
  );
}
