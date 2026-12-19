import { createFileRoute } from '@tanstack/react-router';
import { authenticatedUser, errorResponse } from '@/server/hr/http';
import { trustedNoticeSession } from '@/server/hr/notice-session';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import { readProjectTimeQuantities } from '@/modules/hr/project-cost/time-allocation';
import { respData } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const sessionId = await trustedNoticeSession(request, user.id);
    const query = z
      .object({
        companyId: z.string().min(1).max(100),
        startOn: z.string(),
        endOn: z.string(),
        employeeSearch: z.string().trim().max(100).optional(),
        siteSearch: z.string().trim().max(100).optional(),
      })
      .strict()
      .parse(Object.fromEntries(new URL(request.url).searchParams));
    return respData(
      await readProjectTimeQuantities(
        await getContext(user.id, query.companyId),
        {
          startOn: query.startOn,
          endOn: query.endOn,
          employeeSearch: query.employeeSearch,
          siteSearch: query.siteSearch,
        },
        sessionId
      ),
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}

export const Route = createFileRoute('/api/hr/project-time-quantities')({
  server: { handlers: { GET } },
});
