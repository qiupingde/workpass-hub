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
  changeFamilyMember,
  getFamilyPolicy,
  listFamilyMembers,
  ownFamilyMembers,
  saveFamilyPolicy,
} from '@/modules/hr/family/service';
import { respData } from '@/lib/resp';

const headers = { 'Cache-Control': 'private, no-store' };
async function identity(request: Request, write: boolean) {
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
    const auth = await identity(request, false);
    const input = z
      .object({
        companyId: z.string().min(1).max(100),
        view: z.enum(['policy', 'list', 'mine']),
        personId: z.string().min(1).max(100).optional(),
        status: z.enum(['active', 'archived']).optional(),
        limit: z.coerce.number().int().min(1).max(50).default(25),
        cursorAt: z.coerce.number().int().nonnegative().optional(),
        cursorId: z.string().min(1).max(100).optional(),
      })
      .strict()
      .refine((v) => (v.cursorAt === undefined) === (v.cursorId === undefined))
      .parse(Object.fromEntries(new URL(request.url).searchParams));
    const ctx = await getContext(auth.user.id, input.companyId);
    if (input.view === 'mine') {
      if (input.personId || input.status)
        throw new HttpError('Invalid family request.');
      return respData(
        await ownFamilyMembers(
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
    if (input.view === 'policy') {
      if (input.personId || input.status || input.cursorAt !== undefined)
        throw new HttpError('Invalid family settings request.');
      return respData(await getFamilyPolicy(ctx, auth.sessionId), { headers });
    }
    if (!input.personId) throw new HttpError('A person is required.');
    return respData(
      await listFamilyMembers(
        ctx,
        {
          personId: input.personId,
          status: input.status ?? 'active',
          limit: input.limit,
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
    const auth = await identity(request, true);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const input = z
      .object({
        companyId: z.string().min(1).max(100),
        action: z.enum([
          'policy.save',
          'member.save',
          'member.archive',
          'member.restore',
        ]),
        data: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 16 * 1024))
        )
      );
    const ctx = await getContext(auth.user.id, input.companyId);
    const result =
      input.action === 'policy.save'
        ? await saveFamilyPolicy(ctx, input.data, auth.sessionId)
        : await changeFamilyMember(
            ctx,
            input.action === 'member.save'
              ? 'save'
              : input.action === 'member.restore'
                ? 'restore'
                : 'archive',
            input.data,
            auth.sessionId
          );
    return respData(result, { headers });
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/family')({
  server: { handlers: { GET, POST } },
});
