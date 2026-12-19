import { and, eq, or, sql } from 'drizzle-orm';

import { hrAssignment } from '@/config/db/hr-core-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';

/** Shared by the mobile time list and conflict links. It does not grant write access. */
export function timesheetReadCondition(ctx: HrContext) {
  const permitted =
    ctx.role === 'employee'
      ? ctx.personId
        ? eq(hrTimesheet.personId, ctx.personId)
        : sql`0`
      : ctx.permissions.includes('time.read')
        ? sql`1`
        : sql`0`;
  return and(
    eq(hrTimesheet.companyId, ctx.companyId),
    permitted,
    ctx.role === 'foreman'
      ? ctx.personId
        ? // A foreman's own time is personal self-service, not supervision.
          or(
            eq(hrTimesheet.personId, ctx.personId),
            timesheetAssignmentCondition(ctx)
          )
        : timesheetAssignmentCondition(ctx)
      : undefined
  )!;
}
/** Membership plus valid dated assignment remain prerequisites of the existing commands. */
export function timesheetAssignmentCondition(ctx: HrContext) {
  return sql`exists(select 1 from ${hrAssignment} where ${hrAssignment.companyId}=${ctx.companyId} and ${hrAssignment.personId}=${hrTimesheet.personId} and ${hrAssignment.siteId}=${hrTimesheet.siteId} and ${hrAssignment.startOn}<=${hrTimesheet.date} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn}>=${hrTimesheet.date}) ${ctx.role === 'foreman' ? sql`and ${hrAssignment.foremanUserId}=${ctx.userId}` : sql``})`;
}
