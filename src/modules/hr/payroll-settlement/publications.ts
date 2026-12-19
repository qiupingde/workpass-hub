import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import {
  hrPayrollAcknowledgement,
  hrPayrollPublication,
} from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { requireV1Payroll } from '../payroll-windows/compatibility';
import { persist, previous } from './persistence';
import {
  CHANGED,
  current,
  HrError,
  id,
  key,
  manager,
  payrollGuard,
  payrollRow,
  reason,
  setCondition,
  version,
} from './shared';
import { noInternalStagedPayroll } from './staged-public-guard';

const publishInput = z
  .object({
    id,
    version,
    calculationId: id,
    expectedLatestPublicationId: id.nullable(),
    confirmedRelease: z.literal(true),
    idempotencyKey: key,
  })
  .strict();
const withdrawInput = z
  .object({ publicationId: id, version, reason, idempotencyKey: key })
  .strict();
const ackInput = z
  .object({
    publicationId: id,
    publicationVersion: version,
    acknowledgedRead: z.literal(true),
    idempotencyKey: key,
  })
  .strict();
export async function publishPayroll(
  ctx: HrContext,
  raw: unknown,
  windowV2 = false
) {
  await manager(ctx);
  const data = publishInput.parse(raw),
    replay = await previous(ctx, 'publication.publish', data);
  if (replay) return replay;
  const payroll = await payrollRow(ctx, data.id);
  if (!windowV2) requireV1Payroll(payroll);
  if (
    payroll.mode !== 'source' ||
    payroll.status !== 'approved' ||
    payroll.version !== data.version ||
    payroll.currentCalculationId !== data.calculationId
  )
    throw new HrError(
      'Only the current approved source payroll can be published.',
      409
    );
  const where = and(
    eq(hrPayrollPublication.companyId, ctx.companyId),
    eq(hrPayrollPublication.payrollId, payroll.id)
  )!;
  const publications: Array<typeof hrPayrollPublication.$inferSelect> =
    await db()
      .select()
      .from(hrPayrollPublication)
      .where(where)
      .orderBy(desc(hrPayrollPublication.revision));
  if (
    (publications[0]?.id ?? null) !== data.expectedLatestPublicationId ||
    publications.some((p) => p.status === 'published')
  )
    throw new HrError(
      'The payroll publication changed. Refresh before publishing.',
      409
    );
  const pubId = getUuid(),
    now = Date.now();
  return persist(
    ctx,
    'publication.publish',
    data,
    {
      entity: 'publication',
      id: pubId,
      version: 1,
      payrollId: payroll.id,
      reopenedPayrollId: null,
    },
    payroll.personId,
    (q) => [
      payrollGuard(
        ctx,
        noInternalStagedPayroll(ctx, payroll.id),
        'Experimental staged payroll requires review.'
      ),
      payrollGuard(
        ctx,
        setCondition(hrPayrollPublication, where, publications)
      ),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayroll} where ${hrPayroll.id}=${payroll.id} and ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.version}=${data.version} and ${hrPayroll.mode}='source' and ${hrPayroll.status}='approved' and ${hrPayroll.currentCalculationId}=${data.calculationId})`
      ),
      q.insert(hrPayrollPublication).values({
        id: pubId,
        companyId: ctx.companyId,
        personId: payroll.personId,
        payrollId: payroll.id,
        calculationId: data.calculationId,
        revision: (publications[0]?.revision ?? 0) + 1,
        version: 1,
        contentVersion: 1,
        status: 'published',
        publishedAt: now,
        publishedBy: ctx.userId,
      }),
    ]
  );
}
export async function withdrawPublication(
  ctx: HrContext,
  raw: unknown,
  windowV2 = false
) {
  await manager(ctx);
  const data = withdrawInput.parse(raw),
    replay = await previous(ctx, 'publication.withdraw', data);
  if (replay) return replay;
  const [p] = await db()
    .select()
    .from(hrPayrollPublication)
    .where(
      and(
        eq(hrPayrollPublication.companyId, ctx.companyId),
        eq(hrPayrollPublication.id, data.publicationId)
      )
    );
  if (!p) throw new HrError('Payroll publication not found.', 404);
  if (!windowV2) requireV1Payroll(await payrollRow(ctx, p.payrollId));
  if (p.version !== data.version || p.status !== 'published')
    throw new HrError(CHANGED, 409);
  return persist(
    ctx,
    'publication.withdraw',
    data,
    {
      entity: 'publication',
      id: p.id,
      version: p.version + 1,
      payrollId: p.payrollId,
      reopenedPayrollId: null,
    },
    p.personId,
    (q) => [
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayrollPublication} where ${hrPayrollPublication.companyId}=${ctx.companyId} and ${hrPayrollPublication.id}=${p.id} and ${hrPayrollPublication.version}=${data.version} and ${hrPayrollPublication.status}='published')`
      ),
      q
        .update(hrPayrollPublication)
        .set({
          status: 'withdrawn',
          version: p.version + 1,
          withdrawnAt: Date.now(),
          withdrawnBy: ctx.userId,
          withdrawalReason: data.reason,
        })
        .where(eq(hrPayrollPublication.id, p.id)),
    ]
  );
}
export async function acknowledgePayroll(
  ctx: HrContext,
  raw: unknown,
  windowV2 = false
) {
  await current(ctx);
  if (
    !ctx.personId ||
    !ctx.permissions.includes('self.read') ||
    ctx.selfPayslipEnabled === false
  )
    throw new HrError('Permission denied', 403);
  const data = ackInput.parse(raw),
    replay = await previous(ctx, 'acknowledge', data);
  if (replay) return replay;
  const [p] = await db()
    .select()
    .from(hrPayrollPublication)
    .where(
      and(
        eq(hrPayrollPublication.companyId, ctx.companyId),
        eq(hrPayrollPublication.personId, ctx.personId),
        eq(hrPayrollPublication.id, data.publicationId)
      )
    );
  if (
    !p ||
    p.status !== 'published' ||
    p.contentVersion !== data.publicationVersion
  )
    throw new HrError('Payroll publication not found.', 404);
  const payroll = await payrollRow(ctx, p.payrollId);
  if (!windowV2) requireV1Payroll(payroll);
  if (
    payroll.status !== 'approved' ||
    payroll.currentCalculationId !== p.calculationId
  )
    throw new HrError('This payroll cannot be acknowledged.', 409);
  const where = and(
    eq(hrPayrollAcknowledgement.companyId, ctx.companyId),
    eq(hrPayrollAcknowledgement.publicationId, p.id),
    eq(hrPayrollAcknowledgement.userId, ctx.userId)
  )!;
  const rows: Array<typeof hrPayrollAcknowledgement.$inferSelect> = await db()
    .select()
    .from(hrPayrollAcknowledgement)
    .where(where);
  const ackId = rows[0]?.id ?? getUuid();
  return persist(
    ctx,
    'acknowledge',
    data,
    {
      entity: 'acknowledgement',
      id: ackId,
      version: p.contentVersion,
      payrollId: payroll.id,
      reopenedPayrollId: null,
    },
    p.personId,
    (q) => [
      payrollGuard(
        ctx,
        setCondition(hrPayrollAcknowledgement, where, rows, [
          'id',
          'publicationVersion',
          'personId',
        ])
      ),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayrollPublication} p join ${hrPayroll} t on t.id=p.payroll_id and t.company_id=p.company_id where p.company_id=${ctx.companyId} and p.person_id=${ctx.personId} and p.id=${p.id} and p.version=${p.version} and p.content_version=${data.publicationVersion} and p.status='published' and t.mode='source' and t.status='approved' and t.current_calculation_id=p.calculation_id)`
      ),
      ...(!rows.length
        ? [
            q.insert(hrPayrollAcknowledgement).values({
              id: ackId,
              companyId: ctx.companyId,
              personId: p.personId,
              userId: ctx.userId,
              publicationId: p.id,
              publicationVersion: p.contentVersion,
              acknowledgedAt: Date.now(),
              requestKey: data.idempotencyKey,
            }),
          ]
        : []),
    ]
  );
}
