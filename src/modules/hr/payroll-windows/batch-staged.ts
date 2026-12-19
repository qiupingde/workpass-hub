import {
  noticeSessionGuard,
  noticeSessionPredicate,
} from '@/server/hr/notice-session';
import { and, desc, eq, gte, lt, lte, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, AtomicGuardError } from '@/core/db/atomic';
import { hrAuditLog, hrPerson } from '@/config/db/hr-core-schema';
import { hrPayroll, hrTimesheet } from '@/config/db/hr-operations-schema';
import {
  hrPayrollBatch,
  hrPayrollBatchItem,
} from '@/config/db/hr-payroll-batch-schema';
import { hrPayrollCalculation } from '@/config/db/hr-payroll-settlement-schema';
import { hrPayrollWindow } from '@/config/db/hr-payroll-window-schema';
import type { PayrollSettlementMutationResult } from '@/config/hr/payroll-settlement';
import type {
  PayrollWindowInput,
  PayrollWindowsIntent,
} from '@/config/hr/payroll-windows';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { auditLogValues, permissionGuard } from '../core';
import { previous } from '../payroll-settlement/persistence';
import {
  fingerprint,
  hash,
  HrError,
  id,
  key,
  manager,
  payrollGuard,
  reason,
  setCondition,
} from '../payroll-settlement/shared';
import { previewPayrollWindow, savePayrollWindowBatchDraft } from './drafts';
import { windowSchema } from './validation';

// Each batch records independently committed payroll drafts, not an atomic company-wide payroll.
const selectionSchema = z
  .object({
    personId: id,
    sourceFingerprint: fingerprint,
    intentFingerprint: fingerprint,
    acknowledgePending: z.boolean(),
  })
  .strict();
const createSchema = z
  .object({
    window: windowSchema,
    confirmedMonthEnd: z.literal(true),
    items: z.array(selectionSchema).min(1).max(10),
    idempotencyKey: key,
  })
  .strict();
const pendingSchema = z
  .array(
    z
      .object({
        id,
        version: z.number().int().positive(),
        status: z.string(),
        date: z.iso.date(),
      })
      .strict()
  )
  .max(1000);

function intent(
  personId: string,
  window: PayrollWindowInput
): PayrollWindowsIntent {
  return {
    personId,
    window,
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    absenceDays: [],
    manualLines: [],
    employeeNote: '',
    managementNote: '',
  };
}
function pendingWhere(
  ctx: HrContext,
  personId: string,
  window: PayrollWindowInput
) {
  return and(
    eq(hrTimesheet.companyId, ctx.companyId),
    eq(hrTimesheet.personId, personId),
    gte(hrTimesheet.date, window.startOn),
    lte(hrTimesheet.date, window.endOn),
    ne(hrTimesheet.status, 'approved'),
    ne(hrTimesheet.status, 'void')
  )!;
}
async function batchManager(ctx: HrContext) {
  await manager(ctx);
  if (
    !['admin', 'finance'].includes(ctx.role) ||
    !['finance.read', 'time.read'].every((p) => ctx.permissions.includes(p))
  )
    throw new HrError('Permission denied', 403);
}

/** Session IDs are supplied only by the authenticated HTTP adapter. */
export async function verifyBatchSession(ctx: HrContext, sessionId?: string) {
  if (!sessionId) return;
  try {
    await atomic(() => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
    ]);
  } catch (error) {
    if (error instanceof AtomicGuardError)
      throw new HrError('Record changed. Refresh and try again.', 409);
    throw error;
  }
}

/** A receipt is not proof of this batch item unless its payroll and window agree. */
async function checkedBatchReceipt(
  ctx: HrContext,
  receipt: PayrollSettlementMutationResult,
  personId: string,
  window: PayrollWindowInput,
  sourceFingerprint: string,
  intentFingerprint: string
) {
  if (
    !receipt ||
    receipt.entity !== 'payroll' ||
    !id.safeParse(receipt.id).success ||
    receipt.payrollId !== receipt.id ||
    receipt.version !== 1 ||
    receipt.reopenedPayrollId !== null
  )
    throw new HrError('Batch receipt requires review.', 409);
  const [payroll] = await db()
    .select({ id: hrPayroll.id })
    .from(hrPayroll)
    .innerJoin(
      hrPayrollWindow,
      and(
        eq(hrPayrollWindow.id, hrPayroll.windowId),
        eq(hrPayrollWindow.companyId, hrPayroll.companyId)
      )
    )
    .innerJoin(
      hrPayrollCalculation,
      and(
        eq(hrPayrollCalculation.payrollId, hrPayroll.id),
        eq(hrPayrollCalculation.companyId, hrPayroll.companyId),
        eq(hrPayrollCalculation.personId, personId),
        eq(hrPayrollCalculation.revision, 1),
        eq(hrPayrollCalculation.sourceFingerprint, sourceFingerprint),
        eq(hrPayrollCalculation.intentFingerprint, intentFingerprint)
      )
    )
    .where(
      and(
        eq(hrPayroll.id, receipt.id),
        eq(hrPayroll.companyId, ctx.companyId),
        eq(hrPayroll.personId, personId),
        eq(hrPayroll.mode, 'source'),
        eq(hrPayroll.period, window.postingMonth),
        eq(hrPayrollWindow.personId, personId),
        eq(hrPayrollWindow.kind, window.kind),
        eq(hrPayrollWindow.startOn, window.startOn),
        eq(hrPayrollWindow.endOn, window.endOn),
        eq(hrPayrollWindow.postingMonth, window.postingMonth),
        eq(hrPayrollWindow.scheduledPayOn, window.scheduledPayOn),
        eq(hrPayrollWindow.fixedAllowancePosting, window.fixedAllowancePosting)
      )
    )
    .limit(1);
  if (!payroll) throw new HrError('Batch receipt requires review.', 409);
  await batchManager(ctx);
  return receipt;
}

export async function createStagedPayrollBatch(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  await batchManager(ctx);
  const parsed = createSchema.parse(raw);
  if (new Set(parsed.items.map((i) => i.personId)).size !== parsed.items.length)
    throw new HrError('Duplicate batch employee.', 400);
  const data = {
    ...parsed,
    items: [...parsed.items].sort((a, b) =>
      a.personId.localeCompare(b.personId)
    ),
  };
  const inputHash = hash(data);
  const replay = async () => {
    const [existing] = await db()
      .select()
      .from(hrPayrollBatch)
      .where(
        and(
          eq(hrPayrollBatch.companyId, ctx.companyId),
          eq(hrPayrollBatch.createKey, data.idempotencyKey)
        )
      );
    if (!existing) return null;
    await verifyBatchSession(ctx, sessionId);
    if (existing.createdBy !== ctx.userId || existing.inputHash !== inputHash)
      throw new HrError(
        'Idempotency key already used for a different batch.',
        409
      );
    const items = await db()
      .select()
      .from(hrPayrollBatchItem)
      .where(
        and(
          eq(hrPayrollBatchItem.companyId, ctx.companyId),
          eq(hrPayrollBatchItem.batchId, existing.id)
        )
      )
      .orderBy(hrPayrollBatchItem.ordinal);
    if (
      existing.windowJson !== JSON.stringify(data.window) ||
      items.length !== existing.itemCount ||
      items.length !== data.items.length ||
      items.some(
        (item: typeof hrPayrollBatchItem.$inferSelect, n: number) =>
          item.ordinal !== n ||
          item.personId !== data.items[n].personId ||
          item.sourceFingerprint !== data.items[n].sourceFingerprint ||
          item.intentFingerprint !== data.items[n].intentFingerprint ||
          item.pendingAcknowledged !== data.items[n].acknowledgePending ||
          !pendingSchema.safeParse(JSON.parse(item.pendingTimeJson)).success
      )
    )
      throw new HrError('Batch metadata requires review.', 409);
    await batchManager(ctx);
    await verifyBatchSession(ctx, sessionId);
    return { id: existing.id, version: 1 };
  };
  const old = await replay();
  if (old) return old;
  const captured: Array<{
    selection: (typeof data.items)[number];
    pending: z.infer<typeof pendingSchema>;
  }> = [];
  for (const selection of data.items) {
    const personIntent = intent(selection.personId, data.window);
    const result = await previewPayrollWindow(ctx, { intent: personIntent });
    if (
      result.status !== 'ready' ||
      !result.canCreate ||
      result.sourceFingerprint !== selection.sourceFingerprint ||
      result.intentFingerprint !== selection.intentFingerprint ||
      !result.unapprovedTime
    )
      throw new HrError('Payroll preview changed. Review again.', 409);
    const pending = pendingSchema.parse(
      await db()
        .select({
          id: hrTimesheet.id,
          version: hrTimesheet.version,
          status: hrTimesheet.status,
          date: hrTimesheet.date,
        })
        .from(hrTimesheet)
        .where(pendingWhere(ctx, selection.personId, data.window))
        .orderBy(hrTimesheet.id)
        .limit(1001)
    );
    const summary = { draft: 0, submitted: 0, rejected: 0, other: 0 };
    for (const row of pending) {
      if (row.status === 'draft') summary.draft++;
      else if (row.status === 'submitted') summary.submitted++;
      else if (row.status === 'rejected') summary.rejected++;
      else summary.other++;
    }
    if (
      summary.draft !== result.unapprovedTime.draft ||
      summary.submitted !== result.unapprovedTime.submitted ||
      summary.rejected !== result.unapprovedTime.rejected ||
      summary.other !== result.unapprovedTime.other ||
      (pending.length > 0 && !selection.acknowledgePending)
    )
      throw new HrError('Unapproved time requires review.', 409);
    captured.push({ selection, pending });
  }
  await batchManager(ctx);
  const batchId = getUuid(),
    now = Date.now();
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
      ...captured.map(({ selection }) =>
        payrollGuard(
          ctx,
          sql`exists(select 1 from ${hrPerson} p where p.id=${selection.personId} and p.company_id=${ctx.companyId})`,
          'Batch employee or unapproved time changed.'
        )
      ),
      ...captured.map(({ selection, pending }) =>
        payrollGuard(
          ctx,
          setCondition(
            hrTimesheet,
            pendingWhere(ctx, selection.personId, data.window),
            pending,
            ['id', 'version', 'status', 'date']
          ),
          'Batch employee or unapproved time changed.'
        )
      ),
      q.insert(hrPayrollBatch).values({
        id: batchId,
        companyId: ctx.companyId,
        createdBy: ctx.userId,
        createKey: data.idempotencyKey,
        inputHash,
        windowJson: JSON.stringify(data.window),
        itemCount: captured.length,
        status: 'active',
        version: 1,
        createdAt: now,
        updatedAt: now,
      }),
      ...captured.map(({ selection, pending }, ordinal) =>
        q.insert(hrPayrollBatchItem).values({
          id: getUuid(),
          companyId: ctx.companyId,
          batchId,
          personId: selection.personId,
          ordinal,
          sourceFingerprint: selection.sourceFingerprint,
          intentFingerprint: selection.intentFingerprint,
          pendingTimeJson: JSON.stringify(pending),
          pendingAcknowledged: selection.acknowledgePending,
          saveKey: getUuid(),
          createdAt: now,
        })
      ),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'payroll_batch',
          entityId: batchId,
          action: 'payroll-batch.create',
          sensitivity: 'finance',
          after: { itemCount: captured.length },
        })
      ),
    ]);
  } catch (error) {
    const existing = await replay();
    if (existing) return existing;
    throw error;
  }
  await verifyBatchSession(ctx, sessionId);
  return { id: batchId, version: 1 };
}

export async function cancelStagedPayrollBatch(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  await batchManager(ctx);
  const data = z
    .object({
      id,
      version: z.number().int().positive(),
      reason,
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const inputHash = hash(data);
  const replay = async () => {
    const [row] = await db()
      .select()
      .from(hrPayrollBatch)
      .where(
        and(
          eq(hrPayrollBatch.companyId, ctx.companyId),
          eq(hrPayrollBatch.cancelKey, data.idempotencyKey)
        )
      );
    if (!row) return null;
    await verifyBatchSession(ctx, sessionId);
    if (
      row.id !== data.id ||
      row.createdBy !== ctx.userId ||
      row.cancelHash !== inputHash ||
      row.status !== 'cancelled'
    )
      throw new HrError(
        'Idempotency key already used for a different cancellation.',
        409
      );
    await batchManager(ctx);
    await verifyBatchSession(ctx, sessionId);
    return { id: row.id, version: row.version, status: 'cancelled' as const };
  };
  const prior = await replay();
  if (prior) return prior;
  const [batch] = await db()
    .select()
    .from(hrPayrollBatch)
    .where(
      and(
        eq(hrPayrollBatch.companyId, ctx.companyId),
        eq(hrPayrollBatch.id, data.id),
        eq(hrPayrollBatch.createdBy, ctx.userId)
      )
    );
  if (!batch) throw new HrError('Batch not found.', 404);
  if (batch.status !== 'active' || batch.version !== data.version)
    throw new HrError('Batch changed.', 409);
  const now = Date.now();
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayrollBatch} b where b.id=${batch.id} and b.company_id=${ctx.companyId} and b.created_by=${ctx.userId} and b.status='active' and b.version=${data.version})`,
        'Batch changed.'
      ),
      q
        .update(hrPayrollBatch)
        .set({
          status: 'cancelled',
          version: data.version + 1,
          cancelKey: data.idempotencyKey,
          cancelHash: inputHash,
          cancelReason: data.reason,
          cancelledAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(hrPayrollBatch.id, batch.id),
            eq(hrPayrollBatch.companyId, ctx.companyId)
          )
        ),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'payroll_batch',
          entityId: batch.id,
          action: 'payroll-batch.cancel',
          sensitivity: 'finance',
          reason: data.reason,
          after: { status: 'cancelled' },
        })
      ),
    ]);
  } catch (error) {
    const resolved = await replay();
    if (resolved) return resolved;
    throw error;
  }
  await verifyBatchSession(ctx, sessionId);
  return {
    id: batch.id,
    version: data.version + 1,
    status: 'cancelled' as const,
  };
}

/** Discover the caller's own batches, with a stable keyset for older records. */
export async function listStagedPayrollBatches(ctx: HrContext, raw: unknown) {
  await batchManager(ctx);
  const data = z
    .object({
      cursor: z
        .object({ createdAt: z.number().int().nonnegative(), id })
        .strict()
        .optional(),
      limit: z.number().int().min(1).max(50).default(20),
    })
    .strict()
    .parse(raw);
  const rows = await db()
    .select({
      id: hrPayrollBatch.id,
      version: hrPayrollBatch.version,
      status: hrPayrollBatch.status,
      itemCount: hrPayrollBatch.itemCount,
      createdAt: hrPayrollBatch.createdAt,
    })
    .from(hrPayrollBatch)
    .where(
      and(
        eq(hrPayrollBatch.companyId, ctx.companyId),
        eq(hrPayrollBatch.createdBy, ctx.userId),
        data.cursor
          ? or(
              lt(hrPayrollBatch.createdAt, data.cursor.createdAt),
              and(
                eq(hrPayrollBatch.createdAt, data.cursor.createdAt),
                lt(hrPayrollBatch.id, data.cursor.id)
              )
            )
          : undefined
      )
    )
    .orderBy(desc(hrPayrollBatch.createdAt), desc(hrPayrollBatch.id))
    .limit(data.limit + 1);
  await batchManager(ctx);
  const items = rows.slice(0, data.limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      rows.length > data.limit && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}

/** Read a best-effort snapshot; a subsequent save must recheck all guards. */
export async function getStagedPayrollBatch(
  ctx: HrContext,
  rawId: unknown,
  options?: { isolateReceiptIssues?: boolean }
) {
  await batchManager(ctx);
  const batchId = id.parse(rawId);
  const [batch] = await db()
    .select()
    .from(hrPayrollBatch)
    .where(
      and(
        eq(hrPayrollBatch.id, batchId),
        eq(hrPayrollBatch.companyId, ctx.companyId),
        eq(hrPayrollBatch.createdBy, ctx.userId)
      )
    );
  if (!batch) throw new HrError('Batch not found.', 404);
  const window = windowSchema.parse(JSON.parse(batch.windowJson));
  const items = await db()
    .select()
    .from(hrPayrollBatchItem)
    .where(
      and(
        eq(hrPayrollBatchItem.companyId, ctx.companyId),
        eq(hrPayrollBatchItem.batchId, batch.id)
      )
    )
    .orderBy(hrPayrollBatchItem.ordinal);
  if (
    items.length !== batch.itemCount ||
    items.some(
      (item: typeof hrPayrollBatchItem.$inferSelect, index: number) =>
        item.ordinal !== index
    )
  )
    throw new HrError('Batch metadata requires review.', 409);
  const results = [];
  for (const item of items) {
    const pending = pendingSchema.parse(JSON.parse(item.pendingTimeJson));
    if (pending.length && !item.pendingAcknowledged)
      throw new HrError('Batch metadata requires review.', 409);
    let receipt: Awaited<ReturnType<typeof previous>>;
    let needsReview = false;
    try {
      receipt = await previous(ctx, 'draft.create', {
        intent: intent(item.personId, window),
        expectedSourceFingerprint: item.sourceFingerprint,
        expectedIntentFingerprint: item.intentFingerprint,
        idempotencyKey: item.saveKey,
      });
      if (receipt)
        await checkedBatchReceipt(
          ctx,
          receipt,
          item.personId,
          window,
          item.sourceFingerprint,
          item.intentFingerprint
        );
    } catch (error) {
      const receiptIssue =
        error instanceof HrError &&
        ((error.status === 409 &&
          [
            'Batch receipt requires review.',
            'Payroll receipt requires review.',
            'Idempotency key already used for a different request',
          ].includes(error.message)) ||
          (error.status === 404 &&
            error.message === 'Payroll receipt not found.'));
      if (!options?.isolateReceiptIssues || !receiptIssue) throw error;
      needsReview = true;
      receipt = undefined;
    }
    const [person] = await db()
      .select({ name: hrPerson.fullName, code: hrPerson.personnelCode })
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.companyId, ctx.companyId),
          eq(hrPerson.id, item.personId)
        )
      );
    if (!person) throw new HrError('Batch metadata requires review.', 409);
    results.push({
      id: item.id,
      personId: item.personId,
      personName: person.name,
      personCode: person.code,
      pendingTimeCount: pending.length,
      pendingAcknowledged: item.pendingAcknowledged,
      state: needsReview
        ? ('needs_review' as const)
        : receipt
          ? ('created' as const)
          : batch.status === 'cancelled'
            ? ('cancelled' as const)
            : ('pending' as const),
      payrollId: receipt?.id ?? null,
    });
  }
  await batchManager(ctx);
  return {
    id: batch.id,
    version: batch.version,
    status: batch.status,
    window,
    items: results,
  };
}

/** Preview only the persisted item intent and reject changed or cancelled inputs. */
export async function previewStagedPayrollBatchItem(
  ctx: HrContext,
  raw: unknown
) {
  await batchManager(ctx);
  const input = z
    .object({
      batchId: id,
      itemId: id,
      linePage: z.number().int().positive().optional(),
      sourcePage: z.number().int().positive().optional(),
      deferredPage: z.number().int().positive().optional(),
    })
    .strict()
    .parse(raw);
  const detail = await getStagedPayrollBatch(ctx, input.batchId, {
    isolateReceiptIssues: true,
  });
  const target = detail.items.find((item) => item.id === input.itemId);
  if (!target || target.state !== 'pending')
    throw new HrError('Batch item is not pending.', 409);
  const [batch] = await db()
    .select()
    .from(hrPayrollBatch)
    .where(
      and(
        eq(hrPayrollBatch.id, input.batchId),
        eq(hrPayrollBatch.companyId, ctx.companyId),
        eq(hrPayrollBatch.createdBy, ctx.userId)
      )
    );
  const [item] = await db()
    .select()
    .from(hrPayrollBatchItem)
    .where(
      and(
        eq(hrPayrollBatchItem.id, input.itemId),
        eq(hrPayrollBatchItem.batchId, input.batchId),
        eq(hrPayrollBatchItem.companyId, ctx.companyId)
      )
    );
  if (!batch || !item || batch.status !== 'active')
    throw new HrError('Batch changed.', 409);
  const window = windowSchema.parse(JSON.parse(batch.windowJson));
  const captured = pendingSchema.parse(JSON.parse(item.pendingTimeJson));
  const now = pendingSchema.parse(
    await db()
      .select({
        id: hrTimesheet.id,
        version: hrTimesheet.version,
        status: hrTimesheet.status,
        date: hrTimesheet.date,
      })
      .from(hrTimesheet)
      .where(pendingWhere(ctx, item.personId, window))
      .orderBy(hrTimesheet.id)
      .limit(1001)
  );
  if (JSON.stringify(now) !== JSON.stringify(captured))
    throw new HrError('Batch or unapproved time changed.', 409);
  const result = await previewPayrollWindow(ctx, {
    intent: intent(item.personId, window),
    linePage: input.linePage ?? 1,
    sourcePage: input.sourcePage ?? 1,
    deferredPage: input.deferredPage ?? 1,
    pageSize: 20,
  });
  if (
    result.status !== 'ready' ||
    !result.canCreate ||
    result.sourceFingerprint !== item.sourceFingerprint ||
    result.intentFingerprint !== item.intentFingerprint ||
    !result.unapprovedTime
  )
    throw new HrError('Payroll preview changed. Review again.', 409);
  const summary = { draft: 0, submitted: 0, rejected: 0, other: 0 };
  for (const row of captured) {
    if (row.status === 'draft') summary.draft++;
    else if (row.status === 'submitted') summary.submitted++;
    else if (row.status === 'rejected') summary.rejected++;
    else summary.other++;
  }
  if (
    Object.keys(summary).some(
      (key) =>
        summary[key as keyof typeof summary] !==
        result.unapprovedTime![key as keyof typeof summary]
    )
  )
    throw new HrError('Batch or unapproved time changed.', 409);
  const current = await getStagedPayrollBatch(ctx, input.batchId, {
    isolateReceiptIssues: true,
  });
  if (
    current.version !== batch.version ||
    current.status !== 'active' ||
    !current.items.some(
      (value) => value.id === item.id && value.state === 'pending'
    )
  )
    throw new HrError('Batch changed.', 409);
  return result;
}

export async function saveStagedPayrollBatchItem(
  ctx: HrContext,
  batchIdRaw: unknown,
  itemIdRaw: unknown,
  sessionId?: string
) {
  await batchManager(ctx);
  await verifyBatchSession(ctx, sessionId);
  const batchId = id.parse(batchIdRaw),
    itemId = id.parse(itemIdRaw);
  const [batch] = await db()
    .select()
    .from(hrPayrollBatch)
    .where(
      and(
        eq(hrPayrollBatch.id, batchId),
        eq(hrPayrollBatch.companyId, ctx.companyId),
        eq(hrPayrollBatch.createdBy, ctx.userId)
      )
    );
  if (!batch) throw new HrError('Batch not found.', 404);
  const [item] = await db()
    .select()
    .from(hrPayrollBatchItem)
    .where(
      and(
        eq(hrPayrollBatchItem.id, itemId),
        eq(hrPayrollBatchItem.batchId, batch.id),
        eq(hrPayrollBatchItem.companyId, ctx.companyId)
      )
    );
  if (!item) throw new HrError('Batch item not found.', 404);
  const window = windowSchema.parse(JSON.parse(batch.windowJson));
  const pending = pendingSchema.parse(JSON.parse(item.pendingTimeJson));
  if (pending.length && !item.pendingAcknowledged)
    throw new HrError('Batch metadata requires review.', 409);
  const data = {
    intent: intent(item.personId, window),
    expectedSourceFingerprint: item.sourceFingerprint,
    expectedIntentFingerprint: item.intentFingerprint,
    idempotencyKey: item.saveKey,
  };
  // Authorize this exact batch and item before receipt recovery, including after cancellation.
  const replay = await previous(ctx, 'draft.create', data);
  if (replay) {
    const checked = await checkedBatchReceipt(
      ctx,
      replay,
      item.personId,
      window,
      item.sourceFingerprint,
      item.intentFingerprint
    );
    await verifyBatchSession(ctx, sessionId);
    return checked;
  }
  if (batch.status !== 'active') throw new HrError('Batch is cancelled.', 409);
  const state = sql`exists(select 1 from ${hrPayrollBatch} b join ${hrPayrollBatchItem} i on i.batch_id=b.id and i.company_id=b.company_id where b.id=${batch.id} and b.company_id=${ctx.companyId} and b.created_by=${ctx.userId} and b.status='active' and b.version=${batch.version} and b.window_json=${batch.windowJson} and i.id=${item.id} and i.person_id=${item.personId} and i.source_fingerprint=${item.sourceFingerprint} and i.intent_fingerprint=${item.intentFingerprint} and i.pending_time_json=${item.pendingTimeJson} and i.pending_acknowledged=${item.pendingAcknowledged ? 1 : 0} and i.save_key=${item.saveKey})`;
  const itemGuard = payrollGuard(
    ctx,
    sql`${state} and ${noticeSessionPredicate(ctx, sessionId) ?? sql`1=1`} and exists(select 1 from ${hrPerson} p where p.id=${item.personId} and p.company_id=${ctx.companyId}) and ${setCondition(hrTimesheet, pendingWhere(ctx, item.personId, window), pending, ['id', 'version', 'status', 'date'])}`,
    'Batch or unapproved time changed.'
  );
  const result = await savePayrollWindowBatchDraft(ctx, data, itemGuard);
  const checked = await checkedBatchReceipt(
    ctx,
    result,
    item.personId,
    window,
    item.sourceFingerprint,
    item.intentFingerprint
  );
  await verifyBatchSession(ctx, sessionId);
  return checked;
}
