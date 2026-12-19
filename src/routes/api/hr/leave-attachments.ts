import { createFileRoute } from '@tanstack/react-router';
import { authenticatedUser, errorResponse } from '@/server/hr/http';
import {
  downloadLeaveAttachment,
  listLeaveAttachments,
  readLeaveAttachmentForm,
  uploadLeaveAttachment,
} from '@/server/hr/leave-attachments';

import { getContext } from '@/modules/hr/core';
import { respData } from '@/lib/resp';

async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    const form = await readLeaveAttachmentForm(request);
    const ctx = await getContext(user.id, String(form.get('companyId') || ''));
    return respData(await uploadLeaveAttachment(ctx, form), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return errorResponse(error, request);
  }
}
async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const query = new URL(request.url).searchParams;
    const ctx = await getContext(user.id, query.get('companyId') || '');
    if (query.has('id'))
      return await downloadLeaveAttachment(ctx, query.get('id') || '');
    return respData(
      await listLeaveAttachments(ctx, query.get('requestId') || ''),
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/leave-attachments')({
  server: { handlers: { GET, POST } },
});
