import { and, desc, eq, ne, or, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import { hrProfileChange } from '@/config/db/hr-profile-change-schema';
import type { HrContext } from '@/config/hr/types';

import type { MobileCandidate } from './mobile-inbox';

/** Privacy-minimal, bounded in-app projection; never includes contact values or reasons. */
export async function profileInboxCandidates(
  ctx: HrContext,
  mode: 'employee' | 'reviewer'
): Promise<MobileCandidate[]> {
  const own = mode === 'employee';
  if (own && (!ctx.personId || !ctx.permissions.includes('self.read')))
    return [];
  if (!own && !ctx.permissions.includes('person.write')) return [];
  const where = own
    ? and(
        eq(hrProfileChange.personId, ctx.personId!),
        eq(hrProfileChange.applicantId, ctx.userId),
        or(
          eq(hrProfileChange.status, 'approved'),
          eq(hrProfileChange.status, 'rejected')
        ),
        sql`${hrProfileChange.decidedAt} >= ${Date.now() - 30 * 86400000}`
      )
    : and(
        eq(hrProfileChange.status, 'pending'),
        ne(hrProfileChange.applicantId, ctx.userId),
        ctx.personId ? ne(hrProfileChange.personId, ctx.personId) : undefined
      );
  const rows = await db()
    .select({
      id: hrProfileChange.id,
      personId: hrProfileChange.personId,
      applicantId: hrProfileChange.applicantId,
      status: hrProfileChange.status,
      version: hrProfileChange.version,
      createdAt: hrProfileChange.createdAt,
      decidedAt: hrProfileChange.decidedAt,
      name: hrPerson.fullName,
    })
    .from(hrProfileChange)
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.id, hrProfileChange.personId),
        eq(hrPerson.companyId, hrProfileChange.companyId)
      )
    )
    .where(and(eq(hrProfileChange.companyId, ctx.companyId), where))
    .orderBy(
      desc(own ? hrProfileChange.decidedAt : hrProfileChange.createdAt),
      desc(hrProfileChange.id)
    )
    .limit(200);
  return rows.map((r: any) => ({
    kind: 'profile' as const,
    sourceType: own ? 'profile_result' : 'profile_review',
    sourceId: r.id,
    personId: r.personId,
    severity:
      r.status === 'rejected' ? ('important' as const) : ('normal' as const),
    occurredAt: own ? r.decidedAt : r.createdAt,
    sourceVersion: r.version,
    data: { ...(own ? {} : { name: r.name }), status: r.status },
  }));
}

/** Read/ack must fail if the item was decided or relinked after candidate selection. */
export function profileNoticeGuard(ctx: HrContext, item: MobileCandidate) {
  if (item.kind !== 'profile') return false;
  const own = item.sourceType === 'profile_result';
  const allowed = own
    ? sql`r.applicant_id=${ctx.userId} and r.person_id=${ctx.personId ?? ''} and r.status in ('approved','rejected') and r.decided_at >= ${Date.now() - 30 * 86400000}`
    : sql`r.applicant_id<>${ctx.userId} and r.person_id<>${ctx.personId ?? ''} and r.status='pending'`;
  return guard({
    table: hrCompany,
    column: 'id',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists(select 1 from ${hrProfileChange} r where r.id=${item.sourceId} and r.company_id=${ctx.companyId} and r.person_id=${item.personId} and r.version=${item.sourceVersion} and r.status=${item.data.status} and ${allowed})`,
    message: 'Record changed. Refresh and try again.',
  });
}
