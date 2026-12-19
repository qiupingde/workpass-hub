/** Contact-profile workflow. A trusted session is required by the HTTP adapter. */
import { createHash } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { phoneError, validContactPhone } from '@/lib/hr-contact-phone';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  hrAuditLog,
  hrCompany,
  hrMembership,
  hrPerson,
  hrRecord,
} from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import { hrOrganizationUnit } from '@/config/db/hr-org-schema';
import { hrProfileChange } from '@/config/db/hr-profile-change-schema';
import { session } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';
import { readTeamTranslations } from '@/lib/hr-team-translations';

import {
  assertCurrentContext,
  assertPermission,
  auditLogValues,
  HrError,
  permissionGuard,
} from '../core';
import {
  personOrganizationGuard,
  resolvePersonOrganization,
} from '../organization/facts';
import { profileDto, profileRow } from '../organization/shared';

const note = z.string().trim().min(1).max(500);
const key = z.string().min(8).max(120);
// An empty value explicitly removes an existing optional contact field.
const field = z.string().trim().max(250);
const patchSchema = z
  .object({
    phone: field.refine(validContactPhone, phoneError).optional(),
    homeCountryAddress: field.optional(),
    singaporeAddress: field.optional(),
    emergencyContactName: field.optional(),
    emergencyContactRelationship: field.optional(),
    emergencyContactPhone: field.refine(validContactPhone, phoneError).optional(),
  })
  .strict()
  .refine(
    (v) =>
      Object.keys(v).length > 0 &&
      Object.values(v).every((value) => value !== undefined),
    'Select at least one contact field.'
  );
const beforeSchema = z
  .object({
    phone: z.string().max(4000).optional(),
    homeCountryAddress: z.string().max(4000).optional(),
    singaporeAddress: z.string().max(4000).optional(),
    emergencyContactName: z.string().max(4000).optional(),
    emergencyContactRelationship: z.string().max(4000).optional(),
    emergencyContactPhone: z.string().max(4000).optional(),
  })
  .strict();
const personColumns: Record<keyof Patch, string> = {
  phone: 'p.phone',
  homeCountryAddress: 'p.home_country_address',
  singaporeAddress: 'p.singapore_address',
  emergencyContactName: 'p.emergency_contact_name',
  emergencyContactRelationship: 'p.emergency_contact_relationship',
  emergencyContactPhone: 'p.emergency_contact_phone',
};
const createSchema = z
  .object({
    expectedPersonId: z.string().min(1).max(100).optional(),
    personVersion: z.number().int().positive(),
    changes: patchSchema,
    reason: note,
    idempotencyKey: key,
  })
  .strict();
const reviewSchema = z
  .object({
    id: z.string().min(1).max(100),
    version: z.number().int().positive(),
    decision: z.enum(['approve', 'reject', 'cancel']),
    reason: note,
    idempotencyKey: key,
    snapshotFingerprint: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();
type Patch = z.infer<typeof patchSchema>;
const fingerprint = (action: string, data: unknown) =>
  createHash('sha256')
    .update(JSON.stringify([action, data]))
    .digest('hex');
function reviewSnapshot(row: typeof hrProfileChange.$inferSelect) {
  return fingerprint('profileChange.snapshot', [
    row.id,
    row.companyId,
    row.personId,
    row.applicantId,
    row.personVersion,
    row.version,
    row.beforeJson,
    row.changesJson,
    row.reason,
    row.createdAt,
  ]);
}

/** Only the HTTP adapter may supply this ID, from server-validated authentication. */
function sessionGuard(ctx: HrContext, sessionId?: string) {
  if (!sessionId) return false;
  return companyFact(
    ctx,
    sql`exists(select 1 from ${session} s where s.id=${sessionId} and s.user_id=${ctx.userId} and s.expires_at > unixepoch('now')*1000+999)`,
    'Please sign in.'
  );
}

async function previous(
  ctx: HrContext,
  action: string,
  requestKey: string,
  digest: string,
  sessionId?: string
) {
  const [value] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, requestKey)
      )
    );
  if (!value) return undefined;
  if (
    value.actorId !== ctx.userId ||
    value.action !== action ||
    value.fingerprint !== digest
  )
    throw new HrError(
      'Idempotency key already used for a different request.',
      409
    );
  if (action === 'profileChange.submit') {
    const result = JSON.parse(value.resultJson) as { id: string };
    const [request] = await db()
      .select({ id: hrProfileChange.id })
      .from(hrProfileChange)
      .where(
        and(
          eq(hrProfileChange.id, result.id),
          eq(hrProfileChange.companyId, ctx.companyId),
          eq(hrProfileChange.personId, ctx.personId ?? ''),
          eq(hrProfileChange.applicantId, ctx.userId)
        )
      );
    if (!request)
      throw new HrError('Profile change request is unavailable.', 409);
  }
  // Receipt recovery remains subject to current tenant and role authorization.
  await atomic(() => [permissionGuard(ctx), sessionGuard(ctx, sessionId)]);
  return JSON.parse(value.resultJson) as { id: string };
}
const receipt = (
  ctx: HrContext,
  action: string,
  requestKey: string,
  digest: string,
  id: string
) => ({
  id: getUuid(),
  companyId: ctx.companyId,
  actorId: ctx.userId,
  requestKey,
  action,
  fingerprint: digest,
  resultJson: JSON.stringify({ id }),
  createdAt: Date.now(),
});
function companyFact(
  ctx: HrContext,
  require: ReturnType<typeof sql>,
  message: string
) {
  return guard({
    table: hrCompany,
    column: 'id',
    where: eq(hrCompany.id, ctx.companyId),
    require,
    message,
  });
}
/** A missing receipt is unresolved: the original request may still arrive. */
export async function recoverOwnProfileChange(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  await current(ctx, 'self.read');
  if (!ctx.personId)
    throw new HrError('Your account is not linked to an employee.', 403);
  const input = z
    .object({
      operation: z.enum(['submit', 'cancel']),
      requestKey: z.string().uuid(),
    })
    .strict()
    .parse(raw);
  const action = `profileChange.${input.operation}`;
  const [record] = await db()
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
  let requestId: string | undefined;
  if (record) {
    try {
      requestId = z
        .object({ id: z.string().min(1).max(100) })
        .strict()
        .parse(JSON.parse(record.resultJson)).id;
    } catch {
      throw new HrError('Profile change receipt is unavailable.', 409);
    }
    const [owned] = await db()
      .select({ id: hrProfileChange.id })
      .from(hrProfileChange)
      .where(
        and(
          eq(hrProfileChange.id, requestId),
          eq(hrProfileChange.companyId, ctx.companyId),
          eq(hrProfileChange.personId, ctx.personId),
          eq(hrProfileChange.applicantId, ctx.userId)
        )
      )
      .limit(1);
    if (!owned) requestId = undefined;
  }
  await atomic(() => [
    permissionGuard(ctx),
    sessionGuard(ctx, sessionId),
    requestId &&
      record &&
      companyFact(
        ctx,
        sql`exists(select 1 from ${hrOperationReceipt} r join ${hrProfileChange} p on p.id=${requestId} and p.company_id=r.company_id where r.id=${record.id} and r.company_id=${ctx.companyId} and r.actor_id=${ctx.userId} and r.action=${action} and r.request_key=${input.requestKey} and r.result_json=${record.resultJson} and r.fingerprint=${record.fingerprint} and p.person_id=${ctx.personId} and p.applicant_id=${ctx.userId})`,
        'Profile change receipt changed. Reload and try again.'
      ),
  ]);
  return requestId
    ? { outcome: 'confirmed' as const, operation: input.operation, requestId }
    : { outcome: 'unresolved' as const };
}

async function current(ctx: HrContext, permission: string) {
  await assertCurrentContext(ctx);
  assertPermission(ctx, permission);
}

/** Return only the contact fields an employee may ask to change. */
export async function ownContactProfile(ctx: HrContext, sessionId?: string) {
  await current(ctx, 'self.read');
  if (!ctx.personId)
    throw new HrError('Your account is not linked to an employee.', 403);
  const [person] = await db()
    .select({
      personVersion: hrPerson.version,
      phone: hrPerson.phone,
      homeCountryAddress: hrPerson.homeCountryAddress,
      singaporeAddress: hrPerson.singaporeAddress,
      emergencyContactName: hrPerson.emergencyContactName,
      emergencyContactRelationship: hrPerson.emergencyContactRelationship,
      emergencyContactPhone: hrPerson.emergencyContactPhone,
      status: hrPerson.status,
    })
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, ctx.personId))
    );
  if (!person || person.status === 'inactive')
    throw new HrError('Employee profile is unavailable.', 409);
  await atomic(() => [
    permissionGuard(ctx),
    sessionGuard(ctx, sessionId),
    companyFact(
      ctx,
      sql`exists(select 1 from ${hrPerson} p where p.id=${ctx.personId} and p.company_id=${ctx.companyId} and p.version=${person.personVersion} and p.status<>'inactive')`,
      'Employee profile changed. Reload before requesting changes.'
    ),
  ]);
  const { status: _status, ...result } = person;
  return { companyId: ctx.companyId, personId: ctx.personId, ...result };
}

/** An employee sees only their own previous employment; HR notes stay private. */
export async function ownWorkHistory(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  await current(ctx, 'self.read');
  if (!ctx.personId)
    throw new HrError('Your account is not linked to an employee.', 403);
  const input = z
    .object({
      limit: z.number().int().min(1).max(50).default(25),
      cursor: z
        .object({
          createdAt: z.number().int().nonnegative(),
          id: z.string().min(1).max(100),
        })
        .strict()
        .optional(),
    })
    .strict()
    .parse(raw);
  const [person] = await db()
    .select({ version: hrPerson.version, status: hrPerson.status })
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, ctx.personId))
    );
  if (!person || person.status === 'inactive')
    throw new HrError('Employee profile is unavailable.', 409);
  const records = await db()
    .select({
      id: hrRecord.id,
      title: hrRecord.title,
      issuer: hrRecord.issuer,
      startOn: hrRecord.startOn,
      endOn: hrRecord.endOn,
      createdAt: hrRecord.createdAt,
    })
    .from(hrRecord)
    .where(
      and(
        eq(hrRecord.companyId, ctx.companyId),
        eq(hrRecord.personId, ctx.personId),
        eq(hrRecord.kind, 'work_history'),
        input.cursor
          ? sql`(${hrRecord.createdAt} < ${input.cursor.createdAt} or (${hrRecord.createdAt} = ${input.cursor.createdAt} and ${hrRecord.id} < ${input.cursor.id}))`
          : undefined
      )
    )
    .orderBy(sql`${hrRecord.createdAt} desc`, sql`${hrRecord.id} desc`)
    .limit(input.limit + 1);
  await atomic(() => [
    permissionGuard(ctx),
    sessionGuard(ctx, sessionId),
    companyFact(
      ctx,
      sql`exists(select 1 from ${hrPerson} p where p.id=${ctx.personId} and p.company_id=${ctx.companyId} and p.version=${person.version} and p.status<>'inactive')`,
      'Employee profile changed. Reload before requesting changes.'
    ),
  ]);
  const items = records.slice(0, input.limit);
  const last = items.at(-1);
  return {
    companyId: ctx.companyId,
    personId: ctx.personId,
    items,
    nextCursor:
      records.length > input.limit && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}

/** Current employee only. Return assigned labels, never the company directory. */
export async function ownOrganization(ctx: HrContext, sessionId?: string) {
  await current(ctx, 'self.read');
  if (!ctx.personId)
    throw new HrError('Your account is not linked to an employee.', 403);
  const facts = await resolvePersonOrganization(ctx, ctx.personId);
  const profile = profileDto(ctx.personId, await profileRow(ctx, ctx.personId));
  if (profile.version !== facts.version)
    throw new HrError(
      'Organization details changed. Refresh and try again.',
      409
    );
  const references = [
    ...(profile.departmentId
      ? [{ id: profile.departmentId, kind: 'department' }]
      : []),
    ...(profile.positionId
      ? [{ id: profile.positionId, kind: 'position' }]
      : []),
    ...profile.groupIds.map((id) => ({ id, kind: 'group' })),
  ];
  const ids = references.map((unit) => unit.id);
  const rows: Pick<
    typeof hrOrganizationUnit.$inferSelect,
    'id' | 'kind' | 'name' | 'nameTranslationsJson' | 'active'
  >[] = ids.length
    ? await db()
        .select({
          id: hrOrganizationUnit.id,
          kind: hrOrganizationUnit.kind,
          name: hrOrganizationUnit.name,
          nameTranslationsJson: hrOrganizationUnit.nameTranslationsJson,
          active: hrOrganizationUnit.active,
        })
        .from(hrOrganizationUnit)
        .where(
          and(
            eq(hrOrganizationUnit.companyId, ctx.companyId),
            inArray(hrOrganizationUnit.id, ids)
          )
        )
    : [];
  const units = references.map((reference) => {
    const snapshot = facts.unitSnapshots.find(
      (item) => item.id === reference.id
    );
    const row = rows.find(
      (item) => item.id === reference.id && item.kind === reference.kind
    );
    if (!row || !snapshot || snapshot.kind !== reference.kind)
      throw new HrError(
        'Organization details changed. Refresh and try again.',
        409
      );
    return {
      kind: reference.kind,
      name: row.name,
      nameTranslations: readTeamTranslations(row.nameTranslationsJson),
      active: row.active,
    };
  });
  await atomic(() => [
    permissionGuard(ctx),
    sessionGuard(ctx, sessionId),
    personOrganizationGuard(ctx, facts),
  ]);
  const view = (kind: string) =>
    units
      .filter((unit) => unit.kind === kind)
      .map(({ kind: _kind, ...unit }) => unit);
  return {
    companyId: ctx.companyId,
    personId: ctx.personId,
    department: view('department')[0] ?? null,
    position: view('position')[0] ?? null,
    groups: view('group'),
  };
}

export async function submitProfileChange(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  await current(ctx, 'self.read');
  if (!ctx.personId)
    throw new HrError('Your account is not linked to an employee.', 403);
  const data = createSchema.parse(raw),
    action = 'profileChange.submit',
    digest = fingerprint(action, data);
  if (data.expectedPersonId && data.expectedPersonId !== ctx.personId)
    throw new HrError(
      'Employee profile changed. Reload before requesting changes.',
      409
    );
  const prior = await previous(
    ctx,
    action,
    data.idempotencyKey,
    digest,
    sessionId
  );
  if (prior) return prior;
  // Old clients may only recover an already committed receipt. They cannot
  // create a request without proving which employee was shown on their form.
  if (!data.expectedPersonId)
    throw new HrError(
      'Employee profile changed. Reload before requesting changes.',
      409
    );
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, ctx.personId))
    );
  if (!person || person.status === 'inactive')
    throw new HrError('Employee profile is unavailable.', 409);
  if (person.version !== data.personVersion)
    throw new HrError(
      'Employee profile changed. Reload before requesting changes.',
      409
    );
  const before: Patch = {};
  for (const k of Object.keys(data.changes) as Array<keyof Patch>) {
    const value = data.changes[k];
    if (value === person[k])
      throw new HrError('Remove unchanged contact fields.', 400);
    before[k] = person[k];
  }
  const id = getUuid(),
    time = Date.now();
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      sessionGuard(ctx, sessionId),
      companyFact(
        ctx,
        sql`exists(select 1 from ${hrPerson} p where p.id=${person.id} and p.company_id=${ctx.companyId} and p.version=${person.version} and p.status<>'inactive')`,
        'Employee profile changed. Reload before requesting changes.'
      ),
      q.insert(hrProfileChange).values({
        id,
        companyId: ctx.companyId,
        personId: person.id,
        applicantId: ctx.userId,
        personVersion: person.version,
        beforeJson: JSON.stringify(before),
        changesJson: JSON.stringify(data.changes),
        reason: data.reason,
        status: 'pending',
        version: 1,
        createdAt: time,
      }),
      q
        .insert(hrOperationReceipt)
        .values(receipt(ctx, action, data.idempotencyKey, digest, id)),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: person.id,
          entityType: 'profileChange',
          entityId: id,
          action,
          before,
          after: data.changes,
          reason: data.reason,
          sensitivity: 'person',
        })
      ),
    ]);
  } catch (error) {
    const replay = await previous(
      ctx,
      action,
      data.idempotencyKey,
      digest,
      sessionId
    );
    if (replay) return replay;
    // Report a concurrent/present request as a conflict without exposing its
    // identifier. Revalidate authorization before returning sensitive state.
    await current(ctx, 'self.read');
    const [pending] = await db()
      .select({ id: hrProfileChange.id })
      .from(hrProfileChange)
      .where(
        and(
          eq(hrProfileChange.companyId, ctx.companyId),
          eq(hrProfileChange.personId, ctx.personId!),
          eq(hrProfileChange.status, 'pending')
        )
      );
    await atomic(() => [permissionGuard(ctx), sessionGuard(ctx, sessionId)]);
    if (pending)
      throw new HrError(
        'You already have a pending profile change request.',
        409
      );
    throw error;
  }
  return { id };
}

export async function reviewProfileChange(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const data = reviewSchema.parse(raw);
  await current(ctx, data.decision === 'cancel' ? 'self.read' : 'person.write');
  const [request] = await db()
    .select()
    .from(hrProfileChange)
    .where(
      and(
        eq(hrProfileChange.companyId, ctx.companyId),
        eq(hrProfileChange.id, data.id)
      )
    );
  if (!request) throw new HrError('Profile change request not found.', 404);
  if (data.decision === 'cancel') {
    if (ctx.userId !== request.applicantId || ctx.personId !== request.personId)
      throw new HrError('Only the applicant can cancel this request.', 403);
  } else if (
    ctx.userId === request.applicantId ||
    ctx.personId === request.personId
  )
    throw new HrError('An independent reviewer is required.', 403);
  const action = `profileChange.${data.decision}`,
    digest = fingerprint(action, data);
  const prior = await previous(
    ctx,
    action,
    data.idempotencyKey,
    digest,
    sessionId
  );
  if (prior) return prior;
  if (request.status !== 'pending' || request.version !== data.version)
    throw new HrError(
      'Profile change request changed. Reload before reviewing.',
      409
    );
  // Reject/cancel remains possible for damaged historical payloads; only
  // approval parses and applies the proposed fields.
  if (
    data.snapshotFingerprint &&
    data.snapshotFingerprint !== reviewSnapshot(request)
  )
    throw new HrError(
      'Profile change request changed. Reload before reviewing.',
      409
    );
  const changes =
    data.decision === 'approve'
      ? patchSchema.parse(JSON.parse(request.changesJson))
      : {};
  const before =
    data.decision === 'approve'
      ? beforeSchema.parse(JSON.parse(request.beforeJson))
      : {};
  const fields = Object.keys(changes) as Array<keyof Patch>;
  if (
    (data.decision === 'approve' &&
      fields.some((key) => !Object.hasOwn(before, key))) ||
    Object.keys(before).length !== fields.length
  )
    throw new HrError('Profile change evidence is incomplete.', 409);
  const originalValues = fields.map(
    (key) => sql`${sql.raw(personColumns[key])} = ${before[key]}`
  );
  const time = Date.now(),
    status =
      data.decision === 'approve'
        ? 'approved'
        : data.decision === 'reject'
          ? 'rejected'
          : 'cancelled';
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      sessionGuard(ctx, sessionId),
      companyFact(
        ctx,
        sql`exists(select 1 from ${hrProfileChange} r where r.id=${request.id} and r.company_id=${ctx.companyId} and r.person_id=${request.personId} and r.applicant_id=${request.applicantId} and r.status='pending' and r.version=${request.version} and r.changes_json=${request.changesJson} and r.before_json=${request.beforeJson} and r.person_version=${request.personVersion} and r.reason=${request.reason} and r.created_at=${request.createdAt})`,
        'Profile change request changed. Reload before reviewing.'
      ),
      data.decision === 'approve' &&
        companyFact(
          ctx,
          sql`exists(select 1 from ${hrPerson} p join ${hrMembership} m on m.company_id=p.company_id and m.person_id=p.id where p.id=${request.personId} and p.company_id=${ctx.companyId} and p.version=${request.personVersion} and p.status<>'inactive' and m.user_id=${request.applicantId} and m.active=1 and ${sql.join(originalValues, sql` and `)})`,
          'Employee profile or applicant access changed.'
        ),
      data.decision === 'approve' &&
        q
          .update(hrPerson)
          .set({
            ...changes,
            version: sql`${hrPerson.version}+1`,
            updatedAt: time,
          })
          .where(
            and(
              eq(hrPerson.id, request.personId),
              eq(hrPerson.companyId, ctx.companyId)
            )
          ),
      q
        .update(hrProfileChange)
        .set({
          status,
          reviewerId: ctx.userId,
          reviewReason: data.reason,
          decidedAt: time,
          version: sql`${hrProfileChange.version}+1`,
        })
        .where(
          and(
            eq(hrProfileChange.id, request.id),
            eq(hrProfileChange.companyId, ctx.companyId)
          )
        ),
      q
        .insert(hrOperationReceipt)
        .values(receipt(ctx, action, data.idempotencyKey, digest, request.id)),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: request.personId,
          entityType: 'profileChange',
          entityId: request.id,
          action,
          before: data.decision === 'approve' ? before : undefined,
          after: data.decision === 'approve' ? changes : { status },
          reason: data.reason,
          sensitivity: 'person',
        })
      ),
    ]);
  } catch (error) {
    const replay = await previous(
      ctx,
      action,
      data.idempotencyKey,
      digest,
      sessionId
    );
    if (replay) return replay;
    throw error;
  }
  return { id: request.id };
}

/** Employees see only their own requests; reviewers
 * require current person.write permission for pending or historical requests. */
export async function listProfileChanges(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const input = z
    .object({
      scope: z.enum(['mine', 'pending', 'all']),
      id: z.string().min(1).max(100).optional(),
      limit: z.number().int().min(1).max(50).default(25),
      cursor: z
        .object({
          createdAt: z.number().int().nonnegative(),
          id: z.string().min(1).max(100),
        })
        .strict()
        .optional(),
    })
    .strict()
    .refine((v) => !(v.id && v.cursor), 'A record lookup cannot use a cursor.')
    .parse(raw);
  await current(ctx, input.scope === 'mine' ? 'self.read' : 'person.write');
  if (input.scope === 'mine' && !ctx.personId)
    throw new HrError('Your account is not linked to an employee.', 403);
  const records = await db()
    .select({
      request: hrProfileChange,
      personName: hrPerson.fullName,
      personnelCode: hrPerson.personnelCode,
    })
    .from(hrProfileChange)
    .leftJoin(
      hrPerson,
      and(
        eq(hrPerson.id, hrProfileChange.personId),
        eq(hrPerson.companyId, hrProfileChange.companyId)
      )
    )
    .where(
      and(
        eq(hrProfileChange.companyId, ctx.companyId),
        input.id ? eq(hrProfileChange.id, input.id) : undefined,
        input.scope === 'mine'
          ? and(
              eq(hrProfileChange.personId, ctx.personId!),
              eq(hrProfileChange.applicantId, ctx.userId)
            )
          : input.scope === 'pending'
            ? eq(hrProfileChange.status, 'pending')
            : undefined,
        input.cursor
          ? sql`(${hrProfileChange.createdAt} < ${input.cursor.createdAt} or (${hrProfileChange.createdAt} = ${input.cursor.createdAt} and ${hrProfileChange.id} < ${input.cursor.id}))`
          : undefined
      )
    )
    .orderBy(
      sql`${hrProfileChange.createdAt} desc`,
      sql`${hrProfileChange.id} desc`
    )
    .limit(input.limit + 1);
  // Do not return sensitive snapshots after a membership/role change during the read.
  await atomic(() => [permissionGuard(ctx), sessionGuard(ctx, sessionId)]);
  const items = records
    .slice(0, input.limit)
    .map(
      ({
        request,
        personName,
        personnelCode,
      }: {
        request: typeof hrProfileChange.$inferSelect;
        personName: string | null;
        personnelCode: string | null;
      }) => ({
        ...request,
        personName,
        personnelCode,
        snapshotFingerprint: reviewSnapshot(request),
      })
    );
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      records.length > input.limit && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}
