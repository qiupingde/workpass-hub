import { and, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { guard, type AtomicStep } from '@/core/db/atomic';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrOrganizationUnit,
  hrPersonOrganization,
} from '@/config/db/hr-org-schema';
import type { HrContext } from '@/config/hr/types';

import {
  assertPermission,
  getContext,
  HrError,
  requirePerson,
  scoped,
} from '../core/context';

export const ORGANIZATION_KINDS = ['department', 'position', 'group'] as const;
export type OrganizationKind = (typeof ORGANIZATION_KINDS)[number];
export const identifier = z.string().trim().min(1).max(100);
export const version = z.number().int().min(0);
export const groupIds = z
  .array(identifier)
  .max(50)
  .refine(
    (ids) => new Set(ids).size === ids.length,
    'Employee groups must be unique.'
  );
export const changed = 'Organization details changed. Refresh and try again.';

/** Always use the fresh effective permissions; never authorize using a caller's old array. */
export async function organizationManager(ctx: HrContext) {
  const fresh = await getContext(ctx.userId, ctx.companyId);
  if (
    fresh.membershipId !== ctx.membershipId ||
    fresh.role !== ctx.role ||
    fresh.personId !== ctx.personId
  )
    throw new HrError('Membership changed. Reload and try again.', 409);
  assertPermission(fresh, 'organization.manage');
  return fresh;
}

export function companyGuard(ctx: HrContext, require: SQL): AtomicStep {
  return guard({
    table: hrCompany,
    column: 'id',
    where: eq(hrCompany.id, ctx.companyId),
    require,
    message: changed,
  });
}

export async function organizationPerson(ctx: HrContext, personId: string) {
  identifier.parse(personId);
  if (
    !(ctx.personId === personId && ctx.permissions.includes('self.read')) &&
    !ctx.permissions.includes('person.read') &&
    !ctx.permissions.includes('organization.manage') &&
    !ctx.permissions.includes('leave.manage')
  )
    throw new HrError('Permission denied: organization details', 403);
  const person = (
    ctx.personId === personId && ctx.permissions.includes('self.read')
      ? await scoped(ctx, hrPerson, personId)
      : await requirePerson(ctx, personId)
  ) as typeof hrPerson.$inferSelect;
  if (person.status === 'inactive')
    throw new HrError('Employee profile is inactive. Contact HR.', 403);
  return person;
}

export async function profileRow(ctx: HrContext, personId: string) {
  const [row] = await db()
    .select()
    .from(hrPersonOrganization)
    .where(
      and(
        eq(hrPersonOrganization.companyId, ctx.companyId),
        eq(hrPersonOrganization.personId, personId)
      )
    )
    .limit(1);
  return row as typeof hrPersonOrganization.$inferSelect | undefined;
}

export function profileDto(
  personId: string,
  row?: typeof hrPersonOrganization.$inferSelect
) {
  return {
    personId,
    departmentId: row?.departmentId ?? null,
    positionId: row?.positionId ?? null,
    groupIds: row ? groupIds.parse(JSON.parse(row.groupIdsJson)) : [],
    version: row?.version ?? 0,
  };
}

export function profileVersionCondition(
  ctx: HrContext,
  personId: string,
  expected: number
) {
  return expected === 0
    ? sql`not exists (select 1 from ${hrPersonOrganization} where ${hrPersonOrganization.companyId} = ${ctx.companyId} and ${hrPersonOrganization.personId} = ${personId})`
    : sql`exists (select 1 from ${hrPersonOrganization} where ${hrPersonOrganization.companyId} = ${ctx.companyId} and ${hrPersonOrganization.personId} = ${personId} and ${hrPersonOrganization.version} = ${expected})`;
}

export function unitVersionCondition(
  ctx: HrContext,
  unitId: string,
  expected: number
) {
  return expected === 0
    ? sql`not exists (select 1 from ${hrOrganizationUnit} where ${hrOrganizationUnit.id} = ${unitId} and ${hrOrganizationUnit.companyId} = ${ctx.companyId})`
    : sql`exists (select 1 from ${hrOrganizationUnit} where ${hrOrganizationUnit.id} = ${unitId} and ${hrOrganizationUnit.companyId} = ${ctx.companyId} and ${hrOrganizationUnit.version} = ${expected})`;
}
