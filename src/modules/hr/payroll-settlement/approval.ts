import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrBankBeneficiary } from '@/config/db/hr-bank-export-schema';
import {
  claimAudit,
  claimOutbox,
  claimPaymentAllocation,
  claimRequest,
} from '@/config/db/hr-claim-schema';
import { hrCompany } from '@/config/db/hr-core-schema';
import { hrAllocation, hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollCalculation } from '@/config/db/hr-payroll-settlement-schema';
import type { PayrollSettlementFrozenIdentity } from '@/config/hr/payroll-settlement';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';
import { safeStoredAccountMask } from '@/lib/hr-account-mask';

import {
  futureCashPayrollApprovalGuard,
  stagedInstallmentPayrollApprovalGuard,
} from '../operations/advance-installment-staged';
import { requireV1Payroll } from '../payroll-windows/compatibility';
import { prepareWindowControl } from '../payroll-windows/control';
import { preparePayrollWindowSources } from '../payroll-windows/sources';
import { parseWindowIntent } from '../payroll-windows/validation';
import { preparePayrollLeaveSnapshot } from './approval-leave';
import { claimSteps } from './calculation-store';
import { preparePayrollPeriod } from './period';
import { persist, previous } from './persistence';
import {
  boundedJson,
  CHANGED,
  HrError,
  manager,
  payrollGuard,
  payrollRow,
  setCondition,
} from './shared';
import { preparePayrollSources } from './sources';
import { approveSchema, parseIntent } from './validation';

/** Test-only lifecycle. No application router registers this entry. */
export async function approvePayrollRosterExperiment(
  ctx: HrContext,
  raw: unknown
) {
  return approvePayrollInternal(
    ctx,
    raw,
    false,
    'business_date_per_request',
    false
  );
}

export async function approvePayroll(
  ctx: HrContext,
  raw: unknown,
  windowV2 = false
) {
  return approvePayrollInternal(ctx, raw, windowV2, undefined, false);
}

/** Internal synthetic lifecycle only. No public route accepts staged cash. */
export async function approvePayrollWithStagedCash(
  ctx: HrContext,
  raw: unknown
) {
  if (process.env.NODE_ENV !== 'test')
    throw new Error('Staged payroll approval is restricted to isolated tests.');
  return approvePayrollInternal(ctx, raw, false, undefined, true);
}

async function approvePayrollInternal(
  ctx: HrContext,
  raw: unknown,
  windowV2: boolean,
  internalRoster: 'business_date_per_request' | undefined,
  internalStagedCash: boolean
) {
  internalRoster ??=
    process.env.HR_PAYROLL_ROSTER_ENABLED === 'true'
      ? 'business_date_per_request'
      : undefined;
  await manager(ctx, 'payroll.approve');
  const data = approveSchema.parse(raw),
    action = internalStagedCash ? 'approve.internalStaged' : 'approve',
    replay = await previous(ctx, action, data);
  if (replay) return replay;
  const payroll = await payrollRow(ctx, data.id);
  if (!windowV2) requireV1Payroll(payroll);
  if (
    payroll.mode !== 'source' ||
    payroll.status !== 'draft' ||
    payroll.version !== data.version ||
    payroll.currentCalculationId !== data.calculationId
  )
    throw new HrError(CHANGED, 409);
  if (payroll.createdBy === ctx.userId || payroll.personId === ctx.personId)
    throw new HrError(
      'The payroll creator and beneficiary cannot approve this payroll.',
      403
    );
  const [calculation] = await db()
    .select()
    .from(hrPayrollCalculation)
    .where(
      and(
        eq(hrPayrollCalculation.companyId, ctx.companyId),
        eq(hrPayrollCalculation.id, data.calculationId),
        eq(hrPayrollCalculation.payrollId, payroll.id)
      )
    );
  if (!calculation) throw new HrError(CHANGED, 409);
  // Maker-checker: whoever authored the calculation being approved (for
  // example by refreshing someone else's draft) is also a maker.
  if (calculation.createdBy === ctx.userId)
    throw new HrError(
      'The author of the current payroll calculation cannot approve this payroll.',
      403
    );
  const p = payroll.windowId
    ? await preparePayrollWindowSources(
        ctx,
        parseWindowIntent(JSON.parse(calculation.inputJson)),
        payroll
      )
    : await preparePayrollSources(
        ctx,
        parseIntent(JSON.parse(calculation.inputJson)),
        payroll,
        { internalRoster, internalStagedCash }
      );
  if (
    !p.result.totals ||
    p.sourceFingerprint !== calculation.sourceFingerprint ||
    data.expectedSourceFingerprint !== calculation.sourceFingerprint
  )
    throw new HrError(CHANGED, 409);
  const totals = p.result.totals;
  const claimSources = p.source.claims.filter(
    (c) => c.sourceKind === 'expense_claim'
  );
  const claimAmount = claimSources.reduce(
    (sum, c) =>
      sum + Number((c.snapshot as { amountCents: number }).amountCents),
    0
  );
  if (claimAmount && totals.netCents < claimAmount)
    throw new HrError(
      'Payroll net cannot cover all included reimbursement claims.',
      409
    );

  if (
    payroll.grossCents !== totals.grossCents ||
    payroll.otherDeductionsCents !== totals.otherDeductionsCents ||
    payroll.allocatedCents !== totals.allocatedCents ||
    payroll.paidCents !== 0 ||
    payroll.bankReservedCents !== 0
  )
    throw new HrError(CHANGED, 409);
  const period = payroll.windowId
      ? await prepareWindowControl(
          ctx,
          payroll.personId,
          parseWindowIntent(JSON.parse(calculation.inputJson)).window,
          payroll
        )
      : await preparePayrollPeriod(
          ctx,
          payroll.personId,
          payroll.period,
          payroll.id
        ),
    now = Date.now(),
    leave = await preparePayrollLeaveSnapshot(ctx, payroll.personId, now);
  const applyLedger =
    'ledger' in p && p.ledger && payroll.windowId
      ? await p.ledger.prepareApply(
          payroll.id,
          payroll.windowId,
          calculation.id
        )
      : null;
  const bankWhere = and(
    eq(hrBankBeneficiary.companyId, ctx.companyId),
    eq(hrBankBeneficiary.personId, payroll.personId),
    eq(hrBankBeneficiary.slot, 1)
  )!;
  const banks = await db()
    .select({
      id: hrBankBeneficiary.id,
      version: hrBankBeneficiary.version,
      accountMasked: hrBankBeneficiary.accountMasked,
    })
    .from(hrBankBeneficiary)
    .where(bankWhere);
  const frozenIdentity: PayrollSettlementFrozenIdentity = {
    companyName: p.base.company.name,
    personName: p.base.person.fullName,
    personCode: p.base.person.personnelCode,
    beneficiary: banks[0]
      ? {
          ...banks[0],
          accountMasked: safeStoredAccountMask(banks[0].accountMasked),
          capturedAt: now,
        }
      : null,
  };
  const snapshot = {
    person: {
      id: payroll.personId,
      fullName: p.base.person.fullName,
      personnelCode: p.base.person.personnelCode,
    },
    company: {
      id: ctx.companyId,
      name: p.base.company.name,
      uen: p.base.company.uen,
    },
    payrollId: payroll.id,
    period: payroll.period,
    lines: JSON.parse(payroll.linesJson),
    ...totals,
    allocations: p.base.allocations.map((a) => ({
      id: a.id,
      advanceId: a.advanceId,
      amountCents: a.amountCents,
    })),
    reviewedAt: now,
    reviewedBy: ctx.userId,
    ruleReviewNote: data.reason,
    frozenIdentity,
    leaveSnapshot: leave.snapshot,
    employeeNote: p.base.intent.employeeNote,
    calculationId: calculation.id,
  };
  return persist(
    ctx,
    action,
    data,
    {
      entity: 'payroll',
      id: payroll.id,
      version: payroll.version + 1,
      payrollId: payroll.id,
      reopenedPayrollId: null,
    },
    payroll.personId,
    (q) => [
      ...period.before(q),
      ...p.guards(),
      futureCashPayrollApprovalGuard(ctx, payroll.id),
      stagedInstallmentPayrollApprovalGuard(
        ctx,
        payroll.id,
        data.version,
        p.base.allocations,
        internalStagedCash
      ),
      ...leave.guards(q),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayroll} where ${hrPayroll.id}=${payroll.id} and ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.version}=${data.version} and ${hrPayroll.status}='draft' and ${hrPayroll.mode}='source' and ${hrPayroll.currentCalculationId}=${calculation.id} and ${hrPayroll.createdBy}<>${ctx.userId} and exists(select 1 from ${hrPayrollCalculation} where ${hrPayrollCalculation.id}=${calculation.id} and ${hrPayrollCalculation.payrollId}=${payroll.id} and ${hrPayrollCalculation.createdBy}<>${ctx.userId}) and ${hrPayroll.personId}<>${ctx.personId ?? ''} and ${hrPayroll.paidCents}=0 and ${hrPayroll.bankReservedCents}=0)`
      ),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrCompany} where ${hrCompany.id}=${ctx.companyId} and ${hrCompany.version}=${p.base.company.version})`
      ),
      payrollGuard(
        ctx,
        setCondition(hrBankBeneficiary, bankWhere, banks, [
          'id',
          'version',
          'accountMasked',
        ])
      ),
      ...claimSteps(ctx, q, p, payroll.id, calculation.id),
      ...claimSources.flatMap((c) => {
        const amount = (c.snapshot as { amountCents: number }).amountCents,
          nextVersion = c.sourceVersion! + 1,
          id = getUuid();
        return [
          q
            .update(claimRequest)
            .set({
              allocatedCents: amount,
              version: nextVersion,
              updatedAt: now,
            })
            .where(
              and(
                eq(claimRequest.companyId, ctx.companyId),
                eq(claimRequest.id, c.sourceId)
              )
            ),
          q.insert(claimPaymentAllocation).values({
            id,
            companyId: ctx.companyId,
            requestId: c.sourceId,
            sourceKind: 'payroll',
            sourceId: payroll.id,
            sourceVersion: payroll.version + 1,
            amountCents: amount,
            currency: 'SGD',
            state: 'reserved',
            version: 1,
            createdAt: now,
          }),
          q.insert(claimAudit).values({
            id: getUuid(),
            companyId: ctx.companyId,
            requestId: c.sourceId,
            actorUserId: ctx.userId,
            action: 'payment.payroll.reserve',
            version: nextVersion,
            reason: data.reason,
            createdAt: now,
          }),
          q.insert(claimOutbox).values({
            id: getUuid(),
            companyId: ctx.companyId,
            requestId: c.sourceId,
            eventKey: `claim:${c.sourceId}:${nextVersion}:payment.payroll.reserve`,
            kind: 'payment.payroll.reserve',
            createdAt: now,
          }),
        ];
      }),

      ...(applyLedger ? applyLedger(q) : []),
      q
        .update(hrAllocation)
        .set({
          status: 'settled',
          version: sql`${hrAllocation.version}+1`,
          updatedAt: now,
        })
        .where(
          and(
            eq(hrAllocation.companyId, ctx.companyId),
            eq(hrAllocation.payrollId, payroll.id),
            eq(hrAllocation.status, 'reserved')
          )
        ),
      q
        .update(hrPayroll)
        .set({
          status: 'approved',
          version: payroll.version + 1,
          reviewedBy: ctx.userId,
          reviewedAt: now,
          updatedAt: now,
          ruleReviewNote: data.reason,
          snapshotJson: boundedJson(snapshot),
        })
        .where(eq(hrPayroll.id, payroll.id)),
      ...period.after(q, payroll.id),
    ]
  );
}
