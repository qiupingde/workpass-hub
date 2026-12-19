import {
  and,
  desc,
  eq,
  getTableColumns,
  inArray,
  sql,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrPerson,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import {
  hrAdvance,
  hrAllocation,
  hrOperationReceipt,
  hrPayment,
  hrPayroll,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditEvent,
  auditLogValues,
  HrError,
  permissionGuard,
  requirePerson,
  validateAssignment,
} from '../core';
import { fullAdvanceCashIsProven } from './advance-cash-guard';
import {
  futureCashPayrollApprovalGuard,
  stagedInstallmentPayrollApprovalGuard,
} from './advance-installment-staged';
import {
  cents,
  changed,
  claim,
  Data,
  day,
  event,
  identity,
  idSchema,
  meta,
  note,
  paymentInput,
  payrollLines,
  positiveCents,
  requestKey,
  requiredNote,
  row,
  today,
  version,
} from './shared';
import { assignmentGuard } from './time-scope';
import { previousOperation, write } from './write';

export async function payrollCommands(
  ctx: HrContext,
  action: string,
  raw: Data
) {
  const changeReason = z
    .string()
    .trim()
    .max(2000)
    .optional()
    .parse(raw.changeReason);
  if (action === 'payroll.create') {
    assertPermission(ctx, 'payroll.write');
    const data = z
      .object({
        personId: idSchema,
        period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        grossCents: cents.default(0),
        otherDeductionsCents: cents.default(0),
        lines: payrollLines.optional(),
        notes: note.default(''),
        idempotencyKey: requestKey,
      })
      .parse(raw);
    const lines = data.lines ?? [
      {
        type: 'earning' as const,
        label: 'Gross pay',
        amountCents: data.grossCents,
      },
      ...(data.otherDeductionsCents
        ? [
            {
              type: 'deduction' as const,
              label: 'Other deductions',
              amountCents: data.otherDeductionsCents,
            },
          ]
        : []),
    ];
    data.grossCents = cents.parse(
      lines
        .filter((l) => l.type === 'earning')
        .reduce((total, l) => total + l.amountCents, 0)
    );
    data.otherDeductionsCents = cents.parse(
      lines
        .filter((l) => l.type === 'deduction')
        .reduce((total, l) => total + l.amountCents, 0)
    );
    if (data.otherDeductionsCents > data.grossCents)
      throw new Error('Deductions cannot exceed gross pay');
    const prior = await previousOperation(ctx, action, {
      ...data,
      changeReason,
    });
    if (prior) return prior;
    await requirePerson(ctx, data.personId);
    const id = getUuid();
    return write(ctx, action, { ...data, changeReason }, { id }, (q) => [
      q.insert(hrPayroll).values({
        id,
        companyId: ctx.companyId,
        personId: data.personId,
        period: data.period,
        grossCents: data.grossCents,
        otherDeductionsCents: data.otherDeductionsCents,
        linesJson: JSON.stringify(lines),
        notes: data.notes,
        ...meta(ctx),
      }),
      q.insert(hrTimeline).values(
        event(
          ctx,
          data.personId,
          action,
          '工资结算草稿已登记',
          'payroll',
          id,
          today(),
          {
            period: data.period,
            grossCents: data.grossCents,
            otherDeductionsCents: data.otherDeductionsCents,
            lines,
          }
        )
      ),
    ]);
  }
  if (action === 'payroll.save') {
    assertPermission(ctx, 'payroll.write');
    const data = identity
      .extend({
        lines: payrollLines,
        notes: note.default(''),
        labelTranslationFormat: z.literal('v1').optional(),
        idempotencyKey: requestKey.optional(),
      })
      .parse(raw);
    const prior = await previousOperation(ctx, action, {
      ...data,
      changeReason,
    });
    if (prior) return prior;
    const payroll = await row(ctx, hrPayroll, data.id);
    const existingLines = payrollLines.parse(JSON.parse(payroll.linesJson));
    if (
      data.labelTranslationFormat !== 'v1' &&
      existingLines.some(
        (line) => Object.keys(line.labelTranslations ?? {}).length
      )
    )
      throw new HrError(
        'This payroll contains translated labels. Upgrade the payroll editor before changing it.',
        409
      );
    const grossCents = cents.parse(
      data.lines
        .filter((l) => l.type === 'earning')
        .reduce((total, l) => total + l.amountCents, 0)
    );
    const otherDeductionsCents = cents.parse(
      data.lines
        .filter((l) => l.type === 'deduction')
        .reduce((total, l) => total + l.amountCents, 0)
    );
    return write(
      ctx,
      action,
      { ...data, changeReason },
      { id: data.id },
      (q) => [
        claim(
          ctx,
          hrPayroll,
          payroll.id,
          data.version,
          and(
            eq(hrPayroll.status, 'draft'),
            sql`${hrPayroll.allocatedCents} + ${otherDeductionsCents} <= ${grossCents}`
          )
        ),
        q
          .update(hrPayroll)
          .set({
            ...changed(hrPayroll),
            grossCents,
            otherDeductionsCents,
            linesJson: JSON.stringify(data.lines),
            notes: data.notes,
          })
          .where(eq(hrPayroll.id, payroll.id)),
        q.insert(hrTimeline).values(
          event(
            ctx,
            payroll.personId,
            action,
            '工资明细已更新',
            'payroll',
            payroll.id,
            today(),
            {
              period: payroll.period,
              grossCents,
              otherDeductionsCents,
              lines: data.lines,
              previousLines: JSON.parse(payroll.linesJson),
            }
          )
        ),
      ]
    );
  }
  if (action === 'payroll.allocate') {
    assertPermission(ctx, 'payroll.write');
    const data = z
      .object({
        payrollId: idSchema,
        advanceId: idSchema,
        amountCents: positiveCents,
        version,
        advanceVersion: version,
        idempotencyKey: requestKey,
      })
      .parse(raw);
    const prior = await previousOperation(ctx, action, {
      ...data,
      changeReason,
    });
    if (prior) return prior;
    const [payroll, advance] = await Promise.all([
      row(ctx, hrPayroll, data.payrollId),
      row(ctx, hrAdvance, data.advanceId),
    ]);
    if (payroll.personId !== advance.personId)
      throw new Error('Payroll and advance must belong to the same person');
    const id = getUuid();
    const cashAsOf = today();
    return write(ctx, action, { ...data, changeReason }, { id }, (q) => [
      claim(
        ctx,
        hrPayroll,
        payroll.id,
        data.version,
        and(
          eq(hrPayroll.status, 'draft'),
          sql`${hrPayroll.otherDeductionsCents} + ${hrPayroll.allocatedCents} + ${data.amountCents} <= ${hrPayroll.grossCents}`
        )
      ),
      claim(
        ctx,
        hrAdvance,
        advance.id,
        data.advanceVersion,
        and(
          eq(hrAdvance.status, 'disbursed'),
          sql`${hrAdvance.allocatedCents} + ${hrAdvance.refundedCents} + ${data.amountCents} <= ${hrAdvance.amountCents}`
        )
      ),
      guard({
        table: hrAdvance,
        column: 'currency',
        where: and(
          eq(hrAdvance.id, advance.id),
          eq(hrAdvance.companyId, ctx.companyId)
        ),
        require: sql`${hrAdvance.disbursedOn} is null or ${hrAdvance.disbursedOn} <= ${cashAsOf}`,
        message:
          'Advance disbursement is dated in the future and cannot yet fund payroll.',
      }),
      guard({
        table: hrAdvance,
        column: 'reason',
        where: and(
          eq(hrAdvance.id, advance.id),
          eq(hrAdvance.companyId, ctx.companyId)
        ),
        require: fullAdvanceCashIsProven(cashAsOf),
        message:
          'Advance payment records do not match the disbursed amount. Review the cash history.',
      }),
      q
        .update(hrPayroll)
        .set({
          ...changed(hrPayroll),
          allocatedCents: sql`${hrPayroll.allocatedCents} + ${data.amountCents}`,
        })
        .where(eq(hrPayroll.id, payroll.id)),
      q
        .update(hrAdvance)
        .set({
          ...changed(hrAdvance),
          allocatedCents: sql`${hrAdvance.allocatedCents} + ${data.amountCents}`,
        })
        .where(eq(hrAdvance.id, advance.id)),
      q.insert(hrAllocation).values({
        id,
        companyId: ctx.companyId,
        personId: payroll.personId,
        payrollId: payroll.id,
        advanceId: advance.id,
        amountCents: data.amountCents,
        ...meta(ctx),
      }),
      q.insert(hrTimeline).values(
        event(
          ctx,
          payroll.personId,
          action,
          '工资预支抵扣已预留',
          'allocation',
          id,
          today(),
          {
            payrollId: payroll.id,
            advanceId: advance.id,
            period: payroll.period,
            amountCents: data.amountCents,
          }
        )
      ),
    ]);
  }
  if (action === 'payroll.unallocate') {
    assertPermission(ctx, 'payroll.write');
    const data = identity
      .extend({ reason: requiredNote, idempotencyKey: requestKey.optional() })
      .parse(raw);
    const prior = await previousOperation(ctx, action, {
      ...data,
      changeReason,
    });
    if (prior) return prior;
    const allocation = await row(ctx, hrAllocation, data.id);
    const [payroll, advance] = await Promise.all([
      row(ctx, hrPayroll, allocation.payrollId),
      row(ctx, hrAdvance, allocation.advanceId),
    ]);
    return write(
      ctx,
      action,
      { ...data, changeReason },
      { id: data.id },
      (q) => [
        claim(
          ctx,
          hrAllocation,
          allocation.id,
          data.version,
          eq(hrAllocation.status, 'reserved')
        ),
        claim(
          ctx,
          hrPayroll,
          payroll.id,
          payroll.version,
          eq(hrPayroll.status, 'draft')
        ),
        claim(ctx, hrAdvance, advance.id, advance.version),
        q
          .update(hrPayroll)
          .set({
            ...changed(hrPayroll),
            allocatedCents: sql`${hrPayroll.allocatedCents} - ${allocation.amountCents}`,
          })
          .where(eq(hrPayroll.id, payroll.id)),
        q
          .update(hrAdvance)
          .set({
            ...changed(hrAdvance),
            allocatedCents: sql`${hrAdvance.allocatedCents} - ${allocation.amountCents}`,
          })
          .where(eq(hrAdvance.id, advance.id)),
        q
          .update(hrAllocation)
          .set({
            ...changed(hrAllocation),
            status: 'reversed',
            reversedAt: Date.now(),
            reversedBy: ctx.userId,
            reversalReason: data.reason,
          })
          .where(eq(hrAllocation.id, allocation.id)),
        q.insert(hrTimeline).values(
          event(
            ctx,
            allocation.personId,
            action,
            '工资预支抵扣已撤销',
            'allocation',
            allocation.id,
            today(),
            {
              payrollId: payroll.id,
              advanceId: advance.id,
              amountCents: allocation.amountCents,
              reason: data.reason,
            }
          )
        ),
      ]
    );
  }
  if (action === 'payroll.approve') {
    assertPermission(ctx, 'payroll.approve');
    const data = identity
      .extend({
        ruleReviewNote: requiredNote,
        idempotencyKey: requestKey.optional(),
      })
      .parse(raw);
    const prior = await previousOperation(ctx, action, {
      ...data,
      changeReason,
    });
    if (prior) return prior;
    const payroll = await row(ctx, hrPayroll, data.id);
    // Source and adjustment payrolls are rejected by their own workflow guard in write().
    if (payroll.mode === 'legacy_manual' && !payroll.adjustmentCaseId)
      await assertIndependentLegacyApprover(ctx, payroll);
    const person = await requirePerson(ctx, payroll.personId);
    const [company] = await db()
      .select()
      .from(hrCompany)
      .where(eq(hrCompany.id, ctx.companyId));
    if (!company) throw new Error('Company not found');
    const allocations = await db()
      .select()
      .from(hrAllocation)
      .where(
        and(
          eq(hrAllocation.companyId, ctx.companyId),
          eq(hrAllocation.payrollId, payroll.id),
          eq(hrAllocation.status, 'reserved')
        )
      );
    const reviewedAt = Date.now();
    const snapshot = {
      person: {
        id: person.id,
        fullName: person.fullName,
        personnelCode: person.personnelCode,
      },
      company: { id: company.id, name: company.name, uen: company.uen },
      payrollId: payroll.id,
      period: payroll.period,
      currency: payroll.currency,
      lines: JSON.parse(payroll.linesJson),
      grossCents: payroll.grossCents,
      otherDeductionsCents: payroll.otherDeductionsCents,
      allocatedCents: payroll.allocatedCents,
      netCents:
        payroll.grossCents -
        payroll.otherDeductionsCents -
        payroll.allocatedCents,
      allocations: allocations.map((a: typeof hrAllocation.$inferSelect) => ({
        id: a.id,
        advanceId: a.advanceId,
        amountCents: a.amountCents,
      })),
      reviewedAt,
      reviewedBy: ctx.userId,
      ruleReviewNote: data.ruleReviewNote,
    };
    return write(
      ctx,
      action,
      { ...data, changeReason },
      { id: data.id },
      (q) => [
        claim(
          ctx,
          hrPayroll,
          payroll.id,
          data.version,
          eq(hrPayroll.status, 'draft')
        ),
        claim(ctx, hrPerson, person.id, person.version),
        futureCashPayrollApprovalGuard(ctx, payroll.id),
        stagedInstallmentPayrollApprovalGuard(
          ctx,
          payroll.id,
          data.version,
          allocations
        ),
        guard({
          table: hrCompany,
          column: 'name',
          where: eq(hrCompany.id, ctx.companyId),
          require: eq(hrCompany.version, company.version),
          message: 'Company details changed. Refresh before approving payroll.',
        }),
        q
          .update(hrPayroll)
          .set({
            ...changed(hrPayroll),
            status: 'approved',
            reviewedBy: ctx.userId,
            reviewedAt,
            ruleReviewNote: data.ruleReviewNote,
            snapshotJson: JSON.stringify(snapshot),
          })
          .where(eq(hrPayroll.id, payroll.id)),
        q
          .update(hrAllocation)
          .set({ ...changed(hrAllocation), status: 'settled' })
          .where(
            and(
              eq(hrAllocation.companyId, ctx.companyId),
              eq(hrAllocation.payrollId, payroll.id),
              eq(hrAllocation.status, 'reserved')
            )
          ),
        q.insert(hrTimeline).values(
          event(
            ctx,
            payroll.personId,
            action,
            '工资结算已审核',
            'payroll',
            payroll.id,
            today(),
            {
              period: payroll.period,
              grossCents: payroll.grossCents,
              lines: JSON.parse(payroll.linesJson),
              advanceDeductionCents: payroll.allocatedCents,
              netCents:
                payroll.grossCents -
                payroll.otherDeductionsCents -
                payroll.allocatedCents,
              ruleReviewNote: data.ruleReviewNote,
            }
          )
        ),
      ]
    );
  }
  if (action === 'payroll.void') {
    assertPermission(ctx, 'payroll.approve');
    const data = identity
      .extend({ reason: requiredNote, idempotencyKey: requestKey.optional() })
      .parse(raw);
    const prior = await previousOperation(ctx, action, {
      ...data,
      changeReason,
    });
    if (prior) return prior;
    const payroll = await row(ctx, hrPayroll, data.id);
    const allocations = await db()
      .select()
      .from(hrAllocation)
      .where(
        and(
          eq(hrAllocation.companyId, ctx.companyId),
          eq(hrAllocation.payrollId, payroll.id),
          inArray(hrAllocation.status, ['reserved', 'settled'])
        )
      );
    return write(
      ctx,
      action,
      { ...data, changeReason },
      { id: data.id },
      (q) => [
        claim(
          ctx,
          hrPayroll,
          payroll.id,
          data.version,
          and(
            inArray(hrPayroll.status, ['draft', 'approved']),
            eq(hrPayroll.paidCents, 0),
            eq(hrPayroll.bankReservedCents, 0)
          )
        ),
        ...allocations.flatMap((a: typeof hrAllocation.$inferSelect) => [
          q
            .update(hrAdvance)
            .set({
              ...changed(hrAdvance),
              allocatedCents: sql`${hrAdvance.allocatedCents} - ${a.amountCents}`,
            })
            .where(
              and(
                eq(hrAdvance.id, a.advanceId),
                eq(hrAdvance.companyId, ctx.companyId)
              )
            ),
          q
            .update(hrAllocation)
            .set({
              ...changed(hrAllocation),
              status: 'reversed',
              reversedAt: Date.now(),
              reversedBy: ctx.userId,
              reversalReason: data.reason,
            })
            .where(eq(hrAllocation.id, a.id)),
        ]),
        q
          .update(hrPayroll)
          .set({
            ...changed(hrPayroll),
            status: 'void',
            allocatedCents: 0,
            voidReason: data.reason,
          })
          .where(eq(hrPayroll.id, payroll.id)),
        q.insert(hrTimeline).values(
          event(
            ctx,
            payroll.personId,
            action,
            '工资结算已作废，抵扣已恢复',
            'payroll',
            payroll.id,
            today(),
            {
              period: payroll.period,
              reason: data.reason,
              allocationIds: allocations.map(
                (a: typeof hrAllocation.$inferSelect) => a.id
              ),
            }
          )
        ),
      ]
    );
  }
  throw new Error('Unsupported HR operations command');
}

/**
 * Maker-checker for legacy manual payroll, matching the source workflow
 * (payroll-settlement/approval.ts): the creator, anyone who edited the lines or
 * reserved an advance recovery on this draft, and the beneficiary cannot
 * approve it. Later edits bump the payroll version, so the version claim in
 * the approval batch keeps this check atomic.
 */
export async function legacyPayrollMakers(
  ctx: HrContext,
  payrollIds: string[]
): Promise<Set<string>> {
  const makers = new Set<string>();
  const uniqueIds = [...new Set(payrollIds)];
  // D1 permits 100 parameters per statement; reserve room for scope predicates.
  for (let offset = 0; offset < uniqueIds.length; offset += 80) {
    const ids = uniqueIds.slice(offset, offset + 80);
    const [edits, allocations] = await Promise.all([
      db()
        .select({ payrollId: hrAuditLog.entityId })
        .from(hrAuditLog)
        .where(
          and(
            eq(hrAuditLog.companyId, ctx.companyId),
            eq(hrAuditLog.entityType, 'payroll'),
            eq(hrAuditLog.action, 'payroll.save'),
            eq(hrAuditLog.actorUserId, ctx.userId),
            inArray(hrAuditLog.entityId, ids)
          )
        ),
      db()
        .select({ payrollId: hrAllocation.payrollId })
        .from(hrAllocation)
        .where(
          and(
            eq(hrAllocation.companyId, ctx.companyId),
            eq(hrAllocation.createdBy, ctx.userId),
            eq(hrAllocation.status, 'reserved'),
            inArray(hrAllocation.payrollId, ids)
          )
        ),
    ]);
    for (const row of [...edits, ...allocations]) makers.add(row.payrollId);
  }
  return makers;
}

async function assertIndependentLegacyApprover(
  ctx: HrContext,
  payroll: typeof hrPayroll.$inferSelect
) {
  if (payroll.createdBy === ctx.userId || payroll.personId === ctx.personId)
    throw new HrError(
      'The payroll creator and beneficiary cannot approve this payroll.',
      403
    );
  if ((await legacyPayrollMakers(ctx, [payroll.id])).has(payroll.id))
    throw new HrError(
      'Whoever edited this payroll or reserved its advance recovery cannot approve it.',
      403
    );
}
