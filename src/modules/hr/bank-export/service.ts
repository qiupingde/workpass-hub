import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  hrBankBeneficiary,
  hrBankExportArtifact,
  hrBankProfile,
  hrPayrollPaymentBatch,
  hrPayrollPaymentItem,
  type HrBankBeneficiary,
  type HrBankProfile,
  type HrPayrollPaymentBatch,
  type HrPayrollPaymentItem,
} from '@/config/db/hr-bank-export-schema';
import { hrAuditLog, hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrPayment,
  hrPayroll,
  type HrPayroll,
} from '@/config/db/hr-operations-schema';
import {
  hrPayrollLineage,
  hrPayrollObligation,
} from '@/config/db/hr-payroll-adjustment-schema';
import { hrPayrollSourceClaim } from '@/config/db/hr-payroll-settlement-schema';
import {
  BANK_EXPORT_BANK_IDS,
  BANK_EXPORT_BANKS,
  type BankExportSnapshot,
  type RenderBankExportInput,
} from '@/config/hr/bank-export';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  auditLogValues,
  HrError,
  permissionGuard,
  requirePerson,
  singaporeToday,
} from '../core';
import { paymentTenantClock } from '../core/payment-clock';
import {
  capturePaymentReviewMode,
  paymentReviewCandidateEnabled,
} from '../core/payment-review-mode-candidate';
import {
  currentObligation,
  prepareCashTransition,
} from '../payroll-adjustments/financial';
import { payrollHasNoExpenseClaims } from '../payroll-settlement/claim-payment-guard';
import { prepareClaimPayrollCash } from '../payroll-settlement/claim-payroll-cash';
import { capturePayrollClaimSetting } from '../payroll-settlement/claim-tenant-setting';
import {
  legacyPaymentProofGuard,
  legacyPaymentVerified,
  requireLegacyPaymentProof,
} from '../payroll-settlement/legacy-payment-proof';
import { setCondition } from '../payroll-settlement/shared';
import { noInternalStagedPayroll } from '../payroll-settlement/staged-public-guard';
import {
  parseBankExportFormatProfile,
  parseMaybankApsProfile,
  parseUobV304Profile,
  renderBankExport,
} from './formats';
import {
  closeBankRecoveryCandidate,
  createBankRecoveryCandidate,
  prepareBankRecoveryApproval,
} from './inflight-recovery-candidate';
import {
  authorize,
  bankSessionGuard,
  claim,
  maskAccount,
  membershipGuard,
  metadata,
  open,
  persist,
  receipt,
  safeStoredAccountMask,
  scopedRow,
  seal,
  sha256,
  stable,
} from './persistence';
import { releaseItem, reopenReconciliation } from './reconciliation';
import { cancelSplitPlanDraft, createSplitPlanDraft } from './split-plan-draft';
import { saveSplitRule } from './split-rule';

const DUPLICATE_BANK_REFERENCE =
  'This bank reference is already recorded for another payment batch. Check the bank statement before recording it again.';
const DOWNLOADED_BY_OTHER =
  'Another user downloaded this bank file. Record the bank cancellation evidence instead of not submitted.';
const id = z.string().trim().min(1).max(100);
const key = z.string().min(8).max(120);
const version = z.number().int().positive();
const text = z.string().trim().max(200);
const requiredText = text.min(1);
const account = z
  .string()
  .regex(
    /^\d{1,34}$/,
    'Enter a numeric account number without separators; leading zeros are preserved.'
  );
const bic = z
  .string()
  .regex(
    /^[A-Z]{4}SG[A-Z0-9]{2}([A-Z0-9]{3})?$/,
    'Enter an 8 or 11 character Singapore SWIFT BIC.'
  );
const permissions: Record<string, string> = {
  'profile.save': 'bankExport.profile.write',
  'beneficiary.save': 'bankExport.beneficiary.write',
  'beneficiary.confirm': 'bankExport.beneficiary.write',
  'splitRule.save': 'bankExport.beneficiary.write',
  'splitPlan.draft': 'bankExport.create',
  'splitPlan.cancel': 'bankExport.create',
  'batch.create': 'bankExport.create',
  'batch.createPartial': 'bankExport.create',
  'batch.export': 'bankExport.export',
  'batch.recordSubmission': 'bankExport.submit',
  'batch.cancel': 'bankExport.cancel',
  'batch.reconcileItem': 'bankExport.reconcile',
  'batch.recoveryDraft.create': 'bankExport.reconcile',
  'batch.recoveryDraft.close': 'bankExport.reconcile',
  'batch.reconcileReviewedCandidate': 'bankExport.reconcile',
  'batch.reopenReconciliation': 'bankExport.reconcile',
  'batch.releaseItem': 'bankExport.reconcile',
};

type ProfileDetails = Omit<
  RenderBankExportInput,
  'snapshot' | 'bankId' | 'asOfDate'
> & {
  debitAccount: string;
  debitAccountName: string;
  debitBankBic: string;
  organisationId: string;
  confirmationReference: string;
};
type BeneficiaryDetails = { bankAccount: string; accountName: string };
type Frozen = Omit<RenderBankExportInput, 'asOfDate'> & {
  preview?: { warnings: string[]; formatId: string; formatVersion: string };
};
const safeProfile = async (p: HrBankProfile) => {
  const d = await open<ProfileDetails>(p.detailsEncrypted);
  const { debitAccount: _account, ...details } = d;
  return {
    id: p.id,
    profileKey: p.profileKey,
    revision: p.revision,
    bankId: p.bankId,
    label: p.label,
    debitAccountMasked: maskAccount(d.debitAccount),
    enabled: p.enabled,
    companyConfirmed: p.companyConfirmed,
    version: p.version,
    ...details,
  };
};

export async function bankExportCommand(
  ctx: HrContext,
  action: string,
  raw: Record<string, unknown>,
  sessionId?: string
) {
  const permission = permissions[action];
  if (!permission) throw new HrError('Unsupported bank export command');
  if (
    [
      'batch.recoveryDraft.create',
      'batch.recoveryDraft.close',
      'batch.reconcileReviewedCandidate',
    ].includes(action) &&
    !paymentReviewCandidateEnabled()
  )
    throw new HrError('Unsupported bank export command', 404);
  await authorize(ctx, permission);
  if (
    ['splitRule.save', 'splitPlan.draft', 'splitPlan.cancel'].includes(action)
  )
    await authorize(ctx, 'finance.read');
  if (action === 'splitPlan.draft') await authorize(ctx, 'bankExport.read');
  const recoveryAction = [
    'batch.recoveryDraft.create',
    'batch.recoveryDraft.close',
    'batch.reconcileReviewedCandidate',
  ].includes(action);
  if (recoveryAction) await authorize(ctx, 'payment.write');
  const idempotencyKey = key.parse(raw.idempotencyKey);
  const fingerprint = await sha256(stable(raw));
  const prior = await receipt(
    ctx,
    action,
    idempotencyKey,
    fingerprint,
    sessionId
  );
  if (prior) return prior;
  if (action === 'splitRule.save')
    return saveSplitRule(ctx, raw, idempotencyKey, fingerprint, sessionId);
  if (action === 'splitPlan.draft')
    return createSplitPlanDraft(
      ctx,
      raw,
      idempotencyKey,
      fingerprint,
      sessionId
    );
  if (action === 'splitPlan.cancel')
    return cancelSplitPlanDraft(
      ctx,
      raw,
      idempotencyKey,
      fingerprint,
      sessionId
    );
  const paymentReviewMode = [
    'batch.create',
    'batch.createPartial',
    'batch.export',
    'batch.reconcileItem',
    'batch.reconcileReviewedCandidate',
  ].includes(action)
    ? await capturePaymentReviewMode(ctx.companyId)
    : null;
  if (
    paymentReviewMode?.enabled &&
    action !== 'batch.reconcileReviewedCandidate'
  )
    throw new HrError(
      'Bank payments are unavailable while test payment review is enabled.',
      409
    );
  if (
    action === 'batch.recoveryDraft.create' ||
    action === 'batch.recoveryDraft.close'
  ) {
    try {
      return await (action === 'batch.recoveryDraft.create'
        ? createBankRecoveryCandidate(ctx, raw, fingerprint, sessionId)
        : closeBankRecoveryCandidate(ctx, raw, fingerprint, sessionId));
    } catch (error) {
      await authorize(ctx, permission);
      await authorize(ctx, 'payment.write');
      const replay = await receipt(
        ctx,
        action,
        idempotencyKey,
        fingerprint,
        sessionId
      );
      if (replay) return replay;
      throw error;
    }
  }
  if (
    action === 'batch.reconcileReviewedCandidate' &&
    !paymentReviewMode?.enabled
  )
    throw new HrError('Bank recovery candidate is unavailable.', 409);

  if (action === 'profile.save') {
    const data = z
      .object({
        id: id.optional(),
        version: version.optional(),
        bankId: z.enum(BANK_EXPORT_BANK_IDS),
        label: requiredText,
        debitAccount: account.optional(),
        debitAccountName: requiredText.max(140),
        debitBankBic: bic,
        organisationId: text.max(140).default(''),
        formatProfile: z.unknown().optional(),
        legacyUobAcknowledged: z.boolean().default(false),
        uobV304: z.unknown().optional(),
        maybankAps: z.unknown().optional(),
        enabled: z.boolean(),
        companyConfirmed: z.boolean(),
        confirmationReference: requiredText,
        idempotencyKey: key,
      })
      .strict()
      .parse(raw);
    const old = data.id
      ? await scopedRow<HrBankProfile>(ctx, hrBankProfile, data.id)
      : undefined;
    if (old && (data.version !== old.version || !old.isCurrent))
      throw new HrError(
        'Profile revision changed. Refresh and try again.',
        409
      );
    const oldDetails = old
      ? await open<ProfileDetails>(old.detailsEncrypted)
      : undefined;
    const debitAccount = data.debitAccount ?? oldDetails?.debitAccount;
    if (!debitAccount) throw new HrError('Debit account is required');
    const formatProfile =
      data.formatProfile == null
        ? undefined
        : parseBankExportFormatProfile(data.formatProfile, data.bankId);
    if (
      (data.uobV304 != null && data.bankId !== 'UOB') ||
      (data.maybankAps != null && data.bankId !== 'MAYBANK')
    )
      throw new HrError('The selected format does not match this bank');
    if (
      [formatProfile, data.uobV304, data.maybankAps].filter((v) => v != null)
        .length > 1
    )
      throw new HrError('Choose exactly one format profile');
    const uobV304 =
      data.uobV304 == null ? undefined : parseUobV304Profile(data.uobV304);
    const maybankAps =
      data.maybankAps == null
        ? undefined
        : parseMaybankApsProfile(data.maybankAps);
    if (data.enabled && uobV304 && !data.legacyUobAcknowledged)
      throw new HrError(
        'UOB legacy format requires explicit legacy acknowledgement'
      );
    if (
      data.enabled &&
      (!data.companyConfirmed ||
        (!formatProfile && !data.uobV304 && !data.maybankAps))
    )
      throw new HrError(
        'An enabled profile needs a company-confirmed specification. Company confirmation is not bank certification.'
      );
    const details = {
      debitAccount,
      debitAccountName: data.debitAccountName,
      debitBankBic: data.debitBankBic,
      organisationId: data.organisationId,
      formatProfile,
      legacyUobAcknowledged: data.legacyUobAcknowledged,
      uobV304,
      maybankAps,
      confirmationReference: data.confirmationReference,
    };
    const newId = getUuid();
    const value = {
      id: newId,
      companyId: ctx.companyId,
      profileKey: old?.profileKey ?? newId,
      revision: (old?.revision ?? 0) + 1,
      bankId: data.bankId,
      label: data.label,
      debitAccountMasked: maskAccount(debitAccount),
      detailsEncrypted: await seal(details),
      enabled: data.enabled,
      companyConfirmed: data.companyConfirmed,
      ...metadata(ctx),
    };
    return persist(
      ctx,
      action,
      idempotencyKey,
      fingerprint,
      { id: newId },
      (q) => [
        old &&
          claim(
            ctx,
            hrBankProfile,
            old.id,
            data.version!,
            eq(hrBankProfile.isCurrent, true)
          ),
        old &&
          q
            .update(hrBankProfile)
            .set({
              isCurrent: false,
              version: sql`${hrBankProfile.version}+1`,
              updatedAt: Date.now(),
            })
            .where(eq(hrBankProfile.id, old.id)),
        q.insert(hrBankProfile).values(value),
      ],
      {
        before: old ? { id: old.id, revision: old.revision } : undefined,
        after: {
          id: newId,
          bankId: data.bankId,
          revision: value.revision,
          companyConfirmed: data.companyConfirmed,
          accountMasked: value.debitAccountMasked,
        },
        reason: data.confirmationReference,
      },
      undefined,
      sessionId
    );
  }

  if (action === 'beneficiary.save') {
    const data = z
      .object({
        id: id.optional(),
        version: version.optional(),
        personId: id,
        slot: z.union([z.literal(1), z.literal(2)]).default(1),
        bankBic: bic,
        bankAccount: account.optional(),
        accountName: requiredText.max(140),
        idempotencyKey: key,
      })
      .strict()
      .parse(raw);
    await requirePerson(ctx, data.personId);
    const [existing] = await db()
      .select()
      .from(hrBankBeneficiary)
      .where(
        and(
          eq(hrBankBeneficiary.companyId, ctx.companyId),
          eq(hrBankBeneficiary.personId, data.personId),
          eq(hrBankBeneficiary.slot, data.slot)
        )
      );
    const old = existing as HrBankBeneficiary | undefined;
    if (old && (data.id !== old.id || data.version !== old.version))
      throw new HrError('Beneficiary changed. Refresh and try again.', 409);
    if (!old && data.id)
      throw new HrError('Beneficiary not found in this company', 404);
    const oldDetails = old
      ? await open<BeneficiaryDetails>(old.detailsEncrypted)
      : undefined;
    const bankAccount = data.bankAccount ?? oldDetails?.bankAccount;
    if (!bankAccount) throw new HrError('Beneficiary account is required');
    const otherSlot = data.slot === 1 ? 2 : 1;
    const [other] = await db()
      .select()
      .from(hrBankBeneficiary)
      .where(
        and(
          eq(hrBankBeneficiary.companyId, ctx.companyId),
          eq(hrBankBeneficiary.personId, data.personId),
          eq(hrBankBeneficiary.slot, otherSlot)
        )
      );
    if (
      other &&
      (other.bankBic.length === 8 ? other.bankBic + 'XXX' : other.bankBic) ===
        (data.bankBic.length === 8 ? data.bankBic + 'XXX' : data.bankBic) &&
      (await open<BeneficiaryDetails>(other.detailsEncrypted)).bankAccount ===
        bankAccount
    )
      throw new HrError('Employee bank accounts must be different.', 409);
    const beneficiaryId = old?.id ?? getUuid();
    const detailsEncrypted = await seal({
      bankAccount,
      accountName: data.accountName,
    });
    return persist(
      ctx,
      action,
      idempotencyKey,
      fingerprint,
      { id: beneficiaryId },
      (q) => [
        guard({
          table: hrCompany,
          column: 'name',
          where: eq(hrCompany.id, ctx.companyId),
          require: other
            ? sql`exists(select 1 from ${hrBankBeneficiary} b where b.company_id=${ctx.companyId} and b.person_id=${data.personId} and b.slot=${otherSlot} and b.id=${other.id} and b.version=${other.version} and b.bank_bic=${other.bankBic} and b.details_encrypted=${other.detailsEncrypted})`
            : sql`not exists(select 1 from ${hrBankBeneficiary} b where b.company_id=${ctx.companyId} and b.person_id=${data.personId} and b.slot=${otherSlot})`,
          message: 'Beneficiary changed. Refresh and try again.',
        }),
        ...(old
          ? [
              claim(
                ctx,
                hrBankBeneficiary,
                old.id,
                data.version!,
                and(
                  eq(hrBankBeneficiary.personId, data.personId),
                  eq(hrBankBeneficiary.slot, data.slot)
                )
              ),
              q
                .update(hrBankBeneficiary)
                .set({
                  bankBic: data.bankBic,
                  accountMasked: maskAccount(bankAccount),
                  detailsEncrypted,
                  // Any change needs a fresh confirmation by another user.
                  changedBy: ctx.userId,
                  confirmedBy: null,
                  confirmedAt: null,
                  version: sql`${hrBankBeneficiary.version}+1`,
                  updatedAt: Date.now(),
                })
                .where(eq(hrBankBeneficiary.id, old.id)),
            ]
          : [
              q.insert(hrBankBeneficiary).values({
                id: beneficiaryId,
                companyId: ctx.companyId,
                personId: data.personId,
                slot: data.slot,
                bankBic: data.bankBic,
                accountMasked: maskAccount(bankAccount),
                detailsEncrypted,
                changedBy: ctx.userId,
                ...metadata(ctx),
              }),
            ]),
      ],
      {
        personId: data.personId,
        before: old
          ? {
              slot: old.slot,
              accountMasked: safeStoredAccountMask(old.accountMasked),
              bankBic: old.bankBic,
              confirmed: old.confirmedAt !== null,
            }
          : undefined,
        after: {
          slot: data.slot,
          accountMasked: maskAccount(bankAccount),
          bankBic: data.bankBic,
          confirmed: false,
        },
      },
      undefined,
      sessionId
    );
  }

  if (action === 'beneficiary.confirm') {
    const data = z
      .object({ id, version, idempotencyKey: key })
      .strict()
      .parse(raw);
    const b = await scopedRow<HrBankBeneficiary>(
      ctx,
      hrBankBeneficiary,
      data.id
    );
    if (b.version !== data.version)
      throw new HrError('Beneficiary changed. Refresh and try again.', 409);
    if (b.confirmedAt !== null)
      throw new HrError('Beneficiary bank details are already confirmed.', 409);
    if (b.changedBy === ctx.userId || b.personId === ctx.personId)
      throw new HrError(
        'Whoever changed these bank details, or the employee themselves, cannot confirm them.',
        403
      );
    return persist(
      ctx,
      action,
      idempotencyKey,
      fingerprint,
      { id: b.id },
      (q) => [
        claim(
          ctx,
          hrBankBeneficiary,
          b.id,
          data.version,
          and(
            isNull(hrBankBeneficiary.confirmedAt),
            ne(hrBankBeneficiary.changedBy, ctx.userId),
            ne(hrBankBeneficiary.personId, ctx.personId ?? '')
          )
        ),
        q
          .update(hrBankBeneficiary)
          .set({
            confirmedBy: ctx.userId,
            confirmedAt: Date.now(),
            version: sql`${hrBankBeneficiary.version}+1`,
            updatedAt: Date.now(),
          })
          .where(eq(hrBankBeneficiary.id, b.id)),
      ],
      {
        personId: b.personId,
        before: {
          accountMasked: safeStoredAccountMask(b.accountMasked),
          bankBic: b.bankBic,
          changedBy: b.changedBy,
          confirmed: false,
        },
        after: {
          accountMasked: safeStoredAccountMask(b.accountMasked),
          bankBic: b.bankBic,
          confirmed: true,
          confirmedBy: ctx.userId,
        },
      },
      undefined,
      sessionId
    );
  }

  if (action === 'batch.create' || action === 'batch.createPartial') {
    const partial = action === 'batch.createPartial';
    const data = z
      .object({
        profileId: id,
        payrollIds: z.array(id).min(1).max(50),
        expectedRecipients: z
          .array(
            z
              .object({
                payrollId: id,
                payrollVersion: version,
                beneficiaryId: id,
                beneficiaryVersion: version,
                amountCents: z
                  .number()
                  .int()
                  .positive()
                  .max(100_000_000)
                  .optional(),
              })
              .strict()
          )
          .min(1)
          .max(50)
          .optional(),
        paymentDate: z.iso.date(),
        reference: requiredText.max(140),
        idempotencyKey: key,
      })
      .strict()
      .parse(raw);
    if (new Set(data.payrollIds).size !== data.payrollIds.length)
      throw new HrError('Payroll IDs must be unique');
    if (
      data.expectedRecipients &&
      (data.expectedRecipients.length !== data.payrollIds.length ||
        new Set(data.expectedRecipients.map((item) => item.payrollId)).size !==
          data.payrollIds.length ||
        data.expectedRecipients.some(
          (item) => !data.payrollIds.includes(item.payrollId)
        ))
    )
      throw new HrError('Payroll changed. Refresh and try again.', 409);
    if (
      partial &&
      (!data.expectedRecipients ||
        data.expectedRecipients.some((item) => item.amountCents === undefined))
    )
      throw new HrError('Payroll changed. Refresh and try again.', 409);
    if (
      !partial &&
      data.expectedRecipients?.some((item) => item.amountCents !== undefined)
    )
      throw new HrError('Payroll changed. Refresh and try again.', 409);
    if (data.paymentDate < singaporeToday())
      throw new HrError('Payment date cannot be in the past');
    const profile = await scopedRow<HrBankProfile>(
      ctx,
      hrBankProfile,
      data.profileId
    );
    if (!profile.enabled || !profile.companyConfirmed || !profile.isCurrent)
      throw new HrError(
        'Select a current enabled company-confirmed bank profile'
      );
    const pd = await open<ProfileDetails>(profile.detailsEncrypted);
    const payrolls: HrPayroll[] = await db()
      .select()
      .from(hrPayroll)
      .where(
        and(
          eq(hrPayroll.companyId, ctx.companyId),
          inArray(hrPayroll.id, data.payrollIds)
        )
      );
    if (payrolls.length !== data.payrollIds.length)
      throw new HrError('Payroll not found in this company', 404);
    const batchId = getUuid();
    const items: Array<{
      payroll: HrPayroll;
      beneficiary: HrBankBeneficiary;
      person: typeof hrPerson.$inferSelect;
      details: BeneficiaryDetails;
      id: string;
      amountCents: number;
      reimbursement: Awaited<ReturnType<typeof prepareClaimPayrollCash>>;
    }> = [];
    for (const payrollId of data.payrollIds) {
      const payroll = payrolls.find((p) => p.id === payrollId)!;
      const expected = data.expectedRecipients?.find(
        (item) => item.payrollId === payrollId
      );
      if (expected && expected.payrollVersion !== payroll.version)
        throw new HrError('Payroll changed. Refresh and try again.', 409);
      if (payroll.status !== 'approved' || payroll.currency !== 'SGD')
        throw new HrError(
          'Only approved SGD payroll can enter a payment batch'
        );
      requireLegacyPaymentProof(payroll);
      const obligation = await currentObligation(ctx, payroll);
      const availableCents =
        obligation.balanceCents - payroll.bankReservedCents;
      const amountCents = partial ? expected!.amountCents! : availableCents;
      if (!Number.isSafeInteger(availableCents) || availableCents <= 0)
        throw new HrError('Payroll has no unreserved payable balance');
      if (amountCents > availableCents)
        throw new HrError(
          'Payroll has insufficient unreserved payable balance.',
          409
        );
      const reimbursement = await prepareClaimPayrollCash(
        ctx,
        payroll,
        amountCents,
        batchId,
        'pay'
      );
      const person = await requirePerson(ctx, payroll.personId);
      const [beneficiary] = await db()
        .select()
        .from(hrBankBeneficiary)
        .where(
          and(
            eq(hrBankBeneficiary.companyId, ctx.companyId),
            eq(hrBankBeneficiary.personId, payroll.personId),
            partial
              ? eq(hrBankBeneficiary.id, expected!.beneficiaryId)
              : eq(hrBankBeneficiary.slot, 1)
          )
        );
      if (!beneficiary)
        throw new HrError(
          'Save beneficiary bank details before creating this batch'
        );
      if (
        expected &&
        (expected.beneficiaryId !== beneficiary.id ||
          expected.beneficiaryVersion !== beneficiary.version)
      )
        throw new HrError('Beneficiary changed. Refresh and try again.', 409);
      if (beneficiary.confirmedAt === null)
        throw new HrError(
          'Beneficiary bank details were changed and must be confirmed by another authorised user before payment.',
          409
        );
      items.push({
        payroll,
        person,
        beneficiary,
        details: await open<BeneficiaryDetails>(beneficiary.detailsEncrypted),
        id: getUuid(),
        amountCents,
        reimbursement,
      });
    }
    const totalAmountCents = items.reduce((n, i) => n + i.amountCents, 0);
    if (!Number.isSafeInteger(totalAmountCents))
      throw new HrError('Batch amount exceeds the supported range');
    const snapshot: BankExportSnapshot = {
      batchId,
      paymentDate: data.paymentDate,
      debitAccount: pd.debitAccount,
      debitAccountName: pd.debitAccountName,
      debitBankBic: pd.debitBankBic,
      organisationId: pd.organisationId || undefined,
      reference: data.reference,
      items: items.map((i) => ({
        instructionId: i.id,
        payrollId: i.payroll.id,
        employeeName: i.details.accountName,
        bankBic: i.beneficiary.bankBic,
        bankAccount: i.details.bankAccount,
        amountCents: i.amountCents,
        reference: `WP${i.id.replaceAll('-', '')}`,
      })),
    };
    const frozen: Frozen = {
      bankId: profile.bankId as Frozen['bankId'],
      snapshot,
      formatProfile: pd.formatProfile,
      legacyUobAcknowledged: pd.legacyUobAcknowledged,
      uobV304: pd.uobV304,
      ...('maybankAps' in pd ? { maybankAps: pd.maybankAps } : {}),
    };
    // Validate before reserving. No file or payment is submitted to a bank here.
    const preview = renderBankExport({ ...frozen, asOfDate: singaporeToday() });
    frozen.preview = {
      warnings: preview.warnings,
      formatId: preview.formatId,
      formatVersion: preview.formatVersion,
    };
    const snapshotEncrypted = await seal(frozen);
    const financial = await prepareCashTransition(
      ctx,
      items.map((i) => ({
        payrollId: i.payroll.id,
        paidDelta: 0,
        reservedDelta: i.amountCents,
      })),
      'bank.reserve',
      batchId
    );
    return persist(
      ctx,
      action,
      idempotencyKey,
      fingerprint,
      { id: batchId },
      (q) => [
        paymentReviewMode?.guard,
        claim(
          ctx,
          hrBankProfile,
          profile.id,
          profile.version,
          and(
            eq(hrBankProfile.enabled, true),
            eq(hrBankProfile.isCurrent, true),
            eq(hrBankProfile.companyConfirmed, true)
          )
        ),
        q.insert(hrPayrollPaymentBatch).values({
          id: batchId,
          companyId: ctx.companyId,
          profileId: profile.id,
          bankId: profile.bankId,
          paymentDate: data.paymentDate,
          reference: data.reference,
          itemCount: items.length,
          totalAmountCents,
          snapshotEncrypted,
          ...metadata(ctx),
        }),
        ...items.flatMap((i) => [
          ...(i.reimbursement?.guards() ?? []),
          claim(
            ctx,
            hrBankBeneficiary,
            i.beneficiary.id,
            i.beneficiary.version,
            and(
              eq(hrBankBeneficiary.slot, i.beneficiary.slot),
              eq(hrBankBeneficiary.personId, i.payroll.personId),
              sql`${hrBankBeneficiary.confirmedAt} is not null`
            )
          ),
          claim(
            ctx,
            hrPayroll,
            i.payroll.id,
            i.payroll.version,
            and(
              eq(hrPayroll.status, 'approved'),
              eq(hrPayroll.currency, 'SGD'),
              legacyPaymentProofGuard(i.payroll),
              noInternalStagedPayroll(ctx, i.payroll.id),
              i.reimbursement
                ? sql`1`
                : payrollHasNoExpenseClaims(ctx, i.payroll.id),
              sql`${hrPayroll.paidCents}+${hrPayroll.bankReservedCents}+${i.amountCents}<=${hrPayroll.grossCents}-${hrPayroll.otherDeductionsCents}-${hrPayroll.allocatedCents}`
            )
          ),
          q
            .update(hrPayroll)
            .set({
              bankReservedCents: sql`${hrPayroll.bankReservedCents}+${i.amountCents}`,
              version: sql`${hrPayroll.version}+1`,
              updatedAt: Date.now(),
            })
            .where(eq(hrPayroll.id, i.payroll.id)),
          q.insert(hrPayrollPaymentItem).values({
            id: i.id,
            companyId: ctx.companyId,
            batchId,
            payrollId: i.payroll.id,
            personId: i.payroll.personId,
            beneficiaryId: i.beneficiary.id,
            employeeName: i.details.accountName,
            bankBic: i.beneficiary.bankBic,
            accountMasked: maskAccount(i.details.bankAccount),
            amountCents: i.amountCents,
            ...metadata(ctx),
          }),
        ]),
      ],
      {
        after: {
          profileId: profile.id,
          status: 'prepared',
          itemCount: items.length,
          totalAmountCents,
          payrollIds: data.payrollIds,
        },
      },
      financial,
      sessionId
    );
  }

  if (action === 'batch.export') {
    const data = z
      .object({ id, version, idempotencyKey: key })
      .strict()
      .parse(raw);
    const batch = await scopedRow<HrPayrollPaymentBatch>(
      ctx,
      hrPayrollPaymentBatch,
      data.id
    );
    const [existing] = await db()
      .select()
      .from(hrBankExportArtifact)
      .where(
        and(
          eq(hrBankExportArtifact.companyId, ctx.companyId),
          eq(hrBankExportArtifact.batchId, batch.id)
        )
      );
    if (existing) {
      if (batch.status === 'cancelled')
        throw new HrError('Cancelled batches cannot be exported');
      return persist(
        ctx,
        action,
        idempotencyKey,
        fingerprint,
        { id: batch.id, artifactId: existing.id },
        (q) => [
          paymentReviewMode?.guard,
          claim(
            ctx,
            hrPayrollPaymentBatch,
            batch.id,
            batch.version,
            sql`${hrPayrollPaymentBatch.status}<>'cancelled'`
          ),
        ],
        {
          after: {
            artifactId: existing.id,
            checksum: existing.checksum,
            reused: true,
          },
        },
        undefined,
        sessionId
      );
    }
    if (batch.status !== 'prepared')
      throw new HrError('Only a prepared batch can be exported');
    const frozen = await open<Frozen>(batch.snapshotEncrypted);
    // Prepared batches may predate the legacy approval-evidence guard. Validate
    // their legacy items before creating a new bank file; keep already-issued
    // artifacts and reconciliation available as evidence of real-world events.
    const batchItems: HrPayrollPaymentItem[] = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(
        and(
          eq(hrPayrollPaymentItem.companyId, ctx.companyId),
          eq(hrPayrollPaymentItem.batchId, batch.id)
        )
      );
    if (batchItems.length !== batch.itemCount)
      throw new HrError(
        'Bank batch items are unavailable or inconsistent.',
        409
      );
    const rows: HrPayroll[] = batchItems.length
      ? await db()
          .select()
          .from(hrPayroll)
          .where(
            and(
              eq(hrPayroll.companyId, ctx.companyId),
              inArray(
                hrPayroll.id,
                batchItems.map((item) => item.payrollId)
              )
            )
          )
      : [];
    if (rows.length !== batchItems.length)
      throw new HrError(
        'Bank batch items are unavailable or inconsistent.',
        409
      );
    const expenseWhere = and(
      eq(hrPayrollSourceClaim.companyId, ctx.companyId),
      inArray(
        hrPayrollSourceClaim.payrollId,
        batchItems.map((item) => item.payrollId)
      ),
      eq(hrPayrollSourceClaim.sourceKind, 'expense_claim'),
      eq(hrPayrollSourceClaim.status, 'active')
    )!;
    const expenseSources = await db()
      .select()
      .from(hrPayrollSourceClaim)
      .where(expenseWhere);
    const claimSetting =
      expenseSources.length &&
      process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED === 'true'
        ? await capturePayrollClaimSetting(ctx.companyId)
        : null;
    if (expenseSources.length && (!claimSetting || !claimSetting.enabled))
      throw new HrError('Payroll reimbursement payment is disabled.', 409);
    const legacyItems = batchItems.flatMap((item) => {
      const payroll = rows.find((row) => row.id === item.payrollId);
      if (!payroll || payroll.personId !== item.personId)
        throw new HrError(
          'Bank batch items are unavailable or inconsistent.',
          409
        );
      if (payroll.mode !== 'legacy_manual' || payroll.adjustmentCaseId !== null)
        return [];
      requireLegacyPaymentProof(payroll);
      const frozenItem = frozen.snapshot.items.find(
        (entry) => entry.instructionId === item.id
      );
      if (
        item.status !== 'reserved' ||
        payroll.status !== 'approved' ||
        !frozenItem ||
        frozenItem.payrollId !== payroll.id ||
        frozenItem.amountCents !== item.amountCents ||
        payroll.bankReservedCents < item.amountCents ||
        item.amountCents >
          payroll.grossCents -
            payroll.otherDeductionsCents -
            payroll.allocatedCents -
            payroll.paidCents
      )
        throw new HrError(
          'Bank batch items are unavailable or inconsistent.',
          409
        );
      return [{ item, payroll }];
    });
    const file = renderBankExport({ ...frozen, asOfDate: singaporeToday() });
    if (file.totalAmountCents !== batch.totalAmountCents)
      throw new HrError('Frozen batch totals do not match the export');
    const artifactId = getUuid();
    const checksum = await sha256(file.content);
    const fileReservationKey =
      file.formatId === 'uob-giro-payroll-v3.04-legacy' && frozen.uobV304
        ? await sha256(
            stable({
              companyId: ctx.companyId,
              bankId: batch.bankId,
              fileType: 'GA',
              creationDate: frozen.uobV304.creationDate,
              sequenceNumber: frozen.uobV304.sequenceNumber,
            })
          )
        : null;
    const contentEncrypted = await seal(bytesToBase64(file.content));
    try {
      return await persist(
        ctx,
        action,
        idempotencyKey,
        fingerprint,
        { id: batch.id, artifactId },
        (q) => [
          paymentReviewMode?.guard,
          claimSetting?.guard,
          guard({
            table: hrCompany,
            column: 'uen',
            where: eq(hrCompany.id, ctx.companyId),
            require: setCondition(
              hrPayrollSourceClaim,
              expenseWhere,
              expenseSources,
              ['id', 'payrollId', 'sourceId', 'status']
            ),
            message: 'Payroll reimbursement sources changed.',
          }),
          ...rows
            .filter(
              (payroll) =>
                payroll.mode !== 'legacy_manual' ||
                payroll.adjustmentCaseId !== null
            )
            .map((payroll) =>
              claim(
                ctx,
                hrPayroll,
                payroll.id,
                payroll.version,
                legacyPaymentProofGuard(payroll)
              )
            ),
          ...legacyItems.flatMap(({ item, payroll }) => [
            claim(
              ctx,
              hrPayroll,
              payroll.id,
              payroll.version,
              and(
                legacyPaymentProofGuard(payroll),
                eq(hrPayroll.status, 'approved'),
                eq(hrPayroll.paidCents, payroll.paidCents),
                eq(hrPayroll.bankReservedCents, payroll.bankReservedCents)
              )
            ),
            claim(
              ctx,
              hrPayrollPaymentItem,
              item.id,
              item.version,
              and(
                eq(hrPayrollPaymentItem.batchId, batch.id),
                eq(hrPayrollPaymentItem.payrollId, payroll.id),
                eq(hrPayrollPaymentItem.personId, payroll.personId),
                eq(hrPayrollPaymentItem.status, 'reserved'),
                eq(hrPayrollPaymentItem.amountCents, item.amountCents)
              )
            ),
          ]),
          claim(
            ctx,
            hrPayrollPaymentBatch,
            batch.id,
            data.version,
            eq(hrPayrollPaymentBatch.status, 'prepared')
          ),
          q.insert(hrBankExportArtifact).values({
            id: artifactId,
            companyId: ctx.companyId,
            batchId: batch.id,
            fileName: file.fileName,
            mimeType: file.mimeType,
            formatId: file.formatId,
            formatVersion: file.formatVersion,
            recordCount: file.recordCount,
            totalAmountCents: file.totalAmountCents,
            checksum,
            fileReservationKey,
            contentEncrypted,
            createdAt: Date.now(),
            createdBy: ctx.userId,
          }),
          q
            .update(hrPayrollPaymentBatch)
            .set({
              status: 'exported',
              version: sql`${hrPayrollPaymentBatch.version}+1`,
              updatedAt: Date.now(),
            })
            .where(eq(hrPayrollPaymentBatch.id, batch.id)),
        ],
        {
          before: { status: batch.status },
          after: {
            status: 'exported',
            artifactId,
            checksum,
            totalAmountCents: batch.totalAmountCents,
          },
        },
        undefined,
        sessionId
      );
    } catch (error) {
      if (sessionId)
        await atomic(() => [
          permissionGuard(ctx),
          bankSessionGuard(ctx, sessionId),
        ]);
      const [committed] = await db()
        .select()
        .from(hrBankExportArtifact)
        .where(
          and(
            eq(hrBankExportArtifact.companyId, ctx.companyId),
            eq(hrBankExportArtifact.batchId, batch.id)
          )
        );
      const current = await scopedRow<HrPayrollPaymentBatch>(
        ctx,
        hrPayrollPaymentBatch,
        batch.id
      );
      if (!committed || current.status === 'cancelled') {
        if (fileReservationKey) {
          const [reserved] = await db()
            .select({ id: hrBankExportArtifact.id })
            .from(hrBankExportArtifact)
            .where(
              eq(hrBankExportArtifact.fileReservationKey, fileReservationKey)
            );
          if (reserved)
            throw new HrError(
              'This UOB company, file type, creation date and sequence number already identify another export. Use a newly confirmed sequence.',
              409
            );
        }
        throw error;
      }
      return persist(
        ctx,
        action,
        idempotencyKey,
        fingerprint,
        { id: batch.id, artifactId: committed.id },
        (q) => [
          claim(
            ctx,
            hrPayrollPaymentBatch,
            current.id,
            current.version,
            sql`${hrPayrollPaymentBatch.status}<>'cancelled'`
          ),
        ],
        {
          after: {
            artifactId: committed.id,
            checksum: committed.checksum,
            reused: true,
          },
        },
        undefined,
        sessionId
      );
    }
  }

  if (action === 'batch.recordSubmission') {
    const data = z
      .object({
        id,
        version,
        bankReference: requiredText,
        evidenceReference: requiredText,
        idempotencyKey: key,
      })
      .strict()
      .parse(raw);
    const batch = await scopedRow<HrPayrollPaymentBatch>(
      ctx,
      hrPayrollPaymentBatch,
      data.id
    );
    return persist(
      ctx,
      action,
      idempotencyKey,
      fingerprint,
      { id: batch.id },
      (q) => [
        claim(
          ctx,
          hrPayrollPaymentBatch,
          batch.id,
          data.version,
          eq(hrPayrollPaymentBatch.status, 'exported')
        ),
        q
          .update(hrPayrollPaymentBatch)
          .set({
            status: 'submitted',
            submittedReference: data.bankReference,
            submissionEvidence: data.evidenceReference,
            submittedAt: Date.now(),
            submittedBy: ctx.userId,
            version: sql`${hrPayrollPaymentBatch.version}+1`,
            updatedAt: Date.now(),
          })
          .where(eq(hrPayrollPaymentBatch.id, batch.id)),
      ],
      {
        before: { status: batch.status },
        after: { status: 'submitted', bankReference: data.bankReference },
        reason: data.evidenceReference,
      },
      undefined,
      sessionId
    );
  }

  if (
    action === 'batch.reconcileItem' ||
    action === 'batch.reconcileReviewedCandidate'
  ) {
    try {
      await authorize(ctx, 'payment.write');
      const recovery =
        action === 'batch.reconcileReviewedCandidate'
          ? await prepareBankRecoveryApproval(ctx, raw)
          : null;
      const data =
        recovery?.data ??
        z
          .object({
            id,
            version,
            itemId: id,
            itemVersion: version,
            paidOn: z.iso.date(),
            bankReference: requiredText,
            evidenceReference: requiredText,
            idempotencyKey: key,
          })
          .strict()
          .parse(raw);
      const clock = await paymentTenantClock(ctx.companyId);
      if (data.paidOn > clock.day)
        throw new HrError('Recorded bank payment date cannot be in the future');
      const batch = await scopedRow<HrPayrollPaymentBatch>(
        ctx,
        hrPayrollPaymentBatch,
        data.id
      );
      if (!['submitted', 'cancelled'].includes(batch.status))
        throw new HrError(
          'Record bank submission before reconciling a payment'
        );
      const item = await scopedRow<HrPayrollPaymentItem>(
        ctx,
        hrPayrollPaymentItem,
        data.itemId
      );
      if (item.batchId !== batch.id || item.status !== 'reserved')
        throw new HrError(
          'Only a reserved item in this batch can be reconciled'
        );
      // One bank transaction reference may cover a whole bulk file, but never a
      // second file: reusing it would post two payments for one bank movement.
      const reusedReference = sql`not exists(select 1 from ${hrPayrollPaymentItem} where ${hrPayrollPaymentItem.companyId}=${ctx.companyId} and ${hrPayrollPaymentItem.bankReference}=${data.bankReference} and ${hrPayrollPaymentItem.batchId}<>${batch.id})`;
      const [reused] = await db()
        .select({ id: hrPayrollPaymentItem.id })
        .from(hrPayrollPaymentItem)
        .where(
          and(
            eq(hrPayrollPaymentItem.companyId, ctx.companyId),
            eq(hrPayrollPaymentItem.bankReference, data.bankReference),
            ne(hrPayrollPaymentItem.batchId, batch.id)
          )
        )
        .limit(1);
      if (reused) throw new HrError(DUPLICATE_BANK_REFERENCE, 409);
      const payroll = await scopedRow<HrPayroll>(
        ctx,
        hrPayroll,
        item.payrollId
      );
      if (payroll.currency !== 'SGD')
        throw new HrError('Bank-linked payroll currency must be SGD.', 409);
      const paymentId = getUuid();
      const reimbursement = await prepareClaimPayrollCash(
        ctx,
        payroll,
        item.amountCents,
        paymentId,
        'pay',
        '',
        paymentId,
        'bank_reserved'
      );
      const financial = await prepareCashTransition(
        ctx,
        [
          {
            payrollId: payroll.id,
            paidDelta: item.amountCents,
            reservedDelta: -item.amountCents,
          },
        ],
        'bank.settle',
        paymentId
      );
      return await persist(
        ctx,
        action,
        idempotencyKey,
        fingerprint,
        { id: batch.id, itemId: item.id, paymentId },
        (q) => [
          paymentReviewMode?.guard,
          ...(recovery?.guards ?? []),
          clock.guard,
          ...(reimbursement?.guards() ?? []),
          claim(
            ctx,
            hrPayrollPaymentBatch,
            batch.id,
            data.version,
            eq(hrPayrollPaymentBatch.status, batch.status)
          ),
          claim(
            ctx,
            hrPayrollPaymentItem,
            item.id,
            data.itemVersion,
            eq(hrPayrollPaymentItem.status, 'reserved')
          ),
          guard({
            table: hrPayrollPaymentBatch,
            column: 'companyId',
            where: and(
              eq(hrPayrollPaymentBatch.id, batch.id),
              eq(hrPayrollPaymentBatch.companyId, ctx.companyId)
            ),
            require: reusedReference,
            message: DUPLICATE_BANK_REFERENCE,
          }),
          claim(
            ctx,
            hrPayroll,
            payroll.id,
            payroll.version,
            and(
              eq(hrPayroll.status, 'approved'),
              eq(hrPayroll.currency, 'SGD'),
              reimbursement
                ? sql`1`
                : payrollHasNoExpenseClaims(ctx, payroll.id),
              sql`${hrPayroll.bankReservedCents}>=${item.amountCents}`
            )
          ),
          ...(reimbursement?.steps(q) ?? []),
          q.insert(hrPayment).values({
            id: paymentId,
            companyId: ctx.companyId,
            personId: item.personId,
            payrollId: item.payrollId,
            kind: 'payroll_payment',
            amountCents: item.amountCents,
            currency: 'SGD',
            paidOn: data.paidOn,
            method: 'bank',
            reference: data.bankReference,
            reason: `Bank result evidence: ${data.evidenceReference}`,
            ...metadata(ctx),
          }),
          q
            .update(hrPayroll)
            .set({
              paidCents: sql`${hrPayroll.paidCents}+${item.amountCents}`,
              bankReservedCents: sql`${hrPayroll.bankReservedCents}-${item.amountCents}`,
              version: sql`${hrPayroll.version}+1`,
              updatedAt: Date.now(),
            })
            .where(eq(hrPayroll.id, payroll.id)),
          q
            .update(hrPayrollPaymentItem)
            .set({
              status: 'posted',
              paymentId,
              paidOn: data.paidOn,
              bankReference: data.bankReference,
              resultEvidence: data.evidenceReference,
              reconciledAt: Date.now(),
              reconciledBy: ctx.userId,
              version: sql`${hrPayrollPaymentItem.version}+1`,
              updatedAt: Date.now(),
            })
            .where(eq(hrPayrollPaymentItem.id, item.id)),
          q
            .update(hrPayrollPaymentBatch)
            .set({
              version: sql`${hrPayrollPaymentBatch.version}+1`,
              updatedAt: Date.now(),
            })
            .where(eq(hrPayrollPaymentBatch.id, batch.id)),
          ...(recovery?.steps(q, paymentId) ?? []),
        ],
        {
          personId: item.personId,
          before: {
            status: item.status,
            paidCents: payroll.paidCents,
            reservedCents: payroll.bankReservedCents,
          },
          after: {
            status: 'posted',
            paymentId,
            amountCents: item.amountCents,
            bankReference: data.bankReference,
            paidOn: data.paidOn,
          },
          reason: data.evidenceReference,
        },
        financial,
        sessionId
      );
    } catch (error) {
      if (action === 'batch.reconcileReviewedCandidate') {
        await authorize(ctx, permission);
        await authorize(ctx, 'payment.write');
        const replay = await receipt(
          ctx,
          action,
          idempotencyKey,
          fingerprint,
          sessionId
        );
        if (replay) return replay;
      }
      throw error;
    }
  }

  if (action === 'batch.reopenReconciliation')
    return reopenReconciliation(
      ctx,
      raw,
      idempotencyKey,
      fingerprint,
      sessionId
    );

  if (action === 'batch.releaseItem')
    return releaseItem(ctx, raw, idempotencyKey, fingerprint, sessionId);

  const data = z
    .object({
      id,
      version,
      reason: requiredText,
      bankDisposition: z.enum(['not_submitted', 'bank_cancelled']).optional(),
      evidenceReference: text.optional(),
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const batch = await scopedRow<HrPayrollPaymentBatch>(
    ctx,
    hrPayrollPaymentBatch,
    data.id
  );
  if (
    batch.status !== 'prepared' &&
    (!data.bankDisposition || !data.evidenceReference)
  )
    throw new HrError(
      'Exported batches require disposition evidence before releasing reserved pay'
    );
  if (
    ['submitted', 'cancelled'].includes(batch.status) &&
    data.bankDisposition !== 'bank_cancelled'
  )
    throw new HrError(
      'A submitted batch requires confirmed bank cancellation evidence'
    );
  // Only the people who hold a copy of the file can attest it never reached the
  // bank. If anyone else downloaded it, require the bank's cancellation evidence.
  const otherDownload = sql`exists(select 1 from ${hrAuditLog} where ${hrAuditLog.companyId}=${ctx.companyId} and ${hrAuditLog.action}='bankExport.download' and ${hrAuditLog.actorUserId}<>${ctx.userId} and ${hrAuditLog.entityId} in(select ${hrBankExportArtifact.id} from ${hrBankExportArtifact} where ${hrBankExportArtifact.companyId}=${ctx.companyId} and ${hrBankExportArtifact.batchId}=${batch.id}))`;
  if (data.bankDisposition === 'not_submitted') {
    const [downloaded] = await db()
      .select({ id: hrAuditLog.id })
      .from(hrAuditLog)
      .where(and(eq(hrAuditLog.companyId, ctx.companyId), otherDownload))
      .limit(1);
    if (downloaded) throw new HrError(DOWNLOADED_BY_OTHER, 409);
  }
  const items: HrPayrollPaymentItem[] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(
      and(
        eq(hrPayrollPaymentItem.companyId, ctx.companyId),
        eq(hrPayrollPaymentItem.batchId, batch.id),
        eq(hrPayrollPaymentItem.status, 'reserved')
      )
    );
  if (!items.length)
    throw new HrError('This batch has no unpaid reservations to cancel');
  const releasedCents = items.reduce(
    (total, item) => total + item.amountCents,
    0
  );
  const payrolls = await Promise.all(
    items.map((i) => scopedRow<HrPayroll>(ctx, hrPayroll, i.payrollId))
  );
  const reimbursements = await Promise.all(
    items.map((item, n) =>
      prepareClaimPayrollCash(
        ctx,
        payrolls[n],
        item.amountCents,
        item.id,
        'pay',
        '',
        item.id,
        'bank_release'
      )
    )
  );
  const financial = await prepareCashTransition(
    ctx,
    items.map((i) => ({
      payrollId: i.payrollId,
      paidDelta: 0,
      reservedDelta: -i.amountCents,
    })),
    'bank.release',
    batch.id
  );
  return persist(
    ctx,
    action,
    idempotencyKey,
    fingerprint,
    { id: batch.id },
    (q) => [
      claim(
        ctx,
        hrPayrollPaymentBatch,
        batch.id,
        data.version,
        and(
          eq(hrPayrollPaymentBatch.status, batch.status),
          data.bankDisposition === 'not_submitted'
            ? sql`not ${otherDownload}`
            : undefined
        )
      ),
      ...items.flatMap((item, n) => [
        ...(reimbursements[n]?.guards() ?? []),
        claim(
          ctx,
          hrPayrollPaymentItem,
          item.id,
          item.version,
          eq(hrPayrollPaymentItem.status, 'reserved')
        ),
        claim(
          ctx,
          hrPayroll,
          item.payrollId,
          payrolls[n].version,
          and(
            reimbursements[n]
              ? sql`1`
              : payrollHasNoExpenseClaims(ctx, item.payrollId),
            sql`${hrPayroll.bankReservedCents}>=${item.amountCents}`
          )
        ),
        q
          .update(hrPayroll)
          .set({
            bankReservedCents: sql`${hrPayroll.bankReservedCents}-${item.amountCents}`,
            version: sql`${hrPayroll.version}+1`,
            updatedAt: Date.now(),
          })
          .where(eq(hrPayroll.id, item.payrollId)),
        q
          .update(hrPayrollPaymentItem)
          .set({
            status: 'released',
            releaseDisposition: 'batch_cancelled',
            releaseReason: data.reason,
            releaseEvidence: data.evidenceReference ?? '',
            releasedAt: Date.now(),
            releasedBy: ctx.userId,
            version: sql`${hrPayrollPaymentItem.version}+1`,
            updatedAt: Date.now(),
          })
          .where(eq(hrPayrollPaymentItem.id, item.id)),
      ]),
      q
        .update(hrPayrollPaymentBatch)
        .set({
          status: 'cancelled',
          cancellationReason: data.reason,
          cancellationDisposition: data.bankDisposition ?? 'not_exported',
          cancellationEvidence: data.evidenceReference ?? '',
          cancelledAt: Date.now(),
          cancelledBy: ctx.userId,
          version: sql`${hrPayrollPaymentBatch.version}+1`,
          updatedAt: Date.now(),
        })
        .where(eq(hrPayrollPaymentBatch.id, batch.id)),
    ],
    {
      before: { status: batch.status },
      after: {
        status: 'cancelled',
        bankDisposition: data.bankDisposition ?? 'not_exported',
        releasedCents,
      },
      reason: [data.reason, data.evidenceReference].filter(Boolean).join(' | '),
    },
    financial,
    sessionId
  );
}

function bytesToBase64(bytes: Uint8Array) {
  let result = '';
  for (const byte of bytes) result += String.fromCharCode(byte);
  return btoa(result);
}

export async function getBankExports(ctx: HrContext) {
  await authorize(ctx, 'bankExport.read');
  const [profiles, beneficiaries, payrolls, people, batches] =
    await Promise.all([
      db()
        .select()
        .from(hrBankProfile)
        .where(eq(hrBankProfile.companyId, ctx.companyId)),
      db()
        .select()
        .from(hrBankBeneficiary)
        .where(eq(hrBankBeneficiary.companyId, ctx.companyId)),
      db()
        .select()
        .from(hrPayroll)
        .where(
          and(
            eq(hrPayroll.companyId, ctx.companyId),
            eq(hrPayroll.status, 'approved')
          )
        ),
      db()
        .select({
          id: hrPerson.id,
          fullName: hrPerson.fullName,
          personnelCode: hrPerson.personnelCode,
        })
        .from(hrPerson)
        .where(eq(hrPerson.companyId, ctx.companyId)),
      db()
        .select()
        .from(hrPayrollPaymentBatch)
        .where(eq(hrPayrollPaymentBatch.companyId, ctx.companyId))
        .orderBy(desc(hrPayrollPaymentBatch.createdAt))
        .limit(50),
    ]);
  const ids = batches.map((b: HrPayrollPaymentBatch) => b.id);
  const [items, artifacts] = ids.length
    ? await Promise.all([
        db()
          .select()
          .from(hrPayrollPaymentItem)
          .where(
            and(
              eq(hrPayrollPaymentItem.companyId, ctx.companyId),
              inArray(hrPayrollPaymentItem.batchId, ids)
            )
          ),
        db()
          .select({
            id: hrBankExportArtifact.id,
            batchId: hrBankExportArtifact.batchId,
            fileName: hrBankExportArtifact.fileName,
            checksum: hrBankExportArtifact.checksum,
            formatId: hrBankExportArtifact.formatId,
            formatVersion: hrBankExportArtifact.formatVersion,
          })
          .from(hrBankExportArtifact)
          .where(
            and(
              eq(hrBankExportArtifact.companyId, ctx.companyId),
              inArray(hrBankExportArtifact.batchId, ids)
            )
          ),
      ])
    : [[], []];
  // Financial facts remain immutable; this is the current outstanding obligation.
  // Read adoption IDs once, and reuse a complete captured lineage for sibling payables.
  const [adopted, originals] = await Promise.all([
    db()
      .select({ payrollId: hrPayrollObligation.payrollId })
      .from(hrPayrollObligation)
      .where(eq(hrPayrollObligation.companyId, ctx.companyId)),
    db()
      .select({ payrollId: hrPayrollLineage.originalPayrollId })
      .from(hrPayrollLineage)
      .where(eq(hrPayrollLineage.companyId, ctx.companyId)),
  ]);
  const adoptedIds = new Set(
    [...adopted, ...originals].map((r: { payrollId: string }) => r.payrollId)
  );
  const obligationBalances = new Map<string, number>();
  const currentRows = new Map<string, HrPayroll>();
  for (const payroll of payrolls as HrPayroll[]) {
    if (obligationBalances.has(payroll.id)) continue;
    if (!adoptedIds.has(payroll.id) && !payroll.adjustmentCaseId) {
      obligationBalances.set(
        payroll.id,
        payroll.grossCents -
          payroll.otherDeductionsCents -
          payroll.allocatedCents -
          payroll.paidCents
      );
      continue;
    }
    const current = await currentObligation(ctx, payroll);
    obligationBalances.set(payroll.id, current.balanceCents);
    for (const obligation of current.settlement?.obligations ?? [])
      obligationBalances.set(obligation.payrollId, obligation.balanceCents);
    for (const row of current.settlement?.payrolls ?? [])
      currentRows.set(row.id, row);
  }
  const result = {
    banks: BANK_EXPORT_BANKS,
    permissions: ctx.permissions,
    maxBatchItems: 50,
    people,
    profiles: await Promise.all(
      profiles.filter((p: HrBankProfile) => p.isCurrent).map(safeProfile)
    ),
    beneficiaries: await Promise.all(
      beneficiaries.map(async (b: HrBankBeneficiary) => {
        const details = await open<BeneficiaryDetails>(b.detailsEncrypted);
        return {
          id: b.id,
          personId: b.personId,
          slot: b.slot,
          employeeName:
            people.find((p: { id: string }) => p.id === b.personId)?.fullName ??
            '',
          bankBic: b.bankBic,
          accountMasked: maskAccount(details.bankAccount),
          accountName: details.accountName,
          version: b.version,
          confirmed: b.confirmedAt !== null,
          confirmedAt: b.confirmedAt,
          // Hint only; beneficiary.confirm re-checks the maker-checker rule atomically.
          canConfirm:
            b.confirmedAt === null &&
            ctx.permissions.includes('bankExport.beneficiary.write') &&
            b.changedBy !== ctx.userId &&
            b.personId !== ctx.personId,
        };
      })
    ),
    legacyPayrollsNeedReview: (payrolls as HrPayroll[]).filter(
      (saved) => !legacyPaymentVerified(currentRows.get(saved.id) ?? saved)
    ).length,
    eligiblePayrolls: (payrolls as HrPayroll[])
      .filter((saved) =>
        legacyPaymentVerified(currentRows.get(saved.id) ?? saved)
      )
      .map((saved) => {
        const p = currentRows.get(saved.id) ?? saved;
        return {
          id: p.id,
          personId: p.personId,
          employeeName:
            people.find((person: { id: string }) => person.id === p.personId)
              ?.fullName ?? '',
          period: p.period,
          currency: p.currency,
          version: p.version,
          netCents: p.grossCents - p.otherDeductionsCents - p.allocatedCents,
          paidCents: p.paidCents,
          reservedCents: p.bankReservedCents,
          payableCents: obligationBalances.get(p.id)! - p.bankReservedCents,
          beneficiaryId: beneficiaries.find(
            (b: HrBankBeneficiary) => b.personId === p.personId && b.slot === 1
          )?.id,
          beneficiaryConfirmed:
            beneficiaries.find(
              (b: HrBankBeneficiary) =>
                b.personId === p.personId && b.slot === 1
            )?.confirmedAt != null,
        };
      }),
    batches: await Promise.all(
      batches.map(async (b: HrPayrollPaymentBatch) => {
        const profile = profiles.find(
          (p: HrBankProfile) => p.id === b.profileId
        );
        const artifact = artifacts.find(
          (a: { batchId: string }) => a.batchId === b.id
        );
        const { snapshotEncrypted: _snapshot, ...safe } = b;
        const frozen = await open<Frozen>(b.snapshotEncrypted);
        const batchItems: HrPayrollPaymentItem[] = items.filter(
          (i: HrPayrollPaymentItem) => i.batchId === b.id
        );
        return {
          ...safe,
          profileLabel: profile?.label,
          profileRevision: profile?.revision,
          artifactId: artifact?.id,
          fileName: artifact?.fileName,
          checksum: artifact?.checksum,
          formatId: artifact?.formatId ?? frozen.preview?.formatId,
          formatVersion:
            artifact?.formatVersion ?? frozen.preview?.formatVersion,
          warnings: frozen.preview?.warnings ?? [],
          recordedCents: batchItems
            .filter((i) => i.status === 'posted')
            .reduce((n, i) => n + i.amountCents, 0),
          recordedItemCount: batchItems.filter((i) => i.status === 'posted')
            .length,
          reservedCents: batchItems
            .filter((i) => i.status === 'reserved')
            .reduce((n, i) => n + i.amountCents, 0),
          rejectedItemCount: batchItems.filter(
            (i) => i.releaseDisposition === 'bank_rejected'
          ).length,
          returnedItemCount: batchItems.filter(
            (i) => i.releaseDisposition === 'bank_returned'
          ).length,
          items: batchItems.map((item) => {
            const frozenItem = frozen.snapshot?.items?.find(
              (entry) => entry.instructionId === item.id
            );
            return {
              ...item,
              accountMasked:
                typeof frozenItem?.bankAccount === 'string'
                  ? maskAccount(frozenItem.bankAccount)
                  : safeStoredAccountMask(item.accountMasked),
            };
          }),
        };
      })
    ),
  };
  await authorize(ctx, 'bankExport.read');
  return result;
}

export async function downloadBankExport(
  ctx: HrContext,
  artifactId: string,
  sessionId?: string
) {
  await authorize(ctx, 'bankExport.download');
  const paymentReviewMode = await capturePaymentReviewMode(ctx.companyId);
  if (paymentReviewMode?.enabled)
    throw new HrError(
      'Bank payments are unavailable while test payment review is enabled.',
      409
    );
  const artifact = await scopedRow(
    ctx,
    hrBankExportArtifact,
    id.parse(artifactId)
  );
  const batch = await scopedRow<HrPayrollPaymentBatch>(
    ctx,
    hrPayrollPaymentBatch,
    artifact.batchId
  );
  if (batch.status === 'cancelled')
    throw new HrError('Cancelled batch artifacts cannot be downloaded');
  const contentBase64 = await open<string>(artifact.contentEncrypted);
  const bytes = Uint8Array.from(atob(contentBase64), (c) => c.charCodeAt(0));
  if ((await sha256(bytes)) !== artifact.checksum)
    throw new HrError('Stored export checksum does not match');
  await atomic((q) => [
    paymentReviewMode?.guard,
    membershipGuard(ctx),
    permissionGuard(ctx),
    bankSessionGuard(ctx, sessionId),
    claim(
      ctx,
      hrPayrollPaymentBatch,
      batch.id,
      batch.version,
      sql`${hrPayrollPaymentBatch.status}<>'cancelled'`
    ),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        entityType: 'bankExportArtifact',
        entityId: artifact.id,
        action: 'bankExport.download',
        sensitivity: 'finance',
        after: { batchId: batch.id, checksum: artifact.checksum },
      })
    ),
  ]);
  return {
    artifactId: artifact.id,
    fileName: artifact.fileName,
    mimeType: artifact.mimeType,
    contentBase64,
    checksum: artifact.checksum,
  };
}
