import { createFileRoute } from '@tanstack/react-router';
import { authenticatedUser, errorResponse } from '@/server/hr/http';

import { readAdvanceApproval } from '@/modules/hr/advance-approval-read';
import { getContext } from '@/modules/hr/core';
import { respData } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const query = new URL(request.url).searchParams;
    const ctx = await getContext(user.id, query.get('companyId') ?? '');
    return respData(
      await readAdvanceApproval(ctx, query.get('advanceId') ?? ''),
      {
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/advance-approval')({
  server: { handlers: { GET } },
});
