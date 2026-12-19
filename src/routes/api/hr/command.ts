import { createHash } from 'node:crypto';
import { createFileRoute } from '@tanstack/react-router';
import { assertCanCreateCompany } from '@/server/hr/company-provisioning';
import { localizeHrPayload } from '@/server/hr/error-localization';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { z } from 'zod';

import { getAuth } from '@/core/auth';
import { coreCommand, createCompany, getContext } from '@/modules/hr/core';
import { onboardingCommand } from '@/modules/hr/onboarding';
import { operationsCommand } from '@/modules/hr/operations';
import {
  approvePaymentReviewCandidate,
  closePaymentReviewCandidate,
  createPaymentReviewCandidate,
  listPaymentReviewCandidate,
} from '@/modules/hr/operations/payment-review-candidate';
import {
  paymentReviewCandidateEnabled,
  savePaymentReviewModeCandidate,
} from '@/modules/hr/operations/payment-review-mode-candidate';
import { respData } from '@/lib/resp';

const commandSchema = z.object({
  companyId: z.string().max(100).optional(),
  action: z.string().min(1).max(80),
  data: z.record(z.string(), z.unknown()),
});
async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const body = commandSchema.parse(
      JSON.parse(
        new TextDecoder().decode(await limitedBody(request, 256 * 1024))
      )
    );
    if (body.action === 'company.create') {
      await assertCanCreateCompany(user.id);
      return respData(await createCompany(user.id, body.data));
    }
    const ctx = await getContext(user.id, body.companyId || '');
    if (body.action.startsWith('payment.review.')) {
      if (!paymentReviewCandidateEnabled())
        throw new HttpError('Not found.', 404);
      const expectedSession = request.headers.get('X-WorkPass-Session-Id');
      const actualSession = await (
        await getAuth()
      ).api.getSession({ headers: request.headers, method: 'GET' });
      if (
        !expectedSession ||
        !actualSession?.session?.id ||
        actualSession.user?.id !== user.id ||
        actualSession.session.id !== expectedSession
      )
        throw new HttpError('Please sign in.', 403);
      if (body.action !== 'payment.review.list') {
        const prefix =
          createHash('sha256')
            .update(actualSession.session.id)
            .digest('hex')
            .slice(0, 32) + '.';
        if (
          typeof body.data.idempotencyKey !== 'string' ||
          !body.data.idempotencyKey.startsWith(prefix)
        )
          throw new HttpError('Please sign in.', 403);
      }
      const result =
        body.action === 'payment.review.list'
          ? (z.object({}).strict().parse(body.data),
            await listPaymentReviewCandidate(ctx, actualSession.session.id))
          : body.action === 'payment.review.settings'
            ? await savePaymentReviewModeCandidate(
                ctx,
                body.data,
                actualSession.session.id
              )
            : body.action === 'payment.review.draft'
              ? await createPaymentReviewCandidate(
                  ctx,
                  body.data,
                  actualSession.session.id
                )
              : body.action === 'payment.review.approve'
                ? await approvePaymentReviewCandidate(
                    ctx,
                    body.data,
                    actualSession.session.id
                  )
                : body.action === 'payment.review.close'
                  ? await closePaymentReviewCandidate(
                      ctx,
                      body.data,
                      actualSession.session.id
                    )
                  : (() => {
                      throw new HttpError('Not found.', 404);
                    })();
      return respData(result, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    const result = body.action.startsWith('onboarding.')
      ? await onboardingCommand(ctx, body.action, body.data)
      : /^(time|advance|payroll|payment)\./.test(body.action)
        ? await operationsCommand(ctx, body.action, body.data)
        : await coreCommand(ctx, body.action, body.data);
    return respData(localizeHrPayload(result, request), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (e) {
    return errorResponse(e, request);
  }
}
export const Route = createFileRoute('/api/hr/command')({
  server: { handlers: { POST } },
});
