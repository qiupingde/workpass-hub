import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { claimRequest } from '@/config/db/hr-claim-schema';
import { hrCompany } from '@/config/db/hr-core-schema';
import { hrLeaveSegment } from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type { HrContext } from '@/config/hr/types';

import { claimAuthority } from '../claims/authority';
import { ClaimError } from '../claims/types';
import { permissionGuard } from '../core';
import { leaveReadCondition } from '../leave-management/scope';
import { manager } from './shared';

/** Advisory counts only. Leave is limited to the viewer's current read scope;
 * claims are selected by calendar month, not by exact payroll-window dates. */
export async function pendingPayrollSources(
  ctx: HrContext,
  personId: string,
  startOn: string,
  endOn: string
) {
  await manager(ctx);
  let claimAccess: Awaited<
    ReturnType<ReturnType<typeof claimAuthority>['authorize']>
  > | null = null;
  try {
    claimAccess = await claimAuthority(ctx).authorize(
      { companyId: ctx.companyId, userId: ctx.userId },
      'claim.read',
      personId
    );
  } catch (error) {
    if (!(error instanceof ClaimError) || error.status !== 403) throw error;
  }
  const leaveScope = sql`${leaveReadCondition(ctx)} and ${hrLeaveRequest.personId}=${personId} and ${hrLeaveRequest.status}='pending' and ((${hrLeaveRequest.startOn}<=${endOn} and ${hrLeaveRequest.endOn}>=${startOn}) or exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id=${hrLeaveRequest.id} and ((s.date between ${startOn} and ${endOn}) or (s.business_date between ${startOn} and ${endOn}))))`;
  const claimScope = sql`${claimRequest.companyId}=${ctx.companyId} and ${claimRequest.personId}=${personId} and ${claimRequest.status}='submitted' and ${claimRequest.bucketMonth} between ${startOn.slice(0, 7)} and ${endOn.slice(0, 7)}`;
  const visibleLeave = sql<number>`(select count(*) from ${hrLeaveRequest} where ${leaveScope})`;
  const submittedClaims = sql<number>`(select count(*) from ${claimRequest} where ${claimScope})`;
  // Stable ordered identity/version sets detect replacements that preserve the count.
  // These are used only inside the service and never returned to the client.
  const leaveSet = sql<string>`(select json_group_array(json_array(source_id, source_version)) from (select ${hrLeaveRequest.id} as source_id, ${hrLeaveRequest.version} as source_version from ${hrLeaveRequest} where ${leaveScope} order by ${hrLeaveRequest.id}))`;
  const claimSet = sql<string>`(select json_group_array(json_array(source_id, source_version)) from (select ${claimRequest.id} as source_id, ${claimRequest.version} as source_version from ${claimRequest} where ${claimScope} order by ${claimRequest.id}))`;
  const [row] = await db()
    .select({
      visiblePendingLeave: visibleLeave,
      submittedClaimsInMonths: claimAccess ? submittedClaims : sql<null>`null`,
      leaveSet,
      claimSet: claimAccess ? claimSet : sql<null>`null`,
    })
    .from(hrCompany)
    .where(and(eq(hrCompany.id, ctx.companyId)));
  if (!row) throw new Error('Company unavailable');
  // Recheck the returned aggregates and identity/version sets with authorization.
  // This does not freeze records after the response or guard payroll creation.
  await atomic(() => [
    permissionGuard(ctx),
    ...(claimAccess?.guards ?? []),
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`${visibleLeave}=${Number(row.visiblePendingLeave)} and ${leaveSet}=${row.leaveSet} and ${claimAccess ? sql`${submittedClaims}=${Number(row.submittedClaimsInMonths)} and ${claimSet}=${row.claimSet}` : sql`1=1`}`,
      message:
        'Payroll inputs or sources changed. Preview again before continuing.',
    }),
  ]);
  await manager(ctx);
  return {
    visiblePendingLeave: Number(row.visiblePendingLeave),
    submittedClaimsInMonths:
      row.submittedClaimsInMonths === null
        ? null
        : Number(row.submittedClaimsInMonths),
  };
}
