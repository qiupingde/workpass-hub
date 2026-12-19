import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPerson } from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import {
  changed,
  claim,
  date,
  guard,
  id,
  identity,
  key,
  manager,
  name,
  persist,
  previous,
  profileDefinition,
  profiles,
  qualifications,
  reason,
  skills,
  version,
  type ProfileRow,
  type QualificationRow,
  type SkillRow,
} from './shared';

export async function planningCatalogCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  await manager(ctx);
  if (action === 'skill.save') return saveSkill(ctx, raw);
  if (action === 'qualification.save') return saveQualification(ctx, raw);
  if (action === 'qualification.revoke') return revokeQualification(ctx, raw);
  if (action === 'profile.save') return saveProfile(ctx, raw);
  if (action === 'profile.publish') return publishProfile(ctx, raw);
  throw new HrError('Unknown planning catalog command.');
}
function expectedVersion(
  row: { version: number } | undefined,
  value: number | undefined
) {
  if (row ? row.version !== value : value !== undefined)
    throw new HrError(changed, 409);
}
async function saveSkill(ctx: HrContext, raw: unknown) {
  const data = z
    .object({
      id: id.optional(),
      version: version.optional(),
      code: z
        .string()
        .regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/)
        .transform((value) => value.toUpperCase()),
      name,
      status: z.enum(['active', 'inactive']),
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const replay = await previous(ctx, 'skill.save', data);
  if (replay) return replay;
  const [old]: SkillRow[] = data.id
    ? await db()
        .select()
        .from(skills)
        .where(and(eq(skills.companyId, ctx.companyId), eq(skills.id, data.id)))
    : [];
  if (data.id && !old) throw new HrError('Planning skill not found.', 404);
  expectedVersion(old, data.version);
  const recordId = old?.id ?? getUuid(),
    now = Date.now(),
    nextVersion = (old?.version ?? 0) + 1;
  return persist(
    ctx,
    'skill.save',
    data,
    { id: recordId, version: nextVersion },
    (q) => [
      old ? claim(ctx, skills, old) : false,
      guard(
        ctx,
        sql`not exists(select 1 from ${skills} where ${skills.companyId}=${ctx.companyId} and ${skills.code}=${data.code} and ${skills.id}<>${recordId})`,
        'Planning skill code already exists.'
      ),
      old
        ? q
            .update(skills)
            .set({
              code: data.code,
              name: data.name,
              status: data.status,
              version: nextVersion,
              updatedAt: now,
            })
            .where(eq(skills.id, recordId))
        : q.insert(skills).values({
            id: recordId,
            companyId: ctx.companyId,
            code: data.code,
            name: data.name,
            status: data.status,
            version: nextVersion,
            createdBy: ctx.userId,
            createdAt: now,
            updatedAt: now,
          }),
    ]
  );
}
async function saveQualification(ctx: HrContext, raw: unknown) {
  const data = z
    .object({
      id: id.optional(),
      version: version.optional(),
      personId: id,
      skillId: id,
      startOn: date,
      endOn: date.nullable(),
      reason,
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const replay = await previous(ctx, 'qualification.save', data);
  if (replay) return replay;
  if (data.endOn !== null && data.endOn < data.startOn)
    throw new HrError('Qualification end date precedes its start.');
  const [[person], [skill], oldRows] = await Promise.all([
    db()
      .select()
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.companyId, ctx.companyId),
          eq(hrPerson.id, data.personId)
        )
      ),
    db()
      .select()
      .from(skills)
      .where(
        and(eq(skills.companyId, ctx.companyId), eq(skills.id, data.skillId))
      ),
    data.id
      ? db()
          .select()
          .from(qualifications)
          .where(
            and(
              eq(qualifications.companyId, ctx.companyId),
              eq(qualifications.id, data.id)
            )
          )
      : Promise.resolve([]),
  ]);
  const old = oldRows[0] as QualificationRow | undefined;
  if (!person || !skill || (data.id && !old))
    throw new HrError(
      'Planning qualification source not found in this company.',
      404
    );
  if (old && (old.personId !== data.personId || old.skillId !== data.skillId))
    throw new HrError(
      'A qualification cannot be rebound to another employee or skill.'
    );
  expectedVersion(old, data.version);
  if (
    person.status !== 'active' ||
    skill.status !== 'active' ||
    (old && old.status !== 'active')
  )
    throw new HrError(
      'Only active people, skills and qualifications can be edited.',
      409
    );
  const recordId = old?.id ?? getUuid(),
    now = Date.now(),
    nextVersion = (old?.version ?? 0) + 1;
  return persist(
    ctx,
    'qualification.save',
    data,
    { id: recordId, version: nextVersion },
    (q) => [
      claim(ctx, hrPerson, person, sql`${hrPerson.status}='active'`),
      claim(ctx, skills, skill, sql`${skills.status}='active'`),
      old
        ? claim(
            ctx,
            qualifications,
            old,
            sql`${qualifications.status}='active'`
          )
        : false,
      guard(
        ctx,
        sql`not exists(select 1 from ${qualifications} where ${qualifications.companyId}=${ctx.companyId} and ${qualifications.personId}=${data.personId} and ${qualifications.skillId}=${data.skillId} and ${qualifications.status}='active' and ${qualifications.id}<>${recordId} and ${qualifications.startOn}<=${data.endOn ?? '2199-12-31'} and (${qualifications.endOn} is null or ${qualifications.endOn}>=${data.startOn}))`,
        'Qualification dates overlap an active record.'
      ),
      old
        ? q
            .update(qualifications)
            .set({
              startOn: data.startOn,
              endOn: data.endOn,
              reason: data.reason,
              confirmedBy: ctx.userId,
              version: nextVersion,
              updatedAt: now,
            })
            .where(eq(qualifications.id, recordId))
        : q.insert(qualifications).values({
            id: recordId,
            companyId: ctx.companyId,
            personId: data.personId,
            skillId: data.skillId,
            startOn: data.startOn,
            endOn: data.endOn,
            status: 'active',
            reason: data.reason,
            confirmedBy: ctx.userId,
            version: nextVersion,
            createdAt: now,
            updatedAt: now,
          }),
    ]
  );
}
async function revokeQualification(ctx: HrContext, raw: unknown) {
  const data = identity.extend({ reason }).strict().parse(raw);
  const replay = await previous(ctx, 'qualification.revoke', data);
  if (replay) return replay;
  const [old]: QualificationRow[] = await db()
    .select()
    .from(qualifications)
    .where(
      and(
        eq(qualifications.companyId, ctx.companyId),
        eq(qualifications.id, data.id)
      )
    );
  if (!old) throw new HrError('Planning qualification not found.', 404);
  expectedVersion(old, data.version);
  if (old.status !== 'active')
    throw new HrError('The qualification was already revoked.', 409);
  return persist(
    ctx,
    'qualification.revoke',
    data,
    { id: old.id, version: old.version + 1 },
    (q) => [
      claim(ctx, qualifications, old, sql`${qualifications.status}='active'`),
      q
        .update(qualifications)
        .set({
          status: 'revoked',
          reason: data.reason,
          version: old.version + 1,
          updatedAt: Date.now(),
        })
        .where(eq(qualifications.id, old.id)),
    ]
  );
}
async function saveProfile(ctx: HrContext, raw: unknown) {
  const data = z
    .object({
      id: id.optional(),
      version: version.optional(),
      name,
      definition: profileDefinition,
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const replay = await previous(ctx, 'profile.save', data);
  if (replay) return replay;
  const [old]: ProfileRow[] = data.id
    ? await db()
        .select()
        .from(profiles)
        .where(
          and(eq(profiles.companyId, ctx.companyId), eq(profiles.id, data.id))
        )
    : [];
  if (data.id && !old) throw new HrError('Planning profile not found.', 404);
  expectedVersion(old, data.version);
  const copy = old?.status === 'published',
    recordId = old && !copy ? old.id : getUuid(),
    chainKey = old?.key ?? getUuid();
  const [maximum] = old
    ? await db()
        .select({ revision: sql<number>`max(${profiles.revision})` })
        .from(profiles)
        .where(
          and(eq(profiles.companyId, ctx.companyId), eq(profiles.key, chainKey))
        )
    : [{ revision: 0 }];
  const capturedMaximum = Number(maximum?.revision ?? 0),
    revision = old && !copy ? old.revision : capturedMaximum + 1;
  const nextVersion = old && !copy ? old.version + 1 : 1,
    now = Date.now(),
    definitionJson = JSON.stringify(data.definition);
  return persist(
    ctx,
    'profile.save',
    data,
    { id: recordId, version: nextVersion },
    (q) => [
      old ? claim(ctx, profiles, old) : false,
      copy
        ? guard(
            ctx,
            sql`(select coalesce(max(${profiles.revision}),0) from ${profiles} where ${profiles.companyId}=${ctx.companyId} and ${profiles.key}=${chainKey})=${capturedMaximum}`
          )
        : false,
      old && !copy
        ? q
            .update(profiles)
            .set({
              name: data.name,
              definitionJson,
              version: nextVersion,
              updatedAt: now,
            })
            .where(eq(profiles.id, recordId))
        : q.insert(profiles).values({
            id: recordId,
            companyId: ctx.companyId,
            key: chainKey,
            revision,
            version: nextVersion,
            name: data.name,
            status: 'draft',
            definitionJson,
            createdBy: ctx.userId,
            createdAt: now,
            updatedAt: now,
          }),
    ]
  );
}
async function publishProfile(ctx: HrContext, raw: unknown) {
  const data = identity
    .extend({ expectedLatestPublishedId: id.nullable() })
    .strict()
    .parse(raw);
  const replay = await previous(ctx, 'profile.publish', data);
  if (replay) return replay;
  const [old]: ProfileRow[] = await db()
    .select()
    .from(profiles)
    .where(
      and(eq(profiles.companyId, ctx.companyId), eq(profiles.id, data.id))
    );
  if (!old) throw new HrError('Planning profile not found.', 404);
  expectedVersion(old, data.version);
  if (old.status !== 'draft')
    throw new HrError('Only a planning profile draft can be published.', 409);
  const definition = profileDefinition.parse(JSON.parse(old.definitionJson));
  if (!definition.applicabilityNote.trim())
    throw new HrError(
      'Describe the company applicability before publishing a planning profile.'
    );
  const [latest]: ProfileRow[] = await db()
    .select()
    .from(profiles)
    .where(
      and(
        eq(profiles.companyId, ctx.companyId),
        eq(profiles.key, old.key),
        eq(profiles.status, 'published')
      )
    )
    .orderBy(sql`${profiles.revision} desc`)
    .limit(1);
  if (
    (latest?.id ?? null) !== data.expectedLatestPublishedId ||
    (latest && latest.revision >= old.revision)
  )
    throw new HrError(changed, 409);
  return persist(
    ctx,
    'profile.publish',
    data,
    { id: old.id, version: old.version + 1 },
    (q) => [
      claim(ctx, profiles, old, sql`${profiles.status}='draft'`),
      guard(
        ctx,
        sql`coalesce((select ${profiles.id} from ${profiles} where ${profiles.companyId}=${ctx.companyId} and ${profiles.key}=${old.key} and ${profiles.status}='published' order by ${profiles.revision} desc limit 1),'')=${data.expectedLatestPublishedId ?? ''}`
      ),
      q
        .update(profiles)
        .set({
          status: 'published',
          publishedBy: ctx.userId,
          publishedAt: Date.now(),
          updatedAt: Date.now(),
          version: old.version + 1,
        })
        .where(eq(profiles.id, old.id)),
    ]
  );
}
