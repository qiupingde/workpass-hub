import { z } from 'zod';

import type { PayrollWindowsPreview } from '@/config/hr/payroll-windows';

import { apiGet, apiPost } from './api-client';

const id = z.string().min(1).max(100);
const cursor = z.object({ id, createdAt: z.number().int().nonnegative() });
const batchList = z.object({
  items: z
    .array(
      z.object({
        id,
        version: z.number().int().positive(),
        status: z.enum(['active', 'cancelled']),
        itemCount: z.number().int().min(1).max(10),
        createdAt: z.number().int().nonnegative(),
      })
    )
    .max(50),
  nextCursor: cursor.nullable(),
});
const batchDetail = z
  .object({
    id,
    version: z.number().int().positive(),
    status: z.enum(['active', 'cancelled']),
    window: z
      .object({ startOn: z.iso.date(), endOn: z.iso.date() })
      .passthrough(),
    items: z
      .array(
        z.object({
          id,
          personId: id,
          personName: z.string().min(1),
          personCode: z.string(),
          pendingTimeCount: z.number().int().nonnegative(),
          pendingAcknowledged: z.boolean(),
          state: z.enum(['created', 'pending', 'cancelled', 'needs_review']),
          payrollId: id.nullable(),
        })
      )
      .min(1)
      .max(10),
  })
  .refine(
    (batch) =>
      new Set(batch.items.map((item) => item.id)).size === batch.items.length &&
      batch.items.every(
        (item) =>
          (item.state === 'created') === (item.payrollId !== null) &&
          (item.state !== 'pending' || batch.status === 'active') &&
          (item.state !== 'cancelled' || batch.status === 'cancelled') &&
          (item.pendingTimeCount === 0 || item.pendingAcknowledged)
      )
  );
const receipt = z
  .object({
    entity: z.literal('payroll'),
    id,
    version: z.number().int().positive(),
    payrollId: id,
    reopenedPayrollId: z.null(),
  })
  .refine((r) => r.id === r.payrollId);
export type BatchCursor = z.infer<typeof cursor>;
export type BatchList = z.infer<typeof batchList>;
export type BatchDetail = z.infer<typeof batchDetail>;
export const listPayrollBatches = async (
  companyId: string,
  next?: BatchCursor,
  signal?: AbortSignal
) =>
  batchList.parse(
    await apiGet(
      '/api/hr/payroll-batches?' +
        new URLSearchParams({
          companyId,
          ...(next
            ? { cursorId: next.id, cursorCreatedAt: String(next.createdAt) }
            : {}),
        }),
      { signal }
    )
  );
export const readPayrollBatch = async (
  companyId: string,
  batchId: string,
  signal?: AbortSignal
) =>
  batchDetail.parse(
    await apiGet(
      '/api/hr/payroll-batches?' +
        new URLSearchParams({ companyId, id: batchId }),
      { signal, headers: { 'X-WorkPass-Batch-Review': 'v1' } }
    )
  );
export const savePayrollBatchItem = async (
  companyId: string,
  batchId: string,
  itemId: string,
  signal?: AbortSignal
) =>
  receipt.parse(
    await apiPost(
      '/api/hr/payroll-batches',
      {
        companyId,
        action: 'save-item',
        data: { batchId, itemId, confirmedReviewed: true },
      },
      { signal }
    )
  );

const reviewShape = z
  .object({
    representation: z.literal('payroll_windows_v2'),
    status: z.literal('ready'),
    canCreate: z.literal(true),
    sourceCurrent: z.literal(true),
    personId: id,
    sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    intentFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    period: z
      .object({
        kind: z.string(),
        timezone: z.string(),
        naturalMonths: z.array(z.string()),
        startOn: z.iso.date(),
        endOn: z.iso.date(),
        postingMonth: z.string(),
        scheduledPayOn: z.iso.date(),
        fixedAllowancePosting: z.literal('month_end'),
      })
      .passthrough(),
    totals: z.object({
      currency: z.literal('SGD'),
      grossCents: z.number().int(),
      otherDeductionsCents: z.number().int(),
      allocatedCents: z.number().int(),
      netCents: z.number().int(),
    }),
    unapprovedTime: z.object({
      draft: z.number().int().nonnegative(),
      submitted: z.number().int().nonnegative(),
      rejected: z.number().int().nonnegative(),
      other: z.number().int().nonnegative(),
    }),
    lines: z.object({
      items: z.array(z.unknown()),
      page: z.number().int().positive(),
      pageSize: z.number().int().positive(),
      total: z.number().int().nonnegative(),
    }),
    sources: z.object({
      items: z.array(z.unknown()),
      page: z.number().int().positive(),
      pageSize: z.number().int().positive(),
      total: z.number().int().nonnegative(),
    }),
    deferredAllowances: z.object({
      items: z.array(z.unknown()),
      page: z.number().int().positive(),
      pageSize: z.number().int().positive(),
      total: z.number().int().nonnegative(),
    }),
    issues: z.array(z.object({ code: z.string() })),
    deductionCoverage: z.array(z.unknown()),
  })
  .passthrough();
export async function previewPayrollBatchItem(
  companyId: string,
  batch: BatchDetail,
  item: BatchDetail['items'][number],
  pages: { linePage: number; sourcePage: number; deferredPage: number },
  signal?: AbortSignal
): Promise<PayrollWindowsPreview> {
  if (batch.status !== 'active' || item.state !== 'pending')
    throw new Error('Invalid batch state');
  const result = reviewShape.parse(
    await apiPost(
      '/api/hr/payroll-batches',
      {
        companyId,
        action: 'preview-item',
        data: { batchId: batch.id, itemId: item.id, ...pages },
      },
      { signal }
    )
  );
  const period = result.period;
  const window = batch.window as Record<string, unknown>;
  const pending = result.unapprovedTime;
  if (
    result.personId !== item.personId ||
    period.startOn !== window.startOn ||
    period.endOn !== window.endOn ||
    period.postingMonth !== window.postingMonth ||
    period.scheduledPayOn !== window.scheduledPayOn ||
    period.fixedAllowancePosting !== window.fixedAllowancePosting ||
    pending.draft + pending.submitted + pending.rejected + pending.other !==
      item.pendingTimeCount ||
    result.lines.page !== pages.linePage ||
    result.sources.page !== pages.sourcePage ||
    result.deferredAllowances.page !== pages.deferredPage
  )
    throw new Error('Batch preview response mismatch');
  return result as unknown as PayrollWindowsPreview;
}

export async function createPayrollBatch(
  companyId: string,
  data: unknown,
  signal?: AbortSignal
) {
  return z
    .object({ id, version: z.literal(1) })
    .strict()
    .parse(
      await apiPost(
        '/api/hr/payroll-batches',
        { companyId, action: 'create', data },
        { signal }
      )
    );
}

export async function cancelPayrollBatch(
  companyId: string,
  data: { id: string; version: number; reason: string; idempotencyKey: string },
  signal?: AbortSignal
) {
  const result = z
    .object({
      id,
      version: z.number().int().positive(),
      status: z.literal('cancelled'),
    })
    .strict()
    .parse(
      await apiPost(
        '/api/hr/payroll-batches',
        { companyId, action: 'cancel', data },
        { signal }
      )
    );
  if (result.id !== data.id || result.version !== data.version + 1)
    throw new Error('Cancellation response mismatch');
  return result;
}
