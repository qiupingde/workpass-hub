import { createHmac } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAuditLog, hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import { hrFamilyMember, hrFamilyPolicy } from '@/config/db/hr-family-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import { session } from '@/config/db/schema';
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
  requirePerson,
  versionGuard,
} from '../core';

const relation = z.enum(['spouse', 'child', 'parent', 'other']);
const payload = z
  .object({
    name: z.string().trim().min(1).max(120),
    relation,
    birthDate: day.nullable().default(null),
  })
  .strict();
const inputSave = payload
  .extend({
    personId: z.string().min(1).max(100),
    id: z.string().min(1).max(100).optional(),
    version: z.number().int().positive().optional(),
    idempotencyKey: z.string().min(8).max(120),
  })
  .strict()
  .refine((v) => !!v.id === !!v.version, 'Record version is required.');
const inputArchive = z
  .object({
    personId: z.string().min(1).max(100),
    id: z.string().min(1).max(100),
    version: z.number().int().positive(),
    idempotencyKey: z.string().min(8).max(120),
  })
  .strict();
const key = () => {
  const value = process.env.CONFIG_ENCRYPTION_KEY || '';
  if (value.length < 32)
    throw new HrError('Family records are not configured.', 503);
  return value;
};
async function current(
  ctx: HrContext,
  permission: 'family.read' | 'family.write'
) {
  await assertCurrentContext(ctx);
  if (!['admin', 'hr'].includes(ctx.role))
    throw new HrError('Permission denied.', 403);
  assertPermission(ctx, permission);
}
function companyGuard(
  ctx: HrContext,
  column: 'name' | 'uen' | 'cpfNumber',
  require: ReturnType<typeof sql>,
  message: string
) {
  return guard({
    table: hrCompany,
    column,
    where: eq(hrCompany.id, ctx.companyId),
    require,
    message,
  });
}
function sessionGuard(ctx: HrContext, sessionId?: string) {
  return sessionId
    ? companyGuard(
        ctx,
        'cpfNumber',
        sql`exists(select 1 from ${session} s where s.id=${sessionId} and s.user_id=${ctx.userId} and s.expires_at>unixepoch('now')*1000+999)`,
        'Please sign in.'
      )
    : false;
}
async function policy(ctx: HrContext) {
  const [row] = await db()
    .select()
    .from(hrFamilyPolicy)
    .where(eq(hrFamilyPolicy.companyId, ctx.companyId));
  return row
    ? { enabled: row.enabled, version: row.version }
    : { enabled: false, version: 0 };
}
function policyGuard(
  ctx: HrContext,
  expected: { enabled: boolean; version: number }
) {
  return companyGuard(
    ctx,
    'name',
    expected.version === 0
      ? sql`not exists(select 1 from ${hrFamilyPolicy} where ${hrFamilyPolicy.companyId}=${ctx.companyId})`
      : sql`exists(select 1 from ${hrFamilyPolicy} where ${hrFamilyPolicy.companyId}=${ctx.companyId} and ${hrFamilyPolicy.version}=${expected.version} and ${hrFamilyPolicy.enabled}=${expected.enabled ? 1 : 0})`,
    'Family settings changed. Reload and try again.'
  );
}
export async function getFamilyPolicy(ctx: HrContext, sessionId?: string) {
  await current(ctx, 'family.read');
  const state = await policy(ctx);
  await atomic(() => [
    permissionGuard(ctx),
    sessionGuard(ctx, sessionId),
    policyGuard(ctx, state),
  ]);
  return { ...state, canConfigure: ctx.role === 'admin' };
}
export async function saveFamilyPolicy(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  await current(ctx, 'family.write');
  if (ctx.role !== 'admin')
    throw new HrError('Only administrators can change family settings.', 403);
  const input = z
    .object({ enabled: z.boolean(), version: z.number().int().nonnegative() })
    .strict()
    .parse(raw);
  const before = await policy(ctx);
  if (before.version !== input.version)
    throw new HrError('Family settings changed. Reload and try again.', 409);
  if (input.enabled) key();
  const now = Date.now();
  await atomic((q) => [
    permissionGuard(ctx),
    sessionGuard(ctx, sessionId),
    policyGuard(ctx, before),
    before.version === 0
      ? q.insert(hrFamilyPolicy).values({
          companyId: ctx.companyId,
          enabled: input.enabled,
          version: 1,
          updatedBy: ctx.userId,
          updatedAt: now,
        })
      : q
          .update(hrFamilyPolicy)
          .set({
            enabled: input.enabled,
            version: before.version + 1,
            updatedBy: ctx.userId,
            updatedAt: now,
          })
          .where(eq(hrFamilyPolicy.companyId, ctx.companyId)),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        entityType: 'family_policy',
        entityId: ctx.companyId,
        action: 'family.policy.save',
        before,
        after: { enabled: input.enabled, version: before.version + 1 },
        sensitivity: 'person',
      })
    ),
  ]);
  return { enabled: input.enabled, version: before.version + 1 };
}
async function enabled(ctx: HrContext) {
  const state = await policy(ctx);
  if (!state.enabled)
    throw new HrError('Family records are disabled for this company.', 403);
  key();
  return state;
}
async function decode(row: typeof hrFamilyMember.$inferSelect) {
  if (!isEncryptedSecret(row.payloadCipher))
    throw new HrError('Family record is unavailable.', 503);
  const text = await decryptSecret(row.payloadCipher);
  try {
    const data = z
      .object({
        companyId: z.literal(row.companyId),
        personId: z.literal(row.personId),
        id: z.literal(row.id),
        data: payload,
      })
      .strict()
      .parse(JSON.parse(text || ''));
    return {
      id: row.id,
      personId: row.personId,
      version: row.version,
      ...data.data,
    };
  } catch {
    throw new HrError('Family record is unavailable.', 503);
  }
}
// Shared only with the isolated family-correction workflow; never exposed to clients.
export {
  companyGuard as familyCompanyGuard,
  decode as decodeFamilyMember,
  enabled as requireFamilyEnabled,
  key as familyEncryptionKey,
  policyGuard as familyPolicyGuard,
  sessionGuard as familySessionGuard,
};
export async function listFamilyMembers(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  await current(ctx, 'family.read');
  const input = z
    .object({
      personId: z.string().min(1).max(100),
      status: z.enum(['active', 'archived']).default('active'),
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
  if (input.status === 'archived') assertPermission(ctx, 'family.write');
  const state = await enabled(ctx);
  const person = await requirePerson(ctx, input.personId);
  const rows: Array<typeof hrFamilyMember.$inferSelect> = await db()
    .select()
    .from(hrFamilyMember)
    .where(
      and(
        eq(hrFamilyMember.companyId, ctx.companyId),
        eq(hrFamilyMember.personId, person.id),
        eq(hrFamilyMember.status, input.status),
        input.cursor
          ? sql`(${hrFamilyMember.createdAt}<${input.cursor.createdAt} or (${hrFamilyMember.createdAt}=${input.cursor.createdAt} and ${hrFamilyMember.id}<${input.cursor.id}))`
          : undefined
      )
    )
    .orderBy(
      sql`${hrFamilyMember.createdAt} desc`,
      sql`${hrFamilyMember.id} desc`
    )
    .limit(input.limit + 1);
  const selected = rows.slice(0, input.limit);
  const items = await Promise.all(selected.map(decode));
  const snapshots = JSON.stringify(
    selected.map((v) => ({
      id: v.id,
      version: v.version,
      cipher: v.payloadCipher,
    }))
  );
  await atomic((q) => [
    permissionGuard(ctx),
    sessionGuard(ctx, sessionId),
    policyGuard(ctx, state),
    versionGuard(ctx, hrPerson, person),
    companyGuard(
      ctx,
      'uen',
      sql`not exists(select 1 from json_each(${snapshots}) j left join ${hrFamilyMember} f on f.id=json_extract(j.value,'$.id') and f.company_id=${ctx.companyId} and f.person_id=${person.id} and f.status=${input.status} and f.version=json_extract(j.value,'$.version') and f.payload_cipher=json_extract(j.value,'$.cipher') where f.id is null)`,
      'Family records changed. Reload and try again.'
    ),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        personId: person.id,
        entityType: 'family_member',
        entityId: person.id,
        action: 'family.list',
        after: { count: items.length, status: input.status },
        sensitivity: 'person',
      })
    ),
  ]);
  const last = selected.at(-1);
  return {
    items,
    nextCursor:
      rows.length > input.limit && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}

/** Employee self-service is bound to the current membership, never a supplied person ID. */
export async function ownFamilyMembers(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  await assertCurrentContext(ctx);
  assertPermission(ctx, 'self.read');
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
  const state = await policy(ctx);
  const [person] = await db()
    .select({ version: hrPerson.version, status: hrPerson.status })
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, ctx.personId))
    );
  if (!person || person.status === 'inactive')
    throw new HrError('Employee profile is unavailable.', 409);
  if (state.enabled) key();
  const rows: Array<typeof hrFamilyMember.$inferSelect> = state.enabled
    ? await db()
        .select()
        .from(hrFamilyMember)
        .where(
          and(
            eq(hrFamilyMember.companyId, ctx.companyId),
            eq(hrFamilyMember.personId, ctx.personId),
            eq(hrFamilyMember.status, 'active'),
            input.cursor
              ? sql`(${hrFamilyMember.createdAt}<${input.cursor.createdAt} or (${hrFamilyMember.createdAt}=${input.cursor.createdAt} and ${hrFamilyMember.id}<${input.cursor.id}))`
              : undefined
          )
        )
        .orderBy(
          sql`${hrFamilyMember.createdAt} desc`,
          sql`${hrFamilyMember.id} desc`
        )
        .limit(input.limit + 1)
    : [];
  const selected = rows.slice(0, input.limit);
  const items = await Promise.all(
    selected.map(async (row) => ({
      ...(await decode(row)),
      createdAt: row.createdAt,
    }))
  );
  const snapshots = JSON.stringify(
    selected.map((v) => ({
      id: v.id,
      version: v.version,
      cipher: v.payloadCipher,
    }))
  );
  await atomic((q) => [
    permissionGuard(ctx),
    sessionGuard(ctx, sessionId),
    policyGuard(ctx, state),
    companyGuard(
      ctx,
      'uen',
      sql`exists(select 1 from ${hrPerson} p where p.company_id=${ctx.companyId} and p.id=${ctx.personId} and p.version=${person.version} and p.status<>'inactive') and not exists(select 1 from json_each(${snapshots}) j left join ${hrFamilyMember} f on f.id=json_extract(j.value,'$.id') and f.company_id=${ctx.companyId} and f.person_id=${ctx.personId} and f.status='active' and f.version=json_extract(j.value,'$.version') and f.payload_cipher=json_extract(j.value,'$.cipher') where f.id is null)`,
      'Family records changed. Reload and try again.'
    ),
    ...(state.enabled
      ? [
          q.insert(hrAuditLog).values(
            auditLogValues(ctx, {
              personId: ctx.personId,
              entityType: 'family_member',
              entityId: ctx.personId!,
              action: 'family.self.list',
              after: { count: items.length },
              sensitivity: 'person',
            })
          ),
        ]
      : []),
  ]);
  const last = selected.at(-1);
  return {
    companyId: ctx.companyId,
    personId: ctx.personId,
    enabled: state.enabled,
    items,
    nextCursor:
      rows.length > input.limit && last
        ? { createdAt: last.createdAt, id: last.id }
        : null,
  };
}
async function existingReceipt(
  ctx: HrContext,
  action: string,
  requestKey: string,
  fingerprint: string,
  sessionId?: string
) {
  const [row] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, requestKey)
      )
    );
  if (!row) return undefined;
  if (
    row.actorId !== ctx.userId ||
    row.action !== action ||
    row.fingerprint !== fingerprint
  )
    throw new HrError(
      'Idempotency key already used for a different request.',
      409
    );
  const state = await enabled(ctx);
  await atomic(() => [
    permissionGuard(ctx),
    sessionGuard(ctx, sessionId),
    policyGuard(ctx, state),
  ]);
  return JSON.parse(row.resultJson) as { id: string; version: number };
}
export async function changeFamilyMember(
  ctx: HrContext,
  action: 'save' | 'archive' | 'restore',
  raw: unknown,
  sessionId?: string
) {
  await current(ctx, 'family.write');
  assertPermission(ctx, 'family.read');
  const input =
    action === 'save' ? inputSave.parse(raw) : inputArchive.parse(raw);
  const { idempotencyKey, ...data } = input;
  const fingerprint = createHmac('sha256', 'family-operation:' + key())
    .update(JSON.stringify([action, data]))
    .digest('hex');
  const previous = await existingReceipt(
    ctx,
    'family.' + action,
    idempotencyKey,
    fingerprint,
    sessionId
  );
  if (previous) return previous;
  const state = await enabled(ctx);
  const person = await requirePerson(ctx, input.personId);
  const [old] = input.id
    ? await db()
        .select()
        .from(hrFamilyMember)
        .where(
          and(
            eq(hrFamilyMember.id, input.id),
            eq(hrFamilyMember.companyId, ctx.companyId),
            eq(hrFamilyMember.personId, person.id)
          )
        )
    : [];
  if (
    input.id &&
    (!old ||
      old.status !== (action === 'restore' ? 'archived' : 'active') ||
      old.version !== input.version)
  )
    throw new HrError('Family record changed. Reload and try again.', 409);
  if (old) await decode(old); // Do not silently overwrite or archive corrupted sensitive data.
  const id = old?.id ?? getUuid(),
    version = (old?.version ?? 0) + 1,
    timestamp = Date.now();
  let cipher = old?.payloadCipher ?? '';
  if (action === 'save') {
    const p = input as z.infer<typeof inputSave>;
    cipher = await encryptSecret(
      JSON.stringify({
        companyId: ctx.companyId,
        personId: person.id,
        id,
        data: { name: p.name, relation: p.relation, birthDate: p.birthDate },
      })
    );
    if (!isEncryptedSecret(cipher))
      throw new HrError('Family records are not configured.', 503);
  }
  const result = { id, version };
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      sessionGuard(ctx, sessionId),
      policyGuard(ctx, state),
      versionGuard(ctx, hrPerson, person),
      old &&
        guard({
          table: hrFamilyMember,
          column: 'payloadCipher',
          where: and(
            eq(hrFamilyMember.id, id),
            eq(hrFamilyMember.companyId, ctx.companyId)
          ),
          require: sql`${hrFamilyMember.personId}=${person.id} and ${hrFamilyMember.version}=${old.version} and ${hrFamilyMember.status}=${action === 'restore' ? 'archived' : 'active'} and ${hrFamilyMember.payloadCipher}=${old.payloadCipher}`,
          message: 'Family record changed. Reload and try again.',
        }),
      old
        ? q
            .update(hrFamilyMember)
            .set({
              payloadCipher: cipher,
              status: action === 'archive' ? 'archived' : 'active',
              version,
              updatedAt: timestamp,
            })
            .where(eq(hrFamilyMember.id, id))
        : q.insert(hrFamilyMember).values({
            id,
            companyId: ctx.companyId,
            personId: person.id,
            payloadCipher: cipher,
            status: 'active',
            version,
            createdBy: ctx.userId,
            createdAt: timestamp,
            updatedAt: timestamp,
          }),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: idempotencyKey,
        action: 'family.' + action,
        fingerprint,
        resultJson: JSON.stringify(result),
        createdAt: timestamp,
      }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          personId: person.id,
          entityType: 'family_member',
          entityId: id,
          action: 'family.' + action,
          after: {
            version,
            status: action === 'archive' ? 'archived' : 'active',
          },
          sensitivity: 'person',
        })
      ),
    ]);
  } catch (error) {
    const recovered = await existingReceipt(
      ctx,
      'family.' + action,
      idempotencyKey,
      fingerprint,
      sessionId
    );
    if (recovered) return recovered;
    throw error;
  }
  return result;
}
