import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';

// Opt-in real-model integration; public fixed test images only, no employees.
const dir = await mkdtemp(join(tmpdir(), 'workpass-face-site-real-'));
const port = await new Promise<number>((ok, fail) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const address = server.address();
    if (!address || typeof address === 'string') return fail(Error('No port'));
    server.close(() => ok(address.port));
  });
  server.on('error', fail);
});
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: randomBytes(32).toString('hex'),
  CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  FACE_SERVICE_TOKEN: randomBytes(32).toString('hex'),
  FACE_SERVICE_URL: `http://127.0.0.1:${port}`,
  FACE_CAPTURE_FINGERPRINT_KEY: randomBytes(32).toString('hex'),
  FACE_REQUIRE_LIVENESS: 'true',
  FACE_PAD_ENABLED: '1',
});
const python =
  process.env.FACE_TEST_PYTHON ||
  resolve('work/face-verifier/venv/Scripts/python.exe');
const samples =
  process.env.FACE_TEST_SAMPLES || resolve('work/face-verifier/samples');
const child = spawn(
  python,
  [
    '-m',
    'uvicorn',
    'app:create_app',
    '--factory',
    '--app-dir',
    resolve('services/face-verifier'),
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--no-access-log',
    '--workers',
    '1',
  ],
  { env: process.env, windowsHide: true, stdio: 'ignore' }
);
let database: any;
try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
    try {
      const health = (await (
        await fetch(`http://127.0.0.1:${port}/health`)
      ).json()) as any;
      if (health.ready && health.livenessAvailable) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.ok(ready, 'Local real-model service unavailable');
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
    { stdio: 'pipe', env: process.env, windowsHide: true }
  );
  const { db } = await import('../../src/core/db');
  database = db();
  const { user, session: authSession } =
    await import('../../src/config/db/schema');
  const { hrClockSession, hrFacePunch } =
    await import('../../src/config/db/hr-face-schema');
  const { hrAttendanceEventOutcome, hrAttendanceFacePolicy } =
    await import('../../src/config/db/hr-attendance-schema');
  const { coreCommand, createCompany, getContext } =
    await import('../../src/modules/hr/core');
  const { attendanceCommand, getAttendance } =
    await import('../../src/modules/hr/attendance');
  const { daySource } = await import('../../src/modules/hr/attendance/reads');
  const { dateAt } = await import('../../src/modules/hr/attendance/shared');
  const { faceCommand: serviceFaceCommand } =
    await import('../../src/modules/hr/face/service');
  await database.insert(user).values([
    {
      id: 'site-real-owner',
      name: 'Synthetic HR',
      email: 'owner@site-real.example.test',
    },
    {
      id: 'site-real-worker',
      name: 'Synthetic worker',
      email: 'worker@site-real.example.test',
    },
  ]);
  const company = await createCompany('site-real-owner', {
    name: 'Synthetic company',
  });
  const admin = await getContext('site-real-owner', company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic account',
    status: 'active',
  });
  await coreCommand(admin, 'member.save', {
    email: 'worker@site-real.example.test',
    role: 'employee',
    personId: person.id,
    active: true,
  });
  const employee = await getContext('site-real-worker', company.id);
  // Optional in-process HTTP adapter: real authentication, request validation and
  // response serialization, with the same real local model used by the service.
  const useHttp = process.env.FACE_TEST_HTTP === '1';
  const cookies = new Map<string, string>();
  let faceHandler:
    | ((args: { request: Request }) => Promise<Response>)
    | undefined;
  if (useHttp) {
    const { getAuth } = await import('../../src/core/auth');
    const { Route } = await import('../../src/routes/api/hr/face');
    faceHandler = (Route.options as any).server.handlers.POST;
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    for (const actor of [admin, employee]) {
      const token = randomUUID();
      await database.insert(authSession).values({
        id: token,
        token,
        userId: actor.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
      const signature = createHmac('sha256', process.env.AUTH_SECRET!)
        .update(token)
        .digest('base64');
      cookies.set(
        actor.userId,
        `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`
      );
    }
    const unauthorized = await faceHandler!({
      request: new Request('http://localhost:3000/api/hr/face', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          companyId: company.id,
          action: 'session',
          purpose: 'enroll',
        }),
      }),
    });
    assert.equal(unauthorized.status, 401);
    const other = await createCompany('site-real-owner', {
      name: 'Other synthetic company',
    });
    const crossTenant = await faceHandler!({
      request: new Request('http://localhost:3000/api/hr/face', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: cookies.get(employee.userId)!,
        },
        body: JSON.stringify({
          companyId: other.id,
          action: 'session',
          purpose: 'enroll',
        }),
      }),
    });
    assert.equal(crossTenant.status, 403);
  }
  const faceCommand: typeof serviceFaceCommand = async (ctx, action, data) => {
    if (!useHttp) return serviceFaceCommand(ctx, action, data);
    const response = await faceHandler!({
      request: new Request('http://localhost:3000/api/hr/face', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: cookies.get(ctx.userId)!,
        },
        body: JSON.stringify({
          ...(data as Record<string, unknown>),
          companyId: ctx.companyId,
          action,
        }),
      }),
    });
    const result = (await response.json()) as any;
    if (!response.ok || result.code !== 0)
      throw new Error(`Face HTTP ${response.status}`);
    assert.match(response.headers.get('cache-control') || '', /no-store/);
    return result.data;
  };
  const site = await coreCommand(admin, 'site.save', {
    name: 'Allowed synthetic site',
  });
  const other = await coreCommand(admin, 'site.save', {
    name: 'Not allowed synthetic site',
  });
  const access = async (siteIds: string[], version: number) =>
    attendanceCommand(admin, 'site-access.save', {
      personId: person.id,
      mode: 'selected',
      siteIds,
      version,
      idempotencyKey: randomUUID(),
    });
  await access([site.id], 0);
  const saved = (await attendanceCommand(admin, 'fence.save', {
    definition: {
      siteId: site.id,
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
  await attendanceCommand(admin, 'fence.publish', {
    id: saved.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const entries = JSON.parse(
    await readFile('services/face-verifier/test-samples.json', 'utf8')
  ).samples as Array<any>;
  const sample = entries.find((x) => x.id === 'pad_real');
  assert.ok(sample);
  const t1 = await readFile(join(samples, sample.filename));
  assert.equal(createHash('sha256').update(t1).digest('hex'), sample.sha256);
  const enrollSession = (await faceCommand(employee, 'session', {
    purpose: 'enroll',
  })) as any;
  const enrolled = (await faceCommand(employee, 'enroll', {
    sessionId: enrollSession.sessionId,
    imageBase64: t1.toString('base64'),
    consent: true,
  })) as any;
  assert.equal(enrolled.profile.status, 'pending');
  assert.equal(enrolled.liveness.status, 'passed');
  await faceCommand(admin, 'review', {
    id: enrolled.profile.id,
    version: enrolled.profile.version,
    decision: 'approve',
    reason: 'Synthetic public sample',
    identityConfirmed: true,
  });
  const { readFacePolicy, saveFacePolicy } =
    await import('../../src/modules/hr/attendance/face-policy');
  const evidence = () => {
    const now = Date.now();
    return {
      clientEventId: randomUUID(),
      clientSessionId: randomUUID(),
      expectedPersonId: person.id,
      deviceCapturedAt: now,
      device: { installationId: randomUUID(), platform: 'android' },
      fenceId: saved.id,
      fenceVersion: 2,
      location: {
        status: 'available',
        latitude: 1.3,
        longitude: 103.8,
        accuracyMeters: 5,
        capturedAt: now,
      },
    };
  };
  const makeSession = async (input: any, siteId = site.id) =>
    faceCommand(employee, 'session', {
      purpose: 'clock_in',
      siteId,
      attendanceEvidence: input,
    }) as Promise<any>;
  const reencoded = async (quality: number) => {
    const output = join(dir, `synthetic-${quality}.jpg`);
    execFileSync(
      python,
      [
        '-c',
        'import cv2,sys; x=cv2.imread(sys.argv[1]); assert cv2.imwrite(sys.argv[2],x,[cv2.IMWRITE_JPEG_QUALITY,int(sys.argv[3])])',
        join(samples, sample.filename),
        output,
        String(quality),
      ],
      { stdio: 'pipe', windowsHide: true }
    );
    return (await readFile(output)).toString('base64');
  };
  // Simulate a company with no stored policy in this isolated fixture.
  await database
    .delete(hrAttendanceFacePolicy)
    .where(eq(hrAttendanceFacePolicy.companyId, admin.companyId));
  const policy = await readFacePolicy(admin);
  assert.deepEqual(policy, { mode: 'review', version: 0 });
  const defaultEvidence = evidence();
  const defaultSession = await makeSession(defaultEvidence);
  const defaultHeld = (await faceCommand(employee, 'verify', {
    sessionId: defaultSession.sessionId,
    imageBase64: await reencoded(75),
    attendanceEvidence: defaultEvidence,
  })) as any;
  assert.equal(defaultHeld.identityVerification.accepted, true);
  assert.equal(defaultHeld.accepted, false);
  assert.equal(defaultHeld.attendance.receipt.disposition, 'review_required');
  assert.equal(
    (
      await database
        .select()
        .from(hrClockSession)
        .where(eq(hrClockSession.personId, person.id))
    ).length,
    0
  );
  assert.equal(
    (
      await database
        .select()
        .from(hrFacePunch)
        .where(eq(hrFacePunch.personId, person.id))
    ).length,
    0
  );
  // The remaining cases explicitly exercise the risk-acknowledged automatic mode.
  await saveFacePolicy(admin, {
    mode: 'automatic',
    version: policy.version,
    confirmAutomaticRisk: true,
    automaticReason: 'Isolated public-sample attendance regression',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(makeSession(evidence(), other.id));
  const outside = evidence();
  outside.location.latitude = 1.4;
  await assert.rejects(makeSession(outside));
  const first = evidence(),
    s1 = await makeSession(first);
  const held = (await faceCommand(employee, 'verify', {
    sessionId: s1.sessionId,
    imageBase64: await reencoded(80),
    attendanceEvidence: { ...first, location: { status: 'denied' } },
  })) as any;
  assert.equal(held.identityVerification.accepted, true);
  assert.equal(held.accepted, false);
  assert.equal(held.attendance.receipt.disposition, 'review_required');
  const clocks = () =>
    database
      .select()
      .from(hrClockSession)
      .where(eq(hrClockSession.personId, person.id));
  const punches = () =>
    database
      .select()
      .from(hrFacePunch)
      .where(eq(hrFacePunch.personId, person.id));
  assert.equal((await clocks()).length, 0);
  assert.equal((await punches()).length, 0);
  const second = evidence(),
    s2 = await makeSession(second);
  await access([], 1);
  const revoked = (await faceCommand(employee, 'verify', {
    sessionId: s2.sessionId,
    imageBase64: await reencoded(85),
    attendanceEvidence: second,
  })) as any;
  assert.equal(revoked.identityVerification.accepted, true);
  assert.equal(revoked.accepted, false);
  assert.ok(
    revoked.attendance.receipt.reasonCodes.includes('attendance_site_denied')
  );
  assert.equal((await clocks()).length, 0);
  assert.equal((await punches()).length, 0);
  await access([site.id], 2);
  const third = evidence(),
    s3 = await makeSession(third);
  const accepted = (await faceCommand(employee, 'verify', {
    sessionId: s3.sessionId,
    imageBase64: await reencoded(90),
    attendanceEvidence: third,
  })) as any;
  assert.equal(accepted.identityVerification.accepted, true);
  assert.equal(accepted.accepted, true);
  assert.equal(accepted.attendance.receipt.disposition, 'accepted');
  assert.equal((await clocks()).length, 1);
  assert.equal((await punches()).length, 1);
  const openClock = accepted.clock.openSession;
  const ending = {
    ...evidence(),
    device: third.device,
    clientSessionId: third.clientSessionId,
    serverClockId: openClock.id,
    expectedClockVersion: openClock.version,
  };
  const endSession = (await faceCommand(employee, 'session', {
    purpose: 'clock_out',
    siteId: site.id,
    attendanceEvidence: ending,
  })) as any;
  const heldEnd = (await faceCommand(employee, 'verify', {
    sessionId: endSession.sessionId,
    imageBase64: await reencoded(95),
    attendanceEvidence: { ...ending, location: { status: 'denied' } },
  })) as any;
  assert.equal(heldEnd.identityVerification.accepted, true);
  assert.equal(heldEnd.accepted, false);
  assert.equal(heldEnd.attendance.receipt.disposition, 'review_required');
  assert.equal((await clocks())[0].status, 'open');
  const day = dateAt(Date.now(), 'Asia/Singapore');
  const source = await daySource(employee, person.id, day);
  const correction = (await attendanceCommand(employee, 'correction.submit', {
    personId: person.id,
    businessDate: day,
    sourceFingerprint: source.fingerprint,
    operations: [
      {
        kind: 'accept_evidence',
        eventId: heldEnd.attendance.receipt.eventId,
        outcomeVersion: 1,
      },
    ],
    reason: 'Synthetic independent correction',
    attachmentIds: [],
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await assert.rejects(
    attendanceCommand(employee, 'correction.review', {
      id: correction.id,
      version: 1,
      decision: 'approved',
      reason: 'Self approval',
      idempotencyKey: randomUUID(),
    })
  );
  await attendanceCommand(admin, 'correction.review', {
    id: correction.id,
    version: 1,
    decision: 'approved',
    reason: 'Independent synthetic review',
    idempotencyKey: randomUUID(),
  });
  const corrected = (await getAttendance(employee, {
    view: 'event',
    id: heldEnd.attendance.receipt.eventId,
  })) as any;
  assert.equal(corrected.effective.correctionId, correction.id);
  assert.ok(corrected.location.flags.includes('location_denied'));
  assert.equal(corrected.location.identityVerified, false);
  assert.equal((await clocks())[0].status, 'closed');
  assert.equal((await punches()).length, 1);
  const outcomes = await database
    .select()
    .from(hrAttendanceEventOutcome)
    .where(eq(hrAttendanceEventOutcome.personId, person.id));
  assert.equal(outcomes.length, 5);
  console.log(
    JSON.stringify({
      status: 'passed',
      realModels: 'YuNet, SFace, MiniFASNet',
      scope: useHttp
        ? 'in-process authenticated HR HTTP handlers, real local models, isolated SQLite, public image and simulated location'
        : 'local TypeScript services, isolated SQLite, public image and simulated location',
      checks: [
        ...(useHttp
          ? [
              'unauthenticated and cross-tenant face requests rejected',
              'enrollment, review, session and verification use authenticated HR HTTP handlers',
            ]
          : []),
        'no saved policy: real model accepts re-encoded sample but attendance is held without a clock or punch',
        'synthetic administrator explicitly enables automatic mode for remaining cases',
        'unassigned site and outside location denied',
        'final missing location held',
        'site authorization revoked after session held',
        'restored authorization and inside evidence accepted',
        'held clock-out requires independent correction and preserves location flags',
      ],
      limitations: [
        'one static public image, re-encoded',
        'no genuine camera or live person',
        useHttp
          ? 'no external HTTP network, real GPS, Android or production'
          : 'no real GPS, HTTP app client, Android or production',
        'not face accuracy or anti-spoof evaluation',
      ],
    })
  );
} finally {
  child.kill();
  const { cleanupHrTest } = await import('../../tests/helpers/hr-test-cleanup');
  await cleanupHrTest(dir, database);
}
