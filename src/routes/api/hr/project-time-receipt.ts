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
import { checkProjectTimeReceipt } from '@/modules/hr/project-cost/time-allocation';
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
      })
      .strict()
      .parse(
        JSON.parse(new TextDecoder().decode(await limitedBody(request, 4096)))
      );
    const result = await checkProjectTimeReceipt(
      await getContext(user.id, input.companyId),
      { requestKey: input.requestKey },
      sessionId
    );
    return respData(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/project-time-receipt')({
  server: { handlers: { POST } },
});
