import { createFileRoute } from '@tanstack/react-router';
import { claimErrorResponse } from '@/server/hr/claim-error-response';
import { authenticatedUser, limitedBody } from '@/server/hr/http';

import { claimAuthority } from '@/modules/hr/claims/authority';
import { ClaimService } from '@/modules/hr/claims/service';
import { ClaimError } from '@/modules/hr/claims/types';
import { getContext } from '@/modules/hr/core';
import { respData } from '@/lib/resp';

const headers = { 'Cache-Control': 'private, no-store' };
export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const q = new URL(request.url).searchParams;
    const ctx = await getContext(user.id, q.get('companyId') || '');
    const actor = { companyId: ctx.companyId, userId: ctx.userId };
    const service = new ClaimService(claimAuthority(ctx));
    const locale = q.get('locale') || undefined;
    let result: unknown;
    switch (q.get('view')) {
      case 'configuration':
        result = await service.configuration(actor, { locale });
        break;
      case 'own':
      case 'review':
      case 'finance':
        result = await service.list(actor, { view: q.get('view'), locale });
        break;
      case 'finance-page': {
        const cursorAt = q.get('cursorAt');
        const cursorId = q.get('cursorId');
        if (
          (cursorAt === null) !== (cursorId === null) ||
          (cursorAt !== null && !/^\d+$/.test(cursorAt))
        )
          throw new ClaimError('INVALID_REQUEST', 400);
        result = await service.financePage(actor, {
          locale,
          ...(cursorAt !== null && cursorId !== null
            ? { cursor: { createdAt: Number(cursorAt), id: cursorId } }
            : {}),
        });
        break;
      }
      case 'own-page': {
        const cursorAt = q.get('cursorAt');
        const cursorId = q.get('cursorId');
        if (
          (cursorAt === null) !== (cursorId === null) ||
          (cursorAt !== null && !/^\d+$/.test(cursorAt))
        )
          throw new ClaimError('INVALID_REQUEST', 400);
        result = await service.ownPage(actor, {
          locale,
          ...(cursorAt !== null && cursorId !== null
            ? { cursor: { createdAt: Number(cursorAt), id: cursorId } }
            : {}),
        });
        break;
      }
      case 'pending-page': {
        const cursorAt = q.get('cursorAt');
        const cursorId = q.get('cursorId');
        if (
          (cursorAt === null) !== (cursorId === null) ||
          (cursorAt !== null && !/^\d+$/.test(cursorAt))
        )
          throw new ClaimError('INVALID_REQUEST', 400);
        result = await service.pendingPage(actor, {
          locale,
          ...(cursorAt !== null && cursorId !== null
            ? { cursor: { createdAt: Number(cursorAt), id: cursorId } }
            : {}),
        });
        break;
      }
      case 'payroll-pending': {
        const cursorAt = q.get('cursorAt');
        const cursorId = q.get('cursorId');
        if (
          (cursorAt === null) !== (cursorId === null) ||
          (cursorAt !== null && !/^\d+$/.test(cursorAt))
        )
          throw new ClaimError('INVALID_REQUEST', 400);
        result = await service.payrollPending(actor, {
          personId: q.get('personId'),
          startMonth: q.get('startMonth'),
          endMonth: q.get('endMonth'),
          locale,
          ...(cursorAt !== null && cursorId !== null
            ? { cursor: { createdAt: Number(cursorAt), id: cursorId } }
            : {}),
        });
        break;
      }
      case 'detail':
        result = await service.detail(actor, q.get('id') || '', locale);
        break;
      case 'duplicates':
        result = await service.duplicateSignals(actor, q.get('id') || '');
        break;
      case 'expense-payments':
        result = await service.expensePaymentFacts(actor, q.get('id') || '');
        break;
      case 'eligibility':
        result = await service.eligibility(actor, {
          personId: q.get('personId'),
          category: q.get('category'),
          occurredOn: q.get('occurredOn'),
          locale,
        });
        break;
      default:
        throw new ClaimError('INVALID_ACTION');
    }
    return respData(result, { headers });
  } catch (error) {
    return claimErrorResponse(error, request);
  }
}
export async function POST({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request, true);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new ClaimError('INVALID_CONTENT_TYPE');
    const body = JSON.parse(
      new TextDecoder().decode(await limitedBody(request, 65536))
    );
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      typeof body.companyId !== 'string' ||
      typeof body.action !== 'string' ||
      !body.input ||
      typeof body.input !== 'object'
    )
      throw new ClaimError('INVALID_REQUEST');
    const ctx = await getContext(user.id, body.companyId);
    const actor = { companyId: ctx.companyId, userId: ctx.userId };
    const service = new ClaimService(claimAuthority(ctx));
    let result: unknown;
    switch (body.action) {
      case 'policy.publish':
        result = await service.publishPolicy(actor, body.input);
        break;
      case 'draft.create':
        result = await service.create(actor, body.input);
        break;
      case 'draft.edit':
        result = await service.edit(actor, body.input);
        break;
      case 'draft.discard':
        result = await service.discardDraft(actor, body.input);
        break;
      case 'draft.refresh':
        result = await service.refreshPolicy(actor, body.input);
        break;
      case 'attachment.add':
        result = await service.addAttachment(actor, body.input);
        break;
      case 'attachment.remove':
        result = await service.removeAttachment(actor, body.input);
        break;
      case 'attachment.discardUpload':
        result = await service.discardUpload(actor, body.input);
        break;
      case 'submit':
        result = await service.submit(actor, body.input);
        break;
      case 'decide':
        result = await service.decide(actor, body.input);
        break;
      case 'payment.expense.record':
        result = await service.recordExpensePayment(actor, body.input);
        break;
      case 'payment.expense.void':
        result = await service.voidExpensePayment(actor, body.input);
        break;
      case 'void':
        result = await service.voidUnpaidApproval(actor, body.input);
        break;
      default:
        throw new ClaimError('INVALID_ACTION');
    }
    return respData(result, { headers });
  } catch (error) {
    return claimErrorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/claims')({
  server: { handlers: { GET, POST } },
});
