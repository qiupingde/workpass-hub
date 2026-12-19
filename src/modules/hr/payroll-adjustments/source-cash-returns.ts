import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';
import { hrLeaveSourceReturn } from '@/config/db/hr-leave-source-return-schema';
import { hrPayrollLineage } from '@/config/db/hr-payroll-adjustment-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { singaporeToday } from '../core';
import { applySettlementTransition, captureSettlement, net } from './financial';
import { normalizeObligations } from './math';
import { persist, previous } from './persistence';
import {
  BANK_BLOCKED,
  CHANGED_ADJUSTMENT,
  date,
  HrError,
  id,
  key,
  manager,
  payrollGuard,
  reason,
  setCondition,
  stable,
  version,
} from './shared';

/** Record money actually received back; this never initiates a debit or transfer. */
export async function sourceCashReturn(
  ctx: HrContext,
  action: 'cashReturn.source.create' | 'cashReturn.source.reverse',
  raw: unknown
) {
  await manager(ctx, 'payment.write');
  const data =
    action === 'cashReturn.source.create'
      ? z
          .object({
            postingId: id,
            lineageVersion: version,
            amountCents: z.number().int().min(1).max(100000000),
            occurredOn: date,
            method: z.enum(['cash', 'bank_transfer', 'other']),
            reference: z.string().trim().max(200),
            reason,
            idempotencyKey: key,
          })
          .strict()
          .parse(raw)
      : z
          .object({
            id,
            version,
            lineageVersion: version,
            occurredOn: date,
            reason,
            idempotencyKey: key,
          })
          .strict()
          .parse(raw);
  const prior = await previous(ctx, action, data);
  if (prior) return prior;
  if (data.occurredOn > singaporeToday())
    throw new HrError('A cash return date cannot be in the future.');
  const [old] =
    'id' in data
      ? await db()
          .select()
          .from(hrLeaveSourceReturn)
          .where(
            and(
              eq(hrLeaveSourceReturn.companyId, ctx.companyId),
              eq(hrLeaveSourceReturn.id, data.id)
            )
          )
          .limit(1)
      : [];
  if (
    'id' in data &&
    (!old ||
      old.kind !== 'cash_return' ||
      old.status !== 'posted' ||
      old.reversesId !== null ||
      old.version !== data.version)
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  const [posting] = await db()
    .select()
    .from(hrLeaveSourcePosting)
    .where(
      and(
        eq(hrLeaveSourcePosting.companyId, ctx.companyId),
        eq(
          hrLeaveSourcePosting.id,
          'postingId' in data ? data.postingId : old!.postingId
        )
      )
    )
    .limit(1);
  if (!posting) throw new HrError('Leave source posting was not found.', 404);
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
  if (
    !lineage ||
    lineage.version !== data.lineageVersion ||
    lineage.personId !== posting.personId ||
    lineage.originalPayrollId !== posting.payrollId ||
    (old && (old.lineageId !== lineage.id || old.personId !== posting.personId))
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  const s = await captureSettlement(ctx, lineage),
    amount = 'amountCents' in data ? data.amountCents : old!.amountCents;
  if (
    old &&
    stable(s.sourceReturns.find((r) => r.id === old.id)) !== stable(old)
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  if (!old && amount > s.point.recoverableCents)
    throw new HrError(
      'Cash return exceeds the outstanding recoverable amount.',
      409
    );
  if (old && s.point.bankReservedCents) throw new HrError(BANK_BLOCKED, 409);
  const returned = s.point.returnedCents + (old ? -amount : amount);
  if (returned < 0 || returned > 3100000000)
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  const balanced = normalizeObligations(
    s.point.targetNetCents,
    s.point.paidCents - returned,
    s.obligations.map((o) => ({
      id: o.id,
      sequence: o.sequence,
      balanceCents: o.balanceCents,
      capacityCents:
        net(s.payrolls.find((p) => p.id === o.payrollId)!) -
        s.payrolls.find((p) => p.id === o.payrollId)!.paidCents,
    })),
    s.point.bankReservedCents
  );
  if (balanced.unallocatedCents) throw new HrError(CHANGED_ADJUSTMENT, 409);
  const returnId = getUuid(),
    now = Date.now(),
    point = {
      ...s.point,
      returnedCents: returned,
      netCashCents: s.point.paidCents - returned,
      payableCents: balanced.payable,
      recoverableCents: balanced.recoverable,
      obligations: s.point.obligations.map((o) => ({
        ...o,
        balanceCents: balanced.balances.find((b) => b.id === o.id)!
          .balanceCents,
      })),
    };
  return persist(
    ctx,
    action,
    data,
    {
      entity: 'cash_return',
      id: returnId,
      version: 1,
      caseId: posting.correctionId,
    },
    posting.personId,
    (q) => [
      ...s.guards(),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveSourcePosting} where ${hrLeaveSourcePosting.companyId}=${ctx.companyId} and ${hrLeaveSourcePosting.id}=${posting.id} and ${hrLeaveSourcePosting.lineageId}=${lineage.id} and ${hrLeaveSourcePosting.personId}=${posting.personId}) and exists(select 1 from ${hrPayrollLineage} where ${hrPayrollLineage.companyId}=${ctx.companyId} and ${hrPayrollLineage.id}=${lineage.id} and ${hrPayrollLineage.version}=${lineage.version})`
      ),
      ...(old
        ? [
            payrollGuard(
              ctx,
              setCondition(
                hrLeaveSourceReturn,
                and(
                  eq(hrLeaveSourceReturn.companyId, ctx.companyId),
                  eq(hrLeaveSourceReturn.id, old.id)
                )!,
                [old],
                [
                  'id',
                  'version',
                  'status',
                  'kind',
                  'amountCents',
                  'reversesId',
                  'method',
                  'reference',
                  'occurredOn',
                ]
              )
            ),
            q
              .update(hrLeaveSourceReturn)
              .set({
                status: 'reversed',
                version: old.version + 1,
                updatedAt: now,
              })
              .where(eq(hrLeaveSourceReturn.id, old.id)),
          ]
        : []),
      q.insert(hrLeaveSourceReturn).values({
        id: returnId,
        companyId: ctx.companyId,
        personId: posting.personId,
        lineageId: lineage.id,
        postingId: posting.id,
        kind: old ? 'cash_return_reversal' : 'cash_return',
        amountCents: amount,
        occurredOn: data.occurredOn,
        method: 'method' in data ? data.method : old!.method,
        reference: 'reference' in data ? data.reference : old!.reference,
        reason: data.reason,
        status: 'posted',
        reversesId: old?.id ?? null,
        version: 1,
        createdAt: now,
        updatedAt: now,
        createdBy: ctx.userId,
      }),
      ...applySettlementTransition(
        q,
        ctx,
        s,
        balanced,
        point,
        old ? 'cashReturn.reverse' : 'cashReturn.create',
        returnId
      ),
    ]
  );
}
