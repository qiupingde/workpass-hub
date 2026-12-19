import { createFileRoute } from '@tanstack/react-router';
import { hrRequestLocale } from '@/server/hr/error-localization';
import {
  authenticatedUser,
  errorResponse,
  limitedBody,
} from '@/server/hr/http';
import { hrDictionary } from '@/server/hr/localized-text';
import { trustedNoticeSession } from '@/server/hr/notice-session';
import {
  notificationCommand,
  NotificationError,
  notificationSource,
  notificationView,
} from '@/server/hr/notifications';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import { isolatedRosterIntegrationEnabled } from '@/modules/hr/leave-management/roster-integration-gate';
import { respData, respErr } from '@/lib/resp';

function failure(error: unknown, request: Request) {
  if (!(error instanceof NotificationError))
    return errorResponse(error, request);
  const locale = hrRequestLocale(request);
  const dictionary = hrDictionary(locale);
  return respErr(
    dictionary['hr.notifications.error.' + error.key] ||
      dictionary['hr.notifications.error.generic'],
    {
      status: error.status,
      headers: {
        'Content-Language': locale,
        'Cache-Control': 'private, no-store',
      },
    }
  );
}
export const Route = createFileRoute('/api/hr/notifications')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const user = await authenticatedUser(request);
          const profileV1 =
            request.headers.get('X-WorkPass-Profile-Notices') === 'v1';
          const rosterV2 =
            isolatedRosterIntegrationEnabled() &&
            request.headers.get('X-WorkPass-Leave-Format') === 'roster-v2';
          const sessionId = profileV1
            ? await trustedNoticeSession(request, user.id)
            : undefined;
          const search = new URL(request.url).searchParams;
          const ctx = await getContext(user.id, search.get('companyId') || '');
          const id = search.get('source');
          return respData(
            id
              ? await notificationSource(
                  ctx,
                  id,
                  profileV1,
                  sessionId,
                  rosterV2,
                  request.headers.get('X-WorkPass-Leave-Reassignment') === 'v1'
                )
              : await notificationView(ctx, {
                  page: Number(search.get('page')) || 1,
                  filter: search.get('filter') || 'all',
                  search: search.get('search')?.slice(0, 180),
                  fresh: true,
                  profileV1,
                  sessionId,
                  rosterV2,
                  reassignmentV1:
                    request.headers.get('X-WorkPass-Leave-Reassignment') ===
                    'v1',
                }),
            { headers: { 'Cache-Control': 'private, no-store' } }
          );
        } catch (error) {
          return failure(error, request);
        }
      },
      POST: async ({ request }) => {
        try {
          const user = await authenticatedUser(request, true);
          const profileV1 =
            request.headers.get('X-WorkPass-Profile-Notices') === 'v1';
          const rosterV2 =
            isolatedRosterIntegrationEnabled() &&
            request.headers.get('X-WorkPass-Leave-Format') === 'roster-v2';
          const sessionId = profileV1
            ? await trustedNoticeSession(request, user.id)
            : undefined;
          if (
            !request.headers.get('content-type')?.includes('application/json')
          )
            return respErr('JSON required', { status: 415 });
          const body = z
            .object({
              companyId: z.string().min(1).max(100),
              action: z.string().min(1).max(60),
              data: z.record(z.string(), z.unknown()),
            })
            .strict()
            .parse(
              JSON.parse(
                new TextDecoder().decode(await limitedBody(request, 32 * 1024))
              )
            );
          const ctx = await getContext(user.id, body.companyId);
          return respData(
            await notificationCommand(
              ctx,
              body.action,
              body.data,
              profileV1,
              sessionId,
              rosterV2,
              request.headers.get('X-WorkPass-Leave-Reassignment') === 'v1'
            ),
            { headers: { 'Cache-Control': 'private, no-store' } }
          );
        } catch (error) {
          return failure(error, request);
        }
      },
    },
  },
});
