import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPerson, hrSite } from '@/config/db/hr-core-schema';
import {
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import type {
  LeaveAttendanceConflictRecord,
  LeaveAttendanceConflicts,
  LeaveType,
  LeaveUnit,
} from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import {
  conflictingAttendance,
  conflictingLeave,
  type AttendanceInterval,
} from '../leave-attendance';
import { timesheetReadCondition } from '../time-access';
import { leaveOwnScope, leaveReadCondition } from './scope';
import { current, identifier } from './shared';

const query = z.object({
  sourceType: z.enum(['leave', 'timesheet']),
  sourceId: identifier,
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
type TimeProjectionRow = AttendanceInterval & {
  id: string;
  personName: string;
  status: string;
  version: number;
  siteId: string;
  siteName: string;
  canOpenRecord: number;
};
type LeaveProjectionRow = Pick<
  typeof hrLeaveRequest.$inferSelect,
  'id' | 'personId' | 'status' | 'version' | 'startOn' | 'endOn' | 'leaveType'
> & { personName: string; canOpenRecord: number; own: number };
type ManagedProjection = Pick<
  typeof hrLeaveManagedRequest.$inferSelect,
  'requestId' | 'policyName' | 'unit' | 'durationMinutes'
>;
type SegmentProjection = Pick<
  typeof hrLeaveSegment.$inferSelect,
  'requestId' | 'date' | 'startMinute' | 'endMinute'
>;
const minute = (value: string | null) =>
  value === null
    ? null
    : Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const timeFields = {
  id: hrTimesheet.id,
  personId: hrTimesheet.personId,
  personName: hrPerson.fullName,
  status: hrTimesheet.status,
  version: hrTimesheet.version,
  date: hrTimesheet.date,
  startTime: hrTimesheet.startTime,
  endTime: hrTimesheet.endTime,
  normalMinutes: hrTimesheet.normalMinutes,
  otMinutes: hrTimesheet.otMinutes,
  siteId: hrTimesheet.siteId,
  siteName: hrSite.name,
};
const leaveFields = {
  id: hrLeaveRequest.id,
  personId: hrLeaveRequest.personId,
  personName: hrPerson.fullName,
  status: hrLeaveRequest.status,
  version: hrLeaveRequest.version,
  startOn: hrLeaveRequest.startOn,
  endOn: hrLeaveRequest.endOn,
  leaveType: hrLeaveRequest.leaveType,
};
function timeRows(ctx: HrContext, condition: SQL) {
  return db()
    .select({
      ...timeFields,
      canOpenRecord: sql<number>`case when ${timesheetReadCondition(ctx)} then 1 else 0 end`,
    })
    .from(hrTimesheet)
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.id, hrTimesheet.personId),
        eq(hrPerson.companyId, ctx.companyId)
      )
    )
    .innerJoin(
      hrSite,
      and(
        eq(hrSite.id, hrTimesheet.siteId),
        eq(hrSite.companyId, ctx.companyId)
      )
    )
    .where(condition);
}
function leaveRows(ctx: HrContext, condition: SQL) {
  return db()
    .select({
      ...leaveFields,
      canOpenRecord: sql<number>`case when ${leaveReadCondition(ctx)} then 1 else 0 end`,
      own: sql<number>`case when ${leaveOwnScope(ctx)} then 1 else 0 end`,
    })
    .from(hrLeaveRequest)
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.id, hrLeaveRequest.personId),
        eq(hrPerson.companyId, ctx.companyId)
      )
    )
    .where(condition);
}
function timeProjection(row: TimeProjectionRow): LeaveAttendanceConflictRecord {
  return {
    recordType: 'timesheet',
    id: row.id,
    personId: row.personId,
    personName: row.personName,
    status: row.status,
    version: row.version,
    startOn: row.date,
    endOn: row.date,
    intervals: [
      {
        date: row.date,
        startMinute: minute(row.startTime),
        endMinute: minute(row.endTime),
      },
    ],
    canOpenRecord: !!row.canOpenRecord,
    ...(row.canOpenRecord
      ? {
          normalMinutes: row.normalMinutes,
          otMinutes: row.otMinutes,
          siteId: row.siteId,
          siteName: row.siteName,
        }
      : {}),
  };
}
async function leaveProjections(
  ctx: HrContext,
  rows: LeaveProjectionRow[],
  restrictedDate?: string
): Promise<LeaveAttendanceConflictRecord[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const results = await Promise.all([
    db()
      .select({
        requestId: hrLeaveManagedRequest.requestId,
        policyName: hrLeaveManagedRequest.policyName,
        unit: hrLeaveManagedRequest.unit,
        durationMinutes: hrLeaveManagedRequest.durationMinutes,
      })
      .from(hrLeaveManagedRequest)
      .where(
        and(
          eq(hrLeaveManagedRequest.companyId, ctx.companyId),
          inArray(hrLeaveManagedRequest.requestId, ids)
        )
      ),
    db()
      .select({
        requestId: hrLeaveSegment.requestId,
        date: hrLeaveSegment.date,
        startMinute: hrLeaveSegment.startMinute,
        endMinute: hrLeaveSegment.endMinute,
      })
      .from(hrLeaveSegment)
      .where(
        and(
          eq(hrLeaveSegment.companyId, ctx.companyId),
          inArray(hrLeaveSegment.requestId, ids)
        )
      )
      .orderBy(hrLeaveSegment.date),
  ]);
  const managed: ManagedProjection[] = results[0],
    segments: SegmentProjection[] = results[1];
  return rows.map((row) => {
    const details = managed.find((m) => m.requestId === row.id),
      readable = !!row.canOpenRecord;
    // An unreadable target reveals only the source time's conflict date, never the
    // remainder of a long medical-leave period or its medical/policy classification.
    const startOn = !readable && restrictedDate ? restrictedDate : row.startOn,
      endOn = !readable && restrictedDate ? restrictedDate : row.endOn;
    const intervals = details
      ? segments
          .filter(
            (s) =>
              s.requestId === row.id &&
              (readable || !restrictedDate || s.date === restrictedDate)
          )
          .map(({ requestId: _id, ...s }) => s)
      : Array.from(
          {
            length:
              Math.round((Date.parse(endOn) - Date.parse(startOn)) / 86400000) +
              1,
          },
          (_, i) => ({
            date: new Date(Date.parse(startOn) + i * 86400000)
              .toISOString()
              .slice(0, 10),
            startMinute: null,
            endMinute: null,
          })
        );
    return {
      recordType: 'leave' as const,
      id: row.id,
      personId: row.personId,
      personName: row.personName,
      status: row.status,
      version: row.version,
      startOn,
      endOn,
      intervals,
      canOpenRecord: readable,
      ...(readable
        ? {
            detailScope: row.own ? ('mine' as const) : ('review' as const),
            leaveType: row.leaveType as LeaveType,
            ...(details
              ? {
                  policyName: details.policyName,
                  unit: details.unit as LeaveUnit,
                  durationMinutes: details.durationMinutes,
                }
              : {}),
          }
        : {}),
    };
  });
}
/** Conflict summaries are a narrow derived capability from an authorized source.
 * Source/full-target scopes and the approval predicates are reused, not duplicated.
 * No leave reasons, reviewer comments, balance figures or payroll values are read.
 */
export async function leaveAttendanceConflicts(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<LeaveAttendanceConflicts> {
  await current(ctx);
  const input = query.parse(raw);
  const sourceCondition =
    input.sourceType === 'leave'
      ? and(leaveReadCondition(ctx), eq(hrLeaveRequest.id, input.sourceId))!
      : and(timesheetReadCondition(ctx), eq(hrTimesheet.id, input.sourceId))!;
  const readSource = async (): Promise<
    LeaveProjectionRow | TimeProjectionRow | undefined
  > =>
    input.sourceType === 'leave'
      ? (await leaveRows(ctx, sourceCondition).limit(1))[0]
      : (await timeRows(ctx, sourceCondition).limit(1))[0];
  const sourceRow = await readSource();
  if (!sourceRow) throw new HrError('Record not found in this company', 404);
  let source: LeaveAttendanceConflictRecord,
    items: LeaveAttendanceConflictRecord[],
    total: number;
  if (input.sourceType === 'leave') {
    const predicate = conflictingAttendance(ctx, input.sourceId);
    const [rows, counts] = await Promise.all([
      timeRows(ctx, predicate)
        .orderBy(
          desc(hrTimesheet.date),
          desc(hrTimesheet.createdAt),
          desc(hrTimesheet.id)
        )
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      db()
        .select({ total: sql<number>`count(*)` })
        .from(hrTimesheet)
        .innerJoin(
          hrPerson,
          and(
            eq(hrPerson.id, hrTimesheet.personId),
            eq(hrPerson.companyId, ctx.companyId)
          )
        )
        .innerJoin(
          hrSite,
          and(
            eq(hrSite.id, hrTimesheet.siteId),
            eq(hrSite.companyId, ctx.companyId)
          )
        )
        .where(predicate),
    ]);
    [source] = await leaveProjections(ctx, [sourceRow as LeaveProjectionRow]);
    items = rows.map(timeProjection);
    total = Number(counts[0]?.total ?? 0);
  } else {
    const time = sourceRow as TimeProjectionRow;
    const predicate = conflictingLeave(ctx, time);
    const [rows, counts] = await Promise.all([
      leaveRows(ctx, predicate)
        .orderBy(
          desc(hrLeaveRequest.startOn),
          desc(hrLeaveRequest.createdAt),
          desc(hrLeaveRequest.id)
        )
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize),
      db()
        .select({ total: sql<number>`count(*)` })
        .from(hrLeaveRequest)
        .innerJoin(
          hrPerson,
          and(
            eq(hrPerson.id, hrLeaveRequest.personId),
            eq(hrPerson.companyId, ctx.companyId)
          )
        )
        .where(predicate),
    ]);
    source = timeProjection(time);
    items = await leaveProjections(ctx, rows, time.date);
    total = Number(counts[0]?.total ?? 0);
  }
  await current(ctx);
  const stillReadable = await readSource();
  if (!stillReadable)
    throw new HrError('Record not found in this company', 404);
  if (stillReadable.version !== sourceRow.version)
    throw new HrError('Record changed. Refresh and try again.', 409);
  return {
    source,
    items,
    total,
    page: input.page,
    pageSize: input.pageSize,
    pages: Math.ceil(total / input.pageSize),
    checkedAt: Date.now(),
  };
}
