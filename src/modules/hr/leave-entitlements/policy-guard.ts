import { sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrLeavePolicy } from '@/config/db/hr-leave-management-schema';
import type { LeavePolicyDefinition } from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';

import { entitlementGuard, HrError } from './shared';

export async function prepareFundingPolicyGuard(
  ctx: HrContext,
  policyKey: string,
  definition: LeavePolicyDefinition
) {
  const f = definition.funding;
  const compatible = sql`not exists(select 1 from ${hrLeavePolicy} where ${hrLeavePolicy.companyId}=${ctx.companyId} and ${hrLeavePolicy.key}=${policyKey} and ${hrLeavePolicy.status}='published' and (
 coalesce(json_extract(${hrLeavePolicy.definitionJson},'$.funding.kind'),'legacy_aggregate')<>${f?.kind ?? 'legacy_aggregate'}
 or (${f ? 1 : 0}=1 and (json_extract(${hrLeavePolicy.definitionJson},'$.funding.unit')<>${f?.unit ?? ''} or json_extract(${hrLeavePolicy.definitionJson},'$.entitlementMode')<>${definition.entitlementMode}))))`;
  const [r] = await db()
    .select({ ok: sql<number>`case when ${compatible} then 1 else 0 end` })
    .from(hrLeavePolicy)
    .limit(1);
  if (r && Number(r.ok) !== 1)
    throw new HrError(
      'Funding kind, unit and automatic mode cannot change within a published policy key.'
    );
  return entitlementGuard(
    ctx,
    compatible,
    'Funding kind, unit and automatic mode cannot change within a published policy key.'
  );
}
