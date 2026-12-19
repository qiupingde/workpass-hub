import { and, eq, inArray, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  claimAudit,
  claimOutbox,
  claimPaymentAllocation,
  claimRequest,
} from '@/config/db/hr-claim-schema';
import {
  hrAdvance,
  hrAllocation,
  hrPayroll,
} from '@/config/db/hr-operations-schema';
import {
  hrPayrollCalculation,
  hrPayrollSourceClaim,
} from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertUnadopted,
  immutableOriginalGuard,
} from '../payroll-adjustments/financial';
import { requireV1Payroll } from '../payroll-windows/compatibility';
import { prepareWindowControl } from '../payroll-windows/control';
import { prepareWindowReversal } from '../payroll-windows/ledger';
import { preparePayrollWindowSources } from '../payroll-windows/sources';
import { parseWindowIntent } from '../payroll-windows/validation';
import { calculationSteps } from './calculation-store';
import { preparePayrollPeriod } from './period';
import { persist, previous } from './persistence';
import {
  CHANGED,
  HrError,
  manager,
  payrollGuard,
  payrollRow,
  setCondition,
} from './shared';
import { preparePayrollSources } from './sources';
import {
  assertPublicPayroll,
  noInternalStagedPayroll,
} from './staged-public-guard';
import { identitySchema, parseIntent } from './validation';

export async function voidPayroll(
  ctx: HrContext,
  action: 'void' | 'voidAndReopen',
  raw: unknown,
  windowV2 = false
) {
  await manager(ctx, 'payroll.approve');
  const data = identitySchema.parse(raw),
    replay = await previous(ctx, action, data);
  if (replay) return replay;
  const payroll = await payrollRow(ctx, data.id);
  await assertPublicPayroll(ctx, payroll.id);
  await assertUnadopted(ctx, payroll.id);
  if (!windowV2) requireV1Payroll(payroll);
  if (
    payroll.mode !== 'source' ||
    !['draft', 'approved'].includes(payroll.status) ||
    payroll.version !== data.version ||
    payroll.paidCents !== 0 ||
    payroll.bankReservedCents !== 0
  )
    throw new HrError(
      'Only unpaid source payroll without bank reservations can be voided or reopened.',
      409
    );

  const expenseSources: Array<typeof hrPayrollSourceClaim.$inferSelect> =
    await db()
      .select()
      .from(hrPayrollSourceClaim)
      .where(
        and(
          eq(hrPayrollSourceClaim.companyId, ctx.companyId),
          eq(hrPayrollSourceClaim.payrollId, payroll.id),
          eq(hrPayrollSourceClaim.sourceKind, 'expense_claim'),
          eq(hrPayrollSourceClaim.status, 'active')
        )
      );
  const expenseAllocations: Array<typeof claimPaymentAllocation.$inferSelect> =
    await db()
      .select()
      .from(claimPaymentAllocation)
      .where(
        and(
          eq(claimPaymentAllocation.companyId, ctx.companyId),
          eq(claimPaymentAllocation.sourceKind, 'payroll'),
          eq(claimPaymentAllocation.sourceId, payroll.id),
          eq(claimPaymentAllocation.state, 'reserved')
        )
      );
  if (expenseSources.length || expenseAllocations.length) {
    if (
      ctx.role !== 'finance' ||
      !ctx.permissions.includes('payment.write') ||
      !ctx.permissions.includes('finance.read')
    )
      throw new HrError(
        'Finance authorization is required to release reimbursement sources.',
        403
      );
    if (action === 'voidAndReopen')
      throw new HrError(
        'Void this payroll and create a new draft to reselect reimbursement sources.',
        409
      );
    if (
      expenseSources.length !== expenseAllocations.length ||
      expenseSources.some(
        (c) =>
          !expenseAllocations.some(
            (a) =>
              a.requestId === c.sourceId &&
              a.amountCents ===
                Number(
                  (JSON.parse(c.snapshotJson) as { amountCents: number })
                    .amountCents
                )
          )
      )
    )
      throw new HrError(CHANGED, 409);
  }
  const expenseIds = expenseAllocations.map((a) => a.requestId);
  const expenseRows: Array<typeof claimRequest.$inferSelect> = expenseIds.length
    ? await db()
        .select()
        .from(claimRequest)
        .where(
          and(
            eq(claimRequest.companyId, ctx.companyId),
            inArray(claimRequest.id, expenseIds)
          )
        )
    : [];
  if (
    expenseRows.length !== expenseIds.length ||
    expenseAllocations.some(
      (a) =>
        !expenseRows.some(
          (r) =>
            r.id === a.requestId &&
            r.personId === payroll.personId &&
            r.status === 'approved' &&
            r.paidCents === 0 &&
            r.allocatedCents === a.amountCents
        )
    )
  )
    throw new HrError(CHANGED, 409);
  const where = sql`${hrAllocation.companyId}=${ctx.companyId} and ${hrAllocation.payrollId}=${payroll.id} and ${hrAllocation.status} in ('reserved','settled')`;
  const allocations: Array<typeof hrAllocation.$inferSelect> = await db()
    .select()
    .from(hrAllocation)
    .where(where);
  const advanceWhere = sql`${hrAdvance.companyId}=${ctx.companyId} and ${hrAdvance.id} in(select value from json_each(${JSON.stringify(allocations.map((a) => a.advanceId))}))`;
  const advances: Array<typeof hrAdvance.$inferSelect> = await db()
    .select()
    .from(hrAdvance)
    .where(advanceWhere);
  if (
    allocations.some(
      (a) =>
        !advances.some(
          (v) => v.id === a.advanceId && v.personId === payroll.personId
        )
    )
  )
    throw new HrError(CHANGED, 409);
  const [calculation] = await db()
    .select()
    .from(hrPayrollCalculation)
    .where(
      and(
        eq(hrPayrollCalculation.companyId, ctx.companyId),
        eq(hrPayrollCalculation.id, payroll.currentCalculationId ?? '')
      )
    );
  if (!calculation) throw new HrError(CHANGED, 409);
  const windowIntent = payroll.windowId
    ? parseWindowIntent(JSON.parse(calculation.inputJson))
    : null;
  const period = windowIntent
    ? await prepareWindowControl(
        ctx,
        payroll.personId,
        windowIntent.window,
        payroll
      )
    : await preparePayrollPeriod(
        ctx,
        payroll.personId,
        payroll.period,
        payroll.id
      );
  const reversal = payroll.windowId
    ? await prepareWindowReversal(ctx, payroll)
    : null;
  if (reversal?.blocked)
    throw new HrError(
      'This payroll has a later monthly component allocation. Reverse later unpaid windows first.',
      409
    );
  // Reopening prepares current sources, excluding only this payroll's claims; it never copies settled allocations.
  const p =
    action === 'voidAndReopen'
      ? windowIntent
        ? await preparePayrollWindowSources(ctx, windowIntent, payroll, {
            excludeAllocations: true,
            headOverrides: reversal?.reversedHeads,
          })
        : await preparePayrollSources(
            ctx,
            parseIntent(JSON.parse(calculation.inputJson)),
            payroll,
            { excludeAllocations: true }
          )
      : null;
  if (p && !p.result.totals)
    throw new HrError(
      'Current payroll sources are blocked. Void this payroll, resolve its sources, then create a new draft.',
      409
    );
  const nextId = p ? getUuid() : null,
    nextCalculationId = p ? getUuid() : null,
    now = Date.now();
  return persist(
    ctx,
    action,
    data,
    {
      entity: 'payroll',
      id: payroll.id,
      version: payroll.version + 1,
      payrollId: payroll.id,
      reopenedPayrollId: nextId,
    },
    payroll.personId,
    (q) => [
      payrollGuard(
        ctx,
        noInternalStagedPayroll(ctx, payroll.id),
        'Experimental staged payroll requires review.'
      ),
      immutableOriginalGuard(ctx, payroll.id),
      ...period.before(q),
      ...(p ? p.guards() : []),
      ...(expenseIds.length
        ? [
            payrollGuard(
              ctx,
              setCondition(
                claimRequest,
                sql`${claimRequest.companyId}=${ctx.companyId} and ${claimRequest.id} in(select value from json_each(${JSON.stringify(expenseIds)}))`,
                expenseRows,
                [
                  'id',
                  'version',
                  'status',
                  'personId',
                  'amountCents',
                  'paidCents',
                  'allocatedCents',
                ]
              )
            ),
            payrollGuard(
              ctx,
              setCondition(
                claimPaymentAllocation,
                sql`${claimPaymentAllocation.companyId}=${ctx.companyId} and ${claimPaymentAllocation.sourceKind}='payroll' and ${claimPaymentAllocation.sourceId}=${payroll.id} and ${claimPaymentAllocation.state}='reserved'`,
                expenseAllocations,
                ['id', 'version', 'requestId', 'amountCents', 'state']
              )
            ),
          ]
        : []),
      payrollGuard(ctx, setCondition(hrAllocation, where, allocations)),
      payrollGuard(ctx, setCondition(hrAdvance, advanceWhere, advances)),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayroll} where ${hrPayroll.id}=${payroll.id} and ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.version}=${data.version} and ${hrPayroll.status} in ('draft','approved') and ${hrPayroll.mode}='source' and ${hrPayroll.paidCents}=0 and ${hrPayroll.bankReservedCents}=0)`
      ),
      ...(reversal ? reversal.steps(q) : []),
      ...allocations.flatMap((a) => [
        q
          .update(hrAdvance)
          .set({
            allocatedCents: sql`${hrAdvance.allocatedCents}-${a.amountCents}`,
            version: sql`${hrAdvance.version}+1`,
            updatedAt: now,
          })
          .where(
            and(
              eq(hrAdvance.companyId, ctx.companyId),
              eq(hrAdvance.id, a.advanceId)
            )
          ),
        q
          .update(hrAllocation)
          .set({
            status: 'reversed',
            version: sql`${hrAllocation.version}+1`,
            updatedAt: now,
            reversedAt: now,
            reversedBy: ctx.userId,
            reversalReason: data.reason,
          })
          .where(eq(hrAllocation.id, a.id)),
      ]),
      ...expenseAllocations.flatMap((a) => {
        const r = expenseRows.find((row) => row.id === a.requestId)!,
          nextVersion = r.version + 1;
        return [
          q
            .update(claimRequest)
            .set({ allocatedCents: 0, version: nextVersion, updatedAt: now })
            .where(
              and(
                eq(claimRequest.companyId, ctx.companyId),
                eq(claimRequest.id, r.id)
              )
            ),
          q
            .update(claimPaymentAllocation)
            .set({ state: 'released', version: a.version + 1 })
            .where(
              and(
                eq(claimPaymentAllocation.companyId, ctx.companyId),
                eq(claimPaymentAllocation.id, a.id)
              )
            ),
          q.insert(claimAudit).values({
            id: getUuid(),
            companyId: ctx.companyId,
            requestId: r.id,
            actorUserId: ctx.userId,
            action: 'payment.payroll.release',
            version: nextVersion,
            reason: data.reason,
            createdAt: now,
          }),
          q.insert(claimOutbox).values({
            id: getUuid(),
            companyId: ctx.companyId,
            requestId: r.id,
            eventKey: `claim:${r.id}:${nextVersion}:payment.payroll.release`,
            kind: 'payment.payroll.release',
            createdAt: now,
          }),
        ];
      }),
      q
        .update(hrPayrollSourceClaim)
        .set({ status: 'released', releasedAt: now, releasedBy: ctx.userId })
        .where(
          and(
            eq(hrPayrollSourceClaim.companyId, ctx.companyId),
            eq(hrPayrollSourceClaim.payrollId, payroll.id),
            eq(hrPayrollSourceClaim.status, 'active')
          )
        ),
      q
        .update(hrPayroll)
        .set({
          status: 'void',
          allocatedCents: 0,
          version: payroll.version + 1,
          updatedAt: now,
          voidReason: data.reason,
        })
        .where(eq(hrPayroll.id, payroll.id)),
      ...(p && nextId && nextCalculationId
        ? [
            q.insert(hrPayroll).values({
              id: nextId,
              companyId: ctx.companyId,
              personId: payroll.personId,
              period: payroll.period,
              mode: 'source',
              periodControlId: payroll.windowId ? null : period.id,
              windowId: payroll.windowId,
              replacesPayrollId: payroll.id,
              currentCalculationId: null,
              grossCents: p.result.totals!.grossCents,
              otherDeductionsCents: p.result.totals!.otherDeductionsCents,
              allocatedCents: 0,
              status: 'draft',
              version: 1,
              linesJson: JSON.stringify(
                p.result.lines.map((l) => ({
                  type: l.type,
                  label: l.label,
                  amountCents: l.amountCents,
                }))
              ),
              notes: p.base.intent.managementNote,
              createdAt: now,
              updatedAt: now,
              createdBy: ctx.userId,
            }),
            ...calculationSteps(
              ctx,
              q,
              p,
              nextId,
              nextCalculationId,
              1,
              windowIntent ? { input: windowIntent } : undefined
            ),
            q
              .update(hrPayroll)
              .set({ currentCalculationId: nextCalculationId })
              .where(eq(hrPayroll.id, nextId)),
          ]
        : []),
      ...period.after(q, nextId),
    ]
  );
}
