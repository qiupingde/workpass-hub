import { createFileRoute } from '@tanstack/react-router';
import { localizeHrPayload } from '@/server/hr/error-localization';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  readForm,
} from '@/server/hr/http';
import {
  downloadOnboardingFile,
  reclassifyOnboardingFile,
  stageOnboardingFile,
} from '@/server/hr/onboarding-files';

import { getContext } from '@/modules/hr/core';
import { onboardingCommand } from '@/modules/hr/onboarding';
import { respData } from '@/lib/resp';

export const Route = createFileRoute('/api/hr/onboarding-file')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const user = await authenticatedUser(request, true);
          const form = await readForm(request);
          const ctx = await getContext(
            user.id,
            String(form.get('companyId') || '')
          );
          const file = form.has('file')
            ? await stageOnboardingFile(ctx, form)
            : await reclassifyOnboardingFile(ctx, form);
          const draft = await onboardingCommand(ctx, 'onboarding.get', {
            id: file.draftId,
          });
          return respData(localizeHrPayload({ draft, file }, request), {
            headers: { 'Cache-Control': 'no-store' },
          });
        } catch (e) {
          return errorResponse(e, request);
        }
      },
      GET: async ({ request }) => {
        try {
          const user = await authenticatedUser(request);
          const p = new URL(request.url).searchParams;
          const ctx = await getContext(user.id, p.get('companyId') || '');
          const slot = p.get('slot');
          if (slot && !['primary', 'secondary'].includes(slot))
            throw new HttpError('Invalid source slot');
          return await downloadOnboardingFile(
            ctx,
            p.get('draftId') || '',
            slot === 'secondary' ? 'secondary' : 'primary'
          );
        } catch (e) {
          return errorResponse(e, request);
        }
      },
    },
  },
});
