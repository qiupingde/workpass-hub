/** Business/SQL integration only: no biometric model, identity or PAD accuracy claim. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-limit-derived-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-limit-derived-test-only',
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
const d1 = process.env.HR_WORK_LIMIT_DERIVED_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(dir, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const { hrClockSession, hrFacePunch, hrFaceSession } =
  await import('../src/config/db/hr-face-schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { hrWorkLimitPolicy, hrWorkLimitDayRevision } =
  await import('../src/config/db/hr-work-limit-schema');
const { coreCommand, createCompany, getContext } =
  await import('../src/modules/hr/core');
const { prepareClock } = await import('../src/modules/hr/face/clock');
const { windowDays } = await import('../src/modules/hr/work-limits/source');

after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
});

async function fixture() {
  const owner = randomUUID(),
    employee = randomUUID();
  for (const id of [owner, employee])
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic limit test',
        email: `${id}@example.test`,
      });
  const company = await createCompany(owner, {
      name: 'Synthetic derived-limit company',
    }),
    admin = await getContext(owner, company.id),
    person = await coreCommand(admin, 'person.save', {
      fullName: 'Synthetic derived worker',
    }),
    site = await coreCommand(admin, 'site.save', {
      name: 'Synthetic derived site',
    });
  await coreCommand(admin, 'member.save', {
    email: `${employee}@example.test`,
    role: 'employee',
    personId: person.id,
    active: true,
  });
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    startOn: '2020-01-01',
  });
  const worker = await getContext(employee, company.id),
    clockId = randomUUID(),
    sessionId = randomUUID(),
    now = Date.now();
  await db()
    .insert(hrClockSession)
    .values({
      id: clockId,
      companyId: company.id,
      personId: person.id,
      userId: employee,
      siteId: site.id,
      startedAt: now - 3600000,
    });
  await db()
    .insert(hrFaceSession)
    .values({
      id: sessionId,
      companyId: company.id,
      personId: person.id,
      userId: employee,
      purpose: 'clock_out',
      siteId: site.id,
      status: 'processing',
      createdAt: now,
      expiresAt: now + 300000,
    });
  const [session] = await db()
    .select()
    .from(hrFaceSession)
    .where(eq(hrFaceSession.id, sessionId));
  return { admin, worker, company, person, site, clockId, session };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

// Policy publication itself is tested through the API in the main service suite.
// This fixture places an already-published zero-minute policy at a chosen race point.
async function configure(f: Fixture, isCurrent = 1) {
  await db()
    .insert(hrWorkLimitPolicy)
    .values({
      id: randomUUID(),
      companyId: f.company.id,
      revision: 1,
      version: 2,
      name: 'Explicit synthetic zero-minute cap',
      status: 'published',
      isCurrent,
      definitionJson: JSON.stringify({
        enforcementStage: 'save',
        weekStartsOn: 1,
        rules: [
          {
            window: 'day',
            metric: 'work_minutes',
            maxMinutes: 0,
            mode: 'block',
          },
        ],
      }),
      createdBy: f.admin.userId,
      createdAt: Date.now(),
      publishedBy: f.admin.userId,
      publishedAt: Date.now(),
    });
}
const verification = {
  matched: true,
  score: 1,
  threshold: 0.5,
  accepted: true,
  quality: { faceCount: 1 as const },
  liveness: { status: 'passed' as const },
  modelVersion: 'synthetic-business-fixture',
  captureFingerprint: {
    version: 'decoded-bgr-hmac-v1' as const,
    digest: 'a'.repeat(64),
  },
};

async function commit(
  f: Fixture,
  prepared: Awaited<ReturnType<typeof prepareClock>>
) {
  await atomic((q) => [
    ...prepared.steps(q),
    q
      .update(hrFaceSession)
      .set({
        status: 'completed',
        resultJson: prepared.storedOutput(prepared.output),
      })
      .where(eq(hrFaceSession.id, f.session.id)),
  ]);
  const [saved] = await db()
      .select()
      .from(hrFaceSession)
      .where(eq(hrFaceSession.id, f.session.id)),
    [clock] = await db()
      .select()
      .from(hrClockSession)
      .where(eq(hrClockSession.id, f.clockId)),
    punches = await db()
      .select()
      .from(hrFacePunch)
      .where(eq(hrFacePunch.companyId, f.company.id)),
    drafts: Array<typeof hrTimesheet.$inferSelect> = await db()
      .select()
      .from(hrTimesheet)
      .where(eq(hrTimesheet.companyId, f.company.id)),
    revisions: Array<typeof hrWorkLimitDayRevision.$inferSelect> = await db()
      .select()
      .from(hrWorkLimitDayRevision)
      .where(eq(hrWorkLimitDayRevision.companyId, f.company.id));
  const result = JSON.parse(saved.resultJson!);
  assert.equal(saved.status, 'completed');
  assert.ok(clock.endedAt && clock.endedAt > clock.startedAt);
  assert.equal(clock.status, 'closed');
  assert.equal(punches.length, 1);
  assert.equal(punches[0].clockSessionId, f.clockId);
  assert.equal(result.requiresTimeReview, true);
  assert.deepEqual(
    [...result.timesheetDraftIds].sort(),
    drafts.map((d) => d.id).sort()
  );
  return { result, drafts, revisions };
}

test('unconfigured legacy face clock keeps truthful daily drafts and records source revisions', async () => {
  const f = await fixture(),
    prepared = await prepareClock(f.worker, f.session, verification),
    result = await commit(f, prepared);
  assert.ok(result.drafts.length >= 1);
  assert.ok(result.drafts.every((d) => d.status === 'draft'));
  assert.ok(result.drafts.reduce((sum, d) => sum + d.normalMinutes, 0) >= 59);
  assert.equal(
    result.revisions.length,
    new Set(result.drafts.map((d) => d.date)).size
  );
  assert.ok(result.revisions.every((r) => r.revision === 1));
});

test('a configured company retains raw clock-out and requires explicit capped derivation', async () => {
  const f = await fixture();
  await configure(f);
  const prepared = await prepareClock(f.worker, f.session, verification),
    result = await commit(f, prepared);
  assert.deepEqual(result.drafts, []);
  assert.deepEqual(result.revisions, []);
  assert.deepEqual(result.result.timesheetDraftIds, []);
});

test('policy activated after face preparation suppresses drafts inside SQL without losing the raw event', async () => {
  const f = await fixture(),
    prepared = await prepareClock(f.worker, f.session, verification);
  assert.ok(prepared.output.timesheetDraftIds.length > 0);
  await configure(f);
  const result = await commit(f, prepared);
  assert.deepEqual(result.drafts, []);
  assert.deepEqual(result.revisions, []);
  assert.deepEqual(result.result.timesheetDraftIds, []);
});

test('historical inactive policy does not masquerade as current configuration or change old-clock compatibility', async () => {
  const f = await fixture();
  await configure(f, 0);
  const prepared = await prepareClock(f.worker, f.session, verification),
    result = await commit(f, prepared);
  assert.ok(result.drafts.length > 0);
  assert.ok(result.revisions.every((r) => r.revision === 1));
});

test('source vectors cover a whole month plus both boundary weeks without duplicates or a 31-day truncation', () => {
  const row = {
    personId: 'synthetic-person',
    window: 'month' as const,
    metric: 'work_minutes' as const,
    maxMinutes: 2000,
    mode: 'block' as const,
    previousContributionMinutes: 0,
    proposedContributionMinutes: 1,
    deltaMinutes: 1,
  };
  const vector = windowDays([
    { ...row, startDate: '2026-03-01', endDate: '2026-03-31' },
    { ...row, window: 'week', startDate: '2026-02-23', endDate: '2026-03-01' },
    { ...row, window: 'week', startDate: '2026-03-30', endDate: '2026-04-05' },
  ]);
  assert.equal(vector.length, 42);
  assert.equal(new Set(vector.map((d) => d.date)).size, 42);
  assert.equal(vector[0].date, '2026-02-23');
  assert.equal(vector.at(-1)!.date, '2026-04-05');
});

test('the last supported calendar day terminates its source vector at that day', () => {
  const vector = windowDays([
    {
      personId: 'synthetic-person',
      window: 'day',
      metric: 'work_minutes',
      maxMinutes: 1,
      mode: 'block',
      previousContributionMinutes: 0,
      proposedContributionMinutes: 1,
      deltaMinutes: 1,
      startDate: '9999-12-31',
      endDate: '9999-12-31',
    },
  ]);
  assert.deepEqual(vector, [
    { personId: 'synthetic-person', date: '9999-12-31' },
  ]);
});
