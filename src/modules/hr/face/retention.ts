import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard, type AtomicStep } from '@/core/db/atomic';
import { hrAuditLog, hrCompany } from '@/config/db/hr-core-schema';
import { hrFaceProfile, hrFaceSession } from '@/config/db/hr-face-schema';
import type { HrContext } from '@/config/hr/types';

import { auditLogValues } from '../core/audit';

/** Statuses that hold a usable (current) face reference. */
export const CURRENT_FACE_STATUSES = ['pending', 'active'] as const;

type Profile = typeof hrFaceProfile.$inferSelect;

/** The person's current reference, otherwise the most recent historical one. */
export async function currentFaceProfile(companyId: string, personId: string) {
  if (!personId) return null;
  const [row] = await db()
    .select()
    .from(hrFaceProfile)
    .where(
      and(
        eq(hrFaceProfile.companyId, companyId),
        eq(hrFaceProfile.personId, personId)
      )
    )
    .orderBy(
      sql`case when ${hrFaceProfile.status} in ('pending', 'active') then 0 else 1 end`,
      desc(hrFaceProfile.enrolledAt),
      desc(hrFaceProfile.version)
    )
    .limit(1);
  return (row as Profile | undefined) || null;
}

export function faceProfileGuard(profile: Profile) {
  const unchanged = and(
    eq(hrFaceProfile.id, profile.id),
    eq(hrFaceProfile.companyId, profile.companyId),
    eq(hrFaceProfile.personId, profile.personId),
    eq(hrFaceProfile.userId, profile.userId),
    eq(hrFaceProfile.version, profile.version),
    eq(hrFaceProfile.status, profile.status),
    eq(hrFaceProfile.templateCipher, profile.templateCipher),
    profile.reviewImageCipher === null
      ? isNull(hrFaceProfile.reviewImageCipher)
      : eq(hrFaceProfile.reviewImageCipher, profile.reviewImageCipher),
    eq(hrFaceProfile.modelVersion, profile.modelVersion),
    profile.enrolledBy === null
      ? isNull(hrFaceProfile.enrolledBy)
      : eq(hrFaceProfile.enrolledBy, profile.enrolledBy),
    eq(hrFaceProfile.enrollmentMethod, profile.enrollmentMethod),
    eq(hrFaceProfile.consentVersion, profile.consentVersion),
    eq(hrFaceProfile.consentJson, profile.consentJson),
    profile.supersedesId === null
      ? isNull(hrFaceProfile.supersedesId)
      : eq(hrFaceProfile.supersedesId, profile.supersedesId),
    profile.previousMatch === null
      ? isNull(hrFaceProfile.previousMatch)
      : eq(hrFaceProfile.previousMatch, profile.previousMatch)
  );
  return guard({
    table: hrCompany,
    column: 'name',
    where: eq(hrCompany.id, profile.companyId),
    require: sql`exists(select 1 from ${hrFaceProfile} where ${unchanged})`,
    message: 'Face profile changed. Refresh before retrying.',
  });
}

/** Unused verification/enrollment sessions must not outlive the reference. */
export function cancelPendingFaceSessions(
  q: any,
  ctx: HrContext,
  personId: string
) {
  return q
    .update(hrFaceSession)
    .set({ status: 'cancelled' })
    .where(
      and(
        eq(hrFaceSession.companyId, ctx.companyId),
        eq(hrFaceSession.personId, personId),
        eq(hrFaceSession.status, 'pending')
      )
    );
}

/**
 * Ends a current reference without overwriting its history row: erases the
 * encrypted template and review photo, records who ended it and why, cancels
 * unused sessions and writes a before/after audit row.
 */
export function endFaceProfileSteps(
  q: any,
  ctx: HrContext,
  profile: Profile,
  input: {
    status: 'revoked' | 'rejected' | 'void' | 'withdrawn' | 'superseded';
    action: string;
    reason: string;
    endReason: string;
  }
): AtomicStep[] {
  const endedAt = Date.now();
  return [
    faceProfileGuard(profile),
    q
      .update(hrFaceProfile)
      .set({
        status: input.status,
        templateCipher: '',
        reviewImageCipher: null,
        endedBy: ctx.userId,
        endedAt,
        endReason: input.endReason,
        version: profile.version + 1,
      })
      .where(eq(hrFaceProfile.id, profile.id)),
    cancelPendingFaceSessions(q, ctx, profile.personId),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        personId: profile.personId,
        entityType: 'face_profile',
        entityId: profile.id,
        action: input.action,
        before: {
          status: profile.status,
          version: profile.version,
          modelVersion: profile.modelVersion,
          enrollmentMethod: profile.enrollmentMethod,
        },
        after: {
          status: input.status,
          version: profile.version + 1,
          endReason: input.endReason,
          biometricErased: true,
        },
        reason: input.reason,
      })
    ),
  ];
}

/**
 * Retention hook for personnel deactivation (offboarding, cancelled permit):
 * biometric material of a person who is no longer active is erased in the same
 * transaction as the status change.
 */
export async function faceRetirementSteps(ctx: HrContext, personId: string) {
  const rows = (await db()
    .select()
    .from(hrFaceProfile)
    .where(
      and(
        eq(hrFaceProfile.companyId, ctx.companyId),
        eq(hrFaceProfile.personId, personId),
        inArray(hrFaceProfile.status, [...CURRENT_FACE_STATUSES])
      )
    )) as Profile[];
  return (q: any): AtomicStep[] => [
    ...rows.flatMap((profile) =>
      endFaceProfileSteps(q, ctx, profile, {
        status: 'revoked',
        action: 'face.retire',
        reason: 'Personnel profile deactivated',
        endReason: 'person_inactive',
      })
    ),
    rows.length === 0 && cancelPendingFaceSessions(q, ctx, personId),
    // Postcondition: a reference enrolled between the read above and this
    // commit must not survive deactivation.
    guard({
      table: hrFaceProfile,
      column: 'id',
      where: and(
        eq(hrFaceProfile.companyId, ctx.companyId),
        eq(hrFaceProfile.personId, personId)
      ),
      require: sql`${hrFaceProfile.status} not in ('pending', 'active')`,
      message: 'Face profile changed. Refresh before retrying.',
    }),
  ];
}
