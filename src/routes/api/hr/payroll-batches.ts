import { createFileRoute } from '@tanstack/react-router';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { trustedNoticeSession } from '@/server/hr/notice-session';
import { z } from 'zod';

import { getContext } from '@/modules/hr/core';
import {
  cancelStagedPayrollBatch,
  createStagedPayrollBatch,
  getStagedPayrollBatch,
  listStagedPayrollBatches,
  previewStagedPayrollBatchItem,
  saveStagedPayrollBatchItem,
  verifyBatchSession,
} from '@/modules/hr/payroll-windows/batch-staged';
import { respData } from '@/lib/resp';

const responseOptions = { headers: { 'Cache-Control': 'private, no-store' } };

export async function GET({ request }: { request: Request }) {
  try {
    const user = await authenticatedUser(request);
    const query = z
      .object({
        companyId: z.string().min(1).max(100),
        id: z.string().min(1).max(100).optional(),
        limit: z.coerce.number().int().min(1).max(50).optional(),
        cursorCreatedAt: z.coerce.number().int().nonnegative().optional(),
        cursorId: z.string().min(1).max(100).optional(),
      })
      .strict()
      .parse(Object.fromEntries(new URL(request.url).searchParams));
    if (
      (query.cursorCreatedAt === undefined) !==
        (query.cursorId === undefined) ||
      (query.id && (query.limit !== undefined || query.cursorId !== undefined))
    )
      throw new HttpError('Invalid batch query.');
    const ctx = await getContext(user.id, query.companyId);
    const sessionId = await trustedNoticeSession(request, user.id);
    const result = query.id
      ? await getStagedPayrollBatch(ctx, query.id, {
          isolateReceiptIssues:
            request.headers.get('X-WorkPass-Batch-Review') === 'v1',
        })
      : await listStagedPayrollBatches(ctx, {
          ...(query.limit === undefined ? {} : { limit: query.limit }),
          ...(query.cursorId === undefined
            ? {}
            : {
                cursor: {
                  id: query.cursorId,
                  createdAt: query.cursorCreatedAt,
                },
              }),
        });
    await verifyBatchSession(ctx, sessionId);
    return respData(result, responseOptions);
  } catch (error) {
    return errorResponse(error, request);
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
        action: z.enum(['create', 'preview-item', 'save-item', 'cancel']),
        data: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 64 * 1024))
        )
      );
    const ctx = await getContext(user.id, body.companyId);
    const sessionId = await trustedNoticeSession(request, user.id);
    let result: unknown;
    if (body.action === 'create')
      result = await createStagedPayrollBatch(ctx, body.data, sessionId);
    else if (body.action === 'preview-item')
      result = await previewStagedPayrollBatchItem(ctx, body.data);
    else if (body.action === 'cancel')
      result = await cancelStagedPayrollBatch(ctx, body.data, sessionId);
    else {
      const data = z
        .object({
          batchId: z.string(),
          itemId: z.string(),
          confirmedReviewed: z.literal(true),
        })
        .strict()
        .parse(body.data);
      result = await saveStagedPayrollBatchItem(
        ctx,
        data.batchId,
        data.itemId,
        sessionId
      );
    }
    await verifyBatchSession(ctx, sessionId);
    return respData(result, responseOptions);
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/payroll-batches')({
  server: { handlers: { GET, POST } },
});
