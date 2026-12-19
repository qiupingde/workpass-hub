import { and, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrPayrollPaymentItem } from '@/config/db/hr-bank-export-schema';
import { hrLeaveSourceCorrection } from '@/config/db/hr-leave-source-correction-schema';
import { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';
import { hrLeaveSourceReturn } from '@/config/db/hr-leave-source-return-schema';
import {
  hrAllocation,
  hrPayment,
  hrPayroll,
} from '@/config/db/hr-operations-schema';
import {
  hrPayrollCashReturn,
  hrPayrollLineage,
  hrPayrollObligation,
  hrPayrollObligationEvent,
} from '@/config/db/hr-payroll-adjustment-schema';
import type { PayrollAdjustmentSettlement } from '@/config/hr/payroll-adjustments';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { readBatch } from '../read-batch';
import { normalizeObligations } from './math';
import {
  BANK_BLOCKED,
  boundedJson,
  CHANGED_ADJUSTMENT,
  hash,
  HrError,
  INVALID,
  payrollGuard,
  payrollRow,
  setCondition,
  type PayrollRow,
} from './shared';

export type Lineage = typeof hrPayrollLineage.$inferSelect;
export type Obligation = typeof hrPayrollObligation.$inferSelect;
export const lineageFields = [
  'id',
  'version',
  'earnedCents',
  'settledAdvanceCents',
  'returnedCents',
  'recoverableCents',
  'valuationsJson',
  'originalFingerprint',
];
export const obligationFields = [
  'id',
  'lineageId',
  'payrollId',
  'caseId',
  'sequence',
  'balanceCents',
  'releasedCents',
  'version',
];
const payrollFields = [
  'id',
  'personId',
  'status',
  'version',
  'grossCents',
  'otherDeductionsCents',
  'allocatedCents',
  'paidCents',
  'bankReservedCents',
  'adjustmentCaseId',
];
export const immutableMessage =
  'This payroll is adopted by an approved adjustment and cannot be changed or voided.';
export const net = (p: PayrollRow) =>
  p.grossCents - p.otherDeductionsCents - p.allocatedCents;
export function unadoptedCondition(ctx: HrContext, payrollId: string): SQL {
  return sql`not exists(select 1 from ${hrPayrollLineage} where ${hrPayrollLineage.companyId}=${ctx.companyId} and ${hrPayrollLineage.originalPayrollId}=${payrollId}) and not exists(select 1 from ${hrPayroll} where ${hrPayroll.id}=${payrollId} and ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.adjustmentCaseId} is not null)`;
}
export function immutableOriginalGuard(ctx: HrContext, payrollId: string) {
  return payrollGuard(
    ctx,
    unadoptedCondition(ctx, payrollId),
    immutableMessage
  );
}
export async function assertUnadopted(ctx: HrContext, payrollId: string) {
  const [r] = await db()
    .select({ id: hrPayroll.id })
    .from(hrPayroll)
    .where(
      and(
        eq(hrPayroll.companyId, ctx.companyId),
        eq(hrPayroll.id, payrollId),
        unadoptedCondition(ctx, payrollId)
      )
    );
  if (!r) throw new HrError(immutableMessage, 409);
}

export async function findLineage(ctx: HrContext, payrollId: string) {
  const [l] = await db()
    .select()
    .from(hrPayrollLineage)
    .where(
      sql`${hrPayrollLineage.companyId}=${ctx.companyId} and (${hrPayrollLineage.originalPayrollId}=${payrollId} or ${hrPayrollLineage.id} in(select ${hrPayrollObligation.lineageId} from ${hrPayrollObligation} where ${hrPayrollObligation.companyId}=${ctx.companyId} and ${hrPayrollObligation.payrollId}=${payrollId}))`
    );
  return l;
}
export async function captureSettlement(ctx: HrContext, lineage: Lineage) {
  const ow = and(
    eq(hrPayrollObligation.companyId, ctx.companyId),
    eq(hrPayrollObligation.lineageId, lineage.id)
  )!;
  const pw = sql`${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.id} in(select ${hrPayrollObligation.payrollId} from ${hrPayrollObligation} where ${ow})`;
  const cw = sql`${hrPayment.companyId}=${ctx.companyId} and ${hrPayment.payrollId} in(select ${hrPayrollObligation.payrollId} from ${hrPayrollObligation} where ${ow})`;
  const rw = and(
    eq(hrPayrollCashReturn.companyId, ctx.companyId),
    eq(hrPayrollCashReturn.lineageId, lineage.id)
  )!;
  const ew = and(
    eq(hrPayrollObligationEvent.companyId, ctx.companyId),
    eq(hrPayrollObligationEvent.lineageId, lineage.id)
  )!;
  const bw = sql`${hrPayrollPaymentItem.companyId}=${ctx.companyId} and ${hrPayrollPaymentItem.payrollId} in(select ${hrPayrollObligation.payrollId} from ${hrPayrollObligation} where ${ow})`;
  const [obligations, payrolls, payments, returns, events, bankItems] =
    await readBatch<
      [
        Obligation[],
        PayrollRow[],
        Array<typeof hrPayment.$inferSelect>,
        Array<typeof hrPayrollCashReturn.$inferSelect>,
        Array<typeof hrPayrollObligationEvent.$inferSelect>,
        Array<typeof hrPayrollPaymentItem.$inferSelect>,
      ]
    >([
      db()
        .select()
        .from(hrPayrollObligation)
        .where(ow)
        .orderBy(hrPayrollObligation.sequence),
      db().select().from(hrPayroll).where(pw).orderBy(hrPayroll.id),
      db().select().from(hrPayment).where(cw).orderBy(hrPayment.id),
      db()
        .select()
        .from(hrPayrollCashReturn)
        .where(rw)
        .orderBy(hrPayrollCashReturn.id),
      db()
        .select()
        .from(hrPayrollObligationEvent)
        .where(ew)
        .orderBy(hrPayrollObligationEvent.lineageVersion),
      db()
        .select()
        .from(hrPayrollPaymentItem)
        .where(bw)
        .orderBy(hrPayrollPaymentItem.id),
    ]);
  const sourceReturnWhere = and(
    eq(hrLeaveSourceReturn.companyId, ctx.companyId),
    eq(hrLeaveSourceReturn.lineageId, lineage.id)
  )!;
  const sourceReturns: Array<typeof hrLeaveSourceReturn.$inferSelect> =
    events.length === lineage.version - 1
      ? await db()
          .select()
          .from(hrLeaveSourceReturn)
          .where(sourceReturnWhere)
          .orderBy(hrLeaveSourceReturn.id)
      : [];
  if (
    !obligations.length ||
    obligations.length > 250 ||
    payrolls.length !== obligations.length ||
    !obligations.some(
      (o) => o.payrollId === lineage.originalPayrollId && o.sequence === 0
    ) ||
    obligations.some((o) => o.personId !== lineage.personId) ||
    payments.some(
      (p) => p.personId !== lineage.personId || p.currency !== 'SGD'
    ) ||
    returns.some((r) => r.personId !== lineage.personId) ||
    sourceReturns.some((r) => r.personId !== lineage.personId) ||
    bankItems.some((b) => b.personId !== lineage.personId) ||
    payrolls.some(
      (p) =>
        p.personId !== lineage.personId ||
        p.status !== 'approved' ||
        p.currency !== 'SGD'
    )
  )
    throw new HrError(INVALID, 409);
  for (const p of payrolls) {
    const o = obligations.find((o) => o.payrollId === p.id)!;
    const paid = payments
      .filter(
        (x) =>
          x.payrollId === p.id &&
          x.kind === 'payroll_payment' &&
          x.status === 'posted'
      )
      .reduce((n, x) => n + x.amountCents, 0);
    if (
      paid !== p.paidCents ||
      bankItems
        .filter((b) => b.payrollId === p.id && b.status === 'reserved')
        .reduce((n, b) => n + b.amountCents, 0) !== p.bankReservedCents ||
      o.balanceCents < 0 ||
      o.balanceCents > net(p) - paid ||
      p.bankReservedCents > o.balanceCents ||
      (p.id === lineage.originalPayrollId
        ? p.allocatedCents !== lineage.settledAdvanceCents
        : p.allocatedCents !== 0 || p.adjustmentCaseId !== o.caseId)
    )
      throw new HrError(INVALID, 409);
  }
  const returned = [...returns, ...sourceReturns]
    .filter((r) => r.kind === 'cash_return' && r.status === 'posted')
    .reduce((n, r) => n + r.amountCents, 0);
  const paid = payrolls.reduce((n, p) => n + p.paidCents, 0),
    bankReserved = payrolls.reduce((n, p) => n + p.bankReservedCents, 0),
    payable = obligations.reduce((n, o) => n + o.balanceCents, 0),
    target = lineage.earnedCents - lineage.settledAdvanceCents,
    netCash = paid - returned;
  if (
    returned !== lineage.returnedCents ||
    target !== netCash + payable - lineage.recoverableCents ||
    (payable > 0 && lineage.recoverableCents > 0) ||
    bankReserved > payable
  )
    throw new HrError(INVALID, 409);
  const point = {
    earnedCents: lineage.earnedCents,
    settledAdvanceCents: lineage.settledAdvanceCents,
    targetNetCents: target,
    paidCents: paid,
    returnedCents: returned,
    netCashCents: netCash,
    payableCents: payable,
    bankReservedCents: bankReserved,
    recoverableCents: lineage.recoverableCents,
    obligations: obligations.map((o) => ({
      id: o.id,
      payrollId: o.payrollId,
      balanceCents: o.balanceCents,
      releasedCents: o.releasedCents,
    })),
  };
  // Caches are usable only when their immutable, contiguous financial journal
  // reproduces the current liabilities and the independently verified real cash.
  const whole = z.number().int().min(0).max(3_100_000_000),
    money = z.number().int().min(-3_100_000_000).max(3_100_000_000);
  const pointSchema = z
    .object({
      earnedCents: whole,
      settledAdvanceCents: whole,
      targetNetCents: money,
      paidCents: whole,
      returnedCents: whole,
      netCashCents: money,
      payableCents: whole,
      bankReservedCents: whole,
      recoverableCents: whole,
      obligations: z
        .array(
          z
            .object({
              id: z.string(),
              payrollId: z.string(),
              balanceCents: whole,
              releasedCents: whole,
            })
            .strict()
        )
        .min(1)
        .max(250),
    })
    .strict();
  let previousAfter: unknown;
  let sourcePosting: typeof hrLeaveSourcePosting.$inferSelect | undefined;
  let sourceCorrection: typeof hrLeaveSourceCorrection.$inferSelect | undefined;
  try {
    // Existing lineages remain independent of migration 0027. Only a missing
    // first event can be filled by a separately validated source posting.
    if (events.length === lineage.version - 1) {
      const [posting] = await db()
        .select()
        .from(hrLeaveSourcePosting)
        .where(
          and(
            eq(hrLeaveSourcePosting.companyId, ctx.companyId),
            eq(hrLeaveSourcePosting.lineageId, lineage.id)
          )!
        )
        .limit(1);
      if (!posting) throw Error('missing source posting');
      if (sourceReturns.some((r) => r.postingId !== posting.id))
        throw Error('source return posting mismatch');
      const [correction] = await db()
        .select()
        .from(hrLeaveSourceCorrection)
        .where(
          and(
            eq(hrLeaveSourceCorrection.companyId, ctx.companyId),
            eq(hrLeaveSourceCorrection.id, posting.correctionId)
          )!
        )
        .limit(1);
      if (!correction) throw Error('missing source correction');
      // loadOriginal independently validates immutable source provenance and
      // the matching actual leave review before the journal can be trusted.
      const original = await (
        await import('./original')
      ).loadOriginal(ctx, lineage.originalPayrollId);
      if (original.lineage?.id !== lineage.id) throw Error('lineage');
      sourcePosting = posting;
      sourceCorrection = correction;
    } else if (events.length !== lineage.version) throw Error();
    const journal = sourcePosting
      ? [
          {
            personId: sourcePosting.personId,
            lineageVersion: sourcePosting.lineageVersion,
            kind: 'leave_source',
            beforeJson: sourcePosting.beforeJson,
            afterJson: sourcePosting.afterJson,
          },
          ...events,
        ]
      : events;
    if (journal.length !== lineage.version) throw Error();
    for (let i = 0; i < journal.length; i++) {
      const event = journal[i]!,
        before = pointSchema.parse(JSON.parse(event.beforeJson)),
        after = pointSchema.parse(JSON.parse(event.afterJson));
      if (
        event.personId !== lineage.personId ||
        event.lineageVersion !== i + 1 ||
        (i === 0 && !['revaluation', 'leave_source'].includes(event.kind)) ||
        (i > 0 && event.kind === 'leave_source') ||
        (i > 0 && hash(before) !== hash(previousAfter))
      )
        throw Error();
      if (event.kind === 'leave_source') {
        const estimate = JSON.parse(sourceCorrection!.snapshotJson).estimate;
        if (
          !sourcePosting ||
          !estimate ||
          before.earnedCents + sourcePosting.signedDeltaCents !==
            after.earnedCents ||
          after.earnedCents !== estimate.targetEarnedCents ||
          before.paidCents !== estimate.netPaidCents ||
          before.returnedCents !== 0 ||
          before.bankReservedCents !== estimate.bankReservedCents ||
          before.paidCents !== after.paidCents ||
          before.returnedCents !== after.returnedCents ||
          before.bankReservedCents !== after.bankReservedCents
        )
          throw Error('source transition');
      }
      for (const p of [before, after])
        if (
          p.earnedCents - p.settledAdvanceCents !== p.targetNetCents ||
          p.paidCents - p.returnedCents !== p.netCashCents ||
          p.targetNetCents !==
            p.netCashCents + p.payableCents - p.recoverableCents ||
          (p.payableCents > 0 && p.recoverableCents > 0) ||
          p.bankReservedCents > p.payableCents ||
          p.settledAdvanceCents !== lineage.settledAdvanceCents ||
          p.obligations.reduce((n, o) => n + o.balanceCents, 0) !==
            p.payableCents ||
          new Set(p.obligations.map((o) => o.id)).size !== p.obligations.length
        )
          throw Error();
      previousAfter = after;
    }
    if (hash(previousAfter) !== hash(point)) throw Error();
  } catch {
    throw new HrError(INVALID, 409);
  }
  return {
    lineage,
    obligations,
    payrolls,
    payments,
    returns,
    sourceReturns,
    point,
    guards: () => [
      payrollGuard(
        ctx,
        setCondition(hrPayrollObligationEvent, ew, events, [
          'id',
          'personId',
          'lineageVersion',
          'kind',
          'referenceId',
          'beforeJson',
          'afterJson',
        ]),
        CHANGED_ADJUSTMENT
      ),
      ...(sourcePosting
        ? [
            payrollGuard(
              ctx,
              setCondition(
                hrLeaveSourcePosting,
                and(
                  eq(hrLeaveSourcePosting.companyId, ctx.companyId),
                  eq(hrLeaveSourcePosting.lineageId, lineage.id)
                )!,
                [sourcePosting],
                [
                  'id',
                  'companyId',
                  'personId',
                  'correctionId',
                  'requestId',
                  'payrollId',
                  'lineageId',
                  'originalFingerprint',
                  'targetFingerprint',
                  'targetAtomsJson',
                  'signedDeltaCents',
                  'lineageVersion',
                  'beforeJson',
                  'afterJson',
                  'reviewerId',
                  'approvedAt',
                ]
              ),
              CHANGED_ADJUSTMENT
            ),
          ]
        : []),
      payrollGuard(
        ctx,
        setCondition(hrPayrollPaymentItem, bw, bankItems, [
          'id',
          'personId',
          'version',
          'status',
          'amountCents',
          'paymentId',
        ]),
        CHANGED_ADJUSTMENT
      ),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayrollLineage} where ${hrPayrollLineage.id}=${lineage.id} and ${hrPayrollLineage.companyId}=${ctx.companyId} and ${hrPayrollLineage.version}=${lineage.version})`,
        CHANGED_ADJUSTMENT
      ),
      payrollGuard(
        ctx,
        setCondition(hrPayrollObligation, ow, obligations, obligationFields),
        CHANGED_ADJUSTMENT
      ),
      payrollGuard(
        ctx,
        setCondition(hrPayroll, pw, payrolls, payrollFields),
        CHANGED_ADJUSTMENT
      ),
      payrollGuard(
        ctx,
        setCondition(hrPayment, cw, payments, [
          'id',
          'version',
          'kind',
          'status',
          'amountCents',
          'payrollId',
          'reversesPaymentId',
        ]),
        CHANGED_ADJUSTMENT
      ),
      payrollGuard(
        ctx,
        setCondition(hrPayrollCashReturn, rw, returns, [
          'id',
          'version',
          'status',
          'kind',
          'amountCents',
          'reversesId',
        ]),
        CHANGED_ADJUSTMENT
      ),
      ...(events.length === lineage.version - 1
        ? [
            payrollGuard(
              ctx,
              setCondition(
                hrLeaveSourceReturn,
                sourceReturnWhere,
                sourceReturns,
                [
                  'id',
                  'companyId',
                  'personId',
                  'lineageId',
                  'postingId',
                  'version',
                  'status',
                  'kind',
                  'amountCents',
                  'reversesId',
                ]
              ),
              CHANGED_ADJUSTMENT
            ),
          ]
        : []),
    ],
  };
}
export type Settlement = Awaited<ReturnType<typeof captureSettlement>>;
export function settlementDto(
  s: Settlement,
  ctx: HrContext
): PayrollAdjustmentSettlement {
  return {
    availability: 'available',
    observedAt: Date.now(),
    earnedCents: s.point.earnedCents,
    settledAdvanceCents: s.point.settledAdvanceCents,
    targetNetCents: s.point.targetNetCents,
    paidCents: s.point.paidCents,
    returnedCents: s.point.returnedCents,
    netCashCents: s.point.netCashCents,
    payableCents: s.point.payableCents,
    bankReservedCents: s.point.bankReservedCents,
    availableToPayCents: s.point.payableCents - s.point.bankReservedCents,
    recoverableCents: s.point.recoverableCents,
    version: s.lineage.version,
    canRecordReturn:
      ctx.permissions.includes('payment.write') && s.point.recoverableCents > 0,
  };
}
export function unavailableSettlement(): PayrollAdjustmentSettlement {
  return {
    availability: 'unavailable',
    observedAt: Date.now(),
    earnedCents: null,
    settledAdvanceCents: null,
    targetNetCents: null,
    paidCents: null,
    returnedCents: null,
    netCashCents: null,
    payableCents: null,
    bankReservedCents: null,
    availableToPayCents: null,
    recoverableCents: null,
    version: null,
    canRecordReturn: false,
  };
}
export interface CashChange {
  payrollId: string;
  paidDelta: number;
  reservedDelta: number;
}
export interface FinancialPlan {
  before: () => AtomicStep[];
  after: (q: ReturnType<typeof db>) => AtomicStep[];
}
/** Called before legacy cash/bank writes; every absence and full lineage set is guarded atomically. */
export async function prepareCashTransition(
  ctx: HrContext,
  changes: CashChange[],
  kind: string,
  referenceId: string
): Promise<FinancialPlan> {
  const groups = new Map<string, { lineage: Lineage; changes: CashChange[] }>();
  const absence: AtomicStep[] = [];
  for (const change of changes) {
    const l = await findLineage(ctx, change.payrollId);
    if (!l) {
      absence.push(
        payrollGuard(
          ctx,
          sql`not exists(select 1 from ${hrPayrollLineage} where ${hrPayrollLineage.companyId}=${ctx.companyId} and ${hrPayrollLineage.originalPayrollId}=${change.payrollId}) and not exists(select 1 from ${hrPayrollObligation} where ${hrPayrollObligation.companyId}=${ctx.companyId} and ${hrPayrollObligation.payrollId}=${change.payrollId}) and exists(select 1 from ${hrPayroll} where ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.id}=${change.payrollId} and ${hrPayroll.adjustmentCaseId} is null)`,
          CHANGED_ADJUSTMENT
        )
      );
      continue;
    }
    const g = groups.get(l.id) ?? { lineage: l, changes: [] as CashChange[] };
    g.changes.push(change);
    groups.set(l.id, g);
  }
  const plans: Array<{
    s: Settlement;
    balances: ReturnType<typeof normalizeObligations>;
    point: Settlement['point'];
  }> = [];
  for (const g of groups.values()) {
    const s = await captureSettlement(ctx, g.lineage);
    if (g.changes.some((c) => c.paidDelta < 0) && s.point.bankReservedCents > 0)
      throw new HrError(BANK_BLOCKED, 409);
    const nextPayrolls = s.payrolls.map((p) => {
      const c = g.changes
        .filter((c) => c.payrollId === p.id)
        .reduce(
          (v, c) => ({
            paidDelta: v.paidDelta + c.paidDelta,
            reservedDelta: v.reservedDelta + c.reservedDelta,
          }),
          { paidDelta: 0, reservedDelta: 0 }
        );
      return {
        ...p,
        paidCents: p.paidCents + c.paidDelta,
        bankReservedCents: p.bankReservedCents + c.reservedDelta,
        paidDelta: c.paidDelta,
      };
    });
    const input = s.obligations.map((o) => {
      const p = nextPayrolls.find((p) => p.id === o.payrollId)!;
      if (p.paidCents < 0 || p.bankReservedCents < 0)
        throw new HrError(CHANGED_ADJUSTMENT, 409);
      const balance = o.balanceCents - Math.max(0, p.paidDelta);
      if (balance < 0 || (p.paidDelta >= 0 && p.bankReservedCents > balance))
        throw new HrError(
          'Payment exceeds the current unpaid obligation.',
          409
        );
      return {
        id: o.id,
        sequence: o.sequence,
        balanceCents: balance,
        capacityCents: net(p) - p.paidCents,
      };
    });
    const paid = nextPayrolls.reduce((n, p) => n + p.paidCents, 0),
      bank = nextPayrolls.reduce((n, p) => n + p.bankReservedCents, 0),
      balanced = normalizeObligations(
        s.point.targetNetCents,
        paid - s.point.returnedCents,
        input,
        bank
      );
    if (
      balanced.unallocatedCents ||
      nextPayrolls.some(
        (p) =>
          p.bankReservedCents >
          balanced.balances.find(
            (b) => b.id === s.obligations.find((o) => o.payrollId === p.id)!.id
          )!.balanceCents
      )
    )
      throw new HrError(
        'Original bank instruction exceeds the current payable obligation.',
        409
      );
    plans.push({
      s,
      balances: balanced,
      point: {
        ...s.point,
        paidCents: paid,
        netCashCents: paid - s.point.returnedCents,
        bankReservedCents: bank,
        payableCents: balanced.payable,
        recoverableCents: balanced.recoverable,
        obligations: s.obligations.map((o) => ({
          ...s.point.obligations.find((x) => x.id === o.id)!,
          balanceCents: balanced.balances.find((b) => b.id === o.id)!
            .balanceCents,
        })),
      },
    });
  }
  return {
    before: () => [...absence, ...plans.flatMap((p) => p.s.guards())],
    after: (q) =>
      plans.flatMap((p) =>
        applySettlementTransition(
          q,
          ctx,
          p.s,
          p.balances,
          p.point,
          kind,
          referenceId
        )
      ),
  };
}
export function applySettlementTransition(
  q: ReturnType<typeof db>,
  ctx: HrContext,
  s: Settlement,
  balanced: ReturnType<typeof normalizeObligations>,
  point: Settlement['point'],
  kind: string,
  referenceId: string
): AtomicStep[] {
  return [
    ...s.obligations.map((o) => {
      const b = balanced.balances.find((b) => b.id === o.id)!;
      return q
        .update(hrPayrollObligation)
        .set({
          balanceCents: b.balanceCents,
          version: o.version + 1,
          updatedAt: Date.now(),
        })
        .where(eq(hrPayrollObligation.id, o.id));
    }),
    q
      .update(hrPayrollLineage)
      .set({
        returnedCents: point.returnedCents,
        recoverableCents: balanced.recoverable,
        version: s.lineage.version + 1,
        updatedAt: Date.now(),
      })
      .where(eq(hrPayrollLineage.id, s.lineage.id)),
    q.insert(hrPayrollObligationEvent).values({
      id: getUuid(),
      companyId: ctx.companyId,
      personId: s.lineage.personId,
      lineageId: s.lineage.id,
      lineageVersion: s.lineage.version + 1,
      kind,
      referenceId,
      beforeJson: boundedJson(s.point),
      afterJson: boundedJson(point),
      createdAt: Date.now(),
      createdBy: ctx.userId,
    }),
  ];
}
export async function currentObligation(ctx: HrContext, p: PayrollRow) {
  const l = await findLineage(ctx, p.id);
  if (!l && p.adjustmentCaseId) throw new HrError(INVALID, 409);
  if (!l)
    return {
      lineage: null,
      settlement: null,
      balanceCents: p.status === 'approved' ? net(p) - p.paidCents : 0,
    };
  const settlement = await captureSettlement(ctx, l),
    o = settlement.obligations.find((o) => o.payrollId === p.id);
  if (!o) throw new HrError(INVALID, 409);
  return { lineage: l, settlement, balanceCents: o.balanceCents };
}
/** Legacy mutation integration: preserve old receipt recovery before entering this function. */
export async function prepareLegacyAdjustmentWrite(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  resultId: string
): Promise<FinancialPlan | null> {
  if (!action.startsWith('payment.') && !action.startsWith('payroll.'))
    return null;
  let payrollId = String(data.payrollId ?? data.id ?? '');
  if (action === 'payroll.create') return null;
  if (action === 'payroll.unallocate') {
    const [a] = await db()
      .select()
      .from(hrAllocation)
      .where(
        and(
          eq(hrAllocation.companyId, ctx.companyId),
          eq(hrAllocation.id, String(data.id))
        )
      );
    if (!a) throw new HrError('Allocation not found.', 404);
    payrollId = a.payrollId;
  }
  if (action === 'payment.reverse') {
    const [p] = await db()
      .select()
      .from(hrPayment)
      .where(
        and(
          eq(hrPayment.companyId, ctx.companyId),
          eq(hrPayment.id, String(data.id))
        )
      );
    if (!p?.payrollId) return null;
    return prepareCashTransition(
      ctx,
      [{ payrollId: p.payrollId, paidDelta: -p.amountCents, reservedDelta: 0 }],
      action,
      resultId
    );
  }
  if (action === 'payment.create')
    return prepareCashTransition(
      ctx,
      [{ payrollId, paidDelta: Number(data.amountCents), reservedDelta: 0 }],
      action,
      resultId
    );
  await assertUnadopted(ctx, payrollId);
  return {
    before: () => [immutableOriginalGuard(ctx, payrollId)],
    after: () => [],
  };
}
