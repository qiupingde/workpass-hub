import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrBankBeneficiary } from '@/config/db/hr-bank-export-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';

import { assertCurrentContext, assertPermission, HrError } from '../core';
import { previewPaymentSplit } from '../operations/payment-split-preview';
import { currentObligation } from '../payroll-adjustments/financial';
import { requireLegacyPaymentProof } from '../payroll-settlement/legacy-payment-proof';

// Advisory only: a successful preview does not reserve, authorize or pay.
const schema = z
  .object({
    payrollId: z.string().trim().min(1).max(100),
    payrollVersion: z.number().int().positive(),
    amountCents: z.number().int().positive().max(100_000_000),
    paymentOn: z.string().max(10),
    rule: z
      .object({
        startsOn: z.string().max(10),
        endsOn: z.string().max(10).optional(),
        lines: z
          .array(
            z
              .object({
                key: z.string().max(100),
                method: z.enum(['bank', 'cash', 'cheque']),
                beneficiaryId: z.string().max(100).optional(),
                basisPoints: z.number(),
                remainderPriority: z.number(),
              })
              .strict()
          )
          .min(1)
          .max(4),
      })
      .strict(),
  })
  .strict();

export async function previewPayrollSplitCandidate(
  ctx: HrContext,
  raw: unknown
) {
  assertPermission(ctx, 'finance.read');
  assertPermission(ctx, 'bankExport.create');
  await assertCurrentContext(ctx);
  const data = schema.parse(raw);
  const readPayroll = async () =>
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(
          and(
            eq(hrPayroll.companyId, ctx.companyId),
            eq(hrPayroll.id, data.payrollId)
          )
        )
        .limit(1)
    )[0];
  const p = await readPayroll();
  if (!p) throw new HrError('Payroll not found in this company', 404);
  const samePayroll = (candidate: typeof hrPayroll.$inferSelect) =>
    candidate.version === p.version &&
    candidate.personId === p.personId &&
    candidate.status === p.status &&
    candidate.currency === p.currency &&
    candidate.mode === p.mode &&
    candidate.adjustmentCaseId === p.adjustmentCaseId &&
    candidate.grossCents === p.grossCents &&
    candidate.otherDeductionsCents === p.otherDeductionsCents &&
    candidate.allocatedCents === p.allocatedCents &&
    candidate.paidCents === p.paidCents &&
    candidate.bankReservedCents === p.bankReservedCents &&
    candidate.snapshotJson === p.snapshotJson &&
    candidate.reviewedAt === p.reviewedAt &&
    candidate.reviewedBy === p.reviewedBy;
  if (p.version !== data.payrollVersion)
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  if (p.status !== 'approved' || p.currency !== 'SGD')
    throw new HrError(
      'Only approved SGD payroll can enter a payment batch',
      409
    );
  requireLegacyPaymentProof(p);
  let projected: ReturnType<typeof previewPaymentSplit>;
  try {
    projected = previewPaymentSplit(
      data.amountCents,
      data.paymentOn,
      data.rule
    );
  } catch {
    throw new HrError('Invalid payroll payment split rule or amount.', 400);
  }
  const ids = projected
    .filter((x) => x.method === 'bank')
    .map((x) => x.beneficiaryId!);
  const loadAccounts = async (): Promise<
    Array<{ id: string; version: number; confirmedAt: number | null }>
  > =>
    ids.length
      ? await db()
          .select({
            id: hrBankBeneficiary.id,
            version: hrBankBeneficiary.version,
            confirmedAt: hrBankBeneficiary.confirmedAt,
          })
          .from(hrBankBeneficiary)
          .where(
            and(
              eq(hrBankBeneficiary.companyId, ctx.companyId),
              eq(hrBankBeneficiary.personId, p.personId),
              inArray(hrBankBeneficiary.id, ids)
            )
          )
      : [];
  const accounts = await loadAccounts();
  if (
    accounts.length !== ids.length ||
    accounts.some((a) => a.confirmedAt === null)
  )
    throw new HrError('Confirm employee bank details before preview.', 409);
  const before = await currentObligation(ctx, p);
  const available = before.balanceCents - p.bankReservedCents;
  if (!Number.isSafeInteger(available) || available < data.amountCents)
    throw new HrError(
      'Payroll has insufficient unreserved payable balance.',
      409
    );
  // A preview is advisory. Re-read mutable inputs to reject obvious stale reads;
  // an eventual write must independently guard all facts in its transaction.
  const latest = await readPayroll();
  const laterAccounts = await loadAccounts();
  await assertCurrentContext(ctx);
  if (
    !latest ||
    !samePayroll(latest) ||
    laterAccounts.length !== accounts.length ||
    accounts.some(
      (a) =>
        !laterAccounts.some(
          (b) =>
            b.id === a.id &&
            b.version === a.version &&
            b.confirmedAt === a.confirmedAt
        )
    )
  )
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  const after = await currentObligation(ctx, latest);
  if (after.balanceCents !== before.balanceCents)
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  const finalPayroll = await readPayroll();
  const finalAccounts = await loadAccounts();
  await assertCurrentContext(ctx);
  if (
    !finalPayroll ||
    !samePayroll(finalPayroll) ||
    finalAccounts.length !== accounts.length ||
    accounts.some(
      (a) =>
        !finalAccounts.some(
          (b) =>
            b.id === a.id &&
            b.version === a.version &&
            b.confirmedAt === a.confirmedAt
        )
    )
  )
    throw new HrError('Payroll changed. Refresh and try again.', 409);
  return {
    payrollId: p.id,
    payrollVersion: p.version,
    currency: p.currency,
    paymentOn: data.paymentOn,
    amountCents: data.amountCents,
    unreservedCents: available,
    lines: projected,
    advisory: true as const,
  };
}
