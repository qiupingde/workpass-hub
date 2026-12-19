import { createFileRoute } from '@tanstack/react-router';
import { hrRequestLocale } from '@/server/hr/error-localization';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { localizeEntitlementResult } from '@/server/hr/leave-entitlement-errors';
import { trustedNoticeSession } from '@/server/hr/notice-session';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import {
  getLeaveEntitlements,
  leaveEntitlementCommand,
} from '@/modules/hr/leave-entitlements';
import {
  guardEntitlementHttpSession,
  withEntitlementHttpSession,
} from '@/modules/hr/leave-entitlements/http-session';
import { isolatedRosterIntegrationEnabled } from '@/modules/hr/leave-management/roster-integration-gate';
import { respData } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request),
      sessionId = await trustedNoticeSession(request, user.id),
      params = Object.fromEntries(new URL(request.url).searchParams),
      ctx = withEntitlementHttpSession(
        await getContext(user.id, params.companyId ?? ''),
        sessionId
      );
    const result = await getLeaveEntitlements(
      ctx,
      params,
      isolatedRosterIntegrationEnabled() &&
        request.headers.get('X-WorkPass-Leave-Format') === 'roster-v2'
    );
    await guardEntitlementHttpSession(ctx);
    return respData(
      localizeEntitlementResult(result, hrRequestLocale(request)),
      {
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  } catch (e) {
    return errorResponse(e, request);
  }
}
export async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    const sessionId = await trustedNoticeSession(request, user.id);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const body = z
      .object({
        companyId: z.string().min(1).max(100),
        action: z.enum([
          'grant.preview',
          'grant.confirm',
          'grant.reverse',
          'accrual.preview',
          'accrual.apply',
          'maintenance.preview',
          'maintenance.apply',
          'legacyTransfer.preview',
          'legacyTransfer.confirm',
          'revocation.request',
          'revocation.review',
          'revocation.cancel',
        ]),
        data: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 256 * 1024))
        )
      );
    const ctx = withEntitlementHttpSession(
      await getContext(user.id, body.companyId),
      sessionId
    );
    const result = await leaveEntitlementCommand(
      ctx,
      body.action,
      body.data,
      isolatedRosterIntegrationEnabled() &&
        request.headers.get('X-WorkPass-Leave-Format') === 'roster-v2'
    );
    if (body.action.endsWith('.preview'))
      await guardEntitlementHttpSession(ctx);
    return respData(
      localizeEntitlementResult(result, hrRequestLocale(request)),
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/leave-entitlements')({
  server: { handlers: { GET, POST } },
});
