import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import { getWorkLimits, workLimitCommand } from '@/modules/hr/work-limits';
import { respData } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request),
      params = Object.fromEntries(new URL(request.url).searchParams),
      ctx = await getContext(user.id, params.companyId ?? '');
    return respData(await getWorkLimits(ctx, params), {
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
          'policy.save',
          'policy.publish',
          'policy.deactivate',
          'preview',
          'evaluation.create',
          'exception.request',
          'exception.review',
          'exception.cancel',
        ]),
        data: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 256 * 1024))
        )
      );
    const ctx = await getContext(user.id, body.companyId);
    return respData(await workLimitCommand(ctx, body.action, body.data), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/work-limits')({
  server: { handlers: { GET, POST } },
});
