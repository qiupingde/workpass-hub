import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import { getScheduling, scheduleCommand } from '@/modules/hr/scheduling';
import { respData } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request),
      query = Object.fromEntries(new URL(request.url).searchParams),
      ctx = await getContext(user.id, query.companyId ?? '');
    return respData(await getScheduling(ctx, query), {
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
          'shift.save',
          'shift.publish',
          'assignment.save',
          'assignment.replace',
          'assignment.cancel',
          'preview',
          'snapshot.save',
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
    return respData(await scheduleCommand(ctx, body.action, body.data), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/scheduling')({
  server: { handlers: { GET, POST } },
});
