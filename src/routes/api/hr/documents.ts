import { createFileRoute } from '@tanstack/react-router';
import { downloadDocument, uploadDocument } from '@/server/hr/documents';
import { authenticatedUser, errorResponse, readForm } from '@/server/hr/http';

import { getContext } from '@/modules/hr/core';
import { respData } from '@/lib/resp';

async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    const form = await readForm(request);
    const ctx = await getContext(user.id, String(form.get('companyId') || ''));
    return respData(await uploadDocument(ctx, form));
  } catch (e) {
    return errorResponse(e, request);
  }
}
async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const p = new URL(request.url).searchParams;
    const ctx = await getContext(user.id, p.get('companyId') || '');
    return await downloadDocument(ctx, p.get('id') || '');
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/documents')({
  server: { handlers: { POST, GET } },
});
