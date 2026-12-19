import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import {
  hrPayrollAdjustment,
  hrPayrollAdjustmentCalculation,
  hrPayrollLineage,
  hrPayrollObligation,
  hrPayrollObligationEvent,
} from '@/config/db/hr-payroll-adjustment-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { persist, previous } from './persistence';
import { prepareAdjustment } from './preview';
import {
  boundedJson,
  caseCalculation,
  caseRow,
  CHANGED_ADJUSTMENT,
  hash,
  HrError,
  id,
  intentSchema,
  key,
  manager,
  payrollGuard,
  reason,
  saveSchema,
  version,
} from './shared';

export async function saveDraft(
  ctx: HrContext,
  action: 'draft.create' | 'draft.refresh',
  raw: unknown
) {
  await manager(ctx);
  const data =
    action === 'draft.create'
      ? saveSchema.parse(raw)
      : saveSchema.extend({ id, version }).parse(raw);
  const prior = await previous(ctx, action, data);
  if (prior) return prior;
  const old = 'id' in data ? await caseRow(ctx, data.id) : null;
  if (
    old &&
    (old.status !== 'draft' ||
      old.version !== ('version' in data ? data.version : 0) ||
      old.originalPayrollId !== data.intent.originalPayrollId)
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  const p = await prepareAdjustment(ctx, data.intent);
  if (
    p.sourceFingerprint !== data.expectedSourceFingerprint ||
    p.intentFingerprint !== data.expectedIntentFingerprint ||
    p.all.status !== 'ready'
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  const caseId = old?.id ?? getUuid(),
    calculationId = getUuid(),
    now = Date.now(),
    latest = old ? await caseCalculation(ctx, old) : null;
  return persist(
    ctx,
    action,
    data,
    {
      entity: 'adjustment',
      id: caseId,
      version: (old?.version ?? 0) + 1,
      caseId,
    },
    p.original.payroll.personId,
    (q) => [
      ...p.guards(),
      ...(old
        ? [
            payrollGuard(
              ctx,
              sql`exists(select 1 from ${hrPayrollAdjustment} where ${hrPayrollAdjustment.id}=${caseId} and ${hrPayrollAdjustment.companyId}=${ctx.companyId} and ${hrPayrollAdjustment.status}='draft' and ${hrPayrollAdjustment.version}=${old.version})`
            ),
          ]
        : [
            q.insert(hrPayrollAdjustment).values({
              id: caseId,
              companyId: ctx.companyId,
              personId: p.original.payroll.personId,
              originalPayrollId: p.original.payroll.id,
              kind: 'revaluation',
              status: 'draft',
              postingMonth: p.intent.postingMonth,
              scheduledPayOn: p.intent.scheduledPayOn,
              currentCalculationId: null,
              version: 1,
              createdAt: now,
              updatedAt: now,
              createdBy: ctx.userId,
            }),
          ]),
      q.insert(hrPayrollAdjustmentCalculation).values({
        id: calculationId,
        companyId: ctx.companyId,
        personId: p.original.payroll.personId,
        caseId,
        revision: (latest?.revision ?? 0) + 1,
        sourceFingerprint: p.sourceFingerprint,
        intentFingerprint: p.intentFingerprint,
        inputJson: boundedJson(p.intent),
        resultJson: boundedJson(p.all),
        valuationJson: boundedJson(p.targetAtoms),
        createdAt: now,
        createdBy: ctx.userId,
      }),
      q
        .update(hrPayrollAdjustment)
        .set({
          currentCalculationId: calculationId,
          postingMonth: p.intent.postingMonth,
          scheduledPayOn: p.intent.scheduledPayOn,
          version: (old?.version ?? 0) + 1,
          updatedAt: now,
        })
        .where(eq(hrPayrollAdjustment.id, caseId)),
    ]
  );
}
export async function approveAdjustment(ctx: HrContext, raw: unknown) {
  await manager(ctx, 'payroll.approve');
  const data = z
      .object({
        id,
        version,
        calculationId: id,
        expectedSourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
        reason,
        idempotencyKey: key,
      })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'approve', data);
  if (prior) return prior;
  const c = await caseRow(ctx, data.id);
  if (
    c.status !== 'draft' ||
    c.version !== data.version ||
    c.currentCalculationId !== data.calculationId
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  if (c.createdBy === ctx.userId || c.personId === ctx.personId)
    throw new HrError(
      'The creator or beneficiary cannot approve this adjustment.',
      403
    );
  const saved = await caseCalculation(ctx, c);
  // Maker-checker: the author of the current calculation (for example a user
  // who refreshed someone else's draft) is also a maker.
  if (saved.createdBy === ctx.userId)
    throw new HrError(
      'The author of the current adjustment calculation cannot approve this adjustment.',
      403
    );
  const p = await prepareAdjustment(ctx, JSON.parse(saved.inputJson));
  if (
    p.sourceFingerprint !== data.expectedSourceFingerprint ||
    p.sourceFingerprint !== saved.sourceFingerprint ||
    p.intentFingerprint !== saved.intentFingerprint ||
    p.all.status !== 'ready' ||
    hash(p.targetAtoms) !== hash(JSON.parse(saved.valuationJson))
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  const original = p.original,
    now = Date.now(),
    lineageId = original.lineage?.id ?? getUuid(),
    nextVersion = (original.lineage?.version ?? 0) + 1;
  const originalObligation = {
    id: getUuid(),
    companyId: ctx.companyId,
    personId: c.personId,
    lineageId,
    payrollId: original.payroll.id,
    caseId: null,
    sequence: 0,
    balanceCents:
      original.payroll.grossCents -
      original.payroll.otherDeductionsCents -
      original.payroll.allocatedCents -
      original.payroll.paidCents,
    releasedCents: 0,
    version: 1,
    createdAt: now,
    updatedAt: now,
    createdBy: ctx.userId,
  };
  const obligations = (p.settlement?.obligations ?? [originalObligation]).map(
    (o) => ({ ...o })
  );
  let release = p.all.payableReleasedCents;
  for (const o of [...obligations].sort(
    (a, b) => b.sequence - a.sequence || b.id.localeCompare(a.id)
  )) {
    const take = Math.min(release, o.balanceCents);
    o.balanceCents -= take;
    o.releasedCents += take;
    release -= take;
  }
  if (release) throw new HrError(CHANGED_ADJUSTMENT, 409);
  const payableId = p.all.payableCreatedCents > 0 ? getUuid() : null;
  if (payableId)
    obligations.push({
      ...originalObligation,
      id: getUuid(),
      payrollId: payableId,
      caseId: c.id,
      sequence: Math.max(...obligations.map((o) => o.sequence)) + 1,
      balanceCents: p.all.payableCreatedCents,
      releasedCents: 0,
    });
  const current = p.all.original.currentSettlement,
    before = p.settlement?.point ?? {
      earnedCents: p.all.beforeEarnedCents,
      settledAdvanceCents: original.payroll.allocatedCents,
      targetNetCents: p.all.beforeEarnedCents - original.payroll.allocatedCents,
      paidCents: original.payroll.paidCents,
      returnedCents: 0,
      netCashCents: original.payroll.paidCents,
      payableCents: originalObligation.balanceCents,
      bankReservedCents: 0,
      recoverableCents: 0,
      obligations: [
        {
          id: originalObligation.id,
          payrollId: original.payroll.id,
          balanceCents: originalObligation.balanceCents,
          releasedCents: 0,
        },
      ],
    };
  const after = {
    ...before,
    earnedCents: p.all.targetEarnedCents,
    targetNetCents: p.all.targetNetCents,
    payableCents: obligations.reduce((n, o) => n + o.balanceCents, 0),
    recoverableCents:
      current.recoverableCents! +
      p.all.recoveryCreatedCents -
      p.all.recoveryReleasedCents,
    obligations: obligations.map((o) => ({
      id: o.id,
      payrollId: o.payrollId,
      balanceCents: o.balanceCents,
      releasedCents: o.releasedCents,
    })),
  };
  if (
    after.targetNetCents !==
      after.netCashCents + after.payableCents - after.recoverableCents ||
    (after.payableCents && after.recoverableCents)
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  return persist(
    ctx,
    'approve',
    data,
    { entity: 'adjustment', id: c.id, version: c.version + 1, caseId: c.id },
    c.personId,
    (q) => [
      ...p.guards(),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayrollAdjustment} where ${hrPayrollAdjustment.id}=${c.id} and ${hrPayrollAdjustment.companyId}=${ctx.companyId} and ${hrPayrollAdjustment.status}='draft' and ${hrPayrollAdjustment.version}=${c.version} and ${hrPayrollAdjustment.currentCalculationId}=${saved.id} and ${hrPayrollAdjustment.createdBy}<>${ctx.userId} and exists(select 1 from ${hrPayrollAdjustmentCalculation} where ${hrPayrollAdjustmentCalculation.id}=${saved.id} and ${hrPayrollAdjustmentCalculation.caseId}=${c.id} and ${hrPayrollAdjustmentCalculation.createdBy}<>${ctx.userId}) and ${hrPayrollAdjustment.personId}<>${ctx.personId ?? ''})`
      ),
      ...(original.lineage
        ? [
            q
              .update(hrPayrollLineage)
              .set({
                earnedCents: p.all.targetEarnedCents,
                recoverableCents: after.recoverableCents,
                valuationsJson: boundedJson(p.targetAtoms),
                version: nextVersion,
                updatedAt: now,
              })
              .where(eq(hrPayrollLineage.id, lineageId)),
          ]
        : [
            q.insert(hrPayrollLineage).values({
              id: lineageId,
              companyId: ctx.companyId,
              personId: c.personId,
              originalPayrollId: original.payroll.id,
              originalFingerprint: original.originalFingerprint,
              earnedCents: p.all.targetEarnedCents,
              settledAdvanceCents: original.payroll.allocatedCents,
              returnedCents: 0,
              recoverableCents: after.recoverableCents,
              valuationsJson: boundedJson(p.targetAtoms),
              version: 1,
              createdAt: now,
              updatedAt: now,
              createdBy: ctx.userId,
            }),
          ]),
      q
        .update(hrPayrollAdjustment)
        .set({
          status: 'approved',
          lineageId,
          approvedAt: now,
          approvedBy: ctx.userId,
          version: c.version + 1,
          updatedAt: now,
        })
        .where(eq(hrPayrollAdjustment.id, c.id)),
      ...(payableId
        ? [
            q.insert(hrPayroll).values({
              id: payableId,
              companyId: ctx.companyId,
              personId: c.personId,
              period: c.postingMonth,
              mode: 'legacy_manual',
              adjustmentCaseId: c.id,
              grossCents: p.all.payableCreatedCents,
              otherDeductionsCents: 0,
              allocatedCents: 0,
              paidCents: 0,
              bankReservedCents: 0,
              currency: 'SGD',
              status: 'approved',
              notes: p.intent.employeeNote,
              linesJson: boundedJson([
                {
                  type: 'earning',
                  label: 'Payroll adjustment payable',
                  amountCents: p.all.payableCreatedCents,
                },
              ]),
              snapshotJson: boundedJson({
                schemaVersion: 'adjustment_payable_v3',
                payrollId: payableId,
                company: { id: ctx.companyId },
                person: original.snapshot.person,
                period: c.postingMonth,
                currency: 'SGD',
                grossCents: p.all.payableCreatedCents,
                otherDeductionsCents: 0,
                allocatedCents: 0,
                netCents: p.all.payableCreatedCents,
                adjustmentCaseId: c.id,
                originalPayrollId: original.payroll.id,
              }),
              reviewedBy: ctx.userId,
              reviewedAt: now,
              ruleReviewNote: data.reason,
              version: 1,
              createdAt: now,
              updatedAt: now,
              createdBy: c.createdBy,
            }),
          ]
        : []),
      ...obligations.map((o) => {
        const previous = p.settlement?.obligations.find((x) => x.id === o.id);
        return previous
          ? q
              .update(hrPayrollObligation)
              .set({
                balanceCents: o.balanceCents,
                releasedCents: o.releasedCents,
                version: previous.version + 1,
                updatedAt: now,
              })
              .where(eq(hrPayrollObligation.id, o.id))
          : q.insert(hrPayrollObligation).values(o);
      }),
      ...p.ledger.steps(q, c.id),
      q.insert(hrPayrollObligationEvent).values({
        id: getUuid(),
        companyId: ctx.companyId,
        personId: c.personId,
        lineageId,
        lineageVersion: nextVersion,
        kind: 'revaluation',
        referenceId: c.id,
        beforeJson: boundedJson(before),
        afterJson: boundedJson(after),
        createdAt: now,
        createdBy: ctx.userId,
      }),
    ]
  );
}
export async function cancelDraft(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  const data = z
      .object({ id, version, reason, idempotencyKey: key })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'cancel', data);
  if (prior) return prior;
  const c = await caseRow(ctx, data.id);
  if (c.status !== 'draft' || c.version !== data.version)
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  return persist(
    ctx,
    'cancel',
    data,
    { entity: 'adjustment', id: c.id, version: c.version + 1, caseId: c.id },
    c.personId,
    (q) => [
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayrollAdjustment} where ${hrPayrollAdjustment.id}=${c.id} and ${hrPayrollAdjustment.companyId}=${ctx.companyId} and ${hrPayrollAdjustment.status}='draft' and ${hrPayrollAdjustment.version}=${c.version})`
      ),
      q
        .update(hrPayrollAdjustment)
        .set({
          status: 'cancelled',
          cancelledAt: Date.now(),
          cancelReason: data.reason,
          version: c.version + 1,
          updatedAt: Date.now(),
        })
        .where(eq(hrPayrollAdjustment.id, c.id)),
    ]
  );
}
