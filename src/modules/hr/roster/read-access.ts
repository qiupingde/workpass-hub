import { sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrAssignment } from '@/config/db/hr-core-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import type { Candidate } from './data';
import { canManage } from './shared';

/** Additional site proof for C3C sources only. Legacy rows have no planningRunId
 * and retain their existing person/date authorization, which callers still apply. */
export function planningSourceReadCondition(
  ctx: HrContext,
  fields: {
    personId: SQL;
    businessDate: SQL;
    planningRunId: SQL;
    plannedSiteId: SQL;
    startMinute: SQL;
    endMinute: SQL;
  }
): SQL {
  if (canManage(ctx)) return sql`1`;
  const own =
    ctx.personId && ctx.permissions.includes('self.read')
      ? sql`${fields.personId}=${ctx.personId}`
      : sql`0`;
  const at = sql`date(${fields.businessDate},'+'||rps_span.n||' day')`;
  const site =
    ctx.role === 'foreman'
      ? sql`exists(select 1 from ${hrAssignment} rps_a where rps_a.company_id=${ctx.companyId} and rps_a.person_id=${fields.personId} and rps_a.foreman_user_id=${ctx.userId} and rps_a.site_id=${fields.plannedSiteId} and rps_a.start_on<=${at} and (rps_a.end_on is null or rps_a.end_on>=${at}))`
      : sql`0`;
  return sql`(${fields.planningRunId} is null or (${own}) or (${fields.plannedSiteId} is not null and ${fields.startMinute}>=0 and ${fields.endMinute}>${fields.startMinute} and ${fields.endMinute}<=2880 and not exists(select 1 from (select 0 n union all select 1) rps_span where rps_span.n>=cast(${fields.startMinute}/1440 as integer) and rps_span.n<=cast((${fields.endMinute}-1)/1440 as integer) and not (${site}))))`;
}

/** One query for all day groups. Every projected candidate must be readable,
 * including shadowed sources; callers must not resolve after silently dropping one. */
export async function readablePlanningCandidateGroups(
  ctx: HrContext,
  groups: readonly (readonly Candidate[])[]
): Promise<boolean[]> {
  if (canManage(ctx)) return groups.map(() => true);
  const projected = groups.map((group) =>
    group
      .filter((c) => !!c.planningRunId)
      .map((c) => ({
        personId: c.personId,
        businessDate: c.businessDate,
        planningRunId: c.planningRunId,
        plannedSiteId: c.plannedSiteId ?? null,
        startMinute: c.rule?.startMinute ?? null,
        endMinute: c.rule?.endMinute ?? null,
      }))
  );
  if (projected.every((group) => !group.length)) return groups.map(() => true);
  const field = (key: string) => sql`json_extract(rps_c.value,${'$.' + key})`;
  const condition = planningSourceReadCondition(ctx, {
    personId: field('personId'),
    businessDate: field('businessDate'),
    planningRunId: field('planningRunId'),
    plannedSiteId: field('plannedSiteId'),
    startMinute: field('startMinute'),
    endMinute: field('endMinute'),
  });
  const rows: Array<{ index: number; allowed: number }> = await db()
    .select({
      index: sql<number>`cast(rps_g.key as integer)`,
      allowed: sql<number>`not exists(select 1 from json_each(rps_g.value) rps_c where not coalesce((${condition}),0))`,
    })
    .from(sql`json_each(${JSON.stringify(projected)}) rps_g`);
  return groups.map(
    (_, i) => !!rows.find((r) => Number(r.index) === i)?.allowed
  );
}

export async function requirePlanningCandidateScope(
  ctx: HrContext,
  candidates: readonly Candidate[]
) {
  if (!(await readablePlanningCandidateGroups(ctx, [candidates]))[0])
    throw new HrError('Roster source not found.', 404);
}
