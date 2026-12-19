import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrLeaveSourceCorrection } from '@/config/db/hr-leave-source-correction-schema';
import {
  hrLeaveSourceMonthActive,
  hrLeaveSourceMonthAssignment,
  hrLeaveSourceMonthRevocation,
} from '@/config/db/hr-leave-source-month-schema';
import { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertPermission } from '../core';
import { captureSettlement } from './financial';
import { loadOriginal } from './original';
import { persist, previous } from './persistence';
import {
  HrError,
  id,
  key,
  manager,
  month,
  payrollGuard,
  reason,
  version,
} from './shared';

async function checkedSource(ctx: HrContext, postingId: string) {
  const [p] = await db()
    .select()
    .from(hrLeaveSourcePosting)
    .where(
      and(
        eq(hrLeaveSourcePosting.companyId, ctx.companyId),
        eq(hrLeaveSourcePosting.id, postingId)
      )
    );
  if (!p || p.personId === ctx.personId)
    throw new HrError('Leave correction not found.', 404);
  const [sourceCase] = await db()
    .select({ createdBy: hrLeaveSourceCorrection.createdBy })
    .from(hrLeaveSourceCorrection)
    .where(
      and(
        eq(hrLeaveSourceCorrection.companyId, ctx.companyId),
        eq(hrLeaveSourceCorrection.id, p.correctionId)
      )
    );
  if (!sourceCase) throw new HrError('Leave correction not found.', 404);
  const original = await loadOriginal(ctx, p.payrollId);
  if (
    !original.lineage ||
    original.lineage.id !== p.lineageId ||
    original.payroll.personId !== p.personId ||
    original.period.kind !== 'regular_window'
  )
    throw new HrError('Leave source cannot be verified.', 409);
  const settlement = await captureSettlement(ctx, original.lineage);
  return { p, original, settlement, sourceCreator: sourceCase.createdBy };
}
export async function proposeSourceMonth(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  assertPermission(ctx, 'finance.read');
  const data = z
    .object({
      postingId: id,
      postingMonth: month,
      expectedSourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      reason,
      confirmedPeriodOutsideSystem: z.literal(true),
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const replay = await previous(ctx, 'leaveSource.month.propose', data);
  if (replay) return replay;
  const { p, original, settlement } = await checkedSource(ctx, data.postingId);
  if (p.targetFingerprint !== data.expectedSourceFingerprint)
    throw new HrError('Leave source changed.', 409);
  const assignmentId = getUuid(),
    now = Date.now();
  return persist(
    ctx,
    'leaveSource.month.propose',
    data,
    {
      entity: 'adjustment',
      id: assignmentId,
      caseId: p.correctionId,
      version: 1,
    },
    p.personId,
    (q) => [
      ...original.guards(),
      ...settlement.guards(),
      payrollGuard(
        ctx,
        sql`not exists(select 1 from ${hrLeaveSourceMonthAssignment} a where a.company_id=${ctx.companyId} and a.posting_id=${p.id} and a.status='draft') and not exists(select 1 from ${hrLeaveSourceMonthActive} active where active.company_id=${ctx.companyId} and active.posting_id=${p.id}) and exists(select 1 from ${hrLeaveSourcePosting} s where s.id=${p.id} and s.company_id=${ctx.companyId} and s.person_id=${p.personId} and s.payroll_id=${p.payrollId} and s.correction_id=${p.correctionId} and s.lineage_id=${p.lineageId} and s.target_fingerprint=${p.targetFingerprint})`
      ),
      q
        .insert(hrLeaveSourceMonthAssignment)
        .values({
          id: assignmentId,
          companyId: ctx.companyId,
          personId: p.personId,
          payrollId: p.payrollId,
          postingId: p.id,
          correctionId: p.correctionId,
          lineageId: p.lineageId,
          sourceFingerprint: p.targetFingerprint,
          postingMonth: data.postingMonth,
          reason: data.reason,
          status: 'draft',
          version: 1,
          createdBy: ctx.userId,
          createdAt: now,
          proposerPeriodConfirmed: 1,
        }),
    ]
  );
}
export async function decideSourceMonth(
  ctx: HrContext,
  action: 'approve' | 'cancel',
  raw: unknown
) {
  await manager(
    ctx,
    action === 'approve' ? 'payroll.approve' : 'payroll.write'
  );
  assertPermission(ctx, 'finance.read');
  if (action === 'approve') assertPermission(ctx, 'payroll.write');
  const data = z
    .object({
      id,
      version,
      reason,
      confirmedPeriodOutsideSystem: z.literal(true),
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const operation = `leaveSource.month.${action}`;
  const replay = await previous(ctx, operation, data);
  if (replay) return replay;
  const [a] = await db()
    .select()
    .from(hrLeaveSourceMonthAssignment)
    .where(
      and(
        eq(hrLeaveSourceMonthAssignment.companyId, ctx.companyId),
        eq(hrLeaveSourceMonthAssignment.id, data.id)
      )
    );
  if (!a || a.personId === ctx.personId)
    throw new HrError('Leave month assignment not found.', 404);
  if (a.status !== 'draft' || a.version !== data.version)
    throw new HrError('Leave month assignment changed.', 409);
  if (action === 'approve' && a.createdBy === ctx.userId)
    throw new HrError(
      'An independent reviewer must approve this assignment.',
      403
    );
  const { p, original, settlement, sourceCreator } = await checkedSource(
    ctx,
    a.postingId
  );
  if (action === 'approve' && sourceCreator === ctx.userId)
    throw new HrError(
      'The original correction creator cannot approve this assignment.',
      403
    );
  if (
    p.personId !== a.personId ||
    p.payrollId !== a.payrollId ||
    p.correctionId !== a.correctionId ||
    p.lineageId !== a.lineageId ||
    p.targetFingerprint !== a.sourceFingerprint
  )
    throw new HrError('Leave source changed.', 409);
  const now = Date.now();
  return persist(
    ctx,
    operation,
    data,
    {
      entity: 'adjustment',
      id: a.id,
      caseId: a.correctionId,
      version: a.version + 1,
    },
    a.personId,
    (q) => [
      ...original.guards(),
      ...settlement.guards(),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveSourceMonthAssignment} a where a.company_id=${ctx.companyId} and a.id=${a.id} and a.status='draft' and a.version=${a.version} and a.source_fingerprint=${p.targetFingerprint} and a.posting_id=${p.id} and a.created_by=${a.createdBy} and a.posting_month=${a.postingMonth} and a.reason=${a.reason}) and not exists(select 1 from ${hrLeaveSourceMonthActive} active where active.company_id=${ctx.companyId} and active.posting_id=${p.id})`
      ),
      q
        .update(hrLeaveSourceMonthAssignment)
        .set({
          status: action === 'approve' ? 'approved' : 'cancelled',
          version: a.version + 1,
          reviewerPeriodConfirmed: 1,
          reviewedBy: ctx.userId,
          reviewedAt: now,
          reviewReason: data.reason,
        })
        .where(
          and(
            eq(hrLeaveSourceMonthAssignment.companyId, ctx.companyId),
            eq(hrLeaveSourceMonthAssignment.id, a.id)
          )
        ),
      ...(action === 'approve'
        ? [
            q
              .insert(hrLeaveSourceMonthActive)
              .values({
                postingId: p.id,
                companyId: ctx.companyId,
                assignmentId: a.id,
                activatedAt: now,
              }),
          ]
        : []),
    ]
  );
}

/** A revocation is separately proposed and reviewed; approved assignments remain immutable. */
export async function proposeSourceMonthRevocation(
  ctx: HrContext,
  raw: unknown
) {
  await manager(ctx);
  assertPermission(ctx, 'finance.read');
  const data = z
    .object({
      assignmentId: id,
      version,
      reason,
      confirmedPeriodOutsideSystem: z.literal(true),
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const replay = await previous(
    ctx,
    'leaveSource.monthRevocation.propose',
    data
  );
  if (replay) return replay;
  const [a] = await db()
    .select()
    .from(hrLeaveSourceMonthAssignment)
    .where(
      and(
        eq(hrLeaveSourceMonthAssignment.companyId, ctx.companyId),
        eq(hrLeaveSourceMonthAssignment.id, data.assignmentId)
      )
    );
  if (!a || a.personId === ctx.personId)
    throw new HrError('Leave month assignment not found.', 404);
  if (a.status !== 'approved' || a.version !== data.version)
    throw new HrError('Leave month assignment changed.', 409);
  const { p, original, settlement } = await checkedSource(ctx, a.postingId);
  if (
    p.targetFingerprint !== a.sourceFingerprint ||
    p.personId !== a.personId ||
    p.payrollId !== a.payrollId ||
    p.correctionId !== a.correctionId ||
    p.lineageId !== a.lineageId
  )
    throw new HrError('Leave source changed.', 409);
  const revocationId = getUuid(),
    now = Date.now();
  return persist(
    ctx,
    'leaveSource.monthRevocation.propose',
    data,
    {
      entity: 'adjustment',
      id: revocationId,
      caseId: a.correctionId,
      version: 1,
    },
    a.personId,
    (q) => [
      ...original.guards(),
      ...settlement.guards(),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveSourceMonthActive} slot where slot.company_id=${ctx.companyId} and slot.posting_id=${p.id} and slot.assignment_id=${a.id}) and exists(select 1 from ${hrLeaveSourceMonthAssignment} a where a.company_id=${ctx.companyId} and a.id=${a.id} and a.status='approved' and a.version=${a.version} and a.created_by=${a.createdBy} and a.posting_month=${a.postingMonth} and a.source_fingerprint=${p.targetFingerprint}) and not exists(select 1 from ${hrLeaveSourceMonthRevocation} r where r.company_id=${ctx.companyId} and r.assignment_id=${a.id} and r.status in ('draft','approved'))`
      ),
      q
        .insert(hrLeaveSourceMonthRevocation)
        .values({
          id: revocationId,
          companyId: ctx.companyId,
          personId: a.personId,
          postingId: p.id,
          assignmentId: a.id,
          reason: data.reason,
          status: 'draft',
          version: 1,
          createdBy: ctx.userId,
          createdAt: now,
          proposerPeriodConfirmed: 1,
        }),
    ]
  );
}
export async function decideSourceMonthRevocation(
  ctx: HrContext,
  action: 'approve' | 'cancel',
  raw: unknown
) {
  await manager(
    ctx,
    action === 'approve' ? 'payroll.approve' : 'payroll.write'
  );
  assertPermission(ctx, 'finance.read');
  if (action === 'approve') assertPermission(ctx, 'payroll.write');
  const data = z
    .object({
      id,
      version,
      reason,
      confirmedPeriodOutsideSystem: z.literal(true),
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const op = `leaveSource.monthRevocation.${action}`,
    replay = await previous(ctx, op, data);
  if (replay) return replay;
  const [r] = await db()
    .select()
    .from(hrLeaveSourceMonthRevocation)
    .where(
      and(
        eq(hrLeaveSourceMonthRevocation.companyId, ctx.companyId),
        eq(hrLeaveSourceMonthRevocation.id, data.id)
      )
    );
  if (!r || r.personId === ctx.personId)
    throw new HrError('Leave month revocation not found.', 404);
  if (r.status !== 'draft' || r.version !== data.version)
    throw new HrError('Leave month revocation changed.', 409);
  if (action === 'approve' && r.createdBy === ctx.userId)
    throw new HrError(
      'An independent reviewer must approve this revocation.',
      403
    );
  const [a] = await db()
    .select()
    .from(hrLeaveSourceMonthAssignment)
    .where(
      and(
        eq(hrLeaveSourceMonthAssignment.companyId, ctx.companyId),
        eq(hrLeaveSourceMonthAssignment.id, r.assignmentId)
      )
    );
  if (
    !a ||
    a.status !== 'approved' ||
    a.postingId !== r.postingId ||
    a.personId !== r.personId
  )
    throw new HrError('Leave month assignment changed.', 409);
  if (action === 'approve' && a.createdBy === ctx.userId)
    throw new HrError(
      'The original assignment creator cannot approve its revocation.',
      403
    );
  const { p, original, settlement, sourceCreator } = await checkedSource(
    ctx,
    r.postingId
  );
  if (action === 'approve' && sourceCreator === ctx.userId)
    throw new HrError(
      'The original correction creator cannot approve this revocation.',
      403
    );
  if (
    p.targetFingerprint !== a.sourceFingerprint ||
    p.personId !== a.personId ||
    p.payrollId !== a.payrollId ||
    p.correctionId !== a.correctionId ||
    p.lineageId !== a.lineageId
  )
    throw new HrError('Leave source changed.', 409);
  const now = Date.now();
  return persist(
    ctx,
    op,
    data,
    {
      entity: 'adjustment',
      id: r.id,
      caseId: a.correctionId,
      version: r.version + 1,
    },
    a.personId,
    (q) => [
      ...original.guards(),
      ...settlement.guards(),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveSourceMonthRevocation} r where r.company_id=${ctx.companyId} and r.id=${r.id} and r.status='draft' and r.version=${r.version} and r.assignment_id=${a.id} and r.posting_id=${p.id} and r.created_by=${r.createdBy} and r.reason=${r.reason}) and exists(select 1 from ${hrLeaveSourceMonthActive} slot where slot.company_id=${ctx.companyId} and slot.posting_id=${p.id} and slot.assignment_id=${a.id}) and exists(select 1 from ${hrLeaveSourceMonthAssignment} a where a.company_id=${ctx.companyId} and a.id=${a.id} and a.status='approved' and a.version=${a.version} and a.created_by=${a.createdBy} and a.posting_month=${a.postingMonth} and a.source_fingerprint=${p.targetFingerprint})`
      ),
      q
        .update(hrLeaveSourceMonthRevocation)
        .set({
          status: action === 'approve' ? 'approved' : 'cancelled',
          version: r.version + 1,
          reviewerPeriodConfirmed: 1,
          reviewedBy: ctx.userId,
          reviewedAt: now,
          reviewReason: data.reason,
        })
        .where(
          and(
            eq(hrLeaveSourceMonthRevocation.companyId, ctx.companyId),
            eq(hrLeaveSourceMonthRevocation.id, r.id)
          )
        ),
      ...(action === 'approve'
        ? [
            q
              .delete(hrLeaveSourceMonthActive)
              .where(
                and(
                  eq(hrLeaveSourceMonthActive.companyId, ctx.companyId),
                  eq(hrLeaveSourceMonthActive.postingId, p.id),
                  eq(hrLeaveSourceMonthActive.assignmentId, a.id)
                )
              ),
          ]
        : []),
    ]
  );
}
