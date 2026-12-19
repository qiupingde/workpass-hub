import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

// Synthetic site-location fixtures; no Google Maps request is made.
const directory = await mkdtemp(join(tmpdir(), 'workpass-site-location-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-site-location-tests',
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
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrSite, hrAuditLog } = await import('../src/config/db/hr-core-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
after(async () => {
  await cleanupHrTest(directory, db());
});

async function fixture() {
  const ids = { admin: randomUUID(), foreman: randomUUID() };
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({ id, name: id, email: `${id}@site-location.example.test` });
  const company = await createCompany(ids.admin, {
    name: 'Synthetic site locations',
  });
  const admin = await getContext(ids.admin, company.id);
  await coreCommand(admin, 'member.save', {
    email: `${ids.foreman}@site-location.example.test`,
    role: 'foreman',
  });
  const foreman = await getContext(ids.foreman, company.id);
  return { company, admin, foreman };
}
const row = async (id: string) =>
  (await db().select().from(hrSite).where(eq(hrSite.id, id)))[0]!;

test('a map-picked site point is stored, reopened, edited and audited', async () => {
  const f = await fixture();
  const site = await coreCommand(f.admin, 'site.save', {
    name: 'Synthetic Jurong site',
    address: '1 Synthetic Road, Singapore 600001',
    latitude: '1.33451234567',
    longitude: '103.7420001',
  });
  let stored = await row(site.id);
  assert.equal(stored.latitude, 1.3345123);
  assert.equal(stored.longitude, 103.7420001);
  assert.equal(stored.address, '1 Synthetic Road, Singapore 600001');
  // An edit that does not touch the point keeps it.
  await coreCommand(f.admin, 'site.save', {
    id: site.id,
    version: 1,
    name: 'Synthetic Jurong site (renamed)',
  });
  stored = await row(site.id);
  assert.equal(stored.latitude, 1.3345123);
  await coreCommand(f.admin, 'site.save', {
    id: site.id,
    version: 2,
    latitude: 1.29,
    longitude: 103.85,
  });
  stored = await row(site.id);
  assert.deepEqual([stored.latitude, stored.longitude], [1.29, 103.85]);
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, f.company.id),
        eq(hrAuditLog.entityId, site.id)
      )
    );
  const last = audits.find((a: unknown) =>
    JSON.stringify(a).includes('103.85')
  );
  assert.ok(last, 'audit keeps the new point');
  assert.ok(JSON.stringify(last).includes('103.7420001'), 'and the old one');
  // Clearing both is allowed; the address text stays usable on its own.
  await coreCommand(f.admin, 'site.save', {
    id: site.id,
    version: 3,
    latitude: '',
    longitude: '',
  });
  stored = await row(site.id);
  assert.deepEqual([stored.latitude, stored.longitude], [null, null]);
});

test('site points must be complete, numeric and inside Singapore', async () => {
  const f = await fixture();
  for (const point of [
    { latitude: 1.3 },
    { longitude: 103.8 },
    { latitude: 103.8, longitude: 1.3 },
    { latitude: 0, longitude: 0 },
    { latitude: 1.55, longitude: 103.75 }, // Johor Bahru interior
    { latitude: 22.3, longitude: 114.2 },
    { latitude: '1e0', longitude: '103.8' },
    { latitude: '0x1', longitude: '103.8' },
    { latitude: 'abc', longitude: '103.8' },
    { latitude: Number.NaN, longitude: 103.8 },
  ])
    await assert.rejects(
      coreCommand(f.admin, 'site.save', { name: 'Bad point', ...point }),
      Error,
      JSON.stringify(point)
    );
  assert.equal(
    (await db().select().from(hrSite).where(eq(hrSite.name, 'Bad point')))
      .length,
    0
  );
});

test('a foreman without site.write cannot move a site point', async () => {
  const f = await fixture();
  const site = await coreCommand(f.admin, 'site.save', {
    name: 'Synthetic permission site',
    latitude: 1.3,
    longitude: 103.8,
  });
  await assert.rejects(
    coreCommand(f.foreman, 'site.save', {
      id: site.id,
      version: 1,
      latitude: 1.31,
      longitude: 103.81,
    })
  );
  assert.equal((await row(site.id)).latitude, 1.3);
});
