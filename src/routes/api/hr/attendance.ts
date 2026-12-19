import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import {
  noticeSessionGuard,
  trustedNoticeSession,
} from '@/server/hr/notice-session';
import { z } from 'zod';

import { atomic, AtomicGuardError } from '@/core/db/atomic';
import { attendanceCommand, getAttendance } from '@/modules/hr/attendance';
import {
  attendanceDiscoveryGuard,
  discoverAttendanceSitesWithProof,
} from '@/modules/hr/attendance/site-access';
import { getContext, HrError, permissionGuard } from '@/modules/hr/core';
import { respData } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request),
      query = Object.fromEntries(new URL(request.url).searchParams),
      ctx = await getContext(user.id, query.companyId ?? '');
    const sessionId = ['face-policy', 'site-access'].includes(
      String(query.view)
    )
      ? await trustedNoticeSession(request, user.id)
      : undefined;
    return respData(await getAttendance(ctx, query, sessionId), {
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
          'face-policy.save',
          'site-access.save',
          'sites.discover',
          'event.record',
          'event.sync',
          'fence.save',
          'fence.publish',
          'correction.submit',
          'correction.review',
          'correction.cancel',
          'placeholder.create',
          'placeholder.cancel',
          'calculation.preview',
          'calculation.save',
          'drafts.create',
        ]),
        data: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 128 * 1024))
        )
      );
    const ctx = await getContext(user.id, body.companyId);
    // Discovery discloses site details; recheck session, membership and the
    // returned site's authorization together at the response boundary.
    if (body.action === 'sites.discover') {
      const sessionId = await trustedNoticeSession(request, user.id);
      const { discovery: result, proof } =
        await discoverAttendanceSitesWithProof(ctx, body.data);
      try {
        await atomic(() => [
          permissionGuard(ctx),
          noticeSessionGuard(ctx, sessionId),
          attendanceDiscoveryGuard(ctx, result, proof),
        ]);
      } catch (error) {
        // Several guards share the same company anchor; SQLite/D1 constraint
        // errors cannot reliably identify which predicate failed.
        if (error instanceof AtomicGuardError)
          throw new HrError('Record changed. Refresh and try again.', 409);
        throw error;
      }
      return respData(result, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    const sessionId = ['face-policy.save', 'site-access.save'].includes(
      body.action
    )
      ? await trustedNoticeSession(request, user.id)
      : undefined;
    const result = await attendanceCommand(
      ctx,
      body.action,
      body.data,
      sessionId
    );
    return respData(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/attendance')({
  server: { handlers: { GET, POST } },
});
