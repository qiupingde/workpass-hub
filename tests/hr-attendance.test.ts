import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type {
  AttendanceCalculation,
  AttendanceEventInput,
  AttendanceRecordResult,
  AttendanceSyncResult,
} from '../src/config/hr/attendance';
import type { HrContext } from '../src/config/hr/types';
import type {
  WorkLimitEvaluation,
  WorkLimitException,
  WorkLimitWarning,
} from '../src/config/hr/work-limits';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-attendance-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-attendance-tests',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=src/config/db/schema.sqlite.ts',
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const d1 = process.env.HR_ATTENDANCE_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(dir, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const { hrPerson, hrMembership, hrSite, hrAssignment } =
  await import('../src/config/db/hr-core-schema');
const { hrClockSession, hrFacePunch, hrFaceSession } =
  await import('../src/config/db/hr-face-schema');
const {
  hrAttendanceEvent,
  hrAttendanceEventOutcome,
  hrAttendanceTimesheetLink,
  hrAttendanceCorrection,
  hrAttendanceDay,
  hrAttendanceCalculation,
} = await import('../src/config/db/hr-attendance-schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { hrWorkLimitDayRevision } =
  await import('../src/config/db/hr-work-limit-schema');
const { workLimitCommand, getWorkLimits } =
  await import('../src/modules/hr/work-limits');
const { createCompany, coreCommand, getContext } =
  await import('../src/modules/hr/core');
const { attendanceCommand: cmd, getAttendance: get } =
  await import('../src/modules/hr/attendance');
const { prepareAttendanceEvents } =
  await import('../src/modules/hr/attendance/events');
const { attendanceAttachmentScope } =
  await import('../src/modules/hr/attendance/access');
const { daySource } = await import('../src/modules/hr/attendance/reads');
const { prepareCalculation } =
  await import('../src/modules/hr/attendance/calculations');
const { scheduleCommand } = await import('../src/modules/hr/scheduling');
const { timeCommands } =
  await import('../src/modules/hr/operations/time-commands');
const { leaveManagementCommand } =
  await import('../src/modules/hr/leave-management');
const { dateAt, addDay, fingerprint, streamGuard } =
  await import('../src/modules/hr/attendance/shared');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
});
const day = dateAt(Date.now() - 86400000, 'Asia/Singapore'),
  today = addDay(day),
  at = (h: string, d = day) => Date.parse(`${d}T${h}:00+08:00`);
async function fixture() {
  const ids = {
    admin: randomUUID(),
    worker: randomUUID(),
    foreman: randomUUID(),
    finance: randomUUID(),
  };
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({ id, name: id, email: `${id}@attendance.example.test` });
  const c = await createCompany(ids.admin, { name: 'Synthetic attendance' }),
    admin = await getContext(ids.admin, c.id),
    person = await coreCommand(admin, 'person.save', {
      fullName: 'Attendance worker',
      status: 'active',
    }),
    other = await coreCommand(admin, 'person.save', {
      fullName: 'Other worker',
      status: 'active',
    }),
    site = await coreCommand(admin, 'site.save', { name: 'Site A' });
  for (const [key, role, personId] of [
    ['worker', 'employee', person.id],
    ['foreman', 'foreman', null],
    ['finance', 'finance', null],
  ] as const)
    await coreCommand(admin, 'member.save', {
      email: `${ids[key]}@attendance.example.test`,
      role,
      personId,
    });
  const worker = await getContext(ids.worker, c.id),
    foreman = await getContext(ids.foreman, c.id),
    finance = await getContext(ids.finance, c.id);
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    foremanUserId: ids.foreman,
    startOn: addDay(day, -60),
    endOn: addDay(day, 60),
  });
  return {
    ids,
    c,
    admin,
    person,
    other,
    site,
    worker,
    foreman,
    finance,
    installation: randomUUID(),
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
function event(
  f: Fixture,
  kind: AttendanceEventInput['kind'],
  captured: number,
  key: string,
  extra: Partial<AttendanceEventInput> = {}
): AttendanceEventInput {
  return {
    clientEventId: randomUUID(),
    clientSessionId: key,
    expectedPersonId: f.person.id,
    kind,
    siteId: f.site.id,
    deviceCapturedAt: captured,
    device: { installationId: f.installation, platform: 'android' },
    location: { status: 'not_requested' },
    ...extra,
  };
}
async function sync(f: Fixture, events: AttendanceEventInput[]) {
  return (await cmd(f.worker, 'event.sync', {
    events,
  })) as AttendanceSyncResult;
}
async function complete(f: Fixture, breaks = false) {
  const key = randomUUID(),
    events = [
      event(f, 'clock_in', at('09:00'), key),
      ...(breaks
        ? [
            event(f, 'break_start', at('12:00'), key),
            event(f, 'break_end', at('13:00'), key),
          ]
        : []),
      event(f, 'clock_out', at('17:00'), key),
    ],
    result = await sync(f, events);
  assert.ok(
    result.items.every((i) => i.disposition === 'accepted'),
    JSON.stringify(result)
  );
  return { events, result, key };
}
async function schedule(f: Fixture, startOn = day, overnight = false) {
  const round = { minimumMinutes: 0, roundingMinutes: 1, rounding: 'floor' },
    definition = {
      code: 'DAY',
      name: 'Explicit test shift',
      enabled: true,
      validFrom: addDay(day, -1),
      validUntil: addDay(day, 2),
      days: Array.from({ length: 7 }, (_, i) => ({
        weekday: i + 1,
        dayType: 'work',
        startMinute: overnight ? 1320 : 540,
        endMinute: overnight ? 1800 : 1020,
        breaks: [],
      })),
      earlyOvertime: round,
      lateOvertime: round,
      restDay: round,
      publicHoliday: round,
      lateGraceMinutes: 0,
      earlyLeaveGraceMinutes: 0,
      graceMode: 'anomaly_only',
      maxWorkMinutes: 1440,
    };
  const shift = (await scheduleCommand(f.admin, 'shift.save', {
    definition,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await scheduleCommand(f.admin, 'shift.publish', {
    id: shift.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await scheduleCommand(f.admin, 'assignment.save', {
    personId: f.person.id,
    shiftId: shift.id,
    startOn,
    endOn: addDay(day, 1),
    idempotencyKey: randomUUID(),
  });
  await leaveManagementCommand(f.admin, 'calendar.save', {
    version: 0,
    definition: { timezone: 'Asia/Singapore', holidays: [], workingDates: [] },
    idempotencyKey: randomUUID(),
  });
}
const calcInput = (f: Fixture) => ({
  personId: f.person.id,
  businessDate: day,
  earlyOvertimeConfirmed: false,
  lateOvertimeConfirmed: false,
});
async function limit(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>
) {
  return (await workLimitCommand(ctx, action, {
    ...data,
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
}
async function configureLimit(f: Fixture, mode: 'warn' | 'block') {
  const draft = await limit(f.admin, 'policy.save', {
    name: 'Explicit synthetic attendance limit',
    definition: {
      enforcementStage: 'save',
      weekStartsOn: 1,
      rules: [{ window: 'day', metric: 'work_minutes', maxMinutes: 400, mode }],
    },
  });
  await limit(f.admin, 'policy.publish', { ...draft, expectedCurrentId: null });
}
async function independentLimitReviewer(f: Fixture) {
  const id = randomUUID(),
    email = `${id}@attendance.example.test`;
  await db()
    .insert(user)
    .values({ id, name: 'Independent synthetic reviewer', email });
  await coreCommand(f.admin, 'member.save', {
    email,
    role: 'hr',
    active: true,
  });
  return getContext(id, f.c.id);
}
async function correction(f: Fixture, operations: unknown[]) {
  return (await cmd(f.worker, 'correction.submit', {
    personId: f.person.id,
    businessDate: day,
    sourceFingerprint: (await daySource(f.worker, f.person.id, day))
      .fingerprint,
    operations,
    reason: 'Correct recorded evidence',
    attachmentIds: [],
    idempotencyKey: randomUUID(),
  })) as { id: string };
}
async function approve(f: Fixture, id: string) {
  return cmd(f.admin, 'correction.review', {
    id,
    version: 1,
    decision: 'approved',
    reason: 'Evidence checked',
    idempotencyKey: randomUUID(),
  });
}

test('offline four-event shift preserves both times, true breaks and closed shared clock', async () => {
  const f = await fixture(),
    c = await complete(f, true);
  const rows = await db()
    .select()
    .from(hrAttendanceEvent)
    .where(eq(hrAttendanceEvent.personId, f.person.id));
  assert.equal(rows.length, 4);
  assert.equal(rows[0].source, 'offline_manual');
  assert.ok(
    rows.every(
      (r: typeof hrAttendanceEvent.$inferSelect) =>
        r.receivedAt > r.deviceCapturedAt!
    )
  );
  const clock = await db()
    .select()
    .from(hrClockSession)
    .where(eq(hrClockSession.personId, f.person.id));
  assert.equal(clock.length, 1);
  assert.equal(clock[0].endedAt, at('17:00'));
  const sessions: any = await get(f.worker, {
    view: 'sessions',
    personId: f.person.id,
    businessDate: day,
  });
  assert.equal(
    sessions.items[0].workIntervals[0].endAt -
      sessions.items[0].workIntervals[0].startAt,
    480 * 60000
  );
  assert.equal(
    sessions.items[0].breakIntervals[0].endAt -
      sessions.items[0].breakIntervals[0].startAt,
    60 * 60000
  );
});
test('duplicate and mixed replay plus new offline events keep stable IDs and reject different payload', async () => {
  // Replay is independent of the wall-clock hour. A single yesterday-09:00
  // clock-in can legitimately exceed the open-session window later today.
  const capturedIn = Date.now() - 8 * 60 * 60 * 1000;
  const f = await fixture(),
    key = randomUUID(),
    first = event(f, 'clock_in', capturedIn, key),
    a = await sync(f, [first]),
    out = event(f, 'clock_out', capturedIn + 7 * 60 * 60 * 1000, key),
    b = await sync(f, [first, out]);
  assert.equal(b.items[0].eventId, a.items[0].eventId);
  assert.equal(b.items[0].disposition, 'accepted');
  assert.equal(b.items[1].disposition, 'accepted');
  const conflict = await sync(f, [
    {
      ...first,
      siteId: f.site.id,
      deviceCapturedAt: capturedIn + 60 * 60 * 1000,
    },
  ]);
  assert.equal(conflict.items[0].disposition, 'not_received');
  assert.equal(conflict.items[0].retryable, false);
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceEvent)
        .where(eq(hrAttendanceEvent.personId, f.person.id))
    ).length,
    2
  );
});
test('concurrent identical online event returns one durable event and the same receipt', async () => {
  const f = await fixture(),
    input = event(f, 'clock_in', Date.now(), randomUUID());
  const result = (await Promise.all([
    cmd(f.worker, 'event.record', input),
    cmd(f.worker, 'event.record', input),
  ])) as AttendanceRecordResult[];
  assert.equal(result[0].receipt.eventId, result[1].receipt.eventId);
  assert.equal(
    (
      await db()
        .select()
        .from(hrClockSession)
        .where(eq(hrClockSession.personId, f.person.id))
    ).length,
    1
  );
});
test('late live capture remains review evidence and never opens a clock at upload time', async () => {
  const f = await fixture(),
    r = (await cmd(
      f.worker,
      'event.record',
      event(f, 'clock_in', at('09:00'), randomUUID())
    )) as AttendanceRecordResult;
  assert.equal(r.receipt.disposition, 'review_required');
  assert.ok(r.receipt.reasonCodes.includes('stale_live_capture'));
  assert.equal(r.openClock, null);
});

test('offline continuation retains one captured clock version across separately uploaded breaks and out', async () => {
  const f = await fixture(),
    key = randomUUID();
  const opened = (await cmd(
    f.worker,
    'event.record',
    event(f, 'clock_in', Date.now(), key)
  )) as AttendanceRecordResult;
  const base = {
    serverClockId: opened.openClock!.id,
    expectedClockVersion: opened.openClock!.version,
  };
  const t = Date.now() + 1;
  const first = event(f, 'break_start', t, key, base),
    second = event(f, 'break_end', t + 1, key, base),
    last = event(f, 'clock_out', t + 2, key, base);
  assert.equal((await sync(f, [first])).items[0].disposition, 'accepted');
  const result = await sync(f, [first, second, last]);
  assert.ok(
    result.items.every((r) => r.disposition === 'accepted'),
    JSON.stringify(result)
  );
  assert.equal(result.openClock, null);
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceEvent)
        .where(eq(hrAttendanceEvent.personId, f.person.id))
    ).length,
    4
  );
});

test('competing manual clock-ins retain both evidence receipts with only one canonical open session', async () => {
  const f = await fixture();
  const results = (await Promise.all([
    cmd(
      f.worker,
      'event.record',
      event(f, 'clock_in', Date.now(), randomUUID())
    ),
    cmd(
      f.worker,
      'event.record',
      event(f, 'clock_in', Date.now(), randomUUID())
    ),
  ])) as AttendanceRecordResult[];
  assert.deepEqual(results.map((r) => r.receipt.disposition).sort(), [
    'accepted',
    'review_required',
  ]);
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceEvent)
        .where(eq(hrAttendanceEvent.personId, f.person.id))
    ).length,
    2
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrClockSession)
        .where(eq(hrClockSession.personId, f.person.id))
    ).length,
    1
  );
});
test('separate offline session keys cannot overlap or bypass the canonical open clock', async () => {
  const f = await fixture();
  await complete(f);
  const key = randomUUID(),
    r = await sync(f, [
      event(f, 'clock_in', at('12:00'), key),
      event(f, 'clock_out', at('18:00'), key),
    ]);
  assert.ok(r.items.every((i) => i.disposition === 'review_required'));
  assert.ok(r.items.every((i) => i.reasonCodes.includes('session_overlap')));
  assert.equal(
    (
      await db()
        .select()
        .from(hrClockSession)
        .where(eq(hrClockSession.personId, f.person.id))
    ).length,
    1
  );
});
test('online break state prevents out during break and permits inactive employee to finish', async () => {
  const f = await fixture(),
    key = randomUUID();
  let r = (await cmd(
    f.worker,
    'event.record',
    event(f, 'clock_in', Date.now(), key)
  )) as AttendanceRecordResult;
  const capture = () => ({
    serverClockId: r.openClock!.id,
    expectedClockVersion: r.openClock!.version,
  });
  await new Promise((resolve) => setTimeout(resolve, 2));
  r = (await cmd(
    f.worker,
    'event.record',
    event(f, 'break_start', Date.now(), key, capture())
  )) as AttendanceRecordResult;
  assert.equal(r.openClock!.breakState, 'on_break');
  await new Promise((resolve) => setTimeout(resolve, 2));
  const bad = (await cmd(
    f.worker,
    'event.record',
    event(f, 'clock_out', Date.now(), key, capture())
  )) as AttendanceRecordResult;
  assert.equal(bad.receipt.disposition, 'review_required');
  await db()
    .update(hrPerson)
    .set({ status: 'inactive' })
    .where(eq(hrPerson.id, f.person.id));
  await new Promise((resolve) => setTimeout(resolve, 2));
  r = (await cmd(
    f.worker,
    'event.record',
    event(f, 'break_end', Date.now(), key, capture())
  )) as AttendanceRecordResult;
  assert.equal(r.receipt.disposition, 'accepted');
  await new Promise((resolve) => setTimeout(resolve, 2));
  r = (await cmd(
    f.worker,
    'event.record',
    event(f, 'clock_out', Date.now(), key, capture())
  )) as AttendanceRecordResult;
  assert.equal(r.receipt.disposition, 'accepted');
  assert.equal(r.openClock, null);
});
test('rebinding invalidates captured person and old context without reassigning queued evidence', async () => {
  const f = await fixture(),
    input = event(f, 'clock_in', at('09:00'), randomUUID());
  await db()
    .update(hrMembership)
    .set({ personId: f.other.id })
    .where(eq(hrMembership.id, f.worker.membershipId));
  await assert.rejects(sync(f, [input]), /Membership changed/);
  const current = await getContext(f.ids.worker, f.c.id);
  await assert.rejects(cmd(current, 'event.record', input), /identity changed/);
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceEvent)
        .where(eq(hrAttendanceEvent.companyId, f.c.id))
    ).length,
    0
  );
});
test('required missing GPS is review evidence; non-self approval preserves location flags and raw values', async () => {
  const f = await fixture();
  const fence = (await cmd(f.admin, 'fence.save', {
    definition: {
      siteId: f.site.id,
      name: 'Required site',
      latitude: 1.3,
      longitude: 103.8,
      radiusMeters: 100,
      maxAccuracyMeters: 30,
      maxLocationAgeSeconds: 60,
      maxFutureSkewSeconds: 10,
      mode: 'required',
    },
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await cmd(f.admin, 'fence.publish', {
    id: fence.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const key = randomUUID(),
    input = [
      event(f, 'clock_in', at('09:00'), key),
      event(f, 'clock_out', at('17:00'), key),
    ],
    r = await sync(f, input);
  assert.ok(r.items.every((x) => x.disposition === 'review_required'));
  const before = await db()
    .select()
    .from(hrAttendanceEvent)
    .where(eq(hrAttendanceEvent.personId, f.person.id));
  const corr = await correction(
    f,
    r.items.map((x) => ({
      kind: 'accept_evidence',
      eventId: x.eventId,
      outcomeVersion: 1,
    }))
  );
  await assert.rejects(
    cmd(f.worker, 'correction.review', {
      id: corr.id,
      version: 1,
      decision: 'approved',
      reason: 'Self',
      idempotencyKey: randomUUID(),
    }),
    /own/
  );
  await approve(f, corr.id);
  assert.deepEqual(
    await db()
      .select()
      .from(hrAttendanceEvent)
      .where(eq(hrAttendanceEvent.personId, f.person.id)),
    before
  );
  const detail: any = await get(f.worker, {
    view: 'event',
    id: r.items[0].eventId,
  });
  assert.equal(detail.location.identityVerified, false);
  assert.ok(detail.location.flags.includes('location_not_requested'));
  assert.equal(detail.effective.correctionId, corr.id);
});
test('real calculation save and explicit draft creation preserve minutes and reject employee writes', async () => {
  const f = await fixture();
  await schedule(f);
  await complete(f, true);
  const calc = (await cmd(
    f.admin,
    'calculation.preview',
    calcInput(f)
  )) as AttendanceCalculation;
  assert.equal(calc.status, 'ready', JSON.stringify(calc.blockers));
  assert.equal(calc.netObservedMinutes, 420);
  assert.equal(calc.elapsedMinutes, 420);
  assert.equal(calc.buckets!.normalMinutes, 420);
  await assert.rejects(
    cmd(f.worker, 'calculation.save', {
      ...calcInput(f),
      expectedFingerprint: calc.sourceFingerprint,
      idempotencyKey: randomUUID(),
    }),
    /Permission denied/
  );
  const saved = (await cmd(f.admin, 'calculation.save', {
    ...calcInput(f),
    expectedFingerprint: calc.sourceFingerprint,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const draft = (await cmd(f.admin, 'drafts.create', {
    calculationId: saved.id,
    expectedFingerprint: calc.sourceFingerprint,
    idempotencyKey: randomUUID(),
  })) as { ids: string[] };
  assert.equal(draft.ids.length, 1);
  const [time] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, draft.ids[0]));
  assert.equal(time.normalMinutes, 420);
  assert.equal(time.breakMinutes, 60);
  assert.equal(time.status, 'draft');
});
test('correction invalidates derived draft and same interval can generate a new version with changed breaks', async () => {
  const f = await fixture();
  await schedule(f);
  const first = await complete(f, true);
  const preview = async () =>
    cmd(
      f.admin,
      'calculation.preview',
      calcInput(f)
    ) as Promise<AttendanceCalculation>;
  const make = async (c: AttendanceCalculation) => {
    const saved = (await cmd(f.admin, 'calculation.save', {
      ...calcInput(f),
      expectedFingerprint: c.sourceFingerprint,
      idempotencyKey: randomUUID(),
    })) as { id: string };
    return cmd(f.admin, 'drafts.create', {
      calculationId: saved.id,
      expectedFingerprint: c.sourceFingerprint,
      idempotencyKey: randomUUID(),
    }) as Promise<{ ids: string[] }>;
  };
  const initial = await make(await preview());
  const end = first.result.items[2];
  const change = await correction(f, [
    {
      kind: 'replace_event',
      eventId: end.eventId,
      outcomeVersion: 1,
      eventKind: 'break_end',
      siteId: f.site.id,
      occurredAt: at('12:30'),
    },
  ]);
  await approve(f, change.id);
  const [old] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, initial.ids[0]));
  assert.equal(old.status, 'void');
  const calc = await preview();
  assert.equal(calc.netObservedMinutes, 450);
  const next = await make(calc);
  assert.notEqual(next.ids[0], initial.ids[0]);
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceTimesheetLink)
        .where(eq(hrAttendanceTimesheetLink.personId, f.person.id))
    ).length,
    2
  );
});
test('submitted downstream time blocks correction approval and leaves immutable raw evidence', async () => {
  const f = await fixture(),
    c = await complete(f);
  const change = await correction(f, [
    {
      kind: 'replace_event',
      eventId: c.result.items[1].eventId,
      outcomeVersion: 1,
      eventKind: 'clock_out',
      siteId: f.site.id,
      occurredAt: at('16:00'),
    },
  ]);
  await db().insert(hrTimesheet).values({
    id: randomUUID(),
    companyId: f.c.id,
    personId: f.person.id,
    siteId: f.site.id,
    date: day,
    normalMinutes: 480,
    otMinutes: 0,
    breakMinutes: 0,
    status: 'submitted',
    source: 'manual',
    createdBy: f.ids.admin,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await assert.rejects(approve(f, change.id), /submitted or approved/);
  const [out] = await db()
    .select()
    .from(hrAttendanceEventOutcome)
    .where(eq(hrAttendanceEventOutcome.eventId, c.result.items[1].eventId!));
  assert.equal(out.effectiveAt, at('17:00'));
  assert.equal(out.version, 1);
});
test('source CAS rejects a prepared write after an independent raw event committed', async () => {
  const f = await fixture(),
    key = randomUUID(),
    old = await prepareAttendanceEvents(
      f.worker,
      [event(f, 'clock_in', at('09:00'), key)],
      'offline_manual'
    );
  await sync(f, [
    event(f, 'clock_in', at('18:00'), randomUUID()),
    event(f, 'clock_out', at('19:00'), randomUUID()),
  ]);
  await assert.rejects(atomic(old.steps), /changed|constraint/i);
});
test('historical face projection preserves 22 punches, cross-midnight grouping and idempotent import', async () => {
  const f = await fixture();
  for (let i = 0; i < 11; i++) {
    const clock = randomUUID(),
      start = at('22:00', addDay(day, -i - 1)),
      end = start + 8 * 3600000;
    await db().insert(hrClockSession).values({
      id: clock,
      companyId: f.c.id,
      personId: f.person.id,
      userId: f.ids.worker,
      siteId: f.site.id,
      startedAt: start,
      endedAt: end,
      status: 'closed',
    });
    for (const [action, time] of [
      ['clock_in', start],
      ['clock_out', end],
    ] as const) {
      const sid = randomUUID();
      await db()
        .insert(hrFaceSession)
        .values({
          id: sid,
          companyId: f.c.id,
          personId: f.person.id,
          userId: f.ids.worker,
          purpose: action,
          siteId: f.site.id,
          status: 'completed',
          createdAt: time,
          expiresAt: time + 1,
        });
      await db().insert(hrFacePunch).values({
        id: randomUUID(),
        companyId: f.c.id,
        personId: f.person.id,
        userId: f.ids.worker,
        siteId: f.site.id,
        clockSessionId: clock,
        verificationSessionId: sid,
        action,
        occurredAt: time,
        score: 0.9,
        livenessStatus: 'not_available',
        modelVersion: 'synthetic',
      });
    }
  }
  const first = await daySource(f.worker, f.person.id, addDay(day, -1));
  assert.equal(first.rows.length, 2);
  assert.equal(
    first.rows[1].event.businessDate,
    first.rows[0].event.businessDate
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceEvent)
        .where(eq(hrAttendanceEvent.personId, f.person.id))
    ).length,
    22
  );
  await daySource(f.worker, f.person.id, addDay(day, -1));
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceEvent)
        .where(eq(hrAttendanceEvent.personId, f.person.id))
    ).length,
    22
  );
});
test('placeholder cancellation preserves original state once raw evidence exists', async () => {
  const f = await fixture(),
    p = (await cmd(f.admin, 'placeholder.create', {
      personId: f.person.id,
      businessDate: day,
      reason: 'Expected work missing',
      idempotencyKey: randomUUID(),
    })) as { id: string };
  await complete(f);
  await assert.rejects(
    cmd(f.admin, 'placeholder.cancel', {
      id: p.id,
      version: 1,
      reason: 'Do not delete evidence',
      idempotencyKey: randomUUID(),
    }),
    /Raw attendance/
  );
});

test('event attachment scope covers a missing middle day and atomically detects later source collection changes', async () => {
  const f = await fixture(),
    key = randomUUID(),
    firstDay = addDay(day, -2),
    lastDay = day;
  const result = await sync(f, [
    event(f, 'clock_in', at('22:00', firstDay), key),
    event(f, 'clock_out', at('06:00', lastDay), key),
  ]);
  assert.ok(result.items.every((i) => i.disposition === 'accepted'));
  const attachment = {
    id: randomUUID(),
    companyId: f.c.id,
    personId: f.person.id,
    businessDate: firstDay,
    uploadedBy: f.ids.worker,
    clientUploadId: randomUUID(),
    purpose: 'event_photo',
    filename: 'synthetic.png',
    mime: 'image/png',
    size: 10,
    sha256: 'synthetic',
    storageKey: randomUUID(),
    eventId: result.items[1].eventId!,
    correctionId: null,
    version: 1,
    createdAt: Date.now(),
  };
  const guards = await attendanceAttachmentScope(f.foreman, attachment);
  await atomic(() => guards);
  await db()
    .update(hrAssignment)
    .set({ endOn: firstDay })
    .where(
      and(
        eq(hrAssignment.companyId, f.c.id),
        eq(hrAssignment.personId, f.person.id)
      )
    );
  await coreCommand(f.admin, 'assignment.save', {
    personId: f.person.id,
    siteId: f.site.id,
    foremanUserId: f.ids.foreman,
    startOn: lastDay,
    endOn: lastDay,
  });
  await assert.rejects(
    attendanceAttachmentScope(f.foreman, attachment),
    /scope/
  );
  await assert.rejects(
    atomic(() => guards),
    /scope|constraint/i
  );
  await attendanceAttachmentScope(f.worker, attachment);
  await attendanceAttachmentScope(f.admin, attachment);
});

test('next-day attendance preserves a prior-day calculation and pending correction while current stream CAS stays strict', async () => {
  const f = await fixture(),
    firstDay = addDay(day, -1),
    session = randomUUID();
  await schedule(f, firstDay);
  const first = await sync(f, [
    event(f, 'clock_in', at('09:00', firstDay), session),
    event(f, 'clock_out', at('17:00', firstDay), session),
  ]);
  assert.ok(first.items.every((i) => i.disposition === 'accepted'));
  const input = { ...calcInput(f), businessDate: firstDay },
    calc = (await cmd(
      f.admin,
      'calculation.preview',
      input
    )) as AttendanceCalculation,
    saved = (await cmd(f.admin, 'calculation.save', {
      ...input,
      expectedFingerprint: calc.sourceFingerprint,
      idempotencyKey: randomUUID(),
    })) as { id: string },
    before = await daySource(f.admin, f.person.id, firstDay),
    change = (await cmd(f.worker, 'correction.submit', {
      personId: f.person.id,
      businessDate: firstDay,
      sourceFingerprint: before.fingerprint,
      operations: [
        {
          kind: 'replace_event',
          eventId: first.items[1].eventId,
          outcomeVersion: 1,
          eventKind: 'clock_out',
          siteId: f.site.id,
          occurredAt: at('16:00', firstDay),
        },
      ],
      reason: 'Prior-day correction while next day remains independent',
      attachmentIds: [],
      idempotencyKey: randomUUID(),
    })) as { id: string };
  const oldGuard = streamGuard(f.admin, f.person.id, before.revision);
  await complete(f);
  const after = await daySource(f.admin, f.person.id, firstDay);
  assert.ok(after.revision > before.revision);
  assert.equal(after.fingerprint, before.fingerprint);
  await assert.rejects(
    atomic(() => [oldGuard]),
    /changed|constraint/i
  );
  const pending = (await get(f.admin, {
    view: 'correction',
    id: change.id,
  })) as any;
  assert.equal(pending.canReview, true);
  assert.deepEqual(pending.blockedReasonCodes, []);
  const historical = (await get(f.admin, {
    view: 'calculation',
    id: saved.id,
  })) as AttendanceCalculation;
  assert.equal(historical.netObservedMinutes, 480);
  assert.equal(historical.canCreateDrafts, true);
  assert.equal(historical.sourceCurrent, true);
  const monthBefore = (await get(f.admin, {
    view: 'days',
    personId: f.person.id,
    month: firstDay.slice(0, 7),
  })) as any;
  assert.equal(
    monthBefore.days.find((d: any) => d.businessDate === firstDay)
      .latestCalculationId,
    saved.id
  );
  await approve(f, change.id);
  assert.notEqual(
    (await daySource(f.admin, f.person.id, firstDay)).fingerprint,
    before.fingerprint
  );
  const staleHistory = (await get(f.admin, {
    view: 'calculation',
    id: saved.id,
  })) as AttendanceCalculation;
  assert.equal(staleHistory.netObservedMinutes, 480);
  assert.equal(staleHistory.canCreateDrafts, false);
  assert.equal(staleHistory.sourceCurrent, false);
  const monthAfter = (await get(f.admin, {
    view: 'days',
    personId: f.person.id,
    month: firstDay.slice(0, 7),
  })) as any;
  const changedDay = monthAfter.days.find(
    (d: any) => d.businessDate === firstDay
  );
  assert.equal(changedDay.latestCalculationId, saved.id);
  assert.equal(changedDay.actualMinutes, 420);
});

test('same-day new evidence still invalidates pending correction and preserves immutable calculation history', async () => {
  const f = await fixture();
  await schedule(f);
  const initial = await complete(f),
    input = calcInput(f),
    calc = (await cmd(
      f.admin,
      'calculation.preview',
      input
    )) as AttendanceCalculation,
    saved = (await cmd(f.admin, 'calculation.save', {
      ...input,
      expectedFingerprint: calc.sourceFingerprint,
      idempotencyKey: randomUUID(),
    })) as { id: string },
    pending = await correction(f, [
      {
        kind: 'replace_event',
        eventId: initial.result.items[1].eventId,
        outcomeVersion: 1,
        eventKind: 'clock_out',
        siteId: f.site.id,
        occurredAt: at('16:00'),
      },
    ]),
    before = await daySource(f.admin, f.person.id, day),
    key = randomUUID();
  await sync(f, [
    event(f, 'clock_in', at('18:00'), key),
    event(f, 'clock_out', at('19:00'), key),
  ]);
  assert.notEqual(
    (await daySource(f.admin, f.person.id, day)).fingerprint,
    before.fingerprint
  );
  const detail = (await get(f.admin, {
    view: 'correction',
    id: pending.id,
  })) as any;
  assert.equal(detail.canReview, false);
  assert.deepEqual(detail.blockedReasonCodes, ['source_changed']);
  await assert.rejects(approve(f, pending.id), /source changed/);
  const month = (await get(f.admin, {
    view: 'days',
    personId: f.person.id,
    month: day.slice(0, 7),
  })) as any;
  assert.equal(
    month.days.find((d: any) => d.businessDate === day).latestCalculationId,
    saved.id
  );
  assert.equal(
    (
      (await get(f.admin, {
        view: 'calculation',
        id: saved.id,
      })) as AttendanceCalculation
    ).canCreateDrafts,
    false
  );
});

test('placeholder creation and withdrawal change only their own day business fingerprint', async () => {
  const f = await fixture(),
    ownBefore = await daySource(f.admin, f.person.id, day),
    otherBefore = await daySource(f.admin, f.person.id, addDay(day, -1)),
    placeholder = (await cmd(f.admin, 'placeholder.create', {
      personId: f.person.id,
      businessDate: day,
      reason: 'Missing evidence to review',
      idempotencyKey: randomUUID(),
    })) as { id: string },
    ownCreated = await daySource(f.admin, f.person.id, day);
  assert.notEqual(ownCreated.fingerprint, ownBefore.fingerprint);
  assert.equal(
    (await daySource(f.admin, f.person.id, addDay(day, -1))).fingerprint,
    otherBefore.fingerprint
  );
  const pending = await correction(f, [
    { kind: 'confirm_not_worked', businessDate: day },
  ]);
  await cmd(f.admin, 'placeholder.cancel', {
    id: placeholder.id,
    version: 1,
    reason: 'Withdraw the unresolved placeholder',
    idempotencyKey: randomUUID(),
  });
  assert.notEqual(
    (await daySource(f.admin, f.person.id, day)).fingerprint,
    ownCreated.fingerprint
  );
  assert.equal(
    (await daySource(f.admin, f.person.id, addDay(day, -1))).fingerprint,
    otherBefore.fingerprint
  );
  await assert.rejects(approve(f, pending.id), /source changed/);
});

test('pre-upgrade pending correction hashes tolerate another day but not a later same-day state change', async () => {
  const f = await fixture(),
    initial = await complete(f),
    source = await daySource(f.admin, f.person.id, day),
    pending = await correction(f, [
      {
        kind: 'replace_event',
        eventId: initial.result.items[1].eventId,
        outcomeVersion: 1,
        eventKind: 'clock_out',
        siteId: f.site.id,
        occurredAt: at('16:00'),
      },
    ]);
  // Emulate the persisted fingerprint from the first M2-B build; raw evidence is untouched.
  await db()
    .update(hrAttendanceCorrection)
    .set({
      sourceFingerprint: fingerprint({
        personId: f.person.id,
        businessDate: day,
        revision: source.revision,
        events: source.rows
          .map((r) => ({ id: r.event.id, version: r.outcome.version }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      }),
    })
    .where(eq(hrAttendanceCorrection.id, pending.id));
  const key = randomUUID(),
    older = addDay(day, -1);
  await sync(f, [
    event(f, 'clock_in', at('09:00', older), key),
    event(f, 'clock_out', at('17:00', older), key),
  ]);
  assert.equal(
    ((await get(f.admin, { view: 'correction', id: pending.id })) as any)
      .canReview,
    true
  );
  await approve(f, pending.id);

  const empty = await fixture();
  const oldPlaceholder = (await cmd(empty.admin, 'placeholder.create', {
    personId: empty.person.id,
    businessDate: day,
    reason: 'Existing legacy placeholder',
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const before = await daySource(empty.admin, empty.person.id, day),
    emptyPending = await correction(empty, [
      { kind: 'confirm_not_worked', businessDate: day },
    ]);
  await db()
    .update(hrAttendanceCorrection)
    .set({
      sourceFingerprint: fingerprint({
        personId: empty.person.id,
        businessDate: day,
        revision: before.revision,
        events: [],
      }),
    })
    .where(eq(hrAttendanceCorrection.id, emptyPending.id));
  await cmd(empty.admin, 'placeholder.cancel', {
    id: oldPlaceholder.id,
    version: 1,
    reason: 'Later same-day withdrawal',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(approve(empty, emptyPending.id), /source changed/);
  // Restoring a display state is not restoring its historical revision.
  await db()
    .update(hrAttendanceDay)
    .set({
      status: 'placeholder',
      version: 3,
      updatedAt: Date.now(),
    })
    .where(
      and(
        eq(hrAttendanceDay.companyId, empty.c.id),
        eq(hrAttendanceDay.personId, empty.person.id)
      )
    );
  await assert.rejects(approve(empty, emptyPending.id), /source changed/);
});

test('calculation timesheet dependencies cover actual dates only, including the next date for overnight work', async () => {
  for (const overnight of [false, true]) {
    const f = await fixture(),
      firstDay = addDay(day, -1),
      key = randomUUID();
    await schedule(f, firstDay, overnight);
    const recorded = await sync(f, [
      event(f, 'clock_in', at(overnight ? '22:00' : '09:00', firstDay), key),
      event(
        f,
        'clock_out',
        at(overnight ? '06:00' : '17:00', overnight ? day : firstDay),
        key
      ),
    ]);
    assert.ok(recorded.items.every((i) => i.disposition === 'accepted'));
    const input = { ...calcInput(f), businessDate: firstDay },
      before = (await cmd(
        f.admin,
        'calculation.preview',
        input
      )) as AttendanceCalculation,
      saved = (await cmd(f.admin, 'calculation.save', {
        ...input,
        expectedFingerprint: before.sourceFingerprint,
        idempotencyKey: randomUUID(),
      })) as { id: string };
    await timeCommands(f.admin, 'time.save', {
      personId: f.person.id,
      siteId: f.site.id,
      date: day,
      startTime: '07:00',
      endTime: '08:00',
      normalMinutes: 60,
      otMinutes: 0,
      breakMinutes: 0,
      idempotencyKey: randomUUID(),
    });
    const after = (await cmd(
        f.admin,
        'calculation.preview',
        input
      )) as AttendanceCalculation,
      history = (await get(f.admin, {
        view: 'calculation',
        id: saved.id,
      })) as AttendanceCalculation;
    assert.equal(
      after.attendanceSourceFingerprint,
      before.attendanceSourceFingerprint
    );
    assert.equal(
      after.sourceFingerprint === before.sourceFingerprint,
      !overnight
    );
    assert.equal(history.canCreateDrafts, !overnight);
    assert.equal(history.sourceCurrent, !overnight);
    assert.equal(after.existingTimesheets.length, overnight ? 1 : 0);
  }
});

test('overnight attendance becomes date-split reviewed timesheets without double-counting a midnight break', async () => {
  const f = await fixture();
  const first = addDay(day, -1);
  const key = randomUUID();
  await schedule(f, first, true);
  const recorded = await sync(f, [
    event(f, 'clock_in', at('22:00', first), key),
    event(f, 'break_start', at('23:30', first), key),
    event(f, 'break_end', at('00:30', day), key),
    event(f, 'clock_out', at('06:00', day), key),
  ]);
  assert.ok(
    recorded.items.every((item) => item.disposition === 'accepted'),
    JSON.stringify(recorded)
  );
  const input = { ...calcInput(f), businessDate: first };
  const preview = (await cmd(
    f.foreman,
    'calculation.preview',
    input
  )) as AttendanceCalculation;
  assert.equal(preview.status, 'ready', JSON.stringify(preview.blockers));
  assert.equal(preview.netObservedMinutes, 420);
  assert.equal(preview.buckets?.normalMinutes, 420);
  await assert.rejects(
    cmd(f.foreman, 'calculation.save', {
      ...input,
      expectedFingerprint: preview.sourceFingerprint,
      idempotencyKey: randomUUID(),
    }),
    /Permission denied/
  );
  const saved = (await cmd(f.admin, 'calculation.save', {
    ...input,
    expectedFingerprint: preview.sourceFingerprint,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const made = (await cmd(f.foreman, 'drafts.create', {
    calculationId: saved.id,
    expectedFingerprint: preview.sourceFingerprint,
    idempotencyKey: randomUUID(),
  })) as { ids: string[] };
  assert.equal(made.ids.length, 2);
  const rows = await Promise.all(
    made.ids.map(async (id) => {
      const [row] = await db()
        .select()
        .from(hrTimesheet)
        .where(eq(hrTimesheet.id, id));
      return row!;
    })
  );
  rows.sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(
    rows.map((r) => [
      r.date,
      r.startTime,
      r.endTime,
      r.normalMinutes,
      r.breakMinutes,
      r.status,
    ]),
    [
      [first, '22:00', '24:00', 90, 30, 'draft'],
      [day, '00:00', '06:00', 330, 30, 'draft'],
    ]
  );
  for (const row of rows) {
    await assert.rejects(
      timeCommands(f.worker, 'time.submit', {
        id: row.id,
        version: 1,
        idempotencyKey: randomUUID(),
      }),
      /Permission denied/
    );
    await timeCommands(f.foreman, 'time.submit', {
      id: row.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    await assert.rejects(
      timeCommands(f.worker, 'time.approve', {
        id: row.id,
        version: 2,
        idempotencyKey: randomUUID(),
      }),
      /Permission denied/
    );
    await timeCommands(f.admin, 'time.approve', {
      id: row.id,
      version: 2,
      idempotencyKey: randomUUID(),
    });
    const [approved] = await db()
      .select()
      .from(hrTimesheet)
      .where(eq(hrTimesheet.id, row.id));
    assert.equal(approved?.status, 'approved');
    assert.equal(approved?.reviewedBy, f.ids.admin);
    assert.equal(approved?.normalMinutes, row.normalMinutes);
  }
  const { payrollSettlementCommand: payroll } =
    await import('../src/modules/hr/payroll-settlement');
  await coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic employer',
    startOn: first,
    endOn: day,
    status: 'ended',
  });
  const definition = { ...monthlyPayrollPolicy(), effectiveFrom: '2000-01-01' };
  const policy = (await payroll(f.admin, 'policy.save', {
    personId: f.person.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  await payroll(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  for (const period of new Set([first.slice(0, 7), day.slice(0, 7)])) {
    const payPreview = (await payroll(f.admin, 'preview', {
      intent: {
        personId: f.person.id,
        period,
        timeSelection: 'all_approved_in_period',
        quantityStatementIds: [],
        absenceDays: [],
        manualLines: [],
        employeeNote: '',
        managementNote: '',
      },
    })) as import('../src/config/hr/payroll-settlement').PayrollSettlementPreview;
    assert.equal(payPreview.status, 'ready', JSON.stringify(payPreview.issues));
    const matching = rows.filter((row) => row.date.startsWith(period));
    for (const row of matching) {
      const source = payPreview.sources.items.find(
        (item) => item.reference.id === row.id
      );
      assert.ok(source, `approved time ${row.date} missing from ${period}`);
      assert.equal(source.canonicalMinutes?.normal, row.normalMinutes);
    }
    for (const row of rows.filter((row) => !row.date.startsWith(period)))
      assert.ok(
        !payPreview.sources.items.some((item) => item.reference.id === row.id)
      );
  }
});

test('pre-upgrade calculation remains readable with its original hashes and requires a new calculation before draft creation', async () => {
  const f = await fixture();
  await schedule(f);
  await complete(f);
  const input = calcInput(f),
    prepared = await prepareCalculation(f.admin, input),
    saved = (await cmd(f.admin, 'calculation.save', {
      ...input,
      expectedFingerprint: prepared.result.sourceFingerprint,
      idempotencyKey: randomUUID(),
    })) as { id: string },
    legacyAttendance = fingerprint({
      personId: f.person.id,
      businessDate: day,
      revision: prepared.source.revision,
      events: prepared.source.rows
        .map((r) => ({ id: r.event.id, version: r.outcome.version }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    }),
    legacyCalculation = fingerprint({
      attendance: legacyAttendance,
      schedule: prepared.p.preview.fingerprint,
      bridge: prepared.bridge,
      early: false,
      late: false,
      timesheets: prepared.timesheets.map((t) => ({
        id: t.id,
        version: t.version,
      })),
    });
  const { sourceCurrent, ...oldResult } = prepared.result;
  const original = {
    fingerprint: legacyCalculation,
    sourceJson: JSON.stringify({
      input,
      attendanceFingerprint: legacyAttendance,
      calculationFingerprint: legacyCalculation,
    }),
    resultJson: JSON.stringify({
      ...oldResult,
      id: saved.id,
      sourceFingerprint: legacyCalculation,
      attendanceSourceFingerprint: legacyAttendance,
      canSave: false,
      canCreateDrafts: true,
    }),
  };
  await db()
    .update(hrAttendanceCalculation)
    .set(original)
    .where(eq(hrAttendanceCalculation.id, saved.id));
  const detail = (await get(f.admin, {
    view: 'calculation',
    id: saved.id,
  })) as AttendanceCalculation;
  assert.equal(detail.sourceFingerprint, legacyCalculation);
  assert.equal(detail.netObservedMinutes, 480);
  assert.equal(detail.sourceCurrent, false);
  assert.equal(detail.canCreateDrafts, false);
  const month = (await get(f.admin, {
    view: 'days',
    personId: f.person.id,
    month: day.slice(0, 7),
  })) as any;
  assert.equal(
    month.days.find((d: any) => d.businessDate === day).latestCalculationId,
    saved.id
  );
  const [readback] = await db()
    .select()
    .from(hrAttendanceCalculation)
    .where(eq(hrAttendanceCalculation.id, saved.id));
  assert.equal(readback.fingerprint, original.fingerprint);
  assert.equal(readback.sourceJson, original.sourceJson);
  assert.equal(readback.resultJson, original.resultJson);
});

test('work-limit exception covers the complete attendance derivation while original events remain intact', async () => {
  const f = await fixture();
  await schedule(f);
  await configureLimit(f, 'block');
  const raw = await complete(f, true);
  const calc = (await cmd(
      f.admin,
      'calculation.preview',
      calcInput(f)
    )) as AttendanceCalculation,
    saved = (await cmd(f.admin, 'calculation.save', {
      ...calcInput(f),
      expectedFingerprint: calc.sourceFingerprint,
      idempotencyKey: randomUUID(),
    })) as { id: string },
    operation = {
      action: 'attendance.drafts.create',
      data: {
        calculationId: saved.id,
        expectedFingerprint: calc.sourceFingerprint,
      },
    };
  await assert.rejects(
    cmd(f.admin, 'drafts.create', {
      ...operation.data,
      idempotencyKey: randomUUID(),
    }),
    /work limits would be exceeded/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimesheet)
        .where(eq(hrTimesheet.personId, f.person.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceTimesheetLink)
        .where(eq(hrAttendanceTimesheetLink.personId, f.person.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceEvent)
        .where(eq(hrAttendanceEvent.personId, f.person.id))
    ).length,
    raw.events.length
  );
  const evaluation = await limit(f.admin, 'evaluation.create', { operation }),
    detail = (await getWorkLimits(f.admin, {
      view: 'evaluation',
      id: evaluation.id,
    })) as WorkLimitEvaluation;
  assert.equal(detail.status, 'blocked');
  assert.equal(detail.assessments[0].proposedMinutes, 420);
  assert.equal(detail.assessments[0].overByMinutes, 20);
  assert.equal(detail.sourceCurrent, true);
  const exception = await limit(f.admin, 'exception.request', {
    evaluationId: evaluation.id,
    reason: 'Synthetic complete-unit approval',
  });
  await assert.rejects(
    limit(f.admin, 'exception.review', {
      ...exception,
      decision: 'approved',
      reason: 'Self review must fail',
    }),
    /own/
  );
  const reviewer = await independentLimitReviewer(f);
  await limit(reviewer, 'exception.review', {
    ...exception,
    decision: 'approved',
    reason: 'Checked the complete attendance source',
  });
  const input = {
      ...operation.data,
      workLimitAuthorization: {
        evaluationId: evaluation.id,
        exceptionId: exception.id,
      },
      idempotencyKey: randomUUID(),
    },
    made = (await cmd(f.admin, 'drafts.create', input)) as {
      id: string;
      ids: string[];
    };
  assert.deepEqual(
    made.ids,
    detail.targets.map((t) => t.timesheetId)
  );
  assert.deepEqual(await cmd(f.admin, 'drafts.create', input), made);
  const completed = (await getWorkLimits(f.admin, {
    view: 'exception',
    id: exception.id,
  })) as WorkLimitException;
  assert.equal(completed.status, 'consumed');
  assert.equal(completed.canExecute, false);
  assert.equal(completed.authorization, null);
  const [revision] = await db()
    .select()
    .from(hrWorkLimitDayRevision)
    .where(
      and(
        eq(hrWorkLimitDayRevision.companyId, f.c.id),
        eq(hrWorkLimitDayRevision.personId, f.person.id),
        eq(hrWorkLimitDayRevision.date, day)
      )
    );
  assert.equal(revision.revision, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceEvent)
        .where(eq(hrAttendanceEvent.personId, f.person.id))
    ).length,
    raw.events.length
  );

  // A pending exception for an edit must become stale when source correction voids its draft.
  const [time] = await db()
      .select()
      .from(hrTimesheet)
      .where(eq(hrTimesheet.id, made.ids[0])),
    edit = await limit(f.admin, 'evaluation.create', {
      operation: {
        action: 'time.save',
        data: {
          id: time.id,
          version: time.version,
          personId: f.person.id,
          siteId: f.site.id,
          date: day,
          startTime: '09:00',
          endTime: '18:00',
          breakMinutes: 60,
          normalMinutes: 420,
          otMinutes: 60,
          remark: 'Synthetic pending change',
        },
      },
    }),
    pending = await limit(f.admin, 'exception.request', {
      evaluationId: edit.id,
      reason: 'Synthetic edit to be invalidated',
    }),
    corrected = await correction(f, [
      {
        kind: 'replace_event',
        eventId: raw.result.items[2].eventId,
        outcomeVersion: 1,
        eventKind: 'break_end',
        siteId: f.site.id,
        occurredAt: at('12:30'),
      },
    ]);
  await approve(f, corrected.id);
  const [voided] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, time.id));
  assert.equal(voided.status, 'void');
  const [nextRevision] = await db()
    .select()
    .from(hrWorkLimitDayRevision)
    .where(
      and(
        eq(hrWorkLimitDayRevision.companyId, f.c.id),
        eq(hrWorkLimitDayRevision.personId, f.person.id),
        eq(hrWorkLimitDayRevision.date, day)
      )
    );
  assert.equal(nextRevision.revision, 2);
  const invalid = (await getWorkLimits(f.admin, {
    view: 'exception',
    id: pending.id,
  })) as WorkLimitException;
  assert.equal(invalid.sourceCurrent, false);
  assert.equal(invalid.canExecute, false);
  await assert.rejects(
    limit(reviewer, 'exception.review', {
      ...pending,
      decision: 'approved',
      reason: 'Stale source must fail',
    }),
    /changed/
  );
});

test('work-limit warning is returned from the committed attendance snapshot and stays fixed on replay', async () => {
  const f = await fixture();
  await schedule(f);
  await configureLimit(f, 'warn');
  await complete(f, true);
  const calc = (await cmd(
      f.admin,
      'calculation.preview',
      calcInput(f)
    )) as AttendanceCalculation,
    saved = (await cmd(f.admin, 'calculation.save', {
      ...calcInput(f),
      expectedFingerprint: calc.sourceFingerprint,
      idempotencyKey: randomUUID(),
    })) as { id: string },
    data = {
      calculationId: saved.id,
      expectedFingerprint: calc.sourceFingerprint,
      idempotencyKey: randomUUID(),
    },
    result = (await cmd(f.admin, 'drafts.create', data)) as {
      ids: string[];
      workLimitWarnings: WorkLimitWarning[];
    };
  assert.equal(result.ids.length, 1);
  assert.equal(result.workLimitWarnings.length, 1);
  assert.equal(result.workLimitWarnings[0].previousMinutes, 0);
  assert.equal(result.workLimitWarnings[0].proposedMinutes, 420);
  assert.equal(result.workLimitWarnings[0].overByMinutes, 20);
  await timeCommands(f.admin, 'time.save', {
    personId: f.person.id,
    siteId: f.site.id,
    date: day,
    startTime: '17:00',
    endTime: '18:00',
    normalMinutes: 60,
    otMinutes: 0,
    breakMinutes: 0,
    remark: 'Later independent canonical time',
    idempotencyKey: randomUUID(),
  });
  assert.deepEqual(await cmd(f.admin, 'drafts.create', data), result);
});

test('site list without an id keeps the active and person scope filters', async () => {
  const f = await fixture(),
    stale = await coreCommand(f.admin, 'site.save', { name: 'Closed site' });
  await db()
    .update(hrSite)
    .set({ status: 'inactive' })
    .where(eq(hrSite.id, stale.id));
  await sync(f, [event(f, 'clock_in', at('09:00', today), randomUUID())]);
  const listed = (await get(f.worker, {
    view: 'sites',
    businessDate: today,
  })) as { items: Array<{ id: string }> };
  assert.ok(listed.items.some((s) => s.id === f.site.id));
  assert.ok(
    !listed.items.some((s) => s.id === stale.id),
    'an id-less list must not inherit the open-clock exception'
  );
  // The open-clock exception still applies to the exact site of the open clock.
  await db()
    .update(hrSite)
    .set({ status: 'inactive' })
    .where(eq(hrSite.id, f.site.id));
  const closing = (await get(f.worker, {
    view: 'sites',
    businessDate: today,
    id: f.site.id,
  })) as { items: Array<{ id: string }> };
  assert.deepEqual(
    closing.items.map((s) => s.id),
    [f.site.id]
  );
  await assert.rejects(
    get(f.foreman, {
      view: 'sites',
      businessDate: today,
      personId: f.other.id,
    }),
    /denied|not available|403/i
  );
});

test('a held session longer than the maximum can be corrected by excluding the stray clock-out', async () => {
  const f = await fixture(),
    d0 = addDay(day, -2),
    key = randomUUID(),
    start = at('08:00', d0);
  await sync(f, [event(f, 'clock_in', start, key)]);
  const late = await sync(f, [
    event(f, 'clock_out', start + 40 * 3600000, key),
  ]);
  const source = await daySource(f.worker, f.person.id, d0);
  assert.equal(source.rows.length, 2, JSON.stringify(late));
  const stray = source.rows.find((r) => r.event.kind === 'clock_out')!,
    clockIn = source.rows.find((r) => r.event.kind === 'clock_in')!;
  const submit = (operations: unknown[]) =>
    cmd(f.worker, 'correction.submit', {
      personId: f.person.id,
      businessDate: d0,
      sourceFingerprint: source.fingerprint,
      operations,
      reason: 'Forgot to clock out',
      attachmentIds: [],
      idempotencyKey: randomUUID(),
    }) as Promise<{ id: string }>;
  // Keeping the stray clock-out still leaves a session above the maximum.
  await assert.rejects(
    submit([
      {
        kind: 'add_event',
        clientRef: randomUUID(),
        sessionKey: key,
        eventKind: 'break_start',
        siteId: f.site.id,
        occurredAt: at('12:00', d0),
      },
    ]),
    /maximum session duration/
  );
  const fixed = await submit([
    {
      kind: 'replace_event',
      eventId: clockIn.event.id,
      outcomeVersion: clockIn.outcome.version,
      eventKind: 'clock_in',
      siteId: f.site.id,
      occurredAt: start,
    },
    {
      kind: 'exclude_event',
      eventId: stray.event.id,
      outcomeVersion: stray.outcome.version,
    },
    {
      kind: 'add_event',
      clientRef: randomUUID(),
      sessionKey: key,
      eventKind: 'clock_out',
      siteId: f.site.id,
      occurredAt: at('17:00', d0),
    },
  ]);
  await cmd(f.admin, 'correction.review', {
    id: fixed.id,
    version: 1,
    decision: 'approved',
    reason: 'Evidence checked',
    idempotencyKey: randomUUID(),
  });
  const after = await daySource(f.admin, f.person.id, d0);
  assert.equal(
    after.rows.find((r) => r.event.id === stray.event.id)?.outcome.excluded,
    true
  );
  const kept = after.rows.filter(
    (r) => !r.outcome.excluded && r.outcome.disposition === 'accepted'
  );
  assert.deepEqual(kept.map((r) => r.outcome.effectiveAt).sort(), [
    start,
    at('17:00', d0),
  ]);
});

test('a withdrawn placeholder can be created again for the same day', async () => {
  const f = await fixture(),
    create = () =>
      cmd(f.admin, 'placeholder.create', {
        personId: f.person.id,
        businessDate: day,
        reason: 'Missing evidence to review',
        idempotencyKey: randomUUID(),
      }) as Promise<{ id: string }>;
  const first = await create();
  await assert.rejects(create(), /already exists/);
  await cmd(f.admin, 'placeholder.cancel', {
    id: first.id,
    version: 1,
    reason: 'Raised by mistake',
    idempotencyKey: randomUUID(),
  });
  const again = await create();
  assert.equal(again.id, first.id);
  const [row] = await db()
    .select()
    .from(hrAttendanceDay)
    .where(eq(hrAttendanceDay.id, first.id));
  assert.equal(row.status, 'placeholder');
  assert.equal(row.version, 3);
  await cmd(f.admin, 'placeholder.cancel', {
    id: first.id,
    version: 3,
    reason: 'Resolved elsewhere',
    idempotencyKey: randomUUID(),
  });
});
