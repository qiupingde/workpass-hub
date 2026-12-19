import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import {
  getWorkQuantities,
  workQuantityCommand,
} from '@/modules/hr/work-quantities';
import { respData } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request),
      params = Object.fromEntries(new URL(request.url).searchParams),
      ctx = await getContext(user.id, params.companyId ?? '');
    return respData(await getWorkQuantities(ctx, params), {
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
          'policy.test',
          'adjustmentPolicy.save',
          'adjustmentPolicy.publish',
          'adjustmentPolicy.deactivate',
          'allowancePolicy.save',
          'allowancePolicy.publish',
          'allowancePolicy.deactivate',
          'preview',
          'statement.create',
          'statement.confirm',
          'statement.cancel',
          'statement.replace',
        ]),
        data: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 1024 * 1024))
        )
      );
    const ctx = await getContext(user.id, body.companyId);
    return respData(await workQuantityCommand(ctx, body.action, body.data), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/work-quantities')({
  server: { handlers: { GET, POST } },
});
