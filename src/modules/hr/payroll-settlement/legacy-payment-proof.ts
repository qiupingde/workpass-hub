import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { hrPayroll } from '@/config/db/hr-operations-schema';

import { HrError } from '../core';

type Payroll = typeof hrPayroll.$inferSelect;
const amount = z.number().int().min(0).max(100_000_000);
const snapshot = z.object({
  payrollId: z.string(),
  company: z.object({ id: z.string() }),
  person: z.object({ id: z.string() }),
  period: z.string(),
  currency: z.literal('SGD'),
  grossCents: amount,
  otherDeductionsCents: amount,
  allocatedCents: amount,
  netCents: amount,
  reviewedAt: z.number().int().positive(),
  reviewedBy: z.string().min(1),
  lines: z
    .array(
      z.object({
        type: z.enum(['earning', 'deduction']),
        label: z.string().trim().min(1).max(200),
        amountCents: amount,
      })
    )
    .min(1)
    .max(100),
});
const needsProof = (p: Payroll) =>
  p.mode === 'legacy_manual' && p.adjustmentCaseId === null;

/** Does not infer missing approval facts from current mutable payroll fields. */
export function legacyPaymentVerified(p: Payroll): boolean {
  if (!needsProof(p)) return true;
  try {
    const parsed = snapshot.safeParse(JSON.parse(p.snapshotJson ?? 'null'));
    if (!parsed.success) return false;
    const s = parsed.data;
    const earnings = s.lines
      .filter((x) => x.type === 'earning')
      .reduce((n, x) => n + x.amountCents, 0);
    const deductions = s.lines
      .filter((x) => x.type === 'deduction')
      .reduce((n, x) => n + x.amountCents, 0);
    return (
      s.payrollId === p.id &&
      s.company.id === p.companyId &&
      s.person.id === p.personId &&
      s.period === p.period &&
      s.currency === p.currency &&
      s.reviewedAt === p.reviewedAt &&
      s.reviewedBy === p.reviewedBy &&
      s.grossCents === p.grossCents &&
      s.otherDeductionsCents === p.otherDeductionsCents &&
      s.allocatedCents === p.allocatedCents &&
      s.netCents === s.grossCents - s.otherDeductionsCents - s.allocatedCents &&
      earnings === s.grossCents &&
      deductions === s.otherDeductionsCents
    );
  } catch {
    return false;
  }
}
export function requireLegacyPaymentProof(p: Payroll) {
  if (!legacyPaymentVerified(p))
    throw new HrError(
      'Legacy payroll approval evidence is unavailable or inconsistent. Review the original records before payment.',
      409
    );
}
/** Recheck captured facts in the same transaction as the money state change. */
export function legacyPaymentProofGuard(p: Payroll) {
  return needsProof(p)
    ? sql`${hrPayroll.mode}='legacy_manual' and ${hrPayroll.adjustmentCaseId} is null and ${hrPayroll.snapshotJson} is ${p.snapshotJson} and ${hrPayroll.reviewedAt}=${p.reviewedAt} and ${hrPayroll.reviewedBy}=${p.reviewedBy} and ${hrPayroll.grossCents}=${p.grossCents} and ${hrPayroll.otherDeductionsCents}=${p.otherDeductionsCents} and ${hrPayroll.allocatedCents}=${p.allocatedCents} and ${hrPayroll.personId}=${p.personId} and ${hrPayroll.period}=${p.period} and ${hrPayroll.currency}=${p.currency}`
    : sql`${hrPayroll.mode}=${p.mode} and ${hrPayroll.adjustmentCaseId} is ${p.adjustmentCaseId}`;
}
