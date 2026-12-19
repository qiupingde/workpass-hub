import { and, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import { hrAttendanceEventOutcome } from '@/config/db/hr-attendance-schema';
import {
  hrAuditLog,
  hrCompany,
  hrMembership,
  hrPerson,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import {
  hrClockSession,
  hrFaceAttempt,
  hrFaceProfile,
  hrFacePunch,
  hrFaceSession,
} from '@/config/db/hr-face-schema';
import type { AttendanceRecordResult } from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';
import { supportedLocales } from '@/config/locale';
import { decryptSecret, encryptSecret, isEncryptedSecret } from '@/lib/crypto';
import { getUuid } from '@/lib/hash';

import { prepareFaceAttendance } from '../attendance/face';
import { pendingFaceClockGuard } from '../attendance/pending-face-clock';
import {
  dateAt,
  importLegacy,
  stream,
  streamSteps,
} from '../attendance/shared';
import {
  attendanceSiteGuard,
  prepareFaceLocation,
} from '../attendance/site-access';
import {
  activePersonGuard,
  assertPermission,
  auditEvent,
  auditLogValues,
  HrError,
  permissionGuard,
  requireActivePerson,
  scoped,
} from '../core';
import { prepareLeaveEmploymentGuard } from '../core/leave-employment';
import {
  clockSite,
  openClock,
  prepareClock,
  requireLegacyClock,
} from './clock';
import { faceHttpSessionGuard, guardFaceHttpReplay } from './http-session';
import {
  callFaceService,
  extractionResult,
  faceCapabilities,
  faceConfiguration,
  faceTemplate,
  legacyFaceClockInAllowed,
  verificationResult,
} from './provider';
import {
  CURRENT_FACE_STATUSES,
  currentFaceProfile,
  endFaceProfileSteps,
  faceProfileGuard,
} from './retention';

const SESSION_MS = 5 * 60_000;
// Bumped whenever the notice shown to the worker changes (purpose, retention,
// manual alternative and withdrawal are part of the notice since this version).
const CONSENT_VERSION = 'face-attendance-2026-10-29';
export const FACE_CONSENT_NOTICE = {
  version: CONSENT_VERSION,
  purpose: 'attendance_identity_verification',
  retention: 'until_withdrawn_replaced_revoked_or_person_inactive',
  reviewPhotoErasedAfterReview: true,
  manualAlternative: true,
  withdrawal: true,
} as const;
/** Failed spoof-indicative attempts per person before HR must review them. */
export const FACE_FAILED_ATTEMPT_LIMIT = 5;
export const FACE_ATTEMPT_WINDOW_MS = 30 * 60_000;
const LOCKOUT_OUTCOMES = ['no_match', 'liveness_failed', 'replay'];
const REVIEW_OUTCOMES = [
  'no_match',
  'liveness_failed',
  'liveness_unavailable',
  'replay',
  'service_unavailable',
];
const image = z
  .string()
  .min(100)
  .max(700_000)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/);
const id = z.string().uuid();
const sessionInput = z.object({
  purpose: z.enum(['enroll', 'clock_in', 'clock_out']),
  siteId: z.string().min(1).max(100).optional(),
  attendanceEvidence: z.unknown().optional(),
  // Admin-assisted enrollment: the employee being enrolled (never the caller).
  personId: z.string().min(1).max(100).optional(),
  recapture: z.boolean().optional(),
});
const adminConsent = z.object({
  noticeVersion: z.string().min(1).max(100),
  noticeLanguage: z.enum(supportedLocales),
  workerAcknowledged: z.literal(true),
  manualAlternativeExplained: z.literal(true),
});
const captureInput = z.object({
  sessionId: id,
  imageBase64: image,
  consent: z.boolean().optional(),
  noticeLanguage: z.enum(supportedLocales).optional(),
  adminConsent: adminConsent.optional(),
  replaceProfileId: id.optional(),
  replaceVersion: z.number().int().positive().optional(),
  attendanceEvidence: z.unknown().optional(),
});
const adminPaging = z.object({
  profileStatus: z
    .enum([
      'all',
      'pending',
      'active',
      'rejected',
      'revoked',
      'void',
      'withdrawn',
      'superseded',
    ])
    .default('all'),
  clockStatus: z.enum(['all', 'open', 'closed', 'cancelled']).default('all'),
  attemptStatus: z.enum(['pending', 'resolved', 'all']).default('pending'),
  profilePage: z.coerce.number().int().min(1).max(100000).default(1),
  clockPage: z.coerce.number().int().min(1).max(100000).default(1),
  attemptPage: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

/** A failed capture that is recorded in the attempt ledger before it surfaces. */
class FaceAttemptError extends HrError {
  constructor(
    message: string,
    status: number,
    public outcome: string,
    public livenessStatus?: string
  ) {
    super(message, status);
  }
}

function self(ctx: HrContext): string {
  assertPermission(ctx, 'self.clock');
  if (!ctx.personId)
    throw new HrError(
      'Your account is not linked to an employee. Contact HR.',
      403
    );
  return ctx.personId;
}

function profileView(
  row: typeof hrFaceProfile.$inferSelect | null | undefined
) {
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    version: row.version,
    reviewReason: row.reviewReason,
    enrolledAt: row.enrolledAt,
    reviewedAt: row.reviewedAt,
    enrollmentMethod: row.enrollmentMethod,
    consentVersion: row.consentVersion,
  };
}

/** HR-only metadata. Never contains a template, a capture or a photo. */
function adminProfileView(row: typeof hrFaceProfile.$inferSelect) {
  let consent: Record<string, unknown> = {};
  try {
    consent = JSON.parse(row.consentJson || '{}');
  } catch {
    consent = {};
  }
  return {
    ...profileView(row)!,
    personId: row.personId,
    enrolledBy: row.enrolledBy,
    reviewedBy: row.reviewedBy,
    subjectLinked: !!row.userId,
    consent,
    supersedesId: row.supersedesId,
    previousMatch: row.previousMatch,
    endedAt: row.endedAt,
    endedBy: row.endedBy,
    endReason: row.endReason,
  };
}

async function profileFor(ctx: HrContext, personId = ctx.personId || '') {
  return currentFaceProfile(ctx.companyId, personId);
}

async function companyTimezone(ctx: HrContext) {
  const [row] = await db()
    .select({ timezone: hrCompany.timezone })
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId));
  return row?.timezone || 'Asia/Singapore';
}

/** Keyed hash of the submitted bytes: detects byte-identical replays without
 * storing the photo. Requires CONFIG_ENCRYPTION_KEY (face is unavailable
 * without it). */
async function faceImageHash(imageBase64: string) {
  const secret = process.env.CONFIG_ENCRYPTION_KEY || '';
  if (secret.length < 32)
    throw new HrError('Face verification is not configured.', 503);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode('face-capture:' + secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(imageBase64))
  );
  return Array.from(signature, (b) => b.toString(16).padStart(2, '0')).join('');
}

function attemptValues(
  ctx: HrContext,
  input: {
    personId: string;
    sessionId: string | null;
    purpose: string;
    siteId: string | null;
    outcome: string;
    livenessStatus?: string | null;
    score?: number | null;
    imageHash?: string | null;
    canonicalImageHash?: string | null;
  }
) {
  return {
    id: getUuid(),
    companyId: ctx.companyId,
    personId: input.personId,
    userId: ctx.userId,
    sessionId: input.sessionId,
    purpose: input.purpose,
    siteId: input.siteId,
    outcome: input.outcome,
    livenessStatus: input.livenessStatus ?? null,
    score: input.score ?? null,
    imageHash: input.imageHash ?? null,
    canonicalImageHash: input.canonicalImageHash ?? null,
    reviewStatus:
      REVIEW_OUTCOMES.includes(input.outcome) &&
      (input.purpose !== 'enroll' || input.outcome !== 'service_unavailable')
        ? 'pending'
        : 'none',
    createdAt: Date.now(),
  };
}

/** Failed attempts are written outside the (rolled back) business
 * transaction, so spoofing attempts and outages stay visible to HR. */
async function recordFailedAttempt(
  ctx: HrContext,
  input: Parameters<typeof attemptValues>[1]
) {
  const value = attemptValues(ctx, input);
  try {
    await atomic((q) => [
      q.insert(hrFaceAttempt).values(value),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: input.personId,
          entityType: 'face_attempt',
          entityId: value.id,
          action: input.purpose === 'enroll' ? 'face.enroll' : 'face.verify',
          after: {
            accepted: false,
            purpose: input.purpose,
            outcome: input.outcome,
            livenessStatus: input.livenessStatus ?? null,
            reviewStatus: value.reviewStatus,
          },
        })
      ),
    ]);
  } catch {
    // The original failure is what the caller must see.
  }
}

async function assertAttemptBudget(ctx: HrContext, personId: string) {
  const [row] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(hrFaceAttempt)
    .where(
      and(
        eq(hrFaceAttempt.companyId, ctx.companyId),
        eq(hrFaceAttempt.personId, personId),
        // Only the worker's own captures count: an HR operator struggling with
        // the camera during assisted enrollment must not lock the worker out.
        eq(hrFaceAttempt.userId, ctx.userId),
        inArray(hrFaceAttempt.outcome, LOCKOUT_OUTCOMES),
        sql`${hrFaceAttempt.reviewStatus} <> 'resolved'`,
        sql`${hrFaceAttempt.createdAt} > ${Date.now() - FACE_ATTEMPT_WINDOW_MS}`
      )
    );
  if (Number(row?.total || 0) >= FACE_FAILED_ATTEMPT_LIMIT)
    throw new HrError(
      'Too many failed face attempts. Ask HR to review them before trying again.',
      429
    );
}

async function subjectUserId(ctx: HrContext, personId: string) {
  const [member] = await db()
    .select({ userId: hrMembership.userId })
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, ctx.companyId),
        eq(hrMembership.personId, personId),
        eq(hrMembership.active, true)
      )
    )
    .limit(1);
  return member?.userId || '';
}

async function nextProfileVersion(ctx: HrContext, personId: string) {
  // Versions stay monotonic across a person's history rows, so a session bound
  // to an older reference can never match a newer one.
  const [row] = await db()
    .select({ max: sql<number>`coalesce(max(${hrFaceProfile.version}), 0)` })
    .from(hrFaceProfile)
    .where(
      and(
        eq(hrFaceProfile.companyId, ctx.companyId),
        eq(hrFaceProfile.personId, personId)
      )
    );
  const max = Number(row?.max || 0);
  return max ? max + 2 : 1;
}

export async function getFaceWorkspace(
  ctx: HrContext,
  admin = false,
  raw: Record<string, unknown> = {}
) {
  if (admin) assertPermission(ctx, 'face.manage');
  const page = admin ? adminPaging.parse(raw) : null;
  const capabilities = await faceCapabilities();
  const profile = ctx.personId ? await profileFor(ctx) : null;
  const clock = ctx.personId ? await openClock(ctx) : null;
  const recentPunches = ctx.personId
    ? await db()
        .select({
          id: hrFacePunch.id,
          siteId: hrFacePunch.siteId,
          action: hrFacePunch.action,
          occurredAt: hrFacePunch.occurredAt,
          livenessStatus: hrFacePunch.livenessStatus,
        })
        .from(hrFacePunch)
        .where(
          and(
            eq(hrFacePunch.companyId, ctx.companyId),
            eq(hrFacePunch.personId, ctx.personId)
          )
        )
        .orderBy(desc(hrFacePunch.occurredAt))
        .limit(30)
    : [];
  const base = {
    capabilities: admin
      ? { ...capabilities, legacyClockInAllowed: legacyFaceClockInAllowed() }
      : capabilities,
    consentNotice: FACE_CONSENT_NOTICE,
    // The reference belongs to the person, not to whichever login is linked.
    profile: profileView(profile),
    clock: {
      openSession: clock
        ? { id: clock.id, siteId: clock.siteId, startedAt: clock.startedAt }
        : null,
    },
    recentPunches,
  };
  if (!admin || !page) return base;
  const profileCondition = and(
    eq(hrFaceProfile.companyId, ctx.companyId),
    page.profileStatus === 'all'
      ? undefined
      : eq(hrFaceProfile.status, page.profileStatus)
  );
  const clockCondition = and(
    eq(hrClockSession.companyId, ctx.companyId),
    page.clockStatus === 'all'
      ? undefined
      : eq(hrClockSession.status, page.clockStatus)
  );
  const attemptCondition = and(
    eq(hrFaceAttempt.companyId, ctx.companyId),
    page.attemptStatus === 'all'
      ? sql`${hrFaceAttempt.reviewStatus} <> 'none'`
      : eq(hrFaceAttempt.reviewStatus, page.attemptStatus)
  );
  const [rows, profileCounts, clockCounts, attemptRows, attemptCounts] =
    await Promise.all([
      db()
        .select({
          profile: hrFaceProfile,
          name: hrPerson.fullName,
          personnelCode: hrPerson.personnelCode,
        })
        .from(hrFaceProfile)
        .innerJoin(
          hrPerson,
          and(
            eq(hrPerson.id, hrFaceProfile.personId),
            eq(hrPerson.companyId, ctx.companyId)
          )
        )
        .where(profileCondition)
        .orderBy(desc(hrFaceProfile.enrolledAt), desc(hrFaceProfile.id))
        .limit(page.pageSize)
        .offset((page.profilePage - 1) * page.pageSize),
      db()
        .select({ total: sql<number>`count(*)` })
        .from(hrFaceProfile)
        .innerJoin(
          hrPerson,
          and(
            eq(hrPerson.id, hrFaceProfile.personId),
            eq(hrPerson.companyId, ctx.companyId)
          )
        )
        .where(profileCondition),
      db()
        .select({ total: sql<number>`count(*)` })
        .from(hrClockSession)
        .innerJoin(
          hrPerson,
          and(
            eq(hrPerson.id, hrClockSession.personId),
            eq(hrPerson.companyId, ctx.companyId)
          )
        )
        .where(clockCondition),
      db()
        .select({
          id: hrFaceAttempt.id,
          version: hrFaceAttempt.version,
          personId: hrFaceAttempt.personId,
          fullName: hrPerson.fullName,
          personnelCode: hrPerson.personnelCode,
          purpose: hrFaceAttempt.purpose,
          siteId: hrFaceAttempt.siteId,
          outcome: hrFaceAttempt.outcome,
          livenessStatus: hrFaceAttempt.livenessStatus,
          reviewStatus: hrFaceAttempt.reviewStatus,
          reviewNote: hrFaceAttempt.reviewNote,
          reviewedAt: hrFaceAttempt.reviewedAt,
          createdAt: hrFaceAttempt.createdAt,
        })
        .from(hrFaceAttempt)
        .innerJoin(
          hrPerson,
          and(
            eq(hrPerson.id, hrFaceAttempt.personId),
            eq(hrPerson.companyId, ctx.companyId)
          )
        )
        .where(attemptCondition)
        .orderBy(desc(hrFaceAttempt.createdAt), desc(hrFaceAttempt.id))
        .limit(page.pageSize)
        .offset((page.attemptPage - 1) * page.pageSize),
      db()
        .select({ total: sql<number>`count(*)` })
        .from(hrFaceAttempt)
        .where(attemptCondition),
    ]);
  const profiles = await Promise.all(
    rows.map(
      async (row: {
        profile: typeof hrFaceProfile.$inferSelect;
        name: string;
        personnelCode: string | null;
      }) => ({
        ...adminProfileView(row.profile),
        fullName: row.name,
        personnelCode: row.personnelCode,
        reviewImageBase64:
          row.profile.status === 'pending' && row.profile.reviewImageCipher
            ? await decryptSecret(row.profile.reviewImageCipher)
            : null,
      })
    )
  );
  const clocks = await db()
    .select({
      id: hrClockSession.id,
      personId: hrClockSession.personId,
      fullName: hrPerson.fullName,
      siteId: hrClockSession.siteId,
      startedAt: hrClockSession.startedAt,
      endedAt: hrClockSession.endedAt,
      status: hrClockSession.status,
      version: hrClockSession.version,
    })
    .from(hrClockSession)
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.id, hrClockSession.personId),
        eq(hrPerson.companyId, ctx.companyId)
      )
    )
    .where(clockCondition)
    .orderBy(desc(hrClockSession.startedAt), desc(hrClockSession.id))
    .limit(page.pageSize)
    .offset((page.clockPage - 1) * page.pageSize);
  return {
    ...base,
    profiles,
    clocks,
    attempts: attemptRows,
    profilesPage: {
      page: page.profilePage,
      pageSize: page.pageSize,
      total: Number(profileCounts[0]?.total || 0),
    },
    clocksPage: {
      page: page.clockPage,
      pageSize: page.pageSize,
      total: Number(clockCounts[0]?.total || 0),
    },
    attemptsPage: {
      page: page.attemptPage,
      pageSize: page.pageSize,
      total: Number(attemptCounts[0]?.total || 0),
    },
  };
}

/** HR view of one employee's face reference: current reference, version
 * history (metadata only) and recent attempts. */
export async function getFacePerson(ctx: HrContext, personId: string) {
  assertPermission(ctx, 'face.manage');
  const person = (await scoped(
    ctx,
    hrPerson,
    personId
  )) as typeof hrPerson.$inferSelect;
  const [capabilities, history, attempts, subject] = await Promise.all([
    faceCapabilities(),
    db()
      .select()
      .from(hrFaceProfile)
      .where(
        and(
          eq(hrFaceProfile.companyId, ctx.companyId),
          eq(hrFaceProfile.personId, person.id)
        )
      )
      .orderBy(desc(hrFaceProfile.enrolledAt), desc(hrFaceProfile.version))
      .limit(50),
    db()
      .select({
        id: hrFaceAttempt.id,
        version: hrFaceAttempt.version,
        purpose: hrFaceAttempt.purpose,
        outcome: hrFaceAttempt.outcome,
        livenessStatus: hrFaceAttempt.livenessStatus,
        reviewStatus: hrFaceAttempt.reviewStatus,
        createdAt: hrFaceAttempt.createdAt,
      })
      .from(hrFaceAttempt)
      .where(
        and(
          eq(hrFaceAttempt.companyId, ctx.companyId),
          eq(hrFaceAttempt.personId, person.id)
        )
      )
      .orderBy(desc(hrFaceAttempt.createdAt))
      .limit(20),
    subjectUserId(ctx, person.id),
  ]);
  const rows = history as (typeof hrFaceProfile.$inferSelect)[];
  const current = rows.find((row) =>
    (CURRENT_FACE_STATUSES as readonly string[]).includes(row.status)
  );
  return {
    capabilities,
    consentNotice: FACE_CONSENT_NOTICE,
    person: {
      id: person.id,
      fullName: person.fullName,
      personnelCode: person.personnelCode,
      status: person.status,
      linkedAccount: !!subject,
      self: person.id === ctx.personId,
    },
    current: current
      ? {
          ...adminProfileView(current),
          reviewImageBase64:
            current.status === 'pending' && current.reviewImageCipher
              ? await decryptSecret(current.reviewImageCipher)
              : null,
        }
      : null,
    history: rows.map(adminProfileView),
    attempts,
  };
}

async function createSession(ctx: HrContext, raw: unknown) {
  const input = sessionInput.parse(raw);
  const adminMode =
    input.personId !== undefined && input.personId !== ctx.personId;
  let personId: string;
  if (adminMode) {
    // Admin-assisted enrollment binds the reference to the target person; the
    // operator is recorded separately and can never approve it.
    assertPermission(ctx, 'face.manage');
    if (input.purpose !== 'enroll')
      throw new HrError(
        'Only face enrollment can be performed for another employee.',
        403
      );
    personId = input.personId!;
    await requireActivePerson(ctx, personId);
  } else {
    personId = self(ctx);
    // Closing one's own shift does not require a foreman self-assignment or an
    // active personnel profile. clockSite still requires the original open shift.
    if (input.purpose === 'clock_out') await scoped(ctx, hrPerson, personId);
    else await requireActivePerson(ctx, personId);
    await assertAttemptBudget(ctx, personId);
  }
  // Legacy clock-ins cannot carry auditable location evidence. A temporary
  // deployment override exists only for a deliberate compatibility rollout.
  if (
    input.purpose === 'clock_in' &&
    input.attendanceEvidence === undefined &&
    !legacyFaceClockInAllowed()
  )
    throw new HrError('Update the app before starting a face clock-in.', 409);
  const employmentGuard =
    !adminMode && ['enroll', 'clock_in'].includes(input.purpose)
      ? await prepareLeaveEmploymentGuard(ctx, personId)
      : undefined;
  const capabilities = await faceCapabilities();
  if (!capabilities.recognitionReady) {
    // An outage leaves a reviewable trace that the worker tried to clock.
    if (!adminMode)
      await recordFailedAttempt(ctx, {
        personId,
        sessionId: null,
        purpose: input.purpose,
        siteId: input.siteId ?? null,
        outcome: 'service_unavailable',
      });
    throw new HrError(
      'Face verification is temporarily unavailable. Please try again.',
      503
    );
  }
  if (capabilities.requireLiveness && !capabilities.livenessAvailable) {
    if (!adminMode)
      await recordFailedAttempt(ctx, {
        personId,
        sessionId: null,
        purpose: input.purpose,
        siteId: input.siteId ?? null,
        outcome: 'service_unavailable',
        livenessStatus: 'unavailable',
      });
    throw new HrError('Liveness verification is unavailable. Contact HR.', 503);
  }
  const profile = await profileFor(ctx, personId);
  const hasCurrent =
    !!profile &&
    (CURRENT_FACE_STATUSES as readonly string[]).includes(profile.status);
  if (input.purpose === 'enroll' && hasCurrent && !adminMode)
    throw new HrError(
      'A face profile already exists. Contact HR before registering again.',
      409
    );
  if (input.purpose === 'enroll' && hasCurrent && !input.recapture)
    throw new HrError(
      'This employee already has a face reference. Choose re-capture to replace it.',
      409
    );
  if (input.purpose !== 'enroll' && (!profile || profile.status !== 'active'))
    throw new HrError(
      'HR must approve your face profile before you can clock in.',
      409
    );
  const site =
    input.purpose === 'enroll'
      ? null
      : await clockSite(
          ctx,
          input.purpose,
          input.siteId,
          input.purpose === 'clock_out' &&
            input.attendanceEvidence &&
            typeof input.attendanceEvidence === 'object'
            ? z
                .object({ clientSessionId: z.string().min(1).max(100) })
                .safeParse(input.attendanceEvidence).data?.clientSessionId
            : undefined
        );
  const location = site
    ? await prepareFaceLocation(
        ctx,
        site.siteId,
        personId,
        input.attendanceEvidence
      )
    : null;
  const legacyClockOnly =
    input.purpose === 'clock_out' &&
    input.attendanceEvidence === undefined &&
    site?.current
      ? await requireLegacyClock(ctx, personId, site.current.id)
      : undefined;
  const createdAt = Date.now();
  const row = {
    id: getUuid(),
    companyId: ctx.companyId,
    personId,
    // The account operating the session: the employee, or the HR operator.
    userId: ctx.userId,
    purpose: input.purpose,
    siteId: site?.siteId || null,
    profileVersion: profile?.version || null,
    attendanceEvidenceRequired:
      input.purpose !== 'enroll' && input.attendanceEvidence !== undefined,
    createdAt,
    expiresAt: createdAt + SESSION_MS,
    mode: adminMode ? 'admin' : 'self',
  };
  await atomic((q) => [
    permissionGuard(ctx),
    faceHttpSessionGuard(ctx),
    input.purpose !== 'clock_out' && activePersonGuard(ctx, personId),
    employmentGuard,
    site?.pending && pendingFaceClockGuard(ctx, site.pending),
    site?.current &&
      legacyClockOnly &&
      guard({
        table: hrPerson,
        column: 'id',
        where: and(
          eq(hrPerson.id, personId),
          eq(hrPerson.companyId, ctx.companyId)
        ),
        require: sql`exists(select 1 from ${hrClockSession} where ${hrClockSession.id}=${site.current.id} and ${hrClockSession.companyId}=${ctx.companyId} and ${hrClockSession.personId}=${personId} and ${hrClockSession.endedAt} is null and ${hrClockSession.version}=${site.current.version}) and ${legacyClockOnly}`,
        message:
          'This shift requires attendance location evidence. Update the app and start a new verification.',
      }),
    input.purpose === 'clock_in' &&
      attendanceSiteGuard(ctx, personId, site!.siteId),
    ...(location?.steps || []),
    q.insert(hrFaceSession).values(row),
  ]);
  return {
    sessionId: row.id,
    expiresAt: row.expiresAt,
    purpose: row.purpose,
    ...(adminMode
      ? {
          personId,
          consentNotice: FACE_CONSENT_NOTICE,
          replaces: hasCurrent
            ? { id: profile!.id, version: profile!.version }
            : null,
        }
      : {}),
  };
}

function verifyOutcome(
  result: z.infer<typeof verificationResult>,
  modelVersion: string,
  requireLiveness: boolean
) {
  if (result.liveness.status === 'failed') return 'liveness_failed';
  if (requireLiveness && result.liveness.status !== 'passed')
    return 'liveness_unavailable';
  if (result.modelVersion !== modelVersion) return 'model_mismatch';
  if (!result.matched || result.score < result.threshold) return 'no_match';
  if (!result.accepted) return 'rejected';
  return 'accepted';
}

async function capture(
  ctx: HrContext,
  action: 'enroll' | 'verify',
  raw: unknown
) {
  const input = captureInput.parse(raw);
  const [session] = await db()
    .select()
    .from(hrFaceSession)
    .where(
      and(
        eq(hrFaceSession.id, input.sessionId),
        eq(hrFaceSession.companyId, ctx.companyId),
        eq(hrFaceSession.userId, ctx.userId)
      )
    );
  if (!session || (action === 'enroll') !== (session.purpose === 'enroll'))
    throw new HrError('Verification session was not found.', 404);
  const adminMode = session.mode === 'admin';
  let personId: string;
  if (adminMode) {
    assertPermission(ctx, 'face.manage');
    personId = session.personId;
  } else {
    personId = self(ctx);
    if (session.personId !== personId)
      throw new HrError('Verification session was not found.', 404);
  }
  if (session.status === 'completed' && session.resultJson) {
    await guardFaceHttpReplay(ctx);
    const result = JSON.parse(session.resultJson);
    // Before held attendance returned a null punch, completed sessions could
    // cache a provisional punch ID even though no punch was ever inserted.
    // Keep the original receipt, but do not present that ID on a retry.
    if (result?.attendance?.receipt?.disposition === 'review_required')
      result.punch = null;
    return result;
  }
  if (
    session.attendanceEvidenceRequired &&
    input.attendanceEvidence === undefined
  )
    throw new HrError(
      'This session requires attendance location evidence. Start a new verification.',
      422
    );
  // Close the gap for sessions issued before server upgrade; completed
  // receipts remain recoverable and existing clock-outs are not gated.
  if (
    session.purpose === 'clock_in' &&
    input.attendanceEvidence === undefined &&
    !legacyFaceClockInAllowed()
  )
    throw new HrError('Update the app before starting a face clock-in.', 409);
  if (session.status !== 'pending' || session.expiresAt <= Date.now())
    throw new HrError(
      'Verification session expired or was already used. Start again.',
      409
    );
  if (action === 'enroll' && input.consent !== true)
    throw new HrError('Consent is required before registering a face.');
  if (adminMode && !input.adminConsent)
    throw new HrError(
      'Confirm that the worker received the face notice and agreed before enrolling.'
    );
  if (adminMode && input.adminConsent!.noticeVersion !== CONSENT_VERSION)
    throw new HrError(
      'The face notice changed. Show the current notice to the worker and try again.',
      409
    );
  if (!adminMode) await assertAttemptBudget(ctx, personId);
  const employmentGuard =
    !adminMode && (action === 'enroll' || session.purpose === 'clock_in')
      ? await prepareLeaveEmploymentGuard(ctx, personId)
      : undefined;
  const imageHash = await faceImageHash(input.imageBase64);
  await atomic((q) => [
    permissionGuard(ctx),
    faceHttpSessionGuard(ctx),
    session.purpose !== 'clock_out' && activePersonGuard(ctx, personId),
    employmentGuard,
    guard({
      table: hrFaceSession,
      column: 'id',
      where: eq(hrFaceSession.id, session.id),
      require: and(
        eq(hrFaceSession.status, 'pending'),
        sql`${hrFaceSession.expiresAt} > ${Date.now()}`
      )!,
      message: 'Verification session expired or was already used. Start again.',
    }),
    q
      .update(hrFaceSession)
      .set({ status: 'processing' })
      .where(eq(hrFaceSession.id, session.id)),
  ]);
  const notReplayed = guard({
    table: hrFaceSession,
    // Preserve the replay classification when a concurrent request wins.
    column: 'mode',
    where: eq(hrFaceSession.id, session.id),
    require: sql`not exists (select 1 from ${hrFaceAttempt} where ${hrFaceAttempt.companyId} = ${ctx.companyId} and ${hrFaceAttempt.imageHash} = ${imageHash})`,
    message: 'This photo was already submitted. Take a new live photo.',
  });
  let livenessStatus: string | undefined;
  let score: number | undefined;
  let canonicalImageHash: string | null = null;
  try {
    const [replayed] = await db()
      .select({ id: hrFaceAttempt.id })
      .from(hrFaceAttempt)
      .where(
        and(
          eq(hrFaceAttempt.companyId, ctx.companyId),
          eq(hrFaceAttempt.imageHash, imageHash)
        )
      )
      .limit(1);
    // Reject repeated bytes independently of PAD. Different encodings or
    // recaptures can evade this check, so it does not prove a live person.
    if (replayed)
      throw new FaceAttemptError(
        'This photo was already submitted. Take a new live photo.',
        422,
        'replay'
      );
    const configuration = faceConfiguration();
    const bindCanonical = async (digest: string) => {
      // The provider digest is authenticated service output, never a client
      // field. A second HMAC binds it to this tenant and our separate secret.
      canonicalImageHash = await faceImageHash(
        JSON.stringify(['decoded-bgr-hmac-v1', ctx.companyId, digest])
      );
      const [existing] = await db()
        .select({ id: hrFaceAttempt.id })
        .from(hrFaceAttempt)
        .where(
          and(
            eq(hrFaceAttempt.companyId, ctx.companyId),
            eq(hrFaceAttempt.canonicalImageHash, canonicalImageHash)
          )
        )
        .limit(1);
      if (existing)
        throw new FaceAttemptError(
          'This photo was already submitted. Take a new live photo.',
          422,
          'replay'
        );
    };
    const profile = await profileFor(ctx, personId);
    let output: any;
    let extra: (q: any) => AtomicStep[];
    let storedOutput: SQL | undefined;
    if (action === 'enroll') {
      const current =
        profile &&
        (CURRENT_FACE_STATUSES as readonly string[]).includes(profile.status)
          ? profile
          : null;
      if (
        current &&
        (!adminMode ||
          input.replaceProfileId !== current.id ||
          input.replaceVersion !== current.version)
      )
        throw new HrError(
          adminMode
            ? 'Face profile changed. Refresh before retrying.'
            : 'A face profile already exists. Contact HR before registering again.',
          409
        );
      const parsedExtraction = extractionResult.safeParse(
        await callFaceService('/v1/templates', {
          imageBase64: input.imageBase64,
          requireLiveness: configuration.requireLiveness,
        })
      );
      if (!parsedExtraction.success)
        throw new HrError(
          'Face verification is temporarily unavailable. Please try again.',
          503
        );
      const extracted = parsedExtraction.data;
      await bindCanonical(extracted.captureFingerprint.digest);
      livenessStatus = extracted.liveness.status;
      if (
        !extracted.accepted ||
        extracted.liveness.status === 'failed' ||
        (configuration.requireLiveness &&
          extracted.liveness.status !== 'passed')
      )
        throw new FaceAttemptError(
          'Liveness verification did not pass. Please retake the photo.',
          422,
          extracted.liveness.status === 'unavailable'
            ? 'liveness_unavailable'
            : 'liveness_failed',
          extracted.liveness.status
        );
      // Re-capture of an approved reference: compare the new capture with the
      // reference it replaces so a substituted person is flagged to the reviewer.
      let previousMatch: string | null = null;
      if (current?.status === 'active' && current.templateCipher) {
        try {
          const oldText = await decryptSecret(current.templateCipher);
          const check = verificationResult.parse(
            await callFaceService('/v1/verify', {
              imageBase64: input.imageBase64,
              template: faceTemplate.parse(JSON.parse(oldText || '')),
              requireLiveness: configuration.requireLiveness,
            })
          );
          const outcome = verifyOutcome(
            check,
            current.modelVersion,
            configuration.requireLiveness
          );
          previousMatch =
            check.captureFingerprint.digest !==
              extracted.captureFingerprint.digest ||
            check.matched !== check.score >= check.threshold ||
            (check.accepted && !check.matched)
              ? 'unknown'
              : outcome === 'accepted'
                ? 'matched'
                : outcome === 'no_match'
                  ? 'not_matched'
                  : 'unknown';
        } catch {
          previousMatch = 'unknown';
        }
      }
      const templateCipher = await encryptSecret(
        JSON.stringify(extracted.template)
      );
      const reviewImageCipher = await encryptSecret(
        extracted.reviewImageBase64
      );
      if (
        !isEncryptedSecret(templateCipher) ||
        !isEncryptedSecret(reviewImageCipher)
      )
        throw new HrError('Face verification is not configured.', 503);
      const enrolledAt = Date.now();
      const consent = adminMode
        ? {
            noticeVersion: CONSENT_VERSION,
            method: 'in_person_notice',
            noticeLanguage: input.adminConsent!.noticeLanguage,
            workerAcknowledged: true,
            manualAlternativeExplained: true,
            witnessedBy: ctx.userId,
            recordedAt: enrolledAt,
          }
        : {
            noticeVersion: CONSENT_VERSION,
            method: 'self_acknowledged',
            noticeLanguage: input.noticeLanguage ?? null,
            recordedAt: enrolledAt,
          };
      const value = {
        id: getUuid(),
        companyId: ctx.companyId,
        personId,
        userId: adminMode ? await subjectUserId(ctx, personId) : ctx.userId,
        status: 'pending',
        templateCipher,
        reviewImageCipher,
        modelVersion: extracted.template.modelVersion,
        consentVersion: CONSENT_VERSION,
        enrolledAt,
        reviewedBy: null,
        reviewedAt: null,
        reviewReason: '',
        version: await nextProfileVersion(ctx, personId),
        enrolledBy: ctx.userId,
        enrollmentMethod: adminMode ? 'admin' : 'self',
        consentJson: JSON.stringify(consent),
        supersedesId: current?.id ?? profile?.id ?? null,
        previousMatch,
        endedBy: null,
        endedAt: null,
        endReason: '',
      };
      output = { profile: profileView(value), liveness: extracted.liveness };
      extra = (q) => [
        ...(current
          ? endFaceProfileSteps(q, ctx, current, {
              status: 'superseded',
              action: 'face.supersede',
              reason: 'Re-captured by HR',
              endReason: 'recaptured',
            })
          : []),
        guard({
          table: hrFaceSession,
          column: 'id',
          where: eq(hrFaceSession.id, session.id),
          require: sql`not exists (select 1 from ${hrFaceProfile} where ${hrFaceProfile.companyId} = ${ctx.companyId} and ${hrFaceProfile.personId} = ${personId} and ${hrFaceProfile.status} in ('pending', 'active'))`,
          message:
            'A face profile already exists. Contact HR before registering again.',
        }),
        q.insert(hrFaceProfile).values(value),
        q.insert(hrFaceAttempt).values(
          attemptValues(ctx, {
            personId,
            sessionId: session.id,
            purpose: 'enroll',
            siteId: null,
            outcome: 'accepted',
            livenessStatus: extracted.liveness.status,
            imageHash,
            canonicalImageHash,
          })
        ),
        q.insert(hrAuditLog).values(
          auditLogValues(ctx, {
            personId,
            entityType: 'face_profile',
            entityId: value.id,
            action: current ? 'face.recapture' : 'face.enroll',
            before: profile
              ? {
                  profileId: profile.id,
                  status: profile.status,
                  version: profile.version,
                  modelVersion: profile.modelVersion,
                }
              : null,
            after: {
              profileId: value.id,
              status: 'pending',
              version: value.version,
              modelVersion: value.modelVersion,
              consentVersion: CONSENT_VERSION,
              consentMethod: consent.method,
              noticeLanguage: consent.noticeLanguage,
              enrollmentMethod: value.enrollmentMethod,
              enrolledBy: ctx.userId,
              supersedesId: value.supersedesId,
              previousMatch,
            },
          })
        ),
      ];
    } else {
      if (
        !profile ||
        profile.status !== 'active' ||
        profile.version !== session.profileVersion
      )
        throw new HrError(
          'Face profile changed. Start a new verification.',
          409
        );
      const templateText = await decryptSecret(profile.templateCipher);
      if (!templateText || !isEncryptedSecret(profile.templateCipher))
        throw new HrError('Face profile is unavailable. Contact HR.', 503);
      const template = faceTemplate.parse(JSON.parse(templateText));
      const parsedVerification = verificationResult.safeParse(
        await callFaceService('/v1/verify', {
          imageBase64: input.imageBase64,
          template,
          requireLiveness: configuration.requireLiveness,
        })
      );
      if (!parsedVerification.success)
        throw new HrError(
          'Face verification is temporarily unavailable. Please try again.',
          503
        );
      const result = parsedVerification.data;
      await bindCanonical(result.captureFingerprint.digest);
      livenessStatus = result.liveness.status;
      score = result.score;
      const outcome = verifyOutcome(
        result,
        profile.modelVersion,
        configuration.requireLiveness
      );
      const identityAccepted = outcome === 'accepted';
      const prepared = identityAccepted
        ? input.attendanceEvidence !== undefined
          ? await prepareFaceAttendance(
              ctx,
              session,
              result,
              input.attendanceEvidence
            )
          : await prepareClock(ctx, session, result)
        : null;
      const attendance =
        prepared && 'attendance' in prepared.output
          ? (prepared.output.attendance as AttendanceRecordResult)
          : undefined;
      const accepted =
        identityAccepted &&
        (!attendance || attendance.receipt.disposition === 'accepted');
      const attempt = attemptValues(ctx, {
        personId,
        sessionId: session.id,
        purpose: session.purpose,
        siteId: session.siteId,
        outcome,
        livenessStatus: result.liveness.status,
        score: result.score,
        imageHash,
        canonicalImageHash,
      });
      const timezone = await companyTimezone(ctx);
      output = {
        accepted,
        ...(input.attendanceEvidence !== undefined
          ? {
              identityVerification: {
                accepted: identityAccepted,
                matched: result.matched,
                score: result.score,
                livenessStatus: result.liveness.status,
              },
            }
          : {}),
        matched: result.matched,
        score: result.score,
        liveness: result.liveness,
        ...(identityAccepted
          ? {}
          : { reviewRequired: attempt.reviewStatus === 'pending' }),
        ...(prepared?.output || {
          clock: { openSession: await openClock(ctx) },
        }),
      };
      if (prepared && 'storedOutput' in prepared)
        storedOutput = prepared.storedOutput(output);
      extra = (q) => [
        faceProfileGuard(profile),
        ...(prepared ? prepared.steps(q) : []),
        q.insert(hrFaceAttempt).values(attempt),
        q.insert(hrAuditLog).values(
          auditLogValues(ctx, {
            personId,
            entityType: 'face_session',
            entityId: session.id,
            action: 'face.verify',
            after: {
              accepted,
              purpose: session.purpose,
              outcome,
              livenessStatus: result.liveness.status,
              reviewStatus: attempt.reviewStatus,
            },
          })
        ),
        accepted &&
          q.insert(hrTimeline).values(
            auditEvent(ctx, {
              personId,
              category: 'time',
              eventType: 'face.clock',
              title:
                session.purpose === 'clock_in'
                  ? 'Face clock-in'
                  : 'Face clock-out',
              // The business day follows the company's timezone.
              occurredOn: dateAt(Date.now(), timezone),
              sourceType: 'clock',
              sourceId: prepared!.output.punch!.clockSessionId,
              details: { action: session.purpose },
            })
          ),
      ];
    }
    // Re-evaluate after the external face provider call, then guard the final
    // transaction against a concurrent change to employment or timezone.
    const finalEnrollmentEmploymentGuard =
      !adminMode && action === 'enroll'
        ? await prepareLeaveEmploymentGuard(ctx, personId)
        : undefined;
    await atomic((q) => [
      permissionGuard(ctx),
      faceHttpSessionGuard(ctx),
      session.purpose !== 'clock_out' && activePersonGuard(ctx, personId),
      finalEnrollmentEmploymentGuard,
      guard({
        table: hrFaceSession,
        column: 'id',
        where: eq(hrFaceSession.id, session.id),
        require: and(
          eq(hrFaceSession.status, 'processing'),
          sql`${hrFaceSession.expiresAt} > ${Date.now()}`
        )!,
        message: 'Verification session expired. Start again.',
      }),
      notReplayed,
      guard({
        table: hrFaceSession,
        // Distinct NOT NULL column makes the atomic batch report this guard's
        // replay error rather than an earlier session guard's error.
        column: 'purpose',
        where: eq(hrFaceSession.id, session.id),
        require: sql`${canonicalImageHash} is not null and not exists (select 1 from ${hrFaceAttempt} where ${hrFaceAttempt.companyId} = ${ctx.companyId} and ${hrFaceAttempt.canonicalImageHash} = ${canonicalImageHash})`,
        message: 'This photo was already submitted. Take a new live photo.',
      }),
      ...extra(q),
      q
        .update(hrFaceSession)
        .set({
          status: 'completed',
          resultJson: storedOutput ?? JSON.stringify(output),
        })
        .where(eq(hrFaceSession.id, session.id)),
    ]);
    if (storedOutput) {
      try {
        const [completed] = await db()
          .select({ resultJson: hrFaceSession.resultJson })
          .from(hrFaceSession)
          .where(
            and(
              eq(hrFaceSession.id, session.id),
              eq(hrFaceSession.companyId, ctx.companyId)
            )
          );
        return JSON.parse(completed.resultJson!);
      } catch {
        throw new HrError(
          'The operation was committed, but its receipt could not be read. Retry the same request.',
          503
        );
      }
    }
    return output;
  } catch (error) {
    await db()
      .update(hrFaceSession)
      .set({ status: 'failed' })
      .where(
        and(
          eq(hrFaceSession.id, session.id),
          eq(hrFaceSession.status, 'processing')
        )
      );
    const replay =
      error instanceof Error &&
      error.message ===
        'This photo was already submitted. Take a new live photo.';
    await recordFailedAttempt(ctx, {
      personId,
      sessionId: session.id,
      purpose: session.purpose,
      siteId: session.siteId,
      outcome:
        error instanceof FaceAttemptError
          ? error.outcome
          : replay
            ? 'replay'
            : error instanceof HrError && error.status === 503
              ? 'service_unavailable'
              : 'error',
      livenessStatus:
        error instanceof FaceAttemptError
          ? (error.livenessStatus ?? livenessStatus)
          : livenessStatus,
      score,
      // Keep the hash only when the provider actually evaluated these bytes,
      // so a retry after an outage or a client error is not flagged a replay.
      imageHash:
        error instanceof FaceAttemptError && error.outcome !== 'replay'
          ? imageHash
          : null,
      canonicalImageHash:
        error instanceof FaceAttemptError && error.outcome !== 'replay'
          ? canonicalImageHash
          : null,
    });
    throw error;
  }
}

async function review(ctx: HrContext, raw: unknown) {
  assertPermission(ctx, 'face.manage');
  const input = z
    .object({
      id,
      version: z.number().int().positive(),
      decision: z.enum(['approve', 'reject', 'revoke', 'void']),
      reason: z.string().trim().min(1).max(500),
      identityConfirmed: z.boolean().optional(),
    })
    .parse(raw);
  const [profile] = await db()
    .select()
    .from(hrFaceProfile)
    .where(
      and(
        eq(hrFaceProfile.id, input.id),
        eq(hrFaceProfile.companyId, ctx.companyId)
      )
    );
  if (!profile) throw new HrError('Face profile was not found.', 404);
  if (
    profile.personId === ctx.personId ||
    (!!profile.userId && profile.userId === ctx.userId)
  )
    throw new HrError(
      'Another HR reviewer must approve your own face profile.',
      403
    );
  // Four eyes: whoever captured a reference on a worker's behalf cannot also
  // approve it.
  if (input.decision === 'approve' && profile.enrolledBy === ctx.userId)
    throw new HrError(
      'A different HR reviewer must approve a face you captured.',
      403
    );
  const allowed =
    input.decision === 'revoke'
      ? ['active']
      : input.decision === 'void'
        ? ['pending', 'active']
        : ['pending'];
  if (profile.version !== input.version || !allowed.includes(profile.status))
    throw new HrError('Face profile changed. Refresh before reviewing.', 409);
  if (input.decision === 'approve' && input.identityConfirmed !== true)
    throw new HrError('Confirm the employee identity before approving.');
  if (input.decision !== 'approve') {
    const status =
      input.decision === 'reject'
        ? 'rejected'
        : input.decision === 'revoke'
          ? 'revoked'
          : 'void';
    await atomic((q) => [
      permissionGuard(ctx),
      faceHttpSessionGuard(ctx),
      // Revoke/void keep the approval's reviewer; endedBy records who ended it.
      input.decision === 'reject' &&
        q
          .update(hrFaceProfile)
          .set({
            reviewedBy: ctx.userId,
            reviewedAt: Date.now(),
            reviewReason: input.reason,
          })
          .where(eq(hrFaceProfile.id, profile.id)),
      ...endFaceProfileSteps(q, ctx, profile, {
        status,
        action: `face.${input.decision}`,
        reason: input.reason,
        endReason: input.decision === 'reject' ? 'rejected' : input.reason,
      }),
    ]);
    const [saved] = await db()
      .select()
      .from(hrFaceProfile)
      .where(eq(hrFaceProfile.id, profile.id));
    return { profile: profileView(saved) };
  }
  const value = {
    status: 'active',
    reviewedBy: ctx.userId,
    reviewedAt: Date.now(),
    reviewReason: input.reason,
    reviewImageCipher: null,
    version: profile.version + 1,
  };
  await atomic((q) => [
    permissionGuard(ctx),
    faceHttpSessionGuard(ctx),
    faceProfileGuard(profile),
    q.update(hrFaceProfile).set(value).where(eq(hrFaceProfile.id, profile.id)),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        personId: profile.personId,
        entityType: 'face_profile',
        entityId: profile.id,
        action: 'face.approve',
        before: { status: profile.status, version: profile.version },
        after: { status: 'active', version: value.version },
        reason: input.reason,
      })
    ),
  ]);
  return { profile: profileView({ ...profile, ...value }) };
}

/** Employee withdraws consent: the reference (pending or approved) is ended
 * and its biometric material erased. Attendance falls back to manual entry. */
async function withdraw(ctx: HrContext, raw: unknown) {
  const personId = self(ctx);
  const input = z
    .object({
      id,
      version: z.number().int().positive(),
      reason: z.string().trim().max(500).default(''),
    })
    .parse(raw);
  const [profile] = await db()
    .select()
    .from(hrFaceProfile)
    .where(
      and(
        eq(hrFaceProfile.id, input.id),
        eq(hrFaceProfile.companyId, ctx.companyId),
        eq(hrFaceProfile.personId, personId)
      )
    );
  if (!profile) throw new HrError('Face profile was not found.', 404);
  if (
    profile.version !== input.version ||
    !(CURRENT_FACE_STATUSES as readonly string[]).includes(profile.status)
  )
    throw new HrError('Face profile changed. Refresh before retrying.', 409);
  await atomic((q) => [
    permissionGuard(ctx),
    faceHttpSessionGuard(ctx),
    ...endFaceProfileSteps(q, ctx, profile, {
      status: 'withdrawn',
      action: 'face.withdraw',
      reason: input.reason || 'Employee withdrew consent',
      endReason: 'consent_withdrawn',
    }),
  ]);
  return { profile: null, withdrawn: true };
}

async function reviewAttempt(ctx: HrContext, raw: unknown) {
  assertPermission(ctx, 'face.manage');
  const input = z
    .object({
      id,
      version: z.number().int().positive(),
      resolution: z.enum(['genuine_worker', 'suspected_fraud', 'technical']),
      note: z.string().trim().min(1).max(500),
    })
    .parse(raw);
  const [attempt] = await db()
    .select()
    .from(hrFaceAttempt)
    .where(
      and(
        eq(hrFaceAttempt.id, input.id),
        eq(hrFaceAttempt.companyId, ctx.companyId)
      )
    );
  if (!attempt) throw new HrError('Face attempt was not found.', 404);
  if (attempt.personId === ctx.personId)
    throw new HrError(
      'Another HR reviewer must review your own face attempts.',
      403
    );
  if (attempt.version !== input.version || attempt.reviewStatus !== 'pending')
    throw new HrError('Face attempt changed. Refresh before retrying.', 409);
  const note = `${input.resolution}: ${input.note}`;
  await atomic((q) => [
    permissionGuard(ctx),
    faceHttpSessionGuard(ctx),
    guard({
      table: hrFaceAttempt,
      column: 'id',
      where: eq(hrFaceAttempt.id, attempt.id),
      require: and(
        eq(hrFaceAttempt.version, attempt.version),
        eq(hrFaceAttempt.reviewStatus, 'pending')
      )!,
      message: 'Face attempt changed. Refresh before retrying.',
    }),
    q
      .update(hrFaceAttempt)
      .set({
        reviewStatus: 'resolved',
        reviewedBy: ctx.userId,
        reviewedAt: Date.now(),
        reviewNote: note,
        version: attempt.version + 1,
      })
      .where(eq(hrFaceAttempt.id, attempt.id)),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        personId: attempt.personId,
        entityType: 'face_attempt',
        entityId: attempt.id,
        action: 'face.attempt_review',
        before: { reviewStatus: 'pending', outcome: attempt.outcome },
        after: { reviewStatus: 'resolved', resolution: input.resolution },
        reason: input.note,
      })
    ),
  ]);
  return { resolved: true };
}

async function cancelClock(ctx: HrContext, raw: unknown) {
  assertPermission(ctx, 'face.manage');
  const input = z
    .object({
      id,
      version: z.number().int().positive(),
      reason: z.string().trim().min(1).max(500),
    })
    .parse(raw);
  const [clock] = await db()
    .select()
    .from(hrClockSession)
    .where(
      and(
        eq(hrClockSession.id, input.id),
        eq(hrClockSession.companyId, ctx.companyId)
      )
    );
  if (!clock || clock.endedAt || clock.version !== input.version)
    throw new HrError('Clock record changed. Refresh before retrying.', 409);
  await importLegacy(ctx, clock.personId, faceHttpSessionGuard(ctx));
  const attendanceStream = await stream(ctx, clock.personId);
  await atomic((q) => [
    permissionGuard(ctx),
    faceHttpSessionGuard(ctx),
    ...streamSteps(q, ctx, clock.personId, attendanceStream),
    q
      .update(hrAttendanceEventOutcome)
      .set({
        excluded: true,
        version: sql`${hrAttendanceEventOutcome.version}+1`,
        updatedAt: Date.now(),
        reasonCodesJson: sql`json_insert(${hrAttendanceEventOutcome.reasonCodesJson},'$[#]','clock_cancelled')`,
      })
      .where(
        and(
          eq(hrAttendanceEventOutcome.companyId, ctx.companyId),
          eq(hrAttendanceEventOutcome.clockSessionId, clock.id)
        )
      ),
    guard({
      table: hrClockSession,
      column: 'id',
      where: eq(hrClockSession.id, clock.id),
      require: and(
        isNull(hrClockSession.endedAt),
        eq(hrClockSession.version, input.version)
      )!,
      message: 'Clock record changed. Refresh before retrying.',
    }),
    q
      .update(hrClockSession)
      .set({
        endedAt: Date.now(),
        status: 'cancelled',
        version: clock.version + 1,
      })
      .where(eq(hrClockSession.id, clock.id)),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        personId: clock.personId,
        entityType: 'clock',
        entityId: clock.id,
        action: 'face.cancel_clock',
        sensitivity: 'attendance',
        before: { status: 'open' },
        after: { status: 'cancelled' },
        reason: input.reason,
      })
    ),
  ]);
  return { cancelled: true };
}

export async function faceCommand(
  ctx: HrContext,
  action: string,
  data: unknown
) {
  switch (action) {
    case 'session':
      return createSession(ctx, data);
    case 'enroll':
      return capture(ctx, 'enroll', data);
    case 'verify':
      return capture(ctx, 'verify', data);
    case 'review':
      return review(ctx, data);
    case 'withdraw':
      return withdraw(ctx, data);
    case 'attempt_review':
      return reviewAttempt(ctx, data);
    case 'cancel_clock':
      return cancelClock(ctx, data);
    default:
      throw new HrError('Unknown face action.');
  }
}
