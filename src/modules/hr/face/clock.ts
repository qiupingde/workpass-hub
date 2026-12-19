import { and, eq, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import {
  hrAttendanceEvent,
  hrAttendanceEventOutcome,
  hrAttendanceFence,
} from '@/config/db/hr-attendance-schema';
import { hrCompany, hrPerson, hrSite } from '@/config/db/hr-core-schema';
import {
  hrClockSession,
  hrFacePunch,
  hrFaceSession,
} from '@/config/db/hr-face-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import { hrWorkLimitPolicy } from '@/config/db/hr-work-limit-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  employmentAllowsAttendance,
  employmentAttendanceCondition,
} from '../attendance/employment';
import { currentClock } from '../attendance/events';
import { facePolicyGuard, facePolicySnapshot } from '../attendance/face-policy';
import { pendingFaceClock } from '../attendance/pending-face-clock';
import {
  companyGuard,
  importLegacy,
  stream,
  streamSteps,
} from '../attendance/shared';
import {
  assertAttendanceSite,
  attendanceSiteGuard,
} from '../attendance/site-access';
import { HrError } from '../core';
import { assignmentCondition } from '../operations/time-scope';
import { workLimitRevisionSteps } from '../work-limits/source';
import type { verificationResult } from './provider';

export async function openClock(ctx: HrContext) {
  const [row] = await db()
    .select()
    .from(hrClockSession)
    .where(
      and(
        eq(hrClockSession.companyId, ctx.companyId),
        eq(hrClockSession.personId, ctx.personId || ''),
        isNull(hrClockSession.endedAt)
      )
    )
    .limit(1);
  return row || null;
}

function dateParts(timestamp: number, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestamp));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
  };
}

// Preserve raw server timestamps; produce only full-minute, per-local-day drafts.
// HR must check breaks/normal/OT allocation before approving these drafts.
export function splitClockInterval(
  start: number,
  end: number,
  timezone: string
) {
  const first = Math.ceil(start / 60_000) * 60_000;
  const last = Math.floor(end / 60_000) * 60_000;
  if (end <= start || end - start > 36 * 60 * 60_000)
    throw new HrError('Clock interval requires HR correction.', 409);
  const segments: {
    date: string;
    startTime: string;
    endTime: string;
    minutes: number;
  }[] = [];
  for (let minute = first; minute < last; minute += 60_000) {
    const current = dateParts(minute, timezone);
    const next = dateParts(minute + 60_000, timezone);
    let segment = segments.at(-1);
    if (!segment || segment.date !== current.date) {
      segment = {
        date: current.date,
        startTime: current.time,
        endTime: '',
        minutes: 0,
      };
      segments.push(segment);
    }
    segment.minutes++;
    segment.endTime = next.date === current.date ? next.time : '24:00';
  }
  return segments;
}

export async function clockSite(
  ctx: HrContext,
  purpose: string,
  requested?: string,
  pendingSessionId?: string
) {
  const current = await openClock(ctx);
  const pending =
    purpose === 'clock_out' && !current && pendingSessionId
      ? await pendingFaceClock(ctx)
      : null;
  if (purpose === 'clock_in' && current)
    throw new HrError('You already have an open clock-in.', 409);
  if (
    purpose === 'clock_out' &&
    !current &&
    (!pending || pending.clientSessionId !== pendingSessionId)
  )
    throw new HrError('Clock in before clocking out.', 409);
  if (
    (current || pending) &&
    requested &&
    (current?.siteId ?? pending?.siteId) !== requested
  )
    throw new HrError('Clock out from the site where you clocked in.', 409);
  const siteId = current?.siteId || pending?.siteId || requested;
  if (!siteId) throw new HrError('Choose an attendance site.');
  const [site] = await db()
    .select()
    .from(hrSite)
    .where(and(eq(hrSite.id, siteId), eq(hrSite.companyId, ctx.companyId)));
  if (!site || (purpose !== 'clock_out' && site.status !== 'active'))
    throw new HrError('Site is not available.', 403);
  // Attendance grants are independent of assignments used for payroll. An
  // existing shift may still close at its original site after a grant is revoked.
  if (purpose !== 'clock_out')
    await assertAttendanceSite(ctx, ctx.personId || '', siteId);
  return { siteId, current, pending };
}

const legacyClockError =
  'This shift requires attendance location evidence. Update the app and start a new verification.';

/** Recheck this condition in the write transaction as well as before capture. */
export async function requireLegacyClock(
  ctx: HrContext,
  personId: string,
  clockId: string
) {
  const condition = sql`not exists (select 1 from ${hrAttendanceEventOutcome} o join ${hrAttendanceEvent} e on e.id=o.event_id and e.company_id=o.company_id and e.person_id=o.person_id where o.company_id=${ctx.companyId} and o.person_id=${personId} and o.clock_session_id=${clockId} and o.disposition='accepted' and o.excluded=0 and o.effective_kind='clock_in' and e.source<>'legacy_face')`;
  const [check] = await db()
    .select({ allowed: sql<number>`case when ${condition} then 1 else 0 end` })
    .from(hrClockSession)
    .where(
      and(
        eq(hrClockSession.id, clockId),
        eq(hrClockSession.companyId, ctx.companyId),
        eq(hrClockSession.personId, personId),
        isNull(hrClockSession.endedAt)
      )
    )
    .limit(1);
  if (!check || Number(check.allowed) !== 1)
    throw new HrError(legacyClockError, 422);
  return condition;
}

export async function prepareClock(
  ctx: HrContext,
  session: typeof hrFaceSession.$inferSelect,
  result: z.infer<typeof verificationResult>
) {
  const policy = await facePolicySnapshot(ctx);
  if (policy.mode === 'review')
    throw new HrError(
      'Face attendance requires review. Update the app to continue.',
      409
    );
  await importLegacy(ctx, session.personId);
  const attendanceStream = await stream(ctx, session.personId);
  const sharedClock = await currentClock(ctx);
  if (session.purpose === 'clock_out' && sharedClock?.breakState === 'on_break')
    throw new HrError('End the current break before clocking out.', 409);
  const timestamp = Date.now();
  const [company] = await db()
    .select()
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId));
  const timezone = company?.timezone || 'Asia/Singapore';
  const { siteId, current } = await clockSite(
    ctx,
    session.purpose,
    session.siteId || undefined
  );
  // Old clients may finish a genuinely historical face shift. They must not
  // downgrade a shift that was opened from the newer attendance evidence flow.
  const legacyClockOnly = current
    ? await requireLegacyClock(ctx, session.personId, current.id)
    : undefined;
  const attendanceDay = dateParts(timestamp, timezone).date;
  if (
    !current &&
    !(await employmentAllowsAttendance(ctx, session.personId, attendanceDay))
  )
    throw new HrError('Attendance employee is unavailable.', 403);
  const [fence] = await db()
    .select({ id: hrAttendanceFence.id })
    .from(hrAttendanceFence)
    .where(
      and(
        eq(hrAttendanceFence.companyId, ctx.companyId),
        eq(hrAttendanceFence.siteId, siteId),
        eq(hrAttendanceFence.isCurrent, true)
      )
    )
    .limit(1);
  if (fence)
    throw new HrError(
      'This site requires attendance location evidence. Update the app and start a new verification.',
      422
    );
  const clockId = current?.id || getUuid();
  const punch = {
    id: getUuid(),
    action: session.purpose,
    occurredAt: timestamp,
    siteId,
    clockSessionId: clockId,
  };
  const segments = current
    ? splitClockInterval(current.startedAt, timestamp, timezone)
    : [];
  const drafts = segments.map((segment) => ({
    id: getUuid(),
    companyId: ctx.companyId,
    personId: session.personId,
    siteId,
    date: segment.date,
    startTime: segment.startTime,
    endTime: segment.endTime,
    normalMinutes: segment.minutes,
    otMinutes: 0,
    breakMinutes: 0,
    remark:
      'Face clock record: HR must check breaks and normal/overtime allocation.',
    source: `face:${clockId}`,
    status: 'draft',
    createdAt: timestamp,
    updatedAt: timestamp,
    createdBy: ctx.userId,
    version: 1,
  }));
  // If manual time already exists, retain raw punches and let HR reconcile it;
  // do not overwrite or silently double-count existing time.
  const safeDrafts: typeof drafts = [];
  for (const draft of drafts) {
    const [assigned] = await db()
      .select({ id: hrPerson.id })
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.id, session.personId),
          eq(hrPerson.companyId, ctx.companyId),
          assignmentCondition(ctx, session.personId, siteId, draft.date)
        )
      )
      .limit(1);
    // A night shift may cross beyond the assignment's last day. Keep the raw
    // clock-out, but leave that day's hours for HR instead of creating payroll input.
    if (!assigned) continue;
    const [existing] = await db()
      .select({ id: hrTimesheet.id })
      .from(hrTimesheet)
      .where(
        and(
          eq(hrTimesheet.companyId, ctx.companyId),
          eq(hrTimesheet.personId, session.personId),
          eq(hrTimesheet.date, draft.date),
          sql`${hrTimesheet.status} != 'void'`
        )
      )
      .limit(1);
    if (!existing) safeDrafts.push(draft);
  }
  const output = {
    punch,
    clock: {
      openSession: current
        ? null
        : { id: clockId, siteId, startedAt: timestamp },
    },
    timesheetDraftIds: safeDrafts.map((x) => x.id),
    requiresTimeReview: current !== null,
  };
  const hasWorkLimitPolicy = sql`exists(select 1 from ${hrWorkLimitPolicy} where ${hrWorkLimitPolicy.companyId}=${ctx.companyId} and ${hrWorkLimitPolicy.isCurrent}=1)`;
  return {
    output,
    // Policy publication can win after preparation. Derivation is conditional
    // inside the same transaction; the raw punch/clock still commits. Store the
    // actual inserted IDs so both the first response and a replay stay truthful.
    storedOutput: (value: unknown) =>
      sql`json_set(${JSON.stringify(value)}, '$.timesheetDraftIds', json((select coalesce(json_group_array(id),'[]') from (select t.id as id from ${hrTimesheet} t join json_each(${JSON.stringify(safeDrafts.map((d) => d.id))}) requested on t.id=requested.value where t.company_id=${ctx.companyId} order by cast(requested.key as integer)))))`,
    steps: (q: any) => [
      facePolicyGuard(ctx, policy),
      ...streamSteps(q, ctx, session.personId, attendanceStream),
      current &&
        legacyClockOnly &&
        companyGuard(
          ctx,
          legacyClockOnly,
          'This shift requires attendance location evidence. Update the app and start a new verification.'
        ),
      companyGuard(
        ctx,
        sql`not exists(select 1 from ${hrAttendanceFence} where ${hrAttendanceFence.companyId}=${ctx.companyId} and ${hrAttendanceFence.siteId}=${siteId} and ${hrAttendanceFence.isCurrent}=1)`,
        'Attendance fence changed. Start a new verification.'
      ),
      !current && attendanceSiteGuard(ctx, session.personId, siteId),
      !current &&
        companyGuard(
          ctx,
          employmentAttendanceCondition(ctx, session.personId, attendanceDay),
          'Employment changed. Start a new verification.'
        ),
      current
        ? guard({
            table: hrClockSession,
            column: 'id',
            where: eq(hrClockSession.id, current.id),
            require: and(
              isNull(hrClockSession.endedAt),
              eq(hrClockSession.version, current.version)
            )!,
            message: 'Clock record changed. Refresh before retrying.',
          })
        : guard({
            table: hrPerson,
            column: 'id',
            where: eq(hrPerson.id, session.personId),
            require: sql`not exists (select 1 from ${hrClockSession} where ${hrClockSession.companyId} = ${ctx.companyId} and ${hrClockSession.personId} = ${session.personId} and ${hrClockSession.endedAt} is null)`,
            message: 'You already have an open clock-in.',
          }),
      current
        ? q
            .update(hrClockSession)
            .set({
              endedAt: timestamp,
              status: 'closed',
              version: current.version + 1,
            })
            .where(eq(hrClockSession.id, current.id))
        : q.insert(hrClockSession).values({
            id: clockId,
            companyId: ctx.companyId,
            personId: session.personId,
            userId: ctx.userId,
            siteId,
            startedAt: timestamp,
            status: 'open',
          }),
      q.insert(hrFacePunch).values({
        ...punch,
        companyId: ctx.companyId,
        personId: session.personId,
        userId: ctx.userId,
        verificationSessionId: session.id,
        score: result.score,
        livenessStatus: result.liveness.status,
        modelVersion: result.modelVersion,
      }),
      ...safeDrafts.flatMap((draft) => [
        guard({
          table: hrPerson,
          column: 'id',
          where: eq(hrPerson.id, session.personId),
          require: sql`${hasWorkLimitPolicy} or ${assignmentCondition(ctx, session.personId, siteId, draft.date)}`,
          message: 'Site assignment changed. Please retry the clock-out.',
        }),
        guard({
          table: hrPerson,
          column: 'id',
          where: eq(hrPerson.id, session.personId),
          require: sql`${hasWorkLimitPolicy} or not exists (select 1 from ${hrTimesheet} where ${hrTimesheet.companyId} = ${ctx.companyId} and ${hrTimesheet.personId} = ${session.personId} and ${hrTimesheet.date} = ${draft.date} and ${hrTimesheet.status} != 'void')`,
          message: 'Time records changed. Please retry the clock-out.',
        }),
        q.insert(hrTimesheet).select(
          q
            .select({
              id: sql`${draft.id}`,
              companyId: hrCompany.id,
              personId: sql`${draft.personId}`,
              siteId: sql`${draft.siteId}`,
              date: sql`${draft.date}`,
              startTime: sql`${draft.startTime}`,
              endTime: sql`${draft.endTime}`,
              breakMinutes: sql`${draft.breakMinutes}`,
              normalMinutes: sql`${draft.normalMinutes}`,
              otMinutes: sql`${draft.otMinutes}`,
              remark: sql`${draft.remark}`,
              source: sql`${draft.source}`,
              status: sql`${draft.status}`,
              submittedBy: sql`null`,
              submittedAt: sql`null`,
              reviewedBy: sql`null`,
              reviewedAt: sql`null`,
              reviewReason: sql`null`,
              version: sql`${draft.version}`,
              createdAt: sql`${draft.createdAt}`,
              updatedAt: sql`${draft.updatedAt}`,
              createdBy: sql`${draft.createdBy}`,
            })
            .from(hrCompany)
            .where(
              and(
                eq(hrCompany.id, ctx.companyId),
                sql`not ${hasWorkLimitPolicy}`
              )
            )
        ),
        ...workLimitRevisionSteps(
          q,
          ctx,
          [{ personId: draft.personId, date: draft.date }],
          sql`exists(select 1 from ${hrTimesheet} where ${hrTimesheet.id}=${draft.id} and ${hrTimesheet.companyId}=${ctx.companyId})`
        ),
      ]),
    ],
  };
}
