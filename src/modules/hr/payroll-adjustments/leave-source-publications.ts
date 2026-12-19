import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';
import { hrLeaveSourcePublication } from '@/config/db/hr-leave-source-publication-schema';
import { hrPayrollPublication } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertPermission } from '../core';
import { persist, previous } from './persistence';
import {
  HrError,
  id,
  key,
  manager,
  payrollGuard,
  reason,
  setCondition,
  version,
} from './shared';

/** Release is separate from approval and never initiates a payment or transfer. */
export async function publishLeaveSource(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  assertPermission(ctx, 'finance.read');
  const data = z
    .object({
      postingId: id,
      reason,
      confirmedRelease: z.literal(true),
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const replay = await previous(ctx, 'leaveSource.publication.publish', data);
  if (replay) return replay;
  const [posting] = await db()
    .select()
    .from(hrLeaveSourcePosting)
    .where(
      and(
        eq(hrLeaveSourcePosting.companyId, ctx.companyId),
        eq(hrLeaveSourcePosting.id, data.postingId)
      )
    );
  if (!posting || ctx.personId === posting.personId)
    throw new HrError('Leave correction not found.', 404);
  const [original] = await db()
    .select()
    .from(hrPayrollPublication)
    .where(
      and(
        eq(hrPayrollPublication.companyId, ctx.companyId),
        eq(hrPayrollPublication.personId, posting.personId),
        eq(hrPayrollPublication.payrollId, posting.payrollId),
        eq(hrPayrollPublication.status, 'published')
      )
    )
    .limit(1);
  if (!original)
    throw new HrError(
      'Publish the original payroll before releasing its correction.',
      409
    );
  const where = and(
    eq(hrLeaveSourcePublication.companyId, ctx.companyId),
    eq(hrLeaveSourcePublication.postingId, posting.id)
  )!;
  const publications = await db()
    .select()
    .from(hrLeaveSourcePublication)
    .where(where)
    .orderBy(desc(hrLeaveSourcePublication.revision));
  if (
    publications.some(
      (p: typeof hrLeaveSourcePublication.$inferSelect) =>
        p.status === 'published'
    )
  )
    throw new HrError('This correction is already published.', 409);
  const publicationId = getUuid();
  return persist(
    ctx,
    'leaveSource.publication.publish',
    data,
    {
      entity: 'publication',
      id: publicationId,
      version: 1,
      caseId: posting.correctionId,
    },
    posting.personId,
    (q) => [
      payrollGuard(
        ctx,
        setCondition(hrLeaveSourcePublication, where, publications)
      ),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveSourcePosting} s where s.id=${posting.id} and s.company_id=${ctx.companyId} and s.person_id=${posting.personId} and s.payroll_id=${posting.payrollId} and s.correction_id=${posting.correctionId} and s.target_fingerprint=${posting.targetFingerprint}) and exists(select 1 from ${hrPayrollPublication} p where p.id=${original.id} and p.company_id=${ctx.companyId} and p.person_id=${posting.personId} and p.payroll_id=${posting.payrollId} and p.status='published' and p.version=${original.version})`
      ),
      q
        .insert(hrLeaveSourcePublication)
        .values({
          id: publicationId,
          companyId: ctx.companyId,
          personId: posting.personId,
          payrollId: posting.payrollId,
          postingId: posting.id,
          correctionId: posting.correctionId,
          sourceFingerprint: posting.targetFingerprint,
          revision: (publications[0]?.revision ?? 0) + 1,
          version: 1,
          status: 'published',
          publishedAt: Date.now(),
          publishedBy: ctx.userId,
        }),
    ]
  );
}
export async function withdrawLeaveSource(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  assertPermission(ctx, 'finance.read');
  const data = z
    .object({ id, version, reason, idempotencyKey: key })
    .strict()
    .parse(raw);
  const replay = await previous(ctx, 'leaveSource.publication.withdraw', data);
  if (replay) return replay;
  const [p] = await db()
    .select()
    .from(hrLeaveSourcePublication)
    .where(
      and(
        eq(hrLeaveSourcePublication.companyId, ctx.companyId),
        eq(hrLeaveSourcePublication.id, data.id)
      )
    );
  if (!p || p.personId === ctx.personId)
    throw new HrError('Leave correction publication not found.', 404);
  if (p.status !== 'published' || p.version !== data.version)
    throw new HrError('Publication changed. Refresh and try again.', 409);
  return persist(
    ctx,
    'leaveSource.publication.withdraw',
    data,
    {
      entity: 'publication',
      id: p.id,
      version: p.version + 1,
      caseId: p.correctionId,
    },
    p.personId,
    (q) => [
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveSourcePublication} p where p.id=${p.id} and p.company_id=${ctx.companyId} and p.status='published' and p.version=${p.version})`
      ),
      q
        .update(hrLeaveSourcePublication)
        .set({
          status: 'withdrawn',
          withdrawnAt: Date.now(),
          withdrawnBy: ctx.userId,
          withdrawalReason: data.reason,
          version: p.version + 1,
        })
        .where(
          and(
            eq(hrLeaveSourcePublication.companyId, ctx.companyId),
            eq(hrLeaveSourcePublication.id, p.id)
          )
        ),
    ]
  );
}
