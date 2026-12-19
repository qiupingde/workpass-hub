/** Test-only tenant settings; public route disabled in production. */
import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  hrBankExportArtifact,
  hrPayrollPaymentBatch,
  hrPayrollPaymentItem,
} from '@/config/db/hr-bank-export-schema';
import { hrBankInflightReviewCandidate } from '@/config/db/hr-bank-recovery-candidate-schema';
import { hrAuditLog, hrCompany } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditLogValues,
  getContext,
  HrError,
  permissionGuard,
} from '../core';
import {
  capturePaymentReviewMode,
  paymentReviewModeCandidateTable as mode,
  paymentReviewCandidateEnabled,
} from '../core/payment-review-mode-candidate';
import { paymentReviewSessionGuard } from './payment-review-session-candidate';
import { previousOperation, stable } from './write';

export {
  capturePaymentReviewMode,
  paymentReviewCandidateEnabled,
} from '../core/payment-review-mode-candidate';

async function authorizeAdmin(ctx: HrContext) {
  const fresh = await getContext(ctx.userId, ctx.companyId);
  if (
    fresh.membershipId !== ctx.membershipId ||
    fresh.role !== ctx.role ||
    fresh.personId !== ctx.personId ||
    fresh.role !== 'admin'
  )
    throw new HrError('Administrator access is required.', 403);
  assertPermission(fresh, 'tenant.roles.manage');
}

export async function savePaymentReviewModeCandidate(
  ctx: HrContext,
  raw: unknown,
  trustedSessionId?: string
) {
  if (!paymentReviewCandidateEnabled())
    throw new Error('Payment review candidate is unavailable.');
  await authorizeAdmin(ctx);
  const input = z
    .object({
      enabled: z.boolean(),
      version: z.number().int().min(0),
      reason: z.string().trim().min(1).max(500),
      idempotencyKey: z.string().min(8).max(120),
    })
    .strict()
    .parse(raw);
  const prior = await previousOperation(ctx, 'paymentReview.settings', input);
  if (prior) {
    await authorizeAdmin(ctx);
    if (trustedSessionId)
      await atomic(() => [
        permissionGuard(ctx),
        paymentReviewSessionGuard(ctx, trustedSessionId),
      ]);
    return prior;
  }
  const current = await capturePaymentReviewMode(ctx.companyId);
  if (!current || current.version !== input.version)
    throw new Error('Payment review settings changed.');
  if (current.version > 0 && current.enabled === input.enabled)
    throw new HrError(
      'Payment review settings are already in this state.',
      409
    );
  const result = { id: ctx.companyId };
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      paymentReviewSessionGuard(ctx, trustedSessionId),
      current.guard,
      input.enabled &&
        guard({
          table: hrCompany,
          column: 'name',
          where: eq(hrCompany.id, ctx.companyId),
          require: sql`not exists(select 1 from hr_payroll_payment_batch b join hr_payroll_payment_item i on i.company_id=b.company_id and i.batch_id=b.id where b.company_id=${ctx.companyId} and (b.status in ('exported','submitted') or (b.status='cancelled' and b.submitted_at is not null)) and i.status='reserved' and not exists(select 1 from hr_bank_export_artifact a where a.company_id=b.company_id and a.batch_id=b.id)) and (select count(*) from hr_payroll_payment_batch b join hr_payroll_payment_item i on i.company_id=b.company_id and i.batch_id=b.id where b.company_id=${ctx.companyId} and (b.status in ('exported','submitted') or (b.status='cancelled' and b.submitted_at is not null)) and i.status='reserved')<=500`,
          message:
            'In-flight bank instructions are incomplete or exceed the candidate limit.',
        }),
      !input.enabled &&
        guard({
          table: hrCompany,
          column: 'name',
          where: eq(hrCompany.id, ctx.companyId),
          require: sql`not exists(select 1 from hr_payment_review_candidate where company_id=${ctx.companyId} and status='pending') and not exists(select 1 from hr_bank_recovery_review_candidate where company_id=${ctx.companyId} and status='pending')`,
          message: 'Resolve pending payment reviews before disabling.',
        }),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: input.idempotencyKey,
        action: 'paymentReview.settings',
        fingerprint: stable(input),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      current.version === 0
        ? q.insert(mode).values({
            companyId: ctx.companyId,
            enabled: input.enabled,
            version: 1,
          })
        : q
            .update(mode)
            .set({ enabled: input.enabled, version: sql`${mode.version}+1` })
            .where(
              and(
                eq(mode.companyId, ctx.companyId),
                eq(mode.version, current.version)
              )
            ),
      input.enabled &&
        q.insert(hrBankInflightReviewCandidate).select(
          q
            .select({
              companyId: hrPayrollPaymentBatch.companyId,
              batchId: hrPayrollPaymentBatch.id,
              itemId: hrPayrollPaymentItem.id,
              payrollId: hrPayrollPaymentItem.payrollId,
              personId: hrPayrollPaymentItem.personId,
              amountCents: hrPayrollPaymentItem.amountCents,
              itemVersion: hrPayrollPaymentItem.version,
              modeVersion: sql`${current.version + 1}`,
              snapshotEncrypted: hrPayrollPaymentBatch.snapshotEncrypted,
              artifactId: hrBankExportArtifact.id,
              artifactChecksum: hrBankExportArtifact.checksum,
              artifactEncrypted: hrBankExportArtifact.contentEncrypted,
              batchCreator: hrPayrollPaymentBatch.createdBy,
              artifactCreator: hrBankExportArtifact.createdBy,
            })
            .from(hrPayrollPaymentBatch)
            .innerJoin(
              hrPayrollPaymentItem,
              and(
                eq(hrPayrollPaymentItem.batchId, hrPayrollPaymentBatch.id),
                eq(
                  hrPayrollPaymentItem.companyId,
                  hrPayrollPaymentBatch.companyId
                )
              )
            )
            .innerJoin(
              hrBankExportArtifact,
              and(
                eq(hrBankExportArtifact.batchId, hrPayrollPaymentBatch.id),
                eq(
                  hrBankExportArtifact.companyId,
                  hrPayrollPaymentBatch.companyId
                )
              )
            )
            .where(
              and(
                eq(hrPayrollPaymentBatch.companyId, ctx.companyId),
                or(
                  inArray(hrPayrollPaymentBatch.status, [
                    'exported',
                    'submitted',
                  ]),
                  and(
                    eq(hrPayrollPaymentBatch.status, 'cancelled'),
                    isNotNull(hrPayrollPaymentBatch.submittedAt)
                  )
                ),
                eq(hrPayrollPaymentItem.status, 'reserved')
              )
            )
        ),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'payment_review_mode_candidate',
          entityId: ctx.companyId,
          action: 'paymentReview.settings',
          reason: input.reason,
          before: { enabled: current.enabled, version: current.version },
          after: { enabled: input.enabled, version: current.version + 1 },
          sensitivity: 'finance',
        })
      ),
    ]);
  } catch (error) {
    const replay = await previousOperation(
      ctx,
      'paymentReview.settings',
      input
    );
    if (replay) {
      await authorizeAdmin(ctx);
      if (trustedSessionId)
        await atomic(() => [
          permissionGuard(ctx),
          paymentReviewSessionGuard(ctx, trustedSessionId),
        ]);
      return replay;
    }
    throw error;
  }
  return result;
}
