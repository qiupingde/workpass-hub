import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import type { AttendanceEventInput } from '../src/config/hr/attendance';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

// Every identity, site and GPS coordinate below is synthetic test evidence.
// No live employee, production database or real face provider is used.
const dir = await mkdtemp(join(tmpdir(), 'workpass-attendance-site-events-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-attendance-site-events-tests',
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
await copyFile(join(dir, 'test.db'), join(dir, 'before-fixtures.db'));
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const { hrSite, hrAssignment } =
  await import('../src/config/db/hr-core-schema');
const { hrClockSession } = await import('../src/config/db/hr-face-schema');
const { hrAttendanceEvent, hrAttendanceEventOutcome } =
  await import('../src/config/db/hr-attendance-schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { createCompany, coreCommand, getContext, validateAssignment } =
  await import('../src/modules/hr/core');
const { attendanceCommand } = await import('../src/modules/hr/attendance');
const { prepareAttendanceEvents, recordEvent, syncEvents } =
  await import('../src/modules/hr/attendance/events');
const { saveAttendanceSiteAccess } =
  await import('../src/modules/hr/attendance/site-access');
const { dateAt } = await import('../src/modules/hr/attendance/shared');
after(() => cleanupHrTest(dir, db()));

async function fixture() {
  const adminId = randomUUID(),
    workerId = randomUUID();
  for (const id of [adminId, workerId])
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic site events',
        email: `${id}@site-events.example.test`,
      });
  const company = await createCompany(adminId, {
    name: 'Synthetic site events',
  });
  const admin = await getContext(adminId, company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic unassigned employee',
    status: 'active',
  });
  await coreCommand(admin, 'member.save', {
    email: `${workerId}@site-events.example.test`,
    role: 'employee',
    personId: person.id,
  });
  const worker = await getContext(workerId, company.id);
  const site = await coreCommand(admin, 'site.save', {
    name: 'Synthetic site A',
  });
  return { admin, worker, company, person, site, installation: randomUUID() };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
function event(
  f: Fixture,
  kind: AttendanceEventInput['kind'],
  at: number,
  session = randomUUID(),
  extra: Partial<AttendanceEventInput> = {}
): AttendanceEventInput {
  return {
    clientEventId: randomUUID(),
    clientSessionId: session,
    expectedPersonId: f.person.id,
    kind,
    siteId: f.site.id,
    deviceCapturedAt: at,
    device: { installationId: f.installation, platform: 'android' },
    location: { status: 'not_requested' },
    ...extra,
  };
}
async function deny(f: Fixture, version = 0) {
  return saveAttendanceSiteAccess(f.admin, {
    personId: f.person.id,
    mode: 'selected',
    siteIds: [],
    version,
    idempotencyKey: randomUUID(),
  });
}
async function rows(f: Fixture): Promise<
  {
    event: typeof hrAttendanceEvent.$inferSelect;
    outcome: typeof hrAttendanceEventOutcome.$inferSelect;
  }[]
> {
  return db()
    .select({ event: hrAttendanceEvent, outcome: hrAttendanceEventOutcome })
    .from(hrAttendanceEvent)
    .innerJoin(
      hrAttendanceEventOutcome,
      eq(hrAttendanceEventOutcome.eventId, hrAttendanceEvent.id)
    )
    .where(eq(hrAttendanceEvent.personId, f.person.id));
}
async function fence(f: Fixture) {
  const saved = (await attendanceCommand(f.admin, 'fence.save', {
    definition: {
      siteId: f.site.id,
      name: 'Synthetic required fence',
      latitude: 1.3,
      longitude: 103.8,
      radiusMeters: 100,
      maxAccuracyMeters: 20,
      maxLocationAgeSeconds: 30,
      maxFutureSkewSeconds: 5,
      mode: 'required',
    },
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await attendanceCommand(f.admin, 'fence.publish', {
    id: saved.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  return { fenceId: saved.id, fenceVersion: 2 };
}

test('default company access accepts unassigned raw attendance without granting payroll assignment', async () => {
  const f = await fixture(),
    session = randomUUID(),
    now = Date.now();
  const input = [
    event(f, 'clock_in', now - 3_600_000, session),
    event(f, 'clock_out', now - 60_000, session),
  ];
  const result = await syncEvents(f.worker, { events: input });
  assert.ok(
    result.items.every((r) => r.disposition === 'accepted'),
    JSON.stringify(result)
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAssignment)
        .where(eq(hrAssignment.personId, f.person.id))
    ).length,
    0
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
  await assert.rejects(
    validateAssignment(
      f.admin,
      f.person.id,
      f.site.id,
      dateAt(now, 'Asia/Singapore')
    ),
    /site assignment/
  );
  const saved = await rows(f);
  assert.equal(saved.length, 2);
  assert.ok(
    saved.every(
      (r) =>
        JSON.parse(r.event.evidenceJson).payrollRequiresAssignmentReview ===
        true
    )
  );
  assert.ok(
    saved.every(
      (r) =>
        !JSON.parse(r.outcome.reasonCodesJson).includes('assignment_missing')
    )
  );
});

test('explicit empty access retains raw evidence for review and never creates an open clock', async () => {
  const f = await fixture();
  await deny(f);
  const result = await recordEvent(f.worker, event(f, 'clock_in', Date.now()));
  assert.equal(result.receipt.disposition, 'review_required');
  assert.ok(result.receipt.reasonCodes.includes('attendance_site_denied'));
  assert.equal(result.openClock, null);
  assert.equal((await rows(f)).length, 1);
});

test('prepared admissions reject revocation and site-stop races atomically, with no partial raw evidence', async () => {
  for (const mutation of ['revoke', 'stop'] as const) {
    const f = await fixture();
    const plan = await prepareAttendanceEvents(
      f.worker,
      [event(f, 'clock_in', Date.now())],
      'live_manual'
    );
    assert.equal(plan.receipts[0].disposition, 'accepted');
    if (mutation === 'revoke') await deny(f);
    else
      await db()
        .update(hrSite)
        .set({ status: 'inactive' })
        .where(eq(hrSite.id, f.site.id));
    await assert.rejects(atomic(plan.steps), /changed|constraint/i);
    assert.equal((await rows(f)).length, 0);
    assert.equal(
      (
        await db()
          .select()
          .from(hrClockSession)
          .where(eq(hrClockSession.personId, f.person.id))
      ).length,
      0
    );
  }
});

test('denied preparation cannot commit a stale denial after HR grants access', async () => {
  const f = await fixture();
  const restricted = await deny(f);
  const plan = await prepareAttendanceEvents(
    f.worker,
    [event(f, 'clock_in', Date.now())],
    'live_manual'
  );
  assert.equal(plan.receipts[0].disposition, 'review_required');
  await saveAttendanceSiteAccess(f.admin, {
    personId: f.person.id,
    mode: 'company_all',
    siteIds: [],
    version: restricted.version,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(atomic(plan.steps), /changed|constraint/i);
  assert.equal((await rows(f)).length, 0);
});

test('forged sites and employee IDs cannot create cross-tenant or unrelated raw records', async () => {
  const f = await fixture(),
    foreign = await fixture();
  for (const siteId of [foreign.site.id, randomUUID()]) {
    await assert.rejects(
      recordEvent(
        f.worker,
        event(f, 'clock_in', Date.now(), randomUUID(), { siteId })
      ),
      /Site is not available/
    );
  }
  await assert.rejects(
    recordEvent(
      f.worker,
      event(f, 'clock_in', Date.now(), randomUUID(), {
        expectedPersonId: foreign.person.id,
      })
    ),
    /identity changed/
  );
  assert.equal((await rows(f)).length, 0);
  assert.equal((await rows(foreign)).length, 0);
});

test('revocation and stop preserve original-site break ending and clock-out, but block new break starts', async () => {
  const f = await fixture(),
    key = randomUUID(),
    now = Date.now();
  const start = await syncEvents(f.worker, {
    events: [
      event(f, 'clock_in', now - 3_600_000, key),
      event(f, 'break_start', now - 1_800_000, key),
    ],
  });
  assert.ok(start.items.every((r) => r.disposition === 'accepted'));
  assert.equal(start.openClock?.breakState, 'on_break');
  await deny(f);
  await db()
    .update(hrSite)
    .set({ status: 'inactive' })
    .where(eq(hrSite.id, f.site.id));
  const close = await syncEvents(f.worker, {
    events: [
      event(f, 'break_end', now - 900_000, key),
      event(f, 'clock_out', now - 60_000, key),
    ],
  });
  assert.ok(
    close.items.every((r) => r.disposition === 'accepted'),
    JSON.stringify(close)
  );
  assert.equal(close.openClock, null);
  const closingRows = (await rows(f)).filter((r) =>
    ['break_end', 'clock_out'].includes(r.event.kind)
  );
  assert.ok(
    closingRows.every(
      (r) =>
        JSON.parse(r.event.evidenceJson).attendanceAuthorization ===
        'existing_session_close'
    )
  );

  const g = await fixture(),
    session = randomUUID();
  await syncEvents(g.worker, {
    events: [event(g, 'clock_in', now - 3_600_000, session)],
  });
  await deny(g);
  const deniedBreak = await syncEvents(g.worker, {
    events: [event(g, 'break_start', now - 1_800_000, session)],
  });
  assert.equal(deniedBreak.items[0].disposition, 'review_required');
  assert.ok(
    deniedBreak.items[0].reasonCodes.includes('attendance_site_denied')
  );
  const out = await syncEvents(g.worker, {
    events: [event(g, 'clock_out', now - 60_000, session)],
  });
  assert.equal(out.items[0].disposition, 'accepted');
  assert.equal(out.openClock, null);
});

test('cross-midnight 35-hour shifts close after revocation; changed session/site and overlong shifts remain held', async () => {
  const f = await fixture(),
    key = randomUUID(),
    now = Date.now();
  const opened = await syncEvents(f.worker, {
    events: [event(f, 'clock_in', now - 35 * 3_600_000, key)],
  });
  assert.equal(opened.items[0].disposition, 'accepted');
  await deny(f);
  const wrongSite = await coreCommand(f.admin, 'site.save', {
    name: 'Wrong closure site',
  });
  const forged = await prepareAttendanceEvents(
    f.worker,
    [event(f, 'clock_out', now, key, { siteId: wrongSite.id })],
    'offline_manual'
  );
  assert.equal(forged.receipts[0].disposition, 'review_required');
  assert.ok(forged.receipts[0].reasonCodes.includes('attendance_site_denied'));
  const wrongSession = await prepareAttendanceEvents(
    f.worker,
    [
      event(f, 'clock_out', now, randomUUID(), {
        serverClockId: opened.openClock!.id,
        expectedClockVersion: opened.openClock!.version,
      }),
    ],
    'offline_manual'
  );
  assert.equal(wrongSession.receipts[0].disposition, 'review_required');
  assert.ok(
    wrongSession.receipts[0].reasonCodes.includes('session_identity_mismatch')
  );
  const closed = await syncEvents(f.worker, {
    events: [event(f, 'clock_out', now - 60_000, key)],
  });
  assert.equal(closed.items[0].disposition, 'accepted');
  assert.equal(closed.openClock, null);
  const g = await fixture(),
    longKey = randomUUID();
  const overlong = await syncEvents(g.worker, {
    events: [
      event(g, 'clock_in', now - 37 * 3_600_000, longKey),
      event(g, 'clock_out', now - 60_000, longKey),
    ],
  });
  assert.ok(overlong.items.every((r) => r.disposition === 'review_required'));
  assert.ok(overlong.items[0].reasonCodes.includes('interval_too_long'));
});

test('offline retry after revocation replays the original receipt and conflicting payload cannot overwrite evidence', async () => {
  const f = await fixture(),
    key = randomUUID(),
    now = Date.now();
  const inputs = [
    event(f, 'clock_in', now - 3_600_000, key),
    event(f, 'clock_out', now - 60_000, key),
  ];
  const first = await syncEvents(f.worker, { events: inputs });
  await deny(f);
  const replay = await syncEvents(f.worker, { events: inputs });
  assert.deepEqual(
    replay.items.map((r) => r.eventId),
    first.items.map((r) => r.eventId)
  );
  assert.ok(
    replay.items.every(
      (r) => r.disposition === 'accepted' && 'replayed' in r && r.replayed
    )
  );
  const altered = await syncEvents(f.worker, {
    events: [
      { ...inputs[0], deviceCapturedAt: inputs[0].deviceCapturedAt + 1 },
    ],
  });
  assert.equal(altered.items[0].disposition, 'not_received');
  assert.ok(
    altered.items[0].reasonCodes.includes('event_key_or_version_conflict')
  );
  assert.equal((await rows(f)).length, 2);
});

test('online location freshness uses server time while offline fixes use capture time and preserve independent GPS evidence', async () => {
  const f = await fixture(),
    version = await fence(f),
    now = Date.now();
  const input = event(f, 'clock_in', now - 60_000, randomUUID(), {
    ...version,
    location: {
      status: 'available',
      latitude: 1.3,
      longitude: 103.8,
      accuracyMeters: 5,
      capturedAt: now - 60_000,
    },
  });
  const online = await recordEvent(f.worker, input);
  assert.equal(online.receipt.disposition, 'review_required');
  assert.ok(online.receipt.reasonCodes.includes('location_review_required'));
  const saved = (await rows(f))[0];
  const evidence = JSON.parse(saved.outcome.locationResultJson);
  assert.ok(evidence.flags.includes('location_stale'));
  assert.equal(evidence.geometry, 'within');
  assert.equal(evidence.identityVerified, false);
  assert.equal(JSON.parse(saved.event.evidenceJson).faceVerified, false);
  const offlineInput = {
    ...input,
    clientEventId: randomUUID(),
    clientSessionId: randomUUID(),
  };
  const offline = await syncEvents(f.worker, { events: [offlineInput] });
  assert.equal(
    offline.items[0].disposition,
    'accepted',
    JSON.stringify(offline)
  );
  const offlineRow = (await rows(f)).find(
    (r) => r.event.clientEventId === offlineInput.clientEventId
  )!;
  const offlineEvidence = JSON.parse(offlineRow.outcome.locationResultJson);
  assert.ok(!offlineEvidence.flags.includes('location_stale'));
  assert.ok(offlineEvidence.flags.includes('capture_offline'));
});

test('closing after revocation still requires the configured location evidence and retains the failed capture for review', async () => {
  const f = await fixture(),
    version = await fence(f),
    key = randomUUID(),
    now = Date.now();
  const valid = (at: number) => ({
    status: 'available' as const,
    latitude: 1.3,
    longitude: 103.8,
    accuracyMeters: 5,
    capturedAt: at,
  });
  const opened = await syncEvents(f.worker, {
    events: [
      event(f, 'clock_in', now - 3_600_000, key, {
        ...version,
        location: valid(now - 3_600_000),
      }),
    ],
  });
  assert.equal(opened.items[0].disposition, 'accepted');
  await deny(f);
  const failed = await syncEvents(f.worker, {
    events: [
      event(f, 'clock_out', now - 60_000, key, {
        ...version,
        location: { status: 'denied' },
      }),
    ],
  });
  assert.equal(failed.items[0].disposition, 'review_required');
  assert.ok(failed.items[0].reasonCodes.includes('location_review_required'));
  assert.equal(failed.openClock?.id, opened.openClock?.id);
  const closed = await syncEvents(f.worker, {
    events: [
      event(f, 'clock_out', now, key, {
        ...version,
        location: valid(now),
      }),
    ],
  });
  assert.equal(closed.items[0].disposition, 'accepted');
  assert.equal(closed.openClock, null);
  assert.equal((await rows(f)).length, 3);
});
