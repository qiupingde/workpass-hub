import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-claim-tenant-clock-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-claims-clock-only',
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
const d1 = process.env.HR_CLAIM_CLOCK_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const { hrCompany } = await import('../src/config/db/hr-core-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { claimTenantClock, claimLocalDay } =
  await import('../src/modules/hr/claims/clock');
const { claimAuthority } = await import('../src/modules/hr/claims/authority');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
});

test('tenant civil dates and bounds follow timezone and daylight-saving transitions', () => {
  const instant = Date.parse('2030-01-02T00:30:00Z');
  assert.equal(claimLocalDay(instant, 'Asia/Singapore').today, '2030-01-02');
  assert.equal(
    claimLocalDay(instant, 'America/Los_Angeles').today,
    '2030-01-01'
  );
  assert.equal(claimLocalDay(instant, 'Asia/Dhaka').today, '2030-01-02');
  const spring = claimLocalDay(
    Date.parse('2030-03-10T18:00:00Z'),
    'America/Los_Angeles'
  );
  assert.equal(spring.end - spring.start, 23 * 3600);
  const autumn = claimLocalDay(
    Date.parse('2030-11-03T18:00:00Z'),
    'America/Los_Angeles'
  );
  assert.equal(autumn.end - autumn.start, 25 * 3600);
});

test('foreman and subject admission use tenant day, with guarded timezone and day changes', async () => {
  const owner = randomUUID(),
    workerId = randomUUID(),
    foremanId = randomUUID(),
    foreignId = randomUUID();
  for (const id of [owner, workerId, foremanId, foreignId])
    await db()
      .insert(user)
      .values({ id, name: 'Synthetic', email: `${id}@clock.example.test` });
  const company = await createCompany(owner, { name: 'Synthetic clock' }),
    foreign = await createCompany(foreignId, { name: 'Synthetic foreign' });
  const admin = await getContext(owner, company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic employee',
    status: 'active',
  });
  await coreCommand(admin, 'member.save', {
    email: `${workerId}@clock.example.test`,
    role: 'employee',
    personId: person.id,
  });
  await coreCommand(admin, 'member.save', {
    email: `${foremanId}@clock.example.test`,
    role: 'foreman',
  });
  await coreCommand(admin, 'employment.save', {
    personId: person.id,
    employerName: 'Synthetic',
    startOn: '2030-01-02',
    endOn: '2030-01-02',
    status: 'active',
  });
  const site = await coreCommand(admin, 'site.save', { name: 'Synthetic' });
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    foremanUserId: foremanId,
    startOn: '2030-01-02',
    endOn: '2030-01-02',
  });
  const worker = await getContext(workerId, company.id),
    foreman = await getContext(foremanId, company.id);
  const oldNow = Date.now;
  try {
    Date.now = () => Date.parse('2030-01-02T00:30:00Z');
    await db()
      .update(hrCompany)
      .set({ timezone: 'Asia/Singapore' })
      .where(eq(hrCompany.id, company.id));
    await claimAuthority(worker).subject(
      { companyId: company.id, userId: workerId },
      person.id
    );
    await claimAuthority(foreman).authorize(
      { companyId: company.id, userId: foremanId },
      'claim.review',
      person.id
    );
    await db()
      .update(hrCompany)
      .set({ timezone: 'America/Los_Angeles' })
      .where(eq(hrCompany.id, company.id));
    await assert.rejects(
      claimAuthority(worker).subject(
        { companyId: company.id, userId: workerId },
        person.id
      ),
      /SUBJECT_NOT_ELIGIBLE/
    );
    await assert.rejects(
      claimAuthority(foreman).authorize(
        { companyId: company.id, userId: foremanId },
        'claim.review',
        person.id
      ),
      /PERMISSION_DENIED/
    );
    const stale = await claimTenantClock(company.id);
    await assert.rejects(
      atomic(() => [stale.guard]),
      /CLAIM_TENANT_DATE_CHANGED/
    );
  } finally {
    Date.now = oldNow;
  }
  await db()
    .update(hrCompany)
    .set({ timezone: 'Asia/Singapore' })
    .where(eq(hrCompany.id, company.id));
  const current = await claimTenantClock(company.id);
  await atomic(() => [current.guard]);
  await db()
    .update(hrCompany)
    .set({ timezone: 'America/New_York' })
    .where(eq(hrCompany.id, foreign.id));
  await atomic(() => [current.guard]);
  await assert.rejects(
    atomic((q) => [
      q
        .update(hrCompany)
        .set({ timezone: 'America/Los_Angeles' })
        .where(eq(hrCompany.id, company.id)),
      current.guard,
    ]),
    /CLAIM_TENANT_DATE_CHANGED/
  );
  assert.equal(
    (
      await db()
        .select({ timezone: hrCompany.timezone })
        .from(hrCompany)
        .where(eq(hrCompany.id, company.id))
    )[0].timezone,
    'Asia/Singapore'
  );
});
