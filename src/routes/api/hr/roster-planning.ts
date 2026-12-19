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
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import {
  getRosterPlanning,
  rosterPlanningCommand,
} from '@/modules/hr/roster-planning';
import { respData } from '@/lib/resp';

function localized(value: unknown, request: Request): unknown {
  if (Array.isArray(value)) return value.map((v) => localized(v, request));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      k === 'message' && typeof v === 'string'
        ? localizeHrError(new Error(v), hrRequestLocale(request))
        : localized(v, request),
    ])
  );
}
export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request),
      query = Object.fromEntries(new URL(request.url).searchParams),
      ctx = await getContext(user.id, query.companyId ?? '');
    return respData(localized(await getRosterPlanning(ctx, query), request), {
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
          action: z.string().min(1).max(60),
          data: z.record(z.string(), z.unknown()),
        })
        .strict()
        .parse(
          JSON.parse(
            new TextDecoder().decode(await limitedBody(request, 256 * 1024))
          )
        ),
      ctx = await getContext(user.id, body.companyId);
    return respData(
      localized(
        await rosterPlanningCommand(ctx, body.action, body.data),
        request
      ),
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/roster-planning')({
  server: { handlers: { GET, POST } },
});
