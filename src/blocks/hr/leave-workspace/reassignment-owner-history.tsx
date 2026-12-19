import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { useSession } from '@/core/auth/client';
import { apiGet } from '@/lib/api-client';
import { displayDateTimeFormat } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';

import { ErrorNotice, lt } from './common';
import { managementUrl } from './use-leave-management';

const historySchema = z
  .object({
    items: z
      .array(
        z
          .object({
            step: z.number().int().min(1).max(5),
            fromName: z.string().max(200),
            toName: z.string().max(200),
            actorName: z.string().max(200).nullable(),
            reason: z.string().min(1).max(1000),
            createdAt: z.number().int().positive().max(8640000000000000).safe(),
          })
          .strict()
      )
      .max(500),
  })
  .strict();

export function ReassignmentHistoryList({
  items,
}: {
  items: z.infer<typeof historySchema>['items'];
}) {
  return (
    <ol className="space-y-2">
      {items.map((item, index) => (
        <li key={index} className="rounded-lg border p-3 text-sm">
          <p>
            {lt('reassignStep')}: {item.step}
          </p>
          <p>
            {item.fromName} → {item.toName}
          </p>
          <p>
            {lt('reassignActor')}:{' '}
            {item.actorName ?? lt('reassignActorUnavailable')}
          </p>
          <p>
            {lt('reassignHistoryReason')}: {item.reason}
          </p>
          <time>
            {displayDateTimeFormat(getLocale(), {
              dateStyle: 'medium',
              timeStyle: 'short',
            }).format(new Date(item.createdAt))}
          </time>
        </li>
      ))}
    </ol>
  );
}

/** Candidate information is available only to the request owner while the test gate is open. */
export function ReassignmentOwnerHistory({
  companyId,
  userId,
  requestId,
}: {
  companyId: string;
  userId: string;
  requestId: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const session = useSession();
  const sessionId =
    session.data?.user.id === userId ? session.data.session.id : '';
  const discovery = useQuery({
    queryKey: ['leave-reassign-discovery', userId, sessionId, companyId],
    queryFn: () =>
      apiGet<{ available: boolean }>(
        managementUrl(companyId, 'reassignmentCandidate')
      ),
    enabled: !!sessionId,
    retry: false,
    gcTime: 0,
  });
  const history = useQuery({
    queryKey: [
      'leave-reassign-owner-history',
      userId,
      sessionId,
      companyId,
      requestId,
    ],
    queryFn: async () =>
      historySchema.parse(
        await apiGet<unknown>(
          managementUrl(companyId, 'reassignmentOwnerHistoryCandidate', {
            requestId,
          })
        )
      ),
    enabled: !!sessionId && discovery.data?.available === true && expanded,
    retry: false,
    gcTime: 0,
  });
  if (discovery.data?.available !== true) return null;
  return (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium">
        {lt('reassignHistory')}
      </summary>
      {history.isPending && expanded && <p role="status">{lt('loading')}</p>}
      <ErrorNotice error={history.error} />
      {history.data?.items.length === 0 && <p>{lt('reassignHistoryEmpty')}</p>}
      {history.data && <ReassignmentHistoryList items={history.data.items} />}
    </details>
  );
}
