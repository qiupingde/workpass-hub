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
  guardFaceHttpReplay,
  withFaceHttpSession,
} from '@/modules/hr/face/http-session';
import {
  faceCommand,
  getFacePerson,
  getFaceWorkspace,
} from '@/modules/hr/face/service';
import { respData } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const sessionId = await trustedNoticeSession(request, user.id);
    const search = new URL(request.url).searchParams;
    const ctx = withFaceHttpSession(
      await getContext(user.id, search.get('companyId') || ''),
      sessionId
    );
    const result =
      search.get('view') === 'person'
        ? await getFacePerson(ctx, search.get('personId') || '')
        : await getFaceWorkspace(
            ctx,
            search.get('view') === 'admin',
            Object.fromEntries(search)
          );
    await guardFaceHttpReplay(ctx);
    return respData(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (e) {
    if (e instanceof AtomicGuardError && e.message === 'Please sign in.')
      return errorResponse(new HttpError('Please sign in.', 401), request);
    return errorResponse(e, request);
  }
}

async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    const sessionId = await trustedNoticeSession(request, user.id);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const body = z
      .object({
        companyId: z.string().min(1).max(100),
        action: z.string().max(30),
      })
      .passthrough()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 750_000))
        )
      );
    const ctx = withFaceHttpSession(
      await getContext(user.id, body.companyId),
      sessionId
    );
    return respData(await faceCommand(ctx, body.action, body), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (e) {
    if (e instanceof AtomicGuardError && e.message === 'Please sign in.')
      return errorResponse(new HttpError('Please sign in.', 401), request);
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/face')({
  server: { handlers: { GET, POST } },
});
