import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrCompany } from '@/config/db/hr-core-schema';
import {
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type { LeaveSegmentDto } from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';

import { inconsistentManagedSegments } from '../leave-attendance';
import { isolatedRosterIntegrationEnabled } from './roster-integration-gate';
import { rosterSnapshotMatchesSegments } from './roster-snapshot';
import { companyGuard } from './shared';

/** Capture a bounded set of candidate roster requests. Each exact snapshot is
 * revalidated as a separate statement in the same write batch; unknown or
 * malformed requests retain the existing conservative date protection. */
export async function prepareRosterOverlapProofs(
  ctx: HrContext,
  personId: string,
  startOn: string,
  endOn: string,
  segments: LeaveSegmentDto[],
  purpose?: 'attendance'
): Promise<Array<{ id: string; guard: ReturnType<typeof companyGuard> }>> {
  if (
    !isolatedRosterIntegrationEnabled() &&
    !(
      purpose === 'attendance' &&
      process.env.HR_ATTENDANCE_ROSTER_ENABLED === 'true'
    )
  )
    return [];
  const planned = JSON.stringify(segments);
  const rows = await db()
    .select({
      id: hrLeaveManagedRequest.requestId,
      snapshot: hrLeaveManagedRequest.snapshotJson,
    })
    .from(hrLeaveManagedRequest)
    .innerJoin(
      hrLeaveRequest,
      eq(hrLeaveRequest.id, hrLeaveManagedRequest.requestId)
    )
    .where(
      and(
        eq(hrLeaveManagedRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.personId, personId),
        eq(hrLeaveManagedRequest.calculationMode, 'roster'),
        sql`${hrLeaveRequest.status} in ('pending','approved')`,
        sql`((${hrLeaveRequest.startOn}<=${endOn} and ${hrLeaveRequest.endOn}>=${startOn})
        or exists(select 1 from json_each(${planned}) j where json_extract(j.value,'$.date') between ${hrLeaveRequest.startOn} and ${hrLeaveRequest.endOn})
        or exists(select 1 from ${hrLeaveSegment} s, json_each(${planned}) j where s.company_id=${ctx.companyId} and s.request_id=${hrLeaveRequest.id} and s.date=json_extract(j.value,'$.date')))`
      )
    )
    .limit(65);
  if (rows.length > 64) return [];
  const checked = await Promise.all(
    rows.map(async (row: { id: string; snapshot: string }) => {
      try {
        const predicate = rosterSnapshotMatchesSegments(
          ctx.companyId,
          row.id,
          row.snapshot
        );
        const [valid] = await db()
          .select({ id: hrCompany.id })
          .from(hrCompany)
          .where(and(eq(hrCompany.id, ctx.companyId), predicate))
          .limit(1);
        return valid
          ? {
              id: row.id,
              guard: companyGuard(
                ctx,
                predicate,
                'Leave source changed. Refresh and try again.',
                'timezone'
              ),
            }
          : undefined;
      } catch {
        return undefined;
      }
    })
  );
  return checked.filter(
    (item): item is { id: string; guard: ReturnType<typeof companyGuard> } =>
      !!item
  );
}

/** SQL is evaluated in the same atomic batch as insertion. Existing managed
 * requests use their exact intervals; incomplete or legacy rows fail closed. */
export function noOverlappingLeave(
  ctx: HrContext,
  personId: string,
  startOn: string,
  endOn: string,
  segments: LeaveSegmentDto[],
  verifiedRosterIds: string[] = []
): SQL {
  const planned = JSON.stringify(segments);
  const verified = JSON.stringify(
    isolatedRosterIntegrationEnabled() ? verifiedRosterIds : []
  );
  return sql`not exists (
    select 1 from ${hrLeaveRequest}
    where ${hrLeaveRequest.companyId}=${ctx.companyId}
      and ${hrLeaveRequest.personId}=${personId}
      and ${hrLeaveRequest.status} in ('pending','approved')
      and (
        (not exists (select 1 from ${hrLeaveManagedRequest}
          where ${hrLeaveManagedRequest.companyId}=${ctx.companyId}
            and ${hrLeaveManagedRequest.requestId}=${hrLeaveRequest.id})
          and ((${hrLeaveRequest.startOn}<=${endOn} and ${hrLeaveRequest.endOn}>=${startOn})
            or exists (select 1 from json_each(${planned}) j
              where json_extract(j.value,'$.date') between ${hrLeaveRequest.startOn} and ${hrLeaveRequest.endOn})))
        or exists (select 1 from ${hrLeaveSegment}, json_each(${planned}) j
          where ${hrLeaveSegment.companyId}=${ctx.companyId}
            and ${hrLeaveSegment.requestId}=${hrLeaveRequest.id}
            and ${hrLeaveSegment.date}=json_extract(j.value,'$.date')
            and ${hrLeaveSegment.startMinute}<json_extract(j.value,'$.endMinute')
            and ${hrLeaveSegment.endMinute}>json_extract(j.value,'$.startMinute'))
        or (${inconsistentManagedSegments(ctx.companyId, sql`${hrLeaveRequest.id}`)} and not exists(select 1 from json_each(${verified}) v where v.value=${hrLeaveRequest.id}) and (
          (${hrLeaveRequest.startOn}<=${endOn} and ${hrLeaveRequest.endOn}>=${startOn})
          or exists (select 1 from json_each(${planned}) j where json_extract(j.value,'$.date') between ${hrLeaveRequest.startOn} and ${hrLeaveRequest.endOn})
          or exists (select 1 from ${hrLeaveSegment}, json_each(${planned}) j where ${hrLeaveSegment.companyId}=${ctx.companyId} and ${hrLeaveSegment.requestId}=${hrLeaveRequest.id} and ${hrLeaveSegment.date}=json_extract(j.value,'$.date'))))
      )
  )`;
}
