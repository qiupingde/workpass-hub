import {
  HR_ROLES,
  permissionsForRole,
  type HrPermission,
  type HrRole,
} from './permissions';

/** Scope and legacy role capabilities stay explicit and immutable. Only writes
 * with a verified permission check and atomic revalidation are configurable.
 * Family read is also configurable and always revalidated at the service boundary. */
export const EDITABLE_TENANT_PERMISSIONS: readonly HrPermission[] = [
  'project_salary.manage',
  'person.write',
  'family.read',
  'family.write',
  'application.write',
  'task.write',
  'site.write',
  'employment.write',
  'record.write',
  'documents.write',
  'tag.write',
  'time.write',
  'time.approve',
  'employee_access.issue',
  'payroll.write',
  'payroll.approve',
  'advance.write',
  'attendance.sites.manage',
  'organization.manage',
  'leave.manage',
  'leave.approve',
];

/** Explicit opt-in: existing HR roles and templates never gain salary access. */
export function rolePermissionCeiling(role: HrRole): HrPermission[] {
  const base = permissionsForRole(role);
  return role === 'hr' ? [...base, 'project_salary.manage'] : base;
}

export function editableRolePermissions(role: HrRole): HrPermission[] {
  return role === 'admin'
    ? []
    : rolePermissionCeiling(role).filter((p) =>
        EDITABLE_TENANT_PERMISSIONS.includes(p)
      );
}
export function lockedRolePermissions(role: HrRole): HrPermission[] {
  const editable = editableRolePermissions(role);
  return permissionsForRole(role).filter((p) => !editable.includes(p));
}
/** Runtime never accepts arbitrary permission strings or permissions belonging
 * to another role. Invalid stored JSON fails closed for configurable writes. */
export function effectiveRolePermissions(
  role: HrRole,
  stored?: string | null
): HrPermission[] {
  if (stored == null || role === 'admin') return permissionsForRole(role);
  let selected: unknown = [];
  try {
    selected = JSON.parse(stored);
  } catch {
    /* preserve locked identity capabilities only */
  }
  const values = Array.isArray(selected) ? selected : [];
  const editable = editableRolePermissions(role);
  return rolePermissionCeiling(role).filter(
    (p) => !editable.includes(p) || values.includes(p)
  );
}

export interface TenantTemplate {
  id: string;
  version: number;
  nameKey: string;
  descriptionKey: string;
  settings: { timezone: string; currency: string };
  roles: {
    role: HrRole;
    permissions: HrPermission[];
    editablePermissions: HrPermission[];
    lockedPermissions: HrPermission[];
  }[];
}
export const TENANT_TEMPLATES: readonly TenantTemplate[] = [
  {
    id: 'standard',
    version: 1,
    nameKey: 'hr.tenant_templates.standard_name',
    descriptionKey: 'hr.tenant_templates.standard_description',
    settings: { timezone: 'Asia/Singapore', currency: 'SGD' },
    roles: HR_ROLES.map((role) => ({
      role,
      permissions: permissionsForRole(role),
      editablePermissions: editableRolePermissions(role),
      lockedPermissions: lockedRolePermissions(role),
    })),
  },
  {
    id: 'restricted',
    version: 1,
    nameKey: 'hr.tenant_templates.restricted_name',
    descriptionKey: 'hr.tenant_templates.restricted_description',
    settings: { timezone: 'Asia/Singapore', currency: 'SGD' },
    roles: HR_ROLES.map((role) => ({
      role,
      permissions: lockedRolePermissions(role),
      editablePermissions: editableRolePermissions(role),
      lockedPermissions: lockedRolePermissions(role),
    })),
  },
];

export function tenantTemplate(
  id: string,
  version: number
): TenantTemplate | undefined {
  return TENANT_TEMPLATES.find((t) => t.id === id && t.version === version);
}
