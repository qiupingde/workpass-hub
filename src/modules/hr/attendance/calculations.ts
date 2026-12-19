import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import {
  hrAttendanceCalculation,
  hrAttendanceDay,
  hrAttendanceTimesheetLink,
} from '@/config/db/hr-attendance-schema';
import { hrPerson } from '@/config/db/hr-core-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import type { AttendanceCalculation } from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertPermission, HrError } from '../core';
import {
  assertTimeMonthWritable,
  timeAdoptionGuard,
} from '../operations/time-adoption';
import { assignmentCondition } from '../operations/time-scope';
import { readBatch } from '../read-batch';
import { calculateSchedule } from '../scheduling/calculation';
import { scheduleCalendarForReader } from '../scheduling/calendar-projection';
import { preparePreview, snapshotSourceGuards } from '../scheduling/preview';
import { timesheetReadCondition } from '../time-access';
import { prepareWorkLimitPlan, workLimitTargetIds } from '../work-limits/plan';
import {
  assertAttendanceScopes,
  attendanceManager,
  attendancePersonGuard,
  attendancePersonScope,
  attendanceScopes,
} from './access';
import {
  assertCalculationHistoryScope,
  calculationHistoryScopes,
  savedCalculationDates,
} from './calculation-history';
import { pairAttendanceEvents } from './pairing';
import { daySource } from './reads';
import {
  addDay,
  company,
  companyGuard,
  current,
  date,
  dateAt,
  fingerprint,
  idempotencyKey,
  identifier,
  MAX_SESSION,
  pairEvent,
  persist,
  previous,
  reader,
  stream,
  streamGuard,
  streamSteps,
  version,
} from './shared';
import { bridgeAttendanceTime } from './time-bridge';

const previewInput = z
  .object({
    personId: identifier,
    businessDate: date,
    earlyOvertimeConfirmed: z.boolean(),
    lateOvertimeConfirmed: z.boolean(),
  })
  .strict();
function timesheetSourceCondition(
  ctx: HrContext,
  personId: string,
  dates: string[]
) {
  return sql`${hrTimesheet.companyId}=${ctx.companyId} and ${hrTimesheet.personId}=${personId} and ${hrTimesheet.date} in (select value from json_each(${JSON.stringify(dates)})) and ${hrTimesheet.status}<>'void'`;
}
export async function prepareCalculation(ctx: HrContext, raw: unknown) {
  await reader(ctx);
  const input = previewInput.parse(raw),
    source = await daySource(ctx, input.personId, input.businessDate),
    c = await company(ctx),
    paired = pairAttendanceEvents({
      events: source.rows.map(pairEvent),
      maxSessionMs: MAX_SESSION,
    });
  const work = paired.sessions.flatMap((s) => s.workIntervals),
    breaks = paired.sessions.flatMap((s) => s.breakIntervals),
    bridge = bridgeAttendanceTime({
      businessDate: input.businessDate,
      timezone: c.timezone,
      workIntervals: work,
      breakIntervals: breaks,
    });
  const p = await preparePreview(ctx, {
    ...input,
    observed: bridge.observed.slice(0, 16),
    actualBreaks: bridge.actualBreaks.slice(0, 16),
  });
  const extra: string[] = [...bridge.blockers];
  if (
    source.rows.some(
      (r) => r.outcome.disposition !== 'accepted' && !r.outcome.excluded
    )
  )
    extra.push('evidence_review_required');
  if (paired.sessions.some((s) => s.status === 'anomalous'))
    extra.push('ambiguous_attendance');
  if (paired.sessions.some((s) => s.status === 'open'))
    extra.push('open_session');
  if (bridge.observed.length > 16 || bridge.actualBreaks.length > 16)
    extra.push('too_many_intervals');
  if (
    p.preview.timezone !== c.timezone ||
    source.rows.some((r) => r.event.timezone !== c.timezone)
  )
    extra.push('timezone_changed');
  const workScopes: Array<{ date: string; siteId: string }> = [];
  for (const s of paired.sessions)
    for (const interval of s.workIntervals)
      for (
        let d = dateAt(interval.startAt, c.timezone);
        d <= dateAt(interval.endAt - 1, c.timezone);
        d = addDay(d)
      )
        workScopes.push({ date: d, siteId: s.siteId });
  await assertAttendanceScopes(ctx, input.personId, workScopes);
  const timesheetDates = new Set<string>();
  for (const interval of work)
    for (
      let d = dateAt(interval.startAt, c.timezone);
      d <= dateAt(interval.endAt - 1, c.timezone);
      d = addDay(d)
    )
      timesheetDates.add(d);
  if (!timesheetDates.size) timesheetDates.add(input.businessDate);
  const timeDates = [...timesheetDates].sort(),
    timeWhere = timesheetSourceCondition(ctx, input.personId, timeDates);
  const [timesheets, visibleTimesheets] = await readBatch<
    [Array<typeof hrTimesheet.$inferSelect>, Array<{ id: string }>]
  >([
    db().select().from(hrTimesheet).where(timeWhere).orderBy(hrTimesheet.id),
    db()
      .select({ id: hrTimesheet.id })
      .from(hrTimesheet)
      .where(and(timeWhere, timesheetReadCondition(ctx))),
  ]);
  const visibleIds = new Set(visibleTimesheets.map((r) => r.id));
  const blockers = [...new Set([...p.preview.blockers, ...extra])],
    combined = fingerprint({
      attendance: source.fingerprint,
      schedule: p.preview.fingerprint,
      bridge,
      early: input.earlyOvertimeConfirmed,
      late: input.lateOvertimeConfirmed,
      timesheets: timesheets.map((t) => ({ id: t.id, version: t.version })),
    });
  const result: AttendanceCalculation = {
    measurementBasis: p.preview.measurementBasis,
    plannedMinutes: p.preview.plannedMinutes,
    expectedMinutes: p.preview.expectedMinutes,
    observedMinutes: extra.length ? null : p.preview.observedMinutes,
    netObservedMinutes: extra.length ? null : p.preview.netObservedMinutes,
    roundingDeltaMinutes: extra.length ? null : p.preview.roundingDeltaMinutes,
    rawBuckets: extra.length ? null : p.preview.rawBuckets,
    buckets: extra.length ? null : p.preview.buckets,
    trace: p.preview.trace,
    blockers,
    warnings: [
      ...new Set([
        ...p.preview.warnings,
        ...bridge.warnings,
        'attendance_device_signals_not_identity_proof',
      ]),
    ],
    id: null,
    personId: input.personId,
    personName: p.person.fullName,
    businessDate: input.businessDate,
    timezone: c.timezone,
    status: blockers.length ? 'blocked' : 'ready',
    sourceKind: 'attendance_evidence',
    sourceFingerprint: combined,
    sourceCurrent: true,
    attendanceSourceFingerprint: source.fingerprint,
    streamRevision: source.revision,
    eventIds: source.rows.map((r) => r.event.id),
    correctionIds: [
      ...new Set(
        source.rows.flatMap((r) =>
          r.outcome.correctionId ? [r.outcome.correctionId] : []
        )
      ),
    ],
    sessionIds: [
      ...new Set(
        source.rows.flatMap((r) =>
          r.outcome.clockSessionId ? [r.outcome.clockSessionId] : []
        )
      ),
    ],
    source: {
      scheduleSource: p.preview.source.scheduleSource,
      dayControl: p.preview.source.dayControl,
      assignmentId: p.preview.source.assignmentId,
      assignmentVersion: p.preview.source.assignmentVersion,
      shiftId: p.preview.source.shiftId,
      shiftRevision: p.preview.source.shiftRevision,
      calendarVersion: p.preview.source.calendarVersion,
      approvedLeave: p.preview.source.approvedLeave,
      eventVersions: source.rows.map((r) => ({
        id: r.event.id,
        outcomeVersion: r.outcome.version,
      })),
    },
    elapsedMinutes: bridge.elapsedMinutes,
    observed: bridge.observed,
    actualBreaks: bridge.actualBreaks,
    shift: p.preview.shift,
    calendar: p.preview.calendar,
    earlyOvertimeConfirmed: input.earlyOvertimeConfirmed,
    lateOvertimeConfirmed: input.lateOvertimeConfirmed,
    canSave:
      attendanceManager(ctx) &&
      p.person.status === 'active' &&
      !blockers.length,
    canCreateDrafts: false,
    existingTimesheets: timesheets
      .filter((t) => visibleIds.has(t.id))
      .map((t) => ({
        id: t.id,
        date: t.date,
        siteId: t.siteId,
        status: t.status,
        version: t.version,
      })),
  };
  return { input, source, paired, bridge, p, timesheets, timeDates, result };
}
function timesheetSourceGuard(
  ctx: HrContext,
  p: Awaited<ReturnType<typeof prepareCalculation>>
) {
  const sources = JSON.stringify(
      p.timesheets.map((t) => ({ id: t.id, version: t.version }))
    ),
    where = timesheetSourceCondition(ctx, p.input.personId, p.timeDates);
  return companyGuard(
    ctx,
    sql`(select count(*) from ${hrTimesheet} where ${where})=${p.timesheets.length} and not exists(select 1 from ${hrTimesheet} where ${where} and not exists(select 1 from json_each(${sources}) x where json_extract(x.value,'$.id')=${hrTimesheet.id} and json_extract(x.value,'$.version')=${hrTimesheet.version}))`
  );
}
export async function previewCalculation(ctx: HrContext, raw: unknown) {
  return (await prepareCalculation(ctx, raw)).result;
}
export async function saveCalculation(ctx: HrContext, raw: unknown) {
  await current(ctx);
  assertPermission(ctx, 'attendance.manage');
  const data = previewInput
      .extend({ expectedFingerprint: z.string().length(64), idempotencyKey })
      .parse(raw),
    prior = await previous(ctx, 'attendance.calculation.save', data);
  if (prior) {
    await calculationDetail(ctx, prior.id);
    return prior;
  }
  const { expectedFingerprint, idempotencyKey: _key, ...input } = data,
    p = await prepareCalculation(ctx, input);
  if (p.result.sourceFingerprint !== expectedFingerprint)
    throw new HrError(
      'Attendance calculation changed. Refresh and try again.',
      409
    );
  if (!p.result.canSave)
    throw new HrError(
      'Resolve attendance blockers before saving a calculation.'
    );
  const id = getUuid(),
    result = { ...p.result, id, canSave: false, canCreateDrafts: true };
  const readScopes = p.source.rows.flatMap((r) => [
    { date: r.event.businessDate, siteId: r.event.siteId as string | null },
    {
      date: dateAt(
        r.outcome.effectiveAt ?? r.event.receivedAt,
        r.event.timezone
      ),
      siteId: r.outcome.effectiveSiteId as string | null,
    },
  ]);
  for (const businessDate of savedCalculationDates(p.result))
    readScopes.push({ date: businessDate, siteId: null });
  for (const session of p.paired.sessions)
    for (const interval of session.workIntervals)
      for (
        let d = dateAt(interval.startAt, p.result.timezone);
        d <= dateAt(interval.endAt - 1, p.result.timezone);
        d = addDay(d)
      )
        readScopes.push({ date: d, siteId: session.siteId });
  const frozenScopes = [
    ...new Map(
      readScopes.map((scope) => [`${scope.date}:${scope.siteId ?? ''}`, scope])
    ).values(),
  ];
  const scopes = await attendanceScopes(ctx, p.input.personId, frozenScopes);
  return persist(
    ctx,
    'calculation.save',
    data,
    { id },
    (q) => [
      ...scopes,
      streamGuard(ctx, p.input.personId, p.source.revision),
      ...snapshotSourceGuards(ctx, p.p),
      timesheetSourceGuard(ctx, p),
      q.insert(hrAttendanceCalculation).values({
        id,
        companyId: ctx.companyId,
        personId: p.input.personId,
        businessDate: p.input.businessDate,
        timezone: p.result.timezone,
        streamVersion: p.source.revision,
        fingerprint: expectedFingerprint,
        resultJson: JSON.stringify(result),
        sourceJson: JSON.stringify({
          input,
          attendanceFingerprint: p.source.fingerprint,
          calculationFingerprint: expectedFingerprint,
          readScopes: frozenScopes,
        }),
        createdBy: ctx.userId,
        createdAt: Date.now(),
      }),
    ],
    p.input.personId
  );
}
export async function calculationDetail(
  ctx: HrContext,
  id: string
): Promise<AttendanceCalculation> {
  await reader(ctx);
  const [r] = await db()
    .select()
    .from(hrAttendanceCalculation)
    .where(
      and(
        eq(hrAttendanceCalculation.companyId, ctx.companyId),
        eq(hrAttendanceCalculation.id, identifier.parse(id))
      )
    );
  if (!r) throw new HrError('Attendance calculation not found.', 404);
  await attendancePersonScope(ctx, r.personId, r.businessDate);
  const saved = JSON.parse(r.resultJson) as AttendanceCalculation;
  if (saved.personId !== r.personId || saved.businessDate !== r.businessDate)
    throw new HrError('Saved calculation identity is inconsistent.', 409);
  const sourceInput = JSON.parse(r.sourceJson);
  const scopes = await calculationHistoryScopes(
    ctx,
    saved,
    sourceInput.readScopes
  );
  await assertCalculationHistoryScope(ctx, r.personId, scopes);
  let fresh: Awaited<ReturnType<typeof prepareCalculation>> | undefined;
  try {
    fresh = await prepareCalculation(ctx, sourceInput.input);
  } catch (error) {
    // Today's source may extend beyond this reader's scope; authorized historical evidence remains readable.
    if (!(error instanceof HrError) || ![403, 404, 409].includes(error.status))
      throw error;
  }
  const historicalDates = savedCalculationDates(saved);
  const existingTimesheets = await db()
    .select({
      id: hrTimesheet.id,
      date: hrTimesheet.date,
      siteId: hrTimesheet.siteId,
      status: hrTimesheet.status,
      version: hrTimesheet.version,
    })
    .from(hrTimesheet)
    .where(
      and(
        timesheetSourceCondition(ctx, r.personId, historicalDates),
        timesheetReadCondition(ctx)
      )
    );
  const sourceCurrent =
    !!fresh && fresh.result.sourceFingerprint === saved.sourceFingerprint;
  await current(ctx);
  await assertCalculationHistoryScope(ctx, r.personId, scopes);
  return {
    ...saved,
    calendar: scheduleCalendarForReader(ctx, r.personId, saved.calendar),
    source: {
      ...saved.source,
      ...(saved.source.dayControl
        ? {
            dayControl: {
              ...saved.source.dayControl,
              reason: attendanceManager(ctx)
                ? saved.source.dayControl.reason
                : null,
              canLock: false,
              canUnlock: false,
            },
          }
        : {}),
    },
    sourceCurrent,
    existingTimesheets,
    canSave: false,
    canCreateDrafts:
      ctx.permissions.includes('time.write') &&
      sourceCurrent &&
      fresh?.p.person.status === 'active' &&
      fresh.result.status === 'ready' &&
      !fresh.result.roundingDeltaMinutes &&
      !fresh.result.buckets?.unconfirmedEarlyMinutes &&
      !fresh.result.buckets?.unconfirmedLateMinutes &&
      !fresh.result.buckets?.nonWorkingDayMinutes &&
      fresh.paired.sessions.some((session) => session.workIntervals.length > 0),
  };
}
const minuteTime = (m: number) =>
  m === 1440
    ? '24:00'
    : `${Math.floor(m / 60)
        .toString()
        .padStart(2, '0')}:${(m % 60).toString().padStart(2, '0')}`;
const draftCreationInput = z
  .object({
    calculationId: identifier,
    expectedFingerprint: z.string().length(64),
    idempotencyKey,
    workLimitAuthorization: z
      .object({ evaluationId: identifier, exceptionId: identifier })
      .strict()
      .optional(),
  })
  .strict();

/** The same prepared targets feed both a preview and the eventual atomic write. */
export async function prepareAttendanceDrafts(
  ctx: HrContext,
  raw: unknown,
  options: { targetIds?: string[] } = {}
) {
  await current(ctx);
  assertPermission(ctx, 'time.write');
  const data = draftCreationInput.parse(raw);
  const [saved] = await db()
    .select()
    .from(hrAttendanceCalculation)
    .where(
      and(
        eq(hrAttendanceCalculation.companyId, ctx.companyId),
        eq(hrAttendanceCalculation.id, data.calculationId)
      )
    );
  if (!saved) throw new HrError('Attendance calculation not found.', 404);
  const p = await prepareCalculation(ctx, JSON.parse(saved.sourceJson).input);
  if (
    p.result.sourceFingerprint !== data.expectedFingerprint ||
    saved.fingerprint !== data.expectedFingerprint
  )
    throw new HrError(
      'Attendance calculation changed. Refresh and try again.',
      409
    );
  if (p.result.status !== 'ready' || p.p.person.status !== 'active')
    throw new HrError('Resolve attendance blockers before creating drafts.');
  if (
    p.result.roundingDeltaMinutes ||
    p.result.buckets?.unconfirmedEarlyMinutes ||
    p.result.buckets?.unconfirmedLateMinutes ||
    p.result.buckets?.nonWorkingDayMinutes
  )
    throw new HrError(
      'Attendance allocation requires manual review before creating drafts.'
    );
  const now = Date.now(),
    drafts: Array<typeof hrTimesheet.$inferInsert> = [],
    guards: Array<{
      id: string;
      key: string;
      clockId: string | null;
      siteId: string;
      date: string;
      start: string;
      end: string;
    }> = [];
  const slices = p.paired.sessions.flatMap((session) => {
    const bridge = bridgeAttendanceTime({
      businessDate: p.input.businessDate,
      timezone: p.result.timezone,
      workIntervals: session.workIntervals,
      breakIntervals: session.breakIntervals,
    });
    return bridge.workSlices.map((slice) => ({
      session,
      bridge,
      slice,
      key: `attendance:${p.input.personId}:${p.source.fingerprint}:${session.sessionKey}:${slice.date}:${slice.startMinute}:${slice.endMinute}`,
    }));
  });
  if (slices.length > 64)
    throw new HrError(
      'A single attendance calculation can create at most 64 timesheet drafts. Review the source intervals before continuing.'
    );
  const existingLinks: Array<{ sourceKey: string }> = slices.length
    ? await db()
        .select({ sourceKey: hrAttendanceTimesheetLink.sourceKey })
        .from(hrAttendanceTimesheetLink)
        .where(
          and(
            eq(hrAttendanceTimesheetLink.companyId, ctx.companyId),
            sql`${hrAttendanceTimesheetLink.sourceKey} in(select value from json_each(${JSON.stringify(slices.map((s) => s.key))}))`
          )
        )
    : [];
  if (existingLinks.length)
    throw new HrError('Attendance source already has a timesheet draft.', 409);
  if (!p.p.calculationInput)
    throw new HrError('Resolve attendance blockers before creating drafts.');
  for (const { session, bridge, slice, key } of slices) {
    const offset = slice.date === p.input.businessDate ? 0 : 1440,
      observed = [
        {
          startMinute: slice.startMinute + offset,
          endMinute: slice.endMinute + offset,
        },
      ];
    const calc = calculateSchedule({
      ...p.p.calculationInput,
      observed,
      actualBreaks: bridge.actualBreaks,
    });
    const b = calc.buckets;
    if (
      !b ||
      calc.blockers.length ||
      calc.roundingDeltaMinutes ||
      b.unconfirmedEarlyMinutes ||
      b.unconfirmedLateMinutes ||
      b.nonWorkingDayMinutes
    )
      throw new HrError(
        'Attendance allocation requires manual review before creating drafts.'
      );
    const normal = b.normalMinutes,
      ot =
        b.earlyOvertimeMinutes +
        b.lateOvertimeMinutes +
        b.restDayMinutes +
        b.publicHolidayMinutes,
      breakMinutes = b.breakMinutes;
    if (normal + ot + breakMinutes !== slice.endMinute - slice.startMinute)
      throw new HrError(
        'Attendance allocation requires manual review before creating drafts.'
      );
    const clockId = p.source.rows.find(
      (r) => r.event.clientSessionId === session.sessionKey
    )?.outcome.clockSessionId;
    if (
      p.timesheets.some(
        (t) =>
          t.date === slice.date &&
          (t.source === `face:${clockId}` ||
            !t.startTime ||
            !t.endTime ||
            (t.startTime < minuteTime(slice.endMinute) &&
              t.endTime > minuteTime(slice.startMinute)))
      )
    )
      throw new HrError(
        'Attendance overlaps an existing timesheet. Reconcile it before creating drafts.',
        409
      );
    const id = options.targetIds?.[drafts.length] ?? getUuid();
    drafts.push({
      id,
      companyId: ctx.companyId,
      personId: p.input.personId,
      siteId: session.siteId,
      date: slice.date,
      startTime: minuteTime(slice.startMinute),
      endTime: minuteTime(slice.endMinute),
      normalMinutes: normal,
      otMinutes: ot,
      breakMinutes,
      status: 'draft',
      source: `attendance:${saved.id}`,
      remark: JSON.stringify({
        calculationId: saved.id,
        normalMinutes: normal,
        earlyOvertimeMinutes: b.earlyOvertimeMinutes,
        lateOvertimeMinutes: b.lateOvertimeMinutes,
        restDayMinutes: b.restDayMinutes,
        publicHolidayMinutes: b.publicHolidayMinutes,
        requiresHumanReview: true,
      }),
      version: 1,
      createdBy: ctx.userId,
      createdAt: now,
      updatedAt: now,
    });
    guards.push({
      id,
      key,
      clockId: clockId ?? null,
      siteId: session.siteId,
      date: slice.date,
      start: minuteTime(slice.startMinute),
      end: minuteTime(slice.endMinute),
    });
  }
  if (!drafts.length)
    throw new HrError('No complete attendance intervals are available.');
  if (drafts.length > 64)
    throw new HrError(
      'A single attendance calculation can create at most 64 timesheet drafts. Review the source intervals before continuing.'
    );
  if (options.targetIds && options.targetIds.length !== drafts.length)
    throw new HrError(
      'Attendance targets changed. Create a new evaluation.',
      409
    );
  const normal = drafts.reduce((s, d) => s + (d.normalMinutes ?? 0), 0),
    ot = drafts.reduce((s, d) => s + (d.otMinutes ?? 0), 0);
  const b = p.result.buckets!;
  if (
    normal !== b.normalMinutes ||
    ot !==
      b.earlyOvertimeMinutes +
        b.lateOvertimeMinutes +
        b.restDayMinutes +
        b.publicHolidayMinutes
  )
    throw new HrError(
      'Attendance allocation requires manual review before creating drafts.'
    );
  const ids = drafts.map((d) => d.id!);
  const adoptedDates = [...new Set(guards.map((g) => g.date))];
  for (const date of adoptedDates)
    await assertTimeMonthWritable(ctx, p.input.personId, date);
  const sourceGuards = (_q: any): AtomicStep[] => [
    ...adoptedDates.map((date) =>
      timeAdoptionGuard(ctx, p.input.personId, date)
    ),
    streamGuard(ctx, p.input.personId, p.source.revision),
    ...snapshotSourceGuards(ctx, p.p),
    timesheetSourceGuard(ctx, p),
    ...guards.flatMap((g) => [
      attendancePersonGuard(ctx, p.input.personId, g.date, g.siteId),
      companyGuard(
        ctx,
        assignmentCondition(ctx, p.input.personId, g.siteId, g.date)
      ),
      companyGuard(
        ctx,
        sql`not exists(select 1 from ${hrTimesheet} where ${hrTimesheet.companyId}=${ctx.companyId} and ${hrTimesheet.personId}=${p.input.personId} and ${hrTimesheet.date}=${g.date} and ${hrTimesheet.status}<>'void' and (${hrTimesheet.startTime} is null or ${hrTimesheet.endTime} is null or (${hrTimesheet.startTime}<${g.end} and ${hrTimesheet.endTime}>${g.start})))`,
        'Attendance overlaps an existing timesheet. Reconcile it before creating drafts.'
      ),
    ]),
  ];
  return {
    data,
    id: saved.id,
    ids,
    drafts,
    personId: p.input.personId,
    guards: sourceGuards,
    build: (q: any): AtomicStep[] => [
      ...sourceGuards(q),
      ...drafts.map((d) => q.insert(hrTimesheet).values(d)),
      ...guards.map((g) =>
        q.insert(hrAttendanceTimesheetLink).values({
          id: getUuid(),
          companyId: ctx.companyId,
          personId: p.input.personId,
          calculationId: saved.id,
          clockSessionId: g.clockId,
          sourceKey: g.key,
          timesheetId: g.id,
          timesheetVersion: 1,
          createdAt: now,
        })
      ),
    ],
  };
}

export async function createDrafts(ctx: HrContext, raw: unknown) {
  await current(ctx);
  assertPermission(ctx, 'time.write');
  const data = draftCreationInput.parse(raw),
    prior = await previous(ctx, 'attendance.drafts.create', data);
  if (prior) {
    await calculationDetail(ctx, data.calculationId);
    return prior;
  }
  const operation = {
      action: 'attendance.drafts.create' as const,
      data: {
        calculationId: data.calculationId,
        expectedFingerprint: data.expectedFingerprint,
      },
    },
    targetIds = await workLimitTargetIds(
      ctx,
      operation,
      data.workLimitAuthorization
    ),
    prepared = await prepareAttendanceDrafts(ctx, data, { targetIds }),
    limit = await prepareWorkLimitPlan(ctx, {
      operation,
      authorization: data.workLimitAuthorization,
      requestKey: data.idempotencyKey,
      changes: prepared.drafts.map((draft) => ({
        before: null,
        after: {
          id: draft.id!,
          personId: draft.personId,
          siteId: draft.siteId,
          date: draft.date,
          normalMinutes: draft.normalMinutes,
          otMinutes: draft.otMinutes ?? 0,
          status: 'draft' as const,
          version: 1,
        },
      })),
    });
  const result = await persist(
    ctx,
    'drafts.create',
    data,
    { id: prepared.id, ids: prepared.ids },
    (q) => [...limit.before(q), ...prepared.build(q), ...limit.after(q)],
    prepared.personId,
    true
  );
  return limit.result(result);
}
export async function placeholder(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  await reader(ctx);
  if (!attendanceManager(ctx) && ctx.role !== 'foreman')
    throw new HrError('Permission denied.', 403);
  const create = action === 'placeholder.create',
    data = create
      ? z
          .object({
            personId: identifier,
            businessDate: date,
            reason: z.string().trim().min(1).max(1000),
            idempotencyKey,
          })
          .strict()
          .parse(raw)
      : z
          .object({
            id: identifier,
            version,
            reason: z.string().trim().min(1).max(1000),
            idempotencyKey,
          })
          .strict()
          .parse(raw);
  const prior = await previous(ctx, 'attendance.' + action, data);
  if (prior) return prior;
  let old: typeof hrAttendanceDay.$inferSelect | undefined;
  if ('id' in data) {
    [old] = await db()
      .select()
      .from(hrAttendanceDay)
      .where(
        and(
          eq(hrAttendanceDay.companyId, ctx.companyId),
          eq(hrAttendanceDay.id, data.id)
        )
      );
    if (!old) throw new HrError('Attendance day not found.', 404);
    if (old.status !== 'placeholder' || old.version !== data.version)
      throw new HrError('Attendance day changed. Refresh and try again.', 409);
  }
  const personId = 'personId' in data ? data.personId : old!.personId,
    businessDate =
      'businessDate' in data ? data.businessDate : old!.businessDate;
  const source = await daySource(ctx, personId, businessDate);
  if (source.rows.length)
    throw new HrError(
      'Raw attendance cannot be removed by cancelling a placeholder.',
      409
    );
  // A withdrawn placeholder keeps its day row (one per person and date), so
  // creating it again re-opens that row instead of inserting a duplicate.
  const reopened: typeof hrAttendanceDay.$inferSelect | undefined = create
    ? source.day
    : undefined;
  if (reopened && reopened.status !== 'withdrawn')
    throw new HrError(
      reopened.status === 'placeholder'
        ? 'A placeholder already exists for this day.'
        : 'Attendance day already has a recorded status.',
      409
    );
  const c = await company(ctx),
    id = old?.id ?? reopened?.id ?? getUuid(),
    s = await stream(ctx, personId),
    now = Date.now();
  return persist(
    ctx,
    action,
    data,
    { id },
    (q) => [
      attendancePersonGuard(ctx, personId, businessDate),
      ...streamSteps(q, ctx, personId, s),
      streamGuard(ctx, personId, source.revision + 1),
      old
        ? companyGuard(
            ctx,
            sql`exists(select 1 from ${hrAttendanceDay} where ${hrAttendanceDay.id}=${old.id} and ${hrAttendanceDay.version}=${old.version} and ${hrAttendanceDay.status}='placeholder')`
          )
        : reopened
          ? companyGuard(
              ctx,
              sql`exists(select 1 from ${hrAttendanceDay} where ${hrAttendanceDay.id}=${reopened.id} and ${hrAttendanceDay.version}=${reopened.version} and ${hrAttendanceDay.status}='withdrawn')`
            )
          : undefined,
      old
        ? q
            .update(hrAttendanceDay)
            .set({
              status: 'withdrawn',
              reason: data.reason,
              version: old.version + 1,
              updatedAt: now,
            })
            .where(eq(hrAttendanceDay.id, old.id))
        : reopened
          ? q
              .update(hrAttendanceDay)
              .set({
                status: 'placeholder',
                reason: data.reason,
                version: reopened.version + 1,
                updatedAt: now,
              })
              .where(
                and(
                  eq(hrAttendanceDay.id, reopened.id),
                  eq(hrAttendanceDay.version, reopened.version),
                  eq(hrAttendanceDay.status, 'withdrawn')
                )
              )
          : q.insert(hrAttendanceDay).values({
              id,
              companyId: ctx.companyId,
              personId,
              businessDate,
              timezone: c.timezone,
              status: 'placeholder',
              reason: data.reason,
              createdBy: ctx.userId,
              version: 1,
              createdAt: now,
              updatedAt: now,
            }),
    ],
    personId
  );
}
