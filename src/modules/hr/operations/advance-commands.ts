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
  hrAdvanceApproval,
  hrAllocation,
  hrOperationReceipt,
  hrPayment,
  hrPayroll,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertCurrentContext,
  assertPermission,
  auditEvent,
  auditLogValues,
  permissionGuard,
  requirePerson,
  validateAssignment,
} from '../core';
import { fullAdvanceCashIsProven } from './advance-cash-guard';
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

export async function advanceCommands(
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
  if (action === 'advance.create') {
    assertPermission(ctx, 'advance.write');
    const data = z
      .object({
        personId: idSchema,
        amountCents: positiveCents,
        occurredOn: day,
        reason: requiredNote,
        idempotencyKey: requestKey,
      })
      .parse(raw);
    await requirePerson(ctx, data.personId);
    const id = getUuid();
    return write(ctx, action, { ...data, changeReason }, { id }, (q) => [
      q.insert(hrAdvance).values({
        id,
        companyId: ctx.companyId,
        personId: data.personId,
        amountCents: data.amountCents,
        occurredOn: data.occurredOn,
        reason: data.reason,
        ...meta(ctx),
      }),
      q
        .insert(hrTimeline)
        .values(
          event(
            ctx,
            data.personId,
            action,
            '预支已登记，待审核',
            'advance',
            id,
            data.occurredOn,
            { amountCents: data.amountCents, reason: data.reason }
          )
        ),
    ]);
  }
  if (action === 'advance.approve') {
    assertPermission(ctx, 'payroll.approve');
    const data = identity
      .extend({ reason: requiredNote, idempotencyKey: requestKey })
      .parse(raw);
    const prior = await previousOperation(ctx, action, {
      ...data,
      changeReason,
    });
    if (prior) {
      await assertCurrentContext(ctx);
      return prior;
    }
    const advance = await row(ctx, hrAdvance, data.id);
    if (
      advance.createdBy === ctx.userId ||
      (ctx.personId && ctx.personId === advance.personId)
    )
      throw new Error(
        'The advance must be approved by an independent reviewer.'
      );
    const approvalId = getUuid();
    return write(
      ctx,
      action,
      { ...data, changeReason },
      { id: data.id },
      (q) => [
        claim(
          ctx,
          hrAdvance,
          data.id,
          data.version,
          and(
            eq(hrAdvance.status, 'draft'),
            eq(hrAdvance.amountCents, advance.amountCents),
            eq(hrAdvance.personId, advance.personId),
            eq(hrAdvance.currency, advance.currency),
            eq(hrAdvance.occurredOn, advance.occurredOn),
            eq(hrAdvance.reason, advance.reason)
          )
        ),
        guard({
          table: hrAdvance,
          column: 'reason',
          where: and(
            eq(hrAdvance.id, data.id),
            eq(hrAdvance.companyId, ctx.companyId)
          ),
          require: sql`${hrAdvance.createdBy} <> ${ctx.userId} and not exists (select 1 from ${hrAuditLog} a where a.company_id=${ctx.companyId} and a.entity_type='advance' and a.entity_id=${data.id} and a.action in ('advance.create','advance.save') and a.actor_user_id=${ctx.userId})`,
          message: 'The advance must be approved by an independent reviewer.',
        }),
        q
          .update(hrAdvance)
          .set({ ...changed(hrAdvance), status: 'approved' })
          .where(eq(hrAdvance.id, data.id)),
        q.insert(hrAdvanceApproval).values({
          id: approvalId,
          companyId: ctx.companyId,
          advanceId: advance.id,
          personId: advance.personId,
          amountCents: advance.amountCents,
          currency: advance.currency,
          occurredOn: advance.occurredOn,
          advanceReason: advance.reason,
          advanceVersion: data.version,
          approvedBy: ctx.userId,
          approvedAt: Date.now(),
          reason: data.reason,
        }),
        q
          .insert(hrTimeline)
          .values(
            event(
              ctx,
              advance.personId,
              action,
              '预支已审核，待付款',
              'advance',
              advance.id,
              today(),
              { amountCents: advance.amountCents, reason: data.reason }
            )
          ),
      ]
    );
  }
  if (action === 'advance.save' || action === 'advance.void') {
    assertPermission(ctx, 'advance.write');
    const data = identity
      .extend({
        amountCents: positiveCents.optional(),
        occurredOn: day.optional(),
        reason: requiredNote,
      })
      .parse(raw);
    const advance = await row(ctx, hrAdvance, data.id);
    const values =
      action === 'advance.void'
        ? { status: 'void' }
        : {
            amountCents: data.amountCents ?? advance.amountCents,
            occurredOn: data.occurredOn ?? advance.occurredOn,
            reason: data.reason,
          };
    return write(
      ctx,
      action,
      { ...data, changeReason },
      { id: data.id },
      (q) => [
        claim(
          ctx,
          hrAdvance,
          data.id,
          data.version,
          action === 'advance.void'
            ? inArray(hrAdvance.status, ['draft', 'approved'])
            : eq(hrAdvance.status, 'draft')
        ),
        q
          .update(hrAdvance)
          .set({ ...changed(hrAdvance), ...values })
          .where(eq(hrAdvance.id, data.id)),
        q.insert(hrTimeline).values(
          event(
            ctx,
            advance.personId,
            action,
            action === 'advance.void' ? '预支草稿已作废' : '预支草稿已更新',
            'advance',
            advance.id,
            data.occurredOn ?? today(),
            {
              reason: data.reason,
              previousAmountCents: advance.amountCents,
              amountCents: data.amountCents ?? advance.amountCents,
            }
          )
        ),
      ]
    );
  }
  if (action === 'advance.disburse' || action === 'advance.refund') {
    assertPermission(ctx, 'advance.write');
    assertPermission(ctx, 'payment.write');
    const data = identity
      .extend({
        ...paymentInput,
        occurredOn: day,
        amountCents: positiveCents.optional(),
        reason: note.default(''),
      })
      .parse(raw);
    const prior = await previousOperation(ctx, action, {
      ...data,
      changeReason,
    });
    if (prior) {
      await assertCurrentContext(ctx);
      return prior;
    }
    const advance = await row(ctx, hrAdvance, data.id);
    const refund = action === 'advance.refund';
    if (!refund && data.occurredOn < advance.occurredOn)
      throw new Error('Disbursement date cannot be before the advance date.');
    if (refund && (!data.amountCents || !data.reason))
      throw new Error('Refund amount and reason are required');
    if (refund && !advance.disbursedOn)
      throw new Error(
        'The advance disbursement date is missing; review the record before refunding.'
      );
    if (refund && advance.disbursedOn && data.occurredOn < advance.disbursedOn)
      throw new Error(
        'Refund date cannot be before the advance disbursement date.'
      );
    if (
      !refund &&
      data.amountCents !== undefined &&
      data.amountCents !== advance.amountCents
    )
      throw new Error(
        'Enter the full advance amount. Partial advance disbursement is not supported yet.'
      );
    const amountCents = refund ? data.amountCents! : advance.amountCents;
    const paymentId = getUuid();
    return write(
      ctx,
      action,
      { ...data, changeReason },
      { id: paymentId },
      (q) => [
        claim(
          ctx,
          hrAdvance,
          data.id,
          data.version,
          refund
            ? and(
                eq(hrAdvance.status, 'disbursed'),
                sql`${hrAdvance.disbursedOn} is not null and ${hrAdvance.disbursedOn} <= ${data.occurredOn}`,
                sql`${hrAdvance.allocatedCents} + ${hrAdvance.refundedCents} + ${amountCents} <= ${hrAdvance.amountCents}`
              )
            : and(
                eq(hrAdvance.status, 'approved'),
                sql`${hrAdvance.occurredOn} <= ${data.occurredOn}`,
                eq(hrAdvance.amountCents, advance.amountCents),
                eq(hrAdvance.personId, advance.personId),
                sql`exists (select 1 from ${hrAdvanceApproval} approval where approval.company_id=${ctx.companyId} and approval.advance_id=${hrAdvance.id} and approval.person_id=${hrAdvance.personId} and approval.amount_cents=${hrAdvance.amountCents} and approval.currency=${hrAdvance.currency} and approval.occurred_on=${hrAdvance.occurredOn} and approval.advance_reason=${hrAdvance.reason})`
              )
        ),
        refund &&
          guard({
            table: hrAdvance,
            column: 'reason',
            where: and(
              eq(hrAdvance.id, data.id),
              eq(hrAdvance.companyId, ctx.companyId)
            ),
            require: fullAdvanceCashIsProven(data.occurredOn),
            message:
              'Advance payment records do not match the disbursed amount. Review the cash history.',
          }),
        q
          .update(hrAdvance)
          .set({
            ...changed(hrAdvance),
            ...(refund
              ? {
                  refundedCents: sql`${hrAdvance.refundedCents} + ${amountCents}`,
                }
              : { status: 'disbursed', disbursedOn: data.occurredOn }),
          })
          .where(eq(hrAdvance.id, data.id)),
        q.insert(hrPayment).values({
          id: paymentId,
          companyId: ctx.companyId,
          personId: advance.personId,
          advanceId: advance.id,
          kind: refund ? 'advance_refund' : 'advance_disbursement',
          amountCents,
          paidOn: data.occurredOn,
          method: data.method,
          reference: data.reference,
          reason: data.reason,
          ...meta(ctx),
        }),
        q.insert(hrTimeline).values(
          event(
            ctx,
            advance.personId,
            action,
            refund ? '预支现金归还' : '预支已付款',
            'payment',
            paymentId,
            data.occurredOn,
            {
              advanceId: advance.id,
              amountCents,
              method: data.method,
              reference: data.reference,
              reason: data.reason,
            }
          )
        ),
      ]
    );
  }
  throw new Error('Unsupported HR operations command');
}
