import { createFileRoute } from '@tanstack/react-router';
import {
  downloadAttendanceAttachment,
  readAttendanceForm,
  uploadAttendanceAttachment,
} from '@/server/hr/attendance-files';
import { authenticatedUser, errorResponse } from '@/server/hr/http';

import { getContext } from '@/modules/hr/core';
import { respData } from '@/lib/resp';

async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    const form = await readAttendanceForm(request);
    const ctx = await getContext(user.id, String(form.get('companyId') || ''));
    return respData(await uploadAttendanceAttachment(ctx, form), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return errorResponse(error, request);
  }
}

async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const params = new URL(request.url).searchParams;
    const ctx = await getContext(user.id, params.get('companyId') || '');
    return await downloadAttendanceAttachment(ctx, params.get('id') || '');
  } catch (error) {
    return errorResponse(error, request);
  }
}

export const Route = createFileRoute('/api/hr/attendance-files')({
  server: { handlers: { GET, POST } },
});
