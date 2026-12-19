import { hasPermission } from '@/modules/rbac/service';

import { HttpError } from './http';

/** Companies (and their first admin) are provisioned by the platform only. */
export const COMPANY_PROVISION_PERMISSION = 'admin.companies.write';

export async function canCreateCompany(userId: string) {
  return hasPermission(userId, COMPANY_PROVISION_PERMISSION);
}

export async function assertCanCreateCompany(userId: string) {
  if (!(await canCreateCompany(userId)))
    throw new HttpError(
      'Companies are created by the platform administrator.',
      403
    );
}
