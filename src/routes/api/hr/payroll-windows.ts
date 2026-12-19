import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { trustedNoticeSession } from '@/server/hr/notice-session';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import {
  getPayrollWindows,
  payrollWindowsCommand,
} from '@/modules/hr/payroll-windows';
import { respData } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request),
      params = Object.fromEntries(new URL(request.url).searchParams),
      ctx = await getContext(user.id, params.companyId ?? '');
    const sessionId =
      params.view === 'batchCandidates'
        ? await trustedNoticeSession(request, user.id)
        : undefined;
    return respData(await getPayrollWindows(ctx, params, sessionId), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return errorResponse(error, request);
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
          'preview',
          'draft.create',
          'draft.refresh',
          'approve',
          'void',
          'voidAndReopen',
          'publication.publish',
          'publication.withdraw',
          'acknowledge',
        ]),
        data: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 1024 * 1024))
        )
      );
    return respData(
      await payrollWindowsCommand(
        await getContext(user.id, body.companyId),
        body.action,
        body.data
      ),
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/payroll-windows')({
  server: { handlers: { GET, POST } },
});
