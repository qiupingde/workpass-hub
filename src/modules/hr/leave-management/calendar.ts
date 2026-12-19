import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrLeaveEntitlementAllocation,
  hrLeaveEntitlementEvent,
} from '@/config/db/hr-leave-entitlement-schema';
import {
  hrLeaveApprovalTask,
  hrLeaveLedger,
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import {
  hrScheduleTeam,
  hrScheduleTeamMember,
} from '@/config/db/hr-roster-schema';
import type { LeaveCalendar } from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';
import { readTeamTranslations } from '@/lib/hr-team-translations';

import { HrError } from '../core';
import { inconsistentManagedSegments } from '../leave-attendance';
import { calendarConfig } from './configuration';
import { isolatedRosterIntegrationEnabled } from './roster-integration-gate';
import {
  parseRosterSnapshot,
  rosterSnapshotMatchesSegments,
} from './roster-snapshot';
import {
  fullAssignmentScope,
  leaveReadCondition,
  managedReviewScope,
} from './scope';
import { current } from './shared';

export async function calendar(
  ctx: HrContext,
  raw: Record<string, unknown>,
  rosterV2 = false
): Promise<LeaveCalendar> {
  await current(ctx);
  const leaveType = z
    .enum(['annual', 'sick', 'unpaid', 'other'])
    .optional()
    .parse(raw.leaveType);
  const month = z
      .string()
      .regex(/^(20|21)\d{2}-(0[1-9]|1[0-2])$/)
      .parse(raw.month),
    start = month + '-01',
    end = new Date(
      Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)
    )
      .toISOString()
      .slice(0, 10);
  const hrViewer = ['admin', 'hr'].includes(ctx.role);
  const teamViewer = hrViewer && ctx.permissions.includes('leave.manage');
  const teamId = z.string().trim().min(1).max(100).optional().parse(raw.teamId);
  if (teamId && !teamViewer) throw new HrError('Permission denied', 403);
  const teams: LeaveCalendar['teams'] = teamViewer
    ? (
        await db()
          .select({
            id: hrScheduleTeam.id,
            name: hrScheduleTeam.name,
            nameTranslationsJson: hrScheduleTeam.nameTranslationsJson,
          })
          .from(hrScheduleTeam)
          .where(eq(hrScheduleTeam.companyId, ctx.companyId))
          .orderBy(asc(hrScheduleTeam.name), asc(hrScheduleTeam.id))
      ).map(
        ({
          nameTranslationsJson,
          ...team
        }: {
          id: string;
          name: string;
          nameTranslationsJson: string | null;
        }) => ({
          ...team,
          nameTranslations: readTeamTranslations(nameTranslationsJson),
        })
      )
    : undefined;
  const loadMemberships = async (): Promise<
    Array<{
      id: string;
      version: number;
      personId: string;
      startOn: string;
      endOn: string | null;
    }>
  > =>
    teamId && teams?.some((team) => team.id === teamId)
      ? await db()
          .select({
            id: hrScheduleTeamMember.id,
            version: hrScheduleTeamMember.version,
            personId: hrScheduleTeamMember.personId,
            startOn: hrScheduleTeamMember.startOn,
            endOn: hrScheduleTeamMember.endOn,
          })
          .from(hrScheduleTeamMember)
          .where(
            and(
              eq(hrScheduleTeamMember.companyId, ctx.companyId),
              eq(hrScheduleTeamMember.teamId, teamId),
              eq(hrScheduleTeamMember.status, 'active'),
              sql`${hrScheduleTeamMember.startOn} <= ${end}`,
              sql`(${hrScheduleTeamMember.endOn} is null or ${hrScheduleTeamMember.endOn} >= ${start})`
            )
          )
      : [];
  const memberships = await loadMemberships();
  // Assignment-scoped viewers (e.g. a foreman without a review task) see only that a
  // worker is away. Leave type and policy name can reveal medical classification, so
  // they need HR, medical.read, the applicant themself, or a reviewer of the request,
  // matching the conflict projection.
  const classified =
    hrViewer || ctx.permissions.includes('medical.read')
      ? sql<number>`1`
      : sql<number>`case when ${or(
          ctx.personId ? eq(hrLeaveRequest.personId, ctx.personId) : sql`0`,
          leaveReadCondition(ctx)
        )} then 1 else 0 end`;
  const scope = hrViewer
    ? sql`1`
    : or(
        ctx.personId ? eq(hrLeaveRequest.personId, ctx.personId) : sql`0`,
        ctx.role === 'foreman' ? fullAssignmentScope(ctx) : sql`0`,
        managedReviewScope(ctx, false)
      );
  const visibleRows = await db()
    .select({
      id: hrLeaveRequest.id,
      personId: hrLeaveRequest.personId,
      personName: hrPerson.fullName,
      leaveType: hrLeaveRequest.leaveType,
      startOn: hrLeaveRequest.startOn,
      endOn: hrLeaveRequest.endOn,
      status: hrLeaveRequest.status,
      calculationMode: sql<
        string | null
      >`(select m.calculation_mode from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${hrLeaveRequest.id})`,
      classified,
      invalidSegments: sql<number>`case when ${inconsistentManagedSegments(ctx.companyId, sql`${hrLeaveRequest.id}`)} or (
        not exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${hrLeaveRequest.id})
        and (exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id=${hrLeaveRequest.id})
          or exists(select 1 from ${hrLeaveApprovalTask} t where t.company_id=${ctx.companyId} and t.request_id=${hrLeaveRequest.id})
          or exists(select 1 from ${hrLeaveLedger} l where l.company_id=${ctx.companyId} and l.request_id=${hrLeaveRequest.id})
          or exists(select 1 from ${hrLeaveEntitlementAllocation} a where a.company_id=${ctx.companyId} and a.request_id=${hrLeaveRequest.id})
          or exists(select 1 from ${hrLeaveEntitlementEvent} e where e.company_id=${ctx.companyId} and e.request_id=${hrLeaveRequest.id}))) then 1 else 0 end`,
    })
    .from(hrLeaveRequest)
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.id, hrLeaveRequest.personId),
        eq(hrPerson.companyId, ctx.companyId)
      )
    )
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        inArray(hrLeaveRequest.status, ['pending', 'approved']),
        sql`((${hrLeaveRequest.startOn}<=${end} and ${hrLeaveRequest.endOn}>=${start}) or exists(select 1 from ${hrLeaveSegment} where ${hrLeaveSegment.companyId}=${ctx.companyId} and ${hrLeaveSegment.requestId}=${hrLeaveRequest.id} and ${hrLeaveSegment.date} between ${start} and ${end}))`,
        scope
      )
    )
    .orderBy(asc(hrLeaveRequest.startOn), asc(hrLeaveRequest.id));
  if (
    visibleRows.some(
      (row: any) => row.calculationMode && row.calculationMode !== 'fixed'
    ) &&
    !(rosterV2 && isolatedRosterIntegrationEnabled())
  )
    throw new HrError('Update your client to view this leave request.', 409);
  // Never allow a category filter to reveal an assignment-scoped worker's
  // otherwise masked leave type, even by presence/absence in filtered results.
  const rows = leaveType
    ? visibleRows.filter(
        (row: any) => !!row.classified && row.leaveType === leaveType
      )
    : visibleRows;
  const segments: any[] = [],
    managed: any[] = [];
  for (let i = 0; i < rows.length; i += 80) {
    const ids = rows.slice(i, i + 80).map((r: any) => r.id);
    segments.push(
      ...(await db()
        .select()
        .from(hrLeaveSegment)
        .where(
          and(
            eq(hrLeaveSegment.companyId, ctx.companyId),
            inArray(hrLeaveSegment.requestId, ids)
          )
        ))
    );
    managed.push(
      ...(await db()
        .select()
        .from(hrLeaveManagedRequest)
        .where(
          and(
            eq(hrLeaveManagedRequest.companyId, ctx.companyId),
            inArray(hrLeaveManagedRequest.requestId, ids)
          )
        ))
    );
  }
  const rosterSnapshots = new Map<
    string,
    ReturnType<typeof parseRosterSnapshot>['intervals']
  >();
  for (const entry of managed) {
    if (entry.calculationMode === 'fixed') continue;
    if (
      entry.calculationMode !== 'roster' ||
      !rosterV2 ||
      !isolatedRosterIntegrationEnabled()
    )
      throw new HrError('Update your client to view this leave request.', 409);
    let snapshot: ReturnType<typeof parseRosterSnapshot>;
    try {
      snapshot = parseRosterSnapshot(
        JSON.parse(entry.snapshotJson).segmentSnapshot
      );
    } catch {
      throw new HrError(
        'Leave time segments are incomplete or inconsistent. Contact HR to review the request.',
        409
      );
    }
    const [trusted] = await db()
      .select({ id: hrCompany.id })
      .from(hrCompany)
      .where(
        and(
          eq(hrCompany.id, ctx.companyId),
          rosterSnapshotMatchesSegments(
            ctx.companyId,
            entry.requestId,
            entry.snapshotJson
          )
        )
      )
      .limit(1);
    if (!trusted)
      throw new HrError(
        'Leave time segments are incomplete or inconsistent. Contact HR to review the request.',
        409
      );
    rosterSnapshots.set(entry.requestId, snapshot.intervals);
  }
  const config = await calendarConfig(ctx);
  await current(ctx);
  const days = Array.from(
    { length: Number(end.slice(-2)) },
    (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`
  );
  const items = rows.flatMap(
    ({
      classified: open,
      invalidSegments: rawInvalid,
      calculationMode: _mode,
      leaveType,
      ...r
    }: any) => {
      const m = managed.find((v) => v.requestId === r.id);
      const rosterSegments = rosterSnapshots.get(r.id);
      const invalid = rosterSegments ? false : rawInvalid;
      const requestSegments =
        rosterSegments ?? segments.filter((v) => v.requestId === r.id);
      const teamVisibleDates = teamId
        ? days.filter(
            (day) =>
              (invalid
                ? (r.startOn <= day && r.endOn >= day) ||
                  requestSegments.some((segment) => segment.date === day)
                : requestSegments.length
                  ? requestSegments.some((segment) => segment.date === day)
                  : r.startOn <= day && r.endOn >= day) &&
              memberships.some(
                (member) =>
                  member.personId === r.personId &&
                  member.startOn <= day &&
                  (!member.endOn || member.endOn >= day)
              )
          )
        : undefined;
      if (teamId && !teamVisibleDates?.length) return [];
      if (invalid)
        throw new HrError(
          'Leave time segments are incomplete or inconsistent. Contact HR to review the request.',
          409
        );
      // A v2 interval's businessDate and the frozen duration authenticate the
      // whole snapshot. A partial projection could either disclose another
      // team's date or be mistaken for a complete verified snapshot.
      if (
        teamVisibleDates &&
        rosterSegments &&
        (!teamVisibleDates.includes(r.startOn) ||
          !teamVisibleDates.includes(r.endOn) ||
          rosterSegments.some(
            (segment) =>
              !teamVisibleDates.includes(segment.date) ||
              !teamVisibleDates.includes(segment.businessDate)
          ))
      )
        throw new HrError(
          'This team calendar cannot safely display a partially visible roster leave.',
          409
        );
      const selectedSegments = teamVisibleDates
        ? requestSegments.filter((segment) =>
            teamVisibleDates.includes(segment.date)
          )
        : requestSegments;
      const partial =
        !!teamVisibleDates &&
        (r.startOn !== teamVisibleDates[0] ||
          r.endOn !== teamVisibleDates[teamVisibleDates.length - 1] ||
          selectedSegments.length !== requestSegments.length);
      return [
        {
          ...r,
          ...(teamVisibleDates
            ? {
                startOn: teamVisibleDates[0],
                endOn: teamVisibleDates[teamVisibleDates.length - 1],
              }
            : {}),
          ...(teamVisibleDates ? { teamVisibleDates } : {}),
          ...(open ? { leaveType } : { masked: true as const }),
          ...(m
            ? {
                ...(rosterSegments
                  ? { calculationMode: 'roster' as const }
                  : {}),
                ...(open
                  ? {
                      policyName: m.policyName,
                      policyNameTranslations: JSON.parse(m.snapshotJson)
                        .definition?.nameTranslations,
                    }
                  : {}),
                ...(!partial
                  ? { unit: m.unit, durationMinutes: m.durationMinutes }
                  : selectedSegments.length
                    ? {
                        durationMinutes: selectedSegments.reduce(
                          (n: number, segment: any) =>
                            n + segment.chargeMinutes,
                          0
                        ),
                      }
                    : {}),
              }
            : {}),
          segments: selectedSegments.map((v) => ({
            date: v.date,
            startMinute: v.startMinute,
            endMinute: v.endMinute,
            chargeMinutes: v.chargeMinutes,
            ...(rosterSegments ? { businessDate: v.businessDate } : {}),
          })),
        },
      ];
    }
  );
  if (teamId) {
    const signature = (entries: typeof memberships) =>
      JSON.stringify([...entries].sort((a, b) => a.id.localeCompare(b.id)));
    if (signature(await loadMemberships()) !== signature(memberships))
      throw new HrError('Team membership changed. Refresh the calendar.', 409);
  }
  await current(ctx);
  return {
    month,
    timezone: config.definition.timezone,
    ...(teams ? { teams } : {}),
    items,
  };
}
