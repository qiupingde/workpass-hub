import { sql, type SQL } from 'drizzle-orm';

import { hrTenantDomain } from '@/config/db/hr-tenant-domains-schema';

import { assertTenantCompany, getTenantRequestBinding } from './scope';

/** Combine with the existing company-anchored permission guard's require. */
export function tenantDomainGuardPredicate(companyId: string): SQL | undefined {
  assertTenantCompany(companyId);
  const binding = getTenantRequestBinding();
  if (!binding?.companyId) return undefined;
  return sql`exists (select 1 from ${hrTenantDomain} where ${hrTenantDomain.id} = ${binding.domainId} and ${hrTenantDomain.companyId} = ${companyId} and ${hrTenantDomain.hostname} = ${binding.hostname} and ${hrTenantDomain.version} = ${binding.domainVersion} and ${hrTenantDomain.status} = 'enabled' and ${hrTenantDomain.verificationExpiresAt} > ${Date.now()})`;
}
