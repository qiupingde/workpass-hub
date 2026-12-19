import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';

import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import { t } from '../workspace/helpers';
import { ErrorNotice, Field, lt, panelClass, selectClass } from './common';
import { leaveApproverLabels } from './person-label';
import { ReassignmentPendingGuard } from './reassignment-pending-guard';
import { reassignmentRecoveryCopy } from './reassignment-recovery-copy';
import { managementUrl } from './use-leave-management';

type Row = {
  id: string;
  version: number;
  personName: string;
  applicantUserId: string;
  startOn: string;
  endOn: string;
  currentStep: number;
  stepCount: number;
  occupiedUserIds: string[];
  unavailable: Array<{ id: string; name: string }>;
};
type Queue = { items: Row[]; nextCursor: string | null };
type Approver = {
  userId: string;
  name: string;
  role: string;
  personnelCode?: string | null;
};
type Pending = {
  id: string;
  version: number;
  fromTaskId: string;
  toUserId: string;
  reason: string;
  idempotencyKey: string;
  uncertain: boolean;
};
export function ReassignmentCandidateManager({
  companyId,
  userId,
  sessionId,
  approvers,
}: {
  companyId: string;
  userId: string;
  sessionId: string;
  approvers: Approver[];
}) {
  const approverLabels = leaveApproverLabels(approvers, (role) =>
    t('role.' + role)
  );
  const qc = useQueryClient();
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const sending = useRef(false);
  const [denied, setDenied] = useState(false);
  const [cursors, setCursors] = useState<string[]>([]);
  const [draft, setDraft] = useState({
    request: '',
    version: 0,
    task: '',
    replacement: '',
    reason: '',
  });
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
  const queue = useQuery({
    queryKey: ['leave-reassign-queue', userId, sessionId, companyId, cursor],
    queryFn: () =>
      apiGet<Queue>(
        managementUrl(
          companyId,
          'reassignmentQueueCandidate',
          cursor ? { cursor } : {}
        )
      ),
    enabled: discovery.data?.available === true,
    retry: false,
    gcTime: 0,
  });
  const reassign = useMutation({
    mutationFn: async (data: Pending) => {
      const { uncertain: _uncertain, ...request } = data;
      const result = z
        .object({ id: z.string().min(1).max(100) })
        .passthrough()
        .parse(
          await apiPost('/api/hr/leave-management', {
            companyId,
            action: 'leave.reassign.candidate',
            data: request,
          })
        );
      if (result.id !== data.id)
        throw new Error('Invalid reassignment receipt');
      return result;
    },
    onSuccess: async () => {
      pendingRef.current = null;
      setPending(null);
      setDraft({
        request: '',
        version: 0,
        task: '',
        replacement: '',
        reason: '',
      });
      setCursors([]);
      toast.success(lt('saved'));
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['leave-reassign-queue'] }),
        qc.invalidateQueries({ queryKey: ['leave-reassign-inbox'] }),
        qc.invalidateQueries({ queryKey: ['leave'] }),
      ]);
    },
    onError: async (error: Error, request) => {
      if (
        error instanceof ApiError &&
        [401, 403].includes(error.httpStatus ?? 0)
      ) {
        pendingRef.current = null;
        setPending(null);
        setDraft({
          request: '',
          version: 0,
          task: '',
          replacement: '',
          reason: '',
        });
        setDenied(true);
      } else if (
        !request.uncertain &&
        error instanceof ApiError &&
        error.responseValidated &&
        (error.httpStatus ?? 0) >= 400 &&
        (error.httpStatus ?? 0) < 500
      ) {
        pendingRef.current = null;
        setPending(null);
        toast.error(error.message);
      } else {
        pendingRef.current = { ...request, uncertain: true };
        setPending(pendingRef.current);
      }
      await qc.invalidateQueries({ queryKey: ['leave-reassign-queue'] });
    },
    onSettled: () => {
      sending.current = false;
    },
  });
  if (denied) return <p role="alert">{lt('noAccess')}</p>;
  if (discovery.data?.available !== true && !pending) return null;
  const recovery = reassignmentRecoveryCopy();
  return (
    <section className="space-y-3" aria-label={lt('reassignTitle')}>
      {pending && <ReassignmentPendingGuard />}
      <h2 className="text-lg font-semibold">{lt('reassignTitle')}</h2>
      {pending?.uncertain && (
        <div role="alert" className="space-y-2 rounded-lg border p-3">
          <p>{recovery[0]}</p>
          <Button
            disabled={reassign.isPending}
            onClick={() => {
              if (sending.current) return;
              sending.current = true;
              reassign.mutate(pending);
            }}
          >
            {recovery[1]}
          </Button>{' '}
          <Button
            variant="outline"
            disabled={reassign.isPending}
            onClick={() => {
              if (window.confirm(recovery[3])) {
                pendingRef.current = null;
                setPending(null);
              }
            }}
          >
            {recovery[2]}
          </Button>
        </div>
      )}
      {queue.isLoading && <p role="status">{lt('loading')}</p>}
      <ErrorNotice error={queue.error} />
      {queue.data && queue.data.items.length === 0 && (
        <p className="text-muted-foreground text-sm">{lt('reassignEmpty')}</p>
      )}
      {queue.data?.items.flatMap((row) =>
        row.unavailable.map((task) => {
          const current =
            draft.request === row.id &&
            draft.version === row.version &&
            draft.task === task.id
              ? draft
              : {
                  request: row.id,
                  version: row.version,
                  task: task.id,
                  replacement: '',
                  reason: '',
                };
          const options = approvers.filter(
            (a) =>
              a.userId !== row.applicantUserId &&
              !row.occupiedUserIds.includes(a.userId)
          );
          return (
            <article key={`${row.id}:${task.id}`} className={panelClass}>
              <strong>{row.personName}</strong>
              <p className="text-sm">
                {row.startOn} → {row.endOn} · {row.currentStep} /{' '}
                {row.stepCount}
              </p>
              <p className="text-sm">
                {lt('reassignUnavailable')}: {task.name}
              </p>
              <Field label={lt('reassignReplacement')}>
                <select
                  className={selectClass}
                  value={current.replacement}
                  disabled={!!pending || reassign.isPending || queue.isFetching}
                  onChange={(event) =>
                    setDraft({ ...current, replacement: event.target.value })
                  }
                >
                  <option value="">—</option>
                  {options.map((a) => (
                    <option key={a.userId} value={a.userId}>
                      {approverLabels.get(a.userId)}
                    </option>
                  ))}
                </select>
              </Field>
              <Textarea
                aria-label={lt('reassignReason')}
                placeholder={lt('reassignReason')}
                value={current.reason}
                maxLength={1000}
                disabled={!!pending || reassign.isPending || queue.isFetching}
                onChange={(event) =>
                  setDraft({ ...current, reason: event.target.value })
                }
              />
              <Button
                disabled={
                  reassign.isPending ||
                  !!pending ||
                  queue.isFetching ||
                  !current.replacement ||
                  !current.reason.trim()
                }
                onClick={() => {
                  if (pendingRef.current || sending.current) return;
                  const request = {
                    id: row.id,
                    version: row.version,
                    fromTaskId: task.id,
                    toUserId: current.replacement,
                    reason: current.reason.trim(),
                    idempotencyKey: crypto.randomUUID(),
                    uncertain: false,
                  };
                  pendingRef.current = request;
                  sending.current = true;
                  setPending(request);
                  reassign.mutate(request);
                }}
              >
                {lt('reassignAction')}
              </Button>
            </article>
          );
        })
      )}
      <div className="flex gap-2">
        {cursors.length > 0 && (
          <Button
            variant="outline"
            disabled={!!pending}
            onClick={() => setCursors(cursors.slice(0, -1))}
          >
            {t('leave.previous')}
          </Button>
        )}
        {queue.data?.nextCursor && (
          <Button
            variant="outline"
            disabled={!!pending}
            onClick={() => setCursors([...cursors, queue.data!.nextCursor!])}
          >
            {t('leave.next')}
          </Button>
        )}
      </div>
    </section>
  );
}
