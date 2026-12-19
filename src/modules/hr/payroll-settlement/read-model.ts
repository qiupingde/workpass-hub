import { z } from 'zod';

import type {
  hrPayrollAcknowledgement,
  hrPayrollPublication,
} from '@/config/db/hr-payroll-settlement-schema';
import type {
  PayrollSettlementCurrentPayment,
  PayrollSettlementPublication,
  PayrollSettlementSummary,
  PayrollSettlementTotals,
} from '@/config/hr/payroll-settlement';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { canDiscloseSettlement } from '../payroll-adjustments/access';
import { currentObligation } from '../payroll-adjustments/financial';
import { legacyPaymentVerified } from './legacy-payment-proof';
import type { PayrollRow } from './shared';

export type PublicationRow = typeof hrPayrollPublication.$inferSelect;
export type AckRow = typeof hrPayrollAcknowledgement.$inferSelect;
const money = z.number().int().min(0).max(100_000_000);
const frozenSchema = z
  .object({
    payrollId: z.string(),
    company: z.object({ id: z.string() }),
    person: z.object({
      id: z.string(),
      fullName: z.string(),
      personnelCode: z.string(),
    }),
    period: z.string(),
    currency: z.literal('SGD'),
    calculationId: z.string(),
    grossCents: money,
    otherDeductionsCents: money,
    allocatedCents: money,
    netCents: money,
    frozenIdentity: z.object({
      companyName: z.string(),
      personName: z.string(),
      personCode: z.string(),
      beneficiary: z
        .object({
          id: z.string(),
          version: z.number().int().positive(),
          accountMasked: z.string(),
          capturedAt: z.number().int().nonnegative(),
        })
        .nullable(),
    }),
    leaveSnapshot: z.object({
      asOf: z.number().int().nonnegative(),
      effectiveDate: z.string(),
      basis: z.literal('posted_ledger_at_approval'),
      balances: z.array(z.unknown()),
    }),
  })
  .passthrough();
export function payrollSnapshot(
  row: PayrollRow
): Record<string, unknown> | null {
  let s: unknown = null;
  try {
    s = row.snapshotJson ? JSON.parse(row.snapshotJson) : null;
  } catch {
    /* A legacy partial snapshot may be absent. Source snapshots fail closed below. */
  }
  if (
    row.mode === 'source' &&
    (row.status === 'approved' || row.reviewedAt !== null)
  ) {
    const parsed = frozenSchema.safeParse(s);
    if (!parsed.success)
      throw new HrError('Payroll snapshot is unavailable or invalid.', 409);
    const f = parsed.data;
    if (
      f.payrollId !== row.id ||
      f.company.id !== row.companyId ||
      f.person.id !== row.personId ||
      f.period !== row.period ||
      f.calculationId !== row.currentCalculationId ||
      f.currency !== row.currency ||
      f.frozenIdentity.personName !== f.person.fullName ||
      f.frozenIdentity.personCode !== f.person.personnelCode
    )
      throw new HrError('Payroll snapshot does not match settlement.', 409);
    if (
      f.netCents !== f.grossCents - f.otherDeductionsCents - f.allocatedCents ||
      f.grossCents !== row.grossCents ||
      f.otherDeductionsCents !== row.otherDeductionsCents ||
      (row.status === 'approved' && f.allocatedCents !== row.allocatedCents)
    )
      throw new HrError('Payroll snapshot totals are inconsistent.', 409);
    return f;
  }
  return s && typeof s === 'object' && !Array.isArray(s)
    ? (s as Record<string, unknown>)
    : null;
}
export function payrollTotals(row: PayrollRow): PayrollSettlementTotals {
  const s = row.status !== 'draft' ? payrollSnapshot(row) : null;
  const integer = (key: string, fallback: number) =>
    typeof s?.[key] === 'number' &&
    Number.isSafeInteger(s[key]) &&
    Number(s[key]) >= 0
      ? Number(s[key])
      : fallback;
  const grossCents = integer('grossCents', row.grossCents),
    otherDeductionsCents = integer(
      'otherDeductionsCents',
      row.otherDeductionsCents
    ),
    allocatedCents = integer('allocatedCents', row.allocatedCents);
  return {
    currency: 'SGD',
    grossCents,
    otherDeductionsCents,
    allocatedCents,
    netCents: integer(
      'netCents',
      grossCents - otherDeductionsCents - allocatedCents
    ),
  };
}
export async function currentPayment(
  ctx: HrContext,
  row: PayrollRow,
  management: boolean,
  captured?: Awaited<ReturnType<typeof currentObligation>>
): Promise<PayrollSettlementCurrentPayment> {
  // Employee financial disclosure uses an explicitly published historical snapshot.
  // Never make the legacy live field depend on undisclosed adjustment state.
  if (!management) return unavailableCurrentPayment();
  if (row.status === 'approved' && !legacyPaymentVerified(row))
    return unavailableCurrentPayment();
  const obligation = captured ?? (await currentObligation(ctx, row));
  if (
    obligation.lineage &&
    !(await canDiscloseSettlement(
      ctx,
      obligation.lineage.id,
      obligation.lineage.originalPayrollId,
      management
    ))
  )
    return unavailableCurrentPayment();
  const cashRow =
    obligation.settlement?.payrolls.find((p) => p.id === row.id) ?? row;
  const payable = cashRow.status === 'approved',
    net = cashRow.paidCents + obligation.balanceCents;
  return {
    observedAt: Date.now(),
    paidCents: cashRow.paidCents,
    bankReservedCents: cashRow.bankReservedCents,
    outstandingCents: payable ? net - cashRow.paidCents : 0,
    availableToPayCents: payable
      ? net - cashRow.paidCents - cashRow.bankReservedCents
      : 0,
    status: !payable
      ? 'not_payable'
      : cashRow.paidCents === 0
        ? 'unpaid'
        : cashRow.paidCents >= net
          ? 'paid'
          : 'partially_paid',
    canRecordPayment:
      management &&
      ctx.permissions.includes('payment.write') &&
      payable &&
      cashRow.paidCents + cashRow.bankReservedCents < net,
    canOpenPaymentRecords: true,
  };
}
export function unavailableCurrentPayment(): PayrollSettlementCurrentPayment {
  return {
    observedAt: Date.now(),
    paidCents: null,
    bankReservedCents: null,
    outstandingCents: null,
    availableToPayCents: null,
    status: 'unavailable',
    canRecordPayment: false,
    canOpenPaymentRecords: false,
  };
}
export function publicationDto(
  ctx: HrContext,
  row: PayrollRow,
  p: PublicationRow,
  ack: AckRow | undefined,
  management: boolean
): PayrollSettlementPublication {
  return {
    id: p.id,
    version: p.version,
    revision: p.revision,
    contentVersion: p.contentVersion,
    payrollId: p.payrollId,
    calculationId: p.calculationId,
    status: p.status as 'published' | 'withdrawn',
    publishedAt: p.publishedAt,
    withdrawnAt: p.withdrawnAt,
    acknowledgement: ack
      ? {
          id: ack.id,
          publicationId: ack.publicationId,
          publicationVersion: ack.publicationVersion,
          acknowledgedAt: ack.acknowledgedAt,
          meaning: 'read_only',
        }
      : null,
    canAcknowledge:
      !management &&
      ctx.personId === row.personId &&
      ctx.permissions.includes('self.read') &&
      row.status === 'approved' &&
      p.status === 'published' &&
      !ack,
    canWithdraw:
      management &&
      ctx.permissions.includes('payroll.write') &&
      p.status === 'published',
  };
}
export function summaryDto(
  row: PayrollRow,
  personName: string,
  p?: PublicationRow,
  ack?: AckRow,
  personCode?: string
): PayrollSettlementSummary {
  const snapshot = payrollSnapshot(row),
    person = snapshot?.person as
      | { fullName?: string; personnelCode?: string }
      | undefined;
  return {
    id: row.id,
    version: row.version,
    mode: row.mode as 'legacy_manual' | 'source',
    personId: row.personId,
    personName: person?.fullName ?? personName,
    ...(personCode === undefined
      ? {}
      : {
          personCode:
            typeof person?.personnelCode === 'string'
              ? person.personnelCode
              : personCode,
        }),
    period: row.period,
    status: row.status as 'draft' | 'approved' | 'void',
    totals: payrollTotals(row),
    approvedAt: row.reviewedAt,
    publicationStatus:
      row.mode === 'legacy_manual' && !row.adjustmentCaseId
        ? 'legacy_visible'
        : p
          ? (p.status as 'published' | 'withdrawn')
          : 'unpublished',
    publicationId: p?.id ?? null,
    publicationVersion: p?.contentVersion ?? null,
    publishedAt: p?.publishedAt ?? null,
    acknowledgedAt: ack?.acknowledgedAt ?? null,
    sourceCurrent: null,
    canOpenRecord: true,
  };
}
