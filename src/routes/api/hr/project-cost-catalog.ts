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
  listProjectCostCatalog,
  saveProjectCostCatalog,
} from '@/modules/hr/project-cost/catalog';
import { respData } from '@/lib/resp';

const headers = { 'Cache-Control': 'private, no-store' };
export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const sessionId = await trustedNoticeSession(request, user.id);
    const q = z
      .object({
        companyId: z.string().min(1).max(100),
        kind: z.enum(['project', 'group', 'link', 'job']),
        parentId: z.string().min(1).max(100).optional(),
        after: z.string().min(1).max(100).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .strict()
      .parse(Object.fromEntries(new URL(request.url).searchParams));
    const { companyId, ...filter } = q;
    return respData(
      await listProjectCostCatalog(
        await getContext(user.id, companyId),
        filter,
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
    const body = z
      .object({ companyId: z.string().min(1).max(100), data: z.unknown() })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 16 * 1024))
        )
      );
    return respData(
      await saveProjectCostCatalog(
        await getContext(user.id, body.companyId),
        body.data,
        sessionId
      ),
      { headers }
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/project-cost-catalog')({
  server: { handlers: { GET, POST } },
});
