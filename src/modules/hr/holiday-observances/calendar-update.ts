import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrHolidayOccurrence as occurrences } from '@/config/db/hr-holiday-observance-schema';
import { hrLeavePolicy } from '@/config/db/hr-leave-management-schema';
import type { HolidayComponentOption } from '@/config/hr/holiday-observances';
import type {
  LeaveCalendarDefinition,
  LeavePolicyDefinition,
} from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { prepareImpacts } from './impacts';
import { holidayGuard, HrError } from './shared';

export const publishedPhPolicyCondition = (ctx: HrContext, component: string) =>
  sql`exists(select 1 from hr_leave_policy p where p.company_id=${ctx.companyId} and p.status='published' and p.is_current=1 and json_extract(p.definition_json,'$.funding.kind')='entitlement_lots' and json_extract(p.definition_json,'$.funding.manualSourceKind') in ('public_holiday','approved_ph_work') and json_extract(p.definition_json,'$.funding.electionGroup')=${component})`;
export async function componentOptions(
  ctx: HrContext,
  currentKey: string | null
): Promise<HolidayComponentOption[]> {
  const rows = await db()
    .select()
    .from(hrLeavePolicy)
    .where(
      and(
        eq(hrLeavePolicy.companyId, ctx.companyId),
        eq(hrLeavePolicy.status, 'published'),
        eq(hrLeavePolicy.isCurrent, true)
      )
    );
  const map = new Map<string, HolidayComponentOption>();
  for (const row of rows) {
    const definition = JSON.parse(row.definitionJson) as LeavePolicyDefinition,
      funding = definition.funding;
    if (
      funding?.kind !== 'entitlement_lots' ||
      !['public_holiday', 'approved_ph_work'].includes(funding.manualSourceKind)
    )
      continue;
    const option = map.get(funding.electionGroup) ?? {
      key: funding.electionGroup,
      policyNames: [],
      canSelect: true,
      unavailableCodes: [],
    };
    option.policyNames.push(definition.name);
    map.set(option.key, option);
  }
  if (currentKey && !map.has(currentKey))
    map.set(currentKey, {
      key: currentKey,
      policyNames: [],
      canSelect: false,
      unavailableCodes: ['holiday_component_policy_unavailable'],
    });
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export async function prepareCalendarUpdate(
  ctx: HrContext,
  old: { definition: LeaveCalendarDefinition; version: number },
  input: LeaveCalendarDefinition
) {
  const component =
    input.observanceComponentKey === undefined
      ? (old.definition.observanceComponentKey ?? null)
      : input.observanceComponentKey;
  const definition = { ...input, observanceComponentKey: component };
  const oldComponent = old.definition.observanceComponentKey ?? null;
  const changed = [
    ...new Set([
      ...old.definition.holidays,
      ...definition.holidays,
      ...old.definition.workingDates,
      ...definition.workingDates,
    ]),
  ].filter(
    (day) =>
      old.definition.holidays.includes(day) !==
        definition.holidays.includes(day) ||
      old.definition.workingDates.includes(day) !==
        definition.workingDates.includes(day)
  );
  const impact = changed.length
    ? await prepareImpacts(ctx, changed)
    : undefined;
  if (impact?.blockers.length)
    throw new HrError(
      'Personal holiday dates have adopted records. Resolve them before continuing.',
      409
    );
  const options = await componentOptions(ctx, component);
  if (
    component !== oldComponent &&
    component &&
    !options.some((o) => o.key === component && o.canSelect)
  )
    throw new HrError(
      'Select a current published public-holiday entitlement component.'
    );
  const changedJson = JSON.stringify(changed);
  const noObservance = sql`not exists(select 1 from hr_personal_holiday_observance o where o.company_id=${ctx.companyId} and o.status='confirmed' and (o.original_on in (select value from json_each(${changedJson})) or o.observed_on in (select value from json_each(${changedJson}))))`;
  const componentClear = sql`not exists(select 1 from hr_personal_holiday_observance o where o.company_id=${ctx.companyId} and o.status='confirmed') and not exists(select 1 from hr_leave_entitlement_lot l where l.company_id=${ctx.companyId} and l.source_kind in ('public_holiday','approved_ph_work')) and not exists(select 1 from hr_holiday_component_election e where e.company_id=${ctx.companyId})`;
  const roots = (await db()
    .select()
    .from(occurrences)
    .where(eq(occurrences.companyId, ctx.companyId))) as Array<
    typeof occurrences.$inferSelect
  >;
  const now = Date.now();
  const inserts = [...new Set(definition.holidays)]
    .filter((day) => !roots.some((r) => r.originalOn === day))
    .map((originalOn) => ({
      id: getUuid(),
      companyId: ctx.companyId,
      originalOn,
      legacyAnchorOn: originalOn,
      version: 1,
      status: 'active',
      firstCalendarVersion: old.version + 1,
      lastCalendarVersion: old.version + 1,
      createdAt: now,
      updatedAt: now,
    }));
  const updateIds = roots
    .filter(
      (r) =>
        (definition.holidays.includes(r.originalOn) ? 'active' : 'retired') !==
        r.status
    )
    .map((r) => r.id);
  return {
    definition,
    build(q: ReturnType<typeof db>): AtomicStep[] {
      const steps: AtomicStep[] = [
        holidayGuard(
          ctx,
          noObservance,
          'Resolve personal holiday observations before changing these calendar dates.'
        ),
        ...(impact?.guards() ?? []),
      ];
      if (component !== oldComponent)
        steps.push(
          holidayGuard(
            ctx,
            componentClear,
            'The public-holiday component is already adopted and cannot be changed.'
          ),
          component
            ? holidayGuard(ctx, publishedPhPolicyCondition(ctx, component))
            : undefined
        );
      if (updateIds.length)
        steps.push(
          q
            .update(occurrences)
            .set({
              status: sql`case when ${occurrences.originalOn} in (select value from json_each(${JSON.stringify(definition.holidays)})) then 'active' else 'retired' end`,
              version: sql`${occurrences.version}+1`,
              lastCalendarVersion: old.version + 1,
              updatedAt: now,
            })
            .where(
              and(
                eq(occurrences.companyId, ctx.companyId),
                sql`${occurrences.id} in (select value from json_each(${JSON.stringify(updateIds)}))`
              )
            )
        );
      for (let i = 0; i < inserts.length; i += 5)
        steps.push(q.insert(occurrences).values(inserts.slice(i, i + 5)));
      return steps;
    },
  };
}
