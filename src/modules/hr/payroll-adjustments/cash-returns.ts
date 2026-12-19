import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  hrPayrollAdjustment,
  hrPayrollCashReturn,
  hrPayrollLineage,
} from '@/config/db/hr-payroll-adjustment-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { singaporeToday } from '../core';
import { applySettlementTransition, captureSettlement, net } from './financial';
import { normalizeObligations } from './math';
import { persist, previous } from './persistence';
import {
  BANK_BLOCKED,
  caseRow,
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

export async function cashReturn(
  ctx: HrContext,
  action: 'cashReturn.create' | 'cashReturn.reverse',
  raw: unknown
) {
  await manager(ctx, 'payment.write');
  const data =
    action === 'cashReturn.create'
      ? z
          .object({
            caseId: id,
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
  const old =
    'id' in data
      ? (
          await db()
            .select()
            .from(hrPayrollCashReturn)
            .where(
              and(
                eq(hrPayrollCashReturn.companyId, ctx.companyId),
                eq(hrPayrollCashReturn.id, data.id)
              )
            )
        )[0]
      : null;
  if (
    'id' in data &&
    (!old ||
      old.kind !== 'cash_return' ||
      old.status !== 'posted' ||
      old.reversesId !== null ||
      !Number.isSafeInteger(old.amountCents) ||
      old.amountCents < 1 ||
      old.amountCents > 100000000 ||
      old.version !== data.version)
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  const c = await caseRow(ctx, 'caseId' in data ? data.caseId : old!.caseId);
  if (c.status !== 'approved' || !c.lineageId)
    throw new HrError('Cash returns require an approved adjustment.', 409);
  const [lineage] = await db()
    .select()
    .from(hrPayrollLineage)
    .where(
      and(
        eq(hrPayrollLineage.companyId, ctx.companyId),
        eq(hrPayrollLineage.id, c.lineageId)
      )
    );
  if (
    !lineage ||
    lineage.version !== data.lineageVersion ||
    lineage.personId !== c.personId ||
    lineage.originalPayrollId !== c.originalPayrollId ||
    (old &&
      (old.caseId !== c.id ||
        old.lineageId !== lineage.id ||
        old.personId !== c.personId))
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  const s = await captureSettlement(ctx, lineage),
    amount = 'amountCents' in data ? data.amountCents : old!.amountCents;
  if (old && stable(s.returns.find((r) => r.id === old.id)) !== stable(old))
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
    { entity: 'cash_return', id: returnId, version: 1, caseId: c.id },
    c.personId,
    (q) => [
      ...s.guards(),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayrollAdjustment} where ${hrPayrollAdjustment.companyId}=${ctx.companyId} and ${hrPayrollAdjustment.id}=${c.id} and ${hrPayrollAdjustment.status}='approved' and ${hrPayrollAdjustment.version}=${c.version} and ${hrPayrollAdjustment.personId}=${c.personId} and ${hrPayrollAdjustment.originalPayrollId}=${c.originalPayrollId} and ${hrPayrollAdjustment.lineageId}=${lineage.id}) and exists(select 1 from ${hrPayrollLineage} where ${hrPayrollLineage.companyId}=${ctx.companyId} and ${hrPayrollLineage.id}=${lineage.id} and ${hrPayrollLineage.version}=${lineage.version} and ${hrPayrollLineage.personId}=${c.personId} and ${hrPayrollLineage.originalPayrollId}=${c.originalPayrollId})`,
        CHANGED_ADJUSTMENT
      ),
      ...(old
        ? [
            payrollGuard(
              ctx,
              setCondition(
                hrPayrollCashReturn,
                and(
                  eq(hrPayrollCashReturn.companyId, ctx.companyId),
                  eq(hrPayrollCashReturn.id, old.id)
                )!,
                [old],
                [
                  'id',
                  'companyId',
                  'personId',
                  'lineageId',
                  'caseId',
                  'kind',
                  'amountCents',
                  'status',
                  'version',
                  'reversesId',
                  'method',
                  'reference',
                  'occurredOn',
                ]
              ),
              CHANGED_ADJUSTMENT
            ),
            q
              .update(hrPayrollCashReturn)
              .set({
                status: 'reversed',
                version: old.version + 1,
                updatedAt: Date.now(),
              })
              .where(eq(hrPayrollCashReturn.id, old.id)),
          ]
        : []),
      q.insert(hrPayrollCashReturn).values({
        id: returnId,
        companyId: ctx.companyId,
        personId: c.personId,
        lineageId: lineage.id,
        caseId: c.id,
        kind: old ? 'cash_return_reversal' : 'cash_return',
        amountCents: amount,
        occurredOn: data.occurredOn,
        method: 'method' in data ? data.method : old!.method,
        reference: 'reference' in data ? data.reference : old!.reference,
        reason: data.reason,
        status: 'posted',
        reversesId: old?.id ?? null,
        version: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        createdBy: ctx.userId,
      }),
      ...applySettlementTransition(
        q,
        ctx,
        s,
        balanced,
        point,
        action,
        returnId
      ),
    ]
  );
}
