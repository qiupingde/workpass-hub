/** Isolated test-only recovery experiment; manual evidence is not bank verification. */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import {
  hrBankExportArtifact,
  hrPayrollPaymentBatch,
  hrPayrollPaymentItem,
} from '@/config/db/hr-bank-export-schema';
import {
  hrBankRecoveryReviewCandidate as draftTable,
  hrBankInflightReviewCandidate as frozenTable,
} from '@/config/db/hr-bank-recovery-candidate-schema';
import { hrCompany, hrMembership } from '@/config/db/hr-core-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import type { BankExportSnapshot } from '@/config/hr/bank-export';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import { paymentTenantClock } from '../core/payment-clock';
import {
  capturePaymentReviewMode,
  paymentReviewCandidateEnabled,
} from '../core/payment-review-mode-candidate';
import {
  accountMaskMatches,
  authorize,
  claim,
  open,
  persist,
  scopedRow,
  sha256,
} from './persistence';

const id = z.string().min(1).max(100),
  version = z.number().int().positive();
const key = z.string().min(8).max(120),
  text = z.string().trim().min(1).max(200);
type Frozen = typeof frozenTable.$inferSelect;
type Draft = typeof draftTable.$inferSelect;
type Mode = NonNullable<Awaited<ReturnType<typeof capturePaymentReviewMode>>>;

async function activeMode(ctx: HrContext) {
  if (!paymentReviewCandidateEnabled())
    throw new HrError('Bank recovery candidate is unavailable.', 404);
  await authorize(ctx, 'bankExport.reconcile');
  await authorize(ctx, 'payment.write');
  const mode = await capturePaymentReviewMode(ctx.companyId);
  if (!mode?.enabled)
    throw new HrError('Bank recovery candidate is unavailable.', 409);
  return mode;
}

async function loadInflight(
  ctx: HrContext,
  batchId: string,
  itemId: string,
  mode: Mode
) {
  const [frozen]: Frozen[] = await db()
    .select()
    .from(frozenTable)
    .where(
      and(
        eq(frozenTable.companyId, ctx.companyId),
        eq(frozenTable.batchId, batchId),
        eq(frozenTable.itemId, itemId),
        eq(frozenTable.modeVersion, mode.version)
      )
    );
  if (!frozen)
    throw new HrError('Pre-existing bank instruction is unavailable.', 404);
  const batch = await scopedRow<typeof hrPayrollPaymentBatch.$inferSelect>(
    ctx,
    hrPayrollPaymentBatch,
    batchId
  );
  const item = await scopedRow<typeof hrPayrollPaymentItem.$inferSelect>(
    ctx,
    hrPayrollPaymentItem,
    itemId
  );
  const artifact = await scopedRow<typeof hrBankExportArtifact.$inferSelect>(
    ctx,
    hrBankExportArtifact,
    frozen.artifactId
  );
  if (
    !['submitted', 'cancelled'].includes(batch.status) ||
    !batch.submittedAt ||
    !batch.submittedReference ||
    !batch.submittedReference.trim() ||
    !batch.submissionEvidence ||
    !batch.submissionEvidence.trim() ||
    !batch.submittedBy ||
    !batch.submittedBy.trim() ||
    !batch.createdBy.trim() ||
    !artifact.createdBy.trim() ||
    batch.createdBy !== frozen.batchCreator ||
    artifact.createdBy !== frozen.artifactCreator ||
    batch.snapshotEncrypted !== frozen.snapshotEncrypted ||
    item.batchId !== batch.id ||
    item.status !== 'reserved' ||
    item.version !== frozen.itemVersion ||
    item.payrollId !== frozen.payrollId ||
    item.personId !== frozen.personId ||
    item.amountCents !== frozen.amountCents ||
    artifact.batchId !== batch.id ||
    artifact.checksum !== frozen.artifactChecksum ||
    artifact.contentEncrypted !== frozen.artifactEncrypted
  )
    throw new HrError(
      'Pre-existing bank instruction changed or lacks submission evidence.',
      409
    );
  const snapshot = await open<{ snapshot: BankExportSnapshot }>(
    batch.snapshotEncrypted
  );
  const records: (typeof hrPayrollPaymentItem.$inferSelect)[] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(
      and(
        eq(hrPayrollPaymentItem.companyId, ctx.companyId),
        eq(hrPayrollPaymentItem.batchId, batch.id)
      )
    );
  const entries = snapshot.snapshot?.items;
  const byId = new Map(records.map((record) => [record.id, record]));
  if (
    !Array.isArray(entries) ||
    entries.length !== batch.itemCount ||
    records.length !== batch.itemCount ||
    new Set(entries.map((entry) => entry.instructionId)).size !==
      batch.itemCount ||
    new Set(entries.map((entry) => entry.reference)).size !== batch.itemCount ||
    entries.some((entry) => {
      const record = byId.get(entry.instructionId);
      return (
        !record ||
        typeof entry.reference !== 'string' ||
        !entry.reference ||
        record.payrollId !== entry.payrollId ||
        record.amountCents !== entry.amountCents ||
        record.employeeName !== entry.employeeName ||
        record.bankBic !== entry.bankBic ||
        typeof entry.bankAccount !== 'string' ||
        !/^\d{1,34}$/.test(entry.bankAccount) ||
        !accountMaskMatches(record.accountMasked, entry.bankAccount)
      );
    }) ||
    entries.reduce((sum, entry) => sum + entry.amountCents, 0) !==
      batch.totalAmountCents
  )
    throw new HrError('Frozen bank instruction is inconsistent.', 409);
  const payrolls: (typeof hrPayroll.$inferSelect)[] = await db()
    .select()
    .from(hrPayroll)
    .where(
      and(
        eq(hrPayroll.companyId, ctx.companyId),
        inArray(
          hrPayroll.id,
          records.map((record) => record.payrollId)
        )
      )
    );
  const payrollById = new Map(payrolls.map((payroll) => [payroll.id, payroll]));
  if (
    payrolls.length !== records.length ||
    records.some((record) => {
      const payroll = payrollById.get(record.payrollId);
      return (
        !payroll ||
        payroll.personId !== record.personId ||
        payroll.currency !== 'SGD'
      );
    })
  )
    throw new HrError('Frozen bank instruction is inconsistent.', 409);
  const matches = Array.isArray(snapshot.snapshot?.items)
    ? snapshot.snapshot.items.filter((entry) => entry.instructionId === item.id)
    : [];
  const entry = matches[0];
  if (
    snapshot.snapshot?.batchId !== batch.id ||
    snapshot.snapshot?.reference !== batch.reference ||
    snapshot.snapshot?.paymentDate !== batch.paymentDate ||
    matches.length !== 1 ||
    !entry ||
    entry.payrollId !== item.payrollId ||
    entry.amountCents !== item.amountCents ||
    entry.employeeName !== item.employeeName ||
    entry.bankBic !== item.bankBic ||
    typeof entry.bankAccount !== 'string' ||
    !/^\d{1,34}$/.test(entry.bankAccount) ||
    !accountMaskMatches(item.accountMasked, entry.bankAccount)
  )
    throw new HrError('Frozen bank instruction is inconsistent.', 409);
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(
      atob(await open<string>(artifact.contentEncrypted)),
      (c) => c.charCodeAt(0)
    );
  } catch {
    throw new HrError('Frozen bank file is inconsistent.', 409);
  }
  if ((await sha256(bytes)) !== artifact.checksum)
    throw new HrError('Frozen bank file is inconsistent.', 409);
  const finalGuard = guard({
    table: hrCompany,
    column: 'name',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists(select 1 from hr_bank_inflight_review_candidate f join hr_payroll_payment_batch b on b.company_id=f.company_id and b.id=f.batch_id join hr_payroll_payment_item i on i.company_id=f.company_id and i.batch_id=f.batch_id and i.id=f.item_id join hr_bank_export_artifact a on a.company_id=f.company_id and a.batch_id=f.batch_id and a.id=f.artifact_id where f.company_id=${ctx.companyId} and f.batch_id=${batch.id} and f.item_id=${item.id} and f.mode_version=${mode.version} and b.version=${batch.version} and b.created_by=f.batch_creator and b.submitted_by=${batch.submittedBy} and b.submitted_at=${batch.submittedAt} and b.submitted_reference=${batch.submittedReference} and b.submission_evidence=${batch.submissionEvidence} and b.status in ('submitted','cancelled') and b.snapshot_encrypted=f.snapshot_encrypted and i.status='reserved' and i.version=f.item_version and i.payroll_id=f.payroll_id and i.person_id=f.person_id and i.amount_cents=f.amount_cents and a.created_by=f.artifact_creator and a.checksum=f.artifact_checksum and a.content_encrypted=f.artifact_encrypted)`,
    message:
      'Pre-existing bank instruction changed or lacks submission evidence.',
  });
  // Guard on the company, not the record being checked: a deleted record must
  // make the transaction fail instead of turning its update guard into a no-op.
  const recordGuards = [
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`(select count(*) from ${hrPayrollPaymentItem} i where i.company_id=${ctx.companyId} and i.batch_id=${batch.id})=${records.length}`,
      message: 'Frozen bank instruction set changed.',
    }),
    ...records.map((record) =>
      guard({
        table: hrCompany,
        column: 'name',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists(select 1 from ${hrPayrollPaymentItem} i where i.id=${record.id} and i.company_id=${ctx.companyId} and i.batch_id=${batch.id} and i.version=${record.version} and i.payroll_id=${record.payrollId} and i.person_id=${record.personId} and i.amount_cents=${record.amountCents} and i.employee_name=${record.employeeName} and i.bank_bic=${record.bankBic} and i.account_masked=${record.accountMasked} and i.status=${record.status})`,
        message: 'Frozen bank instruction set changed.',
      })
    ),
  ];
  const payrollGuards = payrolls.map((payroll) =>
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`exists(select 1 from ${hrPayroll} p where p.id=${payroll.id} and p.company_id=${ctx.companyId} and p.version=${payroll.version} and p.person_id=${payroll.personId} and p.currency='SGD')`,
      message: 'Frozen payroll set changed.',
    })
  );
  return {
    frozen,
    batch,
    item,
    artifact,
    finalGuard,
    recordGuards,
    payrollGuards,
  };
}

export async function createBankRecoveryCandidate(
  ctx: HrContext,
  raw: unknown,
  fingerprint: string,
  sessionId?: string
) {
  const mode = await activeMode(ctx);
  const data = z
    .object({
      batchId: id,
      itemId: id,
      paidOn: z.iso.date(),
      bankReference: text,
      evidenceReference: text,
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const clock = await paymentTenantClock(ctx.companyId);
  if (data.paidOn > clock.day)
    throw new HrError('Recorded bank payment date cannot be in the future');
  const { batch, item, finalGuard, recordGuards, payrollGuards } =
    await loadInflight(ctx, data.batchId, data.itemId, mode);
  if (ctx.personId === item.personId)
    throw new HrError('A beneficiary cannot prepare their own recovery.', 403);
  const draftId = getUuid();
  return persist(
    ctx,
    'batch.recoveryDraft.create',
    data.idempotencyKey,
    fingerprint,
    { id: draftId },
    (q) => [
      mode.guard,
      clock.guard,
      finalGuard,
      ...recordGuards,
      ...payrollGuards,
      q.insert(draftTable).values({
        id: draftId,
        companyId: ctx.companyId,
        batchId: batch.id,
        itemId: item.id,
        payrollId: item.payrollId,
        personId: item.personId,
        amountCents: item.amountCents,
        itemVersion: item.version,
        modeVersion: mode.version,
        paidOn: data.paidOn,
        bankReference: data.bankReference,
        evidenceReference: data.evidenceReference,
        submissionActor: batch.submittedBy!,
        submissionReference: batch.submittedReference!,
        submissionEvidence: batch.submissionEvidence!,
        submissionAt: batch.submittedAt!,
        makerId: ctx.userId,
        makerMembershipId: ctx.membershipId,
        makerRole: ctx.role,
        status: 'pending',
        version: 1,
        createdAt: Date.now(),
      }),
    ],
    {
      personId: item.personId,
      after: { batchId: batch.id, itemId: item.id },
      reason: data.evidenceReference,
    },
    undefined,
    sessionId
  );
}

async function recoveryDraft(
  ctx: HrContext,
  draftId: string,
  v: number,
  mode: Mode
) {
  const draft = await scopedRow<Draft>(ctx, draftTable, draftId);
  if (
    draft.status !== 'pending' ||
    draft.version !== v ||
    draft.modeVersion !== mode.version
  )
    throw new HrError('Bank recovery changed or is unavailable.', 409);
  return draft;
}

function pendingDraftGuard(ctx: HrContext, draft: Draft) {
  return guard({
    table: hrCompany,
    column: 'name',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists(select 1 from ${draftTable} d where d.id=${draft.id} and d.company_id=${ctx.companyId} and d.version=${draft.version} and d.status='pending')`,
    message: 'Bank recovery changed or is unavailable.',
  });
}

export async function prepareBankRecoveryApproval(
  ctx: HrContext,
  raw: unknown
) {
  const mode = await activeMode(ctx);
  const input = z
    .object({ recoveryId: id, version, idempotencyKey: key })
    .strict()
    .parse(raw);
  const draft = await recoveryDraft(ctx, input.recoveryId, input.version, mode);
  const { batch, item, artifact, finalGuard, recordGuards, payrollGuards } =
    await loadInflight(ctx, draft.batchId, draft.itemId, mode);
  if (
    draft.makerId === ctx.userId ||
    batch.createdBy === ctx.userId ||
    batch.submittedBy === ctx.userId ||
    artifact.createdBy === ctx.userId ||
    ctx.personId === item.personId
  )
    throw new HrError(
      'An independent non-beneficiary reviewer is required.',
      403
    );
  if (
    draft.itemVersion !== item.version ||
    draft.payrollId !== item.payrollId ||
    draft.personId !== item.personId ||
    draft.amountCents !== item.amountCents ||
    draft.submissionActor !== batch.submittedBy ||
    draft.submissionReference !== batch.submittedReference ||
    draft.submissionEvidence !== batch.submissionEvidence ||
    draft.submissionAt !== batch.submittedAt
  )
    throw new HrError('Bank recovery changed or is unavailable.', 409);
  const makerGuard = guard({
    table: hrCompany,
    column: 'name',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists(select 1 from ${hrMembership} m where m.id=${draft.makerMembershipId} and m.company_id=${ctx.companyId} and m.user_id=${draft.makerId} and m.role=${draft.makerRole} and m.active=1 and (m.person_id is null or m.person_id<>${item.personId}))`,
    message: 'Recovery preparer access changed.',
  });
  return {
    data: {
      id: batch.id,
      version: batch.version,
      itemId: item.id,
      itemVersion: item.version,
      paidOn: draft.paidOn,
      bankReference: draft.bankReference,
      evidenceReference: draft.evidenceReference,
      idempotencyKey: input.idempotencyKey,
    },
    guards: [
      mode.guard,
      finalGuard,
      ...recordGuards,
      ...payrollGuards,
      makerGuard,
      pendingDraftGuard(ctx, draft),
    ],
    steps: (q: any, paymentId: string) => [
      q
        .update(draftTable)
        .set({
          status: 'posted',
          checkerId: ctx.userId,
          paymentId,
          version: sql`${draftTable.version}+1`,
        })
        .where(eq(draftTable.id, draft.id)),
    ],
  };
}

export async function closeBankRecoveryCandidate(
  ctx: HrContext,
  raw: unknown,
  fingerprint: string,
  sessionId?: string
) {
  const mode = await activeMode(ctx);
  const input = z
    .object({
      recoveryId: id,
      version,
      decision: z.enum(['cancel', 'reject']),
      reason: text,
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const draft = await recoveryDraft(ctx, input.recoveryId, input.version, mode);
  if (
    input.decision === 'cancel'
      ? ctx.userId !== draft.makerId
      : ctx.userId === draft.makerId || ctx.personId === draft.personId
  )
    throw new HrError('An eligible recovery actor is required.', 403);
  return persist(
    ctx,
    'batch.recoveryDraft.close',
    input.idempotencyKey,
    fingerprint,
    { id: draft.id },
    (q) => [
      mode.guard,
      pendingDraftGuard(ctx, draft),
      q
        .update(draftTable)
        .set({
          status: input.decision === 'cancel' ? 'cancelled' : 'rejected',
          checkerId: input.decision === 'reject' ? ctx.userId : null,
          reason: input.reason,
          version: sql`${draftTable.version}+1`,
        })
        .where(eq(draftTable.id, draft.id)),
    ],
    { personId: draft.personId, reason: input.reason },
    undefined,
    sessionId
  );
}
