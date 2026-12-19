import { sql, type SQL } from 'drizzle-orm';

import type { HrContext } from '@/config/hr/types';

import { canManage } from '../scheduling/shared';
import { planningSourceReadCondition } from './read-access';

/** scheduleSource is the frozen complete RosterScheduleSource JSON object. */
export function planningSavedSourceCondition(
  ctx: HrContext,
  personId: SQL,
  businessDate: SQL,
  scheduleSource: SQL
): SQL {
  if (canManage(ctx)) return sql`1`;
  return planningSourceReadCondition(ctx, {
    personId,
    businessDate,
    planningRunId: sql`json_extract(${scheduleSource},'$.selected.planningRunId')`,
    plannedSiteId: sql`json_extract(${scheduleSource},'$.selected.plannedSiteId')`,
    startMinute: sql`json_extract(${scheduleSource},'$.effectiveRule.startMinute')`,
    endMinute: sql`json_extract(${scheduleSource},'$.effectiveRule.endMinute')`,
  });
}

/** Bridge legacy assignment lists to the immutable source of planning items.
 * The predicate is used before COUNT/OFFSET, including replaced assignments. */
export function planningOriginItemCondition(
  ctx: HrContext,
  personId: SQL,
  itemId: SQL
): SQL {
  if (canManage(ctx)) return sql`1`;
  const scoped = planningSourceReadCondition(ctx, {
    personId,
    businessDate: sql`psi.business_date`,
    planningRunId: sql`psp.origin_planning_run_id`,
    plannedSiteId: sql`psi.planned_site_id`,
    startMinute: sql`json_extract(psi.preview_json,'$.after.effectiveRule.startMinute')`,
    endMinute: sql`json_extract(psi.preview_json,'$.after.effectiveRule.endMinute')`,
  });
  return sql`(${itemId} is null or exists(select 1 from hr_schedule_plan_item psi join hr_schedule_plan psp on psp.id=psi.plan_id and psp.company_id=psi.company_id where psi.company_id=${ctx.companyId} and psi.person_id=${personId} and psi.id=${itemId} and (${scoped})))`;
}
