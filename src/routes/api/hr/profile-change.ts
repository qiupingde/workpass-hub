import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { z } from 'zod';

import { getAuth } from '@/core/auth';
import { getContext } from '@/modules/hr/core';
import {
  listProfileChanges,
  ownContactProfile,
  ownOrganization,
  ownWorkHistory,
  recoverOwnProfileChange,
  reviewProfileChange,
  submitProfileChange,
} from '@/modules/hr/profile-change/service';
import { respData } from '@/lib/resp';

const headers = { 'Cache-Control': 'private, no-store' };
async function authenticatedSession(request: Request, write: boolean) {
  const user = await authenticatedUser(request, write);
  const auth = await (
    await getAuth()
  ).api.getSession({ headers: request.headers, method: 'GET' });
  if (!auth?.session?.id || auth.user?.id !== user.id)
    throw new HttpError('Please sign in.', 401);
  return { user, sessionId: auth.session.id };
}

export async function GET({ request }: { request: Request }) {
  try {
    const auth = await authenticatedSession(request, false);
    const input = z
      .object({
        companyId: z.string().min(1).max(100),
        scope: z.enum([
          'current',
          'mine',
          'pending',
          'all',
          'work-history',
          'organization',
        ]),
        id: z.string().min(1).max(100).optional(),
        limit: z.coerce.number().int().min(1).max(50).default(25),
        cursorAt: z.coerce.number().int().nonnegative().optional(),
        cursorId: z.string().min(1).max(100).optional(),
      })
      .strict()
      .refine(
        (v) => (v.cursorAt === undefined) === (v.cursorId === undefined),
        'Both cursor fields are required.'
      )
      .refine(
        (v) => !(v.id && v.cursorId),
        'A record lookup cannot use a cursor.'
      )
      .parse(Object.fromEntries(new URL(request.url).searchParams));
    const ctx = await getContext(auth.user.id, input.companyId);
    if (input.scope === 'current') {
      if (
        input.id !== undefined ||
        input.cursorAt !== undefined ||
        input.cursorId !== undefined
      )
        throw new HttpError('A cursor is not supported for this view.');
      return respData(await ownContactProfile(ctx, auth.sessionId), {
        headers,
      });
    }
    if (input.scope === 'organization') {
      if (
        input.id !== undefined ||
        input.cursorAt !== undefined ||
        input.cursorId !== undefined
      )
        throw new HttpError('A cursor is not supported for this view.');
      return respData(await ownOrganization(ctx, auth.sessionId), { headers });
    }
    if (input.scope === 'work-history') {
      if (input.id !== undefined)
        throw new HttpError('A record lookup is not supported for this view.');
      return respData(
        await ownWorkHistory(
          ctx,
          {
            limit: input.limit,
            ...(input.cursorAt !== undefined && input.cursorId !== undefined
              ? { cursor: { createdAt: input.cursorAt, id: input.cursorId } }
              : {}),
          },
          auth.sessionId
        ),
        { headers }
      );
    }
    return respData(
      await listProfileChanges(
        ctx,
        {
          scope: input.scope,
          limit: input.limit,
          ...(input.id ? { id: input.id } : {}),
          ...(input.cursorAt !== undefined && input.cursorId !== undefined
            ? { cursor: { createdAt: input.cursorAt, id: input.cursorId } }
            : {}),
        },
        auth.sessionId
      ),
      { headers }
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}
export async function POST({ request }: { request: Request }) {
  try {
    const auth = await authenticatedSession(request, true);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const body = z
      .object({
        companyId: z.string().min(1).max(100),
        action: z.enum(['submit', 'review', 'recover']),
        data: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 16 * 1024))
        )
      );
    const ctx = await getContext(auth.user.id, body.companyId);
    // An approval must bind to the exact details the reviewer retrieved.
    if (body.action === 'review' && body.data.decision === 'approve')
      z.string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(body.data.snapshotFingerprint);
    const result =
      body.action === 'submit'
        ? await submitProfileChange(ctx, body.data, auth.sessionId)
        : body.action === 'recover'
          ? await recoverOwnProfileChange(ctx, body.data, auth.sessionId)
          : await reviewProfileChange(ctx, body.data, auth.sessionId);
    return respData(result, { headers });
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/profile-change')({
  server: { handlers: { GET, POST } },
});
