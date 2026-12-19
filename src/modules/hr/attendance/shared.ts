import { createHash } from 'node:crypto';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  atomic,
  AtomicGuardError,
  guard,
  type AtomicStep,
} from '@/core/db/atomic';
import {
  hrAttendanceDay,
  hrAttendanceEvent,
  hrAttendanceEventOutcome,
  hrAttendanceStream,
} from '@/config/db/hr-attendance-schema';
import {
  hrAuditLog,
  hrCompany,
  hrPerson,
  hrSite,
} from '@/config/db/hr-core-schema';
import { hrClockSession, hrFacePunch } from '@/config/db/hr-face-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type {
  AttendanceEventInput,
  AttendanceEventKind,
  AttendanceLocationResult,
} from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { auditLogValues, HrError, permissionGuard } from '../core';
import {
  current,
  idempotencyKey,
  identifier,
  previous,
  version,
} from '../leave-management/shared';
import { stable } from '../operations/write';
import { attendanceManager, attendancePersonScope } from './access';

export { current, identifier, idempotencyKey, previous, version };
export const date = z.iso
  .date()
  .refine((v) => v >= '2000-01-01' && v <= '2199-12-31');
export const timestamp = z.number().int().min(946684800000).max(7258118399999);
export const kind = z.enum([
  'clock_in',
  'clock_out',
  'break_start',
  'break_end',
]);
export const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export const locationInput = z
  .object({
    status: z.enum(['available', 'denied', 'unavailable', 'not_requested']),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    accuracyMeters: z.number().min(0).max(1000000).optional(),
    capturedAt: timestamp.optional(),
    ageAtCaptureMs: z.number().int().min(0).max(31536000000).optional(),
    mockReported: z.boolean().optional(),
  })
  .strict();
export const eventInput = z
  .object({
    clientEventId: z.uuid(),
    clientSessionId: identifier,
    expectedPersonId: identifier,
    kind,
    siteId: identifier,
    deviceCapturedAt: timestamp,
    device: z
      .object({
        installationId: identifier,
        platform: z.enum(['android', 'web']),
        appVersion: z.string().max(100).optional(),
      })
      .strict(),
    location: locationInput,
    serverClockId: identifier.optional(),
    expectedClockVersion: version.optional(),
    fenceId: identifier.optional(),
    fenceVersion: version.optional(),
    photoAttachmentId: identifier.optional(),
  })
  .strict()
  .refine(
    (v) => Boolean(v.serverClockId) === Boolean(v.expectedClockVersion),
    'Clock identity and version must be supplied together.'
  );
export const MAX_SESSION = 36 * 3600000;
export const limits = {
  maxSyncEvents: 20,
  maxSessionHours: 36,
  maxOfflineDays: 31,
  maxFutureMinutes: 5,
  maxPageSize: 50,
  maxCorrectionOperations: 12,
  maxAttachments: 3,
  maxAttachmentBytes: 3145728,
};
export const fingerprint = (value: unknown) =>
  createHash('sha256').update(stable(value)).digest('hex');
export const dateAt = (at: number, timezone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
export const addDay = (d: string, n = 1) =>
  new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
export const nullLocation = (): AttendanceLocationResult => ({
  distanceMeters: null,
  accuracyMeters: null,
  geometry: 'unknown',
  flags: ['location_not_requested'],
  disposition: 'warning',
  fenceId: null,
  fenceVersion: null,
  identityVerified: false,
});
export async function reader(ctx: HrContext) {
  await current(ctx);
  if (
    !attendanceManager(ctx) &&
    ctx.role !== 'foreman' &&
    !(ctx.personId && ctx.permissions.includes('self.read'))
  )
    throw new HrError('Permission denied.', 403);
}
export async function company(ctx: HrContext) {
  const [r] = await db()
    .select()
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId));
  if (!r) throw new HrError('Company access denied', 403);
  return r as typeof hrCompany.$inferSelect;
}
export function companyGuard(
  ctx: HrContext,
  condition: SQL,
  message = 'Attendance changed. Refresh and try again.'
): AtomicStep {
  return guard({
    table: hrCompany,
    column: 'name',
    where: eq(hrCompany.id, ctx.companyId),
    require: condition,
    message,
  });
}
export async function stream(ctx: HrContext, personId: string) {
  const [r] = await db()
    .select()
    .from(hrAttendanceStream)
    .where(
      and(
        eq(hrAttendanceStream.companyId, ctx.companyId),
        eq(hrAttendanceStream.personId, personId)
      )
    );
  return r as typeof hrAttendanceStream.$inferSelect | undefined;
}
export function streamSteps(
  q: any,
  ctx: HrContext,
  personId: string,
  old: Awaited<ReturnType<typeof stream>>
): AtomicStep[] {
  return [
    companyGuard(
      ctx,
      old
        ? sql`exists(select 1 from ${hrAttendanceStream} where ${hrAttendanceStream.id}=${old.id} and ${hrAttendanceStream.version}=${old.version})`
        : sql`not exists(select 1 from ${hrAttendanceStream} where ${hrAttendanceStream.companyId}=${ctx.companyId} and ${hrAttendanceStream.personId}=${personId})`
    ),
    old
      ? q
          .update(hrAttendanceStream)
          .set({ version: old.version + 1, updatedAt: Date.now() })
          .where(eq(hrAttendanceStream.id, old.id))
      : q.insert(hrAttendanceStream).values({
          id: getUuid(),
          companyId: ctx.companyId,
          personId,
          version: 1,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }),
  ];
}
export function streamGuard(ctx: HrContext, personId: string, v: number) {
  return companyGuard(
    ctx,
    v
      ? sql`exists(select 1 from ${hrAttendanceStream} where ${hrAttendanceStream.companyId}=${ctx.companyId} and ${hrAttendanceStream.personId}=${personId} and ${hrAttendanceStream.version}=${v})`
      : sql`not exists(select 1 from ${hrAttendanceStream} where ${hrAttendanceStream.companyId}=${ctx.companyId} and ${hrAttendanceStream.personId}=${personId})`
  );
}
export async function persist<T extends { id: string }>(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: T,
  build: (q: any) => AtomicStep[],
  personId?: string,
  receiptChecked = false
) {
  const full = 'attendance.' + action;
  const prior = receiptChecked ? undefined : await previous(ctx, full, data);
  if (prior) return prior as T;
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: String(data.idempotencyKey),
        action: full,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'attendance',
          entityId: result.id,
          action: full,
          personId,
          sensitivity: 'attendance',
          after: { id: result.id },
        })
      ),
    ]);
  } catch (e) {
    const replay = await previous(ctx, full, data);
    if (replay) return replay as T;
    throw e;
  }
  return result;
}

export type EventRow = {
  event: typeof hrAttendanceEvent.$inferSelect;
  outcome: typeof hrAttendanceEventOutcome.$inferSelect;
};
export async function eventRows(
  ctx: HrContext,
  personId: string,
  extra?: SQL
): Promise<EventRow[]> {
  const rows = await db()
    .select({ event: hrAttendanceEvent, outcome: hrAttendanceEventOutcome })
    .from(hrAttendanceEvent)
    .innerJoin(
      hrAttendanceEventOutcome,
      eq(hrAttendanceEventOutcome.eventId, hrAttendanceEvent.id)
    )
    .where(
      and(
        eq(hrAttendanceEvent.companyId, ctx.companyId),
        eq(hrAttendanceEvent.personId, personId),
        extra
      )
    )
    .orderBy(hrAttendanceEvent.receivedAt, hrAttendanceEvent.id)
    .limit(10001);
  if (rows.length > 10000)
    throw new HrError('Select a narrower attendance period.');
  return rows;
}
export const pairEvent = (r: EventRow) => ({
  id: r.event.id,
  sessionKey: r.event.clientSessionId,
  kind: r.outcome.effectiveKind as AttendanceEventKind,
  occurredAt: r.outcome.effectiveAt ?? r.event.receivedAt,
  siteId: r.outcome.effectiveSiteId,
  eligible:
    r.outcome.disposition === 'accepted' &&
    !r.outcome.excluded &&
    r.outcome.effectiveAt !== null,
});
export function dataFingerprint(
  personId: string,
  businessDate: string,
  rows: EventRow[],
  day: typeof hrAttendanceDay.$inferSelect | undefined
) {
  // The stream revision protects an in-flight read/write, but is not a
  // business dependency of every date belonging to this employee.
  return fingerprint({
    format: 'attendance-day-v2',
    personId,
    businessDate,
    day: day
      ? {
          id: day.id,
          version: day.version,
          status: day.status,
          timezone: day.timezone,
        }
      : null,
    events: rows
      .map((r) => ({ id: r.event.id, version: r.outcome.version }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
}
/** One-time, immutable projection of historical face evidence. No timestamps are invented. */
export async function importLegacy(
  ctx: HrContext,
  personId: string,
  sessionGuard?: AtomicStep
) {
  await reader(ctx);
  const c = await company(ctx);
  for (let page = 0; page < 100; page++) {
    const punches: Array<typeof hrFacePunch.$inferSelect> = await db()
      .select()
      .from(hrFacePunch)
      .where(
        and(
          eq(hrFacePunch.companyId, ctx.companyId),
          eq(hrFacePunch.personId, personId),
          sql`not exists(select 1 from ${hrAttendanceEvent} where ${hrAttendanceEvent.legacyFacePunchId}=${hrFacePunch.id})`
        )
      )
      .limit(20);
    if (!punches.length) return;
    const old = await stream(ctx, personId);
    const clocks: Array<typeof hrClockSession.$inferSelect> = await db()
      .select()
      .from(hrClockSession)
      .where(
        and(
          eq(hrClockSession.companyId, ctx.companyId),
          eq(hrClockSession.personId, personId)
        )
      );
    const rows = punches.map((p) => {
      const id = getUuid();
      return {
        event: {
          id,
          companyId: ctx.companyId,
          personId,
          actorId: p.userId,
          installationId: 'legacy-face',
          clientEventId: p.id,
          clientSessionId: p.clockSessionId,
          serverClockId: p.clockSessionId,
          expectedPersonId: personId,
          kind: p.action,
          siteId: p.siteId,
          source: 'legacy_face',
          deviceCapturedAt: null,
          receivedAt: p.occurredAt,
          businessDate: dateAt(
            clocks.find((clock) => clock.id === p.clockSessionId)?.startedAt ??
              p.occurredAt,
            c.timezone
          ),
          timezone: c.timezone,
          deviceJson: 'null',
          locationJson: 'null',
          evidenceJson: JSON.stringify({
            faceVerified: true,
            livenessStatus: p.livenessStatus,
            modelVersion: p.modelVersion,
            historicalTimezoneSource: 'current_company',
          }),
          payloadHash: fingerprint({ legacyFacePunchId: p.id }),
          faceSessionId: p.verificationSessionId,
          legacyFacePunchId: p.id,
          correctionId: null,
        },
        outcome: {
          id: getUuid(),
          eventId: id,
          companyId: ctx.companyId,
          personId,
          disposition: 'accepted',
          effectiveAt: p.occurredAt,
          effectiveKind: p.action,
          effectiveSiteId: p.siteId,
          timeAuthority: 'legacy_server',
          excluded: false,
          clockSessionId: p.clockSessionId,
          correctionId: null,
          locationResultJson: JSON.stringify(nullLocation()),
          reasonCodesJson: '["legacy_face_evidence"]',
          version: 1,
          createdAt: p.occurredAt,
          updatedAt: p.occurredAt,
        },
      };
    });
    try {
      await atomic((q) => [
        permissionGuard(ctx),
        sessionGuard,
        ...streamSteps(q, ctx, personId, old),
        ...rows.flatMap((r) => [
          q.insert(hrAttendanceEvent).values(r.event),
          q.insert(hrAttendanceEventOutcome).values(r.outcome),
        ]),
      ]);
    } catch (e) {
      if (
        sessionGuard &&
        e instanceof AtomicGuardError &&
        e.message === 'Please sign in.'
      )
        throw e;
      if (page === 99) throw e;
    }
  }
  throw new HrError(
    'Historical attendance import requires another refresh.',
    409
  );
}
