import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import {
  hrAssignment,
  hrMembership,
  hrPerson,
} from '@/config/db/hr-core-schema';
import {
  hrOrganizationUnit,
  hrPersonOrganization,
} from '@/config/db/hr-org-schema';
import { user } from '@/config/db/schema';
import type {
  LeaveApplicantFacts,
  LeaveApproverRule,
  LeaveWorkflowDefinition,
  LeaveWorkflowPreview,
} from '@/config/hr/leave-management';
import { HR_ROLES } from '@/config/hr/permissions';
import type { HrContext } from '@/config/hr/types';

import { HrError, permissionGuard } from '../core';
import { leaveHttpSessionGuard } from '../leave-http-session';
import {
  personOrganizationGuard,
  resolvePersonOrganization,
} from '../organization/facts';
import { getOrganizationOptions } from '../organization/reads';
import { companyGuard, identifier, manage, workflowDefinition } from './shared';
import { workflowApproverCondition } from './workflow-eligibility';
import { matchWorkflowRoute } from './workflow-rules';

export interface FrozenWorkflowStage {
  name: string;
  nameTranslations?: LeaveWorkflowDefinition['nameTranslations'];
  mode: 'all' | 'any';
  kind: LeaveApproverRule['kind'];
  selector: LeaveApproverRule;
  approvers: Array<{ userId: string; name: string }>;
}

/** The person, not the operator or request body, determines routing. */
export async function loadApplicantFacts(ctx: HrContext, personId: string) {
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, personId))
    );
  if (!person || person.status === 'inactive')
    throw new HrError('Employee profile is inactive. Contact HR.', 403);
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, ctx.companyId),
        eq(hrMembership.personId, personId)
      )
    );
  const organization = await resolvePersonOrganization(ctx, personId);
  const facts: LeaveApplicantFacts = {
    personId,
    role: member?.active ? [member.role] : [],
    departmentId: organization.departmentIds,
    positionId: organization.positionIds,
    groupId: organization.groupIds,
    customRoleId: organization.customRoleIds,
  };
  return {
    facts,
    organization,
    sourceVersion: {
      person: person.version,
      membership: member?.version ?? 0,
      organization,
    },
    guards: () => [
      personOrganizationGuard(ctx, organization),
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrPerson} where ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.id}=${personId} and ${hrPerson.version}=${person.version} and ${hrPerson.status}<>'inactive')`,
        'Applicant details changed. Preview again before continuing.'
      ),
      companyGuard(
        ctx,
        member
          ? sql`exists(select 1 from ${hrMembership} where ${hrMembership.companyId}=${ctx.companyId} and ${hrMembership.personId}=${personId} and ${hrMembership.id}=${member.id} and ${hrMembership.version}=${member.version} and ${hrMembership.role}=${member.role} and ${hrMembership.active}=${member.active})`
          : sql`not exists(select 1 from ${hrMembership} where ${hrMembership.companyId}=${ctx.companyId} and ${hrMembership.personId}=${personId})`,
        'Applicant details changed. Preview again before continuing.'
      ),
    ],
  };
}

export async function workflowOptions(ctx: HrContext) {
  return {
    roles: HR_ROLES.map((id) => ({ id, name: id })),
    ...(await getOrganizationOptions(ctx)),
  };
}

export async function resolveWorkflow(
  ctx: HrContext,
  definition: LeaveWorkflowDefinition,
  personId: string,
  input: {
    leaveType: 'annual' | 'sick' | 'unpaid' | 'other';
    durationMinutes: number;
  },
  days: string[],
  excludeActor = true
) {
  const applicant = await loadApplicantFacts(ctx, personId);
  const { route, match } = matchWorkflowRoute(
    definition,
    input,
    applicant.facts
  );
  const blockers: string[] = [];
  const frozen: FrozenWorkflowStage[] = [];
  const approverGuards: AtomicStep[] = [];
  if (!route) blockers.push('No approval route matches this application.');
  else {
    for (const step of route.steps) {
      const condition = workflowApproverCondition(
        ctx,
        personId,
        step.approvers,
        days,
        excludeActor
      );
      const candidates = await db()
        .select({ userId: hrMembership.userId, name: user.name })
        .from(hrMembership)
        .innerJoin(user, eq(user.id, hrMembership.userId))
        .where(condition)
        .orderBy(hrMembership.userId);
      // Verify the entire eligible set, including newly added matching members.
      const ids = JSON.stringify(
        candidates.map((m: { userId: string }) => m.userId)
      );
      const identities = JSON.stringify(candidates);
      approverGuards.push(
        companyGuard(
          ctx,
          sql`(select count(*) from ${hrMembership} where ${condition})=${candidates.length}
            and not exists(select 1 from ${hrMembership} where ${condition} and ${hrMembership.userId} not in (select value from json_each(${ids})))
            and not exists(select 1 from ${hrMembership} inner join ${user} on ${user.id}=${hrMembership.userId}
              where ${condition} and not exists(select 1 from json_each(${identities}) j
                where json_extract(j.value,'$.userId')=${hrMembership.userId} and json_extract(j.value,'$.name') is ${user.name}))`,
          'Approval candidates changed. Preview again before continuing.',
          // SQLite/D1 identify failed guards by NOT NULL column; keep this
          // distinct from the applicant guards so the error remains accurate.
          'currency'
        )
      );
      if (!candidates.length)
        blockers.push('An approval stage has no eligible non-self approver.');
      if (
        step.approvers.kind === 'users' &&
        candidates.length !== new Set(step.approvers.userIds).size
      )
        blockers.push(
          'Every explicitly specified approver must remain eligible and cannot be the applicant.'
        );
      if (candidates.length > 20)
        blockers.push(
          'An approval stage exceeds 20 approvers; use an explicit user list.'
        );
      frozen.push({
        name: step.name,
        nameTranslations: step.nameTranslations,
        mode: step.mode,
        kind: step.approvers.kind,
        selector: step.approvers,
        approvers: candidates
          .slice(0, 20)
          .map((m: any) => ({ userId: m.userId, name: m.name })),
      });
    }
  }
  const result: LeaveWorkflowPreview = {
    match,
    blockers,
    canSubmit: !blockers.length,
    stages: frozen.map((stage, index) => ({
      index: index + 1,
      name: stage.name,
      nameTranslations: stage.nameTranslations,
      mode: stage.mode,
      status: index === 0 ? 'current' : 'waiting',
      approvers: stage.approvers.map((a) => ({ ...a, decision: 'pending' })),
    })),
  };
  return { result, frozen, applicant, route, approverGuards };
}

function organizationReferencesGuard(
  ctx: HrContext,
  kind: string,
  ids: string[]
) {
  return companyGuard(
    ctx,
    sql`(select count(*) from ${hrOrganizationUnit} where ${hrOrganizationUnit.companyId}=${ctx.companyId} and ${hrOrganizationUnit.kind}=${kind} and ${hrOrganizationUnit.active}=1 and ${hrOrganizationUnit.id} in (select value from json_each(${JSON.stringify(ids)})))=${new Set(ids).size}`,
    'An applicant condition references an unavailable company attribute.'
  );
}

/** Validate referenced tenant resources on publication, never accept foreign IDs. */
export async function validateWorkflowReferences(
  ctx: HrContext,
  definition: LeaveWorkflowDefinition
) {
  const options = await workflowOptions(ctx);
  const guards: AtomicStep[] = [];
  for (const route of definition.routes) {
    for (const rule of route.applicant?.rules ?? []) {
      if (rule.field === 'personId') {
        for (const id of rule.values)
          guards.push(...(await loadApplicantFacts(ctx, id)).guards());
      } else {
        if (['departmentId', 'positionId', 'groupId'].includes(rule.field))
          guards.push(
            organizationReferencesGuard(
              ctx,
              rule.field.replace('Id', ''),
              rule.values
            )
          );
        const values =
          rule.field === 'role'
            ? options.roles
            : rule.field === 'departmentId'
              ? options.departments
              : rule.field === 'positionId'
                ? options.positions
                : rule.field === 'groupId'
                  ? options.groups
                  : options.customRoles;
        if (
          rule.values.some(
            (id) => !values.some((v: { id: string }) => v.id === id)
          )
        )
          throw new HrError(
            'An applicant condition references an unavailable company attribute.'
          );
      }
    }
    for (const step of route.steps) {
      if (step.approvers.kind === 'positions')
        guards.push(
          organizationReferencesGuard(
            ctx,
            'position',
            step.approvers.positionIds!
          )
        );
      if (
        step.approvers.kind === 'positions' &&
        step.approvers.positionIds!.some(
          (id) => !options.positions.some((p) => p.id === id)
        )
      )
        throw new HrError(
          'An applicant condition references an unavailable company attribute.'
        );
      const eligible = workflowApproverCondition(
        ctx,
        undefined,
        step.approvers,
        []
      );
      guards.push(
        companyGuard(
          ctx,
          step.approvers.kind === 'users'
            ? sql`(select count(*) from ${hrMembership} where ${eligible})=${new Set(step.approvers.userIds).size}`
            : sql`exists(select 1 from ${hrMembership} where ${eligible})`,
          'An approval stage has no eligible company approver. Configure approvers before publishing.'
        )
      );
      const members = await db()
        .select({ userId: hrMembership.userId })
        .from(hrMembership)
        .where(workflowApproverCondition(ctx, undefined, step.approvers, []));
      if (
        step.approvers.kind === 'users'
          ? step.approvers.userIds!.some(
              (id) => !members.some((m: any) => m.userId === id)
            )
          : !members.length
      )
        throw new HrError(
          'An approval stage has no eligible company approver. Configure approvers before publishing.'
        );
    }
  }
  return guards;
}

export async function previewWorkflowDraft(ctx: HrContext, raw: unknown) {
  await manage(ctx);
  const data = z
    .object({
      definition: workflowDefinition,
      personId: identifier,
      leaveType: z.enum(['annual', 'sick', 'unpaid', 'other']),
      durationMinutes: z.number().int().min(1).max(44640),
      startOn: z.iso.date(),
      endOn: z.iso.date(),
    })
    .strict()
    .parse(raw);
  const start = Date.parse(data.startOn + 'T00:00:00Z'),
    end = Date.parse(data.endOn + 'T00:00:00Z');
  if (end < start || end - start > 30 * 86400000)
    throw new HrError('Leave must cover between 1 and 31 calendar dates.');
  const days = Array.from({ length: (end - start) / 86400000 + 1 }, (_, i) =>
    new Date(start + i * 86400000).toISOString().slice(0, 10)
  );
  const resolved = await resolveWorkflow(
    ctx,
    data.definition,
    data.personId,
    data,
    days,
    false
  );
  // Do not present a routing decision assembled from facts that changed
  // during the read. Submission performs its own independent validation.
  await atomic(() => [
    permissionGuard(ctx),
    leaveHttpSessionGuard(ctx),
    ...resolved.applicant.guards(),
    ...resolved.approverGuards,
  ]);
  return resolved.result;
}
