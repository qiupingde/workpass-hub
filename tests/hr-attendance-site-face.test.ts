/** Synthetic SQLite/HTTP-stub authorization tests; no real biometric or GPS acceptance. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-site-face-'));
const modelVersion = 'sface-2021dec:' + 'a'.repeat(64);
const serviceToken = 'synthetic-attendance-site-service-token';
// Each capture is unique: the server rejects byte-identical replays.
let captureSerial = 0;
const freshImage = () =>
  Buffer.from(
    'synthetic-not-a-real-photo'.repeat(10) + ':' + ++captureSerial
  ).toString('base64');
const template = {
  modelVersion,
  encoding: 'float32-le-base64',
  dimensions: 128,
  data: Buffer.alloc(512, 1).toString('base64'),
};
let verificationGate: Promise<void> | undefined;
let verificationEntered: (() => void) | undefined;
let verificationCalls = 0;
const server = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json');
  if (request.headers.authorization !== `Bearer ${serviceToken}`) {
    response.writeHead(401).end('{}');
    return;
  }
  if (request.url === '/health') {
    response.end(
      JSON.stringify({
        ready: true,
        livenessAvailable: true,
        modelVersion,
        captureFingerprintVersion: 'decoded-bgr-hmac-v1',
      })
    );
    return;
  }
  let body = '';
  for await (const chunk of request) body += String(chunk);
  const payload = JSON.parse(body);
  if (
    request.url !== '/v1/verify' ||
    !Buffer.from(String(payload.imageBase64), 'base64')
      .toString()
      .startsWith('synthetic-not-a-real-photo')
  ) {
    response.writeHead(422).end('{}');
    return;
  }
  verificationCalls++;
  verificationEntered?.();
  if (verificationGate) await verificationGate;
  response.end(
    JSON.stringify({
      accepted: true,
      matched: true,
      score: 0.99,
      threshold: 0.363,
      quality: { faceCount: 1 },
      liveness: {
        status: 'passed',
        score: 0.99,
        threshold: 0.8,
        modelVersion: 'synthetic-pad',
      },
      modelVersion,
      captureFingerprint: {
        version: 'decoded-bgr-hmac-v1',
        digest: createHash('sha256').update(payload.imageBase64).digest('hex'),
      },
    })
  );
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address !== 'string');
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-attendance-site-face-test',
  FACE_SERVICE_URL: `http://127.0.0.1:${address.port}`,
  FACE_SERVICE_TOKEN: serviceToken,
  CONFIG_ENCRYPTION_KEY: 'synthetic-site-face-encryption-test-123456789',
  FACE_REQUIRE_LIVENESS: 'true',
  // Historical cases exercise the explicit transitional override.
  FACE_ALLOW_LEGACY_CLOCK_IN: 'true',
});
// This is a brand-new empty test database, never a copy of a user database.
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
const useD1 = process.env.HR_ATTENDANCE_SITE_FACE_D1 === '1';
const disposeD1 = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrAssignment, hrPerson, hrSite } =
  await import('../src/config/db/hr-core-schema');
const { hrFaceProfile, hrFaceSession, hrFacePunch, hrClockSession } =
  await import('../src/config/db/hr-face-schema');
const { hrAttendanceEvent, hrAttendanceEventOutcome } =
  await import('../src/config/db/hr-attendance-schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { coreCommand, createCompany, getContext } =
  await import('../src/modules/hr/core');
const { faceCommand } = await import('../src/modules/hr/face/service');
const { attendanceCommand, getAttendance } =
  await import('../src/modules/hr/attendance');
const { daySource } = await import('../src/modules/hr/attendance/reads');
const { pendingFaceClock, pendingFaceClockGuard } =
  await import('../src/modules/hr/attendance/pending-face-clock');
const { prepareAttendanceEvents, syncEvents } =
  await import('../src/modules/hr/attendance/events');
const { atomic } = await import('../src/core/db/atomic');
const { encryptSecret } = await import('../src/lib/crypto');
const realNow = Date.now;
let now = Date.parse('2026-10-28T01:00:00Z');
Date.now = () => now;
beforeEach(() => {
  now = Date.parse('2026-10-28T01:00:00Z');
  verificationGate = undefined;
  verificationEntered = undefined;
  verificationCalls = 0;
});
after(async () => {
  Date.now = realNow;
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((e) => (e ? reject(e) : resolve()))
  );
  await disposeD1?.();
  await cleanupHrTest(directory, useD1 ? undefined : db());
});

async function enableAutomatic(f: Awaited<ReturnType<typeof fixture>>) {
  await attendanceCommand(f.admin, 'face-policy.save', {
    mode: 'automatic',
    version: 0,
    confirmAutomaticRisk: true,
    automaticReason: 'Synthetic automatic-mode regression fixture',
    idempotencyKey: randomUUID(),
  });
}

async function fixture(
  role: 'employee' | 'foreman' = 'employee',
  legacyPolicy = true
) {
  const owner = randomUUID(),
    account = randomUUID();
  for (const id of [owner, account])
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic user',
        email: `${id}@site-face.example.test`,
      });
  const company = await createCompany(owner, {
    name: 'Synthetic attendance-site company',
  });
  // Most historical cases deliberately exercise companies created before the default policy existed.
  if (legacyPolicy) {
    const { hrAttendanceFacePolicy } =
      await import('../src/config/db/hr-attendance-schema');
    await db()
      .delete(hrAttendanceFacePolicy)
      .where(eq(hrAttendanceFacePolicy.companyId, company.id));
  }
  const admin = await getContext(owner, company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic employee',
    status: 'active',
  });
  await coreCommand(admin, 'member.save', {
    email: `${account}@site-face.example.test`,
    role,
    personId: person.id,
    active: true,
  });
  const ctx = await getContext(account, company.id);
  const site = await coreCommand(admin, 'site.save', {
    name: 'Synthetic unassigned site',
  });
  await db()
    .insert(hrFaceProfile)
    .values({
      id: randomUUID(),
      companyId: company.id,
      personId: person.id,
      userId: account,
      status: 'active',
      templateCipher: await encryptSecret(JSON.stringify(template)),
      modelVersion,
      consentVersion: 'synthetic-fixture',
      enrolledAt: now,
      version: 1,
    });
  return { admin, ctx, company, person, site };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const rows = (table: any, f: Fixture) =>
  db().select().from(table).where(eq(table.personId, f.person.id));
async function session(
  f: Fixture,
  purpose: 'clock_in' | 'clock_out',
  evidence?: unknown,
  siteId = f.site.id
) {
  return (await faceCommand(f.ctx, 'session', {
    purpose,
    siteId,
    ...(evidence === undefined ? {} : { attendanceEvidence: evidence }),
  })) as any;
}
async function verify(f: Fixture, s: any, evidence?: unknown) {
  return (await faceCommand(f.ctx, 'verify', {
    sessionId: s.sessionId,
    imageBase64: freshImage(),
    ...(evidence === undefined ? {} : { attendanceEvidence: evidence }),
  })) as any;
}
function evidence(f: Fixture, patch: Record<string, unknown> = {}) {
  return {
    clientEventId: randomUUID(),
    clientSessionId: randomUUID(),
    expectedPersonId: f.person.id,
    deviceCapturedAt: now,
    device: { installationId: randomUUID(), platform: 'android' as const },
    location: { status: 'not_requested' as const },
    ...patch,
  };
}
async function requiredFence(f: Fixture) {
  const saved = (await attendanceCommand(f.admin, 'fence.save', {
    definition: {
      siteId: f.site.id,
      name: 'Synthetic required fence',
      latitude: 1.3,
      longitude: 103.8,
      radiusMeters: 100,
      maxAccuracyMeters: 30,
      maxLocationAgeSeconds: 60,
      maxFutureSkewSeconds: 10,
      mode: 'required',
    },
    idempotencyKey: randomUUID(),
  })) as any;
  await attendanceCommand(f.admin, 'fence.publish', {
    id: saved.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  return { fenceId: saved.id, fenceVersion: 2 };
}
function gps(patch: Record<string, unknown> = {}) {
  return {
    status: 'available',
    latitude: 1.3,
    longitude: 103.8,
    accuracyMeters: 5,
    capturedAt: now,
    ...patch,
  };
}
async function access(f: Fixture, siteIds: string[], version = 0) {
  return attendanceCommand(f.admin, 'site-access.save', {
    personId: f.person.id,
    mode: 'selected',
    siteIds,
    version,
    idempotencyKey: randomUUID(),
  });
}

test('pending face clock discovery is tenant scoped, unambiguous and guarded against stale evidence', async () => {
  const f = await fixture(),
    other = await fixture();
  await attendanceCommand(f.admin, 'face-policy.save', {
    mode: 'review',
    version: 0,
    idempotencyKey: randomUUID(),
  });
  const start = evidence(f);
  const held = await verify(f, await session(f, 'clock_in', start), start);
  assert.equal(held.attendance.receipt.disposition, 'review_required');
  const pending = await pendingFaceClock(f.ctx);
  assert.ok(pending);
  assert.equal(pending.eventId, held.attendance.receipt.eventId);
  assert.equal(pending.clientSessionId, start.clientSessionId);
  assert.equal(await pendingFaceClock(other.ctx), null);
  await atomic(() => [pendingFaceClockGuard(f.ctx, pending)]);
  now += 3600000;
  const out = {
    ...evidence(f, {
      clientSessionId: start.clientSessionId,
      device: start.device,
    }),
    kind: 'clock_out' as const,
    siteId: f.site.id,
  };
  const plan = await prepareAttendanceEvents(f.ctx, [out], 'face_verified', {
    sessionId: randomUUID(),
    livenessStatus: 'passed',
    modelVersion,
    score: 0.99,
    legacyPunchId: randomUUID(),
  });
  assert.equal(plan.receipts[0].disposition, 'review_required');
  await atomic(plan.steps);
  assert.equal(await pendingFaceClock(f.ctx), null);
  await assert.rejects(atomic(() => [pendingFaceClockGuard(f.ctx, pending)]));
  assert.equal((await rows(hrClockSession, f)).length, 0);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('multiple unresolved face clock-ins are never guessed as one provisional shift', async () => {
  const f = await fixture();
  await attendanceCommand(f.admin, 'face-policy.save', {
    mode: 'review',
    version: 0,
    idempotencyKey: randomUUID(),
  });
  const first = evidence(f);
  await verify(f, await session(f, 'clock_in', first), first);
  assert.ok(await pendingFaceClock(f.ctx));
  const second = evidence(f);
  await verify(f, await session(f, 'clock_in', second), second);
  assert.equal(await pendingFaceClock(f.ctx), null);
  const config = (await getAttendance(f.ctx, { view: 'configuration' })) as any;
  assert.equal(config.pendingFaceClock, null);
  assert.equal(config.pendingFaceClockAmbiguous, true);
  assert.equal((await rows(hrClockSession, f)).length, 0);
});

test('unapproved face clock-in can capture clock-out without creating payable time until independent review', async () => {
  now = Date.parse('2026-10-28T15:00:00Z'); // 23:00 in the company timezone; out crosses midnight.
  const f = await fixture();
  await attendanceCommand(f.admin, 'face-policy.save', {
    mode: 'review',
    version: 0,
    idempotencyKey: randomUUID(),
  });
  const start = evidence(f);
  const heldIn = await verify(f, await session(f, 'clock_in', start), start);
  const config = (await getAttendance(f.ctx, { view: 'configuration' })) as any;
  assert.equal(config.openClock, null);
  assert.equal(
    config.pendingFaceClock.eventId,
    heldIn.attendance.receipt.eventId
  );
  assert.equal(config.pendingFaceClock.clientSessionId, start.clientSessionId);
  await attendanceCommand(f.admin, 'face-policy.save', {
    mode: 'automatic',
    version: 1,
    confirmAutomaticRisk: true,
    automaticReason: 'Synthetic risk decision',
    idempotencyKey: randomUUID(),
  });
  now += 3 * 3600000;
  const out = evidence(f, {
    clientSessionId: start.clientSessionId,
    device: start.device,
  });
  const otherSite = await coreCommand(f.admin, 'site.save', {
    name: 'Different site',
  });
  await assert.rejects(
    session(f, 'clock_out', out, otherSite.id),
    /where you clocked in/i
  );
  const heldOut = await verify(f, await session(f, 'clock_out', out), out);
  assert.equal(heldOut.accepted, false);
  assert.ok(
    heldOut.attendance.receipt.reasonCodes.includes('pending_clock_in_review')
  );
  assert.ok(!heldOut.attendance.receipt.reasonCodes.includes('orphan_out'));
  assert.equal((await rows(hrClockSession, f)).length, 0);
  assert.equal((await rows(hrFacePunch, f)).length, 0);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
  const outDetail = (await getAttendance(f.ctx, {
    view: 'event',
    id: heldOut.attendance.receipt.eventId,
  })) as any;
  assert.equal(
    outDetail.pendingClockInEventId,
    heldIn.attendance.receipt.eventId
  );
  assert.equal(outDetail.businessDate, '2026-10-28');
  const after = (await getAttendance(f.ctx, { view: 'configuration' })) as any;
  assert.equal(after.pendingFaceClock, null);
  await assert.rejects(session(f, 'clock_out', out));
  const before = await daySource(f.ctx, f.person.id, '2026-10-28');
  const correction = (await attendanceCommand(f.ctx, 'correction.submit', {
    personId: f.person.id,
    businessDate: '2026-10-28',
    sourceFingerprint: before.fingerprint,
    operations: [heldIn, heldOut].map((x) => ({
      kind: 'accept_evidence',
      eventId: x.attendance.receipt.eventId,
      outcomeVersion: 1,
    })),
    reason: 'Independent review of both synthetic punches',
    attachmentIds: [],
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await assert.rejects(
    attendanceCommand(f.ctx, 'correction.review', {
      id: correction.id,
      version: 1,
      decision: 'approved',
      reason: 'self',
      idempotencyKey: randomUUID(),
    }),
    /own|permission/i
  );
  await attendanceCommand(f.admin, 'correction.review', {
    id: correction.id,
    version: 1,
    decision: 'approved',
    reason: 'Independent review',
    idempotencyKey: randomUUID(),
  });
  const [clock] = await rows(hrClockSession, f);
  assert.equal(clock.status, 'closed');
  assert.equal(clock.endedAt! - clock.startedAt, 3 * 3600000);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('held face punches can be independently approved in sequence without duplicating a shift', async () => {
  const f = await fixture();
  await attendanceCommand(f.admin, 'face-policy.save', {
    mode: 'review',
    version: 0,
    idempotencyKey: randomUUID(),
  });
  const start = evidence(f);
  const heldIn = await verify(f, await session(f, 'clock_in', start), start);
  now += 3600000;
  const out = evidence(f, {
    clientSessionId: start.clientSessionId,
    device: start.device,
  });
  const heldOut = await verify(f, await session(f, 'clock_out', out), out);
  const submit = async (eventId: string, outcomeVersion: number) => {
    const source = await daySource(f.ctx, f.person.id, '2026-10-28');
    return (await attendanceCommand(f.ctx, 'correction.submit', {
      personId: f.person.id,
      businessDate: '2026-10-28',
      sourceFingerprint: source.fingerprint,
      operations: [{ kind: 'accept_evidence', eventId, outcomeVersion }],
      reason: 'Independent review of this synthetic punch',
      attachmentIds: [],
      idempotencyKey: randomUUID(),
    })) as { id: string };
  };
  const approve = (id: string) =>
    attendanceCommand(f.admin, 'correction.review', {
      id,
      version: 1,
      decision: 'approved',
      reason: 'Independent review',
      idempotencyKey: randomUUID(),
    });
  const before = await daySource(f.ctx, f.person.id, '2026-10-28');
  const combined = (await attendanceCommand(f.ctx, 'correction.submit', {
    personId: f.person.id,
    businessDate: '2026-10-28',
    sourceFingerprint: before.fingerprint,
    operations: [heldIn, heldOut].map((value) => ({
      kind: 'accept_evidence',
      eventId: value.attendance.receipt.eventId,
      outcomeVersion: 1,
    })),
    reason: 'Review both synthetic punches',
    attachmentIds: [],
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const first = await submit(heldIn.attendance.receipt.eventId, 1);
  await approve(first.id);
  const open = await rows(hrClockSession, f);
  assert.equal(open.length, 1);
  assert.equal(open[0].status, 'open');
  assert.equal((await rows(hrTimesheet, f)).length, 0);
  await assert.rejects(approve(combined.id), /changed|refresh/i);
  const stale = (await getAttendance(f.admin, {
    view: 'correction',
    id: combined.id,
  })) as any;
  assert.equal(stale.canReview, false);
  assert.equal(stale.canReject, true);
  assert.deepEqual(stale.blockedReasonCodes, ['source_changed']);
  const own = (await getAttendance(f.ctx, {
    view: 'correction',
    id: combined.id,
  })) as any;
  assert.equal(own.canReject, false);
  const otherCompany = await fixture();
  await assert.rejects(
    getAttendance(otherCompany.admin, { view: 'correction', id: combined.id })
  );
  await assert.rejects(
    attendanceCommand(otherCompany.admin, 'correction.review', {
      id: combined.id,
      version: 1,
      decision: 'rejected',
      reason: 'Cross-tenant attempt',
      idempotencyKey: randomUUID(),
    })
  );
  await assert.rejects(
    attendanceCommand(f.ctx, 'correction.review', {
      id: combined.id,
      version: 1,
      decision: 'rejected',
      reason: 'Self review',
      idempotencyKey: randomUUID(),
    }),
    /own|permission/i
  );
  await attendanceCommand(f.admin, 'correction.review', {
    id: combined.id,
    version: 1,
    decision: 'rejected',
    reason: 'Evidence changed; submit an updated request',
    idempotencyKey: randomUUID(),
  });
  const rejected = (await getAttendance(f.admin, {
    view: 'correction',
    id: combined.id,
  })) as any;
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.canReject, false);
  await assert.rejects(
    submit(heldOut.attendance.receipt.eventId, 1),
    /evidence changed/i
  );
  const currentOut = (await getAttendance(f.ctx, {
    view: 'event',
    id: heldOut.attendance.receipt.eventId,
  })) as { outcomeVersion: number; disposition: string };
  assert.equal(currentOut.disposition, 'review_required');
  const second = await submit(
    heldOut.attendance.receipt.eventId,
    currentOut.outcomeVersion
  );
  await approve(second.id);
  const closed = await rows(hrClockSession, f);
  assert.equal(closed.length, 1);
  assert.equal(closed[0].status, 'closed');
  assert.equal(closed[0].endedAt! - closed[0].startedAt, 3600000);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('a concurrent approval during pending clock-out aborts the stale write without partial evidence', async () => {
  const f = await fixture();
  await attendanceCommand(f.admin, 'face-policy.save', {
    mode: 'review',
    version: 0,
    idempotencyKey: randomUUID(),
  });
  const input = evidence(f);
  const held = await verify(f, await session(f, 'clock_in', input), input);
  const source = await daySource(f.ctx, f.person.id, '2026-10-28');
  const correction = (await attendanceCommand(f.ctx, 'correction.submit', {
    personId: f.person.id,
    businessDate: '2026-10-28',
    sourceFingerprint: source.fingerprint,
    operations: [
      {
        kind: 'accept_evidence',
        eventId: held.attendance.receipt.eventId,
        outcomeVersion: 1,
      },
    ],
    reason: 'Synthetic independent review',
    attachmentIds: [],
    idempotencyKey: randomUUID(),
  })) as { id: string };
  now += 3600000;
  const out = evidence(f, {
    clientSessionId: input.clientSessionId,
    device: input.device,
  });
  const ending = await session(f, 'clock_out', out);
  const database = db(),
    originalBatch = database.batch;
  let approved = false;
  database.batch = async function (statements: any[]) {
    if (
      !approved &&
      statements.some((statement) =>
        statement.toSQL?.().sql.includes('insert into "hr_attendance_event"')
      )
    ) {
      approved = true;
      await attendanceCommand(f.admin, 'correction.review', {
        id: correction.id,
        version: 1,
        decision: 'approved',
        reason: 'Independent review',
        idempotencyKey: randomUUID(),
      });
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(verify(f, ending, out));
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(approved, true);
  assert.equal((await rows(hrAttendanceEvent, f)).length, 1);
  assert.equal((await rows(hrClockSession, f))[0].status, 'open');
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('pending face clock-out retains evidence at its original site after access is revoked', async () => {
  const f = await fixture();
  await attendanceCommand(f.admin, 'face-policy.save', {
    mode: 'review',
    version: 0,
    idempotencyKey: randomUUID(),
  });
  const input = evidence(f);
  await verify(f, await session(f, 'clock_in', input), input);
  await access(f, []);
  await db()
    .update(hrSite)
    .set({ status: 'inactive' })
    .where(eq(hrSite.id, f.site.id));
  const sites = (await getAttendance(f.ctx, {
    view: 'sites',
    id: f.site.id,
    personId: f.person.id,
    businessDate: '2026-10-28',
  })) as any;
  assert.equal(sites.items.length, 1);
  now += 3600000;
  const out = evidence(f, {
    clientSessionId: input.clientSessionId,
    device: input.device,
  });
  const result = await verify(f, await session(f, 'clock_out', out), out);
  assert.equal(result.accepted, false);
  assert.ok(
    result.attendance.receipt.reasonCodes.includes('pending_clock_in_review')
  );
  assert.ok(
    result.attendance.receipt.reasonCodes.includes('attendance_site_denied')
  );
  assert.equal((await rows(hrClockSession, f)).length, 0);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('new and unconfigured companies default to face review while explicit automatic requires confirmation', async () => {
  const fresh = await fixture('employee', false),
    legacy = await fixture();
  assert.deepEqual(await getAttendance(fresh.admin, { view: 'face-policy' }), {
    mode: 'review',
    version: 1,
  });
  assert.deepEqual(await getAttendance(legacy.admin, { view: 'face-policy' }), {
    mode: 'review',
    version: 0,
  });
  assert.equal(
    ((await getAttendance(fresh.ctx, { view: 'configuration' })) as any)
      .faceReviewRequired,
    true
  );
  const legacySession = await session(fresh, 'clock_in');
  await assert.rejects(verify(fresh, legacySession), /requires review/i);
  const input = evidence(fresh),
    held = await verify(fresh, await session(fresh, 'clock_in', input), input);
  assert.equal(held.accepted, false);
  assert.equal(held.attendance.receipt.disposition, 'review_required');
  assert.ok(
    held.attendance.receipt.reasonCodes.includes('face_review_required')
  );
  assert.equal((await rows(hrClockSession, fresh)).length, 0);
  assert.equal((await rows(hrTimesheet, fresh)).length, 0);
  // The unconfigured company follows the same review path, not automatic attendance.
  const legacyEvidence = evidence(legacy);
  const legacyHeld = await verify(
    legacy,
    await session(legacy, 'clock_in', legacyEvidence),
    legacyEvidence
  );
  assert.equal(legacyHeld.accepted, false);
  assert.equal(legacyHeld.attendance.receipt.disposition, 'review_required');
  assert.equal((await rows(hrClockSession, legacy)).length, 0);
  assert.equal((await rows(hrTimesheet, legacy)).length, 0);
  const source = await daySource(legacy.ctx, legacy.person.id, '2026-10-28');
  const correction = (await attendanceCommand(legacy.ctx, 'correction.submit', {
    personId: legacy.person.id,
    businessDate: '2026-10-28',
    sourceFingerprint: source.fingerprint,
    operations: [
      {
        kind: 'accept_evidence',
        eventId: legacyHeld.attendance.receipt.eventId,
        outcomeVersion: 1,
      },
    ],
    reason: 'Synthetic review request',
    attachmentIds: [],
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await assert.rejects(
    attendanceCommand(legacy.ctx, 'correction.review', {
      id: correction.id,
      version: 1,
      decision: 'approved',
      reason: 'Self review',
      idempotencyKey: randomUUID(),
    })
  );
  await attendanceCommand(legacy.admin, 'correction.review', {
    id: correction.id,
    version: 1,
    decision: 'approved',
    reason: 'Independent review',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await rows(hrClockSession, legacy))[0].status, 'open');
  assert.equal((await rows(hrTimesheet, legacy)).length, 0);
  await assert.rejects(
    attendanceCommand(fresh.admin, 'face-policy.save', {
      mode: 'automatic',
      version: 1,
      idempotencyKey: randomUUID(),
    }),
    /risk confirmation and a reason/i
  );
  await attendanceCommand(fresh.admin, 'face-policy.save', {
    mode: 'automatic',
    version: 1,
    confirmAutomaticRisk: true,
    automaticReason: 'Synthetic risk decision',
    idempotencyKey: randomUUID(),
  });
  const accepted = await verify(fresh, await session(fresh, 'clock_in'));
  assert.equal(accepted.accepted, true);
  assert.equal((await rows(hrClockSession, fresh)).length, 1);
});

test('concurrent quick-start company creation records one default face policy', async () => {
  const ownerId = randomUUID();
  await db()
    .insert(user)
    .values({
      id: ownerId,
      name: 'Synthetic owner',
      email: `${ownerId}@site-face.example.test`,
    });
  const request = {
    name: 'Synthetic quick start',
    templateId: 'standard',
    templateVersion: 1,
    idempotencyKey: randomUUID(),
  };
  const [first, second] = await Promise.all([
    createCompany(ownerId, request),
    createCompany(ownerId, request),
  ]);
  assert.equal(first.id, second.id);
  const { hrAttendanceFacePolicy } =
    await import('../src/config/db/hr-attendance-schema');
  const { hrMembership, hrAuditLog } =
    await import('../src/config/db/hr-core-schema');
  const policies = await db()
    .select()
    .from(hrAttendanceFacePolicy)
    .where(eq(hrAttendanceFacePolicy.companyId, first.id));
  assert.equal(policies.length, 1);
  assert.equal(policies[0].mode, 'review');
  assert.equal(policies[0].version, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(hrMembership)
        .where(eq(hrMembership.companyId, first.id))
    ).length,
    1
  );
  const logs = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, first.id));
  const created = logs.filter((row: any) => row.action === 'company.create');
  assert.equal(created.length, 1);
  assert.equal(
    JSON.parse(created[0].afterJson).faceAttendanceDefault,
    'review'
  );
});

test('company creation rolls back when default face policy cannot be written', async () => {
  const ownerId = randomUUID();
  await db()
    .insert(user)
    .values({
      id: ownerId,
      name: 'Synthetic owner',
      email: `${ownerId}@site-face.example.test`,
    });
  const { hrCompany, hrMembership } =
    await import('../src/config/db/hr-core-schema');
  const { hrAttendanceFacePolicy } =
    await import('../src/config/db/hr-attendance-schema');
  const { hrCompanyCreationRequest } =
    await import('../src/config/db/hr-tenant-templates-schema');
  const database = db(),
    original = database.batch;
  const requestKey = randomUUID();
  let injected = false;
  database.batch = async function (statements: any[]) {
    if (
      !injected &&
      statements.some((statement) =>
        statement
          .toSQL?.()
          .sql.includes('insert into "hr_attendance_face_policy"')
      )
    ) {
      injected = true;
      statements = statements.map((statement) =>
        statement
          .toSQL?.()
          .sql.includes('insert into "hr_attendance_face_policy"')
          ? database.insert(hrAttendanceFacePolicy).values({
              companyId: randomUUID(),
              mode: 'invalid',
              version: 1,
              updatedBy: ownerId,
              createdAt: now,
              updatedAt: now,
            })
          : statement
      );
    }
    return original.call(this, statements);
  };
  try {
    await assert.rejects(
      createCompany(ownerId, {
        name: 'Synthetic rollback',
        idempotencyKey: requestKey,
      })
    );
  } finally {
    database.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(
    (
      await db()
        .select()
        .from(hrCompany)
        .where(eq(hrCompany.name, 'Synthetic rollback'))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrMembership)
        .where(eq(hrMembership.userId, ownerId))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrCompanyCreationRequest)
        .where(eq(hrCompanyCreationRequest.requestKey, requestKey))
    ).length,
    0
  );
});

test('switching face attendance to automatic requires explicit risk confirmation and audited reason', async () => {
  const f = await fixture();
  const review = await attendanceCommand(f.admin, 'face-policy.save', {
    mode: 'review',
    version: 0,
    idempotencyKey: randomUUID(),
  });
  assert.deepEqual(review, { mode: 'review', version: 1 });
  const data = { mode: 'automatic', version: 1, idempotencyKey: randomUUID() };
  await assert.rejects(
    attendanceCommand(f.admin, 'face-policy.save', data),
    /risk confirmation and a reason/i
  );
  await assert.rejects(
    attendanceCommand(f.admin, 'face-policy.save', {
      ...data,
      confirmAutomaticRisk: true,
    }),
    /risk confirmation and a reason/i
  );
  await assert.rejects(
    attendanceCommand(f.admin, 'face-policy.save', {
      ...data,
      automaticReason: 'Synthetic reason',
    }),
    /risk confirmation and a reason/i
  );
  await assert.rejects(
    attendanceCommand(f.admin, 'face-policy.save', {
      ...data,
      confirmAutomaticRisk: true,
      automaticReason: '   ',
    }),
    /risk confirmation and a reason/i
  );
  assert.deepEqual(await getAttendance(f.admin, { view: 'face-policy' }), {
    mode: 'review',
    version: 1,
  });
  const confirmed = {
    ...data,
    confirmAutomaticRisk: true,
    automaticReason: '  Synthetic risk acceptance  ',
  };
  await assert.rejects(
    attendanceCommand(f.ctx, 'face-policy.save', confirmed),
    /permission/i
  );
  assert.deepEqual(
    await attendanceCommand(f.admin, 'face-policy.save', confirmed),
    { mode: 'automatic', version: 2 }
  );
  assert.deepEqual(
    await attendanceCommand(f.admin, 'face-policy.save', confirmed),
    { mode: 'automatic', version: 2 }
  );
  await assert.rejects(
    attendanceCommand(f.admin, 'face-policy.save', {
      ...confirmed,
      automaticReason: 'Changed reason',
    }),
    /Idempotency key/i
  );
  const { hrAuditLog } = await import('../src/config/db/hr-core-schema');
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, f.company.id));
  const change = audit.filter(
    (row: any) =>
      row.entityType === 'attendance_face_policy' &&
      row.reason === 'Synthetic risk acceptance'
  );
  assert.equal(change.length, 1);
  assert.equal(change[0].actorUserId, f.admin.userId);
  assert.equal(JSON.parse(change[0].beforeJson).mode, 'review');
  assert.equal(JSON.parse(change[0].afterJson).mode, 'automatic');
});

for (const changed of [
  'session',
  'site access',
  'selected site access',
  'site status',
  'site name',
  'site coordinates',
  'fence definition',
  'new site',
  'off-page site name',
] as const)
  test(`site discovery HTTP refuses disclosure when ${changed} is revoked before response`, async (t) => {
    Date.now = realNow;
    t.after(() => {
      Date.now = () => now;
    });
    const f = await fixture();
    const offPage =
      changed === 'off-page site name'
        ? await coreCommand(f.admin, 'site.save', {
            name: 'Synthetic second site',
          })
        : null;
    if (changed === 'fence definition') await requiredFence(f);
    const { hrAttendanceFence } =
      await import('../src/config/db/hr-attendance-schema');
    const [fenceBefore] =
      changed === 'fence definition'
        ? await db()
            .select()
            .from(hrAttendanceFence)
            .where(eq(hrAttendanceFence.siteId, f.site.id))
        : [];
    if (changed === 'selected site access')
      await attendanceCommand(f.admin, 'site-access.save', {
        personId: f.person.id,
        mode: 'selected',
        siteIds: [f.site.id],
        version: 0,
        idempotencyKey: randomUUID(),
      });
    const { session: authSession } = await import('../src/config/db/schema');
    const { hrAttendanceSiteAccess } =
      await import('../src/config/db/hr-attendance-schema');
    const { getAuth } = await import('../src/core/auth');
    const { POST } = await import('../src/routes/api/hr/attendance');
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    const token = randomUUID();
    await db()
      .insert(authSession)
      .values({
        id: token,
        token,
        userId: f.ctx.userId,
        expiresAt: new Date(realNow() + 3600000),
      });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
    const post = () =>
      POST({
        request: new Request('http://localhost:3000/api/hr/attendance', {
          method: 'POST',
          headers: {
            cookie,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            companyId: f.company.id,
            action: 'sites.discover',
            data: {
              location: { status: 'not_requested' },
              page: 1,
              pageSize: changed === 'off-page site name' ? 1 : 50,
            },
          }),
        }),
      });
    const first = await post();
    assert.equal(first.status, 200);
    const firstData = ((await first.json()) as any).data;
    assert.equal(Object.hasOwn(firstData, 'proof'), false);
    assert.ok(firstData.items.length > 0);
    if (!offPage)
      assert.ok(firstData.items.some((site: any) => site.id === f.site.id));
    const hiddenSiteId =
      offPage && firstData.items[0].id === f.site.id ? offPage.id : f.site.id;
    const q = db(),
      original = q.batch;
    let revoked = false;
    q.batch = async function (statements: any[]) {
      if (!revoked) {
        revoked = true;
        if (changed === 'session') {
          await q.delete(authSession).where(eq(authSession.id, token));
        } else if (changed === 'site access') {
          await q.insert(hrAttendanceSiteAccess).values({
            id: randomUUID(),
            companyId: f.company.id,
            personId: f.person.id,
            mode: 'selected',
            siteIdsJson: '[]',
            version: 1,
            updatedAt: realNow(),
            createdAt: realNow(),
            updatedBy: f.admin.userId,
          });
        } else if (changed === 'selected site access') {
          await q
            .update(hrAttendanceSiteAccess)
            .set({ siteIdsJson: '[]', version: 2 })
            .where(eq(hrAttendanceSiteAccess.personId, f.person.id));
        } else if (
          changed === 'site name' ||
          changed === 'off-page site name'
        ) {
          await q
            .update(hrSite)
            .set({ name: 'Changed synthetic site' })
            .where(
              eq(hrSite.id, changed === 'site name' ? f.site.id : hiddenSiteId)
            );
        } else if (changed === 'site coordinates') {
          await q
            .update(hrSite)
            .set({ latitude: 1.3, longitude: 103.8 })
            .where(eq(hrSite.id, f.site.id));
        } else if (changed === 'fence definition') {
          const definition = JSON.parse(fenceBefore.definitionJson);
          definition.radiusMeters += 1;
          await q
            .update(hrAttendanceFence)
            .set({ definitionJson: JSON.stringify(definition) })
            .where(eq(hrAttendanceFence.id, fenceBefore.id));
        } else if (changed === 'new site') {
          await coreCommand(f.admin, 'site.save', {
            name: 'New synthetic site',
          });
        } else {
          await q
            .update(hrSite)
            .set({ status: 'inactive' })
            .where(eq(hrSite.id, f.site.id));
        }
      }
      return original.call(q, statements);
    };
    try {
      const response = await post();
      assert.equal(revoked, true);
      assert.equal(response.status, 409);
      const body = await response.text();
      assert.doesNotMatch(body, /Synthetic unassigned site/);
      assert.match(body, /Record changed\. Refresh and try again\./);
    } finally {
      q.batch = original;
    }
  });

test('automatic face policy HTTP enforces login, role, origin and localized risk confirmation', async (t) => {
  Date.now = realNow;
  t.after(() => {
    Date.now = () => now;
  });
  const f = await fixture(),
    foreign = await fixture();
  const { session: authSession } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { POST } = await import('../src/routes/api/hr/attendance');
  const authContext = await (await getAuth()).$context;
  const { envConfigs } = await import('../src/config');
  assert.equal(
    envConfigs.auth_secret === process.env.AUTH_SECRET,
    true,
    'auth secret should match test configuration'
  );
  const cookieName = authContext.authCookies.sessionToken.name;
  const cookie = async (userId: string) => {
    const token = randomUUID();
    await db()
      .insert(authSession)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(realNow() + 3600000),
      });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    return `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  };
  const admin = await cookie(f.admin.userId),
    worker = await cookie(f.ctx.userId),
    outsider = await cookie(foreign.admin.userId);
  const endpoint = 'http://localhost:3000/api/hr/attendance';
  const post = (who: string, data: unknown, origin = 'http://localhost:3000') =>
    POST({
      request: new Request(endpoint, {
        method: 'POST',
        headers: {
          cookie: who,
          origin,
          'content-type': 'application/json',
          'x-hr-locale': 'zh',
        },
        body: JSON.stringify({
          companyId: f.company.id,
          action: 'face-policy.save',
          data,
        }),
      }),
    });
  const review = { mode: 'review', version: 0, idempotencyKey: randomUUID() };
  assert.equal((await post(admin, review)).status, 200);
  const data = { mode: 'automatic', version: 1, idempotencyKey: randomUUID() };
  assert.equal((await post('', data)).status, 401);
  assert.equal((await post(worker, data)).status, 403);
  assert.equal((await post(outsider, data)).ok, false);
  assert.equal((await post(admin, data, 'https://attacker.invalid')).ok, false);
  const rejected = await post(admin, data);
  assert.equal(rejected.status, 400);
  assert.match(((await rejected.json()) as any).message, /确认风险/);
  const accepted = await post(admin, {
    ...data,
    confirmAutomaticRisk: true,
    automaticReason: 'Synthetic reason',
  });
  assert.equal(accepted.status, 200);
  assert.deepEqual(((await accepted.json()) as any).data, {
    mode: 'automatic',
    version: 2,
  });
  const { POST: createViaTemplate } =
    await import('../src/routes/api/hr/tenant-templates');
  const creation = {
    action: 'company.create',
    data: {
      name: 'Synthetic HTTP new company',
      templateId: 'standard',
      templateVersion: 1,
      idempotencyKey: randomUUID(),
    },
  };
  const createRequest = () =>
    createViaTemplate({
      request: new Request('http://localhost:3000/api/hr/tenant-templates', {
        method: 'POST',
        headers: {
          cookie: admin,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify(creation),
      }),
    });
  // No public sign-up: companies are provisioned by the platform. A company
  // admin without the platform permission is refused.
  assert.equal((await createRequest()).status, 403);
  const rbac = await import('../src/config/db/schema');
  await db().insert(rbac.role).values({
    id: 'synthetic-platform',
    name: 'synthetic-platform',
    title: 'Synthetic platform',
    status: 'active',
  });
  await db().insert(rbac.permission).values({
    id: 'synthetic-companies-write',
    code: 'admin.companies.write',
    resource: 'companies',
    action: 'write',
    title: 'Provision companies',
  });
  await db().insert(rbac.rolePermission).values({
    id: 'synthetic-platform-companies',
    roleId: 'synthetic-platform',
    permissionId: 'synthetic-companies-write',
  });
  await db().insert(rbac.userRole).values({
    id: 'synthetic-platform-admin',
    userId: f.admin.userId,
    roleId: 'synthetic-platform',
  });
  const createdResponse = await createRequest();
  assert.equal(createdResponse.status, 200);
  const created = ((await createdResponse.json()) as any).data;
  assert.deepEqual(
    ((await (await createRequest()).json()) as any).data,
    created
  );
  const newCtx = await getContext(f.admin.userId, created.id);
  assert.deepEqual(await getAttendance(newCtx, { view: 'face-policy' }), {
    mode: 'review',
    version: 1,
  });
});

test('site access HTTP rejects a revoked session before employee site permissions are saved', async () => {
  const f = await fixture('employee', false);
  const { session: authSession } = await import('../src/config/db/schema');
  const { hrAttendanceSiteAccess } =
    await import('../src/config/db/hr-attendance-schema');
  const { hrAuditLog } = await import('../src/config/db/hr-core-schema');
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const { getAuth } = await import('../src/core/auth');
  const { POST } = await import('../src/routes/api/hr/attendance');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const q = db(),
    token = randomUUID();
  const addSession = async (id: string) =>
    q.insert(authSession).values({
      id,
      token: id,
      userId: f.admin.userId,
      expiresAt: new Date(realNow() + 3600000),
    });
  const cookie = (id: string) =>
    `${cookieName}=${encodeURIComponent(`${id}.${createHmac('sha256', process.env.AUTH_SECRET!).update(id).digest('base64')}`)}`;
  await addSession(token);
  const data = {
    personId: f.person.id,
    mode: 'selected',
    siteIds: [f.site.id],
    version: 0,
    idempotencyKey: randomUUID(),
  };
  const post = (id: string) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/attendance', {
        method: 'POST',
        headers: {
          cookie: cookie(id),
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: f.company.id,
          action: 'site-access.save',
          data,
        }),
      }),
    });
  const before = await q
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.company.id));
  const original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (
      !injected &&
      statements.some((s: any) =>
        /insert\s+into\s+["`]?hr_attendance_site_access/i.test(
          s.toSQL?.().sql ?? ''
        )
      )
    ) {
      injected = true;
      await q.delete(authSession).where(eq(authSession.id, token));
    }
    return original.call(this, statements);
  };
  try {
    const response = await post(token);
    assert.equal(injected, true);
    assert.equal(response.ok, false);
  } finally {
    q.batch = original;
  }
  assert.equal(
    (
      await q
        .select()
        .from(hrAttendanceSiteAccess)
        .where(eq(hrAttendanceSiteAccess.companyId, f.company.id))
    ).length,
    0
  );
  assert.deepEqual(
    await q
      .select()
      .from(hrAuditLog)
      .where(eq(hrAuditLog.companyId, f.company.id)),
    before
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, data.idempotencyKey))
    ).length,
    0
  );
  const fresh = randomUUID();
  await addSession(fresh);
  const first = await post(fresh);
  assert.equal(first.status, 200);
  const result = (await first.json()).data;
  const retry = await post(fresh);
  assert.equal(retry.status, 200);
  assert.deepEqual((await retry.json()).data, result);
  const { GET } = await import('../src/routes/api/hr/attendance');
  const get = (id: string) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/attendance?companyId=${f.company.id}&view=site-access&personId=${f.person.id}`,
        { headers: { cookie: cookie(id) } }
      ),
    });
  for (const request of ['replay', 'read'] as const) {
    const revoked = randomUUID();
    await addSession(revoked);
    let dropped = false;
    q.batch = async function (statements: any[]) {
      if (
        !dropped &&
        statements.some((s: any) => /hr_company/i.test(s.toSQL?.().sql ?? ''))
      ) {
        dropped = true;
        await q.delete(authSession).where(eq(authSession.id, revoked));
      }
      return original.call(this, statements);
    };
    try {
      const response =
        request === 'read' ? await get(revoked) : await post(revoked);
      assert.equal(dropped, true);
      assert.equal(response.ok, false);
    } finally {
      q.batch = original;
    }
  }
  const visible = await get(fresh);
  assert.equal(visible.status, 200);
  assert.deepEqual((await visible.json()).data.siteIds, [f.site.id]);
  let changed = false;
  q.batch = async function (statements: any[]) {
    if (
      !changed &&
      statements.some((s: any) => /hr_company/i.test(s.toSQL?.().sql ?? ''))
    ) {
      changed = true;
      await q
        .update(hrAttendanceSiteAccess)
        .set({ siteIdsJson: '[]', version: 2 })
        .where(eq(hrAttendanceSiteAccess.companyId, f.company.id));
    }
    return original.call(this, statements);
  };
  try {
    const response = await get(fresh);
    assert.equal(changed, true);
    assert.equal(response.ok, false);
  } finally {
    q.batch = original;
  }
  const updated = await get(fresh);
  assert.equal(updated.status, 200);
  assert.deepEqual((await updated.json()).data.siteIds, []);
  const changedInput = {
    personId: f.person.id,
    mode: 'company_all',
    siteIds: [],
    version: 2,
    idempotencyKey: randomUUID(),
  };
  const postChange = (id: string) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/attendance', {
        method: 'POST',
        headers: {
          cookie: cookie(id),
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: f.company.id,
          action: 'site-access.save',
          data: changedInput,
        }),
      }),
    });
  const beforeUpdate = await q
    .select()
    .from(hrAttendanceSiteAccess)
    .where(eq(hrAttendanceSiteAccess.companyId, f.company.id));
  const priorAudit = await q
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.company.id));
  const revokedUpdate = randomUUID();
  await addSession(revokedUpdate);
  let updateInjected = false;
  q.batch = async function (statements: any[]) {
    if (
      !updateInjected &&
      statements.some((s: any) =>
        /update\s+["`]?hr_attendance_site_access/i.test(s.toSQL?.().sql ?? '')
      )
    ) {
      updateInjected = true;
      await q.delete(authSession).where(eq(authSession.id, revokedUpdate));
    }
    return original.call(this, statements);
  };
  try {
    const response = await postChange(revokedUpdate);
    assert.equal(updateInjected, true);
    assert.equal(response.ok, false);
  } finally {
    q.batch = original;
  }
  assert.deepEqual(
    await q
      .select()
      .from(hrAttendanceSiteAccess)
      .where(eq(hrAttendanceSiteAccess.companyId, f.company.id)),
    beforeUpdate
  );
  assert.deepEqual(
    await q
      .select()
      .from(hrAuditLog)
      .where(eq(hrAuditLog.companyId, f.company.id)),
    priorAudit
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, changedInput.idempotencyKey))
    ).length,
    0
  );
  const acceptedUpdate = await postChange(fresh);
  assert.equal(acceptedUpdate.status, 200);
  assert.equal((await acceptedUpdate.json()).data.mode, 'company_all');
});

test('face policy HTTP refuses a session revoked immediately before automatic mode is saved', async () => {
  const f = await fixture('employee', false);
  const { session: authSession } = await import('../src/config/db/schema');
  const { hrAttendanceFacePolicy } =
    await import('../src/config/db/hr-attendance-schema');
  const { hrAuditLog } = await import('../src/config/db/hr-core-schema');
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const { getAuth } = await import('../src/core/auth');
  const { POST } = await import('../src/routes/api/hr/attendance');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const q = db(),
    token = randomUUID();
  const addSession = async (id: string) =>
    q.insert(authSession).values({
      id,
      token: id,
      userId: f.admin.userId,
      expiresAt: new Date(realNow() + 3600000),
    });
  const cookie = (id: string) =>
    `${cookieName}=${encodeURIComponent(`${id}.${createHmac('sha256', process.env.AUTH_SECRET!).update(id).digest('base64')}`)}`;
  await addSession(token);
  const data = {
    mode: 'automatic',
    version: 1,
    confirmAutomaticRisk: true,
    automaticReason: 'Synthetic risk acknowledged',
    idempotencyKey: randomUUID(),
  };
  const post = (id: string) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/attendance', {
        method: 'POST',
        headers: {
          cookie: cookie(id),
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: f.company.id,
          action: 'face-policy.save',
          data,
        }),
      }),
    });
  const beforePolicy = await q
    .select()
    .from(hrAttendanceFacePolicy)
    .where(eq(hrAttendanceFacePolicy.companyId, f.company.id));
  const beforeAudit = await q
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.company.id));
  const original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (
      !injected &&
      statements.some((s: any) =>
        /update\s+["`]?hr_attendance_face_policy/i.test(s.toSQL?.().sql ?? '')
      )
    ) {
      injected = true;
      await q.delete(authSession).where(eq(authSession.id, token));
    }
    return original.call(this, statements);
  };
  try {
    const response = await post(token);
    assert.equal(injected, true);
    assert.equal(response.ok, false);
  } finally {
    q.batch = original;
  }
  assert.deepEqual(
    await q
      .select()
      .from(hrAttendanceFacePolicy)
      .where(eq(hrAttendanceFacePolicy.companyId, f.company.id)),
    beforePolicy
  );
  assert.deepEqual(
    await q
      .select()
      .from(hrAuditLog)
      .where(eq(hrAuditLog.companyId, f.company.id)),
    beforeAudit
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, data.idempotencyKey))
    ).length,
    0
  );
  const fresh = randomUUID();
  await addSession(fresh);
  const accepted = await post(fresh);
  assert.equal(accepted.status, 200);
  const value = (await accepted.json()).data;
  const retry = await post(fresh);
  assert.equal(retry.status, 200);
  assert.deepEqual((await retry.json()).data, value);
  const { GET } = await import('../src/routes/api/hr/attendance');
  const get = (id: string) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/attendance?companyId=${f.company.id}&view=face-policy`,
        { headers: { cookie: cookie(id) } }
      ),
    });
  for (const request of ['replay', 'read'] as const) {
    const revoked = randomUUID();
    await addSession(revoked);
    let dropped = false;
    q.batch = async function (statements: any[]) {
      if (
        !dropped &&
        statements.some((s: any) => /hr_company/i.test(s.toSQL?.().sql ?? ''))
      ) {
        dropped = true;
        await q.delete(authSession).where(eq(authSession.id, revoked));
      }
      return original.call(this, statements);
    };
    try {
      const response =
        request === 'read' ? await get(revoked) : await post(revoked);
      assert.equal(dropped, true);
      assert.equal(response.ok, false);
    } finally {
      q.batch = original;
    }
  }
  const readable = await get(fresh);
  assert.equal(readable.status, 200);
  assert.deepEqual((await readable.json()).data, value);
  let changed = false;
  q.batch = async function (statements: any[]) {
    if (
      !changed &&
      statements.some((s: any) => /hr_company/i.test(s.toSQL?.().sql ?? ''))
    ) {
      changed = true;
      await q
        .update(hrAttendanceFacePolicy)
        .set({ mode: 'review', version: 3 })
        .where(eq(hrAttendanceFacePolicy.companyId, f.company.id));
    }
    return original.call(this, statements);
  };
  try {
    const response = await get(fresh);
    assert.equal(changed, true);
    assert.equal(response.ok, false);
  } finally {
    q.batch = original;
  }
  const updated = await get(fresh);
  assert.equal(updated.status, 200);
  assert.deepEqual((await updated.json()).data, { mode: 'review', version: 3 });
});

test('revoking the administrator during automatic policy save leaves policy and audit unchanged', async () => {
  const f = await fixture();
  await attendanceCommand(f.admin, 'face-policy.save', {
    mode: 'review',
    version: 0,
    idempotencyKey: randomUUID(),
  });
  const { hrMembership, hrAuditLog } =
    await import('../src/config/db/hr-core-schema');
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const request = {
    mode: 'automatic',
    version: 1,
    confirmAutomaticRisk: true,
    automaticReason: 'Synthetic change',
    idempotencyKey: randomUUID(),
  };
  const database = db(),
    original = database.batch;
  let changed = false;
  database.batch = async function (statements: any[]) {
    if (
      !changed &&
      statements.some((statement) =>
        statement.toSQL?.().sql.includes('update "hr_attendance_face_policy"')
      )
    ) {
      changed = true;
      await db()
        .update(hrMembership)
        .set({ active: false })
        .where(eq(hrMembership.id, f.admin.membershipId));
    }
    return original.call(this, statements);
  };
  try {
    await assert.rejects(
      attendanceCommand(f.admin, 'face-policy.save', request)
    );
  } finally {
    database.batch = original;
  }
  assert.equal(changed, true);
  const { hrAttendanceFacePolicy } =
    await import('../src/config/db/hr-attendance-schema');
  const policy = await db()
    .select()
    .from(hrAttendanceFacePolicy)
    .where(eq(hrAttendanceFacePolicy.companyId, f.company.id));
  assert.equal(policy[0].mode, 'review');
  assert.equal(policy[0].version, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, request.idempotencyKey))
    ).length,
    0
  );
  const logs = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, f.company.id));
  assert.equal(
    logs.filter(
      (row: any) =>
        row.entityType === 'attendance_face_policy' &&
        row.reason === 'Synthetic change'
    ).length,
    0
  );
});

test('historical automatic face policy receipt remains replayable without new risk fields', async () => {
  const f = await fixture();
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const { stable } = await import('../src/modules/hr/operations/write');
  const historical = {
    mode: 'automatic',
    version: 0,
    idempotencyKey: randomUUID(),
  };
  await db()
    .insert(hrOperationReceipt)
    .values({
      id: randomUUID(),
      companyId: f.company.id,
      actorId: f.admin.userId,
      requestKey: historical.idempotencyKey,
      action: 'attendance.face-policy.save',
      fingerprint: stable(historical),
      resultJson: JSON.stringify({ mode: 'automatic', version: 1 }),
      createdAt: now,
    });
  assert.deepEqual(
    await attendanceCommand(f.admin, 'face-policy.save', historical),
    { mode: 'automatic', version: 1 }
  );
  await assert.rejects(
    attendanceCommand(f.ctx, 'face-policy.save', historical),
    /permission/i
  );
});

test('face review policy isolates companies, rejects legacy bypass, and holds modern attendance', async () => {
  const f = await fixture();
  const other = await fixture();
  const legacySession = await session(f, 'clock_in');
  const data = { mode: 'review', version: 0, idempotencyKey: randomUUID() };
  await assert.rejects(
    attendanceCommand(f.ctx, 'face-policy.save', data),
    /permission/i
  );
  assert.deepEqual(await getAttendance(f.admin, { view: 'face-policy' }), {
    mode: 'review',
    version: 0,
  });
  assert.deepEqual(await attendanceCommand(f.admin, 'face-policy.save', data), {
    mode: 'review',
    version: 1,
  });
  assert.deepEqual(await attendanceCommand(f.admin, 'face-policy.save', data), {
    mode: 'review',
    version: 1,
  });
  await assert.rejects(
    attendanceCommand(f.admin, 'face-policy.save', {
      ...data,
      idempotencyKey: randomUUID(),
    }),
    /changed/i
  );
  assert.deepEqual(await getAttendance(other.admin, { view: 'face-policy' }), {
    mode: 'review',
    version: 0,
  });
  assert.equal(
    (
      (await getAttendance(f.ctx, { view: 'configuration' })) as {
        faceReviewRequired?: boolean;
      }
    ).faceReviewRequired,
    true
  );
  assert.equal(
    (
      (await getAttendance(other.ctx, { view: 'configuration' })) as {
        faceReviewRequired?: boolean;
      }
    ).faceReviewRequired,
    true
  );
  await assert.rejects(verify(f, legacySession), /requires review/i);
  assert.equal((await rows(hrFacePunch, f)).length, 0);
  const input = evidence(f);
  const held = await verify(f, await session(f, 'clock_in', input), input);
  assert.equal(held.accepted, false);
  assert.equal(held.punch, null);
  assert.ok(
    held.attendance.receipt.reasonCodes.includes('face_review_required')
  );
  assert.equal((await rows(hrClockSession, f)).length, 0);
  assert.equal((await rows(hrFacePunch, f)).length, 0);
  async function approveHeld(eventId: string) {
    const source = await daySource(f.ctx, f.person.id, '2026-10-28');
    const correction = (await attendanceCommand(f.ctx, 'correction.submit', {
      personId: f.person.id,
      businessDate: '2026-10-28',
      sourceFingerprint: source.fingerprint,
      operations: [{ kind: 'accept_evidence', eventId, outcomeVersion: 1 }],
      reason: 'Independent synthetic review',
      attachmentIds: [],
      idempotencyKey: randomUUID(),
    })) as { id: string };
    await assert.rejects(
      attendanceCommand(f.ctx, 'correction.review', {
        id: correction.id,
        version: 1,
        decision: 'approved',
        reason: 'Self approval',
        idempotencyKey: randomUUID(),
      }),
      /own|permission/i
    );
    await attendanceCommand(f.admin, 'correction.review', {
      id: correction.id,
      version: 1,
      decision: 'approved',
      reason: 'Independent review',
      idempotencyKey: randomUUID(),
    });
  }
  await approveHeld(held.attendance.receipt.eventId);
  const [clock] = await rows(hrClockSession, f);
  assert.equal(clock.status, 'open');
  now += 3600000;
  const out = evidence(f, {
    device: input.device,
    clientSessionId: input.clientSessionId,
    serverClockId: clock.id,
    expectedClockVersion: clock.version,
  });
  const heldOut = await verify(f, await session(f, 'clock_out', out), out);
  assert.equal(heldOut.accepted, false);
  assert.ok(
    heldOut.attendance.receipt.reasonCodes.includes('face_review_required')
  );
  await approveHeld(heldOut.attendance.receipt.eventId);
  assert.equal((await rows(hrClockSession, f))[0].status, 'closed');
  assert.equal((await rows(hrTimesheet, f)).length, 0);
  await enableAutomatic(other);
  const acceptedOther = await verify(other, await session(other, 'clock_in'));
  assert.equal(acceptedOther.accepted, true);
  assert.equal((await rows(hrFacePunch, other)).length, 1);
});

test('selected multiple sites are allowed while an explicit empty selection denies new face sessions', async () => {
  const f = await fixture();
  const second = await coreCommand(f.admin, 'site.save', {
    name: 'Second allowed site',
  });
  const third = await coreCommand(f.admin, 'site.save', {
    name: 'Unselected site',
  });
  await access(f, [f.site.id, second.id]);
  await session(f, 'clock_in');
  await session(f, 'clock_in', undefined, second.id);
  await assert.rejects(session(f, 'clock_in', undefined, third.id));
  await access(f, [], 1);
  await assert.rejects(session(f, 'clock_in'));
  await assert.rejects(session(f, 'clock_in', undefined, second.id));
  assert.equal((await rows(hrClockSession, f)).length, 0);
});

test('revocation during recognition invalidates a pending legacy clock-in without weakening payroll safety', async () => {
  const f = await fixture();
  await access(f, [f.site.id]);
  const s = await session(f, 'clock_in');
  let release!: () => void;
  verificationGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    verificationEntered = resolve;
  });
  const pending = verify(f, s),
    rejection = assert.rejects(pending);
  try {
    await entered;
    await access(f, [], 1);
  } finally {
    release();
  }
  await rejection;
  assert.equal((await rows(hrClockSession, f)).length, 0);
  assert.equal((await rows(hrFacePunch, f)).length, 0);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('unusable legacy advisory fence gives review evidence rather than effective face attendance', async () => {
  const f = await fixture();
  await enableAutomatic(f);
  const ids = await requiredFence(f);
  const { hrAttendanceFence } =
    await import('../src/config/db/hr-attendance-schema');
  const [row] = await db()
    .select()
    .from(hrAttendanceFence)
    .where(eq(hrAttendanceFence.id, ids.fenceId));
  const definition = {
    ...JSON.parse(row.definitionJson),
    mode: 'advisory',
    radiusMeters: 40000000,
  };
  await db()
    .update(hrAttendanceFence)
    .set({ definitionJson: JSON.stringify(definition) })
    .where(eq(hrAttendanceFence.id, ids.fenceId));
  const discovery = (await attendanceCommand(f.ctx, 'sites.discover', {
    location: gps(),
    page: 1,
    pageSize: 50,
  })) as any;
  const site = discovery.items.find((item: any) => item.id === f.site.id);
  assert.equal(discovery.unfencedFaceReview, true);
  assert.equal(site.fence.definition.mode, 'advisory');
  assert.equal(site.eligible, false);
  assert.equal(site.location.disposition, 'warning');
  assert.ok(site.location.flags.includes('fence_not_configured'));
  const start = evidence(f, { ...ids, location: gps() });
  const held = await verify(f, await session(f, 'clock_in', start), start);
  assert.equal(held.attendance.receipt.disposition, 'review_required');
  assert.ok(
    held.attendance.receipt.reasonCodes.includes('location_review_required')
  );
  assert.equal((await rows(hrClockSession, f)).length, 0);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('modern unfenced face clock-ins are held under automatic and review policies without preventing clock-out evidence', async () => {
  for (const legacyPolicy of [true, false]) {
    const f = await fixture('employee', legacyPolicy);
    if (legacyPolicy) await enableAutomatic(f);
    const discovery = (await attendanceCommand(f.ctx, 'sites.discover', {
      location: { status: 'not_requested' },
      page: 1,
      pageSize: 50,
    })) as any;
    const site = discovery.items.find((item: any) => item.id === f.site.id);
    assert.equal(discovery.unfencedFaceReview, true);
    assert.equal(site.fence, null);
    assert.equal(site.eligible, false);
    const start = evidence(f);
    const held = await verify(f, await session(f, 'clock_in', start), start);
    assert.equal(held.attendance.receipt.disposition, 'review_required');
    assert.ok(
      held.attendance.receipt.reasonCodes.includes('location_review_required')
    );
    assert.equal((await rows(hrClockSession, f)).length, 0);
    assert.equal((await rows(hrFacePunch, f)).length, 0);
    assert.equal((await rows(hrTimesheet, f)).length, 0);
    now += 3600000;
    const out = evidence(f, {
      clientSessionId: start.clientSessionId,
      device: start.device,
    });
    const heldOut = await verify(f, await session(f, 'clock_out', out), out);
    assert.equal(heldOut.attendance.receipt.disposition, 'review_required');
    assert.ok(
      heldOut.attendance.receipt.reasonCodes.includes('pending_clock_in_review')
    );
    assert.equal((await rows(hrClockSession, f)).length, 0);
    assert.equal((await rows(hrTimesheet, f)).length, 0);
    const before = await daySource(f.ctx, f.person.id, '2026-10-28');
    const correction = (await attendanceCommand(f.ctx, 'correction.submit', {
      personId: f.person.id,
      businessDate: '2026-10-28',
      sourceFingerprint: before.fingerprint,
      operations: [held, heldOut].map((r) => ({
        kind: 'accept_evidence',
        eventId: r.attendance.receipt.eventId,
        outcomeVersion: 1,
      })),
      reason: 'Synthetic independent review',
      attachmentIds: [],
      idempotencyKey: randomUUID(),
    })) as { id: string };
    await assert.rejects(() =>
      attendanceCommand(f.ctx, 'correction.review', {
        id: correction.id,
        version: 1,
        decision: 'approved',
        reason: 'self',
        idempotencyKey: randomUUID(),
      })
    );
    await attendanceCommand(f.admin, 'correction.review', {
      id: correction.id,
      version: 1,
      decision: 'approved',
      reason: 'Independent review',
      idempotencyKey: randomUUID(),
    });
    const [clock] = await rows(hrClockSession, f);
    assert.equal(clock.status, 'closed');
    assert.equal(clock.endedAt! - clock.startedAt, 3600000);
    assert.equal((await rows(hrTimesheet, f)).length, 0);
  }
});

test('a reviewed modern unfenced clock-in cannot be closed by legacy face clock-out', async () => {
  const f = await fixture();
  const start = evidence(f);
  const held = await verify(f, await session(f, 'clock_in', start), start);
  assert.equal(held.attendance.receipt.disposition, 'review_required');
  const before = await daySource(f.ctx, f.person.id, '2026-10-28');
  const correction = (await attendanceCommand(f.ctx, 'correction.submit', {
    personId: f.person.id,
    businessDate: '2026-10-28',
    sourceFingerprint: before.fingerprint,
    operations: [
      {
        kind: 'accept_evidence',
        eventId: held.attendance.receipt.eventId,
        outcomeVersion: 1,
      },
    ],
    reason: 'Synthetic review',
    attachmentIds: [],
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await attendanceCommand(f.admin, 'correction.review', {
    id: correction.id,
    version: 1,
    decision: 'approved',
    reason: 'Independent review',
    idempotencyKey: randomUUID(),
  });
  const [clock] = await rows(hrClockSession, f);
  assert.equal(clock.status, 'open');
  now += 3600000;
  const sessionsBefore = (await rows(hrFaceSession, f)).length;
  const callsBefore = verificationCalls;
  await assert.rejects(session(f, 'clock_out'), /location evidence/i);
  assert.equal((await rows(hrFaceSession, f)).length, sessionsBefore);
  assert.equal(verificationCalls, callsBefore);
  await enableAutomatic(f);
  // A session issued by an older server remains subject to the final check.
  const legacy = { sessionId: randomUUID() };
  await db()
    .insert(hrFaceSession)
    .values({
      id: legacy.sessionId,
      companyId: f.company.id,
      personId: f.person.id,
      userId: f.ctx.userId,
      purpose: 'clock_out',
      siteId: f.site.id,
      profileVersion: 1,
      createdAt: now,
      expiresAt: now + 300000,
    });
  await assert.rejects(verify(f, legacy), /location evidence/i);
  assert.equal((await rows(hrClockSession, f))[0].status, 'open');
  assert.equal((await rows(hrTimesheet, f)).length, 0);
  const out = evidence(f, {
    clientSessionId: start.clientSessionId,
    device: start.device,
    serverClockId: clock.id,
    expectedClockVersion: clock.version,
  });
  const modern = await verify(f, await session(f, 'clock_out', out), out);
  assert.equal(modern.attendance.receipt.disposition, 'review_required');
  assert.equal((await rows(hrClockSession, f))[0].status, 'open');
  const after = await daySource(f.ctx, f.person.id, '2026-10-28');
  const outCorrection = (await attendanceCommand(f.ctx, 'correction.submit', {
    personId: f.person.id,
    businessDate: '2026-10-28',
    sourceFingerprint: after.fingerprint,
    operations: [
      {
        kind: 'accept_evidence',
        eventId: modern.attendance.receipt.eventId,
        outcomeVersion: 1,
      },
    ],
    reason: 'Synthetic clock-out review',
    attachmentIds: [],
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await assert.rejects(
    attendanceCommand(f.ctx, 'correction.review', {
      id: outCorrection.id,
      version: 1,
      decision: 'approved',
      reason: 'Self review',
      idempotencyKey: randomUUID(),
    })
  );
  await attendanceCommand(f.admin, 'correction.review', {
    id: outCorrection.id,
    version: 1,
    decision: 'approved',
    reason: 'Independent review',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await rows(hrClockSession, f))[0].status, 'closed');
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('legacy clock-out session is not issued when its clock changes after preflight', async () => {
  const f = await fixture();
  await enableAutomatic(f);
  await verify(f, await session(f, 'clock_in'));
  const [clock] = await rows(hrClockSession, f);
  const count = (await rows(hrFaceSession, f)).length;
  const database = db(),
    originalBatch = database.batch;
  let changed = false;
  database.batch = async function (statements: any[]) {
    if (
      !changed &&
      statements.some((s) =>
        s.toSQL?.().sql.includes('insert into "hr_face_session"')
      )
    ) {
      changed = true;
      await database
        .update(hrClockSession)
        .set({ version: clock.version + 1 })
        .where(eq(hrClockSession.id, clock.id));
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(session(f, 'clock_out'));
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(changed, true);
  assert.equal((await rows(hrFaceSession, f)).length, count);
  assert.equal((await rows(hrClockSession, f))[0].status, 'open');
});

test('default legacy cutoff blocks new and in-flight clock-ins but preserves receipt replay and existing clock-out', async () => {
  const active = await fixture();
  const pending = await fixture();
  const modern = await fixture();
  await enableAutomatic(active);
  await enableAutomatic(pending);
  const inSession = await session(active, 'clock_in');
  const started = await verify(active, inSession);
  assert.equal(started.accepted, true);
  const pendingSession = await session(pending, 'clock_in');
  const before = verificationCalls;
  delete process.env.FACE_ALLOW_LEGACY_CLOCK_IN;
  try {
    for (const setting of [undefined, 'false', 'TRUE', '1']) {
      if (setting === undefined) delete process.env.FACE_ALLOW_LEGACY_CLOCK_IN;
      else process.env.FACE_ALLOW_LEGACY_CLOCK_IN = setting;
      await assert.rejects(
        () => session(pending, 'clock_in'),
        /Update the app/
      );
    }
    delete process.env.FACE_ALLOW_LEGACY_CLOCK_IN;
    await assert.rejects(
      () => verify(pending, pendingSession),
      /Update the app/
    );
    assert.equal(verificationCalls, before);
    assert.equal((await rows(hrClockSession, pending)).length, 0);
    assert.deepEqual(await verify(active, inSession), started);
    const evidenceInput = evidence(modern);
    const held = await verify(
      modern,
      await session(modern, 'clock_in', evidenceInput),
      evidenceInput
    );
    assert.equal(held.attendance.receipt.disposition, 'review_required');
    now += 3600000;
    const closed = await verify(active, await session(active, 'clock_out'));
    assert.equal(closed.accepted, true);
    assert.equal(closed.clock.openSession, null);
  } finally {
    process.env.FACE_ALLOW_LEGACY_CLOCK_IN = 'true';
  }
});

test('default company sites accept legacy raw attendance without assignment and never derive unauthorized payroll drafts', async () => {
  const f = await fixture();
  await enableAutomatic(f);
  const started = await verify(f, await session(f, 'clock_in'));
  assert.equal(started.accepted, true);
  now += 3 * 3600000;
  const outSession = await session(f, 'clock_out');
  const closed = await verify(f, outSession);
  assert.equal(closed.accepted, true);
  assert.equal(closed.clock.openSession, null);
  assert.equal(closed.requiresTimeReview, true);
  assert.deepEqual(closed.timesheetDraftIds, []);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
  assert.equal((await rows(hrFacePunch, f)).length, 2);
  const calls = verificationCalls;
  assert.deepEqual(await verify(f, outSession), closed);
  assert.equal(verificationCalls, calls);
  assert.equal((await rows(hrFacePunch, f)).length, 2);
});

for (const variant of ['legacy', 'evidence'] as const)
  test(`bound foreman without self-assignment closes their ${variant} face shift after site revocation and deactivation`, async () => {
    const f = await fixture('foreman');
    await enableAutomatic(f);
    const fence = variant === 'evidence' ? await requiredFence(f) : null;
    const startEvidence = fence
      ? evidence(f, { ...fence, location: gps() })
      : undefined;
    assert.equal((await rows(hrAssignment, f)).length, 0);
    const started = await verify(
      f,
      await session(f, 'clock_in', startEvidence),
      startEvidence
    );
    assert.equal(started.accepted, true);
    await access(f, []);
    await db()
      .update(hrSite)
      .set({ status: 'inactive' })
      .where(eq(hrSite.id, f.site.id));
    await db()
      .update(hrPerson)
      .set({ status: 'inactive' })
      .where(eq(hrPerson.id, f.person.id));
    now += 3 * 3600000;
    const endEvidence = startEvidence
      ? evidence(f, {
          ...fence,
          clientSessionId: startEvidence.clientSessionId,
          serverClockId: started.clock.openSession.id,
          expectedClockVersion: started.clock.openSession.version,
          location: gps(),
        })
      : undefined;
    const another = await coreCommand(f.admin, 'site.save', {
      name: 'Different foreman site',
    });
    await assert.rejects(
      session(f, 'clock_out', endEvidence, another.id),
      /where you clocked in/
    );
    if (fence)
      await assert.rejects(session(f, 'clock_out'), /location evidence/);
    assert.equal(verificationCalls, 1);
    const outSession = await session(f, 'clock_out', endEvidence);
    const closed = await verify(f, outSession, endEvidence);
    assert.equal(closed.accepted, true);
    assert.equal(closed.clock.openSession, null);
    assert.equal(closed.requiresTimeReview, true);
    assert.deepEqual(closed.timesheetDraftIds, []);
    const [clock] = await rows(hrClockSession, f);
    assert.equal(clock.status, 'closed');
    assert.equal(clock.endedAt, now);
    assert.equal(clock.siteId, f.site.id);
    assert.equal((await rows(hrAssignment, f)).length, 0);
    assert.equal((await rows(hrTimesheet, f)).length, 0);
    assert.equal((await rows(hrFacePunch, f)).length, 2);
    assert.deepEqual(await verify(f, outSession, endEvidence), closed);
    assert.equal(verificationCalls, 2);
    await assert.rejects(session(f, 'clock_in', endEvidence), /inactive/);
    await assert.rejects(
      session(f, 'clock_out', endEvidence),
      /Clock in before clocking out/
    );
  });

test('evidence path accepts unassigned default site and keeps GPS and identity results separate', async () => {
  const f = await fixture(),
    fence = await requiredFence(f);
  await enableAutomatic(f);
  const input = evidence(f, { ...fence, location: gps() });
  const result = await verify(f, await session(f, 'clock_in', input), input);
  assert.equal(result.accepted, true);
  assert.equal(result.identityVerification.accepted, true);
  assert.equal(result.attendance.receipt.disposition, 'accepted');
  const [record] = await rows(hrAttendanceEventOutcome, f);
  const location = JSON.parse(record.locationResultJson);
  assert.equal(location.identityVerified, false);
  assert.equal(location.geometry, 'within');
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('face sessions reject foreign or invented sites and inactive sites before inference', async () => {
  const f = await fixture(),
    foreign = await fixture();
  await assert.rejects(session(f, 'clock_in', undefined, foreign.site.id));
  await assert.rejects(session(f, 'clock_in', undefined, randomUUID()));
  await db()
    .update(hrSite)
    .set({ status: 'inactive' })
    .where(eq(hrSite.id, f.site.id));
  await assert.rejects(session(f, 'clock_in'));
  assert.equal(verificationCalls, 0);
  assert.equal((await rows(hrFaceSession, f)).length, 0);
});

test('required location is checked at session creation for missing, denied, stale, low accuracy and outside fixes', async () => {
  const f = await fixture(),
    fence = await requiredFence(f);
  await assert.rejects(session(f, 'clock_in'));
  for (const location of [
    { status: 'denied' },
    { status: 'unavailable' },
    gps({ capturedAt: now - 61000 }),
    gps({ accuracyMeters: 31 }),
    gps({ latitude: 1.4 }),
    gps({ ageAtCaptureMs: 60000 }),
  ])
    await assert.rejects(
      session(f, 'clock_in', evidence(f, { ...fence, location }))
    );
  assert.equal(verificationCalls, 0);
  assert.equal((await rows(hrFaceSession, f)).length, 0);
});

test('session location evidence captured for a different employee is rejected before a session exists', async () => {
  const f = await fixture(),
    other = await fixture();
  // Unfenced site: evidence is optional, but a stale binding must still not open a session.
  await assert.rejects(
    session(f, 'clock_in', evidence(f, { expectedPersonId: other.person.id })),
    (error: any) =>
      error.status === 403 && /Attendance identity changed/.test(error.message)
  );
  const fence = await requiredFence(f);
  for (const expectedPersonId of [other.person.id, undefined])
    await assert.rejects(
      session(
        f,
        'clock_in',
        evidence(f, { ...fence, location: gps(), expectedPersonId })
      )
    );
  assert.equal(verificationCalls, 0);
  assert.equal((await rows(hrFaceSession, f)).length, 0);
});

test('an evidence-bearing unfenced session cannot downgrade to legacy verification', async () => {
  const f = await fixture();
  const input = evidence(f);
  const s = await session(f, 'clock_in', input);
  const before = verificationCalls;
  await assert.rejects(verify(f, s), /requires attendance location evidence/);
  assert.equal(verificationCalls, before);
  assert.equal((await rows(hrClockSession, f)).length, 0);
  const held = await verify(f, s, input);
  assert.equal(held.attendance.receipt.disposition, 'review_required');
  assert.ok(
    held.attendance.receipt.reasonCodes.includes('location_review_required')
  );
  assert.equal((await rows(hrClockSession, f)).length, 0);
});

test('omitting final location evidence cannot bypass a configured fence after a valid session', async () => {
  const f = await fixture(),
    fence = await requiredFence(f);
  const s = await session(
    f,
    'clock_in',
    evidence(f, { ...fence, location: gps() })
  );
  await assert.rejects(verify(f, s), /location evidence/);
  assert.equal((await rows(hrClockSession, f)).length, 0);
});

test('site deactivation during provider inference prevents a legacy clock-in commit', async () => {
  const f = await fixture(),
    s = await session(f, 'clock_in');
  let release!: () => void;
  verificationGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    verificationEntered = resolve;
  });
  const pending = verify(f, s),
    rejection = assert.rejects(pending);
  try {
    await entered;
    await db()
      .update(hrSite)
      .set({ status: 'inactive' })
      .where(eq(hrSite.id, f.site.id));
  } finally {
    release();
  }
  await rejection;
  assert.equal((await rows(hrClockSession, f)).length, 0);
  assert.equal((await rows(hrFacePunch, f)).length, 0);
});

test('session atomic guard detects site deactivation after preparation but before insertion', async () => {
  const f = await fixture(),
    database = db(),
    originalBatch = database.batch;
  let stopped = false;
  database.batch = async function (statements: any[]) {
    if (!stopped) {
      stopped = true;
      await database
        .update(hrSite)
        .set({ status: 'inactive' })
        .where(eq(hrSite.id, f.site.id));
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(session(f, 'clock_in'));
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(stopped, true);
  assert.equal((await rows(hrFaceSession, f)).length, 0);
});

test('two offline site sessions exclude the gap and never create unassigned payroll time', async () => {
  const f = await fixture();
  const siteB = await coreCommand(f.admin, 'site.save', {
    name: 'Synthetic site B',
  });
  const installation = randomUUID(),
    firstKey = randomUUID(),
    secondKey = randomUUID();
  const make = (
    kind: 'clock_in' | 'clock_out',
    siteId: string,
    at: number,
    key: string
  ) => ({
    clientEventId: randomUUID(),
    clientSessionId: key,
    expectedPersonId: f.person.id,
    kind,
    siteId,
    deviceCapturedAt: at,
    device: { installationId: installation, platform: 'android' as const },
    location: { status: 'not_requested' as const },
  });
  const first = await syncEvents(f.ctx, {
    events: [
      make('clock_in', f.site.id, now - 150 * 60000, firstKey),
      make('clock_out', f.site.id, now - 90 * 60000, firstKey),
    ],
  });
  assert.ok(
    first.items.every((item) => item.disposition === 'accepted'),
    JSON.stringify(first)
  );
  const second = await syncEvents(f.ctx, {
    events: [
      make('clock_in', siteB.id, now - 60 * 60000, secondKey),
      make('clock_out', siteB.id, now, secondKey),
    ],
  });
  assert.ok(
    second.items.every((item) => item.disposition === 'accepted'),
    JSON.stringify(second)
  );
  const clocks = (await rows(hrClockSession, f)).sort(
    (a: any, b: any) => a.startedAt - b.startedAt
  );
  assert.equal(clocks.length, 2);
  assert.deepEqual(
    clocks.map((c: any) => c.siteId),
    [f.site.id, siteB.id]
  );
  assert.deepEqual(
    clocks.map((c: any) => (c.endedAt - c.startedAt) / 60000),
    [60, 60]
  );
  assert.equal((clocks[1].startedAt - clocks[0].endedAt) / 60000, 30);
  assert.equal(second.openClock, null);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('an offline start at another site cannot open a second simultaneous clock', async () => {
  const f = await fixture();
  const siteB = await coreCommand(f.admin, 'site.save', {
    name: 'Synthetic competing site',
  });
  const installationId = randomUUID();
  const makeStart = (siteId: string) => ({
    clientEventId: randomUUID(),
    clientSessionId: randomUUID(),
    expectedPersonId: f.person.id,
    kind: 'clock_in' as const,
    siteId,
    deviceCapturedAt: now,
    device: { installationId, platform: 'android' as const },
    location: { status: 'not_requested' as const },
  });
  const first = await syncEvents(f.ctx, { events: [makeStart(f.site.id)] });
  assert.equal(first.items[0].disposition, 'accepted');
  const competing = await syncEvents(f.ctx, { events: [makeStart(siteB.id)] });
  assert.notEqual(competing.items[0].disposition, 'accepted');
  const clocks = await rows(hrClockSession, f);
  assert.equal(clocks.length, 1);
  assert.equal(clocks[0].siteId, f.site.id);
  assert.equal(clocks[0].endedAt, null);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('stopped original site still closes a long cross-midnight unassigned shift; switching sites is denied', async () => {
  const f = await fixture();
  await enableAutomatic(f);
  now = Date.parse('2026-10-28T15:30:00Z');
  await verify(f, await session(f, 'clock_in'));
  await access(f, []);
  await db()
    .update(hrSite)
    .set({ status: 'inactive' })
    .where(eq(hrSite.id, f.site.id));
  const another = await coreCommand(f.admin, 'site.save', {
    name: 'Different site',
  });
  await assert.rejects(
    session(f, 'clock_out', undefined, another.id),
    /where you clocked in/
  );
  now += 25 * 3600000;
  const closed = await verify(f, await session(f, 'clock_out'));
  assert.equal(closed.accepted, true);
  assert.equal(closed.clock.openSession, null);
  assert.deepEqual(closed.timesheetDraftIds, []);
  const [clock] = await rows(hrClockSession, f);
  assert.equal(clock.endedAt, now);
  assert.equal(clock.status, 'closed');
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('final GPS evidence is re-evaluated and held separately even after an initially valid session', async () => {
  const f = await fixture(),
    fence = await requiredFence(f);
  const input = evidence(f, { ...fence, location: gps() });
  const s = await session(f, 'clock_in', input);
  const payload = {
    sessionId: s.sessionId,
    imageBase64: freshImage(),
    attendanceEvidence: { ...input, location: { status: 'denied' } },
  };
  const result = (await faceCommand(f.ctx, 'verify', payload)) as any;
  assert.equal(result.identityVerification.accepted, true);
  assert.equal(result.accepted, false);
  assert.equal(result.attendance.receipt.disposition, 'review_required');
  assert.equal(result.punch, null);
  // Simulate a completed response saved by the earlier implementation: its
  // provisional ID never had a corresponding row in hrFacePunch.
  await db()
    .update(hrFaceSession)
    .set({
      resultJson: JSON.stringify({ ...result, punch: { id: randomUUID() } }),
    })
    .where(eq(hrFaceSession.id, s.sessionId));
  const replay = (await faceCommand(f.ctx, 'verify', payload)) as any;
  assert.equal(replay.punch, null);
  assert.equal(
    replay.attendance.receipt.eventId,
    result.attendance.receipt.eventId
  );
  const events = await rows(hrAttendanceEvent, f);
  assert.equal(events.length, 1);
  assert.equal(events[0].legacyFacePunchId, null);
  assert.equal((await rows(hrClockSession, f)).length, 0);
  assert.equal((await rows(hrFacePunch, f)).length, 0);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('revocation during face recognition retains raw evidence for review without starting a clock or payroll input', async () => {
  const f = await fixture(),
    fence = await requiredFence(f);
  const input = evidence(f, { ...fence, location: gps() });
  const s = await session(f, 'clock_in', input);
  let release!: () => void;
  verificationGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    verificationEntered = resolve;
  });
  const pending = verify(f, s, input);
  try {
    await entered;
    await access(f, []);
  } finally {
    release();
  }
  const result = await pending;
  assert.equal(result.identityVerification.accepted, true);
  assert.equal(result.accepted, false);
  assert.equal(result.attendance.receipt.disposition, 'review_required');
  assert.ok(
    result.attendance.receipt.reasonCodes.includes('attendance_site_denied')
  );
  assert.equal((await rows(hrAttendanceEvent, f)).length, 1);
  assert.equal((await rows(hrClockSession, f)).length, 0);
  assert.equal((await rows(hrFacePunch, f)).length, 0);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

test('held face clock-in requires independent correction before the same shift can close', async () => {
  const f = await fixture(),
    fence = await requiredFence(f);
  await enableAutomatic(f);
  const input = evidence(f, { ...fence, location: gps() });
  const started = await session(f, 'clock_in', input);
  const held = await verify(f, started, {
    ...input,
    location: { status: 'denied' },
  });
  assert.equal(held.identityVerification.accepted, true);
  assert.equal(held.accepted, false);
  assert.equal(held.attendance.receipt.disposition, 'review_required');
  const eventId = held.attendance.receipt.eventId;
  const [raw] = await rows(hrAttendanceEvent, f);
  assert.equal(raw.id, eventId);
  assert.equal((await rows(hrClockSession, f)).length, 0);
  assert.equal((await rows(hrFacePunch, f)).length, 0);
  const before = await daySource(f.ctx, f.person.id, '2026-10-28');
  const correction = (await attendanceCommand(f.ctx, 'correction.submit', {
    personId: f.person.id,
    businessDate: '2026-10-28',
    sourceFingerprint: before.fingerprint,
    operations: [{ kind: 'accept_evidence', eventId, outcomeVersion: 1 }],
    reason: 'Synthetic independent attendance review',
    attachmentIds: [],
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await assert.rejects(
    attendanceCommand(f.ctx, 'correction.review', {
      id: correction.id,
      version: 1,
      decision: 'approved',
      reason: 'Self approval',
      idempotencyKey: randomUUID(),
    }),
    /own|permission/i
  );
  assert.equal((await rows(hrClockSession, f)).length, 0);
  await attendanceCommand(f.admin, 'correction.review', {
    id: correction.id,
    version: 1,
    decision: 'approved',
    reason: 'Verified by separate reviewer',
    idempotencyKey: randomUUID(),
  });
  const detail = (await getAttendance(f.ctx, {
    view: 'event',
    id: eventId,
  })) as any;
  assert.equal(detail.effective.correctionId, correction.id);
  assert.equal(detail.location.identityVerified, false);
  assert.ok(detail.location.flags.includes('location_denied'));
  const [clock] = await rows(hrClockSession, f);
  assert.equal(clock.status, 'open');
  assert.equal((await rows(hrFacePunch, f)).length, 0);
  now += 3 * 3600000;
  const out = evidence(f, {
    ...fence,
    device: input.device,
    clientSessionId: input.clientSessionId,
    serverClockId: clock.id,
    expectedClockVersion: clock.version,
    location: gps(),
  });
  const outSession = await session(f, 'clock_out', out);
  const outPayload = {
    sessionId: outSession.sessionId,
    imageBase64: freshImage(),
    attendanceEvidence: out,
  };
  const finished = (await faceCommand(f.ctx, 'verify', outPayload)) as any;
  assert.equal(finished.accepted, true);
  assert.equal(finished.attendance.receipt.disposition, 'accepted');
  assert.ok(finished.punch?.id);
  assert.equal(finished.clock.openSession, null);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
  const [closed] = await rows(hrClockSession, f);
  assert.equal(closed.status, 'closed');
  const punches = await rows(hrFacePunch, f);
  assert.equal(punches.length, 1);
  assert.equal(finished.punch.id, punches[0].id);
  const replayedOut = (await faceCommand(f.ctx, 'verify', outPayload)) as any;
  assert.equal(replayedOut.punch.id, punches[0].id);
  const allEvents = await rows(hrAttendanceEvent, f);
  assert.equal(
    allEvents.find((event: any) => event.id === eventId).legacyFacePunchId,
    null
  );
  assert.equal(
    allEvents.find((event: any) => event.kind === 'clock_out')
      .legacyFacePunchId,
    punches[0].id
  );
});

test('a GPS fix that expires after session creation cannot use a backdated capture time at final verification', async () => {
  const f = await fixture(),
    fence = await requiredFence(f);
  const input = evidence(f, { ...fence, location: gps() });
  const s = await session(f, 'clock_in', input);
  now += 61000;
  const result = await verify(f, s, input);
  assert.equal(result.identityVerification.accepted, true);
  assert.equal(result.accepted, false);
  assert.equal(result.attendance.receipt.disposition, 'review_required');
  const [record] = await rows(hrAttendanceEventOutcome, f);
  assert.ok(
    JSON.parse(record.locationResultJson).flags.includes('location_stale')
  );
  assert.equal((await rows(hrClockSession, f)).length, 0);
  assert.equal((await rows(hrTimesheet, f)).length, 0);
});

for (const variant of ['legacy', 'evidence'] as const) {
  test(`final ${variant} atomic guard rejects revocation after preparation without partial writes`, async () => {
    const f = await fixture();
    await enableAutomatic(f);
    const boundary =
      variant === 'evidence' ? await requiredFence(f) : undefined;
    const input = boundary
      ? evidence(f, { ...boundary, location: gps() })
      : undefined;
    const s = await session(f, 'clock_in', input);
    const database = db(),
      originalBatch = database.batch;
    let revoked = false;
    database.batch = async function (statements: any[]) {
      if (
        !revoked &&
        statements.some((statement) =>
          statement.toSQL?.().sql.includes('insert into "hr_face_punch"')
        )
      ) {
        revoked = true;
        await access(f, []);
      }
      return originalBatch.call(this, statements);
    };
    try {
      await assert.rejects(verify(f, s, input));
    } finally {
      database.batch = originalBatch;
    }
    assert.equal(revoked, true);
    assert.equal((await rows(hrClockSession, f)).length, 0);
    assert.equal((await rows(hrFacePunch, f)).length, 0);
    assert.equal((await rows(hrAttendanceEvent, f)).length, 0);
    assert.equal((await rows(hrTimesheet, f)).length, 0);
    const [stored] = await rows(hrFaceSession, f);
    assert.equal(stored.status, 'failed');
  });
}

for (const variant of ['legacy', 'evidence'] as const) {
  test(`face policy changes after ${variant} preparation abort without a partial clock`, async () => {
    const f = await fixture();
    await enableAutomatic(f);
    const boundary =
      variant === 'evidence' ? await requiredFence(f) : undefined;
    const input = boundary
      ? evidence(f, { ...boundary, location: gps() })
      : undefined;
    const s = await session(f, 'clock_in', input);
    const database = db(),
      originalBatch = database.batch;
    let changed = false;
    database.batch = async function (statements: any[]) {
      if (
        !changed &&
        statements.some((statement) =>
          statement.toSQL?.().sql.includes('insert into "hr_face_punch"')
        )
      ) {
        changed = true;
        await attendanceCommand(f.admin, 'face-policy.save', {
          mode: 'review',
          version: 1,
          idempotencyKey: randomUUID(),
        });
      }
      return originalBatch.call(this, statements);
    };
    try {
      await assert.rejects(verify(f, s, input));
    } finally {
      database.batch = originalBatch;
    }
    assert.equal(changed, true);
    assert.equal((await rows(hrClockSession, f)).length, 0);
    assert.equal((await rows(hrFacePunch, f)).length, 0);
    assert.equal((await rows(hrAttendanceEvent, f)).length, 0);
  });
}

test('policy changed from review to automatic during preparation does not silently apply the old decision', async () => {
  const f = await fixture();
  await attendanceCommand(f.admin, 'face-policy.save', {
    mode: 'review',
    version: 0,
    idempotencyKey: randomUUID(),
  });
  const input = evidence(f),
    s = await session(f, 'clock_in', input);
  const database = db(),
    originalBatch = database.batch;
  let changed = false;
  database.batch = async function (statements: any[]) {
    if (
      !changed &&
      statements.some((statement) =>
        statement.toSQL?.().sql.includes('insert into "hr_attendance_event"')
      )
    ) {
      changed = true;
      await attendanceCommand(f.admin, 'face-policy.save', {
        mode: 'automatic',
        version: 1,
        confirmAutomaticRisk: true,
        automaticReason: 'Synthetic risk decision',
        idempotencyKey: randomUUID(),
      });
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(verify(f, s, input));
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(changed, true);
  assert.equal((await rows(hrClockSession, f)).length, 0);
  assert.equal((await rows(hrAttendanceEvent, f)).length, 0);
});

test('site discovery HTTP handles a multi-page authorized snapshot without exposing proof', async (t) => {
  Date.now = realNow;
  t.after(() => {
    Date.now = () => now;
  });
  const f = await fixture();
  const q = db();
  for (let start = 0; start < 250; start += 10) {
    await q.insert(hrSite).values(
      Array.from({ length: 10 }, (_, offset) => ({
        id: randomUUID(),
        companyId: f.company.id,
        name: `Synthetic location ${start + offset}`,
        createdAt: realNow(),
        updatedAt: realNow(),
      }))
    );
  }
  const { session: authSession } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { POST } = await import('../src/routes/api/hr/attendance');
  const token = randomUUID();
  await q.insert(authSession).values({
    id: token,
    token,
    userId: f.ctx.userId,
    expiresAt: new Date(realNow() + 3600000),
  });
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const response = await POST({
    request: new Request('http://localhost:3000/api/hr/attendance', {
      method: 'POST',
      headers: {
        cookie: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        companyId: f.company.id,
        action: 'sites.discover',
        data: { location: { status: 'not_requested' }, page: 2, pageSize: 50 },
      }),
    }),
  });
  assert.equal(response.status, 200);
  const value = (await response.json()).data;
  assert.equal(value.total, 251);
  assert.equal(value.items.length, 50);
  assert.equal(value.page, 2);
  assert.equal(Object.hasOwn(value, 'proof'), false);
});
