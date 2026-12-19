import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import {
  hrAttendanceAttachment,
  hrAttendanceCorrection,
  hrAttendanceDay,
  hrAttendanceEvent,
  hrAttendanceEventOutcome,
  hrAttendanceTimesheetLink,
} from '@/config/db/hr-attendance-schema';
import { hrPerson, hrSite } from '@/config/db/hr-core-schema';
import { hrClockSession } from '@/config/db/hr-face-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import { user } from '@/config/db/schema';
import type {
  AttendanceCorrection,
  AttendanceCorrectionOperation,
  AttendanceCorrectionPage,
} from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import { timeAdoptionRangeCondition } from '../operations/time-adoption';
import { assignmentCondition } from '../operations/time-scope';
import { workLimitRevisionSteps } from '../work-limits/source';
import {
  attendanceManager,
  attendanceOwn,
  attendancePersonScope,
  attendanceScopeCondition,
  attendanceScopes,
  type AttendanceScope,
} from './access';
import { pairAttendanceEvents } from './pairing';
import { attachmentDto, daySource, eventDto } from './reads';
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
  kind,
  limits,
  MAX_SESSION,
  nullLocation,
  paging,
  pairEvent,
  persist,
  previous,
  reader,
  stream,
  streamGuard,
  streamSteps,
  timestamp,
  version,
  type EventRow,
} from './shared';

const reason = z.string().trim().min(1).max(1000);

function sourceMatchesCorrection(
  source: Awaited<ReturnType<typeof daySource>> | undefined,
  row: typeof hrAttendanceCorrection.$inferSelect
) {
  if (!source) return false;
  if (source.fingerprint === row.sourceFingerprint) return true;
  // The initial M2-B build persisted a global stream revision in its hash.
  // Preserve those pending requests without rewriting their recorded source.
  // Its format did not snapshot day state, so a later (or same-tick) day
  // mutation is conservatively stale even when no event versions changed.
  if (source.day && source.day.updatedAt >= row.createdAt) return false;
  return (
    row.sourceFingerprint ===
    fingerprint({
      personId: row.personId,
      businessDate: row.businessDate,
      revision: row.streamVersion,
      events: source.rows
        .map((r) => ({ id: r.event.id, version: r.outcome.version }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    })
  );
}
const operation = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('add_event'),
      clientRef: identifier,
      sessionKey: identifier,
      eventKind: kind,
      siteId: identifier,
      occurredAt: timestamp,
    })
    .strict(),
  z
    .object({
      kind: z.literal('replace_event'),
      eventId: identifier,
      outcomeVersion: version,
      eventKind: kind,
      siteId: identifier,
      occurredAt: timestamp,
    })
    .strict(),
  z
    .object({
      kind: z.literal('exclude_event'),
      eventId: identifier,
      outcomeVersion: version,
    })
    .strict(),
  z
    .object({
      kind: z.literal('accept_evidence'),
      eventId: identifier,
      outcomeVersion: version,
    })
    .strict(),
  z
    .object({ kind: z.literal('confirm_not_worked'), businessDate: date })
    .strict(),
]);
const submitInput = z
  .object({
    personId: identifier,
    businessDate: date,
    sourceFingerprint: z.string().length(64),
    operations: z.array(operation).min(1).max(limits.maxCorrectionOperations),
    reason,
    attachmentIds: z.array(identifier).max(limits.maxAttachments),
    supersedesId: identifier.optional(),
    idempotencyKey,
  })
  .strict();
type CorrectionRow = typeof hrAttendanceCorrection.$inferSelect;
function canReview(ctx: HrContext, row: CorrectionRow) {
  return (
    ctx.permissions.includes('attendance.review') &&
    row.requestedBy !== ctx.userId &&
    row.personId !== ctx.personId &&
    row.status === 'pending'
  );
}
export async function correctionScope(ctx: HrContext, row: CorrectionRow) {
  return attendanceScopes(
    ctx,
    row.personId,
    JSON.parse(row.scopeJson) as AttendanceScope[]
  );
}
async function get(ctx: HrContext, id: string) {
  await reader(ctx);
  const [r] = await db()
    .select()
    .from(hrAttendanceCorrection)
    .where(
      and(
        eq(hrAttendanceCorrection.companyId, ctx.companyId),
        eq(hrAttendanceCorrection.id, id)
      )
    )
    .limit(1);
  if (!r) throw new HrError('Attendance correction not found.', 404);
  await correctionScope(ctx, r);
  return r as CorrectionRow;
}
async function dto(
  ctx: HrContext,
  row: CorrectionRow
): Promise<AttendanceCorrection> {
  const [[p], [requester], reviewer, attachments] = await Promise.all([
    db()
      .select({ name: hrPerson.fullName })
      .from(hrPerson)
      .where(eq(hrPerson.id, row.personId)),
    db()
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, row.requestedBy)),
    row.reviewedBy
      ? db()
          .select({ name: user.name })
          .from(user)
          .where(eq(user.id, row.reviewedBy))
      : Promise.resolve([]),
    db()
      .select()
      .from(hrAttendanceAttachment)
      .where(
        and(
          eq(hrAttendanceAttachment.companyId, ctx.companyId),
          eq(hrAttendanceAttachment.correctionId, row.id)
        )
      ),
  ]);
  let source: Awaited<ReturnType<typeof daySource>> | undefined;
  try {
    source = await daySource(ctx, row.personId, row.businessDate);
  } catch (e) {
    if (!(e instanceof HrError && e.status === 403)) throw e;
  }
  return {
    id: row.id,
    version: row.version,
    personId: row.personId,
    personName: p?.name ?? '',
    businessDate: row.businessDate,
    requestedBy: row.requestedBy,
    requestedByName: requester?.name ?? '',
    createdAt: row.createdAt,
    status: row.status as AttendanceCorrection['status'],
    reason: row.reason,
    reviewReason: row.reviewReason,
    reviewedByName: reviewer[0]?.name ?? null,
    reviewedAt: row.reviewedAt,
    sourceFingerprint: row.sourceFingerprint,
    before: JSON.parse(row.beforeJson),
    operations: JSON.parse(row.operationsJson),
    attachments: attachments.map(attachmentDto),
    blockedReasonCodes:
      row.status === 'pending' && !sourceMatchesCorrection(source, row)
        ? ['source_changed']
        : [],
    canReview: canReview(ctx, row) && sourceMatchesCorrection(source, row),
    canReject: canReview(ctx, row),
    canCancel: row.status === 'pending' && row.requestedBy === ctx.userId,
  };
}
export async function correctionDetail(ctx: HrContext, id: string) {
  const row = await get(ctx, identifier.parse(id)),
    out = await dto(ctx, row);
  await correctionScope(ctx, row);
  await current(ctx);
  return out;
}
export async function corrections(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<AttendanceCorrectionPage> {
  await reader(ctx);
  const p = paging.parse(raw),
    scope = z.enum(['mine', 'review']).default('mine').parse(raw.scope),
    status = raw.status
      ? z
          .enum(['pending', 'approved', 'rejected', 'cancelled'])
          .parse(raw.status)
      : undefined;
  if (scope === 'review' && !ctx.permissions.includes('attendance.review'))
    return { ...p, total: 0, items: [], canReview: false };
  const where = and(
    eq(hrAttendanceCorrection.companyId, ctx.companyId),
    scope === 'mine'
      ? eq(hrAttendanceCorrection.requestedBy, ctx.userId)
      : sql`${hrAttendanceCorrection.requestedBy}<>${ctx.userId} and ${hrAttendanceCorrection.personId} is not ${ctx.personId ?? null}`,
    raw.personId
      ? eq(hrAttendanceCorrection.personId, identifier.parse(raw.personId))
      : undefined,
    status ? eq(hrAttendanceCorrection.status, status) : undefined,
    raw.month
      ? sql`${hrAttendanceCorrection.businessDate} like ${
          z
            .string()
            .regex(/^(20|21)\d{2}-(0[1-9]|1[0-2])$/)
            .parse(raw.month) + '-%'
        }`
      : undefined
  );
  const scopeCondition = attendanceManager(ctx)
    ? sql`1`
    : sql`json_array_length(${hrAttendanceCorrection.scopeJson})>0 and not exists(select 1 from json_each(${hrAttendanceCorrection.scopeJson}) scope where not(case when json_extract(scope.value,'$.siteId') is null then ${attendanceScopeCondition(ctx, sql`${hrAttendanceCorrection.personId}`, sql`json_extract(scope.value,'$.date')`)} else ${attendanceScopeCondition(ctx, sql`${hrAttendanceCorrection.personId}`, sql`json_extract(scope.value,'$.date')`, sql`json_extract(scope.value,'$.siteId')`)} end))`;
  const condition = and(where, scopeCondition);
  const [visible, [count]] = await Promise.all([
    db()
      .select()
      .from(hrAttendanceCorrection)
      .where(condition)
      .orderBy(
        desc(hrAttendanceCorrection.createdAt),
        desc(hrAttendanceCorrection.id)
      )
      .limit(p.pageSize)
      .offset((p.page - 1) * p.pageSize),
    db()
      .select({ total: sql<number>`count(*)` })
      .from(hrAttendanceCorrection)
      .where(condition),
  ]);
  const items = [];
  for (const r of visible) {
    await correctionScope(ctx, r);
    items.push(await dto(ctx, r));
  }
  await current(ctx);
  return {
    ...p,
    total: Number(count.total),
    items,
    canReview: ctx.permissions.includes('attendance.review'),
  };
}
function lockCondition(
  ctx: HrContext,
  personId: string,
  scopes: AttendanceScope[]
) {
  const dates = [...new Set(scopes.map((s) => s.date))];
  return sql`not exists(select 1 from ${hrTimesheet} where ${hrTimesheet.companyId}=${ctx.companyId} and ${hrTimesheet.personId}=${personId} and ${hrTimesheet.status} in ('submitted','approved') and ${hrTimesheet.date} in (select value from json_each(${JSON.stringify(dates)}))) and (${timeAdoptionRangeCondition(ctx, personId, dates)})`;
}
async function unlocked(
  ctx: HrContext,
  personId: string,
  scopes: AttendanceScope[]
) {
  const [r] = await db()
    .select({ ok: lockCondition(ctx, personId, scopes) })
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, personId))
    );
  if (!r?.ok)
    throw new HrError(
      'Attendance already feeds submitted or approved records. Resolve those records before correction.',
      409
    );
  return companyGuard(
    ctx,
    lockCondition(ctx, personId, scopes),
    'Attendance already feeds submitted or approved records. Resolve those records before correction.'
  );
}
async function prepareChanges(
  ctx: HrContext,
  personId: string,
  businessDate: string,
  operations: AttendanceCorrectionOperation[],
  rows: EventRow[],
  correctionId: string
) {
  const c = await company(ctx),
    now = Date.now(),
    next = rows.map((r) => ({
      event: { ...r.event },
      outcome: { ...r.outcome },
    })),
    scopes: AttendanceScope[] = [{ date: businessDate, siteId: null }],
    targetIds = new Set<string>();
  for (const r of rows) {
    scopes.push(
      { date: r.event.businessDate, siteId: r.event.siteId },
      {
        date: dateAt(
          r.outcome.effectiveAt ?? r.event.receivedAt,
          r.event.timezone
        ),
        siteId: r.outcome.effectiveSiteId,
      }
    );
  }
  for (const op of operations) {
    if ('occurredAt' in op && op.occurredAt > now)
      throw new HrError('Correction cannot create future attendance.');
    if (op.kind === 'confirm_not_worked') {
      if (
        op.businessDate !== businessDate ||
        operations.length !== 1 ||
        next.some((r) => !r.outcome.excluded)
      )
        throw new HrError(
          'Confirm no work only on a day without accepted attendance.'
        );
      continue;
    }
    if (op.kind === 'add_event') {
      if (targetIds.has('new:' + op.clientRef))
        throw new HrError('Duplicate correction target.');
      targetIds.add('new:' + op.clientRef);
      const atDay = dateAt(op.occurredAt, c.timezone);
      if (
        atDay < businessDate ||
        atDay >
          new Date(Date.parse(businessDate) + 86400000)
            .toISOString()
            .slice(0, 10)
      )
        throw new HrError(
          'Corrected events must stay in the business day or its next day.'
        );
      const [site] = await db()
        .select({ id: hrSite.id })
        .from(hrSite)
        .where(
          and(eq(hrSite.companyId, ctx.companyId), eq(hrSite.id, op.siteId))
        );
      if (!site) throw new HrError('Site is not available.', 403);
      scopes.push({ date: atDay, siteId: op.siteId });
      const id = getUuid();
      next.push({
        event: {
          id,
          companyId: ctx.companyId,
          personId,
          actorId: ctx.userId,
          installationId: 'approved-correction:' + correctionId,
          clientEventId: op.clientRef,
          clientSessionId: op.sessionKey,
          serverClockId: null,
          expectedPersonId: personId,
          kind: op.eventKind,
          siteId: op.siteId,
          source: 'approved_correction',
          deviceCapturedAt: null,
          receivedAt: now,
          businessDate,
          timezone: c.timezone,
          deviceJson: 'null',
          locationJson: 'null',
          evidenceJson: '{"faceVerified":false,"manualStatement":true}',
          payloadHash: fingerprint(op),
          faceSessionId: null,
          legacyFacePunchId: null,
          correctionId,
        },
        outcome: {
          id: getUuid(),
          eventId: id,
          companyId: ctx.companyId,
          personId,
          disposition: 'accepted',
          effectiveAt: op.occurredAt,
          effectiveKind: op.eventKind,
          effectiveSiteId: op.siteId,
          timeAuthority: 'approved_correction',
          excluded: false,
          clockSessionId: null,
          correctionId,
          locationResultJson: JSON.stringify(nullLocation()),
          reasonCodesJson: '["approved_manual_correction"]',
          version: 1,
          createdAt: now,
          updatedAt: now,
        },
      });
      continue;
    }
    if (targetIds.has(op.eventId))
      throw new HrError('Duplicate correction target.');
    targetIds.add(op.eventId);
    const r = next.find((x) => x.event.id === op.eventId);
    if (!r || r.outcome.version !== op.outcomeVersion)
      throw new HrError(
        'Attendance evidence changed. Refresh and try again.',
        409
      );
    r.outcome.version++;
    r.outcome.updatedAt = now;
    r.outcome.correctionId = correctionId;
    if (op.kind === 'exclude_event') r.outcome.excluded = true;
    else {
      r.outcome.excluded = false;
      r.outcome.disposition = 'accepted';
      r.outcome.timeAuthority = 'approved_correction';
      r.outcome.reasonCodesJson = JSON.stringify([
        ...new Set([
          ...JSON.parse(r.outcome.reasonCodesJson),
          'approved_manual_correction',
        ]),
      ]);
      if (op.kind === 'replace_event') {
        const [site] = await db()
          .select({ id: hrSite.id })
          .from(hrSite)
          .where(
            and(eq(hrSite.companyId, ctx.companyId), eq(hrSite.id, op.siteId))
          );
        if (!site) throw new HrError('Site is not available.', 403);
        const atDay = dateAt(op.occurredAt, r.event.timezone);
        if (
          atDay < businessDate ||
          atDay >
            new Date(Date.parse(businessDate) + 86400000)
              .toISOString()
              .slice(0, 10)
        )
          throw new HrError(
            'Corrected events must stay in the business day or its next day.'
          );
        r.outcome.effectiveAt = op.occurredAt;
        r.outcome.effectiveKind = op.eventKind;
        r.outcome.effectiveSiteId = op.siteId;
        scopes.push({ date: atDay, siteId: op.siteId });
      }
    }
  }
  // The original rows only contribute lock scopes: a day whose stored session
  // already exceeds the maximum (for example a forgotten clock-out held for
  // review) must stay correctable. Only the corrected result is limited, and
  // excluded evidence no longer belongs to any session.
  for (const [collection, corrected] of [
    [rows, false],
    [next, true],
  ] as const) {
    const groups = new Map<string, EventRow[]>();
    for (const r of collection) {
      if (r.outcome.excluded) continue;
      const a = groups.get(r.event.clientSessionId) ?? [];
      a.push(r);
      groups.set(r.event.clientSessionId, a);
    }
    for (const group of groups.values()) {
      const times = group.flatMap((r) =>
        r.outcome.effectiveAt !== null ? [r.outcome.effectiveAt] : []
      );
      if (times.length) {
        const start = Math.min(...times),
          end = Math.max(...times);
        if (corrected && end - start > MAX_SESSION)
          throw new HrError('Correction exceeds maximum session duration.');
        for (const siteId of new Set(
          group.map((r) => r.outcome.effectiveSiteId)
        ))
          for (
            let d = dateAt(start, c.timezone);
            d <= dateAt(Math.max(start, end - 1), c.timezone);
            d = addDay(d)
          )
            scopes.push({ date: d, siteId });
      }
    }
  }
  const unique = [
    ...new Map(scopes.map((s) => [`${s.date}:${s.siteId ?? ''}`, s])).values(),
  ];
  return {
    next,
    scopes: unique,
    confirmed: operations[0].kind === 'confirm_not_worked',
  };
}
export async function submitCorrection(ctx: HrContext, raw: unknown) {
  await reader(ctx);
  const data = submitInput.parse(raw),
    prior = await previous(ctx, 'attendance.correction.submit', data);
  if (prior) {
    await get(ctx, prior.id);
    return prior;
  }
  const source = await daySource(ctx, data.personId, data.businessDate);
  if (source.fingerprint !== data.sourceFingerprint)
    throw new HrError('Attendance source changed. Refresh and try again.', 409);
  const id = getUuid(),
    prepared = await prepareChanges(
      ctx,
      data.personId,
      data.businessDate,
      data.operations,
      source.rows,
      id
    ),
    scopeGuards = await attendanceScopes(ctx, data.personId, prepared.scopes);
  await unlocked(ctx, data.personId, prepared.scopes);
  if (data.supersedesId) {
    const old = await get(ctx, data.supersedesId);
    if (
      old.personId !== data.personId ||
      old.businessDate !== data.businessDate ||
      !['approved', 'rejected', 'cancelled'].includes(old.status)
    )
      throw new HrError(
        'Only decided or cancelled corrections may be superseded.'
      );
  }
  if (new Set(data.attachmentIds).size !== data.attachmentIds.length)
    throw new HrError('Duplicate evidence attachment.');
  const attachments: Array<typeof hrAttendanceAttachment.$inferSelect> = [];
  for (const aid of data.attachmentIds) {
    const [a] = await db()
      .select()
      .from(hrAttendanceAttachment)
      .where(
        and(
          eq(hrAttendanceAttachment.id, aid),
          eq(hrAttendanceAttachment.companyId, ctx.companyId),
          eq(hrAttendanceAttachment.personId, data.personId),
          eq(hrAttendanceAttachment.businessDate, data.businessDate),
          eq(hrAttendanceAttachment.uploadedBy, ctx.userId),
          eq(hrAttendanceAttachment.purpose, 'correction'),
          isNull(hrAttendanceAttachment.eventId),
          isNull(hrAttendanceAttachment.correctionId)
        )
      );
    if (!a)
      throw new HrError(
        'Attendance evidence is unavailable or already bound.',
        403
      );
    attachments.push(a);
  }
  const before: Awaited<ReturnType<typeof eventDto>>[] = [];
  for (const r of source.rows) before.push(await eventDto(ctx, r, true));
  const c = await company(ctx),
    now = Date.now();
  return persist(
    ctx,
    'correction.submit',
    data,
    { id },
    (q) => [
      streamGuard(ctx, data.personId, source.revision),
      ...scopeGuards,
      q.insert(hrAttendanceCorrection).values({
        id,
        companyId: ctx.companyId,
        personId: data.personId,
        businessDate: data.businessDate,
        timezone: c.timezone,
        requestedBy: ctx.userId,
        status: 'pending',
        sourceFingerprint: data.sourceFingerprint,
        streamVersion: source.revision,
        beforeJson: JSON.stringify(before),
        operationsJson: JSON.stringify(data.operations),
        scopeJson: JSON.stringify(prepared.scopes),
        reason: data.reason,
        supersedesId: data.supersedesId ?? null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      }),
      ...attachments.flatMap((a) => [
        companyGuard(
          ctx,
          sql`exists(select 1 from ${hrAttendanceAttachment} where ${hrAttendanceAttachment.id}=${a.id} and ${hrAttendanceAttachment.version}=${a.version} and ${hrAttendanceAttachment.eventId} is null and ${hrAttendanceAttachment.correctionId} is null)`
        ),
        q
          .update(hrAttendanceAttachment)
          .set({ correctionId: id, version: a.version + 1 })
          .where(eq(hrAttendanceAttachment.id, a.id)),
      ]),
    ],
    data.personId
  );
}
export async function reviewCorrection(ctx: HrContext, raw: unknown) {
  await reader(ctx);
  const data = z
      .object({
        id: identifier,
        version,
        decision: z.enum(['approved', 'rejected']),
        reason,
        idempotencyKey,
      })
      .strict()
      .parse(raw),
    row = await get(ctx, data.id);
  if (
    !ctx.permissions.includes('attendance.review') ||
    row.requestedBy === ctx.userId ||
    row.personId === ctx.personId
  )
    throw new HrError('You cannot review your own attendance correction.', 403);
  const prior = await previous(ctx, 'attendance.correction.review', data);
  if (prior) return prior;
  if (row.status !== 'pending' || row.version !== data.version)
    throw new HrError(
      'Attendance correction changed. Refresh and try again.',
      409
    );
  const scopes = await correctionScope(ctx, row),
    source = await daySource(ctx, row.personId, row.businessDate),
    now = Date.now(),
    steps: ((q: any) => AtomicStep[])[] = [];
  if (data.decision === 'approved') {
    if (!sourceMatchesCorrection(source, row))
      throw new HrError(
        'Attendance source changed. Refresh and try again.',
        409
      );
    const operations = JSON.parse(
        row.operationsJson
      ) as AttendanceCorrectionOperation[],
      p = await prepareChanges(
        ctx,
        row.personId,
        row.businessDate,
        operations,
        source.rows,
        row.id
      ),
      oldStream = await stream(ctx, row.personId),
      lock = await unlocked(ctx, row.personId, p.scopes);
    const pairing = pairAttendanceEvents({
      events: p.next.map(pairEvent),
      maxSessionMs: MAX_SESSION,
    });
    if (pairing.sessions.some((s) => s.status === 'anomalous'))
      throw new HrError(
        'Correction leaves ambiguous attendance. Resolve all affected events.',
        409
      );
    const previousClockIds = [
        ...new Set(
          source.rows.flatMap((r) =>
            r.outcome.clockSessionId ? [r.outcome.clockSessionId] : []
          )
        ),
      ],
      clocks: Array<typeof hrClockSession.$inferSelect> = await db()
        .select()
        .from(hrClockSession)
        .where(
          and(
            eq(hrClockSession.companyId, ctx.companyId),
            eq(hrClockSession.personId, row.personId)
          )
        );
    const projected = pairing.sessions.map((s) => {
      const existingId = p.next.find(
        (r) =>
          r.event.clientSessionId === s.sessionKey && r.outcome.clockSessionId
      )?.outcome.clockSessionId;
      return { ...s, id: existingId ?? getUuid() };
    });
    for (let i = 0; i < projected.length; i++) {
      const s = projected[i];
      if (s.startAt === null)
        throw new HrError('Correction requires a clock-in.', 409);
      if (
        projected
          .slice(i + 1)
          .some(
            (t) =>
              s.startAt! < (t.endAt ?? Infinity) &&
              t.startAt! < (s.endAt ?? Infinity)
          )
      )
        throw new HrError(
          'Corrected attendance overlaps another session.',
          409
        );
      if (
        clocks.some(
          (t) =>
            !previousClockIds.includes(t.id) &&
            t.status !== 'cancelled' &&
            s.startAt! < (t.endedAt ?? Infinity) &&
            t.startedAt < (s.endAt ?? Infinity)
        )
      )
        throw new HrError(
          'Corrected attendance overlaps another session.',
          409
        );
      for (const r of p.next.filter(
        (r) => r.event.clientSessionId === s.sessionKey
      ))
        r.outcome.clockSessionId = s.id;
    }
    const scopeNew = await attendanceScopes(ctx, row.personId, p.scopes),
      invalidatedTimesWhere = and(
        eq(hrTimesheet.companyId, ctx.companyId),
        eq(hrTimesheet.personId, row.personId),
        sql`${hrTimesheet.status} in ('draft','rejected') and (${hrTimesheet.id} in (select ${hrAttendanceTimesheetLink.timesheetId} from ${hrAttendanceTimesheetLink} where ${hrAttendanceTimesheetLink.companyId}=${ctx.companyId} and ${hrAttendanceTimesheetLink.personId}=${row.personId} and ${hrAttendanceTimesheetLink.clockSessionId} in (select value from json_each(${JSON.stringify(previousClockIds)}))) or ${hrTimesheet.source} in (select 'face:'||value from json_each(${JSON.stringify(previousClockIds)})))`
      )!,
      invalidatedDates: { date: string }[] = await db()
        .selectDistinct({ date: hrTimesheet.date })
        .from(hrTimesheet)
        .where(invalidatedTimesWhere);
    steps.push((q) => [
      streamGuard(ctx, row.personId, source.revision),
      ...streamSteps(q, ctx, row.personId, oldStream),
      ...scopeNew,
      lock,
      ...projected.map((s) =>
        companyGuard(
          ctx,
          sql`not exists(select 1 from ${hrClockSession} where ${hrClockSession.companyId}=${ctx.companyId} and ${hrClockSession.personId}=${row.personId} and ${hrClockSession.id} not in (select value from json_each(${JSON.stringify(previousClockIds)})) and ${hrClockSession.status}<>'cancelled' and ${hrClockSession.startedAt}<${s.endAt ?? Number.MAX_SAFE_INTEGER} and (${hrClockSession.endedAt} is null or ${hrClockSession.endedAt}>${s.startAt}))`,
          'Corrected attendance overlaps another session.'
        )
      ),
      ...previousClockIds.flatMap((cid) => {
        const old = clocks.find((c) => c.id === cid);
        return old
          ? [
              companyGuard(
                ctx,
                sql`exists(select 1 from ${hrClockSession} where ${hrClockSession.id}=${cid} and ${hrClockSession.version}=${old.version})`
              ),
              q
                .update(hrClockSession)
                .set({
                  endedAt: old.endedAt ?? now,
                  status: 'cancelled',
                  version: old.version + 1,
                })
                .where(eq(hrClockSession.id, cid)),
            ]
          : [];
      }),
      ...projected.map((s) => {
        const old = clocks.find((c) => c.id === s.id);
        return old
          ? q
              .update(hrClockSession)
              .set({
                siteId: s.siteId,
                startedAt: s.startAt!,
                endedAt: s.endAt,
                status: s.endAt === null ? 'open' : 'closed',
                version: old.version + 1,
              })
              .where(eq(hrClockSession.id, s.id))
          : q.insert(hrClockSession).values({
              id: s.id,
              companyId: ctx.companyId,
              personId: row.personId,
              userId: row.requestedBy,
              siteId: s.siteId,
              startedAt: s.startAt!,
              endedAt: s.endAt,
              status: s.endAt === null ? 'open' : 'closed',
              version: 1,
            });
      }),
      ...p.next.flatMap((r) => {
        const old = source.rows.find((s) => s.event.id === r.event.id);
        return old
          ? [
              q
                .update(hrAttendanceEventOutcome)
                .set({
                  ...r.outcome,
                  version: old.outcome.version + 1,
                  updatedAt: now,
                  correctionId: row.id,
                })
                .where(eq(hrAttendanceEventOutcome.id, old.outcome.id)),
            ]
          : [
              q.insert(hrAttendanceEvent).values(r.event),
              q.insert(hrAttendanceEventOutcome).values(r.outcome),
            ];
      }),
      // Derived drafts are invalidated, not silently rewritten. Their source remains auditable.
      // A concurrent derivation on an unseen date must retry, rather than being
      // invalidated without advancing that date's exception-source revision.
      companyGuard(
        ctx,
        sql`not exists(select 1 from ${hrTimesheet} where ${invalidatedTimesWhere} and ${hrTimesheet.date} not in (select value from json_each(${JSON.stringify(invalidatedDates.map((d) => d.date))})))`,
        'Attendance drafts changed. Refresh before reviewing this correction.'
      ),
      ...workLimitRevisionSteps(
        q,
        ctx,
        invalidatedDates.map((d) => ({ personId: row.personId, date: d.date })),
        sql`exists(select 1 from ${hrTimesheet} where ${invalidatedTimesWhere})`
      ),
      q
        .update(hrTimesheet)
        .set({
          status: 'void',
          version: sql`${hrTimesheet.version}+1`,
          updatedAt: now,
          remark: 'Invalidated by approved attendance correction ' + row.id,
        })
        .where(invalidatedTimesWhere),
      p.confirmed &&
        q
          .insert(hrAttendanceDay)
          .values({
            id: getUuid(),
            companyId: ctx.companyId,
            personId: row.personId,
            businessDate: row.businessDate,
            timezone: row.timezone,
            status: 'confirmed_not_worked',
            reason: row.reason,
            createdBy: row.requestedBy,
            resolutionCorrectionId: row.id,
            version: 1,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [
              hrAttendanceDay.companyId,
              hrAttendanceDay.personId,
              hrAttendanceDay.businessDate,
            ],
            set: {
              status: 'confirmed_not_worked',
              resolutionCorrectionId: row.id,
              version: sql`${hrAttendanceDay.version}+1`,
              updatedAt: now,
            },
          }),
    ]);
  }
  return persist(
    ctx,
    'correction.review',
    data,
    { id: row.id },
    (q) => [
      ...scopes,
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrAttendanceCorrection} where ${hrAttendanceCorrection.id}=${row.id} and ${hrAttendanceCorrection.version}=${data.version} and ${hrAttendanceCorrection.status}='pending')`
      ),
      ...steps.flatMap((f) => f(q)),
      q
        .update(hrAttendanceCorrection)
        .set({
          status: data.decision,
          reviewedBy: ctx.userId,
          reviewedAt: now,
          reviewReason: data.reason,
          version: row.version + 1,
          updatedAt: now,
        })
        .where(eq(hrAttendanceCorrection.id, row.id)),
    ],
    row.personId
  );
}
export async function cancelCorrection(ctx: HrContext, raw: unknown) {
  const data = z
      .object({ id: identifier, version, idempotencyKey })
      .strict()
      .parse(raw),
    row = await get(ctx, data.id);
  if (row.requestedBy !== ctx.userId)
    throw new HrError('Permission denied.', 403);
  const prior = await previous(ctx, 'attendance.correction.cancel', data);
  if (prior) return prior;
  if (row.version !== data.version || row.status !== 'pending')
    throw new HrError(
      'Attendance correction changed. Refresh and try again.',
      409
    );
  const scopes = await correctionScope(ctx, row);
  return persist(
    ctx,
    'correction.cancel',
    data,
    { id: row.id },
    (q) => [
      ...scopes,
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrAttendanceCorrection} where ${hrAttendanceCorrection.id}=${row.id} and ${hrAttendanceCorrection.version}=${data.version} and ${hrAttendanceCorrection.status}='pending')`
      ),
      q
        .update(hrAttendanceCorrection)
        .set({
          status: 'cancelled',
          version: row.version + 1,
          updatedAt: Date.now(),
        })
        .where(eq(hrAttendanceCorrection.id, row.id)),
    ],
    row.personId
  );
}
