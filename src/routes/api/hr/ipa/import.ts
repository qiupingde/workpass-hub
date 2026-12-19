import { createFileRoute } from '@tanstack/react-router';
import { authenticatedUser, errorResponse, readForm } from '@/server/hr/http';
import { importIpa } from '@/server/hr/ipa-import';

import { getContext } from '@/modules/hr/core';
import { respData } from '@/lib/resp';

async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    const form = await readForm(request);
    const ctx = await getContext(user.id, String(form.get('companyId') || ''));
    return respData(await importIpa(ctx, form), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/ipa/import')({
  server: { handlers: { POST } },
});
