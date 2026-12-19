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
import { getContext } from '@/modules/hr/core';
import {
  cancelProjectSalaryRequest,
  checkProjectSalaryReceipt,
} from '@/modules/hr/project-cost/salary-allocation';
import { respData } from '@/lib/resp';

export async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    const sessionId = await trustedNoticeSession(request, user.id);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const input = z
      .object({
        companyId: z.string().min(1).max(100),
        requestKey: z.string().uuid(),
        recoveryVersion: z.literal(2).optional(),
        expectedSessionId: z.string().min(1).max(200).optional(),
        action: z.enum(['check', 'cancel']).optional(),
      })
      .strict()
      .parse(
        JSON.parse(new TextDecoder().decode(await limitedBody(request, 4096)))
      );
    if (input.recoveryVersion === 2 && input.expectedSessionId !== sessionId)
      throw new HttpError('Please sign in.', 401);
    if (input.action === 'cancel' && input.recoveryVersion !== 2)
      throw new HttpError('Recovery version 2 is required.', 400);
    const ctx = await getContext(user.id, input.companyId);
    const data =
      input.recoveryVersion === 2
        ? { requestKey: input.requestKey, recoveryVersion: 2 as const }
        : { requestKey: input.requestKey };
    const result =
      input.action === 'cancel'
        ? await cancelProjectSalaryRequest(ctx, data, sessionId)
        : await checkProjectSalaryReceipt(ctx, data, sessionId);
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

export const Route = createFileRoute('/api/hr/project-salary-receipt')({
  server: { handlers: { POST } },
});
