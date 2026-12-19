import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import {
  hrAllocation,
  hrPayment,
  hrPayroll,
} from '@/config/db/hr-operations-schema';
import { hrPayrollPeriod } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  prepareLegacyWindowControl,
  windowFinancialGuard,
} from '../payroll-windows/control';
import {
  CHANGED,
  HrError,
  month,
  payrollGuard,
  setCondition,
  type PayrollRow,
} from './shared';

export const PERIOD_CONFLICT =
  'Another regular payroll already exists for this person and month. Resolve the existing payroll first.';
export async function preparePayrollPeriod(
  ctx: HrContext,
  personId: string,
  value: string,
  currentPayrollId: string | null,
  allowLegacyRepair = false
) {
  const period = month.parse(value);
  const where = and(
    eq(hrPayroll.companyId, ctx.companyId),
    eq(hrPayroll.personId, personId),
    sql`${hrPayroll.windowId} is null and ${hrPayroll.adjustmentCaseId} is null`,
    eq(hrPayroll.period, period),
    sql`${hrPayroll.status}<>'void'`
  )!;
  const rows: PayrollRow[] = await db()
    .select()
    .from(hrPayroll)
    .where(where)
    .orderBy(hrPayroll.id);
  if (!allowLegacyRepair && rows.some((r) => r.id !== currentPayrollId))
    throw new HrError(PERIOD_CONFLICT, 409);
  const [old] = await db()
    .select()
    .from(hrPayrollPeriod)
    .where(
      and(
        eq(hrPayrollPeriod.companyId, ctx.companyId),
        eq(hrPayrollPeriod.personId, personId),
        eq(hrPayrollPeriod.period, period)
      )
    );
  if (
    !allowLegacyRepair &&
    old?.currentPayrollId &&
    old.currentPayrollId !== currentPayrollId
  )
    throw new HrError(PERIOD_CONFLICT, 409);
  const id = old?.id ?? getUuid();
  const windowControl = await prepareLegacyWindowControl(
    ctx,
    personId,
    period,
    allowLegacyRepair
  );
  const before = (q: ReturnType<typeof db>): AtomicStep[] => [
    ...windowControl.before(q),
    payrollGuard(ctx, setCondition(hrPayroll, where, rows), PERIOD_CONFLICT),
    ...(old
      ? [
          payrollGuard(
            ctx,
            sql`exists(select 1 from ${hrPayrollPeriod} where ${hrPayrollPeriod.id}=${old.id} and ${hrPayrollPeriod.companyId}=${ctx.companyId} and ${hrPayrollPeriod.version}=${old.version})`
          ),
        ]
      : [
          q.insert(hrPayrollPeriod).values({
            id,
            companyId: ctx.companyId,
            personId,
            period,
            state: 'open',
            currentPayrollId: null,
            chainRevision: 0,
            version: 1,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            createdBy: ctx.userId,
          }),
        ]),
  ];
  const after = (
    q: ReturnType<typeof db>,
    nextId: string | null
  ): AtomicStep[] => [
    ...windowControl.after(q),
    q
      .update(hrPayrollPeriod)
      .set({
        version: sql`${hrPayrollPeriod.version}+1`,
        chainRevision: sql`${hrPayrollPeriod.chainRevision}+1`,
        updatedAt: Date.now(),
        state: nextId
          ? 'active'
          : allowLegacyRepair &&
              rows.filter((r) => r.id !== currentPayrollId).length
            ? 'reconciliation_required'
            : 'open',
        currentPayrollId: nextId,
      })
      .where(
        and(
          eq(hrPayrollPeriod.id, id),
          eq(hrPayrollPeriod.companyId, ctx.companyId)
        )
      ),
  ];
  return { id, old, rows, before, after };
}

/** Applies inside the existing operation's atomic batch, after original receipt recovery. */
export async function prepareLegacyPayrollWrite(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  resultId: string
) {
  if (!action.startsWith('payroll.') && !action.startsWith('payment.'))
    return null;
  if (action === 'payroll.create') {
    const p = await preparePayrollPeriod(
      ctx,
      String(data.personId),
      String(data.period),
      null
    );
    return {
      before: p.before,
      after: (q: ReturnType<typeof db>) => [
        q
          .update(hrPayroll)
          .set({ periodControlId: p.id })
          .where(eq(hrPayroll.id, resultId)),
        ...p.after(q, resultId),
      ],
    };
  }
  let payrollId =
    typeof data.payrollId === 'string' ? data.payrollId : String(data.id ?? '');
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
    if (!a) throw new HrError('Payroll allocation not found.', 404);
    payrollId = a.payrollId;
  } else if (action === 'payment.reverse') {
    const [p] = await db()
      .select()
      .from(hrPayment)
      .where(
        and(
          eq(hrPayment.companyId, ctx.companyId),
          eq(hrPayment.id, String(data.id))
        )
      );
    if (!p?.payrollId) return null; // Advance reversals retain their existing separate rules.
    payrollId = p.payrollId;
  }
  const [payroll] = await db()
    .select()
    .from(hrPayroll)
    .where(
      and(eq(hrPayroll.companyId, ctx.companyId), eq(hrPayroll.id, payrollId))
    );
  if (!payroll) throw new HrError('Payroll record not found.', 404);
  if (
    payroll.mode === 'source' &&
    ['payroll.save', 'payroll.approve', 'payroll.void'].includes(action)
  )
    throw new HrError(
      'Use the source payroll workflow for this operation.',
      409
    );
  if (payroll.adjustmentCaseId) {
    if (!action.startsWith('payment.'))
      throw new HrError(
        'Use the payroll adjustment workflow for this operation.',
        409
      );
    return {
      before: (_q: ReturnType<typeof db>): AtomicStep[] => [],
      after: (_q: ReturnType<typeof db>): AtomicStep[] => [],
    };
  }
  if (payroll.windowId)
    return {
      before: (_q: ReturnType<typeof db>): AtomicStep[] => [
        windowFinancialGuard(ctx, payroll),
      ],
      after: (_q: ReturnType<typeof db>): AtomicStep[] => [],
    };
  const repair =
    payroll.mode === 'legacy_manual' &&
    (action === 'payroll.void' ||
      (action.startsWith('payment.') && payroll.status === 'approved'));
  const p = await preparePayrollPeriod(
    ctx,
    payroll.personId,
    payroll.period,
    payroll.id,
    repair
  );
  return {
    before: (q: ReturnType<typeof db>) => [
      ...p.before(q),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayroll} where ${hrPayroll.id}=${payroll.id} and ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.mode}=${payroll.mode} and ${hrPayroll.version}=${payroll.version})`,
        CHANGED
      ),
    ],
    after: (q: ReturnType<typeof db>) => [
      q
        .update(hrPayroll)
        .set({ periodControlId: p.id })
        .where(eq(hrPayroll.id, payroll.id)),
      ...p.after(
        q,
        action === 'payroll.void' || (repair && p.rows.length > 1)
          ? null
          : payroll.id
      ),
    ],
  };
}
