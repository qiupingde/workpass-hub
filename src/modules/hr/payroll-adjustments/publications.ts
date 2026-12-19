import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  hrPayrollAdjustment,
  hrPayrollAdjustmentAcknowledgement,
  hrPayrollAdjustmentPublication,
} from '@/config/db/hr-payroll-adjustment-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertPermission } from '../core';
import { requireCaseRead } from './access';
import { persist, previous } from './persistence';
import {
  caseCalculation,
  caseRow,
  CHANGED_ADJUSTMENT,
  current,
  hash,
  HrError,
  id,
  key,
  manager,
  payrollGuard,
  reason,
  setCondition,
  version,
} from './shared';

export async function publishAdjustment(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  const data = z
      .object({ id, version, calculationId: id, idempotencyKey: key })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'publication.publish', data);
  if (prior) return prior;
  const c = await caseRow(ctx, data.id);
  if (
    c.status !== 'approved' ||
    c.version !== data.version ||
    c.currentCalculationId !== data.calculationId
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  const calculation = await caseCalculation(ctx, c),
    saved = calculation.saved;
  const where = and(
    eq(hrPayrollAdjustmentPublication.companyId, ctx.companyId),
    eq(hrPayrollAdjustmentPublication.caseId, c.id)
  )!;
  const pubs = await db()
    .select()
    .from(hrPayrollAdjustmentPublication)
    .where(where)
    .orderBy(desc(hrPayrollAdjustmentPublication.revision));
  if (
    pubs.some(
      (p: typeof hrPayrollAdjustmentPublication.$inferSelect) =>
        p.status === 'published'
    )
  )
    throw new HrError('This adjustment is already published.', 409);
  const publicationId = getUuid(),
    contentVersion = hash({
      caseId: c.id,
      calculationId: calculation.id,
      effect: saved.effect,
      lines: saved.lines.map((l: any) => ({
        ...l,
        beforeCents: null,
        targetCents: null,
      })),
      employeeNote: saved.intent.employeeNote,
      postingMonth: c.postingMonth,
      scheduledPayOn: c.scheduledPayOn,
    });
  return persist(
    ctx,
    'publication.publish',
    data,
    { entity: 'publication', id: publicationId, version: 1, caseId: c.id },
    c.personId,
    (q) => [
      payrollGuard(
        ctx,
        setCondition(hrPayrollAdjustmentPublication, where, pubs)
      ),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayrollAdjustment} where ${hrPayrollAdjustment.id}=${c.id} and ${hrPayrollAdjustment.companyId}=${ctx.companyId} and ${hrPayrollAdjustment.status}='approved' and ${hrPayrollAdjustment.version}=${c.version} and ${hrPayrollAdjustment.currentCalculationId}=${calculation.id})`
      ),
      q.insert(hrPayrollAdjustmentPublication).values({
        id: publicationId,
        companyId: ctx.companyId,
        personId: c.personId,
        caseId: c.id,
        calculationId: calculation.id,
        revision: (pubs[0]?.revision ?? 0) + 1,
        contentVersion,
        status: 'published',
        publishedAt: Date.now(),
        version: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        createdBy: ctx.userId,
      }),
    ]
  );
}
export async function withdrawAdjustment(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  const data = z
      .object({ id, version, reason, idempotencyKey: key })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'publication.withdraw', data);
  if (prior) return prior;
  const [p] = await db()
    .select()
    .from(hrPayrollAdjustmentPublication)
    .where(
      and(
        eq(hrPayrollAdjustmentPublication.companyId, ctx.companyId),
        eq(hrPayrollAdjustmentPublication.id, data.id)
      )
    );
  if (!p) throw new HrError('Payroll adjustment publication not found.', 404);
  if (p.status !== 'published' || p.version !== data.version)
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  return persist(
    ctx,
    'publication.withdraw',
    data,
    {
      entity: 'publication',
      id: p.id,
      version: p.version + 1,
      caseId: p.caseId,
    },
    p.personId,
    (q) => [
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayrollAdjustmentPublication} where ${hrPayrollAdjustmentPublication.id}=${p.id} and ${hrPayrollAdjustmentPublication.companyId}=${ctx.companyId} and ${hrPayrollAdjustmentPublication.status}='published' and ${hrPayrollAdjustmentPublication.version}=${p.version})`
      ),
      q
        .update(hrPayrollAdjustmentPublication)
        .set({
          status: 'withdrawn',
          withdrawnAt: Date.now(),
          withdrawnBy: ctx.userId,
          withdrawalReason: data.reason,
          version: p.version + 1,
          updatedAt: Date.now(),
        })
        .where(eq(hrPayrollAdjustmentPublication.id, p.id)),
    ]
  );
}
export async function acknowledgeAdjustment(ctx: HrContext, raw: unknown) {
  await current(ctx);
  assertPermission(ctx, 'self.read');
  if (ctx.selfPayslipEnabled === false)
    throw new HrError('Permission denied', 403);
  const data = z
      .object({
        id,
        version,
        caseId: id,
        contentVersion: z.string().regex(/^[a-f0-9]{64}$/),
        idempotencyKey: key,
      })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'acknowledge', data);
  if (prior) return prior;
  const { c } = await requireCaseRead(ctx, data.caseId, 'mine');
  const [p] = await db()
    .select()
    .from(hrPayrollAdjustmentPublication)
    .where(
      and(
        eq(hrPayrollAdjustmentPublication.companyId, ctx.companyId),
        eq(hrPayrollAdjustmentPublication.id, data.id),
        eq(hrPayrollAdjustmentPublication.caseId, c.id),
        eq(hrPayrollAdjustmentPublication.personId, ctx.personId!)
      )
    );
  if (
    !p ||
    p.status !== 'published' ||
    p.version !== data.version ||
    p.contentVersion !== data.contentVersion ||
    p.calculationId !== c.currentCalculationId
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  const ackId = getUuid();
  return persist(
    ctx,
    'acknowledge',
    data,
    { entity: 'acknowledgement', id: ackId, version: 1, caseId: c.id },
    c.personId,
    (q) => [
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayrollAdjustmentPublication} where ${hrPayrollAdjustmentPublication.id}=${p.id} and ${hrPayrollAdjustmentPublication.companyId}=${ctx.companyId} and ${hrPayrollAdjustmentPublication.personId}=${ctx.personId!} and ${hrPayrollAdjustmentPublication.status}='published' and ${hrPayrollAdjustmentPublication.version}=${p.version} and ${hrPayrollAdjustmentPublication.contentVersion}=${data.contentVersion}) and exists(select 1 from ${hrPayrollAdjustment} where ${hrPayrollAdjustment.id}=${c.id} and ${hrPayrollAdjustment.status}='approved' and ${hrPayrollAdjustment.currentCalculationId}=${p.calculationId})`
      ),
      q.insert(hrPayrollAdjustmentAcknowledgement).values({
        id: ackId,
        companyId: ctx.companyId,
        personId: c.personId,
        caseId: c.id,
        publicationId: p.id,
        publicationVersion: p.version,
        contentVersion: p.contentVersion,
        userId: ctx.userId,
        membershipId: ctx.membershipId,
        acknowledgedAt: Date.now(),
      }),
    ]
  );
}
