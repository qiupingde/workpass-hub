import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import {
  hrAttendanceAttachment,
  hrAttendanceEvent,
  hrAttendanceEventOutcome,
  hrAttendanceFence,
} from '@/config/db/hr-attendance-schema';
import { hrCompany, hrPerson, hrSite } from '@/config/db/hr-core-schema';
import { hrClockSession } from '@/config/db/hr-face-schema';
import type {
  AttendanceEventInput,
  AttendanceLocationResult,
  AttendanceOpenClock,
  AttendanceReceipt,
  AttendanceRecordResult,
  AttendanceSyncResult,
} from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertPermission, HrError, permissionGuard } from '../core';
import { attendancePersonGuard, attendancePersonScope } from './access';
import {
  employmentAllowsAttendance,
  employmentAttendanceCondition,
} from './employment';
import { facePolicyGuard, facePolicySnapshot } from './face-policy';
import { evaluateAttendanceLocation } from './geolocation';
import { pairAttendanceEvents } from './pairing';
import { pendingFaceClock, pendingFaceClockGuard } from './pending-face-clock';
import {
  company,
  companyGuard,
  current,
  dateAt,
  eventInput,
  eventRows,
  fingerprint,
  importLegacy,
  limits,
  MAX_SESSION,
  pairEvent,
  stream,
  streamSteps,
  type EventRow,
} from './shared';
import { attendanceSiteCondition } from './site-access';

export async function currentClock(
  ctx: HrContext
): Promise<AttendanceOpenClock | null> {
  if (!ctx.personId) return null;
  const [clock] = await db()
    .select({ clock: hrClockSession, site: hrSite })
    .from(hrClockSession)
    .innerJoin(hrSite, eq(hrSite.id, hrClockSession.siteId))
    .where(
      and(
        eq(hrClockSession.companyId, ctx.companyId),
        eq(hrClockSession.personId, ctx.personId),
        isNull(hrClockSession.endedAt)
      )
    )
    .limit(1);
  if (!clock) return null;
  const rows = await eventRows(
    ctx,
    ctx.personId,
    eq(hrAttendanceEventOutcome.clockSessionId, clock.clock.id)
  );
  const accepted = rows
    .filter((r) => r.outcome.disposition === 'accepted' && !r.outcome.excluded)
    .sort(
      (a, b) => (a.outcome.effectiveAt ?? 0) - (b.outcome.effectiveAt ?? 0)
    );
  const last = accepted.at(-1),
    onBreak = last?.outcome.effectiveKind === 'break_start',
    c = await company(ctx);
  const can = ctx.permissions.includes('self.clock');
  const [person] = await db()
    .select({ status: hrPerson.status })
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, ctx.personId))
    )
    .limit(1);
  const canStart =
    can &&
    person?.status === 'active' &&
    (await employmentAllowsAttendance(
      ctx,
      ctx.personId,
      dateAt(Date.now(), c.timezone)
    ));
  return {
    id: clock.clock.id,
    version: clock.clock.version,
    clientSessionId: accepted[0]?.event.clientSessionId ?? clock.clock.id,
    siteId: clock.site.id,
    siteName: clock.site.name,
    startedAt: clock.clock.startedAt,
    businessDate:
      accepted[0]?.event.businessDate ??
      dateAt(clock.clock.startedAt, c.timezone),
    timezone: accepted[0]?.event.timezone ?? c.timezone,
    breakState: onBreak ? 'on_break' : 'working',
    breakStartedAt: onBreak ? last!.outcome.effectiveAt : null,
    canClockOut: can && !onBreak,
    canStartBreak: canStart && !onBreak,
    canEndBreak: can && onBreak,
  };
}
function receipt(r: EventRow, replayed: boolean): AttendanceReceipt {
  return {
    clientEventId: r.event.clientEventId,
    eventId: r.event.id,
    receivedAt: r.event.receivedAt,
    disposition: r.outcome.disposition as AttendanceReceipt['disposition'],
    reasonCodes: JSON.parse(r.outcome.reasonCodesJson),
    clockSessionId: r.outcome.clockSessionId,
    replayed,
  };
}
export type FaceEventInfo = {
  sessionId: string;
  livenessStatus: string;
  modelVersion: string;
  score: number;
  legacyPunchId: string;
};
/** Preparation has no writes; caller commits all steps alongside face verification if applicable. */
export async function prepareAttendanceEvents(
  ctx: HrContext,
  raw: AttendanceEventInput[],
  source: 'live_manual' | 'offline_manual' | 'face_verified',
  face?: FaceEventInfo
) {
  await current(ctx);
  assertPermission(ctx, 'self.clock');
  let inputs = z.array(eventInput).min(1).max(limits.maxSyncEvents).parse(raw),
    personId = ctx.personId;
  if (!personId || inputs.some((i) => i.expectedPersonId !== personId))
    throw new HrError(
      'Attendance identity changed. Sign in and review the captured employee.',
      403
    );
  if (new Set(inputs.map((i) => i.clientEventId)).size !== inputs.length)
    throw new HrError('Duplicate attendance event identifiers.');
  if (
    new Set(inputs.map((i) => i.clientSessionId)).size !== 1 ||
    new Set(inputs.map((i) => i.device.installationId)).size !== 1
  )
    throw new HrError('Upload one device session at a time.');
  if (
    new Set(
      inputs.map(
        (i) => `${i.serverClockId ?? ''}:${i.expectedClockVersion ?? ''}`
      )
    ).size !== 1
  )
    throw new HrError(
      'Offline events must retain the same captured clock version.'
    );
  await importLegacy(ctx, personId);
  const c = await company(ctx),
    now = Date.now(),
    sessionKey = inputs[0].clientSessionId;
  const oldStream = await stream(ctx, personId);
  const existing = await eventRows(
    ctx,
    personId,
    eq(hrAttendanceEvent.clientSessionId, sessionKey)
  );
  // Keys are global to the captured user+installation, not only this session.
  const replays: EventRow[] = [];
  for (const i of inputs) {
    const [prior] = await db()
      .select({ event: hrAttendanceEvent, outcome: hrAttendanceEventOutcome })
      .from(hrAttendanceEvent)
      .innerJoin(
        hrAttendanceEventOutcome,
        eq(hrAttendanceEventOutcome.eventId, hrAttendanceEvent.id)
      )
      .where(
        and(
          eq(hrAttendanceEvent.companyId, ctx.companyId),
          eq(hrAttendanceEvent.actorId, ctx.userId),
          eq(hrAttendanceEvent.installationId, i.device.installationId),
          eq(hrAttendanceEvent.clientEventId, i.clientEventId)
        )
      )
      .limit(1);
    if (prior) {
      if (
        prior.event.personId !== personId ||
        (face !== undefined && prior.event.faceSessionId !== face.sessionId) ||
        prior.event.payloadHash !== fingerprint({ source, input: i })
      )
        throw new HrError(
          'Attendance event key was already used for different content.',
          409
        );
      replays.push(prior);
    }
  }
  const requestedInputs = inputs;
  if (replays.length === inputs.length) {
    return {
      receipts: inputs.map((i) =>
        receipt(
          replays.find((r) => r.event.clientEventId === i.clientEventId)!,
          true
        )
      ),
      steps: (_q: any): AtomicStep[] => [],
      clockId: replays[0].outcome.clockSessionId,
    };
  }
  inputs = inputs.filter(
    (i) => !replays.some((r) => r.event.clientEventId === i.clientEventId)
  );
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, personId))
    )
    .limit(1);
  if (!person) throw new HrError('Attendance employee is unavailable.', 403);
  const mappedId = existing.find((r) => r.outcome.clockSessionId)?.outcome
    .clockSessionId;
  const requestedId = inputs[0].serverClockId ?? mappedId;
  const [existingClock] = requestedId
    ? await db()
        .select()
        .from(hrClockSession)
        .where(
          and(
            eq(hrClockSession.companyId, ctx.companyId),
            eq(hrClockSession.personId, personId),
            eq(hrClockSession.id, requestedId)
          )
        )
        .limit(1)
    : [];
  const reasons = new Set<string>(),
    guards: AtomicStep[] = [
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrCompany} where ${hrCompany.id}=${ctx.companyId} and ${hrCompany.timezone}=${c.timezone})`
      ),
    ],
    newRows: EventRow[] = [];
  let pendingClockInEventId: string | null = null;
  if (face) {
    const policy = await facePolicySnapshot(ctx);
    guards.push(facePolicyGuard(ctx, policy));
    if (policy.mode === 'review') reasons.add('face_review_required');
    if (inputs[0].kind === 'clock_out' && !existingClock) {
      const pending = await pendingFaceClock(ctx);
      if (
        !pending ||
        pending.clientSessionId !== sessionKey ||
        pending.siteId !== inputs[0].siteId
      )
        throw new HrError(
          'Pending attendance changed. Refresh and try again.',
          409
        );
      guards.push(pendingFaceClockGuard(ctx, pending));
      pendingClockInEventId = pending.eventId;
      reasons.add('pending_clock_in_review');
    }
  }
  const lastAccepted = [...existing]
    .filter((r) => r.outcome.disposition === 'accepted' && !r.outcome.excluded)
    .sort(
      (a, b) => (b.outcome.effectiveAt ?? 0) - (a.outcome.effectiveAt ?? 0)
    )[0];
  const lastEvidence = lastAccepted
    ? JSON.parse(lastAccepted.event.evidenceJson)
    : null;
  const ownContinuation =
    source === 'offline_manual' &&
    existingClock &&
    lastEvidence?.capturedClockVersion === inputs[0].expectedClockVersion &&
    lastEvidence?.clockVersionAfter === existingClock.version &&
    lastAccepted?.event.serverClockId === inputs[0].serverClockId;
  if (
    inputs[0].serverClockId &&
    (!existingClock ||
      existingClock.version !== inputs[0].expectedClockVersion) &&
    !ownContinuation
  )
    reasons.add('clock_version_changed');
  if (
    existingClock &&
    existing.length &&
    existing.some((r) => r.event.clientSessionId !== sessionKey)
  )
    reasons.add('session_identity_mismatch');
  // A device cannot attach a new key to an existing clock and evade its history.
  if (existingClock && !existing.length)
    reasons.add('session_identity_mismatch');
  for (const input of inputs) {
    const at = source === 'offline_manual' ? input.deviceCapturedAt : now;
    const day = dateAt(at, c.timezone);
    if (
      source !== 'offline_manual' &&
      Math.abs(now - input.deviceCapturedAt) > limits.maxFutureMinutes * 60000
    )
      reasons.add('stale_live_capture');
    await attendancePersonScope(ctx, personId, day);
    const [site] = await db()
      .select()
      .from(hrSite)
      .where(
        and(eq(hrSite.companyId, ctx.companyId), eq(hrSite.id, input.siteId))
      )
      .limit(1);
    if (!site) throw new HrError('Site is not available.', 403);
    const closing = Boolean(
      existingClock &&
      existingClock.endedAt === null &&
      existingClock.siteId === input.siteId &&
      ['clock_out', 'break_end'].includes(input.kind)
    );
    if (!closing) {
      if (person.status !== 'active') reasons.add('employee_inactive');
      const employmentAllowed = await employmentAllowsAttendance(
        ctx,
        personId,
        day
      );
      // An offline capture is untrusted and may predate an already effective
      // termination. Do not open a new clock after access has ended; retain the
      // event for review instead. Closing an existing clock remains allowed.
      const admissionDay = dateAt(now, c.timezone);
      const currentEmploymentAllowed =
        admissionDay === day
          ? employmentAllowed
          : await employmentAllowsAttendance(ctx, personId, admissionDay);
      if (!employmentAllowed || !currentEmploymentAllowed)
        reasons.add('employee_inactive');
      guards.push(
        companyGuard(
          ctx,
          sql`(${employmentAttendanceCondition(ctx, personId, day)}) = ${employmentAllowed ? 1 : 0} and (${employmentAttendanceCondition(ctx, personId, admissionDay)}) = ${currentEmploymentAllowed ? 1 : 0}`,
          'Employment changed. Refresh and try again.'
        )
      );
      if (site.status !== 'active') reasons.add('site_inactive');
      const condition = attendanceSiteCondition(ctx, personId, input.siteId);
      const [allowed] = await db()
        .select({ id: hrPerson.id })
        .from(hrPerson)
        .where(
          and(
            eq(hrPerson.id, personId),
            eq(hrPerson.companyId, ctx.companyId),
            condition
          )
        )
        .limit(1);
      if (!allowed) reasons.add('attendance_site_denied');
      // The same policy powers discovery and admission. Capture the decision in
      // the write transaction as well, including denied -> allowed races. A
      // default company-wide authorization is independent of work assignments.
      guards.push(
        companyGuard(
          ctx,
          sql`(${condition}) = ${allowed ? 1 : 0} and exists(select 1 from ${hrPerson} where ${hrPerson.id}=${personId} and ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.status}=${person.status}) and exists(select 1 from ${hrSite} where ${hrSite.id}=${site.id} and ${hrSite.companyId}=${ctx.companyId} and ${hrSite.status}=${site.status})`,
          'Attendance site access changed. Refresh and try again.'
        )
      );
    }
    if (
      source === 'offline_manual' &&
      at < now - limits.maxOfflineDays * 86400000
    )
      reasons.add('capture_too_old');
    if (at > now + limits.maxFutureMinutes * 60000)
      reasons.add('capture_in_future');
    const [f] = await db()
      .select()
      .from(hrAttendanceFence)
      .where(
        and(
          eq(hrAttendanceFence.companyId, ctx.companyId),
          eq(hrAttendanceFence.siteId, input.siteId),
          eq(hrAttendanceFence.isCurrent, true)
        )
      )
      .limit(1);
    const fence = f
      ? { ...JSON.parse(f.definitionJson), id: f.id, version: f.version }
      : null;
    const location: AttendanceLocationResult = evaluateAttendanceLocation({
      // Online evidence is fresh against the server clock, never against a
      // client-supplied old timestamp. Offline fixes retain capture-time policy.
      eventCapturedAt:
        source === 'offline_manual' ? input.deviceCapturedAt : now,
      receivedAt: now,
      source,
      location: input.location,
      fence,
      versionMatches:
        !f || (input.fenceId === f.id && input.fenceVersion === f.version),
    });
    if (
      input.location.ageAtCaptureMs !== undefined &&
      input.location.capturedAt !== undefined &&
      Math.abs(
        input.deviceCapturedAt -
          input.location.capturedAt -
          input.location.ageAtCaptureMs
      ) > 5000
    ) {
      location.flags.push('clock_discontinuity');
      if (fence?.mode === 'required')
        location.disposition = 'manual_review_required';
    }
    // A modern face punch without a usable boundary is evidence for HR,
    // never an automatically effective or payable attendance event.
    if (face && location.flags.includes('fence_not_configured'))
      location.disposition = 'manual_review_required';
    if (location.disposition === 'manual_review_required')
      reasons.add('location_review_required');
    guards.push(
      companyGuard(
        ctx,
        f
          ? sql`exists(select 1 from ${hrAttendanceFence} where ${hrAttendanceFence.id}=${f.id} and ${hrAttendanceFence.version}=${f.version} and ${hrAttendanceFence.isCurrent}=1)`
          : sql`not exists(select 1 from ${hrAttendanceFence} where ${hrAttendanceFence.companyId}=${ctx.companyId} and ${hrAttendanceFence.siteId}=${input.siteId} and ${hrAttendanceFence.isCurrent}=1)`
      )
    );
    const id = getUuid();
    newRows.push({
      event: {
        id,
        companyId: ctx.companyId,
        personId,
        actorId: ctx.userId,
        installationId: input.device.installationId,
        clientEventId: input.clientEventId,
        clientSessionId: sessionKey,
        serverClockId: input.serverClockId ?? null,
        expectedPersonId: personId,
        kind: input.kind,
        siteId: input.siteId,
        source,
        deviceCapturedAt: input.deviceCapturedAt,
        receivedAt: now,
        businessDate: existing[0]?.event.businessDate ?? day,
        timezone: existing[0]?.event.timezone ?? c.timezone,
        deviceJson: JSON.stringify(input.device),
        locationJson: JSON.stringify(input.location),
        evidenceJson: JSON.stringify({
          faceVerified: !!face,
          pendingClockInEventId,
          livenessStatus: face?.livenessStatus ?? null,
          modelVersion: face?.modelVersion ?? null,
          capturedClockVersion: input.expectedClockVersion ?? null,
          clockVersionAfter: (existingClock?.version ?? 0) + 1,
          attendanceAuthorization: closing
            ? 'existing_session_close'
            : 'current_site_access',
          // Raw attendance is not payroll authorization; downstream derivation
          // and approval retain their independent assignment checks.
          payrollRequiresAssignmentReview: true,
        }),
        payloadHash: fingerprint({ source, input }),
        faceSessionId: face?.sessionId ?? null,
        legacyFacePunchId: face?.legacyPunchId ?? null,
        correctionId: null,
      },
      outcome: {
        id: getUuid(),
        eventId: id,
        companyId: ctx.companyId,
        personId,
        disposition: 'accepted',
        effectiveAt: at,
        effectiveKind: input.kind,
        effectiveSiteId: input.siteId,
        timeAuthority:
          source === 'offline_manual' ? 'reported_device' : 'server',
        excluded: false,
        clockSessionId: null,
        correctionId: null,
        locationResultJson: JSON.stringify(location),
        reasonCodesJson: '[]',
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    });
    if (input.photoAttachmentId) {
      const [a] = await db()
        .select()
        .from(hrAttendanceAttachment)
        .where(
          and(
            eq(hrAttendanceAttachment.id, input.photoAttachmentId),
            eq(hrAttendanceAttachment.companyId, ctx.companyId),
            eq(hrAttendanceAttachment.personId, personId),
            eq(hrAttendanceAttachment.uploadedBy, ctx.userId),
            eq(hrAttendanceAttachment.purpose, 'event_photo'),
            eq(hrAttendanceAttachment.businessDate, day),
            isNull(hrAttendanceAttachment.eventId),
            isNull(hrAttendanceAttachment.correctionId)
          )
        )
        .limit(1);
      if (!a)
        throw new HrError(
          'Attendance evidence is unavailable or already bound.',
          403
        );
      guards.push(
        companyGuard(
          ctx,
          sql`exists(select 1 from ${hrAttendanceAttachment} where ${hrAttendanceAttachment.id}=${a.id} and ${hrAttendanceAttachment.version}=${a.version} and ${hrAttendanceAttachment.eventId} is null and ${hrAttendanceAttachment.correctionId} is null)`
        )
      );
    }
  }
  // All same-upload events share the first captured business day, even across midnight.
  const firstAt = Math.min(...newRows.map((r) => r.outcome.effectiveAt!));
  if (!existing.length)
    for (const r of newRows) r.event.businessDate = dateAt(firstAt, c.timezone);
  const pair = pairAttendanceEvents({
    // Evaluate the provisional pair for anomalies only. The review reason
    // below still prevents any effective clock or payroll write.
    events: [...existing, ...newRows].map((row) => {
      const event = pairEvent(row);
      return row.event.id === pendingClockInEventId
        ? { ...event, eligible: true }
        : event;
    }),
    maxSessionMs: MAX_SESSION,
  }).sessions[0];
  if (!pair || pair.status === 'anomalous')
    for (const a of pair?.anomalies ?? [{ code: 'missing_in' }])
      reasons.add(a.code);
  const clockId = existingClock?.id ?? getUuid();
  if (pair?.startAt !== null && pair?.startAt !== undefined) {
    const end = pair.endAt ?? Number.MAX_SAFE_INTEGER;
    const [overlap] = await db()
      .select({ id: hrClockSession.id })
      .from(hrClockSession)
      .where(
        and(
          eq(hrClockSession.companyId, ctx.companyId),
          eq(hrClockSession.personId, personId),
          sql`${hrClockSession.id}<>${clockId} and ${hrClockSession.status}<>'cancelled' and ${hrClockSession.startedAt}<${end} and (${hrClockSession.endedAt} is null or ${hrClockSession.endedAt}>${pair.startAt})`
        )
      )
      .limit(1);
    if (overlap) reasons.add('session_overlap');
    if (
      pair.endAt === null &&
      source === 'offline_manual' &&
      now - pair.startAt > MAX_SESSION
    )
      reasons.add('missing_out');
  }
  if (
    existingClock?.status === 'cancelled' ||
    (existingClock?.endedAt !== null && existingClock?.endedAt !== undefined)
  )
    reasons.add('session_closed');
  const accepted = reasons.size === 0;
  for (const r of newRows) {
    r.outcome.disposition = accepted ? 'accepted' : 'review_required';
    // A held event has no corresponding face punch. Do not persist a dangling
    // reference to the provisional ID reserved for an accepted punch.
    if (!accepted) r.event.legacyFacePunchId = null;
    r.outcome.clockSessionId = accepted ? clockId : (existingClock?.id ?? null);
    r.outcome.reasonCodesJson = JSON.stringify([...reasons]);
  }
  const steps = (q: any): AtomicStep[] => [
    permissionGuard(ctx),
    ...streamSteps(q, ctx, personId, oldStream),
    ...guards,
    accepted &&
      companyGuard(
        ctx,
        sql`not exists(select 1 from ${hrClockSession} where ${hrClockSession.companyId}=${ctx.companyId} and ${hrClockSession.personId}=${personId} and ${hrClockSession.id}<>${clockId} and ${hrClockSession.status}<>'cancelled' and ${hrClockSession.startedAt}<${pair!.endAt ?? Number.MAX_SAFE_INTEGER} and (${hrClockSession.endedAt} is null or ${hrClockSession.endedAt}>${pair!.startAt}))`,
        'Attendance session overlap changed. Refresh and review.'
      ),
    accepted &&
      existingClock &&
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrClockSession} where ${hrClockSession.id}=${clockId} and ${hrClockSession.version}=${existingClock.version} and ${hrClockSession.endedAt} is null)`
      ),
    accepted &&
      (existingClock
        ? q
            .update(hrClockSession)
            .set({
              endedAt: pair!.endAt,
              status: pair!.endAt === null ? 'open' : 'closed',
              version: existingClock.version + 1,
            })
            .where(eq(hrClockSession.id, clockId))
        : q.insert(hrClockSession).values({
            id: clockId,
            companyId: ctx.companyId,
            personId,
            userId: ctx.userId,
            siteId: pair!.siteId,
            startedAt: pair!.startAt!,
            endedAt: pair!.endAt,
            status: pair!.endAt === null ? 'open' : 'closed',
            version: 1,
          })),
    ...newRows.flatMap((r) => [
      q.insert(hrAttendanceEvent).values(r.event),
      q.insert(hrAttendanceEventOutcome).values(r.outcome),
    ]),
    ...inputs.flatMap((i, index) =>
      i.photoAttachmentId
        ? [
            q
              .update(hrAttendanceAttachment)
              .set({
                eventId: newRows[index].event.id,
                version: sql`${hrAttendanceAttachment.version}+1`,
              })
              .where(eq(hrAttendanceAttachment.id, i.photoAttachmentId)),
          ]
        : []
    ),
  ];
  return {
    receipts: requestedInputs.map((i) => {
      const old = replays.find(
        (r) => r.event.clientEventId === i.clientEventId
      );
      return old
        ? receipt(old, true)
        : receipt(
            newRows.find((r) => r.event.clientEventId === i.clientEventId)!,
            false
          );
    }),
    steps,
    clockId: accepted ? clockId : null,
  };
}
export async function recordEvent(
  ctx: HrContext,
  raw: unknown
): Promise<AttendanceRecordResult> {
  const input = eventInput.parse(raw);
  let plan = await prepareAttendanceEvents(ctx, [input], 'live_manual');
  if (!plan.receipts[0].replayed) {
    try {
      await atomic(plan.steps);
    } catch (e) {
      const replay = await prepareAttendanceEvents(ctx, [input], 'live_manual');
      if (!replay.receipts[0].replayed) {
        await atomic(replay.steps);
      }
      plan = replay;
    }
  }
  return { receipt: plan.receipts[0], openClock: await currentClock(ctx) };
}
export async function syncEvents(
  ctx: HrContext,
  raw: unknown
): Promise<AttendanceSyncResult> {
  const { events } = z
    .object({ events: z.array(eventInput).min(1).max(limits.maxSyncEvents) })
    .strict()
    .parse(raw);
  await current(ctx);
  const groups = new Map<string, AttendanceEventInput[]>();
  for (const e of events) {
    const group = groups.get(e.clientSessionId) ?? [];
    group.push(e);
    groups.set(e.clientSessionId, group);
  }
  const items: AttendanceSyncResult['items'] = [];
  for (const group of groups.values()) {
    try {
      let p = await prepareAttendanceEvents(ctx, group, 'offline_manual');
      if (!p.receipts.every((r) => r.replayed)) {
        try {
          await atomic(p.steps);
        } catch (e) {
          const replay = await prepareAttendanceEvents(
            ctx,
            group,
            'offline_manual'
          );
          if (!replay.receipts.every((r) => r.replayed))
            await atomic(replay.steps);
          p = replay;
        }
      }
      items.push(...p.receipts);
    } catch (e) {
      const blocked =
        e instanceof HrError && (e.status === 403 || e.status === 409);
      if (e instanceof HrError && e.status === 403) await current(ctx);
      items.push(
        ...group.map((i) => ({
          clientEventId: i.clientEventId,
          eventId: null,
          disposition: 'not_received' as const,
          reasonCodes: [
            blocked
              ? e instanceof HrError && e.status === 403
                ? 'identity_or_scope_changed'
                : 'event_key_or_version_conflict'
              : 'upload_not_committed',
          ],
          retryable: !blocked,
        }))
      );
    }
  }
  return { items, openClock: await currentClock(ctx) };
}
