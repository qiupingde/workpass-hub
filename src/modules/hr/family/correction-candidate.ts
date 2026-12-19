import { createHmac } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAuditLog, hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrFamilyCorrection,
  hrFamilyMember,
} from '@/config/db/hr-family-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { decryptSecret, encryptSecret, isEncryptedSecret } from '@/lib/crypto';
import { getUuid } from '@/lib/hash';

import {
  assertCurrentContext,
  assertPermission,
  auditLogValues,
  day,
  HrError,
  permissionGuard,
} from '../core';
import {
  decodeFamilyMember,
  familyCompanyGuard,
  familyEncryptionKey,
  familyPolicyGuard,
  familySessionGuard,
  requireFamilyEnabled,
} from './service';

const identifier = z.string().min(1).max(100);
const note = z.string().trim().min(1).max(500);
const fields = z
  .object({
    name: z.string().trim().min(1).max(120),
    relation: z.enum(['spouse', 'child', 'parent', 'other']),
    birthDate: day.nullable(),
  })
  .strict();
const submitSchema = z
  .object({
    memberId: identifier,
    memberVersion: z.number().int().positive(),
    proposed: fields,
    reason: note,
    idempotencyKey: z.string().min(8).max(120),
  })
  .strict();
const decisionSchema = z
  .object({
    id: identifier,
    version: z.number().int().positive(),
    decision: z.enum(['approve', 'reject', 'cancel']),
    reason: note,
    idempotencyKey: z.string().min(8).max(120),
    snapshotFingerprint: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict()
  .refine(
    (v) => v.decision === 'cancel' || !!v.snapshotFingerprint,
    'Review snapshot is required.'
  );
const changed = 'Family correction changed. Reload and try again.';
const proposalSchema = z
  .object({
    companyId: identifier,
    personId: identifier,
    memberId: identifier,
    requestId: identifier,
    proposed: fields,
    reason: note,
  })
  .strict();
const reviewSchema = z
  .object({
    companyId: identifier,
    personId: identifier,
    memberId: identifier,
    requestId: identifier,
    decision: z.enum(['approve', 'reject', 'cancel']),
    reason: note,
    reviewerId: identifier,
    decidedAt: z.number().int().nonnegative().safe(),
    requestVersion: z.number().int().positive(),
    evidenceDigest: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
const digest = (action: string, value: unknown) =>
  createHmac('sha256', 'family-correction:' + familyEncryptionKey())
    .update(JSON.stringify([action, value]))
    .digest('hex');
type Evidence = Pick<
  typeof hrFamilyCorrection.$inferSelect,
  | 'id'
  | 'companyId'
  | 'personId'
  | 'memberId'
  | 'memberVersion'
  | 'applicantId'
  | 'createdAt'
  | 'beforeCipher'
  | 'proposalCipher'
>;
const evidenceDigest = (r: Evidence) =>
  digest('family.correction.evidence', [
    r.id,
    r.companyId,
    r.personId,
    r.memberId,
    r.memberVersion,
    r.applicantId,
    r.createdAt,
    r.beforeCipher,
    r.proposalCipher,
  ]);
function reviewSnapshot(
  ctx: HrContext,
  row: typeof hrFamilyCorrection.$inferSelect,
  person: { version: number; name: string },
  member: typeof hrFamilyMember.$inferSelect,
  sessionId?: string
) {
  return digest('family.correction.review-snapshot', [
    ctx.companyId,
    ctx.userId,
    sessionId ?? '',
    row.id,
    row.personId,
    row.memberId,
    row.memberVersion,
    row.applicantId,
    row.status,
    row.version,
    row.createdAt,
    row.beforeCipher,
    row.proposalCipher,
    person.version,
    person.name,
    member.version,
    member.status,
    member.payloadCipher,
  ]);
}
async function encrypted(value: unknown) {
  const result = await encryptSecret(JSON.stringify(value));
  if (!isEncryptedSecret(result))
    throw new HrError('Family records are not configured.', 503);
  return result;
}
async function proposal(row: typeof hrFamilyCorrection.$inferSelect) {
  if (!isEncryptedSecret(row.proposalCipher))
    throw new HrError('Family correction is unavailable.', 409);
  let decoded: unknown;
  try {
    decoded = JSON.parse((await decryptSecret(row.proposalCipher)) || 'null');
  } catch {
    throw new HrError('Family correction is unavailable.', 409);
  }
  const parsed = proposalSchema.safeParse(decoded);
  if (
    !parsed.success ||
    parsed.data.companyId !== row.companyId ||
    parsed.data.personId !== row.personId ||
    parsed.data.memberId !== row.memberId ||
    parsed.data.requestId !== row.id
  )
    throw new HrError('Family correction is unavailable.', 409);
  return parsed.data;
}
async function reviewResult(
  row: Pick<
    typeof hrFamilyCorrection.$inferSelect,
    | 'id'
    | 'companyId'
    | 'personId'
    | 'memberId'
    | 'status'
    | 'reviewerId'
    | 'reviewCipher'
    | 'decidedAt'
    | 'memberVersion'
    | 'applicantId'
    | 'createdAt'
    | 'beforeCipher'
    | 'proposalCipher'
    | 'version'
  >
) {
  if (row.status === 'pending') return null;
  if (
    !row.reviewCipher ||
    !row.reviewerId ||
    row.decidedAt === null ||
    !isEncryptedSecret(row.reviewCipher)
  )
    throw new HrError('Family correction is unavailable.', 409);
  let decoded: unknown;
  try {
    decoded = JSON.parse((await decryptSecret(row.reviewCipher)) || 'null');
  } catch {
    throw new HrError('Family correction is unavailable.', 409);
  }
  const result = reviewSchema.safeParse(decoded);
  const expected =
    row.status === 'approved'
      ? 'approve'
      : row.status === 'rejected'
        ? 'reject'
        : row.status === 'cancelled'
          ? 'cancel'
          : null;
  if (
    !result.success ||
    result.data.companyId !== row.companyId ||
    result.data.personId !== row.personId ||
    result.data.memberId !== row.memberId ||
    result.data.requestId !== row.id ||
    result.data.reviewerId !== row.reviewerId ||
    result.data.decision !== expected ||
    result.data.decidedAt !== row.decidedAt ||
    result.data.requestVersion + 1 !== row.version ||
    result.data.evidenceDigest !== evidenceDigest(row)
  )
    throw new HrError('Family correction is unavailable.', 409);
  return {
    decision: result.data.decision,
    reason: result.data.reason,
    reviewerId: row.reviewerId,
    decidedAt: row.decidedAt,
  };
}
async function current(ctx: HrContext, mode: 'self' | 'review') {
  await assertCurrentContext(ctx);
  if (mode === 'self') {
    assertPermission(ctx, 'self.read');
    if (!ctx.personId)
      throw new HrError('Your account is not linked to an employee.', 403);
  } else {
    if (!['admin', 'hr'].includes(ctx.role))
      throw new HrError('Permission denied.', 403);
    assertPermission(ctx, 'family.read');
    assertPermission(ctx, 'family.write');
  }
}
async function person(ctx: HrContext, personId: string) {
  const [p] = await db()
    .select({
      id: hrPerson.id,
      version: hrPerson.version,
      status: hrPerson.status,
      name: hrPerson.fullName,
    })
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, personId))
    );
  if (!p || p.status === 'inactive')
    throw new HrError('Employee profile is unavailable.', 409);
  return p;
}
function personGuard(
  ctx: HrContext,
  p: { id: string; version: number; name: string }
) {
  return familyCompanyGuard(
    ctx,
    'uen',
    sql`exists(select 1 from ${hrPerson} p where p.company_id=${ctx.companyId} and p.id=${p.id} and p.version=${p.version} and p.full_name=${p.name} and p.status<>'inactive')`,
    changed
  );
}
async function receipt(
  ctx: HrContext,
  action: string,
  requestKey: string,
  fingerprint: string,
  sessionId?: string
) {
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, requestKey)
      )
    );
  if (!r) return undefined;
  if (
    r.actorId !== ctx.userId ||
    r.action !== action ||
    r.fingerprint !== fingerprint
  )
    throw new HrError(
      'Idempotency key already used for a different request.',
      409
    );
  const result = JSON.parse(r.resultJson) as { id: string; version: number };
  if (
    action === 'family.correction.submit' ||
    action === 'family.correction.cancel'
  ) {
    const [source] = await db()
      .select({ id: hrFamilyCorrection.id })
      .from(hrFamilyCorrection)
      .where(
        and(
          eq(hrFamilyCorrection.companyId, ctx.companyId),
          eq(hrFamilyCorrection.id, result.id),
          eq(hrFamilyCorrection.personId, ctx.personId ?? ''),
          eq(hrFamilyCorrection.applicantId, ctx.userId)
        )
      );
    if (!source) throw new HrError('Family correction is unavailable.', 409);
  }
  const state = await requireFamilyEnabled(ctx);
  await atomic(() => [
    permissionGuard(ctx),
    familySessionGuard(ctx, sessionId),
    familyPolicyGuard(ctx, state),
    (action === 'family.correction.submit' ||
      action === 'family.correction.cancel') &&
      familyCompanyGuard(
        ctx,
        'uen',
        sql`exists(select 1 from ${hrFamilyCorrection} r where r.id=${result.id} and r.company_id=${ctx.companyId} and r.person_id=${ctx.personId ?? ''} and r.applicant_id=${ctx.userId})`,
        changed
      ),
  ]);
  return result;
}
function receiptValues(
  ctx: HrContext,
  action: string,
  requestKey: string,
  fingerprint: string,
  result: { id: string; version: number }
) {
  return {
    id: getUuid(),
    companyId: ctx.companyId,
    actorId: ctx.userId,
    requestKey,
    action,
    fingerprint,
    resultJson: JSON.stringify(result),
    createdAt: Date.now(),
  };
}

/** Test candidate: an absent receipt is never evidence that an operation failed. */
export async function recoverFamilyCorrectionCandidate(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  await current(ctx, 'self');
  const input = z
    .object({
      operation: z.enum(['submit', 'cancel']),
      requestKey: z.string().uuid(),
    })
    .strict()
    .parse(raw);
  const state = await requireFamilyEnabled(ctx);
  const p = await person(ctx, ctx.personId!);
  const action = `family.correction.${input.operation}`;
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.actorId, ctx.userId),
        eq(hrOperationReceipt.action, action),
        eq(hrOperationReceipt.requestKey, input.requestKey)
      )
    )
    .limit(1);
  let result: { id: string; version: number } | undefined;
  if (r) {
    try {
      result = z
        .object({ id: identifier, version: z.number().int().positive() })
        .strict()
        .parse(JSON.parse(r.resultJson));
    } catch {
      throw new HrError('Family correction is unavailable.', 409);
    }
    if (
      (input.operation === 'submit' && result.version !== 1) ||
      (input.operation === 'cancel' && result.version < 2)
    )
      throw new HrError('Family correction is unavailable.', 409);
  }
  await atomic((q) => [
    permissionGuard(ctx),
    familySessionGuard(ctx, sessionId),
    familyPolicyGuard(ctx, state),
    personGuard(ctx, p),
    result &&
      r &&
      familyCompanyGuard(
        ctx,
        'uen',
        sql`exists(select 1 from ${hrOperationReceipt} o join ${hrFamilyCorrection} f on f.id=${result.id} and f.company_id=o.company_id where o.id=${r.id} and o.company_id=${ctx.companyId} and o.actor_id=${ctx.userId} and o.action=${action} and o.request_key=${input.requestKey} and o.result_json=${r.resultJson} and o.fingerprint=${r.fingerprint} and f.person_id=${p.id} and f.applicant_id=${ctx.userId})`,
        changed
      ),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        personId: p.id,
        entityType: 'family_correction',
        entityId: result?.id ?? p.id,
        action: 'family.correction.recovery',
        after: {
          operation: input.operation,
          outcome: result ? 'confirmed' : 'unresolved',
        },
        sensitivity: 'person',
      })
    ),
  ]);
  return result
    ? {
        outcome: 'confirmed' as const,
        operation: input.operation,
        requestId: result.id,
        version: result.version,
      }
    : { outcome: 'unresolved' as const };
}
/** Candidate only: the HTTP adapter is restricted to isolated tests. */
export async function submitFamilyCorrectionCandidate(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  await current(ctx, 'self');
  const input = submitSchema.parse(raw),
    { idempotencyKey, ...body } = input,
    action = 'family.correction.submit',
    fingerprint = digest(action, body);
  const previous = await receipt(
    ctx,
    action,
    idempotencyKey,
    fingerprint,
    sessionId
  );
  if (previous) return previous;
  const state = await requireFamilyEnabled(ctx),
    p = await person(ctx, ctx.personId!);
  const [member] = await db()
    .select()
    .from(hrFamilyMember)
    .where(
      and(
        eq(hrFamilyMember.companyId, ctx.companyId),
        eq(hrFamilyMember.personId, p.id),
        eq(hrFamilyMember.id, input.memberId)
      )
    );
  if (
    !member ||
    member.status !== 'active' ||
    member.version !== input.memberVersion
  )
    throw new HrError(changed, 409);
  const before = await decodeFamilyMember(member);
  if (
    before.name === input.proposed.name &&
    before.relation === input.proposed.relation &&
    before.birthDate === input.proposed.birthDate
  )
    throw new HrError('No family changes were selected.', 400);
  const id = getUuid(),
    now = Date.now(),
    result = { id, version: 1 };
  const cipher = await encrypted({
    companyId: ctx.companyId,
    personId: p.id,
    memberId: member.id,
    requestId: id,
    proposed: input.proposed,
    reason: input.reason,
  });
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      familySessionGuard(ctx, sessionId),
      familyPolicyGuard(ctx, state),
      personGuard(ctx, p),
      guard({
        table: hrCompany,
        column: 'timezone',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`not exists(select 1 from ${hrFamilyCorrection} r where r.company_id=${ctx.companyId} and r.member_id=${member.id} and r.status='pending')`,
        message: 'A family correction is already pending for this member.',
      }),
      guard({
        table: hrFamilyMember,
        column: 'payloadCipher',
        where: and(
          eq(hrFamilyMember.id, member.id),
          eq(hrFamilyMember.companyId, ctx.companyId)
        ),
        require: sql`${hrFamilyMember.personId}=${p.id} and ${hrFamilyMember.status}='active' and ${hrFamilyMember.version}=${member.version} and ${hrFamilyMember.payloadCipher}=${member.payloadCipher}`,
        message: changed,
      }),
      q.insert(hrFamilyCorrection).values({
        id,
        companyId: ctx.companyId,
        personId: p.id,
        memberId: member.id,
        memberVersion: member.version,
        beforeCipher: member.payloadCipher,
        proposalCipher: cipher,
        applicantId: ctx.userId,
        createdAt: now,
      }),
      q
        .insert(hrOperationReceipt)
        .values(
          receiptValues(ctx, action, idempotencyKey, fingerprint, result)
        ),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: p.id,
          entityType: 'family_correction',
          entityId: id,
          action,
          after: { status: 'pending', version: 1 },
          sensitivity: 'person',
        })
      ),
    ]);
  } catch (e) {
    const recovered = await receipt(
      ctx,
      action,
      idempotencyKey,
      fingerprint,
      sessionId
    );
    if (recovered) return recovered;
    throw e;
  }
  return result;
}
/** Internal queues contain identifiers only; decrypted details require a separate authorized read. */
export async function listFamilyCorrectionsCandidate(
  ctx: HrContext,
  raw: unknown,
  mode: 'self' | 'review',
  sessionId?: string
) {
  z.enum(['self', 'review']).parse(mode);
  await current(ctx, mode);
  const input = z
    .object({
      limit: z.number().int().min(1).max(25).default(20),
      status: z.enum(['pending', 'closed']).default('pending'),
      cursor: z
        .object({
          createdAt: z.number().int().nonnegative().safe(),
          id: identifier,
        })
        .strict()
        .optional(),
    })
    .strict()
    .parse(raw);
  const state = await requireFamilyEnabled(ctx);
  const scope =
    mode === 'self'
      ? and(
          eq(hrFamilyCorrection.personId, ctx.personId!),
          eq(hrFamilyCorrection.applicantId, ctx.userId)
        )
      : and(
          sql`${hrFamilyCorrection.applicantId}<>${ctx.userId}`,
          ctx.personId
            ? sql`${hrFamilyCorrection.personId}<>${ctx.personId}`
            : undefined
        );
  const rows: Array<{
    id: string;
    companyId: string;
    personId: string;
    memberId: string;
    memberVersion: number;
    applicantId: string;
    beforeCipher: string;
    proposalCipher: string;
    status: string;
    version: number;
    createdAt: number;
    decidedAt: number | null;
    reviewerId: string | null;
    reviewCipher: string | null;
  }> = await db()
    .select({
      id: hrFamilyCorrection.id,
      companyId: hrFamilyCorrection.companyId,
      personId: hrFamilyCorrection.personId,
      memberId: hrFamilyCorrection.memberId,
      memberVersion: hrFamilyCorrection.memberVersion,
      applicantId: hrFamilyCorrection.applicantId,
      beforeCipher: hrFamilyCorrection.beforeCipher,
      proposalCipher: hrFamilyCorrection.proposalCipher,
      status: hrFamilyCorrection.status,
      version: hrFamilyCorrection.version,
      createdAt: hrFamilyCorrection.createdAt,
      decidedAt: hrFamilyCorrection.decidedAt,
      reviewerId: hrFamilyCorrection.reviewerId,
      reviewCipher: hrFamilyCorrection.reviewCipher,
    })
    .from(hrFamilyCorrection)
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.companyId, hrFamilyCorrection.companyId),
        eq(hrPerson.id, hrFamilyCorrection.personId)
      )
    )
    .where(
      and(
        eq(hrFamilyCorrection.companyId, ctx.companyId),
        input.status === 'pending'
          ? eq(hrFamilyCorrection.status, 'pending')
          : inArray(hrFamilyCorrection.status, [
              'approved',
              'rejected',
              'cancelled',
            ]),
        sql`${hrPerson.status}<>'inactive'`,
        scope,
        input.cursor
          ? sql`(${hrFamilyCorrection.createdAt}<${input.cursor.createdAt} or (${hrFamilyCorrection.createdAt}=${input.cursor.createdAt} and ${hrFamilyCorrection.id}<${input.cursor.id}))`
          : undefined
      )
    )
    .orderBy(
      sql`${hrFamilyCorrection.createdAt} desc`,
      sql`${hrFamilyCorrection.id} desc`
    )
    .limit(input.limit + 1);
  const selected = rows.slice(0, input.limit);
  await Promise.all(selected.map(reviewResult));
  const snapshots = JSON.stringify(selected);
  await atomic((q) => [
    permissionGuard(ctx),
    familySessionGuard(ctx, sessionId),
    familyPolicyGuard(ctx, state),
    familyCompanyGuard(
      ctx,
      'name',
      sql`not exists(select 1 from json_each(${snapshots}) j left join ${hrFamilyCorrection} r on r.id=json_extract(j.value,'$.id') and r.company_id=${ctx.companyId} and r.person_id=json_extract(j.value,'$.personId') and r.member_id=json_extract(j.value,'$.memberId') and r.member_version=json_extract(j.value,'$.memberVersion') and r.applicant_id=json_extract(j.value,'$.applicantId') and r.before_cipher=json_extract(j.value,'$.beforeCipher') and r.proposal_cipher=json_extract(j.value,'$.proposalCipher') and r.version=json_extract(j.value,'$.version') and r.created_at=json_extract(j.value,'$.createdAt') and r.status=json_extract(j.value,'$.status') and r.decided_at is json_extract(j.value,'$.decidedAt') and r.reviewer_id is json_extract(j.value,'$.reviewerId') and r.review_cipher is json_extract(j.value,'$.reviewCipher') left join ${hrPerson} p on p.id=r.person_id and p.company_id=r.company_id and p.status<>'inactive' where r.id is null or p.id is null)`,
      changed
    ),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        entityType: 'family_correction',
        entityId: ctx.companyId,
        action: 'family.correction.list',
        after: { mode, status: input.status, count: selected.length },
        sensitivity: 'person',
      })
    ),
  ]);
  const last = selected.at(-1);
  return {
    items: selected.map(
      ({
        applicantId: _applicantId,
        memberVersion: _memberVersion,
        beforeCipher: _beforeCipher,
        proposalCipher: _proposalCipher,
        reviewCipher: _reviewCipher,
        reviewerId: _reviewerId,
        ...item
      }) => item
    ),
    nextCursor:
      rows.length > input.limit && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}
/** Internal detail read; the returned review token is tied to this reviewer and session. */
export async function readFamilyCorrectionCandidate(
  ctx: HrContext,
  raw: unknown,
  mode: 'self' | 'review',
  sessionId?: string
) {
  z.enum(['self', 'review']).parse(mode);
  await current(ctx, mode);
  const { id } = z.object({ id: identifier }).strict().parse(raw);
  const state = await requireFamilyEnabled(ctx);
  const [r] = await db()
    .select()
    .from(hrFamilyCorrection)
    .where(
      and(
        eq(hrFamilyCorrection.companyId, ctx.companyId),
        eq(hrFamilyCorrection.id, id)
      )
    );
  if (
    !r ||
    !['pending', 'approved', 'rejected', 'cancelled'].includes(r.status)
  )
    throw new HrError('Family correction is unavailable.', 404);
  if (
    mode === 'self'
      ? r.applicantId !== ctx.userId || r.personId !== ctx.personId
      : r.applicantId === ctx.userId || r.personId === ctx.personId
  )
    throw new HrError('Permission denied.', 403);
  const p = await person(ctx, r.personId);
  const [member] = await db()
    .select()
    .from(hrFamilyMember)
    .where(
      and(
        eq(hrFamilyMember.companyId, ctx.companyId),
        eq(hrFamilyMember.personId, p.id),
        eq(hrFamilyMember.id, r.memberId)
      )
    );
  if (!member) throw new HrError('Family correction is unavailable.', 409);
  const proposed = await proposal(r);
  const review = await reviewResult(r);
  const before = await decodeFamilyMember({
    ...member,
    version: r.memberVersion,
    payloadCipher: r.beforeCipher,
  });
  const stale =
    member.status !== 'active' ||
    member.version !== r.memberVersion ||
    member.payloadCipher !== r.beforeCipher;
  await atomic((q) => [
    permissionGuard(ctx),
    familySessionGuard(ctx, sessionId),
    familyPolicyGuard(ctx, state),
    personGuard(ctx, p),
    familyCompanyGuard(
      ctx,
      'name',
      sql`exists(select 1 from ${hrFamilyCorrection} r join ${hrFamilyMember} f on f.id=r.member_id and f.company_id=r.company_id and f.person_id=r.person_id where r.id=${r.id} and r.company_id=${ctx.companyId} and r.person_id=${p.id} and r.member_id=${r.memberId} and r.member_version=${r.memberVersion} and r.applicant_id=${r.applicantId} and r.status=${r.status} and r.version=${r.version} and r.created_at=${r.createdAt} and r.reviewer_id is ${r.reviewerId} and r.review_cipher is ${r.reviewCipher} and r.decided_at is ${r.decidedAt} and r.before_cipher=${r.beforeCipher} and r.proposal_cipher=${r.proposalCipher} and f.version=${member.version} and f.status=${member.status} and f.payload_cipher=${member.payloadCipher})`,
      changed
    ),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        personId: p.id,
        entityType: 'family_correction',
        entityId: r.id,
        action: 'family.correction.read',
        after: { mode, version: r.version },
        sensitivity: 'person',
      })
    ),
  ]);
  return {
    id: r.id,
    companyId: ctx.companyId,
    personId: p.id,
    memberId: r.memberId,
    version: r.version,
    status: r.status,
    createdAt: r.createdAt,
    before: {
      name: before.name,
      relation: before.relation,
      birthDate: before.birthDate,
    },
    proposed: proposed.proposed,
    reason: proposed.reason,
    stale: r.status === 'pending' ? stale : null,
    review,
    personName: mode === 'review' ? p.name : undefined,
    snapshotFingerprint:
      mode === 'review' && r.status === 'pending'
        ? reviewSnapshot(ctx, r, p, member, sessionId)
        : undefined,
  };
}
export async function decideFamilyCorrectionCandidate(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const input = decisionSchema.parse(raw);
  await current(ctx, input.decision === 'cancel' ? 'self' : 'review');
  const { idempotencyKey, ...body } = input,
    action = 'family.correction.' + input.decision,
    fingerprint = digest(action, body);
  const previous = await receipt(
    ctx,
    action,
    idempotencyKey,
    fingerprint,
    sessionId
  );
  if (previous) return previous;
  const state = await requireFamilyEnabled(ctx);
  const [r] = await db()
    .select()
    .from(hrFamilyCorrection)
    .where(
      and(
        eq(hrFamilyCorrection.companyId, ctx.companyId),
        eq(hrFamilyCorrection.id, input.id)
      )
    );
  if (!r || r.status !== 'pending' || r.version !== input.version)
    throw new HrError(changed, 409);
  if (
    input.decision === 'cancel'
      ? r.applicantId !== ctx.userId || r.personId !== ctx.personId
      : r.applicantId === ctx.userId || r.personId === ctx.personId
  )
    throw new HrError('Permission denied.', 403);
  const p = await person(ctx, r.personId);
  const data = input.decision === 'cancel' ? null : await proposal(r);
  const [member] = await db()
    .select()
    .from(hrFamilyMember)
    .where(
      and(
        eq(hrFamilyMember.companyId, ctx.companyId),
        eq(hrFamilyMember.personId, p.id),
        eq(hrFamilyMember.id, r.memberId)
      )
    );
  if (
    input.decision !== 'cancel' &&
    (!member ||
      input.snapshotFingerprint !==
        reviewSnapshot(ctx, r, p, member, sessionId))
  )
    throw new HrError(changed, 409);
  if (
    input.decision === 'approve' &&
    (!member ||
      member.status !== 'active' ||
      member.version !== r.memberVersion ||
      member.payloadCipher !== r.beforeCipher)
  )
    throw new HrError(changed, 409);
  if (input.decision === 'approve') await decodeFamilyMember(member!);
  const newCipher =
    input.decision === 'approve'
      ? await encrypted({
          companyId: ctx.companyId,
          personId: p.id,
          id: r.memberId,
          data: data!.proposed,
        })
      : null;
  const now = Date.now();
  const reviewCipher = await encrypted({
    companyId: ctx.companyId,
    personId: p.id,
    memberId: r.memberId,
    requestId: r.id,
    decision: input.decision,
    reason: input.reason,
    reviewerId: ctx.userId,
    decidedAt: now,
    requestVersion: r.version,
    evidenceDigest: evidenceDigest(r),
  });
  const status =
      input.decision === 'approve'
        ? 'approved'
        : input.decision === 'reject'
          ? 'rejected'
          : 'cancelled',
    result = { id: r.id, version: r.version + 1 };
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      familySessionGuard(ctx, sessionId),
      familyPolicyGuard(ctx, state),
      personGuard(ctx, p),
      input.decision !== 'cancel' &&
        guard({
          table: hrFamilyMember,
          column: 'payloadCipher',
          where: and(
            eq(hrFamilyMember.companyId, ctx.companyId),
            eq(hrFamilyMember.id, member!.id)
          ),
          require: sql`${hrFamilyMember.personId}=${p.id} and ${hrFamilyMember.status}=${member!.status} and ${hrFamilyMember.version}=${member!.version} and ${hrFamilyMember.payloadCipher}=${member!.payloadCipher}`,
          message: changed,
        }),
      guard({
        table: hrFamilyCorrection,
        column: 'proposalCipher',
        where: and(
          eq(hrFamilyCorrection.companyId, ctx.companyId),
          eq(hrFamilyCorrection.id, r.id)
        ),
        require: sql`${hrFamilyCorrection.personId}=${p.id} and ${hrFamilyCorrection.memberId}=${r.memberId} and ${hrFamilyCorrection.memberVersion}=${r.memberVersion} and ${hrFamilyCorrection.status}='pending' and ${hrFamilyCorrection.version}=${r.version} and ${hrFamilyCorrection.createdAt}=${r.createdAt} and ${hrFamilyCorrection.applicantId}=${r.applicantId} and ${hrFamilyCorrection.beforeCipher}=${r.beforeCipher} and ${hrFamilyCorrection.proposalCipher}=${r.proposalCipher}`,
        message: changed,
      }),
      input.decision === 'approve' &&
        q
          .update(hrFamilyMember)
          .set({
            payloadCipher: newCipher!,
            version: member!.version + 1,
            updatedAt: now,
          })
          .where(
            and(
              eq(hrFamilyMember.companyId, ctx.companyId),
              eq(hrFamilyMember.id, r.memberId)
            )
          ),
      q
        .update(hrFamilyCorrection)
        .set({
          status,
          version: r.version + 1,
          reviewerId: ctx.userId,
          reviewCipher,
          decidedAt: now,
        })
        .where(
          and(
            eq(hrFamilyCorrection.companyId, ctx.companyId),
            eq(hrFamilyCorrection.id, r.id)
          )
        ),
      q
        .insert(hrOperationReceipt)
        .values(
          receiptValues(ctx, action, idempotencyKey, fingerprint, result)
        ),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: p.id,
          entityType: 'family_correction',
          entityId: r.id,
          action,
          after: { status, version: r.version + 1 },
          sensitivity: 'person',
        })
      ),
    ]);
  } catch (e) {
    const recovered = await receipt(
      ctx,
      action,
      idempotencyKey,
      fingerprint,
      sessionId
    );
    if (recovered) return recovered;
    throw e;
  }
  return result;
}
