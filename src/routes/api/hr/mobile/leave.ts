import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { trustedNoticeSession } from '@/server/hr/notice-session';
import { z } from 'zod';

import { AtomicGuardError } from '@/core/db/atomic';
import { assertPermission, getContext, HrError } from '@/modules/hr/core';
import {
  getLeaveRequests,
  leaveCommand,
  leaveListVisibilityGuard,
} from '@/modules/hr/leave';
import {
  guardLeaveHttpReplay,
  withLeaveHttpSession,
} from '@/modules/hr/leave-http-session';
import {
  approvalAvailabilityVersionGuard,
  ownApprovalAvailability,
} from '@/modules/hr/leave-management/approval-availability';
import { isolatedLeaveReassignmentEnabled } from '@/modules/hr/leave-management/reassignment-gate';
import { candidateReassignmentInbox } from '@/modules/hr/leave-management/reassignment-inbox-candidate';
import { isolatedRosterIntegrationEnabled } from '@/modules/hr/leave-management/roster-integration-gate';
import { respData } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    const account = await authenticatedUser(request);
    const sessionId = await trustedNoticeSession(request, account.id);
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const ctx = withLeaveHttpSession(
      await getContext(account.id, params.companyId || ''),
      sessionId
    );
    if (params.view === 'withdrawal-recovery-capability') {
      z.object({
        companyId: z.string().min(1).max(100),
        view: z.literal('withdrawal-recovery-capability'),
      })
        .strict()
        .parse(params);
      assertPermission(ctx, 'self.read');
      assertPermission(ctx, 'self.clock');
      if (!ctx.personId)
        throw new HrError('Your account is not linked to an employee.', 403);
      await guardLeaveHttpReplay(ctx);
      return respData(
        {
          withdrawalRecoveryVersion: 1,
          companyId: ctx.companyId,
          userId: ctx.userId,
          personId: ctx.personId,
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    if (params.view === 'approval-availability') {
      const query = z
        .object({
          companyId: z.string().min(1).max(100),
          view: z.literal('approval-availability'),
          requestId: z.string().min(1).max(100),
          version: z.coerce.number().int().positive().safe(),
        })
        .strict()
        .parse(params);
      const result = await ownApprovalAvailability(
        ctx,
        query.requestId,
        query.version
      );
      await guardLeaveHttpReplay(
        ctx,
        approvalAvailabilityVersionGuard(ctx, query.requestId, query.version)
      );
      return respData(result, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    if (params.view === 'reassignment-candidate') {
      if (
        request.headers.get('X-WorkPass-Leave-Reassignment') !== 'v1' ||
        !isolatedLeaveReassignmentEnabled()
      )
        throw new HrError('Leave reassignment is not available.', 404);
      const result = await candidateReassignmentInbox(ctx, params);
      await guardLeaveHttpReplay(ctx);
      return respData(result, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    const result = await getLeaveRequests(
      ctx,
      params,
      isolatedRosterIntegrationEnabled() &&
        request.headers.get('X-WorkPass-Leave-Format') === 'roster-v2'
    );
    await guardLeaveHttpReplay(
      ctx,
      leaveListVisibilityGuard(ctx, params, result)
    );
    return respData(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    if (
      error instanceof AtomicGuardError &&
      error.message === 'Please sign in.'
    )
      return errorResponse(new HttpError('Please sign in.', 401), request);
    return errorResponse(error, request);
  }
}
export async function POST({ request }: { request: Request }) {
  try {
    const account = await authenticatedUser(request, true);
    const sessionId = await trustedNoticeSession(request, account.id);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const body = z
      .object({
        companyId: z.string().min(1).max(100),
        action: z.enum(['submit', 'review', 'cancel']),
        data: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(
        JSON.parse(new TextDecoder().decode(await limitedBody(request, 16000)))
      );
    const ctx = withLeaveHttpSession(
      await getContext(account.id, body.companyId),
      sessionId
    );
    const reassignment = request.headers.get('X-WorkPass-Leave-Reassignment');
    if (
      reassignment &&
      (reassignment !== 'v1' || !isolatedLeaveReassignmentEnabled())
    )
      throw new HrError('Leave reassignment is not available.', 404);
    return respData(
      await leaveCommand(
        ctx,
        body.action,
        body.data,
        isolatedRosterIntegrationEnabled() &&
          request.headers.get('X-WorkPass-Leave-Format') === 'roster-v2',
        reassignment === 'v1'
      ),
      {
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  } catch (error) {
    if (
      error instanceof AtomicGuardError &&
      error.message === 'Please sign in.'
    )
      return errorResponse(new HttpError('Please sign in.', 401), request);
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/mobile/leave')({
  server: { handlers: { GET, POST } },
});
