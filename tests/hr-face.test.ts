/**
 * HR business authorization/transaction tests with a local HTTP response stub.
 * This file does NOT run a face model or establish biometric/PAD accuracy.
 * Real model tests are services/face-verifier/tests, with separately pinned samples.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { and, eq, isNull } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-face-'));
const serviceToken = 'business-test-only-service-token-123456789';
const modelVersion = 'sface-2021dec:' + 'a'.repeat(64);
const template = {
  modelVersion,
  encoding: 'float32-le-base64',
  dimensions: 128,
  data: Buffer.alloc(512, 1).toString('base64'),
};
const captureImage = Buffer.from(
  'business-test-stub-image-not-a-real-photo'.repeat(8)
).toString('base64');
// A real camera never produces byte-identical captures, and the server rejects
// identical bytes as a replay, so each simulated capture is unique.
let captureSerial = 0;
let lastImage = '';
const freshImage = () =>
  (lastImage = Buffer.from(
    'business-test-stub-image-not-a-real-photo'.repeat(8) +
      ':' +
      ++captureSerial
  ).toString('base64'));
const isStubImage = (value: unknown) =>
  typeof value === 'string' &&
  Buffer.from(value, 'base64')
    .toString()
    .startsWith('business-test-stub-image-not-a-real-photo');
const reviewImage = Buffer.from('business-test-only-review-image').toString(
  'base64'
);
const control = {
  ready: true,
  live: true,
  accepted: true,
  matched: true,
  status: 'passed',
  delay: 0,
  fingerprint: '',
  omitFingerprint: false,
  oldProtocol: false,
  liveScore: 0.99 as number | null,
  liveThreshold: 0.8 as number | null,
  matchScore: null as number | null,
  matchThreshold: 0.363,
  verifyOverride: {} as Record<string, unknown>,
};
const calls = { templates: 0, verify: 0 };
let templateGate: Promise<void> | undefined;
let templateEntered: (() => void) | undefined;
let verificationGate: Promise<void> | undefined;
let verificationEntered: (() => void) | undefined;
const server = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json');
  if (request.headers.authorization !== `Bearer ${serviceToken}`) {
    response
      .writeHead(401)
      .end(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }));
    return;
  }
  if (request.url === '/health') {
    response.end(
      JSON.stringify({
        ready: control.ready,
        livenessAvailable: control.live,
        modelVersion,
        captureFingerprintVersion: control.oldProtocol
          ? undefined
          : 'decoded-bgr-hmac-v1',
      })
    );
    return;
  }
  let body = '';
  for await (const chunk of request) body += String(chunk);
  const payload = JSON.parse(body);
  if (
    !isStubImage(payload.imageBase64) ||
    payload.requireLiveness !== (process.env.FACE_REQUIRE_LIVENESS !== 'false')
  ) {
    response
      .writeHead(422)
      .end(JSON.stringify({ error: { code: 'INVALID_IMAGE' } }));
    return;
  }
  if (control.delay)
    await new Promise((resolve) => setTimeout(resolve, control.delay));
  const quality = { faceCount: 1 };
  const liveness = {
    status: control.status,
    score: control.liveScore,
    threshold: control.liveThreshold,
    modelVersion: 'stub-pad',
  };
  const captureFingerprint = control.omitFingerprint
    ? undefined
    : {
        version: 'decoded-bgr-hmac-v1',
        digest:
          control.fingerprint ||
          createHash('sha256').update(payload.imageBase64).digest('hex'),
      };
  if (request.url === '/v1/templates') {
    calls.templates++;
    templateEntered?.();
    if (templateGate) await templateGate;
    response.end(
      JSON.stringify({
        template,
        reviewImageBase64: reviewImage,
        quality,
        liveness,
        accepted: control.accepted,
        captureFingerprint,
      })
    );
  } else if (request.url === '/v1/verify') {
    calls.verify++;
    verificationEntered?.();
    if (verificationGate) await verificationGate;
    response.end(
      JSON.stringify({
        accepted: control.accepted,
        matched: control.matched,
        score: control.matchScore ?? (control.matched ? 0.99 : 0.1),
        threshold: control.matchThreshold,
        quality,
        liveness,
        modelVersion,
        captureFingerprint,
        ...control.verifyOverride,
      })
    );
  } else response.writeHead(404).end('{}');
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address !== 'string');
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-face-business-test-not-a-credential',
  FACE_SERVICE_URL: `http://127.0.0.1:${address.port}`,
  FACE_SERVICE_TOKEN: serviceToken,
  CONFIG_ENCRYPTION_KEY: 'isolated-face-test-encryption-not-a-credential-12345',
  FACE_REQUIRE_LIVENESS: 'true',
  // Historical cases exercise the explicit transitional override.
  FACE_ALLOW_LEGACY_CLOCK_IN: 'true',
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
const d1 = process.env.HR_FACE_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user, session: authSession } = await import('../src/config/db/schema');
const {
  hrAuditLog,
  hrMembership,
  hrPerson,
  hrSite,
  hrAssignment,
  hrEmployment,
} = await import('../src/config/db/hr-core-schema');
const { hrFaceProfile, hrFaceSession, hrClockSession, hrFacePunch } =
  await import('../src/config/db/hr-face-schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { coreCommand, createCompany, getContext } =
  await import('../src/modules/hr/core');
const { faceCommand, getFacePerson, getFaceWorkspace } =
  await import('../src/modules/hr/face/service');
const { splitClockInterval } = await import('../src/modules/hr/face/clock');
const { decryptSecret, encryptSecret, isEncryptedSecret } =
  await import('../src/lib/crypto');
const { localizeHrError } = await import('../src/server/hr/error-localization');
const { attendanceCommand } = await import('../src/modules/hr/attendance');

for (const id of ['face-owner', 'face-other-owner'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const company = await createCompany('face-owner', {
  name: 'Face business test A',
});
const otherCompany = await createCompany('face-other-owner', {
  name: 'Face business test B',
});
// These legacy protocol regression cases explicitly enable automatic mode in the isolated fixture.
const admin = await getContext('face-owner', company.id);
const otherAdmin = await getContext('face-other-owner', otherCompany.id);
for (const ctx of [admin, otherAdmin])
  await attendanceCommand(ctx, 'face-policy.save', {
    mode: 'automatic',
    version: 1,
    confirmAutomaticRisk: true,
    automaticReason: 'Synthetic regression fixture',
    idempotencyKey: randomUUID(),
  });
const site = await coreCommand(admin, 'site.save', { name: 'Face test site' });
const foreignSite = await coreCommand(otherAdmin, 'site.save', {
  name: 'Foreign site',
});
const actualNow = Date.now;
let virtualNow = Date.parse('2026-10-26T01:00:00Z');
Date.now = () => virtualNow;

beforeEach(() => {
  Object.assign(control, {
    ready: true,
    live: true,
    accepted: true,
    matched: true,
    status: 'passed',
    delay: 0,
    fingerprint: '',
    omitFingerprint: false,
    oldProtocol: false,
    liveScore: 0.99,
    liveThreshold: 0.8,
    matchScore: null,
    verifyOverride: {},
    matchThreshold: 0.363,
  });
  calls.templates = calls.verify = 0;
  templateGate = undefined;
  templateEntered = undefined;
  verificationGate = undefined;
  verificationEntered = undefined;
  virtualNow = Date.parse('2026-10-26T01:00:00Z');
});
after(async () => {
  Date.now = actualNow;
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
});

async function worker(
  options: { role?: 'employee' | 'hr'; foreign?: boolean; endOn?: string } = {}
) {
  const owner = options.foreign ? otherAdmin : admin;
  const selectedSite = options.foreign ? foreignSite : site;
  const accountId = randomUUID();
  const email = `${accountId}@example.test`;
  await db()
    .insert(user)
    .values({ id: accountId, name: 'Test employee', email });
  const person = await coreCommand(owner, 'person.save', {
    fullName: 'Face test employee',
    // New employee attendance authorization requires an active employee;
    // person.save otherwise defaults to a recruitment prospect.
    status: 'active',
  });
  await coreCommand(owner, 'member.save', {
    email,
    role: options.role || 'employee',
    personId: person.id,
    active: true,
  });
  await coreCommand(owner, 'assignment.save', {
    personId: person.id,
    siteId: selectedSite.id,
    startOn: '2026-01-01',
    ...(options.endOn ? { endOn: options.endOn } : {}),
  });
  return {
    ctx: await getContext(accountId, owner.companyId),
    person,
    site: selectedSite,
  };
}

async function start(
  ctx: any,
  purpose: 'enroll' | 'clock_in' | 'clock_out',
  siteId = site.id
) {
  return (await faceCommand(ctx, 'session', {
    purpose,
    ...(purpose === 'enroll' ? {} : { siteId }),
  })) as any;
}
async function capture(
  ctx: any,
  action: 'enroll' | 'verify',
  session: any,
  consent = true
) {
  return (await faceCommand(ctx, action, {
    sessionId: session.sessionId,
    imageBase64: freshImage(),
    consent,
  })) as any;
}
async function enrolled(ctx: any) {
  return capture(ctx, 'enroll', await start(ctx, 'enroll'));
}
async function active(ctx: any) {
  const result = await enrolled(ctx);
  await faceCommand(admin, 'review', {
    id: result.profile.id,
    version: result.profile.version,
    decision: 'approve',
    reason: 'Checked identity in person',
    identityConfirmed: true,
  });
  return result.profile.id;
}
async function rowsFor(table: any, personId: string) {
  return db().select().from(table).where(eq(table.personId, personId));
}

test('face HTTP does not clock in after the authenticated session is revoked during model inference', async () => {
  const item = await worker();
  await active(item.ctx);
  const faceSession = await start(item.ctx, 'clock_in');
  const { getAuth } = await import('../src/core/auth');
  const { Route } = await import('../src/routes/api/hr/face');
  const token = randomUUID();
  await db()
    .insert(authSession)
    .values({
      id: token,
      token,
      userId: item.ctx.userId,
      expiresAt: new Date(actualNow() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  let release!: () => void;
  verificationGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    verificationEntered = resolve;
  });
  try {
    const pending = (Route.options as any).server.handlers.POST({
      request: new Request('http://localhost:3000/api/hr/face', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          companyId: company.id,
          action: 'verify',
          sessionId: faceSession.sessionId,
          imageBase64: freshImage(),
        }),
      }),
    });
    await entered;
    await db().delete(authSession).where(eq(authSession.id, token));
    release();
    const response = await pending;
    assert.equal(response.status, 401);
    assert.equal((await rowsFor(hrClockSession, item.person.id)).length, 0);
    assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 0);
  } finally {
    release();
    verificationGate = undefined;
    verificationEntered = undefined;
  }
});

test('face HTTP guards session creation and completed receipt replay against revoked login', async () => {
  const { getAuth } = await import('../src/core/auth');
  const { Route } = await import('../src/routes/api/hr/face');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  for (const mode of ['create', 'replay'] as const) {
    const item = await worker();
    let data: Record<string, unknown>;
    if (mode === 'create') {
      data = { action: 'session', purpose: 'enroll' };
    } else {
      const completed = await start(item.ctx, 'enroll');
      await capture(item.ctx, 'enroll', completed);
      data = {
        action: 'enroll',
        sessionId: completed.sessionId,
        imageBase64: freshImage(),
        consent: true,
      };
    }
    const before = await rowsFor(hrFaceSession, item.person.id);
    const token = randomUUID();
    await db()
      .insert(authSession)
      .values({
        id: token,
        token,
        userId: item.ctx.userId,
        expiresAt: new Date(actualNow() + 3600000),
      });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
    const q = db(),
      original = q.batch;
    let injected = false;
    q.batch = async function (statements: any[]) {
      if (
        !injected &&
        (mode === 'replay' ||
          statements.some((s: any) =>
            /insert\s+into\s+["`]?hr_face_session/i.test(s.toSQL?.().sql ?? '')
          ))
      ) {
        injected = true;
        await q.delete(authSession).where(eq(authSession.id, token));
      }
      return original.call(q, statements);
    };
    try {
      const response = await (Route.options as any).server.handlers.POST({
        request: new Request('http://localhost:3000/api/hr/face', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ companyId: company.id, ...data }),
        }),
      });
      assert.equal(injected, true, mode);
      assert.equal(response.status, 401, mode);
      const result = await response.json();
      assert.equal(result.data, undefined, mode);
      assert.deepEqual(
        await rowsFor(hrFaceSession, item.person.id),
        before,
        mode
      );
    } finally {
      q.batch = original;
    }
  }
});

test('face HTTP protects profile decisions, attempt review and clock cancellation when login is revoked', async () => {
  const { getAuth } = await import('../src/core/auth');
  const { Route } = await import('../src/routes/api/hr/face');
  const { hrAttendanceEvent } =
    await import('../src/config/db/hr-attendance-schema');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  for (const mode of [
    'approve',
    'reject',
    'withdraw',
    'attempt',
    'cancel_clock',
  ] as const) {
    const item = await worker();
    let actor = admin;
    let data: Record<string, unknown>;
    if (mode === 'approve' || mode === 'reject') {
      const pending = await enrolled(item.ctx);
      data = {
        action: 'review',
        id: pending.profile.id,
        version: pending.profile.version,
        decision: mode,
        reason: 'Synthetic check',
        identityConfirmed: true,
      };
    } else if (mode === 'withdraw') {
      const id = await active(item.ctx);
      const [profile] = await rowsFor(hrFaceProfile, item.person.id);
      actor = item.ctx;
      data = { action: 'withdraw', id, version: profile.version };
    } else if (mode === 'attempt') {
      await active(item.ctx);
      control.matched = false;
      await capture(item.ctx, 'verify', await start(item.ctx, 'clock_in'));
      control.matched = true;
      const attempt = (await rowsFor(hrFaceAttempt, item.person.id)).find(
        (row: any) => row.reviewStatus === 'pending'
      );
      assert.ok(attempt);
      data = {
        action: 'attempt_review',
        id: attempt.id,
        version: attempt.version,
        resolution: 'technical',
        note: 'Synthetic review',
      };
    } else {
      await active(item.ctx);
      await capture(item.ctx, 'verify', await start(item.ctx, 'clock_in'));
      const [clock] = await rowsFor(hrClockSession, item.person.id);
      data = {
        action: 'cancel_clock',
        id: clock.id,
        version: clock.version,
        reason: 'Synthetic correction',
      };
    }
    const snapshot = async () => ({
      profiles: await rowsFor(hrFaceProfile, item.person.id),
      attempts: await rowsFor(hrFaceAttempt, item.person.id),
      clocks: await rowsFor(hrClockSession, item.person.id),
      events: await rowsFor(hrAttendanceEvent, item.person.id),
      audit: await rowsFor(hrAuditLog, item.person.id),
    });
    const before = await snapshot();
    const addSession = async () => {
      const token = randomUUID();
      await db()
        .insert(authSession)
        .values({
          id: token,
          token,
          userId: actor.userId,
          expiresAt: new Date(actualNow() + 3600000),
        });
      const signature = createHmac('sha256', process.env.AUTH_SECRET!)
        .update(token)
        .digest('base64');
      return {
        token,
        cookie: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
      };
    };
    const signed = await addSession();
    const post = (cookie: string) =>
      (Route.options as any).server.handlers.POST({
        request: new Request('http://localhost:3000/api/hr/face', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ companyId: company.id, ...data }),
        }),
      });
    const q = db(),
      original = q.batch;
    let injected = false;
    q.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        await q.delete(authSession).where(eq(authSession.id, signed.token));
      }
      return original.call(q, statements);
    };
    try {
      const response = await post(signed.cookie);
      assert.equal(injected, true, mode);
      assert.equal(response.status, 401, mode);
      assert.deepEqual(await snapshot(), before, mode);
    } finally {
      q.batch = original;
    }
    const retry = await addSession();
    assert.equal((await post(retry.cookie)).status, 200, mode);
  }
});

test('face HTTP withholds employee and admin read results after the login session is revoked', async () => {
  const item = await worker();
  const profileId = await active(item.ctx);
  const { getAuth } = await import('../src/core/auth');
  const { Route } = await import('../src/routes/api/hr/face');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  for (const { actor, query } of [
    { actor: item.ctx, query: 'view=own' },
    { actor: admin, query: 'view=admin' },
    { actor: admin, query: `view=person&personId=${item.person.id}` },
  ]) {
    const token = randomUUID();
    await db()
      .insert(authSession)
      .values({
        id: token,
        token,
        userId: actor.userId,
        expiresAt: new Date(actualNow() + 3600000),
      });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
    const get = () =>
      (Route.options as any).server.handlers.GET({
        request: new Request(
          `http://localhost:3000/api/hr/face?companyId=${company.id}&${query}`,
          { headers: { cookie } }
        ),
      });
    const before = await get();
    assert.equal(before.status, 200);
    assert.ok((await before.text()).includes(profileId));
    const q = db(),
      original = q.batch;
    let injected = false;
    q.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        await q.delete(authSession).where(eq(authSession.id, token));
      }
      return original.call(q, statements);
    };
    try {
      const response = await get();
      assert.equal(injected, true);
      assert.equal(response.status, 401);
      assert.equal((await response.text()).includes(profileId), false);
    } finally {
      q.batch = original;
    }
  }
});

test('canonical pixel replay is tenant-scoped, concurrent-safe and same-session retry is idempotent', async () => {
  const first = await worker();
  const second = await worker();
  const foreign = await worker({ foreign: true });
  control.fingerprint = 'd'.repeat(64);
  const [one, two] = await Promise.all([
    start(first.ctx, 'enroll'),
    start(second.ctx, 'enroll'),
  ]);
  const attempts = await Promise.allSettled([
    capture(first.ctx, 'enroll', one),
    capture(second.ctx, 'enroll', two),
  ]);
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(attempts.filter((x) => x.status === 'rejected').length, 1);
  const winner =
    attempts[0].status === 'fulfilled'
      ? { ctx: first.ctx, s: one, value: attempts[0].value }
      : {
          ctx: second.ctx,
          s: two,
          value: (attempts[1] as PromiseFulfilledResult<any>).value,
        };
  const repeat = (await faceCommand(winner.ctx, 'enroll', {
    sessionId: winner.s.sessionId,
    imageBase64: freshImage(),
    consent: true,
  })) as any;
  assert.equal(repeat.profile.id, winner.value.profile.id);
  const third = await worker();
  const thirdSession = await start(third.ctx, 'enroll');
  await assert.rejects(
    faceCommand(third.ctx, 'enroll', {
      sessionId: thirdSession.sessionId,
      imageBase64: freshImage(),
      consent: true,
      // An untrusted caller cannot choose the service-generated fingerprint.
      captureFingerprint: {
        version: 'decoded-bgr-hmac-v1',
        digest: 'e'.repeat(64),
      },
    }),
    /already submitted/i
  );
  assert.doesNotMatch(
    JSON.stringify(await getFaceWorkspace(admin, true)),
    /canonicalImageHash|captureFingerprint/
  );
  // Identical provider fingerprints in a separate company do not correlate.
  assert.equal((await enrolled(foreign.ctx)).profile.status, 'pending');
});

test('a byte replay introduced after precheck is rejected and recorded for HR', async () => {
  const subject = await worker();
  const other = await worker();
  const session = await start(subject.ctx, 'enroll');
  const image = freshImage();
  let release!: () => void;
  let entered!: () => void;
  templateGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const providerEntered = new Promise<void>((resolve) => {
    entered = resolve;
  });
  templateEntered = entered;
  const pending = faceCommand(subject.ctx, 'enroll', {
    sessionId: session.sessionId,
    imageBase64: image,
    consent: true,
  });
  try {
    await providerEntered;
    // Another completed request inserts the same byte fingerprint after the
    // first request's precheck and before its final guarded transaction.
    const imageHash = createHmac(
      'sha256',
      'face-capture:' + process.env.CONFIG_ENCRYPTION_KEY!
    )
      .update(image)
      .digest('hex');
    await db().insert(hrFaceAttempt).values({
      id: randomUUID(),
      companyId: company.id,
      personId: other.person.id,
      userId: other.ctx.userId,
      purpose: 'enroll',
      outcome: 'accepted',
      imageHash,
      createdAt: Date.now(),
    });
  } finally {
    release();
  }
  await assert.rejects(pending, /already submitted/i);
  const attempts = await rowsFor(hrFaceAttempt, subject.person.id);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].outcome, 'replay');
  assert.equal(attempts[0].reviewStatus, 'pending');
  assert.equal((await rowsFor(hrFaceProfile, subject.person.id)).length, 0);
});

test('a late byte replay cannot create a clock punch and is queued for review', async () => {
  const subject = await worker();
  const other = await worker();
  await active(subject.ctx);
  const session = await start(subject.ctx, 'clock_in');
  const image = freshImage();
  let release!: () => void;
  let entered!: () => void;
  verificationGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const providerEntered = new Promise<void>((resolve) => {
    entered = resolve;
  });
  verificationEntered = entered;
  const pending = faceCommand(subject.ctx, 'verify', {
    sessionId: session.sessionId,
    imageBase64: image,
  });
  try {
    await providerEntered;
    const imageHash = createHmac(
      'sha256',
      'face-capture:' + process.env.CONFIG_ENCRYPTION_KEY!
    )
      .update(image)
      .digest('hex');
    await db().insert(hrFaceAttempt).values({
      id: randomUUID(),
      companyId: company.id,
      personId: other.person.id,
      userId: other.ctx.userId,
      purpose: 'clock_in',
      outcome: 'accepted',
      imageHash,
      createdAt: Date.now(),
    });
  } finally {
    release();
  }
  await assert.rejects(pending, /already submitted/i);
  const attempts = await rowsFor(hrFaceAttempt, subject.person.id);
  const replay = attempts.find(
    (attempt: any) => attempt.sessionId === session.sessionId
  );
  assert.equal(replay?.outcome, 'replay');
  assert.equal(replay?.reviewStatus, 'pending');
  assert.equal((await rowsFor(hrFacePunch, subject.person.id)).length, 0);
  assert.equal((await rowsFor(hrClockSession, subject.person.id)).length, 0);
});

test('outdated face providers or missing fingerprint cannot authorize a capture', async () => {
  const f = await worker();
  control.oldProtocol = true;
  await assert.rejects(start(f.ctx, 'enroll'), /unavailable/i);
  control.oldProtocol = false;
  const s = await start(f.ctx, 'enroll');
  control.omitFingerprint = true;
  await assert.rejects(capture(f.ctx, 'enroll', s), /unavailable/i);
  assert.equal((await rowsFor(hrFaceProfile, f.person.id)).length, 0);
});

test('configured fence cannot be bypassed by omitting face attendance evidence; missing GPS retains a separate held receipt', async () => {
  const f = await worker();
  await active(f.ctx);
  const scopedSite = await coreCommand(admin, 'site.save', {
    name: 'Fence compatibility test site',
  });
  await coreCommand(admin, 'assignment.save', {
    personId: f.person.id,
    siteId: scopedSite.id,
    startOn: '2026-01-01',
  });
  const fence = (await attendanceCommand(admin, 'fence.save', {
    definition: {
      siteId: scopedSite.id,
      name: 'Required location',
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
  await attendanceCommand(admin, 'fence.publish', {
    id: fence.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  // Real clients bind session evidence to the captured employee (Android
  // freshFaceEvidence sends the full event input minus kind/siteId).
  const validEvidence = {
    expectedPersonId: f.person.id,
    deviceCapturedAt: Date.now(),
    location: {
      status: 'available',
      latitude: 1.3,
      longitude: 103.8,
      accuracyMeters: 5,
      capturedAt: Date.now(),
    },
    fenceId: fence.id,
    fenceVersion: 2,
  };
  await assert.rejects(start(f.ctx, 'clock_in', scopedSite.id));
  const old = (await faceCommand(f.ctx, 'session', {
    purpose: 'clock_in',
    siteId: scopedSite.id,
    attendanceEvidence: validEvidence,
  })) as any;
  await assert.rejects(
    capture(f.ctx, 'verify', old),
    /requires attendance location evidence/
  );
  assert.equal((await rowsFor(hrClockSession, f.person.id)).length, 0);
  assert.equal((await rowsFor(hrFacePunch, f.person.id)).length, 0);
  const current = (await faceCommand(f.ctx, 'session', {
    purpose: 'clock_in',
    siteId: scopedSite.id,
    attendanceEvidence: validEvidence,
  })) as any;
  const result = (await faceCommand(f.ctx, 'verify', {
    sessionId: current.sessionId,
    imageBase64: freshImage(),
    attendanceEvidence: {
      clientEventId: randomUUID(),
      clientSessionId: randomUUID(),
      expectedPersonId: f.person.id,
      deviceCapturedAt: Date.now(),
      device: { installationId: randomUUID(), platform: 'android' },
      location: { status: 'denied' },
      fenceId: fence.id,
      fenceVersion: 2,
    },
  })) as any;
  assert.equal(result.identityVerification.accepted, true);
  assert.equal(result.accepted, false);
  assert.equal(result.attendance.receipt.disposition, 'review_required');
  assert.equal(result.attendance.openClock, null);
  assert.equal((await rowsFor(hrClockSession, f.person.id)).length, 0);
  assert.equal((await rowsFor(hrFacePunch, f.person.id)).length, 0);
});

test('inactive personnel cannot start new enrollment or attendance, but may finish an existing clock', async () => {
  const f = await worker();
  await db()
    .update(hrPerson)
    .set({ status: 'inactive' })
    .where(eq(hrPerson.id, f.person.id));
  await assert.rejects(start(f.ctx, 'enroll'), /inactive/);
  await db()
    .update(hrPerson)
    .set({ status: 'active' })
    .where(eq(hrPerson.id, f.person.id));
  await active(f.ctx);
  await capture(f.ctx, 'verify', await start(f.ctx, 'clock_in'));
  virtualNow += 2 * 60_000;
  await db()
    .update(hrPerson)
    .set({ status: 'inactive' })
    .where(eq(hrPerson.id, f.person.id));
  const closed = await capture(
    f.ctx,
    'verify',
    await start(f.ctx, 'clock_out')
  );
  assert.equal(closed.clock.openSession, null);
  await assert.rejects(start(f.ctx, 'clock_in'), /inactive/);
});

test('site deactivation blocks new attendance but preserves clock-out for a shift already open', async () => {
  const f = await worker();
  await active(f.ctx);
  await capture(f.ctx, 'verify', await start(f.ctx, 'clock_in'));
  virtualNow += 2 * 60_000;
  await db()
    .update(hrSite)
    .set({ status: 'inactive' })
    .where(eq(hrSite.id, site.id));
  try {
    const out = await capture(f.ctx, 'verify', await start(f.ctx, 'clock_out'));
    assert.equal(out.accepted, true);
    assert.equal(out.clock.openSession, null);
    assert.equal((await rowsFor(hrFacePunch, f.person.id)).length, 2);
    await assert.rejects(start(f.ctx, 'clock_in'), /not available/);
  } finally {
    await db()
      .update(hrSite)
      .set({ status: 'active' })
      .where(eq(hrSite.id, site.id));
  }
});

test('person deactivation while recognition is running prevents a new clock-in from committing', async () => {
  const f = await worker();
  await active(f.ctx);
  const session = await start(f.ctx, 'clock_in');
  let release!: () => void;
  verificationGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    verificationEntered = resolve;
  });
  const pending = capture(f.ctx, 'verify', session);
  await entered;
  await db()
    .update(hrPerson)
    .set({ status: 'inactive' })
    .where(eq(hrPerson.id, f.person.id));
  release();
  // Site authorization rechecks active personnel after inference, before the
  // final atomic active-person guard can run.
  await assert.rejects(pending, {
    name: 'HrError',
    message: 'Attendance site access denied.',
    status: 403,
  });
  assert.equal((await rowsFor(hrClockSession, f.person.id)).length, 0);
  assert.equal((await rowsFor(hrFacePunch, f.person.id)).length, 0);
  assert.equal((await rowsFor(hrTimesheet, f.person.id)).length, 0);
  const [stored] = await db()
    .select()
    .from(hrFaceSession)
    .where(eq(hrFaceSession.id, session.sessionId));
  assert.equal(stored.status, 'failed');
});

test('ending assignment after clock-in preserves raw clock-out but does not create unauthorized work drafts', async () => {
  const f = await worker();
  await active(f.ctx);
  await capture(f.ctx, 'verify', await start(f.ctx, 'clock_in'));
  const [assignment] = await db()
    .select()
    .from(hrAssignment)
    .where(
      and(
        eq(hrAssignment.companyId, company.id),
        eq(hrAssignment.personId, f.person.id)
      )
    );
  await coreCommand(admin, 'assignment.save', {
    id: assignment.id,
    version: assignment.version,
    endOn: '2026-10-25',
  });
  virtualNow += 2 * 60_000;
  const out = await capture(f.ctx, 'verify', await start(f.ctx, 'clock_out'));
  assert.equal(out.accepted, true);
  assert.equal(out.clock.openSession, null);
  assert.deepEqual(out.timesheetDraftIds, []);
  assert.equal((await rowsFor(hrFacePunch, f.person.id)).length, 2);
  assert.equal((await rowsFor(hrTimesheet, f.person.id)).length, 0);
  const newSession = await start(f.ctx, 'clock_in');
  const nextRawClock = await capture(f.ctx, 'verify', newSession);
  assert.equal(nextRawClock.accepted, true);
  virtualNow += 2 * 60_000;
  const nextOut = await capture(
    f.ctx,
    'verify',
    await start(f.ctx, 'clock_out')
  );
  assert.deepEqual(nextOut.timesheetDraftIds, []);
  assert.equal((await rowsFor(hrTimesheet, f.person.id)).length, 0);
});

test('consent precedes provider calls; templates and review images are encrypted and absent from self/audit payloads', async () => {
  const item = await worker();
  const session = await start(item.ctx, 'enroll');
  await assert.rejects(
    capture(item.ctx, 'enroll', session, false),
    /Consent is required/
  );
  assert.equal(calls.templates, 0);
  assert.equal((await rowsFor(hrFaceProfile, item.person.id)).length, 0);
  const result = await capture(item.ctx, 'enroll', session);
  const [profile] = await rowsFor(hrFaceProfile, item.person.id);
  assert.equal(profile.status, 'pending');
  assert.equal(isEncryptedSecret(profile.templateCipher), true);
  assert.equal(isEncryptedSecret(profile.reviewImageCipher), true);
  assert.deepEqual(
    JSON.parse((await decryptSecret(profile.templateCipher))!),
    template
  );
  assert.equal(await decryptSecret(profile.reviewImageCipher), reviewImage);
  assert.ok(profile.consentVersion);
  const serialized = JSON.stringify([
    result,
    await getFaceWorkspace(item.ctx),
    await rowsFor(hrAuditLog, item.person.id),
  ]);
  assert.equal(serialized.includes(template.data), false);
  assert.equal(serialized.includes(lastImage), false);
  assert.equal(serialized.includes(captureImage), false);
  assert.equal(serialized.includes(reviewImage), false);
  const adminView: any = await getFaceWorkspace(admin, true);
  assert.equal(
    adminView.profiles.find((p: any) => p.id === profile.id).reviewImageBase64,
    reviewImage
  );
});

test('HR must confirm identity; employees cannot review and HR cannot approve their own face', async () => {
  const item = await worker({ role: 'hr' });
  const enrollment = await enrolled(item.ctx);
  const payload = {
    id: enrollment.profile.id,
    version: 1,
    decision: 'approve',
    reason: 'Identity review',
  };
  await assert.rejects(
    faceCommand(item.ctx, 'review', { ...payload, identityConfirmed: true }),
    /Another HR reviewer/
  );
  await assert.rejects(
    faceCommand(admin, 'review', payload),
    /Confirm the employee identity/
  );
  await assert.rejects(start(item.ctx, 'clock_in'), /HR must approve/);
  const employee = await worker();
  await assert.rejects(
    faceCommand(employee.ctx, 'review', {
      ...payload,
      identityConfirmed: true,
    }),
    /Permission denied/
  );
  await faceCommand(admin, 'review', { ...payload, identityConfirmed: true });
  const [profile] = await rowsFor(hrFaceProfile, item.person.id);
  assert.equal(profile.status, 'active');
  assert.equal(profile.reviewImageCipher, null);
  await assert.rejects(
    faceCommand(admin, 'review', { ...payload, identityConfirmed: true }),
    /Face profile changed/
  );
});

test('sessions and reviews are bound to company, account and employee identity', async () => {
  const item = await worker();
  const peer = await worker();
  const foreign = await worker({ foreign: true });
  const session = await start(item.ctx, 'enroll');
  await assert.rejects(capture(peer.ctx, 'enroll', session), /not found/);
  await assert.rejects(capture(foreign.ctx, 'enroll', session), /not found/);
  const result = await capture(item.ctx, 'enroll', session);
  await assert.rejects(
    faceCommand(otherAdmin, 'review', {
      id: result.profile.id,
      version: 1,
      decision: 'approve',
      reason: 'Cross tenant',
      identityConfirmed: true,
    }),
    /not found/
  );
  await faceCommand(admin, 'review', {
    id: result.profile.id,
    version: 1,
    decision: 'approve',
    reason: 'Confirmed identity',
    identityConfirmed: true,
  });
  await assert.rejects(
    start(item.ctx, 'clock_in', foreignSite.id),
    /Site is not available/
  );
  assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 0);
});

test('disabled or unavailable liveness fails before capture sessions are created', async () => {
  const item = await worker();
  control.live = false;
  await assert.rejects(
    start(item.ctx, 'enroll'),
    /Liveness verification is unavailable/
  );
  assert.equal((await rowsFor(hrFaceSession, item.person.id)).length, 0);
  control.live = true;
  control.ready = false;
  await assert.rejects(start(item.ctx, 'enroll'), /temporarily unavailable/);
});

test('inconsistent provider scores fail closed before enrollment or punch', async () => {
  const enrollment = await worker();
  const enrollmentSession = await start(enrollment.ctx, 'enroll');
  control.liveScore = 0.2;
  await assert.rejects(
    capture(enrollment.ctx, 'enroll', enrollmentSession),
    (error: any) => error.status === 503
  );
  assert.equal((await rowsFor(hrFaceProfile, enrollment.person.id)).length, 0);
  control.liveScore = 0.99;
  const item = await worker();
  await active(item.ctx);
  for (const change of [
    { liveScore: 0.2 },
    { liveScore: null },
    { liveScore: 1.2 },
    { liveThreshold: -0.1 },
    { matchThreshold: -0.1 },
    { matchScore: 1.2 },
  ]) {
    Object.assign(
      control,
      {
        liveScore: 0.99,
        liveThreshold: 0.8,
        matchScore: null,
        matchThreshold: 0.363,
      },
      change
    );
    const session = await start(item.ctx, 'clock_in');
    await assert.rejects(
      capture(item.ctx, 'verify', session),
      (error: any) => error.status === 503
    );
    assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 0);
    assert.equal((await rowsFor(hrClockSession, item.person.id)).length, 0);
  }
  Object.assign(control, {
    liveScore: 0.99,
    liveThreshold: 0.8,
    matchScore: null,
    matchThreshold: 0.363,
  });
  assert.equal(
    (await capture(item.ctx, 'verify', await start(item.ctx, 'clock_in')))
      .accepted,
    true
  );
  assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 1);
});

test('optional liveness still rejects an explicit failed result in enrollment and clocking', async () => {
  process.env.FACE_REQUIRE_LIVENESS = 'false';
  try {
    const item = await worker();
    control.status = 'failed';
    control.liveScore = 0.2;
    control.accepted = true;
    await assert.rejects(
      capture(item.ctx, 'enroll', await start(item.ctx, 'enroll')),
      /Liveness verification did not pass/
    );
    assert.equal((await rowsFor(hrFaceProfile, item.person.id)).length, 0);
    const failure = (await attemptsFor(item.person.id)).find(
      (row: any) => row.outcome === 'liveness_failed'
    );
    assert.ok(failure);
    control.status = 'not_requested';
    control.liveScore = null;
    await active(item.ctx);
    control.status = 'failed';
    control.liveScore = 0.2;
    const rejected = await capture(
      item.ctx,
      'verify',
      await start(item.ctx, 'clock_in')
    );
    assert.equal(rejected.accepted, false);
    assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 0);
    control.status = 'not_requested';
    control.liveScore = null;
    const allowed = await capture(
      item.ctx,
      'verify',
      await start(item.ctx, 'clock_in')
    );
    assert.equal(allowed.accepted, true);
    assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 1);
  } finally {
    process.env.FACE_REQUIRE_LIVENESS = 'true';
  }
});

test('failed identity or PAD never creates a punch, even if the provider accepted flag is inconsistent', async () => {
  const item = await worker();
  await active(item.ctx);
  for (const changes of [
    { accepted: false, matched: false, status: 'passed' },
    { accepted: true, matched: true, status: 'failed' },
    { accepted: true, matched: true, status: 'unavailable' },
  ]) {
    Object.assign(control, changes);
    const session = await start(item.ctx, 'clock_in');
    const result = await capture(item.ctx, 'verify', session);
    assert.equal(result.accepted, false);
    assert.deepEqual(await capture(item.ctx, 'verify', session), result);
  }
  assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 0);
  assert.equal((await rowsFor(hrClockSession, item.person.id)).length, 0);
});

test('same-session concurrent verification commits once and completed replay returns the original result', async () => {
  const item = await worker();
  await active(item.ctx);
  const session = await start(item.ctx, 'clock_in');
  control.delay = 40;
  const outcomes = await Promise.allSettled([
    capture(item.ctx, 'verify', session),
    capture(item.ctx, 'verify', session),
  ]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  const accepted = outcomes.find((x) => x.status === 'fulfilled');
  assert.ok(accepted && accepted.status === 'fulfilled');
  const replay = await capture(item.ctx, 'verify', session);
  assert.deepEqual(replay, accepted.value);
  assert.equal(calls.verify, 1);
  assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 1);
  assert.equal((await rowsFor(hrClockSession, item.person.id)).length, 1);
});

test('competing independent clock-in sessions create only one open clock and one punch', async () => {
  const item = await worker();
  await active(item.ctx);
  const sessions = await Promise.all([
    start(item.ctx, 'clock_in'),
    start(item.ctx, 'clock_in'),
  ]);
  control.delay = 40;
  const outcomes = await Promise.allSettled(
    sessions.map((session) => capture(item.ctx, 'verify', session))
  );
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 1);
  const open = await db()
    .select()
    .from(hrClockSession)
    .where(
      and(
        eq(hrClockSession.personId, item.person.id),
        isNull(hrClockSession.endedAt)
      )
    );
  assert.equal(open.length, 1);
});

test('revocation during inference invalidates the prepared result and erases stored face material', async () => {
  const item = await worker();
  const profileId = await active(item.ctx);
  const session = await start(item.ctx, 'clock_in');
  let release!: () => void;
  verificationGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    verificationEntered = resolve;
  });
  const pending = capture(item.ctx, 'verify', session);
  const rejection = assert.rejects(pending, /Face profile changed/);
  try {
    await entered;
    await faceCommand(admin, 'review', {
      id: profileId,
      version: 2,
      decision: 'revoke',
      reason: 'Employee requested removal',
    });
  } finally {
    release();
  }
  await rejection;
  const [profile] = await rowsFor(hrFaceProfile, item.person.id);
  assert.equal(profile.status, 'revoked');
  assert.equal(profile.templateCipher, '');
  assert.equal(profile.reviewImageCipher, null);
  assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 0);
  await assert.rejects(start(item.ctx, 'clock_in'), /HR must approve/);
});

test('expired sessions and changed employee bindings cannot write attendance', async () => {
  const item = await worker();
  await active(item.ctx);
  const expired = await start(item.ctx, 'clock_in');
  virtualNow += 5 * 60_000 + 1;
  await assert.rejects(capture(item.ctx, 'verify', expired), /expired/);
  const session = await start(item.ctx, 'clock_in');
  const [membership] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, item.ctx.membershipId));
  await db()
    .update(hrMembership)
    .set({ active: false, version: membership.version + 1 })
    .where(eq(hrMembership.id, membership.id));
  await assert.rejects(
    capture(item.ctx, 'verify', session),
    /Membership changed/
  );
  assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 0);
});

test('a committed face clock-out with failed receipt reading remains completed and retries without another punch', async () => {
  const item = await worker();
  await active(item.ctx);
  await capture(item.ctx, 'verify', await start(item.ctx, 'clock_in'));
  virtualNow += 3600000;
  const session = await start(item.ctx, 'clock_out');
  const database = db(),
    originalSelect = database.select;
  let failedReads = 0;
  database.select = function (fields: Record<string, unknown> | undefined) {
    if (fields && Object.keys(fields).length === 1 && 'resultJson' in fields) {
      failedReads++;
      throw new Error('Synthetic post-commit receipt read failure');
    }
    return originalSelect.call(this, fields);
  };
  try {
    await assert.rejects(capture(item.ctx, 'verify', session), (error: any) => {
      assert.equal(error.status, 503);
      assert.match(error.message, /committed/);
      return true;
    });
  } finally {
    database.select = originalSelect;
  }
  assert.equal(failedReads, 1);
  const [completed] = await db()
    .select()
    .from(hrFaceSession)
    .where(eq(hrFaceSession.id, session.sessionId));
  assert.equal(completed.status, 'completed');
  const punchesBefore = await rowsFor(hrFacePunch, item.person.id),
    draftsBefore = await rowsFor(hrTimesheet, item.person.id);
  assert.equal(punchesBefore.length, 2);
  assert.equal(draftsBefore.length, 1);
  const verifyCount = calls.verify;
  const replay = await capture(item.ctx, 'verify', session);
  assert.deepEqual(replay, JSON.parse(completed.resultJson!));
  assert.equal(calls.verify, verifyCount);
  assert.deepEqual(await rowsFor(hrFacePunch, item.person.id), punchesBefore);
  assert.deepEqual(await rowsFor(hrTimesheet, item.person.id), draftsBefore);
});

test('cross-midnight clock-out preserves raw times and creates separate unapproved daily drafts', async () => {
  const item = await worker();
  await active(item.ctx);
  virtualNow = Date.parse('2026-10-26T15:30:10Z'); // Singapore 23:30:10
  const clockIn = await capture(
    item.ctx,
    'verify',
    await start(item.ctx, 'clock_in')
  );
  virtualNow = Date.parse('2026-10-26T17:15:40Z'); // Singapore 01:15:40 next day
  const clockOut = await capture(
    item.ctx,
    'verify',
    await start(item.ctx, 'clock_out')
  );
  assert.equal(clockOut.accepted, true);
  assert.equal(clockOut.requiresTimeReview, true);
  assert.equal(clockOut.clock.openSession, null);
  const drafts = (await rowsFor(hrTimesheet, item.person.id)).sort(
    (a: any, b: any) => a.date.localeCompare(b.date)
  );
  assert.deepEqual(
    drafts.map((x: any) => [
      x.date,
      x.startTime,
      x.endTime,
      x.normalMinutes,
      x.status,
    ]),
    [
      ['2026-10-26', '23:31', '24:00', 29, 'draft'],
      ['2026-10-27', '00:00', '01:15', 75, 'draft'],
    ]
  );
  const [clock] = await rowsFor(hrClockSession, item.person.id);
  assert.equal(clock.startedAt, clockIn.punch.occurredAt);
  assert.equal(clock.endedAt, virtualNow);
  assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 2);
});

test('cross-midnight day without assignment keeps the clock-out but creates no draft for that day', async () => {
  const item = await worker({ endOn: '2026-10-26' });
  await active(item.ctx);
  virtualNow = Date.parse('2026-10-26T15:00:00Z');
  await capture(item.ctx, 'verify', await start(item.ctx, 'clock_in'));
  virtualNow = Date.parse('2026-10-26T17:00:00Z');
  const result = await capture(
    item.ctx,
    'verify',
    await start(item.ctx, 'clock_out')
  );
  assert.equal(result.accepted, true);
  assert.equal(result.requiresTimeReview, true);
  const drafts = await rowsFor(hrTimesheet, item.person.id);
  assert.deepEqual(
    drafts.map((x: any) => x.date),
    ['2026-10-26']
  );
  assert.equal(drafts[0].normalMinutes, 60);
  assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 2);
  const [clock] = await rowsFor(hrClockSession, item.person.id);
  assert.equal(clock.endedAt, virtualNow);
});

test('clock-out never overwrites or duplicates existing manually entered time', async () => {
  const item = await worker();
  await active(item.ctx);
  const manualId = randomUUID();
  await db().insert(hrTimesheet).values({
    id: manualId,
    companyId: company.id,
    personId: item.person.id,
    siteId: site.id,
    date: '2026-10-26',
    normalMinutes: 123,
    otMinutes: 0,
    source: 'manual',
    status: 'draft',
    remark: 'Preserve this manual record',
    createdAt: virtualNow,
    updatedAt: virtualNow,
    createdBy: admin.userId,
  });
  const [before] = await rowsFor(hrTimesheet, item.person.id);
  await capture(item.ctx, 'verify', await start(item.ctx, 'clock_in'));
  virtualNow += 2 * 60 * 60_000;
  const result = await capture(
    item.ctx,
    'verify',
    await start(item.ctx, 'clock_out')
  );
  assert.equal(result.accepted, true);
  assert.equal(result.requiresTimeReview, true);
  assert.deepEqual(result.timesheetDraftIds, []);
  const afterRows = await rowsFor(hrTimesheet, item.person.id);
  assert.equal(afterRows.length, 1);
  assert.deepEqual(afterRows[0], before);
  assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 2);
});

test('clock splitting rejects inverted/long intervals and face errors retain specific Chinese messages', () => {
  assert.throws(
    () => splitClockInterval(1000, 500, 'Asia/Singapore'),
    /HR correction/
  );
  assert.throws(
    () => splitClockInterval(0, 37 * 60 * 60_000, 'Asia/Singapore'),
    /HR correction/
  );
  assert.deepEqual(splitClockInterval(1000, 30000, 'Asia/Singapore'), []);
  assert.equal(
    localizeHrError(
      new Error('No face was detected. Retake a clear photo.'),
      'zh'
    ),
    '未检测到人脸，请重新拍摄清晰照片。'
  );
  assert.equal(
    localizeHrError(
      new Error('Consent is required before registering a face.'),
      'zh'
    ),
    '登记前请确认同意采集人脸用于考勤验证。'
  );
});

test('admin pages reach old pending registrations and open clocks beyond 100 records without leaking templates or foreign records', async () => {
  const largeCompany = await createCompany(admin.userId, {
    name: 'Paginated face company',
  });
  const manager = await getContext(admin.userId, largeCompany.id);
  const largeSite = await coreCommand(manager, 'site.save', {
    name: 'Pagination site',
  });
  const templateCipher = await encryptSecret(JSON.stringify(template));
  const reviewImageCipher = await encryptSecret(reviewImage);
  const pendingIds = new Set<string>(),
    openIds = new Set<string>();
  // Newer approved/closed records must not hide older pending/open work.
  for (let index = 0; index < 241; index++) {
    const personId = randomUUID(),
      profileId = randomUUID(),
      clockId = randomUUID();
    const pending = index < 121;
    await db()
      .insert(hrPerson)
      .values({
        id: personId,
        companyId: largeCompany.id,
        fullName: `Pagination worker ${index}`,
        createdBy: manager.userId,
        createdAt: 1,
        updatedAt: 1,
      });
    await db()
      .insert(hrFaceProfile)
      .values({
        id: profileId,
        companyId: largeCompany.id,
        personId,
        userId: `pagination-account-${index}`,
        status: pending ? 'pending' : 'active',
        templateCipher,
        reviewImageCipher,
        modelVersion,
        consentVersion: 'test-consent',
        enrolledAt: pending ? 1 : 1000,
      });
    await db()
      .insert(hrClockSession)
      .values({
        id: clockId,
        companyId: largeCompany.id,
        personId,
        userId: `pagination-account-${index}`,
        siteId: largeSite.id,
        startedAt: pending ? 1 : 1000,
        endedAt: pending ? null : 2000,
        status: pending ? 'open' : 'closed',
      });
    if (pending) {
      pendingIds.add(profileId);
      openIds.add(clockId);
    }
  }
  const profileSeen = new Set<string>(),
    clockSeen = new Set<string>();
  let last: any;
  for (let page = 1; page <= 3; page++) {
    last = await getFaceWorkspace(manager, true, {
      profileStatus: 'pending',
      clockStatus: 'open',
      profilePage: page,
      clockPage: page,
      pageSize: 50,
    });
    assert.deepEqual(last.profilesPage, { page, pageSize: 50, total: 121 });
    assert.deepEqual(last.clocksPage, { page, pageSize: 50, total: 121 });
    assert.equal(last.profiles.length, page === 3 ? 21 : 50);
    for (const row of last.profiles) {
      assert.equal(row.status, 'pending');
      assert.equal(row.reviewImageBase64, reviewImage);
      assert.ok(!profileSeen.has(row.id));
      profileSeen.add(row.id);
      assert.equal('templateCipher' in row, false);
      assert.equal('reviewImageCipher' in row, false);
    }
    for (const row of last.clocks) {
      assert.equal(row.status, 'open');
      assert.ok(!clockSeen.has(row.id));
      clockSeen.add(row.id);
    }
  }
  assert.deepEqual(profileSeen, pendingIds);
  assert.deepEqual(clockSeen, openIds);
  const approved: any = await getFaceWorkspace(manager, true, {
    profileStatus: 'active',
    clockStatus: 'closed',
  });
  assert.equal(approved.profilesPage.total, 120);
  assert.equal(approved.clocksPage.total, 120);
  assert.ok(
    approved.profiles.every((row: any) => row.reviewImageBase64 === null)
  );
  assert.equal(JSON.stringify(approved).includes(template.data), false);
  for (const params of [
    { profilePage: 0 },
    { clockPage: 0 },
    { pageSize: 51 },
    { profileStatus: 'unknown' },
    { clockStatus: 'unknown' },
  ])
    await assert.rejects(getFaceWorkspace(manager, true, params));
  const foreign: any = await getFaceWorkspace(otherAdmin, true, {
    pageSize: 50,
  });
  assert.ok(foreign.profiles.every((row: any) => !pendingIds.has(row.id)));
  assert.ok(foreign.clocks.every((row: any) => !openIds.has(row.id)));
  const ordinary = await worker();
  await assert.rejects(
    getFaceWorkspace(ordinary.ctx, true),
    /Permission denied/
  );
  const ownView = await getFaceWorkspace(ordinary.ctx);
  assert.equal('profiles' in ownView, false);
  assert.equal('clocks' in ownView, false);

  // Exercise actual query parsing through the authenticated HTTP handler.
  const { getAuth } = await import('../src/core/auth');
  const { Route } = await import('../src/routes/api/hr/face');
  const token = randomUUID();
  await db()
    .insert(authSession)
    .values({
      id: token,
      token,
      userId: manager.userId,
      expiresAt: new Date(Math.max(actualNow(), Date.now()) + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const response = await (Route.options as any).server.handlers.GET({
    request: new Request(
      `http://localhost:3000/api/hr/face?view=admin&companyId=${largeCompany.id}&profileStatus=pending&clockStatus=open&profilePage=3&clockPage=3&pageSize=50`,
      {
        headers: {
          cookie: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
        },
      }
    ),
  });
  assert.equal(response.status, 200);
  const data = (await response.json()).data;
  assert.equal(data.profilesPage.page, 3);
  assert.equal(data.profiles.length, 21);
  assert.equal(data.clocksPage.page, 3);
  assert.equal(data.clocks.length, 21);
  await faceCommand(manager, 'review', {
    id: last.profiles[0].id,
    version: 1,
    decision: 'approve',
    identityConfirmed: true,
    reason: 'Verified old pending registration',
  });
  await faceCommand(manager, 'cancel_clock', {
    id: last.clocks[0].id,
    version: 1,
    reason: 'Close old abandoned session',
  });
  const remaining: any = await getFaceWorkspace(manager, true, {
    profileStatus: 'pending',
    clockStatus: 'open',
  });
  assert.equal(remaining.profilesPage.total, 120);
  assert.equal(remaining.clocksPage.total, 120);
});

// ---------------------------------------------------------------------------
// Admin-assisted enrollment, consent lifecycle, attempt ledger and retention.
// ---------------------------------------------------------------------------
test('ended employment preserves closing an existing clock and withdrawing face consent', async () => {
  const item = await worker();
  const profileId = await active(item.ctx);
  await capture(item.ctx, 'verify', await start(item.ctx, 'clock_in'));
  virtualNow += 2 * 60_000;
  await coreCommand(admin, 'employment.save', {
    personId: item.person.id,
    employerName: 'Synthetic ended employment',
    startOn: '2000-01-01',
    endOn: '2001-01-01',
    status: 'ended',
  });
  const closed = await capture(
    item.ctx,
    'verify',
    await start(item.ctx, 'clock_out')
  );
  assert.equal(closed.clock.openSession, null);
  const [profile] = await db()
    .select()
    .from(hrFaceProfile)
    .where(eq(hrFaceProfile.id, profileId));
  await faceCommand(item.ctx, 'withdraw', {
    id: profile.id,
    version: profile.version,
  });
  const [withdrawn] = await rowsFor(hrFaceProfile, item.person.id);
  assert.equal(withdrawn.status, 'withdrawn');
  assert.equal(withdrawn.templateCipher, '');
});

test('ended employment is rejected before a new face clock-in session or provider capture', async () => {
  const item = await worker();
  await active(item.ctx);
  const pending = await start(item.ctx, 'clock_in');
  await coreCommand(admin, 'employment.save', {
    personId: item.person.id,
    employerName: 'Synthetic ended employment',
    startOn: '2000-01-01',
    endOn: '2001-01-01',
    status: 'ended',
  });
  calls.verify = 0;
  await assert.rejects(
    () => start(item.ctx, 'clock_in'),
    /employment is not active/i
  );
  await assert.rejects(
    () => capture(item.ctx, 'verify', pending),
    /employment is not active/i
  );
  assert.equal(calls.verify, 0);
  assert.equal((await rowsFor(hrClockSession, item.person.id)).length, 0);
  const sessions = await rowsFor(hrFaceSession, item.person.id);
  assert.equal(
    sessions.filter((row: any) => row.purpose === 'clock_in').length,
    1
  );
  assert.equal(
    sessions.find((row: any) => row.id === pending.sessionId)?.status,
    'pending'
  );
});

test('self face enrollment checks company employment and rejects concurrent termination', async () => {
  const first = await worker();
  assert.equal(server.listening, true, 'provider fixture must remain open');
  // No employment records retain the established compatibility admission.
  const legacySession = await start(first.ctx, 'enroll');
  assert.ok(legacySession.sessionId);
  const employment = await coreCommand(admin, 'employment.save', {
    personId: first.person.id,
    employerName: 'Synthetic',
    startOn: '2000-01-01',
    endOn: '2001-01-01',
    status: 'ended',
  });
  await assert.rejects(
    () => start(first.ctx, 'enroll'),
    /employment is not active/i
  );
  await assert.rejects(
    () => capture(first.ctx, 'enroll', legacySession),
    /employment is not active/i
  );
  assert.equal((await rowsFor(hrFaceProfile, first.person.id)).length, 0);
  // The same account can still enroll for another tenant where it is employed.
  const otherPerson = await coreCommand(otherAdmin, 'person.save', {
    fullName: 'Other tenant employee',
    status: 'active',
  });
  await coreCommand(otherAdmin, 'member.save', {
    email: `${first.ctx.userId}@example.test`,
    role: 'employee',
    personId: otherPerson.id,
    active: true,
  });
  await coreCommand(otherAdmin, 'employment.save', {
    personId: otherPerson.id,
    employerName: 'Synthetic B',
    startOn: '2000-01-01',
    status: 'active',
  });
  const foreignCtx = await getContext(first.ctx.userId, otherCompany.id);
  assert.ok((await start(foreignCtx, 'enroll')).sessionId);
  // Resume the first tenant, start enrollment and terminate while the provider is processing.
  await db()
    .update(hrEmployment)
    .set({ status: 'active', endOn: null, version: 2 })
    .where(eq(hrEmployment.id, employment.id));
  const pending = await start(first.ctx, 'enroll');
  let entered!: () => void, release!: () => void;
  const processing = new Promise<void>((resolve) => {
    entered = resolve;
  });
  templateEntered = entered;
  templateGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const result = capture(first.ctx, 'enroll', pending);
  await processing;
  await db()
    .update(hrEmployment)
    .set({ status: 'ended', endOn: '2001-01-01', version: 3 })
    .where(eq(hrEmployment.id, employment.id));
  release();
  await assert.rejects(result, /employment is not active|employment changed/i);
  assert.equal((await rowsFor(hrFaceProfile, first.person.id)).length, 0);
  assert.equal(
    (await rowsFor(hrFaceSession, first.person.id)).find(
      (row: any) => row.id === pending.sessionId
    )?.status,
    'failed'
  );
});

test('only the face administration view reports the current legacy clock-in override', async () => {
  const original = process.env.FACE_ALLOW_LEGACY_CLOCK_IN;
  const person = await worker();
  try {
    process.env.FACE_ALLOW_LEGACY_CLOCK_IN = 'true';
    assert.equal(
      ((await getFaceWorkspace(admin, true)) as any).capabilities
        .legacyClockInAllowed,
      true
    );
    assert.equal(
      Object.hasOwn(
        ((await getFaceWorkspace(person.ctx)) as any).capabilities,
        'legacyClockInAllowed'
      ),
      false
    );
    await assert.rejects(
      () => getFaceWorkspace(person.ctx, true),
      /Permission denied/
    );
    delete process.env.FACE_ALLOW_LEGACY_CLOCK_IN;
    assert.equal(
      ((await getFaceWorkspace(admin, true)) as any).capabilities
        .legacyClockInAllowed,
      false
    );
    process.env.FACE_ALLOW_LEGACY_CLOCK_IN = 'TRUE';
    assert.equal(
      ((await getFaceWorkspace(admin, true)) as any).capabilities
        .legacyClockInAllowed,
      false
    );
  } finally {
    if (original === undefined) delete process.env.FACE_ALLOW_LEGACY_CLOCK_IN;
    else process.env.FACE_ALLOW_LEGACY_CLOCK_IN = original;
  }
});

const { hrFaceAttempt } = await import('../src/config/db/hr-face-schema');
const { hrCompany, hrTimeline } =
  await import('../src/config/db/hr-core-schema');

async function unlinkedPerson(owner = admin) {
  // A newly entered worker with no app account (onboarding at the site office).
  return coreCommand(owner, 'person.save', {
    fullName: 'Walk-in worker',
    status: 'active',
  }) as Promise<any>;
}
const noticeConsent = {
  noticeVersion: 'face-attendance-2026-10-29',
  noticeLanguage: 'bn',
  workerAcknowledged: true,
  manualAlternativeExplained: true,
};
async function adminEnroll(
  operator: any,
  personId: string,
  extra: Record<string, unknown> = {}
) {
  const session = (await faceCommand(operator, 'session', {
    purpose: 'enroll',
    personId,
    ...(extra.recapture ? { recapture: true } : {}),
  })) as any;
  return {
    session,
    result: (await faceCommand(operator, 'enroll', {
      sessionId: session.sessionId,
      imageBase64: freshImage(),
      consent: true,
      adminConsent: noticeConsent,
      ...(session.replaces
        ? {
            replaceProfileId: session.replaces.id,
            replaceVersion: session.replaces.version,
          }
        : {}),
      ...extra,
    })) as any,
  };
}
const attemptsFor = (personId: string) =>
  db().select().from(hrFaceAttempt).where(eq(hrFaceAttempt.personId, personId));

test('HR enrolls a face for a worker without an account, bound to the person with operator and notice recorded; the operator cannot approve it', async () => {
  const person = await unlinkedPerson();
  const reviewer = await worker({ role: 'hr' });
  const { result } = await adminEnroll(admin, person.id);
  assert.equal(result.profile.status, 'pending');
  assert.equal(result.profile.enrollmentMethod, 'admin');
  const [row] = await rowsFor(hrFaceProfile, person.id);
  assert.equal(row.personId, person.id);
  assert.equal(row.userId, '');
  assert.equal(row.enrolledBy, admin.userId);
  assert.notEqual(row.personId, admin.personId);
  const consent = JSON.parse(row.consentJson);
  assert.equal(consent.method, 'in_person_notice');
  assert.equal(consent.noticeLanguage, 'bn');
  assert.equal(consent.witnessedBy, admin.userId);
  assert.equal(consent.manualAlternativeExplained, true);
  const [audit] = (await rowsFor(hrAuditLog, person.id)).filter(
    (a: any) => a.action === 'face.enroll'
  );
  assert.equal(JSON.parse(audit.afterJson).enrolledBy, admin.userId);
  assert.equal(audit.actorUserId, admin.userId);
  // Four eyes: the capturing operator cannot approve.
  await assert.rejects(
    faceCommand(admin, 'review', {
      id: row.id,
      version: row.version,
      decision: 'approve',
      reason: 'Captured on site',
      identityConfirmed: true,
    }),
    /different HR reviewer/
  );
  await faceCommand(reviewer.ctx, 'review', {
    id: row.id,
    version: row.version,
    decision: 'approve',
    reason: 'Checked passport in person',
    identityConfirmed: true,
  });
  // The worker later gets a login linked to the same person and can clock in
  // without re-enrolling: the reference belongs to the person.
  const accountId = randomUUID();
  await db()
    .insert(user)
    .values({ id: accountId, name: 'Walk-in', email: `${accountId}@x.test` });
  await coreCommand(admin, 'member.save', {
    email: `${accountId}@x.test`,
    role: 'employee',
    personId: person.id,
    active: true,
  });
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    startOn: '2026-01-01',
  });
  const linked = await getContext(accountId, admin.companyId);
  assert.equal(
    ((await getFaceWorkspace(linked)) as any).profile.status,
    'active'
  );
  const out = await capture(linked, 'verify', await start(linked, 'clock_in'));
  assert.equal(out.accepted, true);
});

test('admin enrollment requires face.manage, the same company, an enroll purpose, the current notice and the operating account', async () => {
  const person = await unlinkedPerson();
  const employee = await worker();
  const otherHr = await worker({ role: 'hr' });
  await assert.rejects(
    faceCommand(employee.ctx, 'session', {
      purpose: 'enroll',
      personId: person.id,
    }),
    /Permission denied: face.manage/
  );
  await assert.rejects(
    faceCommand(otherAdmin, 'session', {
      purpose: 'enroll',
      personId: person.id,
    }),
    /not found/
  );
  await assert.rejects(
    faceCommand(admin, 'session', {
      purpose: 'clock_in',
      personId: person.id,
      siteId: site.id,
    }),
    /Only face enrollment/
  );
  const session = (await faceCommand(admin, 'session', {
    purpose: 'enroll',
    personId: person.id,
  })) as any;
  const payload = {
    sessionId: session.sessionId,
    imageBase64: freshImage(),
    consent: true,
  };
  await assert.rejects(
    faceCommand(otherHr.ctx, 'enroll', {
      ...payload,
      adminConsent: noticeConsent,
    }),
    /not found/
  );
  await assert.rejects(
    faceCommand(admin, 'enroll', payload),
    /received the face notice/
  );
  await assert.rejects(
    faceCommand(admin, 'enroll', {
      ...payload,
      adminConsent: { ...noticeConsent, noticeVersion: 'old' },
    }),
    /notice changed/
  );
  assert.equal(calls.templates, 0);
  assert.equal((await rowsFor(hrFaceProfile, person.id)).length, 0);
});

test('re-capture keeps version history, erases the replaced reference, compares against it, and void ends a pending capture', async () => {
  const person = await unlinkedPerson();
  const reviewer = await worker({ role: 'hr' });
  const first = await adminEnroll(admin, person.id);
  await faceCommand(reviewer.ctx, 'review', {
    id: first.result.profile.id,
    version: first.result.profile.version,
    decision: 'approve',
    reason: 'Identity confirmed',
    identityConfirmed: true,
  });
  await assert.rejects(
    faceCommand(admin, 'session', { purpose: 'enroll', personId: person.id }),
    /Choose re-capture/
  );
  const second = await adminEnroll(admin, person.id, { recapture: true });
  assert.equal(second.session.replaces.id, first.result.profile.id);
  const rows = await db()
    .select()
    .from(hrFaceProfile)
    .where(eq(hrFaceProfile.personId, person.id));
  assert.equal(rows.length, 2);
  const old = rows.find((r: any) => r.id === first.result.profile.id)!;
  const fresh = rows.find((r: any) => r.id === second.result.profile.id)!;
  assert.equal(old.status, 'superseded');
  assert.equal(old.templateCipher, '');
  assert.equal(old.reviewImageCipher, null);
  assert.equal(old.endedBy, admin.userId);
  assert.equal(old.endReason, 'recaptured');
  assert.equal(fresh.status, 'pending');
  assert.equal(fresh.supersedesId, old.id);
  assert.equal(fresh.previousMatch, 'matched');
  assert.ok(fresh.version > old.version);
  const recapture = (await rowsFor(hrAuditLog, person.id)).find(
    (a: any) => a.action === 'face.recapture'
  );
  assert.equal(JSON.parse(recapture.beforeJson).status, 'active');
  assert.equal(JSON.parse(recapture.afterJson).previousMatch, 'matched');
  const history: any = await getFacePerson(admin, person.id);
  assert.deepEqual(
    history.history.map((h: any) => h.status),
    ['pending', 'superseded']
  );
  assert.equal(JSON.stringify(history.history).includes(template.data), false);
  await assert.rejects(getFacePerson(otherAdmin, person.id), /not found/);
  await assert.rejects(
    getFacePerson((await worker()).ctx, person.id),
    /Permission denied/
  );
  // A stale re-capture against the superseded version cannot overwrite.
  await faceCommand(admin, 'review', {
    id: fresh.id,
    version: fresh.version,
    decision: 'void',
    reason: 'Blurred capture',
  });
  const [voided] = await db()
    .select()
    .from(hrFaceProfile)
    .where(eq(hrFaceProfile.id, fresh.id));
  assert.equal(voided.status, 'void');
  assert.equal(voided.templateCipher, '');
  const third = await adminEnroll(admin, person.id);
  assert.equal(third.result.profile.status, 'pending');
  assert.equal(
    (await rowsFor(hrFaceProfile, person.id)).filter((r: any) =>
      ['pending', 'active'].includes(r.status)
    ).length,
    1
  );
});

test('recapture never labels unreliable old-reference comparisons as matched', async () => {
  const reviewer = await worker({ role: 'hr' });
  const cases: { override: Record<string, unknown>; expected: string }[] = [
    { override: { accepted: false }, expected: 'unknown' },
    { override: { modelVersion: 'different-model' }, expected: 'unknown' },
    {
      override: { liveness: { status: 'failed', score: 0.2, threshold: 0.8 } },
      expected: 'unknown',
    },
    {
      override: {
        captureFingerprint: {
          version: 'decoded-bgr-hmac-v1',
          digest: 'f'.repeat(64),
        },
      },
      expected: 'unknown',
    },
    {
      override: { matched: false, score: 0.99, accepted: false },
      expected: 'unknown',
    },
    {
      override: { matched: false, score: 0.1, accepted: true },
      expected: 'unknown',
    },
    {
      override: { matched: false, score: 0.1, accepted: false },
      expected: 'not_matched',
    },
  ];
  for (const { override, expected } of cases) {
    control.verifyOverride = {};
    const person = await unlinkedPerson();
    const first = await adminEnroll(admin, person.id);
    await faceCommand(reviewer.ctx, 'review', {
      id: first.result.profile.id,
      version: first.result.profile.version,
      decision: 'approve',
      reason: 'Identity confirmed',
      identityConfirmed: true,
    });
    control.verifyOverride = override;
    const second = await adminEnroll(admin, person.id, { recapture: true });
    const profiles = await rowsFor(hrFaceProfile, person.id);
    const pending = profiles.find(
      (row: any) => row.id === second.result.profile.id
    );
    assert.equal(pending.status, 'pending');
    assert.equal(pending.previousMatch, expected);
    const audit = (await rowsFor(hrAuditLog, person.id)).find(
      (row: any) => row.action === 'face.recapture'
    );
    assert.equal(JSON.parse(audit.afterJson).previousMatch, expected);
  }
});

test('employees withdraw consent for pending or approved references; open sessions are cancelled and self re-enrollment adds a new version', async () => {
  const item = await worker();
  const peer = await worker();
  const pending = await enrolled(item.ctx);
  await assert.rejects(
    faceCommand(peer.ctx, 'withdraw', {
      id: pending.profile.id,
      version: pending.profile.version,
    }),
    /not found/
  );
  await faceCommand(item.ctx, 'withdraw', {
    id: pending.profile.id,
    version: pending.profile.version,
  });
  const [withdrawn] = await rowsFor(hrFaceProfile, item.person.id);
  assert.equal(withdrawn.status, 'withdrawn');
  assert.equal(withdrawn.templateCipher, '');
  assert.equal(withdrawn.reviewImageCipher, null);
  const profileId = await active(item.ctx);
  const open = await start(item.ctx, 'clock_in');
  const [current] = await db()
    .select()
    .from(hrFaceProfile)
    .where(eq(hrFaceProfile.id, profileId));
  assert.ok(current.version > withdrawn.version);
  await faceCommand(item.ctx, 'withdraw', {
    id: current.id,
    version: current.version,
    reason: 'No longer agree',
  });
  await assert.rejects(
    capture(item.ctx, 'verify', open),
    /expired or was already used/
  );
  assert.equal(calls.verify, 0);
  const actions = (await rowsFor(hrAuditLog, item.person.id)).map(
    (a: any) => a.action
  );
  assert.equal(actions.filter((a: string) => a === 'face.withdraw').length, 2);
});

test('HR revocation cancels unused verification sessions before any provider call', async () => {
  const item = await worker();
  const profileId = await active(item.ctx);
  const open = await start(item.ctx, 'clock_in');
  const [profile] = await db()
    .select()
    .from(hrFaceProfile)
    .where(eq(hrFaceProfile.id, profileId));
  await faceCommand(admin, 'review', {
    id: profileId,
    version: profile.version,
    decision: 'revoke',
    reason: 'Left the company',
  });
  const [session] = await db()
    .select()
    .from(hrFaceSession)
    .where(eq(hrFaceSession.id, open.sessionId));
  assert.equal(session.status, 'cancelled');
  await assert.rejects(
    capture(item.ctx, 'verify', open),
    /expired or was already used/
  );
  assert.equal(calls.verify, 0);
});

test('a byte-identical replayed capture is rejected across sessions and queued for HR review', async () => {
  const item = await worker();
  await active(item.ctx);
  const image = freshImage();
  const first = (await faceCommand(item.ctx, 'verify', {
    sessionId: (await start(item.ctx, 'clock_in')).sessionId,
    imageBase64: image,
  })) as any;
  assert.equal(first.accepted, true);
  virtualNow += 60 * 60_000;
  const before = calls.verify;
  await assert.rejects(
    faceCommand(item.ctx, 'verify', {
      sessionId: (await start(item.ctx, 'clock_out')).sessionId,
      imageBase64: image,
    }),
    /already submitted/
  );
  assert.equal(calls.verify, before);
  assert.equal((await rowsFor(hrFacePunch, item.person.id)).length, 1);
  const replay = (await attemptsFor(item.person.id)).find(
    (a: any) => a.outcome === 'replay'
  );
  assert.equal(replay.reviewStatus, 'pending');
  assert.equal(
    JSON.stringify(await attemptsFor(item.person.id)).includes(image),
    false
  );
});

test('failed enrollment liveness and failed verification are audited, queued for review, and lock out after repeated failures until HR resolves them', async () => {
  const item = await worker();
  control.status = 'failed';
  await assert.rejects(
    capture(item.ctx, 'enroll', await start(item.ctx, 'enroll')),
    /Liveness verification did not pass/
  );
  const enrollAudit = (await rowsFor(hrAuditLog, item.person.id)).find(
    (a: any) => a.action === 'face.enroll'
  );
  assert.equal(JSON.parse(enrollAudit.afterJson).accepted, false);
  assert.equal(JSON.parse(enrollAudit.afterJson).outcome, 'liveness_failed');
  control.status = 'passed';
  await active(item.ctx);
  // Indeterminate liveness is routed to manual review, not just a silent fail.
  control.status = 'unavailable';
  const unavailable = await capture(
    item.ctx,
    'verify',
    await start(item.ctx, 'clock_in')
  );
  assert.equal(unavailable.accepted, false);
  assert.equal(unavailable.reviewRequired, true);
  control.status = 'passed';
  control.matched = false;
  for (let i = 0; i < 4; i++)
    await capture(item.ctx, 'verify', await start(item.ctx, 'clock_in'));
  await assert.rejects(start(item.ctx, 'clock_in'), /Too many failed face/);
  const attempts = await attemptsFor(item.person.id);
  assert.deepEqual(attempts.map((a: any) => a.outcome).sort(), [
    'accepted',
    'liveness_failed',
    'liveness_unavailable',
    'no_match',
    'no_match',
    'no_match',
    'no_match',
  ]);
  const queue: any = await getFaceWorkspace(admin, true, {
    attemptStatus: 'pending',
    pageSize: 50,
  });
  const mine = queue.attempts.filter((a: any) => a.personId === item.person.id);
  assert.equal(mine.length, 6);
  assert.equal(JSON.stringify(queue.attempts).includes('imageHash'), false);
  await assert.rejects(
    faceCommand(otherAdmin, 'attempt_review', {
      id: mine[0].id,
      version: mine[0].version,
      resolution: 'genuine_worker',
      note: 'Cross tenant',
    }),
    /not found/
  );
  for (const attempt of mine)
    await faceCommand(admin, 'attempt_review', {
      id: attempt.id,
      version: attempt.version,
      resolution: 'genuine_worker',
      note: 'Poor lighting at gate; worker present',
    });
  control.matched = true;
  const ok = await capture(
    item.ctx,
    'verify',
    await start(item.ctx, 'clock_in')
  );
  assert.equal(ok.accepted, true);
});

test('a recognition outage leaves a pending-review attempt that the worker tried to clock in', async () => {
  const item = await worker();
  await active(item.ctx);
  control.ready = false;
  await assert.rejects(start(item.ctx, 'clock_in'), /temporarily unavailable/);
  const attempt = (await attemptsFor(item.person.id)).find(
    (a: any) => a.outcome !== 'accepted'
  )!;
  assert.equal(attempt.outcome, 'service_unavailable');
  assert.equal(attempt.purpose, 'clock_in');
  assert.equal(attempt.reviewStatus, 'pending');
});

test('face clock timeline uses the company timezone for the business date', async () => {
  const item = await worker();
  await active(item.ctx);
  await db()
    .update(hrCompany)
    .set({ timezone: 'America/Los_Angeles' })
    .where(eq(hrCompany.id, admin.companyId));
  try {
    // 2026-10-26T01:00Z is 25 October in Los Angeles, 26 October in Singapore.
    await capture(item.ctx, 'verify', await start(item.ctx, 'clock_in'));
    const [event] = await db()
      .select()
      .from(hrTimeline)
      .where(
        and(
          eq(hrTimeline.personId, item.person.id),
          eq(hrTimeline.eventType, 'face.clock')
        )
      );
    assert.equal(event.occurredOn, '2026-10-25');
  } finally {
    await db()
      .update(hrCompany)
      .set({ timezone: 'Asia/Singapore' })
      .where(eq(hrCompany.id, admin.companyId));
  }
});

test('deactivating a person erases face references and cancels open face sessions', async () => {
  const item = await worker();
  const profileId = await active(item.ctx);
  const open = await start(item.ctx, 'clock_in');
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, item.person.id));
  await coreCommand(admin, 'person.save', {
    id: person.id,
    version: person.version,
    status: 'inactive',
  });
  const [profile] = await db()
    .select()
    .from(hrFaceProfile)
    .where(eq(hrFaceProfile.id, profileId));
  assert.equal(profile.status, 'revoked');
  assert.equal(profile.templateCipher, '');
  assert.equal(profile.endReason, 'person_inactive');
  const [session] = await db()
    .select()
    .from(hrFaceSession)
    .where(eq(hrFaceSession.id, open.sessionId));
  assert.equal(session.status, 'cancelled');
  assert.ok(
    (await rowsFor(hrAuditLog, item.person.id)).some(
      (a: any) => a.action === 'face.retire'
    )
  );
});

test("HR operator's failed assisted captures do not lock the worker out of self-service clocking", async () => {
  const item = await worker();
  await active(item.ctx);
  control.status = 'failed';
  try {
    for (let i = 0; i < 5; i++)
      await assert.rejects(
        adminEnroll(admin, item.person.id, { recapture: true }),
        /Liveness verification did not pass/
      );
  } finally {
    control.status = 'passed';
  }
  const failed = (await attemptsFor(item.person.id)).filter(
    (a: any) => a.outcome === 'liveness_failed'
  );
  assert.equal(failed.length, 5);
  assert.ok(failed.every((a: any) => a.userId === admin.userId));
  const ok = await capture(
    item.ctx,
    'verify',
    await start(item.ctx, 'clock_in')
  );
  assert.equal(ok.accepted, true);
});

test('face profile guard rejects deleted or altered reference after it was read', async () => {
  const { faceProfileGuard } = await import('../src/modules/hr/face/retention');
  const { atomic } = await import('../src/core/db/atomic');
  for (const change of [
    'delete',
    'template',
    'image',
    'operator',
    'comparison',
  ] as const) {
    const item = await worker();
    const enrollment = await enrolled(item.ctx);
    const [profile] = await rowsFor(hrFaceProfile, item.person.id);
    const prepared = faceProfileGuard(profile);
    if (change === 'delete') {
      await db().delete(hrFaceProfile).where(eq(hrFaceProfile.id, profile.id));
    } else {
      const update =
        change === 'template'
          ? { templateCipher: 'changed' }
          : change === 'image'
            ? { reviewImageCipher: 'changed' }
            : change === 'operator'
              ? { enrolledBy: 'changed' }
              : { previousMatch: 'matched' };
      await db()
        .update(hrFaceProfile)
        .set(update)
        .where(eq(hrFaceProfile.id, profile.id));
    }
    await assert.rejects(
      atomic((q) => [
        prepared,
        q
          .update(hrFaceProfile)
          .set({ status: 'active' })
          .where(eq(hrFaceProfile.id, enrollment.profile.id)),
      ]),
      /Face profile changed/
    );
    const rows = await rowsFor(hrFaceProfile, item.person.id);
    assert.equal(rows.length, change === 'delete' ? 0 : 1);
    if (rows.length) assert.equal(rows[0].status, 'pending');
  }
});

test('approval fails if the pending face reference is deleted or changed before commit', async () => {
  const reviewer = await worker({ role: 'hr' });
  for (const change of ['delete', 'image'] as const) {
    const person = await unlinkedPerson();
    const enrollment = await adminEnroll(admin, person.id);
    const profileId = enrollment.result.profile.id;
    const database = db(),
      originalBatch = database.batch;
    let injected = false;
    database.batch = async function (statements: any[]) {
      if (
        !injected &&
        statements.some((s) =>
          s.toSQL?.().sql.includes('update "hr_face_profile"')
        )
      ) {
        injected = true;
        if (change === 'delete')
          await database
            .delete(hrFaceProfile)
            .where(eq(hrFaceProfile.id, profileId));
        else
          await database
            .update(hrFaceProfile)
            .set({ reviewImageCipher: 'changed' })
            .where(eq(hrFaceProfile.id, profileId));
      }
      return originalBatch.call(this, statements);
    };
    try {
      await assert.rejects(
        faceCommand(reviewer.ctx, 'review', {
          id: profileId,
          version: enrollment.result.profile.version,
          decision: 'approve',
          reason: 'Identity checked',
          identityConfirmed: true,
        }),
        /Face profile changed/
      );
    } finally {
      database.batch = originalBatch;
    }
    assert.equal(injected, true);
    const rows = await rowsFor(hrFaceProfile, person.id);
    assert.equal(rows.length, change === 'delete' ? 0 : 1);
    if (rows.length) assert.equal(rows[0].status, 'pending');
    assert.equal(
      (await rowsFor(hrAuditLog, person.id)).filter(
        (r: any) => r.action === 'face.approve'
      ).length,
      0
    );
  }
});

test('deactivation fails closed when a face reference appears after its retention read', async () => {
  const item = await worker();
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, item.person.id));
  const { faceRetirementSteps } =
    await import('../src/modules/hr/face/retention');
  const { atomic } = await import('../src/core/db/atomic');
  // Retention steps prepared while the worker had no reference...
  const steps = await faceRetirementSteps(admin, person.id);
  // ...then an enrollment commits before the deactivation does.
  await enrolled(item.ctx);
  await assert.rejects(
    atomic((q) => steps(q)),
    /Face profile changed/
  );
  const [row] = await rowsFor(hrFaceProfile, person.id);
  assert.equal(row.status, 'pending');
});
