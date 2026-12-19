import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { markMobileNoticeRead, mobileInbox } from '@/server/hr/mobile-inbox';
import { trustedNoticeSession } from '@/server/hr/notice-session';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import { isolatedRosterIntegrationEnabled } from '@/modules/hr/leave-management/roster-integration-gate';
import { respData } from '@/lib/resp';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };

export const Route = createFileRoute('/api/hr/mobile/inbox')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const user = await authenticatedUser(request);
          const profileV1 =
            request.headers.get('X-WorkPass-Profile-Notices') === 'v1';
          const sessionId = profileV1
            ? await trustedNoticeSession(request, user.id)
            : undefined;
          const params = Object.fromEntries(new URL(request.url).searchParams);
          if (!params.companyId) throw new HttpError('Company is required');
          const ctx = await getContext(user.id, params.companyId);
          return respData(
            await mobileInbox(
              ctx,
              params,
              isolatedRosterIntegrationEnabled() &&
                request.headers.get('X-WorkPass-Leave-Format') === 'roster-v2',
              profileV1,
              sessionId,
              request.headers.get('X-WorkPass-Leave-Reassignment') === 'v1'
            ),
            noStore
          );
        } catch (error) {
          return errorResponse(error, request);
        }
      },
      POST: async ({ request }) => {
        try {
          const user = await authenticatedUser(request, true);
          const profileV1 =
            request.headers.get('X-WorkPass-Profile-Notices') === 'v1';
          const sessionId = profileV1
            ? await trustedNoticeSession(request, user.id)
            : undefined;
          if (
            !request.headers.get('content-type')?.startsWith('application/json')
          )
            throw new HttpError('JSON is required.');
          const body = z
            .object({
              companyId: z.string().min(1).max(100),
              action: z.literal('mark_read'),
              id: z.string().min(1).max(100),
            })
            .strict()
            .parse(
              JSON.parse(
                new TextDecoder().decode(await limitedBody(request, 4096))
              )
            );
          const ctx = await getContext(user.id, body.companyId);
          return respData(
            await markMobileNoticeRead(
              ctx,
              { id: body.id },
              isolatedRosterIntegrationEnabled() &&
                request.headers.get('X-WorkPass-Leave-Format') === 'roster-v2',
              profileV1,
              sessionId,
              request.headers.get('X-WorkPass-Leave-Reassignment') === 'v1'
            ),
            noStore
          );
        } catch (error) {
          return errorResponse(error, request);
        }
      },
    },
  },
});
