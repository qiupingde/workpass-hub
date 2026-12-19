import { createFileRoute } from '@tanstack/react-router';
import {
  hrRequestLocale,
  localizeHrError,
} from '@/server/hr/error-localization';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { localizeEntitlementResult } from '@/server/hr/leave-entitlement-errors';
import { trustedNoticeSession } from '@/server/hr/notice-session';
import { z } from 'zod';

import { getContext, HrError } from '@/modules/hr/core';
import {
  guardLeaveHttpReplay,
  withLeaveHttpSession,
} from '@/modules/hr/leave-http-session';
import {
  getLeaveManagement,
  leaveManagementCommand,
} from '@/modules/hr/leave-management';
import { isolatedRosterIntegrationEnabled } from '@/modules/hr/leave-management/roster-integration-gate';
import { respData } from '@/lib/resp';

const finalGuardedViews = new Set([
  'balances',
  'calendar',
  'preview',
  'capabilities',
  'conflicts',
]);

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const context = await getContext(user.id, query.companyId ?? '');
    const ctx =
      finalGuardedViews.has(query.view) ||
      [
        'configuration',
        'adjustmentReceipt',
        'rosterFeature',
        'reassignmentQueueCandidate',
        'reassignmentOwnerHistoryCandidate',
      ].includes(query.view ?? 'configuration')
        ? withLeaveHttpSession(
            context,
            await trustedNoticeSession(request, user.id)
          )
        : context;
    const result = await getLeaveManagement(
      ctx,
      query,
      isolatedRosterIntegrationEnabled() &&
        request.headers.get('X-WorkPass-Leave-Format') === 'roster-v2'
    );
    if (finalGuardedViews.has(query.view)) await guardLeaveHttpReplay(ctx);
    if (
      query.view === 'preview' &&
      'yearBreakdown' in result &&
      result.yearBreakdown &&
      request.headers.get('X-WorkPass-Leave-Year-Breakdown') !== 'v1'
    )
      throw new HrError('Update your client to view this leave request.', 409);
    if (
      query.view === 'balances' &&
      query.quotaSemantics !== 'unlimited_v1' &&
      'items' in result &&
      Array.isArray(result.items) &&
      result.items.some(
        (item) => 'quotaMode' in item && item.quotaMode === 'unlimited'
      )
    )
      throw new HrError(
        'Update your client to view unlimited leave balances.',
        409
      );
    const locale = hrRequestLocale(request);
    const localized = localizeEntitlementResult(result, locale);
    // Top-level blockers include workflow and calendar errors, not just entitlements.
    if ('blockers' in result && 'blockers' in localized)
      localized.blockers = result.blockers.map((message) =>
        localizeHrError({ name: 'HrError', message }, locale)
      );
    return respData(localized, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (e) {
    return errorResponse(e, request);
  }
}
export async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const body = z
      .object({
        companyId: z.string().min(1).max(100),
        action: z.enum([
          'workflow.save',
          'workflow.preview',
          'workflow.publish',
          'policy.save',
          'policy.publish',
          'entitlement.adjust',
          'calendar.save',
          'rosterFeature.save',
          'leave.reassign.candidate',
        ]),
        data: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 128 * 1024))
        )
      );
    const context = await getContext(user.id, body.companyId);
    const ctx = [
      'leave.reassign.candidate',
      'workflow.save',
      'workflow.preview',
      'workflow.publish',
      'policy.save',
      'policy.publish',
      'calendar.save',
      'entitlement.adjust',
      'rosterFeature.save',
    ].includes(body.action)
      ? withLeaveHttpSession(
          context,
          await trustedNoticeSession(request, user.id)
        )
      : context;
    const result = await leaveManagementCommand(
      ctx,
      body.action,
      body.data,
      isolatedRosterIntegrationEnabled() &&
        request.headers.get('X-WorkPass-Leave-Format') === 'roster-v2'
    );
    if ('blockers' in result && Array.isArray(result.blockers))
      result.blockers = result.blockers.map((message: string) =>
        localizeHrError({ name: 'HrError', message }, hrRequestLocale(request))
      );
    return respData(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/leave-management')({
  server: { handlers: { GET, POST } },
});
