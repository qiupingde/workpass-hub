import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPerson, hrSite } from '@/config/db/hr-core-schema';
import type {
  AttendancePage,
  AttendancePerson,
  AttendanceSite,
} from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';

import { assertCurrentContext, assertPermission } from '../core';
import { identifier, paging } from './shared';

const optionsQuery = paging.extend({
  search: z.string().trim().max(160).default(''),
  id: identifier.optional(),
});

/** Management choices are independent of the actor's own clock-site policy. */
export async function attendanceSiteAccessPeople(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<AttendancePage<AttendancePerson>> {
  const fresh = await assertCurrentContext(ctx);
  assertPermission(fresh, 'attendance.sites.manage');
  const input = optionsQuery.parse(raw);
  const where = and(
    eq(hrPerson.companyId, fresh.companyId),
    eq(hrPerson.status, 'active'),
    input.id ? eq(hrPerson.id, input.id) : undefined,
    input.search
      ? sql`(instr(lower(${hrPerson.fullName}), lower(${input.search})) > 0 or instr(lower(${hrPerson.personnelCode}), lower(${input.search})) > 0)`
      : undefined
  );
  const [count] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(hrPerson)
    .where(where);
  const items: AttendancePerson[] = await db()
    .select({
      id: hrPerson.id,
      name: hrPerson.fullName,
      personCode: hrPerson.personnelCode,
    })
    .from(hrPerson)
    .where(where)
    .orderBy(asc(hrPerson.fullName), asc(hrPerson.id))
    .limit(input.pageSize)
    .offset((input.page - 1) * input.pageSize);
  await assertCurrentContext(fresh);
  return {
    items,
    total: Number(count?.total ?? 0),
    page: input.page,
    pageSize: input.pageSize,
  };
}

export async function attendanceSiteAccessSites(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<AttendancePage<AttendanceSite>> {
  const fresh = await assertCurrentContext(ctx);
  assertPermission(fresh, 'attendance.sites.manage');
  const input = optionsQuery.parse(raw);
  const where = and(
    eq(hrSite.companyId, fresh.companyId),
    eq(hrSite.status, 'active'),
    input.id ? eq(hrSite.id, input.id) : undefined,
    input.search
      ? sql`instr(lower(${hrSite.name}), lower(${input.search})) > 0`
      : undefined
  );
  const [count] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(hrSite)
    .where(where);
  const rows: Array<{ id: string; name: string }> = await db()
    .select({ id: hrSite.id, name: hrSite.name })
    .from(hrSite)
    .where(where)
    .orderBy(asc(hrSite.name), asc(hrSite.id))
    .limit(input.pageSize)
    .offset((input.page - 1) * input.pageSize);
  await assertCurrentContext(fresh);
  return {
    // This selector exposes summaries only; discovery supplies clock fences.
    items: rows.map((row) => ({ ...row, fence: null })),
    total: Number(count?.total ?? 0),
    page: input.page,
    pageSize: input.pageSize,
  };
}
