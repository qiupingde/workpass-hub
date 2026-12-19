import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAuditLog, hrCompany } from '@/config/db/hr-core-schema';
import {
  hrTenantRolePolicy,
  hrTenantTemplateApplication,
  hrTenantTemplateRequest,
} from '@/config/db/hr-tenant-templates-schema';
import { HR_ROLES, type HrRole } from '@/config/hr/permissions';
import {
  editableRolePermissions,
  effectiveRolePermissions,
  lockedRolePermissions,
  rolePermissionCeiling,
  TENANT_TEMPLATES,
  tenantTemplate,
} from '@/config/hr/tenant-templates';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

// These are shared HR tenant/auth primitives, not a second authorization system.
import { auditLogValues } from '../core/audit';
import { scopedCompany } from '../core/company';
import {
  assertCurrentContext,
  assertPermission,
  getContext,
  HrError,
  permissionGuard,
} from '../core/context';
import { templatePayloadHash } from './persistence';

const selectionSchema = z.object({
  templateId: z.string().min(1).max(60),
  templateVersion: z.number().int().positive(),
});
const requestKeySchema = z
  .string()
  .min(8)
  .max(100)
  .regex(/^[a-zA-Z0-9_-]+$/);

export function templateCatalog() {
  return structuredClone(TENANT_TEMPLATES);
}

function selectedTemplate(input: unknown) {
  const selection = selectionSchema.parse(input);
  const template = tenantTemplate(
    selection.templateId,
    selection.templateVersion
  );
  if (!template) throw new HrError('Unknown company template version.', 400);
  return template;
}
function rolePolicy(
  role: HrRole,
  row?: typeof hrTenantRolePolicy.$inferSelect
) {
  return {
    role,
    permissions: effectiveRolePermissions(role, row?.permissionsJson),
    editablePermissions: editableRolePermissions(role),
    lockedPermissions: lockedRolePermissions(role),
    version: row?.version ?? 0,
    templateId: row?.templateId ?? null,
    templateVersion: row?.templateVersion ?? null,
  };
}
export async function getRolePolicies(ctx: HrContext) {
  assertPermission(ctx, 'tenant.roles.manage');
  const rows = await db()
    .select()
    .from(hrTenantRolePolicy)
    .where(eq(hrTenantRolePolicy.companyId, ctx.companyId));
  return HR_ROLES.map((role) =>
    rolePolicy(
      role,
      rows.find((r: typeof hrTenantRolePolicy.$inferSelect) => r.role === role)
    )
  );
}
export async function getTemplateApplications(ctx: HrContext) {
  assertPermission(ctx, 'tenant.templates.manage');
  const rows = await db()
    .select()
    .from(hrTenantTemplateApplication)
    .where(eq(hrTenantTemplateApplication.companyId, ctx.companyId))
    .orderBy(desc(hrTenantTemplateApplication.createdAt))
    .limit(100);
  return rows.map((r: typeof hrTenantTemplateApplication.$inferSelect) => ({
    id: r.id,
    templateId: r.templateId,
    templateVersion: r.templateVersion,
    createdRoles: JSON.parse(r.createdRolesJson) as string[],
    createdAt: r.createdAt,
  }));
}
export async function previewTenantTemplate(ctx: HrContext, input: unknown) {
  const fresh = await assertCurrentContext(ctx);
  assertPermission(fresh, 'tenant.templates.manage');
  const template = selectedTemplate(input);
  const company = await scopedCompany(fresh);
  const rows = await db()
    .select()
    .from(hrTenantRolePolicy)
    .where(eq(hrTenantRolePolicy.companyId, fresh.companyId));
  const present = new Set(
    rows.map((r: typeof hrTenantRolePolicy.$inferSelect) => r.role)
  );
  return {
    template: structuredClone(template),
    companyVersion: company.version,
    rolesToCreate: template.roles
      .filter((r) => !present.has(r.role))
      .map((r) => r.role),
    rolesPreserved: template.roles
      .filter((r) => present.has(r.role))
      .map((r) => r.role),
  };
}
export async function applyTenantTemplate(ctx: HrContext, input: unknown) {
  const fresh = await assertCurrentContext(ctx);
  assertPermission(fresh, 'tenant.templates.manage');
  const p = selectionSchema
    .extend({
      companyVersion: z.number().int().positive(),
      idempotencyKey: requestKeySchema,
    })
    .parse(input);
  const template = selectedTemplate(p);
  const payloadHash = templatePayloadHash({
    templateId: template.id,
    templateVersion: template.version,
  });
  const replay = async () => {
    const [receipt] = await db()
      .select()
      .from(hrTenantTemplateRequest)
      .where(
        and(
          eq(hrTenantTemplateRequest.companyId, fresh.companyId),
          eq(hrTenantTemplateRequest.requestKey, p.idempotencyKey)
        )
      );
    if (receipt && receipt.payloadHash !== payloadHash)
      throw new HrError(
        'This request key was already used for different settings.',
        409
      );
    const rows = await db()
      .select()
      .from(hrTenantTemplateApplication)
      .where(eq(hrTenantTemplateApplication.companyId, fresh.companyId));
    const keyed = rows.find(
      (r: typeof hrTenantTemplateApplication.$inferSelect) =>
        r.id === receipt?.applicationId || r.requestKey === p.idempotencyKey
    );
    if (keyed && keyed.payloadHash !== payloadHash)
      throw new HrError(
        'This request key was already used for different settings.',
        409
      );
    return (
      keyed ??
      rows.find(
        (r: typeof hrTenantTemplateApplication.$inferSelect) =>
          r.templateId === template.id && r.templateVersion === template.version
      )
    );
  };
  const result = (
    r: typeof hrTenantTemplateApplication.$inferSelect,
    reused: boolean
  ) => ({
    id: r.id,
    templateId: r.templateId,
    templateVersion: r.templateVersion,
    createdRoles: JSON.parse(r.createdRolesJson) as string[],
    reused,
  });
  const reuse = async (
    application: typeof hrTenantTemplateApplication.$inferSelect
  ) => {
    // Bind even a new retry key to an already-applied template. Re-resolve after
    // a concurrent winner may have installed the administrator policy.
    const current = await getContext(fresh.userId, fresh.companyId);
    assertPermission(current, 'tenant.templates.manage');
    await atomic((q) => [
      permissionGuard(current),
      q
        .insert(hrTenantTemplateRequest)
        .values({
          id: getUuid(),
          companyId: current.companyId,
          requestKey: p.idempotencyKey,
          payloadHash,
          applicationId: application.id,
          createdAt: Date.now(),
        })
        .onConflictDoNothing(),
    ]);
    const bound = await replay(); // Reject a concurrent key collision with a different payload.
    if (!bound || bound.id !== application.id)
      throw new HrError(
        'This request key was already used for different settings.',
        409
      );
    return result(bound, true);
  };
  const existing = await replay();
  if (existing) return reuse(existing);
  const preview = await previewTenantTemplate(fresh, p);
  if (preview.companyVersion !== p.companyVersion)
    throw new HrError(
      'Company settings changed. Refresh the template preview.',
      409
    );
  const timestamp = Date.now();
  const application = {
    id: getUuid(),
    companyId: fresh.companyId,
    templateId: template.id,
    templateVersion: template.version,
    requestKey: p.idempotencyKey,
    payloadHash,
    createdRolesJson: JSON.stringify(preview.rolesToCreate),
    actorUserId: fresh.userId,
    createdAt: timestamp,
  };
  try {
    await atomic((q) => [
      permissionGuard(fresh),
      guard({
        table: hrCompany,
        // Distinguish the company-version guard from permissionGuard in
        // SQLite/D1 batch errors, which identify the failing NOT NULL column.
        column: 'name',
        where: eq(hrCompany.id, fresh.companyId),
        require: eq(hrCompany.version, p.companyVersion),
        message: 'Company settings changed. Refresh the template preview.',
      }),
      ...template.roles
        .filter((r) => preview.rolesToCreate.includes(r.role))
        .map((r) =>
          q.insert(hrTenantRolePolicy).values({
            id: getUuid(),
            companyId: fresh.companyId,
            role: r.role,
            permissionsJson: JSON.stringify(r.permissions),
            version: 1,
            templateId: template.id,
            templateVersion: template.version,
            createdAt: timestamp,
            updatedAt: timestamp,
          })
        ),
      q.insert(hrTenantTemplateApplication).values(application),
      q.insert(hrTenantTemplateRequest).values({
        id: getUuid(),
        companyId: fresh.companyId,
        requestKey: p.idempotencyKey,
        payloadHash,
        applicationId: application.id,
        createdAt: timestamp,
      }),
      q
        .update(hrCompany)
        .set({ version: p.companyVersion + 1, updatedAt: timestamp })
        .where(eq(hrCompany.id, fresh.companyId)),
      q.insert(hrAuditLog).values(
        auditLogValues(fresh, {
          entityType: 'tenant_template',
          entityId: application.id,
          action: 'tenant.template.apply',
          after: {
            templateId: template.id,
            templateVersion: template.version,
            createdRoles: preview.rolesToCreate,
            preservedRoles: preview.rolesPreserved,
          },
          sensitivity: 'admin',
        })
      ),
    ]);
  } catch (error) {
    const concurrent = await replay();
    if (concurrent) return reuse(concurrent);
    throw error;
  }
  return result(application, false);
}

export async function saveTenantRole(ctx: HrContext, input: unknown) {
  const fresh = await assertCurrentContext(ctx);
  assertPermission(fresh, 'tenant.roles.manage');
  const p = z
    .object({
      role: z.enum(HR_ROLES),
      version: z.number().int().nonnegative(),
      permissions: z.array(z.string().max(100)).max(100),
    })
    .parse(input);
  if (p.role === 'admin')
    throw new HrError(
      'Company administrator permissions are fixed to preserve administration access.',
      400
    );
  const ceiling = rolePermissionCeiling(p.role);
  const locked = lockedRolePermissions(p.role);
  if (
    new Set(p.permissions).size !== p.permissions.length ||
    p.permissions.some((v) => !ceiling.includes(v as any)) ||
    locked.some((v) => !p.permissions.includes(v))
  )
    throw new HrError(
      'Only the displayed configurable permissions can be changed within this role.',
      400
    );
  const [old] = await db()
    .select()
    .from(hrTenantRolePolicy)
    .where(
      and(
        eq(hrTenantRolePolicy.companyId, fresh.companyId),
        eq(hrTenantRolePolicy.role, p.role)
      )
    );
  if ((old?.version ?? 0) !== p.version)
    throw new HrError('Role permissions changed. Reload and try again.', 409);
  const permissions = ceiling.filter((v) => p.permissions.includes(v));
  const company = await scopedCompany(fresh);
  const timestamp = Date.now();
  const row = {
    id: old?.id ?? getUuid(),
    companyId: fresh.companyId,
    role: p.role,
    permissionsJson: JSON.stringify(permissions),
    version: p.version + 1,
    templateId: old?.templateId ?? null,
    templateVersion: old?.templateVersion ?? null,
    createdAt: old?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };
  await atomic((q) => [
    permissionGuard(fresh),
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, fresh.companyId),
      require: and(
        eq(hrCompany.version, company.version),
        old
          ? sql`exists (select 1 from ${hrTenantRolePolicy} where ${hrTenantRolePolicy.companyId} = ${fresh.companyId} and ${hrTenantRolePolicy.role} = ${p.role} and ${hrTenantRolePolicy.version} = ${p.version})`
          : sql`not exists (select 1 from ${hrTenantRolePolicy} where ${hrTenantRolePolicy.companyId} = ${fresh.companyId} and ${hrTenantRolePolicy.role} = ${p.role})`
      )!,
      message: 'Role permissions changed. Reload and try again.',
    }),
    old
      ? q
          .update(hrTenantRolePolicy)
          .set(row)
          .where(
            and(
              eq(hrTenantRolePolicy.id, old.id),
              eq(hrTenantRolePolicy.companyId, fresh.companyId)
            )
          )
      : q.insert(hrTenantRolePolicy).values(row),
    q
      .update(hrCompany)
      .set({ version: company.version + 1, updatedAt: timestamp })
      .where(eq(hrCompany.id, fresh.companyId)),
    q.insert(hrAuditLog).values(
      auditLogValues(fresh, {
        entityType: 'tenant_role',
        entityId: row.id,
        action: 'tenant.role.save',
        before: rolePolicy(p.role, old),
        after: rolePolicy(p.role, row),
        sensitivity: 'admin',
      })
    ),
  ]);
  return rolePolicy(p.role, row);
}
