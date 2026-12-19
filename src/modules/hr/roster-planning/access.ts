import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrAssignment, hrPerson } from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { dayScope } from '../scheduling/shared';
import type { PlanningKernelInput } from './kernel-contract';
import { projectPlanningDuty } from './kernel-shared';
import { canManage, current, dates } from './shared';

export interface PlanningScope {
  date: string;
  siteId: string | null;
}
export function planningScopeCondition(
  ctx: HrContext,
  person: SQL,
  date: SQL,
  site: SQL = sql`null`
) {
  if (canManage(ctx)) return sql`1`;
  return sql`((${ctx.personId && ctx.permissions.includes('self.read') ? sql`${person}=${ctx.personId}` : sql`0`}) or (${ctx.role === 'foreman' ? sql`exists(select 1 from ${hrAssignment} pa where pa.company_id=${ctx.companyId} and pa.person_id=${person} and pa.foreman_user_id=${ctx.userId} and pa.start_on<=${date} and (pa.end_on is null or pa.end_on>=${date}) and (${site} is null or pa.site_id=${site}))` : sql`0`}))`;
}
export function scopeSet(
  input: PlanningKernelInput,
  personId: string,
  start: string,
  end: string
): PlanningScope[] {
  const wanted: PlanningScope[] = dates(start, end).map((date) => ({
    date,
    siteId: null,
  }));
  for (const duty of input.fixedDuties.filter((d) => d.personId === personId)) {
    const d = projectPlanningDuty(duty.businessDate, duty.rule);
    if (d.occupancyDates.some((date) => date >= start && date <= end))
      for (const date of d.occupancyDates)
        wanted.push({ date, siteId: duty.siteId });
  }
  return [
    ...new Map(wanted.map((v) => [`${v.date}:${v.siteId ?? ''}`, v])).values(),
  ];
}
export async function readableScopes(
  ctx: HrContext,
  personId: string,
  scopes: PlanningScope[]
): Promise<boolean> {
  const values = JSON.stringify(scopes),
    condition = planningScopeCondition(
      ctx,
      sql`${hrPerson.id}`,
      sql`json_extract(ps.value,'$.date')`,
      sql`json_extract(ps.value,'$.siteId')`
    );
  const [r] = await db()
    .select({ id: hrPerson.id })
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.id, personId),
        sql`not exists(select 1 from json_each(${values}) ps where not (${condition}))`
      )
    );
  return !!r;
}
export async function readableScopeGroups(
  ctx: HrContext,
  personId: string,
  groups: PlanningScope[][]
): Promise<boolean[]> {
  const condition = planningScopeCondition(
      ctx,
      sql`${personId}`,
      sql`json_extract(ps.value,'$.date')`,
      sql`json_extract(ps.value,'$.siteId')`
    ),
    rows: Array<{ index: number; allowed: number }> = await db()
      .select({
        index: sql<number>`cast(pg.key as integer)`,
        allowed: sql<number>`not exists(select 1 from json_each(pg.value) ps where not (${condition}))`,
      })
      .from(sql`json_each(${JSON.stringify(groups)}) pg`);
  return groups.map(
    (_, i) => !!rows.find((r) => Number(r.index) === i)?.allowed
  );
}
export async function requirePlanningScopes(
  ctx: HrContext,
  personId: string,
  scopes: PlanningScope[]
) {
  await current(ctx);
  if (!(await readableScopes(ctx, personId, scopes)))
    throw new HrError(
      'Planning record is not available in your current scope.',
      404
    );
}
