import { and, desc, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollCalculation } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { requireV1Payroll } from '../payroll-windows/compatibility';
import { calculationSteps } from './calculation-store';
import {
  assertManualLabelCompatibility,
  assertWindowTranslationsOnly,
} from './manual-label-compatibility';
import { pendingPayrollSources } from './pending-sources';
import { preparePayrollPeriod } from './period';
import { persist, previous } from './persistence';
import { CHANGED, HrError, manager, payrollGuard, payrollRow } from './shared';
import { preparePayrollSources } from './sources';
import { unapprovedTimeSummary } from './unapproved-time';
import {
  createSchema,
  parseIntent,
  previewSchema,
  refreshSchema,
} from './validation';

export async function previewPayroll(ctx: HrContext, raw: unknown) {
  return previewPayrollInternal(
    ctx,
    raw,
    false,
    process.env.HR_PAYROLL_ROSTER_ENABLED === 'true'
      ? 'business_date_per_request'
      : undefined
  );
}

/** Internal experiment only; no route or agent command registers this entry. */
export async function previewPayrollWithStagedCash(
  ctx: HrContext,
  raw: unknown
) {
  return previewPayrollInternal(ctx, raw, true);
}

/** Test-only internal lifecycle; no router exposes this experimental policy. */
export async function previewPayrollRosterExperiment(
  ctx: HrContext,
  raw: unknown
) {
  return previewPayrollInternal(ctx, raw, false, 'business_date_per_request');
}

async function previewPayrollInternal(
  ctx: HrContext,
  raw: unknown,
  internalStagedCash: boolean,
  internalRoster?: 'business_date_per_request'
) {
  await manager(ctx);
  const data = previewSchema.parse(raw),
    intent = parseIntent(data.intent);
  assertWindowTranslationsOnly(intent.manualLines);
  const payroll = data.payrollId
    ? await payrollRow(ctx, data.payrollId)
    : undefined;
  if (payroll) requireV1Payroll(payroll);
  if (
    payroll &&
    (payroll.mode !== 'source' ||
      payroll.status !== 'draft' ||
      payroll.version !== data.expectedVersion ||
      payroll.personId !== intent.personId ||
      payroll.period !== intent.period)
  )
    throw new HrError(CHANGED, 409);
  await assertManualLabelCompatibility(ctx, payroll, intent.manualLines);
  await preparePayrollPeriod(
    ctx,
    intent.personId,
    intent.period,
    payroll?.id ?? null
  );
  const p = await preparePayrollSources(ctx, intent, payroll, {
    internalStagedCash,
    internalRoster,
  });
  if (
    data.expectedSourceFingerprint &&
    data.expectedSourceFingerprint !== p.sourceFingerprint
  )
    throw new HrError(CHANGED, 409);
  const unapprovedTime = await unapprovedTimeSummary(
    ctx,
    intent.personId,
    p.base.period.startOn,
    p.base.period.endOn
  );
  const pendingSources = await pendingPayrollSources(
    ctx,
    intent.personId,
    p.base.period.startOn,
    p.base.period.endOn
  );
  await manager(ctx);
  return {
    ...p.preview(data.linePage, data.sourcePage, data.pageSize),
    unapprovedTime,
    pendingSources,
  };
}
export async function savePayrollDraft(
  ctx: HrContext,
  action: 'draft.create' | 'draft.refresh',
  raw: unknown
) {
  return savePayrollDraftInternal(
    ctx,
    action,
    raw,
    false,
    process.env.HR_PAYROLL_ROSTER_ENABLED === 'true'
      ? 'business_date_per_request'
      : undefined
  );
}

/** Internal experiment only; source refresh is never exposed before approval
 * and all client representations support the same cash facts. */
export async function refreshPayrollWithStagedCash(
  ctx: HrContext,
  raw: unknown
) {
  return savePayrollDraftInternal(ctx, 'draft.refresh', raw, true);
}

/** Test-only; never registered as a product command. */
export async function savePayrollRosterExperiment(
  ctx: HrContext,
  raw: unknown
) {
  return savePayrollDraftInternal(
    ctx,
    'draft.create',
    raw,
    false,
    'business_date_per_request'
  );
}

async function savePayrollDraftInternal(
  ctx: HrContext,
  action: 'draft.create' | 'draft.refresh',
  raw: unknown,
  internalStagedCash: boolean,
  internalRoster?: 'business_date_per_request'
) {
  await manager(ctx);
  const parsed =
      action === 'draft.create'
        ? createSchema.parse(raw)
        : refreshSchema.parse(raw),
    data = { ...parsed, intent: parseIntent(parsed.intent) };
  assertWindowTranslationsOnly(data.intent.manualLines);
  const replay = await previous(ctx, action, data);
  if (replay) return replay;
  const old = 'id' in data ? await payrollRow(ctx, data.id) : undefined;
  if (old) requireV1Payroll(old);
  if (
    old &&
    (old.mode !== 'source' ||
      old.status !== 'draft' ||
      old.version !== ('version' in data ? data.version : 0) ||
      old.personId !== data.intent.personId ||
      old.period !== data.intent.period)
  )
    throw new HrError(CHANGED, 409);
  await assertManualLabelCompatibility(ctx, old, data.intent.manualLines);
  const period = await preparePayrollPeriod(
      ctx,
      data.intent.personId,
      data.intent.period,
      old?.id ?? null
    ),
    p = await preparePayrollSources(ctx, data.intent, old, {
      internalStagedCash,
      internalRoster,
    });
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
  const totals = p.result.totals,
    lines = p.result.lines.map((l) => ({
      type: l.type,
      label: l.label,
      amountCents: l.amountCents,
    }));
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
      ...period.before(q),
      ...p.guards(),
      ...(old
        ? [
            payrollGuard(
              ctx,
              sql`exists(select 1 from ${hrPayroll} where ${hrPayroll.id}=${id} and ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.mode}='source' and ${hrPayroll.status}='draft' and ${hrPayroll.version}=${old.version})`
            ),
          ]
        : [
            q.insert(hrPayroll).values({
              id,
              companyId: ctx.companyId,
              personId: data.intent.personId,
              period: data.intent.period,
              mode: 'source',
              periodControlId: period.id,
              currentCalculationId: null,
              grossCents: totals.grossCents,
              otherDeductionsCents: totals.otherDeductionsCents,
              allocatedCents: totals.allocatedCents,
              linesJson: JSON.stringify(lines),
              notes: data.intent.managementNote,
              status: 'draft',
              version: 1,
              createdAt: now,
              updatedAt: now,
              createdBy: ctx.userId,
            }),
          ]),
      ...calculationSteps(
        ctx,
        q,
        p,
        id,
        calculationId,
        (latest?.revision ?? 0) + 1
      ),
      q
        .update(hrPayroll)
        .set({
          currentCalculationId: calculationId,
          version: (old?.version ?? 0) + 1,
          grossCents: totals.grossCents,
          otherDeductionsCents: totals.otherDeductionsCents,
          allocatedCents: totals.allocatedCents,
          linesJson: JSON.stringify(lines),
          notes: data.intent.managementNote,
          updatedAt: now,
        })
        .where(eq(hrPayroll.id, id)),
      ...period.after(q, id),
    ]
  );
}
