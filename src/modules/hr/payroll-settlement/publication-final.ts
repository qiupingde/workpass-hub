import { and, sql } from 'drizzle-orm';

import { tenantDomainGuardPredicate } from '@/core/tenant-domains/guard';
import { hrMembership } from '@/config/db/hr-core-schema';
import { hrTenantRolePolicy } from '@/config/db/hr-tenant-templates-schema';
import type { HrContext } from '@/config/hr/types';

import { contextAuthorization } from '../core';

/** Same tenant, member and role version constraints used for authorized writes. */
export function finalEmployeeAuthorization(ctx: HrContext) {
  const authorization = contextAuthorization(ctx);
  return and(
    tenantDomainGuardPredicate(ctx.companyId),
    sql`exists(select 1 from ${hrMembership} m where m.id=${ctx.membershipId} and m.company_id=${ctx.companyId} and m.user_id=${ctx.userId} and m.active=1 and m.role=${ctx.role} and m.person_id is ${ctx.personId ?? null} ${authorization ? sql`and m.version=${authorization.membershipVersion}` : sql``})`,
    authorization?.roleVersion
      ? sql`exists(select 1 from ${hrTenantRolePolicy} p where p.company_id=${ctx.companyId} and p.role=${ctx.role} and p.version=${authorization.roleVersion})`
      : sql`not exists(select 1 from ${hrTenantRolePolicy} p where p.company_id=${ctx.companyId} and p.role=${ctx.role})`
  )!;
}
