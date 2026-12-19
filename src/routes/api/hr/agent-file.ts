import { createFileRoute } from '@tanstack/react-router';
import { uploadAgentAttachment } from '@/server/hr/agent-attachments';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  readForm,
} from '@/server/hr/http';

import { getContext } from '@/modules/hr/core';
import { respData } from '@/lib/resp';

export const Route = createFileRoute('/api/hr/agent-file')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const user = await authenticatedUser(request, true),
            form = await readForm(request);
          const ctx = await getContext(
            user.id,
            String(form.get('companyId') || '')
          );
          if (form.getAll('file').length !== 1)
            throw new HttpError('Upload exactly one PDF.');
          const file = form.get('file');
          if (!file || typeof file === 'string')
            throw new HttpError('Select a file.');
          return respData(
            await uploadAgentAttachment(
              ctx,
              String(form.get('conversationId') || ''),
              file
            ),
            { headers: { 'Cache-Control': 'private, no-store' } }
          );
        } catch (error) {
          return errorResponse(error, request);
        }
      },
    },
  },
});
