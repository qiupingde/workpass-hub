import { and, desc, eq, sql, type SQLWrapper } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import { tenantDomainGuardPredicate } from '@/core/tenant-domains/guard';
import {
  assertTenantCompany,
  getTenantRequestBinding,
} from '@/core/tenant-domains/scope';
import {
  hrApplication,
  hrApplicationSnapshot,
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrDocument,
  hrEmployment,
  hrMembership,
  hrPerson,
  hrPersonSelfAccess,
  hrPersonTag,
  hrRecord,
  hrSite,
  hrTag,
  hrTask,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import { hrOnboardingDraft } from '@/config/db/hr-onboarding-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import { hrTenantRolePolicy } from '@/config/db/hr-tenant-templates-schema';
import { user } from '@/config/db/schema';
import {
  canGrantRole,
  HR_ROLES,
  permissionsForRole,
  type HrRole,
} from '@/config/hr/permissions';
import { effectiveRolePermissions } from '@/config/hr/tenant-templates';
import {
  APPLICATION_STATUSES,
  RECORD_KINDS,
  type HrContext,
  type HrWorkspace,
} from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { day } from './schemas';

export class HrError extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message);
    this.name = 'HrError';
  }
}

export const now = () => Date.now();

export const singaporeToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

export function assertPermission(ctx: HrContext, permission: string) {
  if (!ctx.permissions.includes(permission))
    throw new HrError(`Permission denied: ${permission}`, 403);
}

export type AuthoritativeHrContext = HrContext & {
  authorization: { membershipVersion: number; roleVersion: number };
};

/** Additive metadata preserves the legacy HrContext shape. Old hand-built
 * internal contexts may only operate while their role has no custom policy. */
export function contextAuthorization(ctx: HrContext) {
  return (ctx as Partial<AuthoritativeHrContext>).authorization;
}

export async function assertCurrentContext(ctx: HrContext) {
  const fresh = await getContext(ctx.userId, ctx.companyId);
  const expected = contextAuthorization(ctx);
  if (
    fresh.membershipId !== ctx.membershipId ||
    fresh.role !== ctx.role ||
    fresh.personId !== ctx.personId ||
    fresh.permissions.join('|') !== ctx.permissions.join('|') ||
    (fresh.selfPayslipEnabled ?? true) !== (ctx.selfPayslipEnabled ?? true) ||
    (expected &&
      (fresh.authorization.membershipVersion !== expected.membershipVersion ||
        fresh.authorization.roleVersion !== expected.roleVersion))
  )
    throw new HrError(
      'Membership or role permissions changed. Reload and try again.',
      409
    );
  return fresh;
}

export function permissionGuard(ctx: HrContext): AtomicStep {
  assertTenantCompany(ctx.companyId);
  const authorization = contextAuthorization(ctx);
  return guard({
    table: hrCompany,
    column: 'id',
    where: eq(hrCompany.id, ctx.companyId),
    require: and(
      tenantDomainGuardPredicate(ctx.companyId),
      sql`exists (select 1 from ${hrMembership} where ${hrMembership.id} = ${ctx.membershipId}
        and ${hrMembership.companyId} = ${ctx.companyId} and ${hrMembership.userId} = ${ctx.userId}
        and ${hrMembership.active} = 1 and ${hrMembership.role} = ${ctx.role}
        and (case when ${hrMembership.selfPayslipEnabled}=1 and (${hrMembership.personId} is null or (exists(select 1 from ${hrPerson} p where p.company_id=${ctx.companyId} and p.id=${hrMembership.personId}) and not exists(select 1 from ${hrPersonSelfAccess} a where a.company_id=${ctx.companyId} and a.person_id=${hrMembership.personId} and a.payslip_enabled=0))) then 1 else 0 end) = ${ctx.selfPayslipEnabled !== false ? 1 : 0}
        ${ctx.personId !== undefined ? sql`and ${hrMembership.personId} is ${ctx.personId}` : sql``}
        ${authorization ? sql`and ${hrMembership.version} = ${authorization.membershipVersion}` : sql``})`,
      authorization?.roleVersion
        ? sql`exists (select 1 from ${hrTenantRolePolicy} where ${hrTenantRolePolicy.companyId} = ${ctx.companyId}
            and ${hrTenantRolePolicy.role} = ${ctx.role} and ${hrTenantRolePolicy.version} = ${authorization.roleVersion})`
        : sql`not exists (select 1 from ${hrTenantRolePolicy} where ${hrTenantRolePolicy.companyId} = ${ctx.companyId} and ${hrTenantRolePolicy.role} = ${ctx.role})`
    )!,
    message: 'Membership changed. Reload and try again.',
  });
}

export async function getCompanies(userId: string) {
  const binding = getTenantRequestBinding();
  const rows = await db()
    .select({ company: hrCompany })
    .from(hrMembership)
    .innerJoin(hrCompany, eq(hrMembership.companyId, hrCompany.id))
    .where(
      and(
        eq(hrMembership.userId, userId),
        eq(hrMembership.active, true),
        binding?.companyId ? eq(hrCompany.id, binding.companyId) : undefined
      )
    );
  return rows.map((r: { company: typeof hrCompany.$inferSelect }) => r.company);
}

export async function getContext(
  userId: string,
  companyId: string
): Promise<AuthoritativeHrContext> {
  assertTenantCompany(companyId);
  const [row] = await db()
    .select({
      membership: hrMembership,
      personId: hrPerson.id,
      payslipEnabled: hrPersonSelfAccess.payslipEnabled,
    })
    .from(hrMembership)
    .leftJoin(
      hrPerson,
      and(
        eq(hrPerson.companyId, hrMembership.companyId),
        eq(hrPerson.id, hrMembership.personId)
      )
    )
    .leftJoin(
      hrPersonSelfAccess,
      and(
        eq(hrPersonSelfAccess.companyId, hrMembership.companyId),
        eq(hrPersonSelfAccess.personId, hrMembership.personId)
      )
    )
    .where(
      and(
        eq(hrMembership.userId, userId),
        eq(hrMembership.companyId, companyId),
        eq(hrMembership.active, true)
      )
    );
  const m = row?.membership;
  if (!m || !HR_ROLES.includes(m.role))
    throw new HrError('Company access denied', 403);
  const [policy] = await db()
    .select()
    .from(hrTenantRolePolicy)
    .where(
      and(
        eq(hrTenantRolePolicy.companyId, companyId),
        eq(hrTenantRolePolicy.role, m.role)
      )
    );
  return {
    userId,
    companyId,
    membershipId: m.id,
    personId: m.personId,
    role: m.role,
    selfPayslipEnabled:
      m.selfPayslipEnabled &&
      (!m.personId || (!!row.personId && row.payslipEnabled !== false)),
    permissions: effectiveRolePermissions(
      m.role as HrRole,
      policy?.permissionsJson
    ),
    authorization: {
      membershipVersion: m.version,
      roleVersion: policy?.version ?? 0,
    },
  };
}

export async function scoped(ctx: HrContext, table: any, id: string) {
  if (!id) throw new HrError('Record ID required');
  const [row] = await db()
    .select()
    .from(table)
    .where(and(eq(table.id, id), eq(table.companyId, ctx.companyId)));
  if (!row) throw new HrError('Record not found in this company', 404);
  return row;
}

/** A foreman's personnel scope is one dated rule shared with the mobile roster
 * and timesheets: an assignment they supervise that covers `on` (default:
 * today in Singapore). Out-of-scope people get the same 404 as missing people
 * so foremen cannot probe which IDs exist in the company. */
export function foremanAssignmentCondition(
  ctx: HrContext,
  personId: string | SQLWrapper,
  on: string
) {
  return sql`exists (select 1 from ${hrAssignment} where ${hrAssignment.companyId} = ${ctx.companyId} and ${hrAssignment.personId} = ${personId} and ${hrAssignment.foremanUserId} = ${ctx.userId} and ${hrAssignment.startOn} <= ${on} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn} >= ${on}))`;
}

export async function requirePerson(
  ctx: HrContext,
  id: string,
  options: { on?: string } = {}
) {
  if (ctx.role === 'employee' && (!ctx.personId || ctx.personId !== id))
    throw new HrError('You may only access your linked employee profile', 403);
  if (ctx.role === 'foreman' && ctx.personId !== id) {
    const on = day.parse(options.on ?? singaporeToday());
    const [p] = await db()
      .select()
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.id, id),
          eq(hrPerson.companyId, ctx.companyId),
          foremanAssignmentCondition(ctx, hrPerson.id, on)
        )
      );
    if (!p) throw new HrError('Record not found in this company', 404);
    return p;
  }
  return scoped(ctx, hrPerson, id);
}

/** Self-service creates new work only for a non-deactivated personnel profile.
 * Historical reads, HR corrections and finishing an open clock remain separate.
 */
export async function requireActivePerson(ctx: HrContext, id: string) {
  const person =
    ctx.personId === id
      ? await scoped(ctx, hrPerson, id)
      : await requirePerson(ctx, id);
  if (person.status === 'inactive')
    throw new HrError('Employee profile is inactive. Contact HR.', 403);
  return person;
}

export function activePersonGuard(
  ctx: HrContext,
  personId: string
): AtomicStep {
  return guard({
    table: hrCompany,
    column: 'id',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists (select 1 from ${hrPerson} where ${hrPerson.id} = ${personId} and ${hrPerson.companyId} = ${ctx.companyId} and ${hrPerson.status} <> 'inactive')`,
    message: 'Employee profile is inactive. Contact HR.',
  });
}

export async function requireSite(ctx: HrContext, id: string) {
  return scoped(ctx, hrSite, id);
}

export async function requireApplication(
  ctx: HrContext,
  id: string,
  personId?: string
) {
  const a = await scoped(ctx, hrApplication, id);
  if (personId && a.personId !== personId)
    throw new HrError('Application belongs to another person');
  return a;
}

export async function validateAssignment(
  ctx: HrContext,
  personId: string,
  siteId: string,
  date: string
) {
  day.parse(date);
  await requirePerson(ctx, personId, { on: date });
  await requireSite(ctx, siteId);
  const rows = await db()
    .select()
    .from(hrAssignment)
    .where(
      and(
        eq(hrAssignment.companyId, ctx.companyId),
        eq(hrAssignment.personId, personId),
        eq(hrAssignment.siteId, siteId)
      )
    );
  const match = rows.find(
    (a: typeof hrAssignment.$inferSelect) =>
      a.startOn <= date &&
      (!a.endOn || a.endOn >= date) &&
      (ctx.role !== 'foreman' || a.foremanUserId === ctx.userId)
  );
  if (!match)
    throw new HrError('No matching site assignment for this date', 403);
  return match;
}

export async function requireMember(
  ctx: HrContext,
  userId: string | null | undefined,
  roles?: string[]
) {
  if (!userId) return;
  const [m] = await db()
    .select()
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, ctx.companyId),
        eq(hrMembership.userId, userId),
        eq(hrMembership.active, true)
      )
    );
  if (!m || (roles && !roles.includes(m.role)))
    throw new HrError(
      'Responsible user must have an active matching company role'
    );
  return m;
}
