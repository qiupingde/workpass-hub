import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrCompany } from '@/config/db/hr-core-schema';
import { hrLeaveRevocation } from '@/config/db/hr-leave-entitlement-schema';
import {
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { hrLeaveSourceCorrection } from '@/config/db/hr-leave-source-correction-schema';
import {
  hrLeaveSourceMonthActive,
  hrLeaveSourceMonthAssignment,
  hrLeaveSourceMonthRevocation,
} from '@/config/db/hr-leave-source-month-schema';
import { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';
import { hrLeaveSourcePublication } from '@/config/db/hr-leave-source-publication-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollLineage } from '@/config/db/hr-payroll-adjustment-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { prepareManagedDecision } from '../leave-management/requests';
import { payrollRowProtectsRange } from '../payroll-windows/protection';
import { previewLateUnpaidValuation } from './late-leave-valuation';
import { persist, previous } from './persistence';
import {
  boundedJson,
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

const intent = z
  .object({
    kind: z.enum(['late_leave', 'revocation']),
    requestId: id,
    revocationId: id.optional(),
  })
  .strict()
  .refine(
    (v) => (v.kind === 'revocation') === !!v.revocationId,
    'Revocation identity is required only for a revocation.'
  );
const draftInput = z
  .object({
    intent,
    expectedSourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    reason,
    idempotencyKey: key,
  })
  .strict();
const savedEstimate = z
  .object({
    signedDeltaCents: z.number().int().min(-100000000).max(100000000),
    targetNetCents: z.number().int(),
    netPaidCents: z.number().int().nonnegative(),
    payableCents: z.number().int().nonnegative(),
    recoverableCents: z.number().int().nonnegative(),
    bankReservedCents: z.number().int().nonnegative(),
  })
  .passthrough();

// Old deployments can continue using the existing payroll paths before the
// additive migration; new endpoints fail closed with an actionable message.
async function requireCorrectionSchema(ctx: HrContext) {
  const [row] = await db()
    .select({
      ready: sql<number>`exists(select 1 from sqlite_master where type='table' and name='hr_leave_source_correction')`,
    })
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId))
    .limit(1);
  if (!Number(row?.ready))
    throw new HrError(
      'Leave source corrections require the database migration.',
      503
    );
}
async function postingSchemaReady(ctx: HrContext) {
  const [row] = await db()
    .select({
      ready: sql<number>`exists(select 1 from sqlite_master where type='table' and name='hr_leave_source_posting') and exists(select 1 from sqlite_master where type='table' and name='hr_leave_source_return')`,
    })
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId))
    .limit(1);
  return !!Number(row?.ready);
}

/** Preview a source; posting is restricted to the separately reviewed supported case. */
export async function prepareLeaveSource(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  await requireCorrectionSchema(ctx);
  const data = intent.parse(raw);
  const [request] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.id, data.requestId)
      )
    )
    .limit(1);
  if (!request) throw new HrError('Leave request was not found.', 404);
  if (ctx.personId && ctx.personId === request.personId)
    throw new HrError('You cannot prepare your own payroll correction.', 403);
  const [revocation] = data.revocationId
    ? await db()
        .select()
        .from(hrLeaveRevocation)
        .where(
          and(
            eq(hrLeaveRevocation.companyId, ctx.companyId),
            eq(hrLeaveRevocation.id, data.revocationId),
            eq(hrLeaveRevocation.requestId, request.id),
            eq(hrLeaveRevocation.personId, request.personId)
          )
        )
        .limit(1)
    : [];
  if (data.kind === 'late_leave' && request.status !== 'pending')
    throw new HrError('The late leave request must still be pending.', 409);
  if (
    data.kind === 'revocation' &&
    (!revocation ||
      revocation.status !== 'pending' ||
      request.status !== 'approved' ||
      revocation.requestVersion !== request.version)
  )
    throw new HrError(
      'The leave revocation changed. Refresh before continuing.',
      409
    );
  const where = payrollRowProtectsRange(
    ctx,
    sql`${request.personId}`,
    sql`${request.startOn}`,
    sql`${request.endOn}`
  );
  const payrolls: Array<typeof hrPayroll.$inferSelect> = await db()
    .select()
    .from(hrPayroll)
    .where(where)
    .orderBy(hrPayroll.id)
    .limit(101);
  if (!payrolls.length)
    throw new HrError('No approved payroll protects this leave period.', 409);
  if (payrolls.length > 100)
    throw new HrError('Too many payroll periods to prepare a correction.', 422);
  const managedWhere = and(
    eq(hrLeaveManagedRequest.companyId, ctx.companyId),
    eq(hrLeaveManagedRequest.requestId, request.id)
  )!;
  const segmentWhere = and(
    eq(hrLeaveSegment.companyId, ctx.companyId),
    eq(hrLeaveSegment.requestId, request.id)
  )!;
  let managed: Array<typeof hrLeaveManagedRequest.$inferSelect> = [];
  let segments: Array<typeof hrLeaveSegment.$inferSelect> = [];
  let estimate:
    | Awaited<ReturnType<typeof previewLateUnpaidValuation>>
    | undefined;
  if (
    data.kind === 'late_leave' &&
    request.leaveType === 'unpaid' &&
    payrolls.length === 1 &&
    payrolls[0]!.mode === 'source'
  ) {
    managed = await db()
      .select()
      .from(hrLeaveManagedRequest)
      .where(managedWhere)
      .limit(1);
    segments = await db()
      .select()
      .from(hrLeaveSegment)
      .where(segmentWhere)
      .orderBy(hrLeaveSegment.date)
      .limit(32);
    if (managed.length && segments.length) {
      try {
        estimate = await previewLateUnpaidValuation(
          ctx,
          payrolls[0]!.id,
          request.id,
          segments
        );
      } catch (error) {
        if (!(error instanceof HrError) || error.status !== 409) throw error;
        // Unknown historical terms and unsupported cases remain blocked.
      }
    }
  }
  const snapshot = {
    kind: data.kind,
    request: {
      id: request.id,
      personId: request.personId,
      version: request.version,
      status: request.status,
      startOn: request.startOn,
      endOn: request.endOn,
      leaveType: request.leaveType,
    },
    revocation: revocation
      ? {
          id: revocation.id,
          version: revocation.version,
          requestVersion: revocation.requestVersion,
          status: revocation.status,
        }
      : null,
    payrolls: payrolls.map((p) => ({
      id: p.id,
      version: p.version,
      period: p.period,
      mode: p.mode,
      windowId: p.windowId,
      currentCalculationId: p.currentCalculationId,
      status: p.status,
      paidCents: p.paidCents,
      bankReservedCents: p.bankReservedCents,
    })),
    estimate: estimate
      ? {
          signedDeltaCents: estimate.signedDeltaCents,
          targetEarnedCents: estimate.targetEarnedCents,
          targetNetCents: estimate.targetNetCents,
          netPaidCents: estimate.netPaidCents,
          payableCents: estimate.payableCents,
          recoverableCents: estimate.recoverableCents,
          bankReservedCents: estimate.bankReservedCents,
          originalFingerprint: estimate.originalFingerprint,
          ledgerFingerprint: estimate.ledgerFingerprint,
          targetValuationFingerprint: estimate.targetValuationFingerprint,
          targetAtoms: estimate.targetAtoms,
          managed: managed[0],
          segments,
        }
      : null,
  };
  const sourceFingerprint = hash(snapshot);
  boundedJson(snapshot);
  const guards = () => [
    payrollGuard(
      ctx,
      sql`exists(select 1 from ${hrLeaveRequest} where ${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.id}=${request.id} and ${hrLeaveRequest.personId}=${request.personId} and ${hrLeaveRequest.version}=${request.version} and ${hrLeaveRequest.status}=${request.status})`
    ),
    revocation &&
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveRevocation} where ${hrLeaveRevocation.companyId}=${ctx.companyId} and ${hrLeaveRevocation.id}=${revocation.id} and ${hrLeaveRevocation.requestId}=${request.id} and ${hrLeaveRevocation.version}=${revocation.version} and ${hrLeaveRevocation.status}='pending')`
      ),
    payrollGuard(
      ctx,
      setCondition(hrPayroll, where, payrolls, [
        'id',
        'version',
        'personId',
        'period',
        'mode',
        'status',
        'windowId',
        'currentCalculationId',
        'paidCents',
        'bankReservedCents',
      ])
    ),
    ...(estimate
      ? [
          ...estimate.guards(),
          payrollGuard(
            ctx,
            setCondition(hrLeaveManagedRequest, managedWhere, managed, [
              'requestId',
              'snapshotJson',
              'durationMinutes',
            ])
          ),
          payrollGuard(
            ctx,
            setCondition(hrLeaveSegment, segmentWhere, segments, [
              'id',
              'requestId',
              'date',
              'startMinute',
              'endMinute',
              'chargeMinutes',
            ])
          ),
        ]
      : []),
  ];
  await manager(ctx);
  return {
    data,
    request,
    snapshot,
    estimate,
    sourceFingerprint,
    guards,
    result: {
      kind: data.kind,
      requestId: request.id,
      personId: request.personId,
      sourceFingerprint,
      preliminaryEstimate: estimate
        ? {
            signedDeltaCents: estimate.signedDeltaCents,
            currency: estimate.currency,
            targetNetCents: estimate.targetNetCents,
            netPaidCents: estimate.netPaidCents,
            payableCents: estimate.payableCents,
            recoverableCents: estimate.recoverableCents,
            bankReservedCents: estimate.bankReservedCents,
          }
        : null,
      payrolls: snapshot.payrolls.map(
        ({ paidCents, bankReservedCents, ...p }) => ({
          ...p,
          hasPayment: paidCents > 0,
          hasBankReservation: bankReservedCents > 0,
        })
      ),
      // A preview cannot itself authorize a posting; a distinct final reviewer
      // must evaluate the saved draft and current settlement.
      status: 'blocked' as const,
      blockers: ['leave_source_requires_independent_draft_review'],
      canApprove: false,
    },
  };
}

export async function createLeaveSourceDraft(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  const input = draftInput.parse(raw);
  const replay = await previous(ctx, 'leaveSource.draft.create', input);
  if (replay) return replay;
  const prepared = await prepareLeaveSource(ctx, input.intent);
  if (prepared.sourceFingerprint !== input.expectedSourceFingerprint)
    throw new HrError('Payroll or leave changed. Preview again.', 409);
  const [existing] = await db()
    .select({ id: hrLeaveSourceCorrection.id })
    .from(hrLeaveSourceCorrection)
    .where(
      and(
        eq(hrLeaveSourceCorrection.companyId, ctx.companyId),
        eq(hrLeaveSourceCorrection.requestId, prepared.request.id),
        eq(hrLeaveSourceCorrection.status, 'draft')
      )
    )
    .limit(1);
  if (existing)
    throw new HrError(
      'A correction draft already exists for this leave request.',
      409
    );
  const caseId = getUuid(),
    now = Date.now();
  return persist(
    ctx,
    'leaveSource.draft.create',
    input,
    { entity: 'adjustment', id: caseId, caseId, version: 1 },
    prepared.request.personId,
    (q) => [
      ...prepared.guards(),
      payrollGuard(
        ctx,
        sql`not exists(select 1 from ${hrLeaveSourceCorrection} where ${hrLeaveSourceCorrection.companyId}=${ctx.companyId} and ${hrLeaveSourceCorrection.requestId}=${prepared.request.id} and ${hrLeaveSourceCorrection.status}='draft')`,
        'A correction draft already exists for this leave request.'
      ),
      q.insert(hrLeaveSourceCorrection).values({
        id: caseId,
        companyId: ctx.companyId,
        personId: prepared.request.personId,
        requestId: prepared.request.id,
        revocationId: prepared.data.revocationId ?? null,
        kind: prepared.data.kind,
        status: 'draft',
        sourceFingerprint: prepared.sourceFingerprint,
        snapshotJson: boundedJson(prepared.snapshot),
        reason: input.reason,
        version: 1,
        createdBy: ctx.userId,
        createdAt: now,
        updatedAt: now,
      }),
    ]
  );
}

export async function leaveSourceDetail(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  await requireCorrectionSchema(ctx);
  const data = z.object({ id }).strict().parse(raw);
  const [row] = await db()
    .select()
    .from(hrLeaveSourceCorrection)
    .where(
      and(
        eq(hrLeaveSourceCorrection.companyId, ctx.companyId),
        eq(hrLeaveSourceCorrection.id, data.id)
      )
    )
    .limit(1);
  if (!row || (ctx.personId && ctx.personId === row.personId))
    throw new HrError('Leave correction was not found.', 404);
  let saved: { estimate: z.infer<typeof savedEstimate> | null };
  try {
    saved = z
      .object({ estimate: savedEstimate.nullable() })
      .passthrough()
      .parse(JSON.parse(row.snapshotJson));
    if (hash(saved) !== row.sourceFingerprint)
      throw new Error('snapshot changed');
    const e = saved.estimate;
    if (
      e &&
      (e.targetNetCents !==
        e.netPaidCents + e.payableCents - e.recoverableCents ||
        (e.payableCents > 0 && e.recoverableCents > 0))
    )
      throw new Error('invalid settlement');
    // New drafts include a self-consistent frozen target valuation as a
    // foundation for later atomic posting. Earlier drafts remain readable.
    if (e && ('targetAtoms' in e || 'targetValuationFingerprint' in e)) {
      const proof = z
        .object({
          targetAtoms: z
            .array(
              z
                .object({
                  originalLineId: z.string().min(1),
                  type: z.enum(['earning', 'deduction']),
                  allocatedCents: z.number().int().min(0).max(100000000),
                })
                .passthrough()
            )
            .max(10031),
          targetValuationFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
          targetEarnedCents: z.number().int().min(0).max(100000000),
        })
        .passthrough()
        .parse(e);
      if (hash(proof.targetAtoms) !== proof.targetValuationFingerprint)
        throw new Error('target valuation changed');
      const lines = new Map<string, (typeof proof.targetAtoms)[number]>();
      for (const atom of proof.targetAtoms) {
        const prior = lines.get(atom.originalLineId);
        if (
          prior &&
          (prior.type !== atom.type ||
            prior.allocatedCents !== atom.allocatedCents)
        )
          throw new Error('inconsistent line');
        lines.set(atom.originalLineId, atom);
      }
      if (
        [...lines.values()].reduce(
          (sum, atom) =>
            sum + (atom.type === 'earning' ? 1 : -1) * atom.allocatedCents,
          0
        ) !== proof.targetEarnedCents
      )
        throw new Error('unreconciled target');
    }
  } catch {
    throw new HrError(
      'The frozen leave correction snapshot cannot be verified.',
      409
    );
  }
  const hasPostingSchema = await postingSchemaReady(ctx);
  const [posting] = hasPostingSchema
    ? await db()
        .select({
          id: hrLeaveSourcePosting.id,
          lineageId: hrLeaveSourcePosting.lineageId,
          targetFingerprint: hrLeaveSourcePosting.targetFingerprint,
        })
        .from(hrLeaveSourcePosting)
        .where(
          and(
            eq(hrLeaveSourcePosting.companyId, ctx.companyId),
            eq(hrLeaveSourcePosting.correctionId, row.id)
          )
        )
        .limit(1)
    : [];
  const [sourcePublication] = posting
    ? await db()
        .select({
          id: hrLeaveSourcePublication.id,
          version: hrLeaveSourcePublication.version,
          status: hrLeaveSourcePublication.status,
        })
        .from(hrLeaveSourcePublication)
        .where(
          and(
            eq(hrLeaveSourcePublication.companyId, ctx.companyId),
            eq(hrLeaveSourcePublication.postingId, posting.id),
            eq(hrLeaveSourcePublication.status, 'published')
          )
        )
        .limit(1)
    : [];
  const [activeMonth] = posting
    ? await db()
        .select({
          id: hrLeaveSourceMonthAssignment.id,
          version: hrLeaveSourceMonthAssignment.version,
          status: hrLeaveSourceMonthAssignment.status,
          postingMonth: hrLeaveSourceMonthAssignment.postingMonth,
          createdBy: hrLeaveSourceMonthAssignment.createdBy,
        })
        .from(hrLeaveSourceMonthAssignment)
        .innerJoin(
          hrLeaveSourceMonthActive,
          and(
            eq(
              hrLeaveSourceMonthActive.assignmentId,
              hrLeaveSourceMonthAssignment.id
            ),
            eq(
              hrLeaveSourceMonthActive.companyId,
              hrLeaveSourceMonthAssignment.companyId
            ),
            eq(
              hrLeaveSourceMonthActive.postingId,
              hrLeaveSourceMonthAssignment.postingId
            )
          )
        )
        .where(
          and(
            eq(hrLeaveSourceMonthAssignment.companyId, ctx.companyId),
            eq(hrLeaveSourceMonthAssignment.postingId, posting.id),
            eq(hrLeaveSourceMonthAssignment.status, 'approved')
          )
        )
        .limit(1)
    : [];
  const [draftMonth] =
    posting && !activeMonth
      ? await db()
          .select({
            id: hrLeaveSourceMonthAssignment.id,
            version: hrLeaveSourceMonthAssignment.version,
            status: hrLeaveSourceMonthAssignment.status,
            postingMonth: hrLeaveSourceMonthAssignment.postingMonth,
            createdBy: hrLeaveSourceMonthAssignment.createdBy,
          })
          .from(hrLeaveSourceMonthAssignment)
          .where(
            and(
              eq(hrLeaveSourceMonthAssignment.companyId, ctx.companyId),
              eq(hrLeaveSourceMonthAssignment.postingId, posting.id),
              eq(hrLeaveSourceMonthAssignment.status, 'draft')
            )
          )
          .limit(1)
      : [];
  const monthAssignment = activeMonth ?? draftMonth;
  const [monthRevocation] = activeMonth
    ? await db()
        .select({
          id: hrLeaveSourceMonthRevocation.id,
          version: hrLeaveSourceMonthRevocation.version,
          status: hrLeaveSourceMonthRevocation.status,
          createdBy: hrLeaveSourceMonthRevocation.createdBy,
        })
        .from(hrLeaveSourceMonthRevocation)
        .where(
          and(
            eq(hrLeaveSourceMonthRevocation.companyId, ctx.companyId),
            eq(hrLeaveSourceMonthRevocation.assignmentId, activeMonth.id),
            eq(hrLeaveSourceMonthRevocation.status, 'draft')
          )
        )
        .limit(1)
    : [];
  const monthHistory =
    posting && ctx.permissions.includes('finance.read')
      ? await db()
          .select({
            id: hrLeaveSourceMonthAssignment.id,
            postingMonth: hrLeaveSourceMonthAssignment.postingMonth,
            status: hrLeaveSourceMonthAssignment.status,
            createdAt: hrLeaveSourceMonthAssignment.createdAt,
            reason: hrLeaveSourceMonthAssignment.reason,
            reviewReason: hrLeaveSourceMonthAssignment.reviewReason,
            revocationReason: hrLeaveSourceMonthRevocation.reason,
            revocationReviewReason: hrLeaveSourceMonthRevocation.reviewReason,
            revoked: sql<number>`case when ${hrLeaveSourceMonthRevocation.id} is null then 0 else 1 end`,
          })
          .from(hrLeaveSourceMonthAssignment)
          .leftJoin(
            hrLeaveSourceMonthRevocation,
            and(
              eq(
                hrLeaveSourceMonthRevocation.companyId,
                hrLeaveSourceMonthAssignment.companyId
              ),
              eq(
                hrLeaveSourceMonthRevocation.assignmentId,
                hrLeaveSourceMonthAssignment.id
              ),
              eq(hrLeaveSourceMonthRevocation.status, 'approved')
            )
          )
          .where(
            and(
              eq(hrLeaveSourceMonthAssignment.companyId, ctx.companyId),
              eq(hrLeaveSourceMonthAssignment.postingId, posting.id),
              eq(hrLeaveSourceMonthAssignment.status, 'approved')
            )
          )
          .orderBy(desc(hrLeaveSourceMonthAssignment.createdAt))
          .limit(20)
      : [];

  let sourceCurrent: boolean | null = null;
  let canApprove = false;
  let currentSettlement = null;
  let sourceReturns: Array<{
    id: string;
    version: number;
    kind: string;
    status: string;
    amountCents: number;
    occurredOn: string;
    method: string;
    reference: string;
    canReverse: boolean;
  }> = [];
  if (posting) {
    const [lineage] = await db()
      .select()
      .from(hrPayrollLineage)
      .where(
        and(
          eq(hrPayrollLineage.companyId, ctx.companyId),
          eq(hrPayrollLineage.id, posting.lineageId)
        )
      )
      .limit(1);
    if (!lineage)
      throw new HrError(
        'The frozen payroll valuation cannot be verified.',
        409
      );
    const { captureSettlement, settlementDto } = await import('./financial');
    const settlement = await captureSettlement(ctx, lineage);
    currentSettlement = settlementDto(settlement, ctx);
    sourceReturns = settlement.sourceReturns.map((r) => ({
      id: r.id,
      version: r.version,
      kind: r.kind,
      status: r.status,
      amountCents: r.amountCents,
      occurredOn: r.occurredOn,
      method: r.method,
      reference: r.reference,
      canReverse:
        ctx.permissions.includes('payment.write') &&
        r.kind === 'cash_return' &&
        r.status === 'posted',
    }));
  }
  if (row.status === 'draft' && !posting) {
    try {
      const now = await prepareLeaveSource(ctx, {
        kind: row.kind,
        requestId: row.requestId,
        ...(row.revocationId ? { revocationId: row.revocationId } : {}),
      });
      sourceCurrent = now.sourceFingerprint === row.sourceFingerprint;
      const e = now.estimate;
      if (
        sourceCurrent &&
        hasPostingSchema &&
        row.createdBy !== ctx.userId &&
        row.personId !== ctx.personId &&
        ctx.permissions.includes('payroll.approve') &&
        e &&
        !e.original.lineage &&
        e.original.payroll.bankReservedCents === 0 &&
        e.netPaidCents > 0 &&
        e.netPaidCents ===
          e.original.payroll.grossCents -
            e.original.payroll.otherDeductionsCents -
            e.original.payroll.allocatedCents &&
        e.signedDeltaCents < 0 &&
        e.targetNetCents >= 0
      ) {
        const decision = await prepareManagedDecision(
          ctx,
          'review',
          {
            id: now.request.id,
            version: now.request.version,
            decision: 'approved',
            reason: 'Source correction review',
          },
          now.request,
          {
            id: 'preview-only',
            correctionId: row.id,
            payrollId: e.original.payroll.id,
          }
        );
        canApprove = !!decision;
      }
    } catch (error) {
      if (
        !(error instanceof HrError) ||
        ![403, 404, 409].includes(error.status)
      )
        throw error;
      if (sourceCurrent === null) sourceCurrent = false;
    }
  }
  await manager(ctx);
  return {
    id: row.id,
    requestId: row.requestId,
    revocationId: row.revocationId,
    personId: row.personId,
    kind: row.kind,
    status: posting ? 'approved' : row.status,
    version: row.version,
    sourceFingerprint: row.sourceFingerprint,
    createdBy: row.createdBy,
    reason: row.reason,
    sourceCurrent,
    postingId: posting?.id ?? null,
    sourcePostingFingerprint: ctx.permissions.includes('finance.read')
      ? (posting?.targetFingerprint ?? null)
      : null,
    monthAssignment: ctx.permissions.includes('finance.read')
      ? (monthAssignment ?? null)
      : null,
    monthRevocation: ctx.permissions.includes('finance.read')
      ? (monthRevocation ?? null)
      : null,
    monthHistory,
    canProposeMonthRevocation:
      !!activeMonth &&
      !monthRevocation &&
      ctx.permissions.includes('payroll.write') &&
      ctx.permissions.includes('finance.read'),
    canApproveMonthRevocation:
      !!monthRevocation &&
      monthRevocation.createdBy !== ctx.userId &&
      activeMonth?.createdBy !== ctx.userId &&
      row.createdBy !== ctx.userId &&
      ctx.permissions.includes('payroll.approve') &&
      ctx.permissions.includes('payroll.write') &&
      ctx.permissions.includes('finance.read'),
    canCancelMonthRevocation:
      !!monthRevocation &&
      ctx.permissions.includes('payroll.write') &&
      ctx.permissions.includes('finance.read'),
    canProposeMonth:
      !!posting &&
      !monthAssignment &&
      ctx.permissions.includes('payroll.write') &&
      ctx.permissions.includes('finance.read'),
    canApproveMonth:
      !!monthAssignment &&
      monthAssignment.status === 'draft' &&
      monthAssignment.createdBy !== ctx.userId &&
      row.createdBy !== ctx.userId &&
      ctx.permissions.includes('payroll.approve') &&
      ctx.permissions.includes('payroll.write') &&
      ctx.permissions.includes('finance.read'),
    canCancelMonth:
      !!monthAssignment &&
      monthAssignment.status === 'draft' &&
      ctx.permissions.includes('payroll.write') &&
      ctx.permissions.includes('finance.read'),
    sourcePublication: sourcePublication ?? null,
    canManageSourcePublication:
      !!posting &&
      ctx.permissions.includes('payroll.write') &&
      ctx.permissions.includes('finance.read'),
    currentSettlement,
    sourceReturns,
    preliminaryEstimate: saved.estimate
      ? {
          signedDeltaCents: saved.estimate.signedDeltaCents,
          targetNetCents: saved.estimate.targetNetCents,
          netPaidCents: saved.estimate.netPaidCents,
          payableCents: saved.estimate.payableCents,
          recoverableCents: saved.estimate.recoverableCents,
          bankReservedCents: saved.estimate.bankReservedCents,
          currency: 'SGD',
        }
      : null,
    blockers:
      posting || canApprove
        ? []
        : [
            'leave_source_requires_eligible_final_reviewer_or_supported_settlement',
          ],
    canApprove,
  };
}

export async function listLeaveSourceDrafts(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  await requireCorrectionSchema(ctx);
  const input = z
    .object({
      status: z.enum(['draft', 'cancelled', 'approved']).default('draft'),
      page: z.number().int().min(1).max(100000).default(1),
      pageSize: z.number().int().min(1).max(50).default(20),
    })
    .strict()
    .parse(raw);
  const hasPostingSchema = await postingSchemaReady(ctx);
  const posted = sql`exists(select 1 from ${hrLeaveSourcePosting} where ${hrLeaveSourcePosting.companyId}=${ctx.companyId} and ${hrLeaveSourcePosting.correctionId}=${hrLeaveSourceCorrection.id})`;
  const condition = and(
    eq(hrLeaveSourceCorrection.companyId, ctx.companyId),
    eq(
      hrLeaveSourceCorrection.status,
      input.status === 'approved' ? 'draft' : input.status
    ),
    hasPostingSchema
      ? input.status === 'approved'
        ? posted
        : input.status === 'draft'
          ? sql`not (${posted})`
          : undefined
      : input.status === 'approved'
        ? sql`0`
        : undefined,
    ctx.personId
      ? ne(hrLeaveSourceCorrection.personId, ctx.personId)
      : undefined
  );
  const rows = await db()
    .select({
      id: hrLeaveSourceCorrection.id,
      requestId: hrLeaveSourceCorrection.requestId,
      personId: hrLeaveSourceCorrection.personId,
      kind: hrLeaveSourceCorrection.kind,
      status: hrLeaveSourceCorrection.status,
      version: hrLeaveSourceCorrection.version,
      createdAt: hrLeaveSourceCorrection.createdAt,
    })
    .from(hrLeaveSourceCorrection)
    .where(condition)
    .orderBy(
      desc(hrLeaveSourceCorrection.createdAt),
      desc(hrLeaveSourceCorrection.id)
    )
    .limit(input.pageSize + 1)
    .offset((input.page - 1) * input.pageSize);
  await manager(ctx);
  return {
    items: rows
      .slice(0, input.pageSize)
      .map((row: typeof hrLeaveSourceCorrection.$inferSelect) => ({
        ...row,
        status: input.status,
      })),
    page: input.page,
    pageSize: input.pageSize,
    hasMore: rows.length > input.pageSize,
  };
}

export async function cancelLeaveSourceDraft(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  const input = z
    .object({ id, version, reason, idempotencyKey: key })
    .strict()
    .parse(raw);
  const replay = await previous(ctx, 'leaveSource.draft.cancel', input);
  if (replay) return replay;
  const row = await leaveSourceDetail(ctx, { id: input.id });
  if (row.status !== 'draft' || row.version !== input.version)
    throw new HrError(
      'Leave correction changed. Refresh before continuing.',
      409
    );
  const now = Date.now();
  const hasPostingSchema = await postingSchemaReady(ctx);
  return persist(
    ctx,
    'leaveSource.draft.cancel',
    input,
    {
      entity: 'adjustment',
      id: row.id,
      caseId: row.id,
      version: row.version + 1,
    },
    row.personId,
    (q) => [
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveSourceCorrection} where ${hrLeaveSourceCorrection.companyId}=${ctx.companyId} and ${hrLeaveSourceCorrection.id}=${row.id} and ${hrLeaveSourceCorrection.status}='draft' and ${hrLeaveSourceCorrection.version}=${row.version})`
      ),
      ...(hasPostingSchema
        ? [
            payrollGuard(
              ctx,
              sql`not exists(select 1 from ${hrLeaveSourcePosting} where ${hrLeaveSourcePosting.companyId}=${ctx.companyId} and ${hrLeaveSourcePosting.correctionId}=${row.id})`
            ),
          ]
        : []),
      q
        .update(hrLeaveSourceCorrection)
        .set({
          status: 'cancelled',
          cancelledAt: now,
          cancelledBy: ctx.userId,
          cancelReason: input.reason,
          updatedAt: now,
          version: row.version + 1,
        })
        .where(
          and(
            eq(hrLeaveSourceCorrection.companyId, ctx.companyId),
            eq(hrLeaveSourceCorrection.id, row.id)
          )
        ),
    ]
  );
}
