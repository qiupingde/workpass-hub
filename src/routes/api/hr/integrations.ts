import { createFileRoute } from '@tanstack/react-router';
import { authenticatedUser, errorResponse, HttpError } from '@/server/hr/http';

import { assertPermission, getContext } from '@/modules/hr/core';
import { respData } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  try {
    const u = await authenticatedUser(request);
    const ctx = await getContext(
      u.id,
      new URL(request.url).searchParams.get('companyId') || ''
    );
    assertPermission(ctx, 'person.read');
    return respData({
      version: 1,
      browserExtension: {
        enabled: false,
        planned: ['prepare_application', 'capture_receipt', 'capture_status'],
      },
      attendance: {
        enabled: false,
        sources: ['manual', 'mobile_gps', 'device', 'import'],
        rawEventsPath: '/api/hr/integrations',
      },
      officialStatus: {
        live: false,
        requires:
          'observedAt, source, applicationId, employer identity and user confirmation',
      },
    });
  } catch (e) {
    return errorResponse(e, request);
  }
}
async function POST({ request }: { request: Request }) {
  try {
    await authenticatedUser(request, true);
    throw new HttpError(
      'Integration ingestion is not enabled in this version.',
      501
    );
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/integrations')({
  server: { handlers: { GET, POST } },
});
