import { and, asc, desc, eq, isNull, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic } from '@/core/db/atomic';
import {
  hrAttendanceAttachment,
  hrAttendanceCalculation,
  hrAttendanceDay,
  hrAttendanceEvent,
  hrAttendanceEventOutcome,
  hrAttendanceFence,
} from '@/config/db/hr-attendance-schema';
import { hrAssignment, hrPerson, hrSite } from '@/config/db/hr-core-schema';
import { hrClockSession } from '@/config/db/hr-face-schema';
import type {
  AttendanceAttachment,
  AttendanceCalculation,
  AttendanceConfiguration,
  AttendanceDay,
  AttendanceEventDetail,
  AttendanceEventSummary,
  AttendanceMonth,
  AttendancePage,
  AttendanceSession,
  AttendanceSite,
} from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';

import { assertCurrentContext, HrError, permissionGuard } from '../core';
import { retainedFixedBreaks } from '../scheduling/calculation';
import { monthPerson, people as schedulePeople } from '../scheduling/reads';
import { monthBounds } from '../scheduling/shared';
import {
  assertAttendanceScopes,
  attendanceManager,
  attendancePersonGuard,
  attendancePersonScope,
  attendanceScopes,
} from './access';
import {
  attendanceEmploymentInScope,
  attendanceEmploymentSnapshot,
} from './employment';
import { currentClock } from './events';
import { facePolicySnapshot } from './face-policy';
import { pairAttendanceEvents } from './pairing';
import { pendingFaceClock, pendingFaceClockState } from './pending-face-clock';
import {
  addDay,
  company,
  current,
  dataFingerprint,
  date,
  dateAt,
  eventRows,
  identifier,
  importLegacy,
  limits,
  MAX_SESSION,
  paging,
  pairEvent,
  reader,
  stream,
  type EventRow,
} from './shared';
import { attendanceSiteAccess, attendanceSiteCondition } from './site-access';

export const attachmentDto = (
  r: typeof hrAttendanceAttachment.$inferSelect
): AttendanceAttachment => ({
  id: r.id,
  filename: r.filename,
  mime: r.mime,
  size: r.size,
  sha256: r.sha256,
  purpose: r.purpose as AttendanceAttachment['purpose'],
  createdAt: r.createdAt,
  canDownload: true,
});
export async function configuration(
  ctx: HrContext
): Promise<AttendanceConfiguration> {
  await current(ctx);
  const c = await company(ctx);
  const facePolicy = await facePolicySnapshot(ctx);
  if (ctx.personId) await importLegacy(ctx, ctx.personId);
  const open = await currentClock(ctx);
  const pendingState =
    !open && ctx.permissions.includes('self.clock')
      ? await pendingFaceClockState(ctx)
      : { pending: null, ambiguous: false };
  const pending = pendingState.pending;
  const [pendingSite] = pending
    ? await db()
        .select({ name: hrSite.name })
        .from(hrSite)
        .where(
          and(
            eq(hrSite.companyId, ctx.companyId),
            eq(hrSite.id, pending.siteId)
          )
        )
        .limit(1)
    : [];
  let active = false;
  if (ctx.personId) {
    const [p] = await db()
      .select({ status: hrPerson.status })
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.companyId, ctx.companyId),
          eq(hrPerson.id, ctx.personId)
        )
      );
    active = p?.status === 'active';
  }
  const canRecord = Boolean(
    ctx.personId && ctx.permissions.includes('self.clock') && (active || open)
  );
  return {
    personId: ctx.personId ?? null,
    timezone: c.timezone,
    serverNow: Date.now(),
    canRead:
      attendanceManager(ctx) ||
      ctx.role === 'foreman' ||
      Boolean(ctx.personId && ctx.permissions.includes('self.read')),
    canReadTeam: attendanceManager(ctx) || ctx.role === 'foreman',
    canManageFences: attendanceManager(ctx),
    canReviewCorrections: ctx.permissions.includes('attendance.review'),
    canCreatePlaceholders: attendanceManager(ctx) || ctx.role === 'foreman',
    canCreateDrafts: ctx.permissions.includes('time.write'),
    canRecordOwn: canRecord,
    faceReviewRequired: facePolicy.mode === 'review',
    pendingFaceClock: pending
      ? { ...pending, siteName: pendingSite?.name ?? '' }
      : null,
    pendingFaceClockAmbiguous: pendingState.ambiguous,
    manualEnabled: true,
    offlineEnabled: true,
    openClock: open,
    limits,
  };
}
export async function people(ctx: HrContext, raw: Record<string, unknown>) {
  await reader(ctx);
  return schedulePeople(ctx, raw);
}
export async function sites(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<AttendancePage<AttendanceSite>> {
  const siteManager = ctx.permissions.includes('attendance.sites.manage');
  if (siteManager) await assertCurrentContext(ctx);
  else await reader(ctx);
  const p = paging.parse(raw),
    at = date.parse(raw.businessDate),
    id = raw.id ? identifier.parse(raw.id) : undefined,
    personId = raw.personId ? identifier.parse(raw.personId) : ctx.personId;
  const closing = id && ctx.personId ? await currentClock(ctx) : null;
  const pending =
    id && ctx.personId && !closing && ctx.permissions.includes('self.clock')
      ? await pendingFaceClock(ctx)
      : null;
  const closeAllowed = Boolean(
    id &&
    personId === ctx.personId &&
    (closing?.siteId === id || pending?.siteId === id)
  );
  const scope =
    (attendanceManager(ctx) || siteManager) && !raw.personId
      ? sql`1`
      : personId && personId === ctx.personId
        ? attendanceSiteCondition(ctx, personId, sql`${hrSite.id}`)
        : attendanceManager(ctx) || siteManager
          ? sql`1`
          : personId
            ? sql`exists(select 1 from ${hrAssignment} a where a.company_id=${ctx.companyId} and a.person_id=${personId} and a.site_id=${hrSite.id} and a.start_on<=${at} and (a.end_on is null or a.end_on>=${at}) ${ctx.role === 'foreman' && personId !== ctx.personId ? sql`and a.foreman_user_id=${ctx.userId}` : sql``})`
            : sql`0`;
  if (personId && !closeAllowed) {
    if (siteManager) await attendanceSiteAccess(ctx, personId);
    else await attendancePersonScope(ctx, personId, at);
  }
  const where = and(
    eq(hrSite.companyId, ctx.companyId),
    id ? eq(hrSite.id, id) : undefined,
    closeAllowed ? undefined : eq(hrSite.status, 'active'),
    closeAllowed ? undefined : scope
  );
  const [rows, [count]] = await Promise.all([
    db()
      .select()
      .from(hrSite)
      .where(where)
      .orderBy(asc(hrSite.name), asc(hrSite.id))
      .limit(p.pageSize)
      .offset((p.page - 1) * p.pageSize),
    db()
      .select({ total: sql<number>`count(*)` })
      .from(hrSite)
      .where(where),
  ]);
  const items: AttendanceSite[] = [];
  for (const r of rows) {
    const [f] = await db()
      .select()
      .from(hrAttendanceFence)
      .where(
        and(
          eq(hrAttendanceFence.companyId, ctx.companyId),
          eq(hrAttendanceFence.siteId, r.id),
          eq(hrAttendanceFence.isCurrent, true)
        )
      )
      .limit(1);
    items.push({
      id: r.id,
      name: r.name,
      address: r.address,
      latitude: r.latitude,
      longitude: r.longitude,
      fence: f
        ? {
            id: f.id,
            key: f.key,
            revision: f.revision,
            version: f.version,
            status: 'published',
            isCurrent: true,
            definition: JSON.parse(f.definitionJson),
          }
        : null,
    });
  }
  await assertCurrentContext(ctx);
  return { ...p, total: Number(count.total), items };
}
export async function exactRow(ctx: HrContext, id: string) {
  await reader(ctx);
  const [r] = await db()
    .select({ event: hrAttendanceEvent, outcome: hrAttendanceEventOutcome })
    .from(hrAttendanceEvent)
    .innerJoin(
      hrAttendanceEventOutcome,
      eq(hrAttendanceEventOutcome.eventId, hrAttendanceEvent.id)
    )
    .where(
      and(
        eq(hrAttendanceEvent.companyId, ctx.companyId),
        eq(hrAttendanceEvent.id, id)
      )
    )
    .limit(1);
  if (!r) throw new HrError('Attendance record not found.', 404);
  await rowScope(ctx, r);
  return r as EventRow;
}
export async function rowScope(ctx: HrContext, r: EventRow) {
  return attendanceScopes(ctx, r.event.personId, [
    { date: r.event.businessDate, siteId: r.event.siteId },
    {
      date: dateAt(
        r.outcome.effectiveAt ?? r.event.receivedAt,
        r.event.timezone
      ),
      siteId: r.outcome.effectiveSiteId,
    },
  ]);
}
/** A session is one authorization unit, including days between its endpoints. */
async function sessionScope(ctx: HrContext, rows: EventRow[]) {
  for (const r of rows) await rowScope(ctx, r);
  const effective = rows.filter(
    (r) =>
      r.outcome.disposition === 'accepted' &&
      !r.outcome.excluded &&
      r.outcome.effectiveAt !== null
  );
  if (!effective.length) return;
  const first = Math.min(...effective.map((r) => r.outcome.effectiveAt!)),
    last = Math.max(...effective.map((r) => r.outcome.effectiveAt!)),
    start = dateAt(first, rows[0].event.timezone),
    end = dateAt(Math.max(first, last - 1), rows[0].event.timezone),
    sites = [...new Set(effective.map((r) => r.outcome.effectiveSiteId))];
  // Invalid, very long evidence must not produce an unbounded scope walk.
  if ((Date.parse(end) - Date.parse(start)) / 86400000 >= 100)
    throw new HrError(
      'Attendance record is not available in your current scope.',
      403
    );
  for (let day = start; day <= end; day = addDay(day))
    for (const siteId of sites)
      await attendancePersonScope(ctx, rows[0].event.personId, day, siteId);
}
const scopeDenied = (error: unknown) =>
  error instanceof HrError && (error.status === 403 || error.status === 404);
function sessionGroups(rows: EventRow[]) {
  const groups = new Map<string, EventRow[]>();
  for (const row of rows) {
    const group = groups.get(row.event.clientSessionId) ?? [];
    group.push(row);
    groups.set(row.event.clientSessionId, group);
  }
  return [...groups.values()];
}
export async function eventDto(
  ctx: HrContext,
  r: EventRow,
  detail = false
): Promise<AttendanceEventDetail> {
  const [[p], [s], attachments] = await Promise.all([
    db()
      .select({ name: hrPerson.fullName })
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.companyId, ctx.companyId),
          eq(hrPerson.id, r.event.personId)
        )
      ),
    db()
      .select({ name: hrSite.name })
      .from(hrSite)
      .where(
        and(eq(hrSite.companyId, ctx.companyId), eq(hrSite.id, r.event.siteId))
      ),
    detail
      ? db()
          .select()
          .from(hrAttendanceAttachment)
          .where(
            and(
              eq(hrAttendanceAttachment.companyId, ctx.companyId),
              eq(hrAttendanceAttachment.eventId, r.event.id)
            )
          )
      : Promise.resolve([]),
  ]);
  const e = r.event,
    o = r.outcome,
    evidence = JSON.parse(e.evidenceJson);
  return {
    id: e.id,
    clientEventId:
      e.source === 'legacy_face' || e.source === 'approved_correction'
        ? null
        : e.clientEventId,
    personId: e.personId,
    personName: p?.name ?? '',
    siteId: e.siteId,
    siteName: s?.name ?? '',
    kind: e.kind as AttendanceEventDetail['kind'],
    source: e.source as AttendanceEventDetail['source'],
    deviceCapturedAt: e.deviceCapturedAt,
    receivedAt: e.receivedAt,
    effectiveAt: o.effectiveAt,
    timeAuthority: o.timeAuthority as AttendanceEventDetail['timeAuthority'],
    businessDate: e.businessDate,
    clockSessionId: o.clockSessionId,
    sessionKey: e.clientSessionId,
    disposition: o.disposition as AttendanceEventDetail['disposition'],
    outcomeVersion: o.version,
    reasonCodes: JSON.parse(o.reasonCodesJson),
    location: JSON.parse(o.locationResultJson),
    faceVerified: evidence.faceVerified === true,
    ...(detail
      ? {
          pendingClockInEventId:
            typeof evidence.pendingClockInEventId === 'string'
              ? evidence.pendingClockInEventId
              : null,
        }
      : {}),
    livenessStatus: evidence.livenessStatus ?? null,
    canOpen: true,
    canRequestCorrection: true,
    original: {
      kind: e.kind as AttendanceEventDetail['kind'],
      siteId: e.siteId,
      deviceCapturedAt: e.deviceCapturedAt,
      receivedAt: e.receivedAt,
      location: detail ? JSON.parse(e.locationJson) : null,
      device: detail ? JSON.parse(e.deviceJson) : null,
    },
    effective: {
      kind: o.effectiveKind as AttendanceEventDetail['kind'],
      siteId: o.effectiveSiteId,
      occurredAt: o.effectiveAt,
      excluded: o.excluded,
      correctionId: o.correctionId,
    },
    attachments: attachments.map(attachmentDto),
    canReadPreciseLocation: detail,
  };
}
export async function eventDetail(ctx: HrContext, id: string) {
  const r = await exactRow(ctx, identifier.parse(id)),
    dto = await eventDto(ctx, r, true);
  const guards = await rowScope(ctx, r);
  await atomic(() => [permissionGuard(ctx), ...guards]);
  return dto;
}
export function queryDates(raw: Record<string, unknown>) {
  const bounds = raw.month ? monthBounds(raw.month) : undefined,
    day = raw.businessDate ? date.parse(raw.businessDate) : undefined;
  if (day && bounds && !day.startsWith(bounds.month + '-'))
    throw new HrError('Business date must be inside the selected month.');
  if (!day && !bounds)
    throw new HrError('Select an attendance month or business date.');
  return { start: day ?? bounds!.start, end: day ?? bounds!.end };
}
export async function events(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<AttendancePage<AttendanceEventSummary>> {
  await reader(ctx);
  const p = paging.parse(raw),
    range = queryDates(raw),
    personId = identifier.parse(raw.personId ?? ctx.personId ?? '');
  if (raw.month) await monthPerson(ctx, { month: raw.month, personId });
  else await attendancePersonScope(ctx, personId, range.start);
  await importLegacy(ctx, personId);
  const where = and(
    eq(hrAttendanceEvent.companyId, ctx.companyId),
    eq(hrAttendanceEvent.personId, personId),
    sql`${hrAttendanceEvent.businessDate}>=${range.start} and ${hrAttendanceEvent.businessDate}<=${range.end}`,
    raw.siteId
      ? eq(hrAttendanceEvent.siteId, identifier.parse(raw.siteId))
      : undefined,
    raw.disposition
      ? eq(
          hrAttendanceEventOutcome.disposition,
          z
            .enum(['accepted', 'review_required', 'rejected'])
            .parse(raw.disposition)
        )
      : undefined
  );
  // Raw and corrected scopes must both be checked before count/offset. Filtering
  // a SQL page afterwards gives a false total or fails the whole page with 403.
  // The range is one person and at most one month (10,000 rows max). Scope
  // depends only on each row's raw and effective date/site, so it is checked
  // once per distinct pair instead of once per row.
  const rows = (await eventRows(ctx, personId, where)).reverse();
  const visible: EventRow[] = [],
    allowed = new Map<string, boolean>();
  for (const row of rows) {
    const key = [
      row.event.businessDate,
      row.event.siteId,
      dateAt(
        row.outcome.effectiveAt ?? row.event.receivedAt,
        row.event.timezone
      ),
      row.outcome.effectiveSiteId,
    ].join('|');
    let ok = allowed.get(key);
    if (ok === undefined) {
      try {
        await rowScope(ctx, row);
        ok = true;
      } catch (error) {
        if (!scopeDenied(error)) throw error;
        ok = false;
      }
      allowed.set(key, ok);
    }
    if (ok) visible.push(row);
  }
  const items: AttendanceEventSummary[] = [];
  for (const r of visible.slice(
    (p.page - 1) * p.pageSize,
    p.page * p.pageSize
  )) {
    await rowScope(ctx, r);
    const {
      original,
      effective,
      attachments,
      canReadPreciseLocation,
      ...item
    } = await eventDto(ctx, r);
    items.push(item);
  }
  await current(ctx);
  return { ...p, total: visible.length, items };
}
export async function daySource(
  ctx: HrContext,
  personId: string,
  businessDate: string
) {
  await attendancePersonScope(ctx, personId, businessDate);
  await importLegacy(ctx, personId);
  const revision = (await stream(ctx, personId))?.version ?? 0,
    rows = await eventRows(
      ctx,
      personId,
      eq(hrAttendanceEvent.businessDate, businessDate)
    ),
    [day] = await db()
      .select()
      .from(hrAttendanceDay)
      .where(
        and(
          eq(hrAttendanceDay.companyId, ctx.companyId),
          eq(hrAttendanceDay.personId, personId),
          eq(hrAttendanceDay.businessDate, businessDate)
        )
      );
  if (((await stream(ctx, personId))?.version ?? 0) !== revision)
    throw new HrError('Attendance source changed. Refresh and try again.', 409);
  await assertAttendanceScopes(
    ctx,
    personId,
    rows.flatMap((r) => [
      { date: r.event.businessDate, siteId: r.event.siteId },
      {
        date: dateAt(
          r.outcome.effectiveAt ?? r.event.receivedAt,
          r.event.timezone
        ),
        siteId: r.outcome.effectiveSiteId,
      },
    ])
  );
  return {
    rows,
    day,
    revision,
    fingerprint: dataFingerprint(personId, businessDate, rows, day),
  };
}
export async function sessionDtos(
  ctx: HrContext,
  rows: EventRow[]
): Promise<AttendanceSession[]> {
  const pairs = pairAttendanceEvents({
      events: rows.map(pairEvent),
      maxSessionMs: MAX_SESSION,
    }),
    items: AttendanceSession[] = [];
  for (const group of pairs.sessions) {
    const first = rows.find(
      (r) => r.event.clientSessionId === group.sessionKey
    )!;
    const clockId = rows.find(
      (r) =>
        r.event.clientSessionId === group.sessionKey && r.outcome.clockSessionId
    )?.outcome.clockSessionId;
    const [clock] = clockId
      ? await db()
          .select()
          .from(hrClockSession)
          .where(
            and(
              eq(hrClockSession.companyId, ctx.companyId),
              eq(hrClockSession.id, clockId)
            )
          )
      : [];
    const dto = await eventDto(ctx, first),
      [effectiveSite] = await db()
        .select({ name: hrSite.name })
        .from(hrSite)
        .where(
          and(eq(hrSite.companyId, ctx.companyId), eq(hrSite.id, group.siteId))
        );
    const anomalies = [...group.anomalies];
    if (
      group.status === 'open' &&
      group.startAt !== null &&
      Date.now() - group.startAt > MAX_SESSION
    )
      anomalies.push({ code: 'missing_out', eventIds: group.eventIds });
    items.push({
      id: clockId ?? group.sessionKey,
      version: clock?.version ?? 1,
      sessionKey: group.sessionKey,
      personId: first.event.personId,
      personName: dto.personName,
      siteId: group.siteId,
      siteName: effectiveSite?.name ?? '',
      businessDate: first.event.businessDate,
      timezone: first.event.timezone,
      startAt: group.startAt,
      endAt: group.endAt,
      status:
        clock?.status === 'cancelled'
          ? 'cancelled'
          : anomalies.length
            ? 'anomalous'
            : group.status,
      eventIds: group.eventIds,
      workIntervals: group.workIntervals,
      breakIntervals: group.breakIntervals,
      anomalies,
      canRequestCorrection: true,
    });
  }
  return items;
}
export async function sessions(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<AttendancePage<AttendanceSession>> {
  await reader(ctx);
  const p = paging.parse(raw),
    range = queryDates(raw),
    personId = identifier.parse(raw.personId ?? ctx.personId ?? '');
  if (raw.month) await monthPerson(ctx, { personId, month: raw.month });
  else await attendancePersonScope(ctx, personId, range.start);
  await importLegacy(ctx, personId);
  const rows = await eventRows(
    ctx,
    personId,
    sql`exists(select 1 from ${hrAttendanceEvent} candidate where candidate.company_id=${ctx.companyId} and candidate.person_id=${personId} and candidate.client_session_id=${hrAttendanceEvent.clientSessionId} and candidate.business_date>=${range.start} and candidate.business_date<=${range.end})`
  );
  const visible: EventRow[] = [];
  for (const group of sessionGroups(rows)) {
    try {
      await sessionScope(ctx, group);
      visible.push(...group);
    } catch (e) {
      if (!scopeDenied(e)) throw e;
    }
  }
  const items = await sessionDtos(ctx, visible);
  await current(ctx);
  return {
    ...p,
    total: items.length,
    items: items.slice((p.page - 1) * p.pageSize, p.page * p.pageSize),
  };
}
export async function sessionDetail(ctx: HrContext, id: string) {
  await reader(ctx);
  const rows: EventRow[] = await db()
    .select({ event: hrAttendanceEvent, outcome: hrAttendanceEventOutcome })
    .from(hrAttendanceEvent)
    .innerJoin(
      hrAttendanceEventOutcome,
      eq(hrAttendanceEventOutcome.eventId, hrAttendanceEvent.id)
    )
    .where(
      and(
        eq(hrAttendanceEvent.companyId, ctx.companyId),
        sql`(${hrAttendanceEventOutcome.clockSessionId}=${id} or ${hrAttendanceEvent.clientSessionId}=${id})`
      )
    )
    .limit(10001);
  if (!rows.length || rows.length > 10000)
    throw new HrError('Attendance session not found.', 404);
  // A caller-generated session key is not unique across people. Never use the
  // first match to conflate two people's records into one session.
  const people = new Set(rows.map((r) => r.event.personId)),
    keys = new Set(rows.map((r) => r.event.clientSessionId));
  if (people.size !== 1 || keys.size !== 1)
    throw new HrError('Attendance session not found.', 404);
  const complete = await eventRows(
    ctx,
    rows[0].event.personId,
    eq(hrAttendanceEvent.clientSessionId, rows[0].event.clientSessionId)
  );
  await sessionScope(ctx, complete);
  const result = (await sessionDtos(ctx, complete))[0];
  if (!result)
    throw new HrError('Attendance session is awaiting evidence review.', 409);
  await current(ctx);
  return result;
}
/** Missing scheduled minutes; overtime and holiday bucket labels cannot offset a gap. */
function missingScheduledMinutes(calc: AttendanceCalculation): number | null {
  if (calc.expectedMinutes === null || calc.netObservedMinutes === null)
    return null;
  const weekday = new Date(calc.businessDate + 'T00:00:00Z').getUTCDay() || 7,
    rule =
      calc.source.scheduleSource?.effectiveRule ??
      calc.shift?.definition.days.find((day) => day.weekday === weekday);
  if (!rule) return null;
  if (rule.dayType !== 'work') return 0;
  const contains = (
    intervals: Array<{ startMinute: number; endMinute: number }>,
    minute: number
  ) =>
    intervals.some(
      (interval) =>
        interval.startMinute <= minute && minute < interval.endMinute
    );
  const leave = calc.source.approvedLeave.map((item) => {
    const offset =
      ((Date.parse(item.date) - Date.parse(calc.businessDate)) / 86400000) *
      1440;
    return {
      startMinute: item.startMinute + offset,
      endMinute: item.endMinute + offset,
    };
  });
  // A public holiday without a working override suspends that day's expected work.
  const suspended = calc.calendar.flatMap((day) => {
    const offset =
      ((Date.parse(day.date) - Date.parse(calc.businessDate)) / 86400000) *
      1440;
    return day.holiday && !day.workingOverride && [0, 1440].includes(offset)
      ? [{ startMinute: offset, endMinute: offset + 1440 }]
      : [];
  });
  // When punched breaks relocate fixed breaks, time worked inside the released
  // part of a fixed break offsets the punched break elsewhere in the shift.
  const retained = calc.shift
    ? retainedFixedBreaks(
        calc.shift.definition,
        rule.breaks,
        [{ startMinute: rule.startMinute!, endMinute: rule.endMinute! }],
        calc.actualBreaks
      )
    : rule.breaks;
  let missing = 0,
    credit = 0;
  for (let minute = rule.startMinute!; minute < rule.endMinute!; minute++) {
    if (contains(leave, minute) || contains(suspended, minute)) continue;
    const worked =
      contains(calc.observed, minute) && !contains(calc.actualBreaks, minute);
    if (contains(rule.breaks, minute)) {
      if (worked && !contains(retained, minute)) credit++;
      continue;
    }
    if (!worked) missing++;
  }
  return Math.max(0, missing - credit);
}
function planHasEnded(calc: AttendanceCalculation, now: number) {
  const weekday = new Date(calc.businessDate + 'T00:00:00Z').getUTCDay() || 7,
    rule =
      calc.source.scheduleSource?.effectiveRule ??
      calc.shift?.definition.days.find((day) => day.weekday === weekday);
  if (!rule || rule.endMinute === null) return false;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: calc.timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value])
  );
  const elapsed =
    ((Date.parse(dateAt(now, calc.timezone)) - Date.parse(calc.businessDate)) /
      86400000) *
      1440 +
    Number(parts.hour) * 60 +
    Number(parts.minute);
  return elapsed >= rule.endMinute;
}
type Prepare = (typeof import('./calculations'))['prepareCalculation'];
/** One person-day of the live attendance view; scope-denied days stay opaque. */
async function attendanceDayRow(
  ctx: HrContext,
  person: { id: string; fullName: string },
  day: string,
  c: { timezone: string },
  prepareCalculation: Prepare,
  employmentInScope: boolean | null
): Promise<AttendanceDay> {
  const base: AttendanceDay = {
    id: null,
    personId: person.id,
    personName: person.fullName,
    businessDate: day,
    timezone: c.timezone,
    version: null,
    status: 'outside_scope',
    employmentInScope: null,
    anomalyCodes: [],
    eventCount: 0,
    sessionCount: 0,
    actualMinutes: null,
    expectedMinutes: null,
    lateMinutes: null,
    earlyDepartureMinutes: null,
    shortMinutes: null,
    sourceFingerprint: null,
    latestCalculationId: null,
    canRequestCorrection: false,
    canCreatePlaceholder: false,
    canCancelPlaceholder: false,
  };
  let prepared: Awaited<ReturnType<typeof prepareCalculation>>;
  try {
    await attendancePersonScope(ctx, person.id, day);
    prepared = await prepareCalculation(ctx, {
      personId: person.id,
      businessDate: day,
      earlyOvertimeConfirmed: false,
      lateOvertimeConfirmed: false,
    });
    for (const group of sessionGroups(prepared.source.rows))
      await sessionScope(ctx, group);
  } catch (e) {
    if (scopeDenied(e)) return base;
    throw e;
  }
  const { source, result: calc } = prepared,
    sessions = await sessionDtos(ctx, source.rows),
    stored = source.day,
    [calculation] = await db()
      .select()
      .from(hrAttendanceCalculation)
      .where(
        and(
          eq(hrAttendanceCalculation.companyId, ctx.companyId),
          eq(hrAttendanceCalculation.personId, person.id),
          eq(hrAttendanceCalculation.businessDate, day)
        )
      )
      .orderBy(
        desc(hrAttendanceCalculation.createdAt),
        desc(hrAttendanceCalculation.id)
      )
      .limit(1);
  // A calendar public holiday is a paid day off: staying home is not an
  // absence and partial holiday work is not late, early or short. A placeholder
  // without raw records is pending, neither worked nor absent.
  const calendarDay = calc.calendar?.find((d) => d.date === day),
    holiday = Boolean(calendarDay?.holiday && !calendarDay.workingOverride),
    pendingPlaceholder =
      stored?.status === 'placeholder' && !source.rows.length,
    plannedGap = !holiday && !pendingPlaceholder && employmentInScope !== false;
  // Nothing is missed on a holiday (0); a pending placeholder is unknown (null).
  const gap = (value: number | null) =>
    employmentInScope === false
      ? null
      : holiday
        ? 0
        : pendingPlaceholder
          ? null
          : value;
  const short = gap(missingScheduledMinutes(calc)),
    late = gap(calc.buckets?.lateArrivalMinutes ?? null),
    early = gap(calc.buckets?.earlyDepartureMinutes ?? null),
    held = source.rows.some(
      (r) => r.outcome.disposition !== 'accepted' && !r.outcome.excluded
    ),
    anomalies = [
      ...new Set([
        ...sessions.flatMap((s) => s.anomalies.map((a) => a.code)),
        ...(held ? ['evidence_review_required'] : []),
        ...(late !== null && late > 0 ? ['late'] : []),
        ...(early !== null && early > 0 ? ['early'] : []),
        ...(short !== null && short > 0 ? ['short_work'] : []),
        ...(plannedGap &&
        !held &&
        !sessions.length &&
        day < dateAt(Date.now(), c.timezone) &&
        planHasEnded(calc, Date.now()) &&
        stored?.status !== 'confirmed_not_worked' &&
        calc.expectedMinutes !== null &&
        calc.expectedMinutes > 0 &&
        calc.blockers.every((code) =>
          ['missing_observations', 'no_closed_work_intervals'].includes(code)
        )
          ? ['absence_candidate']
          : []),
      ]),
    ];
  return {
    ...base,
    // A foreman can review attendance without permission to read employment.
    employmentInScope:
      ctx.personId === person.id || ctx.permissions.includes('employment.read')
        ? employmentInScope
        : null,
    id: stored?.id ?? null,
    version: stored?.version ?? null,
    status:
      held || anomalies.length
        ? 'review_required'
        : sessions.some((s) => s.status === 'open')
          ? 'open'
          : stored?.status === 'confirmed_not_worked'
            ? 'confirmed_not_worked'
            : source.rows.length
              ? 'ready'
              : stored?.status === 'placeholder'
                ? 'placeholder'
                : 'unobserved',
    anomalyCodes: anomalies,
    eventCount: source.rows.length,
    sessionCount: sessions.length,
    sourceFingerprint: source.fingerprint,
    latestCalculationId: calculation?.id ?? null,
    scheduleSource: calc.source.scheduleSource,
    dayControl: calc.source.dayControl,
    actualMinutes: calc.netObservedMinutes,
    expectedMinutes: employmentInScope === false ? null : calc.expectedMinutes,
    lateMinutes: late,
    earlyDepartureMinutes: early,
    shortMinutes: short,
    canRequestCorrection: true,
    canCreatePlaceholder:
      !source.rows.length &&
      !stored &&
      (attendanceManager(ctx) || ctx.role === 'foreman'),
    canCancelPlaceholder:
      stored?.status === 'placeholder' &&
      !source.rows.length &&
      (attendanceManager(ctx) || ctx.role === 'foreman'),
  };
}
export async function days(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<AttendanceMonth> {
  const m = await monthPerson(ctx, raw),
    c = await company(ctx);
  await importLegacy(ctx, m.p.id);
  const { prepareCalculation } = await import('./calculations');
  const employment = await attendanceEmploymentSnapshot(ctx, [m.p.id]);
  const result: AttendanceDay[] = [];
  for (let day = m.start; day <= m.end; day = addDay(day)) {
    result.push(
      await attendanceDayRow(
        ctx,
        m.p,
        day,
        c,
        prepareCalculation,
        attendanceEmploymentInScope(employment, m.p.id, day)
      )
    );
  }
  if (
    JSON.stringify(employment) !==
    JSON.stringify(await attendanceEmploymentSnapshot(ctx, [m.p.id]))
  )
    throw new HrError('Attendance data changed. Refresh and try again.', 409);
  await current(ctx);
  return {
    month: m.month,
    personId: m.p.id,
    personName: m.p.fullName,
    timezone: c.timezone,
    days: result,
  };
}
const queued = (d: AttendanceDay, code: unknown) =>
  d.status !== 'outside_scope' &&
  (d.anomalyCodes.length > 0 ||
    d.status === 'placeholder' ||
    (code === 'unobserved' && d.status === 'unobserved')) &&
  (!code || d.anomalyCodes.includes(String(code)) || d.status === code);
export async function anomalies(ctx: HrContext, raw: Record<string, unknown>) {
  if (raw.scope === 'day') return dayAnomalies(ctx, raw);
  const p = paging.parse(raw),
    month = await days(ctx, raw),
    all = month.days.filter((d) => queued(d, raw.code));
  return {
    ...p,
    total: all.length,
    items: all.slice((p.page - 1) * p.pageSize, p.page * p.pageSize),
  };
}
/** People evaluated live per day queue; larger teams must filter by site. */
export const DAY_QUEUE_MAX_PEOPLE = 300;
/**
 * Exception queue for one business date across every person the reader may
 * see (managers: the company or one site; foremen: their own assignments).
 * Each person-day is evaluated with the same rules as the month view.
 */
export async function dayAnomalies(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<AttendancePage<AttendanceDay>> {
  await reader(ctx);
  const manager = attendanceManager(ctx);
  if (!manager && ctx.role !== 'foreman')
    throw new HrError('Team attendance is not available for this role.', 403);
  const p = paging.parse(raw),
    day = date.parse(raw.businessDate),
    siteId = raw.siteId ? identifier.parse(raw.siteId) : undefined,
    c = await company(ctx);
  if (siteId) {
    const [site] = await db()
      .select({ id: hrSite.id })
      .from(hrSite)
      .where(and(eq(hrSite.companyId, ctx.companyId), eq(hrSite.id, siteId)));
    if (!site) throw new HrError('Record not found in this company', 404);
  }
  const assigned = sql`exists(select 1 from ${hrAssignment} a where a.company_id=${ctx.companyId} and a.person_id=${hrPerson.id} and a.start_on<=${day} and (a.end_on is null or a.end_on>=${day}) ${siteId ? sql`and a.site_id=${siteId}` : sql``} ${manager ? sql`` : sql`and a.foreman_user_id=${ctx.userId}`})`;
  // A worker who has since left (inactive) still owns that day's punches, which
  // must be reviewed before final pay; recorded activity keeps them in the queue.
  // A manager's site filter also counts raw punches at that site (site access
  // without an assignment); foremen stay limited to their own assignments.
  const punched = sql`exists(select 1 from ${hrAttendanceEvent} e where e.company_id=${ctx.companyId} and e.person_id=${hrPerson.id} and e.business_date=${day} ${siteId ? sql`and e.site_id=${siteId}` : sql``})`,
    dayRecord = sql`exists(select 1 from ${hrAttendanceDay} d where d.company_id=${ctx.companyId} and d.person_id=${hrPerson.id} and d.business_date=${day})`;
  const where = and(
    eq(hrPerson.companyId, ctx.companyId),
    or(eq(hrPerson.status, 'active'), punched, dayRecord),
    !manager ? assigned : siteId ? or(assigned, punched) : undefined
  );
  const [count] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(hrPerson)
    .where(where);
  if (Number(count?.total ?? 0) > DAY_QUEUE_MAX_PEOPLE)
    throw new HrError(
      `More than ${DAY_QUEUE_MAX_PEOPLE} people match. Choose a site to narrow the queue.`,
      422
    );
  const people = await db()
    .select({
      id: hrPerson.id,
      fullName: hrPerson.fullName,
      status: hrPerson.status,
    })
    .from(hrPerson)
    .where(where)
    .orderBy(asc(hrPerson.fullName), asc(hrPerson.id));
  const personIds = people.map((person: { id: string }) => person.id);
  const employment = await attendanceEmploymentSnapshot(ctx, personIds);
  const { prepareCalculation } = await import('./calculations');
  const all: AttendanceDay[] = [];
  for (const person of people) {
    await importLegacy(ctx, person.id);
    const row = await attendanceDayRow(
      ctx,
      person,
      day,
      c,
      prepareCalculation,
      attendanceEmploymentInScope(employment, person.id, day)
    );
    if (queued(row, raw.code)) all.push(row);
  }
  const latestPeople = await db()
    .select({
      id: hrPerson.id,
      fullName: hrPerson.fullName,
      status: hrPerson.status,
    })
    .from(hrPerson)
    .where(where)
    .orderBy(asc(hrPerson.fullName), asc(hrPerson.id));
  if (
    JSON.stringify(people) !== JSON.stringify(latestPeople) ||
    JSON.stringify(employment) !==
      JSON.stringify(await attendanceEmploymentSnapshot(ctx, personIds))
  )
    throw new HrError('Attendance data changed. Refresh and try again.', 409);
  await current(ctx);
  return {
    ...p,
    total: all.length,
    items: all.slice((p.page - 1) * p.pageSize, p.page * p.pageSize),
  };
}
