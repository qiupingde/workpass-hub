import { and, desc, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrPerson } from '@/config/db/hr-core-schema';
import {
  hrLeaveManagedRequest,
  hrLeaveTaskReassignment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type { HrContext } from '@/config/hr/types';
import { HrError } from '@/modules/hr/core';
import { candidateOwnerReassignmentHistory } from '@/modules/hr/leave-management/reassignment-owner-history-candidate';

/** Test-only read model. No reason or other employee information is returned. */
export async function candidateOwnerReassignmentNotices(ctx: HrContext) {
  if (
    !ctx.personId ||
    !ctx.permissions.includes('self.read') ||
    !ctx.permissions.includes('self.clock')
  )
    return { items: [], truncated: false };
  const latestVersion = sql<number>`(select h.request_version from ${hrLeaveTaskReassignment} h where h.company_id=${ctx.companyId} and h.request_id=${hrLeaveRequest.id} order by h.request_version desc limit 1)`;
  const latestTime = sql<number>`(select h.created_at from ${hrLeaveTaskReassignment} h where h.company_id=${ctx.companyId} and h.request_id=${hrLeaveRequest.id} order by h.request_version desc limit 1)`;
  const rows = await db()
    .select({
      id: hrLeaveRequest.id,
      personId: hrLeaveRequest.personId,
      name: hrPerson.fullName,
      startOn: hrLeaveRequest.startOn,
      version: hrLeaveRequest.version,
      latestVersion,
      latestTime,
    })
    .from(hrLeaveRequest)
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.companyId, hrLeaveRequest.companyId),
        eq(hrPerson.id, hrLeaveRequest.personId)
      )
    )
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.personId, ctx.personId),
        eq(hrLeaveRequest.status, 'pending'),
        sql`${latestVersion} is not null`,
        sql`exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${hrLeaveRequest.id} and m.calculation_mode='fixed')`
      )
    )
    .orderBy(desc(latestTime), desc(hrLeaveRequest.id))
    .limit(201);
  const result: {
    id: string;
    personId: string;
    name: string;
    startOn: string;
    latestVersion: number;
    latestTime: number;
  }[] = [];
  for (const row of rows.slice(0, 200)) {
    if (
      !Number.isSafeInteger(row.latestVersion) ||
      row.latestVersion < 1 ||
      !Number.isSafeInteger(row.latestTime) ||
      row.latestTime < 1
    )
      continue;
    try {
      const history = await candidateOwnerReassignmentHistory(ctx, row.id);
      if (!history.items.length) continue;
    } catch (error) {
      if (error instanceof HrError && [403, 404, 409].includes(error.status))
        continue;
      throw error;
    }
    const [stillCurrent] = await db()
      .select({ id: hrLeaveRequest.id })
      .from(hrLeaveRequest)
      .where(
        and(
          eq(hrLeaveRequest.companyId, ctx.companyId),
          eq(hrLeaveRequest.personId, ctx.personId),
          eq(hrLeaveRequest.id, row.id),
          eq(hrLeaveRequest.status, 'pending'),
          eq(hrLeaveRequest.version, row.version),
          sql`${latestVersion}=${row.latestVersion}`,
          sql`${latestTime}=${row.latestTime}`,
          sql`exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${hrLeaveRequest.id} and m.calculation_mode='fixed')`
        )
      )
      .limit(1);
    if (stillCurrent)
      result.push({
        id: row.id,
        personId: row.personId,
        name: row.name,
        startOn: row.startOn,
        latestVersion: row.latestVersion,
        latestTime: row.latestTime,
      });
  }
  // The extra row may later fail integrity checks; warn conservatively rather than hide potential work.
  return { items: result, truncated: rows.length > 200 };
}
