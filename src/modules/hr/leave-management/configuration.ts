import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrCompany, hrMembership, hrPerson } from '@/config/db/hr-core-schema';
import { hrLeaveEntitlementAccount } from '@/config/db/hr-leave-entitlement-schema';
import {
  hrLeaveBalance,
  hrLeaveCalendar,
  hrLeaveManagedRequest,
  hrLeavePolicy,
  hrLeaveWorkflow,
} from '@/config/db/hr-leave-management-schema';
import { user } from '@/config/db/schema';
import type {
  LeaveCalendarDefinition,
  LeaveManagementConfiguration,
  LeavePolicyDefinition,
  LeaveVersioned,
  LeaveWorkflowDefinition,
} from '@/config/hr/leave-management';
import { isUnconditionalLeaveRoute } from '@/config/hr/leave-workflow-shadow';
import { LEAVE_WORKFLOW_TEMPLATES } from '@/config/hr/leave-workflow-templates';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import { prepareCalendarUpdate } from '../holiday-observances/calendar-update';
import { prepareFundingPolicyGuard } from '../leave-entitlements/policy-guard';
import {
  evaluateEligibility,
  loadLeaveEligibility,
  validateEligibilityReferences,
} from './eligibility';
import { isolatedRosterIntegrationEnabled } from './roster-integration-gate';
import { rosterTenantSettingEnforced } from './roster-tenant-setting';
import { hasManagedReview, legacyLeaveReviewer } from './scope';
import {
  calendarDefinition,
  canManage,
  claim,
  companyGuard,
  current,
  idempotencyKey,
  identifier,
  manage,
  persist,
  policyDefinition,
  previous,
  scoped,
  version,
  workflowDefinition,
} from './shared';
import { workflowApprovalPermission } from './workflow-eligibility';
import {
  validateWorkflowReferences,
  workflowOptions,
} from './workflow-resolution';

export const versionDto = <T>(r: any): LeaveVersioned<T> => ({
  id: r.id,
  key: r.key,
  revision: r.revision,
  version: r.version,
  status: r.status,
  isCurrent: r.isCurrent,
  definition: JSON.parse(r.definitionJson),
});
/** An existing policy's accounting history must never be reinterpreted as a
 * different quota model. Drafts without published history remain editable. */
async function prepareQuotaModeGuard(
  ctx: HrContext,
  key: string,
  definition: LeavePolicyDefinition
) {
  const requested =
    definition.quotaMode === 'unlimited' ? 'unlimited' : 'limited';
  const same = sql`not exists(select 1 from ${hrLeavePolicy} where ${hrLeavePolicy.companyId}=${ctx.companyId} and ${hrLeavePolicy.key}=${key} and ${hrLeavePolicy.status}='published' and coalesce(json_extract(${hrLeavePolicy.definitionJson},'$.quotaMode'),'limited')<>${requested})`;
  const [conflict] = await db()
    .select({ id: hrLeavePolicy.id })
    .from(hrLeavePolicy)
    .where(
      and(
        eq(hrLeavePolicy.companyId, ctx.companyId),
        eq(hrLeavePolicy.key, key),
        eq(hrLeavePolicy.status, 'published'),
        sql`coalesce(json_extract(${hrLeavePolicy.definitionJson},'$.quotaMode'),'limited')<>${requested}`
      )
    )
    .limit(1);
  if (conflict)
    throw new HrError(
      'Create a separate policy to change the leave quota model.',
      409
    );
  return companyGuard(
    ctx,
    same,
    'Create a separate policy to change the leave quota model.'
  );
}
export async function calendarConfig(
  ctx: HrContext
): Promise<{ definition: LeaveCalendarDefinition; version: number }> {
  const [row] = await db()
    .select({ calendar: hrLeaveCalendar, timezone: hrCompany.timezone })
    .from(hrCompany)
    .leftJoin(hrLeaveCalendar, eq(hrLeaveCalendar.companyId, hrCompany.id))
    .where(eq(hrCompany.id, ctx.companyId));
  if (!row) throw new HrError('Company access denied', 403);
  const calendar = row.calendar;
  return {
    definition: calendar
      ? (JSON.parse(calendar.definitionJson) as LeaveCalendarDefinition)
      : { timezone: row.timezone, holidays: [], workingDates: [] },
    version: calendar?.version ?? 0,
  };
}
export async function publishedPolicies(ctx: HrContext) {
  return db()
    .select()
    .from(hrLeavePolicy)
    .where(
      and(
        eq(hrLeavePolicy.companyId, ctx.companyId),
        eq(hrLeavePolicy.isCurrent, true),
        eq(hrLeavePolicy.status, 'published')
      )
    );
}
export async function configuration(
  ctx: HrContext
): Promise<LeaveManagementConfiguration> {
  await current(ctx);
  const manager = canManage(ctx);
  const [policies, workflows, calendar, people, approvers, canReview] =
    await Promise.all([
      db()
        .select()
        .from(hrLeavePolicy)
        .where(
          and(
            eq(hrLeavePolicy.companyId, ctx.companyId),
            manager
              ? undefined
              : and(
                  eq(hrLeavePolicy.status, 'published'),
                  eq(hrLeavePolicy.isCurrent, true)
                )
          )
        )
        .orderBy(desc(hrLeavePolicy.revision)),
      manager
        ? db()
            .select()
            .from(hrLeaveWorkflow)
            .where(eq(hrLeaveWorkflow.companyId, ctx.companyId))
            .orderBy(desc(hrLeaveWorkflow.revision))
        : Promise.resolve([]),
      calendarConfig(ctx),
      manager
        ? db()
            .select({
              id: hrPerson.id,
              name: hrPerson.fullName,
              personnelCode: hrPerson.personnelCode,
            })
            .from(hrPerson)
            .where(eq(hrPerson.companyId, ctx.companyId))
            .orderBy(asc(hrPerson.fullName))
        : Promise.resolve([]),
      manager
        ? db()
            .select({
              userId: hrMembership.userId,
              name: user.name,
              role: hrMembership.role,
              personnelCode: hrPerson.personnelCode,
            })
            .from(hrMembership)
            .innerJoin(user, eq(user.id, hrMembership.userId))
            .leftJoin(
              hrPerson,
              and(
                eq(hrPerson.id, hrMembership.personId),
                eq(hrPerson.companyId, hrMembership.companyId)
              )
            )
            .where(
              and(
                eq(hrMembership.companyId, ctx.companyId),
                eq(hrMembership.active, true),
                workflowApprovalPermission(ctx.companyId)
              )
            )
        : Promise.resolve([]),
      hasManagedReview(ctx),
    ]);
  const todayParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: calendar.definition.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const asOf = ['year', 'month', 'day']
    .map((part) => todayParts.find((value) => value.type === part)!.value)
    .join('-');
  const definitions: LeaveVersioned<LeavePolicyDefinition>[] = policies.map(
    (row: any) => versionDto<LeavePolicyDefinition>(row)
  );
  const firstRule = definitions.find((item) => item.definition.eligibility)
    ?.definition.eligibility;
  const eligibilityFacts =
    !manager &&
    ctx.personId &&
    ctx.permissions.includes('self.read') &&
    firstRule
      ? (await loadLeaveEligibility(ctx, ctx.personId, firstRule, asOf, asOf))
          .source
      : undefined;
  const policyViews = definitions.map((dto) => {
    if (manager) return dto;
    const { eligibility, ...visibleDefinition } = dto.definition;
    const reasons =
      ctx.personId && eligibilityFacts
        ? evaluateEligibility(
            eligibility,
            ctx.personId,
            eligibilityFacts.organization,
            eligibilityFacts.employment,
            asOf,
            asOf
          )
        : [];
    if (reasons.includes('not_in_scope')) return null;
    return {
      ...dto,
      definition: visibleDefinition,
      ...(eligibility && eligibilityFacts
        ? { availability: { asOf, reasons } }
        : {}),
    };
  });
  return {
    managed: policies.some((p: any) => p.status === 'published' && p.isCurrent),
    canManage: manager,
    ...(manager && rosterTenantSettingEnforced()
      ? {
          rosterPolicyPublishTestOnly: true,
          rosterYearCandidateTestOnly:
            process.env.HR_ROSTER_YEAR_CANDIDATE === '1',
        }
      : {}),
    canReview: legacyLeaveReviewer(ctx) || canReview,
    canPreparePayrollCorrection:
      ctx.permissions.includes('payroll.write') &&
      ctx.permissions.includes('finance.read'),
    personId: ctx.personId ?? null,
    policies: policyViews.filter(
      (value): value is NonNullable<typeof value> => value !== null
    ),
    workflows: workflows.map(versionDto<any>),
    ...(manager
      ? {
          workflowOptions: await workflowOptions(ctx),
          workflowTemplates: [...structuredClone(LEAVE_WORKFLOW_TEMPLATES)],
        }
      : {}),
    people,
    approvers,
    calendar: { ...calendar.definition, version: calendar.version },
    limits: { maxCalendarDays: 31, maxSteps: 5, maxApproversPerStep: 20 },
  };
}
export async function configurationCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  await manage(ctx);
  const isPolicy = action.startsWith('policy.');
  if (action === 'calendar.save') {
    const data = z
      .object({
        version: z.number().int().min(0),
        definition: calendarDefinition,
        idempotencyKey,
      })
      .strict()
      .parse(raw);
    const prior = await previous(ctx, action, data);
    if (prior) return prior;
    const old = await calendarConfig(ctx);
    if (old.version !== data.version)
      throw new HrError(
        'Leave configuration changed. Refresh and try again.',
        409
      );
    const [company] = await db()
      .select()
      .from(hrCompany)
      .where(eq(hrCompany.id, ctx.companyId));
    if (data.definition.timezone !== company.timezone)
      throw new HrError('Calendar timezone must match the company timezone.');
    const calendarUpdate = await prepareCalendarUpdate(
      ctx,
      old,
      data.definition
    );
    return persist(
      ctx,
      action,
      data,
      { id: ctx.companyId },
      (q) => [
        companyGuard(
          ctx,
          data.version
            ? sql`exists(select 1 from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId} and ${hrLeaveCalendar.version}=${data.version})`
            : sql`not exists(select 1 from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId})`
        ),
        ...calendarUpdate.build(q),
        data.version
          ? q
              .update(hrLeaveCalendar)
              .set({
                definitionJson: JSON.stringify(calendarUpdate.definition),
                version: data.version + 1,
                updatedAt: Date.now(),
              })
              .where(eq(hrLeaveCalendar.companyId, ctx.companyId))
          : q.insert(hrLeaveCalendar).values({
              companyId: ctx.companyId,
              definitionJson: JSON.stringify(calendarUpdate.definition),
              updatedAt: Date.now(),
            }),
      ],
      { before: old, after: calendarUpdate.definition }
    );
  }
  if (
    ![
      'workflow.save',
      'workflow.publish',
      'policy.save',
      'policy.publish',
    ].includes(action)
  )
    throw new HrError('Unknown leave management action.');
  const table = isPolicy ? hrLeavePolicy : hrLeaveWorkflow;
  if (action.endsWith('.save')) {
    const data = z
      .object({
        id: identifier.optional(),
        version: version.optional(),
        definition: isPolicy ? policyDefinition : workflowDefinition,
        idempotencyKey,
      })
      .strict()
      .parse(raw);
    if (isPolicy && !data.id) {
      const definition = data.definition as LeavePolicyDefinition;
      if (
        definition.entitlementMode === 'annual' &&
        definition.annualGrantStrategy === undefined
      )
        definition.annualGrantStrategy = 'full_year_coverage';
    }
    const prior = await previous(ctx, action, data);
    if (prior) return prior;
    const old = data.id ? await scoped(ctx, table, data.id) : undefined;
    if (
      isPolicy &&
      old &&
      JSON.parse(old.definitionJson).calculation?.mode === 'roster' &&
      (data.definition as LeavePolicyDefinition).calculation === undefined
    )
      throw new HrError(
        'This roster draft requires an updated configuration client.',
        409
      );
    if (
      isPolicy &&
      old &&
      JSON.parse(old.definitionJson).calculation?.yearAttribution != null &&
      (data.definition as LeavePolicyDefinition).calculation?.mode ===
        'roster' &&
      (data.definition as LeavePolicyDefinition).calculation
        ?.yearAttribution === undefined
    )
      throw new HrError(
        'This roster draft requires an updated configuration client.',
        409
      );
    if (old && old.version !== data.version)
      throw new HrError(
        'Leave configuration changed. Refresh and try again.',
        409
      );
    if (isPolicy && old && old.code !== (data.definition as any).code)
      throw new HrError('Policy code cannot change across revisions.');
    const key = old?.key ?? getUuid();
    const fundingGuard = isPolicy
      ? await prepareFundingPolicyGuard(
          ctx,
          key,
          data.definition as LeavePolicyDefinition
        )
      : undefined;
    const quotaGuard = isPolicy
      ? await prepareQuotaModeGuard(
          ctx,
          key,
          data.definition as LeavePolicyDefinition
        )
      : undefined;
    const eligibilityGuards = isPolicy
      ? await validateEligibilityReferences(
          ctx,
          (data.definition as LeavePolicyDefinition).eligibility
        )
      : [];
    const [latest] = await db()
      .select({ revision: table.revision })
      .from(table)
      .where(and(eq(table.companyId, ctx.companyId), eq(table.key, key)))
      .orderBy(desc(table.revision))
      .limit(1);
    const updating = old?.status === 'draft',
      id = updating ? old.id : getUuid(),
      revision = updating ? old.revision : (latest?.revision ?? 0) + 1;
    if (isPolicy) {
      const [conflict] = await db()
        .select({ id: hrLeavePolicy.id })
        .from(hrLeavePolicy)
        .where(
          and(
            eq(hrLeavePolicy.companyId, ctx.companyId),
            eq(hrLeavePolicy.code, (data.definition as any).code),
            sql`${hrLeavePolicy.key}<>${key}`
          )
        )
        .limit(1);
      if (conflict)
        throw new HrError('Policy code already belongs to another policy.');
    }
    const value = {
      id,
      companyId: ctx.companyId,
      key,
      revision,
      definitionJson: JSON.stringify(data.definition),
      ...(isPolicy ? { code: (data.definition as any).code } : {}),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      createdBy: ctx.userId,
    };
    return persist(
      ctx,
      action,
      data,
      { id },
      (q) => [
        fundingGuard,
        quotaGuard,
        ...eligibilityGuards,
        old && claim(ctx, table, old.id, data.version!),
        isPolicy &&
          companyGuard(
            ctx,
            sql`not exists(select 1 from ${hrLeavePolicy} where ${hrLeavePolicy.companyId}=${ctx.companyId} and ${hrLeavePolicy.code}=${(data.definition as any).code} and ${hrLeavePolicy.key}<>${key})`
          ),
        updating
          ? q
              .update(table)
              .set({
                definitionJson: value.definitionJson,
                version: old.version + 1,
                updatedAt: Date.now(),
              })
              .where(eq(table.id, id))
          : q.insert(table).values(value),
      ],
      {
        before: old ? versionDto(old) : undefined,
        after: { ...data.definition, id, revision },
      }
    );
  }
  const data = z
    .object({ id: identifier, version, idempotencyKey })
    .strict()
    .parse(raw);
  const prior = await previous(ctx, action, data);
  if (prior) return prior;
  const old = await scoped(ctx, table, data.id);
  if (old.status !== 'draft' || old.version !== data.version)
    throw new HrError('Only an unchanged draft can be published.', 409);
  const def = (isPolicy ? policyDefinition : workflowDefinition).parse(
    JSON.parse(old.definitionJson)
  );
  // Existing published legacy workflows remain readable, but a new publication
  // must not silently shadow every route after an unconditional branch.
  if (
    !isPolicy &&
    (def as LeaveWorkflowDefinition).routes
      .slice(0, -1)
      .some(isUnconditionalLeaveRoute)
  )
    throw new HrError('Only the final route may be unconditional.', 409);
  if (
    isPolicy &&
    (def as LeavePolicyDefinition).calculation?.mode === 'roster' &&
    !isolatedRosterIntegrationEnabled()
  )
    throw new HrError(
      'Roster leave policies cannot be published until the feature is enabled.',
      409
    );
  // A policy key with existing requests cannot change its accounting basis:
  // balances are keyed by policy key, and an old client could otherwise read
  // roster minutes as a fixed-day balance. Recheck atomically at publication.
  const calculationBasisGuard = isPolicy
    ? companyGuard(
        ctx,
        sql`not (exists(select 1 from ${hrLeavePolicy} p where p.company_id=${ctx.companyId} and p.key=${old.key} and p.is_current=1 and p.status='published'
        and (case when json_extract(p.definition_json,'$.calculation.mode')='roster' then 'roster' else 'fixed' end) <> ${(def as LeavePolicyDefinition).calculation?.mode === 'roster' ? 'roster' : 'fixed'})
      and (exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.policy_key=${old.key})
        or exists(select 1 from ${hrLeaveBalance} b where b.company_id=${ctx.companyId} and b.policy_key=${old.key})
        or exists(select 1 from ${hrLeaveEntitlementAccount} a where a.company_id=${ctx.companyId} and a.policy_key=${old.key})))`,
        'A policy with leave history cannot change its calculation basis.',
        'timezone'
      )
    : undefined;
  const fundingGuard = isPolicy
    ? await prepareFundingPolicyGuard(
        ctx,
        old.key,
        def as LeavePolicyDefinition
      )
    : undefined;
  const quotaGuard = isPolicy
    ? await prepareQuotaModeGuard(ctx, old.key, def as LeavePolicyDefinition)
    : undefined;
  const workflowGuards = !isPolicy
    ? await validateWorkflowReferences(
        ctx,
        def as import('@/config/hr/leave-management').LeaveWorkflowDefinition
      )
    : [];
  const eligibilityGuards = isPolicy
    ? await validateEligibilityReferences(
        ctx,
        (def as LeavePolicyDefinition).eligibility
      )
    : [];
  const priorCondition = and(
    eq(table.companyId, ctx.companyId),
    eq(table.isCurrent, true),
    isPolicy ? eq(hrLeavePolicy.code, old.code) : undefined
  );
  return persist(
    ctx,
    action,
    data,
    { id: old.id },
    (q) => [
      fundingGuard,
      quotaGuard,
      calculationBasisGuard,
      ...eligibilityGuards,
      ...workflowGuards,
      claim(ctx, table, old.id, data.version, eq(table.status, 'draft')),
      q.update(table).set({ isCurrent: false }).where(priorCondition),
      q
        .update(table)
        .set({
          status: 'published',
          isCurrent: true,
          version: old.version + 1,
          updatedAt: Date.now(),
        })
        .where(eq(table.id, old.id)),
    ],
    {
      before: versionDto(old),
      after: { id: old.id, revision: old.revision, status: 'published' },
    }
  );
}
