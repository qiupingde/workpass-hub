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
import { trustedNoticeSession } from '@/server/hr/notice-session';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import { getTimeBatches, timeBatchCommand } from '@/modules/hr/time-batches';
import { respData } from '@/lib/resp';

function localized(value: unknown, request: Request): unknown {
  if (Array.isArray(value)) return value.map((v) => localized(v, request));
  if (!value || typeof value !== 'object') return value;
  const row = value as Record<string, unknown>,
    out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row))
    out[k] =
      k === 'issues' && Array.isArray(v)
        ? v.map((i) => ({
            ...i,
            message: localizeHrError(
              new Error(String(i.message)),
              hrRequestLocale(request)
            ),
          }))
        : localized(v, request);
  return out;
}
export async function GET({ request }: { request: Request }) {
  try {
    const u = await authenticatedUser(request),
      sessionId = await trustedNoticeSession(request, u.id),
      params = Object.fromEntries(new URL(request.url).searchParams),
      ctx = await getContext(u.id, params.companyId ?? '');
    return respData(
      localized(await getTimeBatches(ctx, params, sessionId), request),
      {
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  } catch (e) {
    return errorResponse(e, request);
  }
}
export async function POST({ request }: { request: Request }) {
  try {
    const u = await authenticatedUser(request, true);
    const sessionId = await trustedNoticeSession(request, u.id);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const body = z
        .object({
          companyId: z.string().min(1).max(100),
          action: z.enum([
            'batch.create',
            'batch.update',
            'batch.preview',
            'unit.save',
            'unit.submit',
            'unit.refresh',
            'batch.cancel',
          ]),
          data: z.record(z.string(), z.unknown()),
        })
        .strict()
        .parse(
          JSON.parse(
            new TextDecoder().decode(await limitedBody(request, 256 * 1024))
          )
        ),
      ctx = await getContext(u.id, body.companyId);
    return respData(
      localized(
        await timeBatchCommand(ctx, body.action, body.data, sessionId),
        request
      ),
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/time-batches')({
  server: { handlers: { GET, POST } },
});
