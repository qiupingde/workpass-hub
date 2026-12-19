import { and, eq, sql, type SQL } from 'drizzle-orm';

import {
  hrAssignment,
  hrMembership,
  hrPerson,
} from '@/config/db/hr-core-schema';
import {
  hrOrganizationUnit,
  hrPersonOrganization,
} from '@/config/db/hr-org-schema';
import { hrTenantRolePolicy } from '@/config/db/hr-tenant-templates-schema';
import { user } from '@/config/db/schema';
import type { LeaveApproverRule } from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';

/** Correlated to hrMembership; matches H's baseline and editable permission
 * policy semantics. Explicit workflow selection alone cannot override revocation. */
export function workflowApprovalPermission(companyId: string): SQL {
  return sql`(${hrMembership.role}='admin' or (${hrMembership.role} in ('hr','caseworker','finance','foreman','employee') and (not exists(select 1 from ${hrTenantRolePolicy} where ${hrTenantRolePolicy.companyId}=${companyId} and ${hrTenantRolePolicy.role}=${hrMembership.role}) or exists(select 1 from ${hrTenantRolePolicy} where ${hrTenantRolePolicy.companyId}=${companyId} and ${hrTenantRolePolicy.role}=${hrMembership.role} and exists(select 1 from json_each(case when json_type(case when json_valid(${hrTenantRolePolicy.permissionsJson}) then ${hrTenantRolePolicy.permissionsJson} else 'null' end)='array' then ${hrTenantRolePolicy.permissionsJson} else '[]' end) where value='leave.approve')))))`;
}

/** Correlated to hrMembership. Used identically for preview and atomic submit. */
export function workflowApproverCondition(
  ctx: HrContext,
  personId: string | undefined,
  selector: LeaveApproverRule,
  days: string[],
  excludeActor = true
): SQL {
  const selectorCondition =
    selector.kind === 'users'
      ? sql`${hrMembership.userId} in (select value from json_each(${JSON.stringify(selector.userIds ?? [])}))`
      : selector.kind === 'roles'
        ? sql`${hrMembership.role} in (select value from json_each(${JSON.stringify(selector.roleIds ?? [])}))`
        : selector.kind === 'positions'
          ? sql`exists(select 1 from ${hrPersonOrganization} join ${hrOrganizationUnit} on ${hrOrganizationUnit.id}=${hrPersonOrganization.positionId} and ${hrOrganizationUnit.companyId}=${ctx.companyId} and ${hrOrganizationUnit.active}=1 and ${hrOrganizationUnit.kind}='position' where ${hrPersonOrganization.companyId}=${ctx.companyId} and ${hrPersonOrganization.personId}=${hrMembership.personId} and ${hrOrganizationUnit.id} in (select value from json_each(${JSON.stringify(selector.positionIds ?? [])})))`
          : selector.kind === 'hr'
            ? sql`${hrMembership.role} in ('admin','hr')`
            : and(
                eq(hrMembership.role, 'foreman'),
                personId
                  ? sql`not exists(select 1 from json_each(${JSON.stringify(days)}) day where not exists(select 1 from ${hrAssignment} where ${hrAssignment.companyId}=${ctx.companyId} and ${hrAssignment.personId}=${personId} and ${hrAssignment.foremanUserId}=${hrMembership.userId} and ${hrAssignment.startOn}<=day.value and (${hrAssignment.endOn} is null or ${hrAssignment.endOn}>=day.value)))`
                  : undefined
              )!;
  return and(
    eq(hrMembership.companyId, ctx.companyId),
    eq(hrMembership.active, true),
    sql`exists(select 1 from ${user} where ${user.id}=${hrMembership.userId} and ${user.type}='user')`,
    workflowApprovalPermission(ctx.companyId),
    personId && excludeActor
      ? sql`${hrMembership.userId}<>${ctx.userId}`
      : undefined,
    sql`(${hrMembership.personId} is null or exists(select 1 from ${hrPerson} where ${hrPerson.id}=${hrMembership.personId} and ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.status}<>'inactive' ${personId ? sql`and ${hrPerson.id}<>${personId}` : sql``}))`,
    selectorCondition
  )!;
}
