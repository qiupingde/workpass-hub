/** Isolated test-only maker/checker experiment. Never register this as a public route. */
import { and, desc, eq, sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAuditLog, hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrOperationReceipt,
  hrPayroll,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditLogValues,
  getContext,
  permissionGuard,
} from '../core';
import { paymentCommands } from './payment-commands';
import { capturePaymentReviewMode } from './payment-review-mode-candidate';
import { paymentReviewSessionGuard } from './payment-review-session-candidate';
import { day, idSchema, paymentInput, positiveCents, version } from './shared';
import { previousOperation, stable } from './write';

const draft = sqliteTable('hr_payment_review_candidate', {
  id: text('id').primaryKey(),
  companyId: text('company_id').notNull(),
  payrollId: text('payroll_id').notNull(),
  personId: text('person_id').notNull(),
  payrollVersion: integer('payroll_version').notNull(),
  amountCents: integer('amount_cents').notNull(),
  paidOn: text('paid_on').notNull(),
  method: text('method').notNull(),
  reference: text('reference').notNull(),
  makerId: text('maker_id').notNull(),
  status: text('status').notNull(),
  version: integer('version').notNull(),
  checkerId: text('checker_id'),
  paymentId: text('payment_id'),
  decisionReason: text('decision_reason'),
  createdAt: integer('created_at').notNull(),
});

function enabled() {
  if (
    process.env.NODE_ENV !== 'test' ||
    process.env.HR_PAYMENT_REVIEW_CANDIDATE !== '1'
  )
    throw new Error('Payment review candidate is unavailable.');
}
async function authorized(ctx: HrContext) {
  const fresh = await getContext(ctx.userId, ctx.companyId);
  if (
    fresh.membershipId !== ctx.membershipId ||
    fresh.role !== ctx.role ||
    fresh.personId !== ctx.personId
  )
    throw new Error('Membership changed.');
  assertPermission(fresh, 'payment.write');
}
const createInput = z
  .object({
    payrollId: idSchema,
    version,
    amountCents: positiveCents,
    paidOn: day,
    ...paymentInput,
  })
  .strict();
async function currentSession(ctx: HrContext, trustedSessionId?: string) {
  if (trustedSessionId)
    await atomic(() => [
      permissionGuard(ctx),
      paymentReviewSessionGuard(ctx, trustedSessionId),
    ]);
}

export async function createPaymentReviewCandidate(
  ctx: HrContext,
  raw: unknown,
  trustedSessionId?: string
) {
  enabled();
  await authorized(ctx);
  const data = createInput.parse(raw);
  const previous = await previousOperation(ctx, 'paymentReview.draft', data);
  if (previous) {
    await authorized(ctx);
    await currentSession(ctx, trustedSessionId);
    return previous;
  }
  const reviewMode = await capturePaymentReviewMode(ctx.companyId);
  if (!reviewMode?.enabled)
    throw new Error('Payment review candidate is unavailable.');
  const [p] = await db()
    .select()
    .from(hrPayroll)
    .where(
      and(
        eq(hrPayroll.companyId, ctx.companyId),
        eq(hrPayroll.id, data.payrollId)
      )
    );
  if (
    !p ||
    p.status !== 'approved' ||
    p.version !== data.version ||
    p.currency !== 'SGD' ||
    p.personId === ctx.personId ||
    p.paidCents + p.bankReservedCents + data.amountCents >
      p.grossCents - p.otherDeductionsCents - p.allocatedCents
  )
    throw new Error('Payroll is unavailable or changed.');
  const id = getUuid();
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      paymentReviewSessionGuard(ctx, trustedSessionId),
      reviewMode.guard,
      guard({
        table: hrPayroll,
        column: 'companyId',
        where: and(
          eq(hrPayroll.companyId, ctx.companyId),
          eq(hrPayroll.id, p.id)
        ),
        require: and(
          eq(hrPayroll.version, data.version),
          eq(hrPayroll.status, 'approved'),
          eq(hrPayroll.currency, 'SGD'),
          eq(hrPayroll.personId, p.personId),
          sql`${hrPayroll.paidCents}+${hrPayroll.bankReservedCents}+${data.amountCents} <= ${hrPayroll.grossCents}-${hrPayroll.otherDeductionsCents}-${hrPayroll.allocatedCents}`
        )!,
        message: 'Payroll changed.',
      }),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: data.idempotencyKey,
        action: 'paymentReview.draft',
        fingerprint: stable(data),
        resultJson: JSON.stringify({ id }),
        createdAt: Date.now(),
      }),
      q.insert(draft).values({
        id,
        companyId: ctx.companyId,
        payrollId: p.id,
        personId: p.personId,
        payrollVersion: data.version,
        amountCents: data.amountCents,
        paidOn: data.paidOn,
        method: data.method,
        reference: data.reference,
        makerId: ctx.userId,
        status: 'pending',
        version: 1,
        createdAt: Date.now(),
      }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'payment_review_candidate',
          entityId: id,
          personId: p.personId,
          action: 'paymentReview.draft',
          sensitivity: 'finance',
        })
      ),
    ]);
  } catch (error) {
    const replay = await previousOperation(ctx, 'paymentReview.draft', data);
    if (replay) {
      await authorized(ctx);
      await currentSession(ctx, trustedSessionId);
      return replay;
    }
    throw error;
  }
  return { id };
}

export async function approvePaymentReviewCandidate(
  ctx: HrContext,
  raw: unknown,
  trustedSessionId?: string
) {
  enabled();
  await authorized(ctx);
  const input = z
    .object({
      id: idSchema,
      version,
      idempotencyKey: z.string().min(8).max(120),
    })
    .strict()
    .parse(raw);
  const [r] = await db()
    .select()
    .from(draft)
    .where(and(eq(draft.companyId, ctx.companyId), eq(draft.id, input.id)));
  if (!r || r.makerId === ctx.userId || r.personId === ctx.personId)
    throw new Error('Payment review is unavailable.');
  const data = {
    payrollId: r.payrollId,
    version: r.payrollVersion,
    amountCents: r.amountCents,
    paidOn: r.paidOn,
    method: r.method,
    reference: r.reference,
    idempotencyKey: input.idempotencyKey,
  };
  const previous = await previousOperation(ctx, 'payment.create', {
    ...data,
    changeReason: undefined,
  });
  if (previous) {
    if (
      r.status !== 'posted' ||
      r.paymentId !== previous.id ||
      r.checkerId !== ctx.userId ||
      r.version !== input.version + 1
    )
      throw new Error('Payment review changed.');
    await authorized(ctx);
    await currentSession(ctx, trustedSessionId);
    return previous;
  }
  if (r.status !== 'pending' || r.version !== input.version)
    throw new Error('Payment review changed.');
  const result = await paymentCommands(
    ctx,
    'payment.create',
    data,
    (q, paymentId) => [
      paymentReviewSessionGuard(ctx, trustedSessionId),
      guard({
        table: hrCompany,
        column: 'name',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists(select 1 from ${draft} where ${draft.id}=${r.id} and ${draft.companyId}=${ctx.companyId} and ${draft.payrollId}=${r.payrollId} and ${draft.personId}=${r.personId} and ${draft.payrollVersion}=${r.payrollVersion} and ${draft.amountCents}=${r.amountCents} and ${draft.paidOn}=${r.paidOn} and ${draft.method}=${r.method} and ${draft.reference}=${r.reference} and ${draft.makerId}=${r.makerId} and ${draft.status}='pending' and ${draft.version}=${input.version}) and exists(select 1 from ${hrPayroll} where ${hrPayroll.id}=${r.payrollId} and ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.personId}=${r.personId} and ${hrPayroll.currency}='SGD' and ${hrPayroll.version}=${r.payrollVersion})`,
        message: 'Payment review changed.',
      }),
      q
        .update(draft)
        .set({
          status: 'posted',
          checkerId: ctx.userId,
          paymentId,
          version: sql`${draft.version}+1`,
        })
        .where(and(eq(draft.id, r.id), eq(draft.companyId, ctx.companyId))),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'payment_review_candidate',
          entityId: r.id,
          personId: r.personId,
          action: 'paymentReview.approve',
          sensitivity: 'finance',
        })
      ),
    ]
  );
  // payment.create may recover an earlier same-key receipt before invoking its
  // candidate guard. Only accept it if this exact draft was actually posted.
  await authorized(ctx);
  await currentSession(ctx, trustedSessionId);
  const [posted] = await db()
    .select()
    .from(draft)
    .where(and(eq(draft.companyId, ctx.companyId), eq(draft.id, r.id)));
  if (
    !posted ||
    posted.status !== 'posted' ||
    posted.paymentId !== result.id ||
    posted.checkerId !== ctx.userId ||
    posted.version !== input.version + 1
  )
    throw new Error('Payment review changed.');
  return result;
}

/** Candidate-only terminal actions; cancellation belongs to the maker and rejection
 * requires an independent, authorized, non-beneficiary reviewer. */
export async function closePaymentReviewCandidate(
  ctx: HrContext,
  raw: unknown,
  trustedSessionId?: string
) {
  enabled();
  await authorized(ctx);
  const input = z
    .object({
      id: idSchema,
      version,
      decision: z.enum(['cancel', 'reject']),
      reason: z.string().trim().min(1).max(500),
      idempotencyKey: z.string().min(8).max(120),
    })
    .strict()
    .parse(raw);
  const action = `paymentReview.${input.decision}`;
  const previous = await previousOperation(ctx, action, input);
  if (previous) {
    await authorized(ctx);
    await currentSession(ctx, trustedSessionId);
    return previous;
  }
  const [r] = await db()
    .select()
    .from(draft)
    .where(and(eq(draft.companyId, ctx.companyId), eq(draft.id, input.id)));
  if (
    !r ||
    r.status !== 'pending' ||
    r.version !== input.version ||
    (input.decision === 'cancel'
      ? r.makerId !== ctx.userId
      : r.makerId === ctx.userId || r.personId === ctx.personId)
  )
    throw new Error('Payment review is unavailable or changed.');
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      paymentReviewSessionGuard(ctx, trustedSessionId),
      guard({
        table: hrCompany,
        column: 'name',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists(select 1 from ${draft} where ${draft.id}=${r.id} and ${draft.companyId}=${ctx.companyId} and ${draft.status}='pending' and ${draft.version}=${input.version} and ${draft.makerId}=${r.makerId} and ${draft.personId}=${r.personId})`,
        message: 'Payment review changed.',
      }),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: input.idempotencyKey,
        action,
        fingerprint: stable(input),
        resultJson: JSON.stringify({ id: r.id }),
        createdAt: Date.now(),
      }),
      q
        .update(draft)
        .set({
          status: input.decision === 'cancel' ? 'cancelled' : 'rejected',
          checkerId: input.decision === 'reject' ? ctx.userId : null,
          decisionReason: input.reason,
          version: sql`${draft.version}+1`,
        })
        .where(and(eq(draft.id, r.id), eq(draft.companyId, ctx.companyId))),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'payment_review_candidate',
          entityId: r.id,
          personId: r.personId,
          action,
          reason: input.reason,
          sensitivity: 'finance',
        })
      ),
    ]);
  } catch (error) {
    const replay = await previousOperation(ctx, action, input);
    if (replay) {
      await authorized(ctx);
      await currentSession(ctx, trustedSessionId);
      return replay;
    }
    throw error;
  }
  return { id: r.id };
}

/** Isolated candidate queue for authorized finance actors. */
export async function listPaymentReviewCandidate(
  ctx: HrContext,
  trustedSessionId?: string
) {
  enabled();
  await authorized(ctx);
  const current = await capturePaymentReviewMode(ctx.companyId);
  if (!current) throw new Error('Payment review candidate is unavailable.');
  const rows: { row: typeof draft.$inferSelect; personName: string | null }[] =
    await db()
      .select({ row: draft, personName: hrPerson.fullName })
      .from(draft)
      .leftJoin(
        hrPerson,
        and(
          eq(hrPerson.id, draft.personId),
          eq(hrPerson.companyId, draft.companyId)
        )
      )
      .where(eq(draft.companyId, ctx.companyId))
      .orderBy(desc(draft.createdAt), desc(draft.id))
      .limit(101);
  await authorized(ctx);
  await atomic((q) => [
    permissionGuard(ctx),
    paymentReviewSessionGuard(ctx, trustedSessionId),
    current.guard,
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        entityType: 'payment_review_candidate_queue',
        entityId: ctx.companyId,
        action: 'paymentReview.list',
        sensitivity: 'finance',
        after: {
          count: Math.min(rows.length, 100),
          truncated: rows.length > 100,
        },
      })
    ),
  ]);
  return {
    enabled: current.enabled,
    settingVersion: current.version,
    canManageSettings:
      ctx.role === 'admin' && ctx.permissions.includes('tenant.roles.manage'),
    truncated: rows.length > 100,
    items: rows.slice(0, 100).map(({ row: r, personName }) => ({
      ...r,
      personName,
      identityEligibleToApprove:
        current.enabled &&
        r.status === 'pending' &&
        r.makerId !== ctx.userId &&
        r.personId !== ctx.personId,
      identityEligibleToCancel:
        r.status === 'pending' && r.makerId === ctx.userId,
    })),
  };
}
