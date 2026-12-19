import { and, desc, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicGuard } from '@/core/db/atomic';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollCalculation } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { calculationSteps } from '../payroll-settlement/calculation-store';
import { assertManualLabelCompatibility } from '../payroll-settlement/manual-label-compatibility';
import { pendingPayrollSources } from '../payroll-settlement/pending-sources';
import { persist, previous } from '../payroll-settlement/persistence';
import {
  CHANGED,
  HrError,
  manager,
  payrollGuard,
  payrollRow,
} from '../payroll-settlement/shared';
import { unapprovedTimeSummary } from '../payroll-settlement/unapproved-time';
import { prepareWindowControl } from './control';
import { preparePayrollWindowSources } from './sources';
import {
  parseWindowIntent,
  windowCreateSchema,
  windowPreviewSchema,
  windowRefreshSchema,
} from './validation';

export async function previewPayrollWindow(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  const data = windowPreviewSchema.parse(raw),
    intent = parseWindowIntent(data.intent);
  const old = data.payrollId
    ? await payrollRow(ctx, data.payrollId)
    : undefined;
  if (
    old &&
    (!old.windowId ||
      old.status !== 'draft' ||
      old.version !== data.expectedVersion ||
      old.personId !== intent.personId)
  )
    throw new HrError(CHANGED, 409);
  await assertManualLabelCompatibility(ctx, old, intent.manualLines);
  await prepareWindowControl(ctx, intent.personId, intent.window, old);
  const p = await preparePayrollWindowSources(ctx, intent, old);
  if (
    data.expectedSourceFingerprint &&
    data.expectedSourceFingerprint !== p.sourceFingerprint
  )
    throw new HrError(CHANGED, 409);
  const unapprovedTime = await unapprovedTimeSummary(
    ctx,
    intent.personId,
    intent.window.startOn,
    intent.window.endOn
  );
  const pendingSources = await pendingPayrollSources(
    ctx,
    intent.personId,
    intent.window.startOn,
    intent.window.endOn
  );
  await manager(ctx);
  return {
    ...p.preview(
      data.linePage,
      data.sourcePage,
      data.deferredPage,
      data.pageSize
    ),
    unapprovedTime,
    pendingSources,
  };
}

export async function savePayrollWindowDraft(
  ctx: HrContext,
  action: 'draft.create' | 'draft.refresh',
  raw: unknown
) {
  return savePayrollWindowDraftInternal(ctx, action, raw);
}

/**
 * Internal building block for a future durable batch item. The caller must
 * authorize the batch before every call, including receipt recovery; the guard
 * is part of a newly created draft transaction, not a receipt-read policy.
 * No public route accepts or constructs this guard.
 */
export async function savePayrollWindowBatchDraft(
  ctx: HrContext,
  raw: unknown,
  itemGuard: AtomicGuard
) {
  return savePayrollWindowDraftInternal(ctx, 'draft.create', raw, itemGuard);
}

async function savePayrollWindowDraftInternal(
  ctx: HrContext,
  action: 'draft.create' | 'draft.refresh',
  raw: unknown,
  itemGuard?: AtomicGuard
) {
  await manager(ctx);
  const parsed =
    action === 'draft.create'
      ? windowCreateSchema.parse(raw)
      : windowRefreshSchema.parse(raw);
  const data = { ...parsed, intent: parseWindowIntent(parsed.intent) };
  const replay = await previous(ctx, action, data);
  if (replay) return replay;
  const old = 'id' in data ? await payrollRow(ctx, data.id) : undefined;
  if (
    old &&
    (!old.windowId ||
      old.mode !== 'source' ||
      old.status !== 'draft' ||
      old.version !== ('version' in data ? data.version : 0) ||
      old.personId !== data.intent.personId)
  )
    throw new HrError(CHANGED, 409);
  await assertManualLabelCompatibility(ctx, old, data.intent.manualLines);
  const control = await prepareWindowControl(
    ctx,
    data.intent.personId,
    data.intent.window,
    old
  );
  const p = await preparePayrollWindowSources(ctx, data.intent, old);
  if (
    p.sourceFingerprint !== data.expectedSourceFingerprint ||
    p.intentFingerprint !== data.expectedIntentFingerprint
  )
    throw new HrError(CHANGED, 409);
  if (!p.result.totals)
    throw new HrError(
      'Payroll sources or rules require attention. Preview the payroll before continuing.',
      409
    );
  const id = old?.id ?? getUuid(),
    calculationId = getUuid(),
    now = Date.now();
  const [latest] = old
    ? await db()
        .select()
        .from(hrPayrollCalculation)
        .where(
          and(
            eq(hrPayrollCalculation.companyId, ctx.companyId),
            eq(hrPayrollCalculation.payrollId, id)
          )
        )
        .orderBy(desc(hrPayrollCalculation.revision))
        .limit(1)
    : [];
  const totals = p.result.totals;
  const linesJson = JSON.stringify(
    p.result.lines.map((l) => ({
      type: l.type,
      label: l.label,
      amountCents: l.amountCents,
    }))
  );
  return persist(
    ctx,
    action,
    data,
    {
      entity: 'payroll',
      id,
      version: (old?.version ?? 0) + 1,
      payrollId: id,
      reopenedPayrollId: null,
    },
    data.intent.personId,
    (q) => [
      itemGuard,
      ...control.before(q),
      ...p.guards(),
      ...(old
        ? [
            payrollGuard(
              ctx,
              sql`exists(select 1 from ${hrPayroll} where ${hrPayroll.id}=${old.id} and ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.windowId}=${old.windowId} and ${hrPayroll.status}='draft' and ${hrPayroll.version}=${old.version})`
            ),
          ]
        : []),
      ...control.create(q, p.base.company.timezone),
      ...(!old
        ? [
            q.insert(hrPayroll).values({
              id,
              companyId: ctx.companyId,
              personId: data.intent.personId,
              period: data.intent.window.postingMonth,
              mode: 'source',
              windowId: control.id,
              periodControlId: null,
              currentCalculationId: null,
              grossCents: totals.grossCents,
              otherDeductionsCents: totals.otherDeductionsCents,
              allocatedCents: totals.allocatedCents,
              linesJson,
              notes: data.intent.managementNote,
              status: 'draft',
              version: 1,
              createdAt: now,
              updatedAt: now,
              createdBy: ctx.userId,
            }),
          ]
        : []),
      ...calculationSteps(
        ctx,
        q,
        p,
        id,
        calculationId,
        (latest?.revision ?? 0) + 1,
        { input: data.intent }
      ),
      q
        .update(hrPayroll)
        .set({
          currentCalculationId: calculationId,
          version: (old?.version ?? 0) + 1,
          grossCents: totals.grossCents,
          otherDeductionsCents: totals.otherDeductionsCents,
          allocatedCents: totals.allocatedCents,
          linesJson,
          notes: data.intent.managementNote,
          updatedAt: now,
        })
        .where(
          and(eq(hrPayroll.id, id), eq(hrPayroll.companyId, ctx.companyId))
        ),
      ...control.after(q, id),
    ]
  );
}
