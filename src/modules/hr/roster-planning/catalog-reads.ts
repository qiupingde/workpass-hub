import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPerson } from '@/config/db/hr-core-schema';
import type {
  PlanningProfile,
  PlanningQualification,
  PlanningSkill,
} from '@/config/hr/roster-planning';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import {
  id,
  manager,
  paging,
  profileDefinition,
  profiles,
  qualifications,
  search,
  skills,
  type ProfileRow,
  type QualificationRow,
  type SkillRow,
} from './shared';

export function planningProfileDto(
  row: ProfileRow,
  latestPublishedId: string | null
): PlanningProfile {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    revision: row.revision,
    version: row.version,
    status: row.status as PlanningProfile['status'],
    definition: profileDefinition.parse(JSON.parse(row.definitionJson)),
    latestPublishedId,
    publishedAt: row.publishedAt,
    canEdit: row.status === 'draft',
    canPublish: row.status === 'draft',
  };
}
export async function planningCatalogRead(
  ctx: HrContext,
  view: string,
  raw: Record<string, unknown> | URLSearchParams
) {
  await manager(ctx);
  const query = raw instanceof URLSearchParams ? Object.fromEntries(raw) : raw;
  if (view === 'profile') {
    const data = z.object({ id }).parse(query);
    const [row]: ProfileRow[] = await db()
      .select()
      .from(profiles)
      .where(
        and(eq(profiles.companyId, ctx.companyId), eq(profiles.id, data.id))
      );
    if (!row) throw new HrError('Planning profile not found.', 404);
    const map = await latestProfiles(ctx, [row.key]);
    await manager(ctx);
    return planningProfileDto(row, map.get(row.key) ?? null);
  }
  if (view === 'skills') {
    const data = paging
      .extend({ search, status: z.enum(['active', 'inactive']).optional() })
      .parse(query);
    const where = and(
      eq(skills.companyId, ctx.companyId),
      data.status ? eq(skills.status, data.status) : undefined,
      data.search
        ? sql`instr(lower(${skills.code}||' '||${skills.name}),lower(${data.search}))>0`
        : undefined
    );
    const [rows, [count]] = await Promise.all([
      db()
        .select()
        .from(skills)
        .where(where)
        .orderBy(skills.code, skills.id)
        .limit(data.pageSize)
        .offset((data.page - 1) * data.pageSize),
      db()
        .select({ n: sql<number>`count(*)` })
        .from(skills)
        .where(where),
    ]);
    await manager(ctx);
    return {
      items: rows.map(
        (row: SkillRow): PlanningSkill => ({
          id: row.id,
          code: row.code,
          name: row.name,
          status: row.status as PlanningSkill['status'],
          version: row.version,
          canEdit: true,
        })
      ),
      total: Number(count.n),
      page: data.page,
      pageSize: data.pageSize,
    };
  }
  if (view === 'qualifications') {
    const data = paging
      .extend({
        personId: id.optional(),
        skillId: id.optional(),
        status: z.enum(['active', 'revoked']).optional(),
      })
      .parse(query);
    const where = and(
      eq(qualifications.companyId, ctx.companyId),
      data.personId ? eq(qualifications.personId, data.personId) : undefined,
      data.skillId ? eq(qualifications.skillId, data.skillId) : undefined,
      data.status ? eq(qualifications.status, data.status) : undefined
    );
    const [rows, [count]] = await Promise.all([
      db()
        .select({
          row: qualifications,
          personName: hrPerson.fullName,
          personStatus: hrPerson.status,
          skillName: skills.name,
          skillStatus: skills.status,
        })
        .from(qualifications)
        .innerJoin(
          hrPerson,
          and(
            eq(hrPerson.id, qualifications.personId),
            eq(hrPerson.companyId, ctx.companyId)
          )
        )
        .innerJoin(
          skills,
          and(
            eq(skills.id, qualifications.skillId),
            eq(skills.companyId, ctx.companyId)
          )
        )
        .where(where)
        .orderBy(
          qualifications.personId,
          qualifications.skillId,
          qualifications.startOn,
          qualifications.id
        )
        .limit(data.pageSize)
        .offset((data.page - 1) * data.pageSize),
      db()
        .select({ n: sql<number>`count(*)` })
        .from(qualifications)
        .where(where),
    ]);
    await manager(ctx);
    return {
      items: rows.map(
        ({
          row,
          personName,
          personStatus,
          skillName,
          skillStatus,
        }: {
          row: QualificationRow;
          personName: string;
          personStatus: string;
          skillName: string;
          skillStatus: string;
        }): PlanningQualification => ({
          id: row.id,
          personId: row.personId,
          personName,
          skillId: row.skillId,
          skillName,
          startOn: row.startOn,
          endOn: row.endOn,
          status: row.status as PlanningQualification['status'],
          reason: row.reason,
          version: row.version,
          canEdit:
            row.status === 'active' &&
            personStatus === 'active' &&
            skillStatus === 'active',
          canRevoke: row.status === 'active',
        })
      ),
      total: Number(count.n),
      page: data.page,
      pageSize: data.pageSize,
    };
  }
  if (view === 'profiles') {
    const data = paging
      .extend({ status: z.enum(['draft', 'published']).optional() })
      .parse(query);
    const where = and(
      eq(profiles.companyId, ctx.companyId),
      data.status ? eq(profiles.status, data.status) : undefined
    );
    const [rows, [count]] = await Promise.all([
      db()
        .select()
        .from(profiles)
        .where(where)
        .orderBy(sql`${profiles.createdAt} desc`, profiles.id)
        .limit(data.pageSize)
        .offset((data.page - 1) * data.pageSize),
      db()
        .select({ n: sql<number>`count(*)` })
        .from(profiles)
        .where(where),
    ]);
    const map = await latestProfiles(
      ctx,
      rows.map((row: ProfileRow) => row.key)
    );
    await manager(ctx);
    return {
      items: rows.map((row: ProfileRow) =>
        planningProfileDto(row, map.get(row.key) ?? null)
      ),
      total: Number(count.n),
      page: data.page,
      pageSize: data.pageSize,
    };
  }
  throw new HrError('Unknown planning catalog view.');
}
async function latestProfiles(ctx: HrContext, keys: string[]) {
  const rows: Array<{ id: string; key: string; revision: number }> = keys.length
    ? await db()
        .select({
          id: profiles.id,
          key: profiles.key,
          revision: profiles.revision,
        })
        .from(profiles)
        .where(
          and(
            eq(profiles.companyId, ctx.companyId),
            eq(profiles.status, 'published'),
            sql`${profiles.key} in(select value from json_each(${JSON.stringify([...new Set(keys)])}))`
          )
        )
        .orderBy(sql`${profiles.revision} desc`)
    : [];
  const map = new Map<string, string>();
  for (const row of rows) if (!map.has(row.key)) map.set(row.key, row.id);
  return map;
}
