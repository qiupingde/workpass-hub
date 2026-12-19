import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import {
  getPayrollAdjustments,
  payrollAdjustmentCommand,
} from '@/modules/hr/payroll-adjustments';
import { respData } from '@/lib/resp';

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request),
      params = Object.fromEntries(new URL(request.url).searchParams),
      ctx = await getContext(user.id, params.companyId ?? '');
    return respData(await getPayrollAdjustments(ctx, params), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (e) {
    return errorResponse(e, request);
  }
}
export async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const body = z
      .object({
        companyId: z.string().min(1).max(100),
        action: z.enum([
          'preview',
          'leaveSource.preview',
          'leaveSource.draft.create',
          'leaveSource.draft.cancel',
          'leaveSource.approve',
          'leaveSource.month.propose',
          'leaveSource.monthRevocation.propose',
          'leaveSource.monthRevocation.approve',
          'leaveSource.monthRevocation.cancel',
          'leaveSource.month.approve',
          'leaveSource.month.cancel',
          'leaveSource.publication.publish',
          'leaveSource.publication.withdraw',
          'leaveSource.detail',
          'leaveSource.list',
          'draft.create',
          'draft.refresh',
          'approve',
          'cancel',
          'publication.publish',
          'publication.withdraw',
          'financialSnapshot.publish',
          'acknowledge',
          'cashReturn.create',
          'cashReturn.reverse',
          'cashReturn.source.create',
          'cashReturn.source.reverse',
        ]),
        data: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 1024 * 1024))
        )
      );
    return respData(
      await payrollAdjustmentCommand(
        await getContext(user.id, body.companyId),
        body.action,
        body.data
      ),
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/payroll-adjustments')({
  server: { handlers: { GET, POST } },
});
