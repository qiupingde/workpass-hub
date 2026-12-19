import { createHash } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrLeaveEntitlementAllocation,
  hrLeaveEntitlementEvent,
  hrLeaveRevocation,
} from '@/config/db/hr-leave-entitlement-schema';
import {
  hrLeaveApprovalTask,
  hrLeaveCalendar,
  hrLeaveLedger,
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import {
  hrScheduleAssignment as assignments,
  hrScheduleShift as shifts,
  hrScheduleSnapshot as snapshots,
} from '@/config/db/hr-scheduling-schema';
import type {
  ScheduleCalculationResult,
  ScheduleLeaveInterval,
  SchedulePreview,
} from '@/config/hr/scheduling';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import { loadPersonalCalendar } from '../holiday-observances/calendar';
import { inconsistentManagedSegments } from '../leave-attendance';
import { calendarConfig } from '../leave-management/configuration';
import {
  parseRosterSnapshot,
  rosterSnapshotMatchesSegments,
} from '../leave-management/roster-snapshot';
import { stable } from '../operations/write';
import {
  cellKey,
  controlDto,
  loadRoster,
  resolveCell,
  semantic,
  sourceDto,
  sourceGuards,
} from '../roster/data';
import {
  planningSourceReadCondition,
  requirePlanningCandidateScope,
} from '../roster/read-access';
import { calculateSchedule } from './calculation';
import {
  personalScheduleCalendarDays,
  scheduleCalendarForReader,
  scheduleCalendarSemantics,
} from './calendar-projection';
import { calendarDays } from './reads';
import {
  addDay,
  canManage,
  claim,
  current,
  definition,
  guard,
  idempotencyKey,
  manager,
  persist,
  person,
  previewInput,
  previous,
  reader,
  shiftDto,
} from './shared';

// Legacy requests have no managed artifacts. Orphaned artifacts must not be
// treated as legacy because their exact intervals can fall outside the parent.
function untrustedLeave(companyId: string, verifiedRosterIds: string[] = []) {
  const verified = JSON.stringify(verifiedRosterIds);
  return sql`((${inconsistentManagedSegments(companyId, sql`${hrLeaveRequest.id}`)} and not exists(select 1 from json_each(${verified}) v where v.value=${hrLeaveRequest.id})) or (
    not exists (select 1 from ${hrLeaveManagedRequest} m where m.company_id=${companyId} and m.request_id=${hrLeaveRequest.id})
    and (exists (select 1 from ${hrLeaveSegment} s where s.company_id=${companyId} and s.request_id=${hrLeaveRequest.id})
      or exists (select 1 from ${hrLeaveApprovalTask} t where t.company_id=${companyId} and t.request_id=${hrLeaveRequest.id})
      or exists (select 1 from ${hrLeaveLedger} l where l.company_id=${companyId} and l.request_id=${hrLeaveRequest.id})
      or exists (select 1 from ${hrLeaveEntitlementAllocation} a where a.company_id=${companyId} and a.request_id=${hrLeaveRequest.id})
      or exists (select 1 from ${hrLeaveEntitlementEvent} e where e.company_id=${companyId} and e.request_id=${hrLeaveRequest.id})
      or exists (select 1 from ${hrLeaveRevocation} r where r.company_id=${companyId} and r.request_id=${hrLeaveRequest.id}))))`;
}

export async function preparePreview(ctx: HrContext, raw: unknown) {
  await reader(ctx);
  const input = previewInput.parse(raw),
    p = await person(ctx, input.personId, input.businessDate);
  input.personId = p.id;
  const businessDate = input.businessDate,
    next = addDay(businessDate);
  const [roster, calendar, [company]] = await Promise.all([
    loadRoster(ctx, [p.id], businessDate, businessDate),
    calendarConfig(ctx),
    db().select().from(hrCompany).where(eq(hrCompany.id, ctx.companyId)),
  ]);
  const rosterCell = roster.cells.get(cellKey(p.id, businessDate))!,
    resolution = resolveCell(rosterCell),
    candidate = resolution.selected,
    selected =
      candidate?.row && candidate.shift
        ? { row: candidate.row, shift: candidate.shift }
        : undefined,
    shift = selected ? shiftDto(selected.shift) : null,
    def = shift ? definition.parse(shift.definition) : null,
    rule = candidate?.rule ?? undefined;
  const maxMinute = Math.max(
      rule?.endMinute ?? 0,
      ...input.observed.map((i) => i.endMinute),
      ...input.actualBreaks.map((i) => i.endMinute)
    ),
    lastDate = maxMinute > 1440 ? next : businessDate;
  if (lastDate !== businessDate) await person(ctx, p.id, lastDate);
  await requirePlanningCandidateScope(ctx, rosterCell.candidates);
  const leaveWhere = and(
    eq(hrLeaveRequest.companyId, ctx.companyId),
    eq(hrLeaveRequest.personId, p.id),
    eq(hrLeaveRequest.status, 'approved'),
    sql`((${hrLeaveRequest.startOn}<=${lastDate} and ${hrLeaveRequest.endOn}>=${businessDate}) or exists (
      select 1 from ${hrLeaveSegment}
      where ${hrLeaveSegment.companyId}=${ctx.companyId}
        and ${hrLeaveSegment.requestId}=${hrLeaveRequest.id}
        and ${hrLeaveSegment.date} between ${businessDate} and ${lastDate}
    ))`
  )!;
  const leaves: Array<{
    id: string;
    version: number;
    startOn: string;
    endOn: string;
    inconsistent: number;
  }> = await db()
    .select({
      id: hrLeaveRequest.id,
      version: hrLeaveRequest.version,
      startOn: hrLeaveRequest.startOn,
      endOn: hrLeaveRequest.endOn,
      inconsistent: sql<number>`case when ${untrustedLeave(ctx.companyId)} then 1 else 0 end`,
    })
    .from(hrLeaveRequest)
    .where(leaveWhere);
  const allSegments: Array<typeof hrLeaveSegment.$inferSelect> = [],
    managed: Array<typeof hrLeaveManagedRequest.$inferSelect> = [];
  for (let i = 0; i < leaves.length; i += 80) {
    const ids = leaves.slice(i, i + 80).map((l) => l.id);
    allSegments.push(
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
  // A roster request is trusted only when its immutable proof, captured JSON
  // and every in-memory segment agree. Keep each proof in its own SQL guard to
  // stay within D1 expression-depth limits.
  const rosterProofs: Array<{
    id: string;
    snapshot: string;
    predicate: ReturnType<typeof sql>;
  }> = [];
  if (process.env.HR_ATTENDANCE_ROSTER_ENABLED === 'true') {
    const rosterRows = managed
      .filter((m) => m.calculationMode === 'roster')
      .sort((a, b) => a.requestId.localeCompare(b.requestId));
    if (rosterRows.length > 64)
      throw new HrError('Too many roster leave sources to verify.', 409);
    for (const m of rosterRows) {
      try {
        const frozen = parseRosterSnapshot(
          JSON.parse(m.snapshotJson).segmentSnapshot
        );
        const normalized = (
          items: Array<{
            date: string;
            businessDate: string | null;
            startMinute: number;
            endMinute: number;
            chargeMinutes: number;
          }>
        ) =>
          items
            .map(
              ({
                date,
                businessDate,
                startMinute,
                endMinute,
                chargeMinutes,
              }) => ({
                date,
                businessDate,
                startMinute,
                endMinute,
                chargeMinutes,
              })
            )
            .sort(
              (a, b) =>
                a.date.localeCompare(b.date) ||
                a.startMinute - b.startMinute ||
                a.endMinute - b.endMinute
            );
        const actual = allSegments.filter((x) => x.requestId === m.requestId);
        if (stable(normalized(actual)) !== stable(normalized(frozen.intervals)))
          continue;
        const predicate = rosterSnapshotMatchesSegments(
          ctx.companyId,
          m.requestId,
          m.snapshotJson
        );
        const [checked] = await db()
          .select({ ok: sql<number>`case when ${predicate} then 1 else 0 end` })
          .from(hrCompany)
          .where(eq(hrCompany.id, ctx.companyId));
        if (Number(checked?.ok) === 1)
          rosterProofs.push({
            id: m.requestId,
            snapshot: m.snapshotJson,
            predicate,
          });
      } catch {
        /* malformed or unverifiable sources stay blocked below */
      }
    }
  }
  const verifiedRosterIds = rosterProofs.map((p) => p.id);
  const segments = allSegments.filter(
    (s) => s.date >= businessDate && s.date <= lastDate
  );
  // The intervals and managed markers above are separate reads; reject a
  // source that changed while those reads were in progress.
  const rechecked = await db()
    .select({
      id: hrLeaveRequest.id,
      version: hrLeaveRequest.version,
      inconsistent: sql<number>`case when ${untrustedLeave(ctx.companyId)} then 1 else 0 end`,
    })
    .from(hrLeaveRequest)
    .where(leaveWhere);
  if (
    rechecked.length !== leaves.length ||
    rechecked.some(
      (r: { id: string; version: number; inconsistent: number }) =>
        !leaves.some(
          (l) =>
            l.id === r.id &&
            l.version === r.version &&
            l.inconsistent === r.inconsistent
        )
    )
  )
    throw new HrError('Schedule changed. Refresh and try again.', 409);
  // A partial set of segments is not evidence that the missing time was worked.
  // Validate the entire request, including dates outside this preview window.
  if (leaves.some((l) => l.inconsistent && !verifiedRosterIds.includes(l.id)))
    throw new HrError(
      'Approved leave has inconsistent segments. Resolve the leave record before calculating the schedule.',
      409
    );
  const approvedLeave: ScheduleLeaveInterval[] = [];
  for (const l of leaves) {
    if (managed.some((m) => m.requestId === l.id)) {
      for (const s of segments.filter(
        (s) => s.requestId === l.id && s.chargeMinutes > 0
      ))
        approvedLeave.push({
          id: l.id,
          version: l.version,
          date: s.date,
          startMinute: s.startMinute,
          endMinute: s.endMinute,
        });
    } else
      for (let d = businessDate; d <= lastDate; d = addDay(d))
        if (d >= l.startOn && d <= l.endOn)
          approvedLeave.push({
            id: l.id,
            version: l.version,
            date: d,
            startMinute: 0,
            endMinute: 1440,
          });
  }
  approvedLeave.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.id.localeCompare(b.id) ||
      a.startMinute - b.startMinute
  );
  const personalCalendar = await loadPersonalCalendar(
      ctx,
      p.id,
      lastDate === businessDate ? [businessDate] : [businessDate, next],
      calendar
    ),
    personalDays = new Map(
      personalScheduleCalendarDays(personalCalendar.days).map((d) => [
        d.date,
        d,
      ])
    ),
    days = calendarDays([businessDate, next], calendar).map(
      (d) => personalDays.get(d.date) ?? d
    );
  let result: ScheduleCalculationResult;
  if (!selected || !def || !rule)
    result = {
      measurementBasis: 'local_clock_minutes',
      plannedMinutes: null,
      expectedMinutes: null,
      observedMinutes: null,
      netObservedMinutes: null,
      roundingDeltaMinutes: null,
      rawBuckets: null,
      buckets: null,
      trace: [],
      blockers: [
        resolution.status === 'conflict'
          ? 'assignment_conflict'
          : 'no_assignment',
      ],
      warnings: [],
    };
  else
    result = calculateSchedule({
      rule,
      definition: def,
      ...input,
      calendar: days,
      approvedLeave,
    });
  if (
    def &&
    (businessDate < def.validFrom ||
      (def.validUntil && businessDate > def.validUntil))
  )
    result.blockers.push('shift_not_effective');
  if (!calendar.version) result.warnings.push('calendar_unconfigured');
  const source = {
    scheduleSource: sourceDto(rosterCell),
    dayControl: controlDto(ctx, rosterCell),
    kind: 'manual_simulation' as const,
    assignmentId: selected?.row.id ?? null,
    assignmentVersion: selected?.row.version ?? null,
    shiftId: shift?.id ?? null,
    shiftRevision: shift?.revision ?? null,
    calendarVersion: calendar.version,
    approvedLeave,
  };
  const fingerprint = createHash('sha256')
    .update(
      stable({
        algorithm: 'm2-c2-1',
        companyId: ctx.companyId,
        personId: p.id,
        input,
        schedule: semantic(rosterCell),
        definition: def,
        approvedLeave,
        ...(rosterProofs.length
          ? {
              rosterProofs: rosterProofs.map(({ id, snapshot }) => ({
                id,
                snapshot,
              })),
            }
          : {}),
        timezone: calendar.definition.timezone,
        calendar: scheduleCalendarSemantics(
          days.filter((d) => d.date <= lastDate)
        ),
        result,
      })
    )
    .digest('hex');
  const preview: SchedulePreview = {
    ...result,
    personId: p.id,
    personName: p.fullName,
    businessDate,
    timezone: calendar.definition.timezone,
    status: result.blockers.length ? 'blocked' : 'ready',
    canSaveSnapshot:
      canManage(ctx) && p.status === 'active' && result.blockers.length === 0,
    fingerprint,
    source,
    input,
    calendar: scheduleCalendarForReader(
      ctx,
      p.id,
      days.filter((d) => d.date <= lastDate)
    ),
    shift,
  };
  await current(ctx);
  await person(ctx, p.id, businessDate, lastDate);
  await requirePlanningCandidateScope(ctx, rosterCell.candidates);
  return {
    preview,
    selected,
    company,
    person: p,
    calendar,
    personalCalendar,
    leaves,
    leaveSegments: segments,
    allLeaveSegments: allSegments,
    managedLeaves: managed,
    rosterProofs,
    verifiedRosterIds,
    leaveWhere,
    lastDate,
    rosterCell,
    // Internal immutable preparation for attendance slice allocation. Every
    // slice shares this exact roster/calendar/leave set and its atomic guards.
    calculationInput:
      selected && def && rule
        ? { rule, definition: def, ...input, calendar: days, approvedLeave }
        : null,
  };
}
export async function preview(ctx: HrContext, raw: unknown) {
  return (await preparePreview(ctx, raw)).preview;
}
/** Shared atomic source claims; exported for deterministic stale-plan regression tests. */
export function snapshotSourceGuards(
  ctx: HrContext,
  p: Awaited<ReturnType<typeof preparePreview>>
) {
  if (!p.selected)
    throw new HrError('Resolve the schedule preview blockers before saving.');
  if (
    p.rosterProofs.length &&
    process.env.HR_ATTENDANCE_ROSTER_ENABLED !== 'true'
  )
    throw new HrError('Roster attendance support is disabled.', 409);
  const approvedSet = JSON.stringify(
      p.leaves.map((l) => ({
        id: l.id,
        version: l.version,
      }))
    ),
    segmentSet = JSON.stringify(
      p.leaveSegments.map((s) => ({
        id: s.id,
        requestId: s.requestId,
        date: s.date,
        startMinute: s.startMinute,
        endMinute: s.endMinute,
        chargeMinutes: s.chargeMinutes,
      }))
    ),
    managedSet = JSON.stringify(p.managedLeaves.map((m) => m.requestId)),
    allSegmentSet = JSON.stringify(
      p.allLeaveSegments.map((s) => ({
        id: s.id,
        requestId: s.requestId,
        date: s.date,
        startMinute: s.startMinute,
        endMinute: s.endMinute,
        chargeMinutes: s.chargeMinutes,
      }))
    ),
    fullManagedSet = JSON.stringify(
      p.managedLeaves.map((m) => ({
        requestId: m.requestId,
        duration: m.durationMinutes,
        unit: m.unit,
        year: m.year,
        policy: m.policyId,
        snapshot: m.snapshotJson,
      }))
    ),
    calendar = p.calendar;
  return [
    ...(canManage(ctx)
      ? []
      : p.rosterCell.candidates
          .filter((candidate) => candidate.planningRunId)
          .map((candidate) =>
            guard(
              ctx,
              planningSourceReadCondition(ctx, {
                personId: sql`${candidate.personId}`,
                businessDate: sql`${candidate.businessDate}`,
                planningRunId: sql`${candidate.planningRunId}`,
                plannedSiteId: sql`${candidate.plannedSiteId ?? null}`,
                startMinute: sql`${candidate.rule?.startMinute ?? null}`,
                endMinute: sql`${candidate.rule?.endMinute ?? null}`,
              })
            )
          )),
    ...p.rosterProofs.map((proof) => guard(ctx, proof.predicate)),
    ...sourceGuards(
      ctx,
      [p.rosterCell],
      'Schedule changed. Refresh and try again.'
    ),
    claim(
      ctx,
      assignments,
      p.selected.row.id,
      p.selected.row.version,
      eq(assignments.status, 'active')
    ),
    claim(
      ctx,
      shifts,
      p.selected.shift.id,
      p.selected.shift.version,
      eq(shifts.status, 'published')
    ),
    guard(
      ctx,
      sql`exists(select 1 from ${hrPerson} where ${hrPerson.id}=${p.person.id} and ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.version}=${p.person.version} and ${hrPerson.status}='active')`
    ),
    guard(
      ctx,
      sql`exists(select 1 from ${hrCompany} where ${hrCompany.id}=${ctx.companyId} and ${hrCompany.version}=${p.company.version} and ${hrCompany.timezone}=${p.company.timezone})`
    ),
    guard(
      ctx,
      calendar.version
        ? sql`exists(select 1 from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId} and ${hrLeaveCalendar.version}=${calendar.version})`
        : sql`not exists(select 1 from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId})`
    ),
    guard(
      ctx,
      sql`(select count(*) from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id in (select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${p.leaveWhere}))=json_array_length(${allSegmentSet})
        and not exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id in (select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${p.leaveWhere}) and not exists(select 1 from json_each(${allSegmentSet}) j where json_extract(j.value,'$.id')=s.id and json_extract(j.value,'$.requestId')=s.request_id and json_extract(j.value,'$.date')=s.date and json_extract(j.value,'$.startMinute')=s.start_minute and json_extract(j.value,'$.endMinute')=s.end_minute and json_extract(j.value,'$.chargeMinutes')=s.charge_minutes))
        and (select count(*) from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id in (select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${p.leaveWhere}))=json_array_length(${fullManagedSet})
        and not exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id in (select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${p.leaveWhere}) and not exists(select 1 from json_each(${fullManagedSet}) j where json_extract(j.value,'$.requestId')=m.request_id and json_extract(j.value,'$.duration')=m.duration_minutes and json_extract(j.value,'$.unit')=m.unit and json_extract(j.value,'$.year')=m.year and json_extract(j.value,'$.policy')=m.policy_id and json_extract(j.value,'$.snapshot')=m.snapshot_json))`
    ),
    guard(
      ctx,
      sql`(select count(*) from ${hrLeaveRequest} where ${p.leaveWhere})=${p.leaves.length} and not exists(select 1 from ${hrLeaveRequest} where ${p.leaveWhere} and not exists(select 1 from json_each(${approvedSet}) j where json_extract(j.value,'$.id')=${hrLeaveRequest.id} and json_extract(j.value,'$.version')=${hrLeaveRequest.version}))`
    ),
    // Bind the exact interval and managed/legacy sets, not just request
    // versions: a concurrent segment change must invalidate this snapshot.
    guard(
      ctx,
      sql`(select count(*) from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.date between ${p.preview.businessDate} and ${p.lastDate} and s.request_id in (select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${p.leaveWhere}))=${p.leaveSegments.length}
        and not exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.date between ${p.preview.businessDate} and ${p.lastDate} and s.request_id in (select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${p.leaveWhere}) and not exists(select 1 from json_each(${segmentSet}) j where json_extract(j.value,'$.id')=s.id and json_extract(j.value,'$.requestId')=s.request_id and json_extract(j.value,'$.date')=s.date and json_extract(j.value,'$.startMinute')=s.start_minute and json_extract(j.value,'$.endMinute')=s.end_minute and json_extract(j.value,'$.chargeMinutes')=s.charge_minutes))
        and (select count(*) from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id in (select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${p.leaveWhere}))=${p.managedLeaves.length}
        and not exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id in (select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${p.leaveWhere}) and not exists(select 1 from json_each(${managedSet}) j where j.value=m.request_id))
        and not exists(select 1 from ${hrLeaveRequest} where ${p.leaveWhere} and ${untrustedLeave(ctx.companyId, p.verifiedRosterIds)})`
    ),
    ...p.personalCalendar.guards(),
  ];
}
export async function saveSnapshot(ctx: HrContext, raw: unknown) {
  await manager(ctx);
  const data = z
      .object({
        input: previewInput,
        expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
        idempotencyKey,
      })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'schedule.snapshot.save', data);
  if (prior) return prior;
  const p = await preparePreview(ctx, data.input);
  if (p.preview.fingerprint !== data.expectedFingerprint)
    throw new HrError('Schedule changed. Refresh and try again.', 409);
  if (!p.preview.canSaveSnapshot || !p.selected)
    throw new HrError('Resolve the schedule preview blockers before saving.');
  const selected = p.selected;
  const id = getUuid();
  return persist(
    ctx,
    'snapshot.save',
    data,
    { id },
    (q) => [
      ...snapshotSourceGuards(ctx, p),
      q.insert(snapshots).values({
        id,
        companyId: ctx.companyId,
        personId: p.person.id,
        businessDate: p.preview.businessDate,
        lastDate: p.lastDate,
        assignmentId: selected.row.id,
        shiftId: selected.shift.id,
        fingerprint: p.preview.fingerprint,
        previewJson: JSON.stringify(p.preview),
        createdBy: ctx.userId,
        createdAt: Date.now(),
      }),
    ],
    {
      personId: p.person.id,
      after: {
        snapshotId: id,
        businessDate: p.preview.businessDate,
        fingerprint: p.preview.fingerprint,
      },
    }
  );
}
