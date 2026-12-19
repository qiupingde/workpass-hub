import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrAdvance, hrAdvanceApproval } from '@/config/db/hr-operations-schema';
import { user } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';

import { assertCurrentContext, assertPermission, HrError } from './core';

/** Finance-only, tenant-scoped immutable approval evidence, not payment proof. */
export async function readAdvanceApproval(ctx: HrContext, advanceId: string) {
  const id = z.string().trim().min(1).max(100).parse(advanceId);
  const current = await assertCurrentContext(ctx);
  assertPermission(current, 'finance.read');
  const [advance] = await db()
    .select({ id: hrAdvance.id })
    .from(hrAdvance)
    .where(
      and(eq(hrAdvance.id, id), eq(hrAdvance.companyId, current.companyId))
    );
  if (!advance) throw new HrError('Advance not found in this company.', 404);
  const [approval] = await db()
    .select({
      advanceId: hrAdvanceApproval.advanceId,
      amountCents: hrAdvanceApproval.amountCents,
      currency: hrAdvanceApproval.currency,
      approvedBy: hrAdvanceApproval.approvedBy,
      reviewerName: user.name,
      approvedAt: hrAdvanceApproval.approvedAt,
      reason: hrAdvanceApproval.reason,
    })
    .from(hrAdvanceApproval)
    .leftJoin(user, eq(user.id, hrAdvanceApproval.approvedBy))
    .where(
      and(
        eq(hrAdvanceApproval.advanceId, id),
        eq(hrAdvanceApproval.companyId, current.companyId)
      )
    );
  await assertCurrentContext(current);
  return { approval: approval ?? null };
}
