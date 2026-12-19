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
  decideFamilyCorrectionCandidate,
  listFamilyCorrectionsCandidate,
  readFamilyCorrectionCandidate,
  recoverFamilyCorrectionCandidate,
  submitFamilyCorrectionCandidate,
} from '@/modules/hr/family/correction-candidate';
import { respData } from '@/lib/resp';

// This is an isolated integration-test gate, not a production feature flag.
function requireTestGate() {
  if (
    process.env.NODE_ENV !== 'test' ||
    process.env.HR_FAMILY_CORRECTION_TEST_GATE !== '1'
  )
    throw new HttpError('Not found.', 404);
}
const headers = { 'Cache-Control': 'private, no-store' };
const id = z.string().min(1).max(100);

export async function GET({ request }: { request: Request }) {
  try {
    requireTestGate();
    const user = await authenticatedUser(request);
    const sessionId = await trustedNoticeSession(request, user.id);
    const input = z
      .object({
        companyId: id,
        mode: z.enum(['self', 'review']),
        view: z.enum(['list', 'detail', 'capability', 'write-capability']),
        id: id.optional(),
        status: z.enum(['pending', 'closed']).optional(),
        limit: z.coerce.number().int().min(1).max(25).default(20),
        cursorAt: z.coerce.number().int().nonnegative().safe().optional(),
        cursorId: id.optional(),
      })
      .strict()
      .refine((v) => (v.cursorAt === undefined) === (v.cursorId === undefined))
      .parse(Object.fromEntries(new URL(request.url).searchParams));
    const ctx = await getContext(user.id, input.companyId);
    if (input.view === 'capability' || input.view === 'write-capability') {
      if (
        input.mode !== 'self' ||
        input.id ||
        input.status ||
        input.cursorId ||
        new URL(request.url).searchParams.has('limit')
      )
        throw new HttpError('Invalid request.');
      // Reuse the self-list authorization, tenant, policy and session guards.
      // Do not expose any correction records in the capability response.
      await listFamilyCorrectionsCandidate(
        ctx,
        { limit: 1 },
        'self',
        sessionId
      );
      return respData(
        {
          version: 1,
          companyId: ctx.companyId,
          userId: ctx.userId,
          personId: ctx.personId,
        },
        { headers }
      );
    }
    if (input.view === 'detail') {
      if (
        !input.id ||
        input.status ||
        input.cursorId ||
        new URL(request.url).searchParams.has('limit')
      )
        throw new HttpError('Invalid request.');
      return respData(
        await readFamilyCorrectionCandidate(
          ctx,
          { id: input.id },
          input.mode,
          sessionId
        ),
        { headers }
      );
    }
    if (input.id) throw new HttpError('Invalid request.');
    return respData(
      await listFamilyCorrectionsCandidate(
        ctx,
        {
          limit: input.limit,
          ...(input.status ? { status: input.status } : {}),
          ...(input.cursorId !== undefined
            ? { cursor: { createdAt: input.cursorAt, id: input.cursorId } }
            : {}),
        },
        input.mode,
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
    requireTestGate();
    const user = await authenticatedUser(request, true);
    const sessionId = await trustedNoticeSession(request, user.id);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const input = z
      .object({
        companyId: id,
        action: z.enum(['submit', 'decide', 'recover']),
        data: z.unknown(),
      })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 16 * 1024))
        )
      );
    const ctx = await getContext(user.id, input.companyId);
    const result =
      input.action === 'recover'
        ? await recoverFamilyCorrectionCandidate(ctx, input.data, sessionId)
        : input.action === 'submit'
          ? await submitFamilyCorrectionCandidate(ctx, input.data, sessionId)
          : await decideFamilyCorrectionCandidate(ctx, input.data, sessionId);
    return respData(result, { headers });
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/family-correction-candidate')({
  server: { handlers: { GET, POST } },
});
