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
  readProjectTimeAllocation,
  saveProjectTimeAllocation,
} from '@/modules/hr/project-cost/time-allocation';
import { respData } from '@/lib/resp';

const headers = { 'Cache-Control': 'private, no-store' };
export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const sessionId = await trustedNoticeSession(request, user.id);
    const q = z
      .object({
        companyId: z.string().min(1).max(100),
        timesheetId: z.string().min(1).max(100),
      })
      .strict()
      .parse(Object.fromEntries(new URL(request.url).searchParams));
    return respData(
      await readProjectTimeAllocation(
        await getContext(user.id, q.companyId),
        {
          timesheetId: q.timesheetId,
        },
        sessionId
      ),
      { headers }
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}
export async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    const sessionId = await trustedNoticeSession(request, user.id);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const p = z
      .object({ companyId: z.string().min(1).max(100), data: z.unknown() })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 16 * 1024))
        )
      );
    return respData(
      await saveProjectTimeAllocation(
        await getContext(user.id, p.companyId),
        p.data,
        sessionId
      ),
      { headers }
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/project-time-allocation')({
  server: { handlers: { GET, POST } },
});
