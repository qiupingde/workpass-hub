import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type {
  AttendancePage,
  AttendancePerson,
  AttendanceSite,
  AttendanceSiteAccess,
} from '../src/config/hr/attendance';
import type { HrContext } from '../src/config/hr/types';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(
  join(tmpdir(), 'workpass-site-access-options-')
);
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-site-access-options-tests',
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
const d1 = process.env.HR_ATTENDANCE_SITE_ACCESS_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrMembership, hrSite } =
  await import('../src/config/db/hr-core-schema');
const { hrAttendanceSiteAccess } =
  await import('../src/config/db/hr-attendance-schema');
const { hrTenantRolePolicy } =
  await import('../src/config/db/hr-tenant-templates-schema');
const { ROLE_PERMISSIONS } = await import('../src/config/hr/permissions');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { attendanceCommand, getAttendance } =
  await import('../src/modules/hr/attendance');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});

const people = (ctx: HrContext, query: Record<string, unknown> = {}) =>
  getAttendance(ctx, { view: 'site-access-people', ...query }) as Promise<
    AttendancePage<AttendancePerson>
  >;
const sites = (ctx: HrContext, query: Record<string, unknown> = {}) =>
  getAttendance(ctx, { view: 'site-access-sites', ...query }) as Promise<
    AttendancePage<AttendanceSite>
  >;
const access = (ctx: HrContext, personId: string) =>
  getAttendance(ctx, {
    view: 'site-access',
    personId,
  }) as Promise<AttendanceSiteAccess>;
const denied = (error: unknown) =>
  error instanceof Error &&
  (error as Error & { status?: number }).status === 403;
const changed = (error: unknown) =>
  error instanceof Error &&
  (error as Error & { status?: number }).status === 409;

async function fixture() {
  const ids = {
    admin: randomUUID(),
    hr: randomUUID(),
    employee: randomUUID(),
    finance: randomUUID(),
    foreman: randomUUID(),
  };
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic selector user',
        email: `${id}@site-options.example.test`,
      });
  const company = await createCompany(ids.admin, {
    name: 'Synthetic selector company',
  });
  const admin = await getContext(ids.admin, company.id);
  const first = await coreCommand(admin, 'person.save', {
    fullName: 'Alpha selector person',
    personnelCode: 'OPTIONS-A',
    status: 'active',
  });
  const second = await coreCommand(admin, 'person.save', {
    fullName: 'Beta selector person',
    personnelCode: 'OPTIONS-B',
    status: 'active',
  });
  const inactivePerson = await coreCommand(admin, 'person.save', {
    fullName: 'Inactive selector person',
    status: 'inactive',
  });
  const prospect = await coreCommand(admin, 'person.save', {
    fullName: 'Prospect selector person',
    status: 'prospect',
  });
  for (const role of ['hr', 'employee', 'finance', 'foreman'] as const)
    await coreCommand(admin, 'member.save', {
      email: `${ids[role]}@site-options.example.test`,
      role,
      personId:
        role === 'hr' ? first.id : role === 'employee' ? second.id : null,
    });
  const firstSite = await coreCommand(admin, 'site.save', {
    name: 'Alpha selector site',
  });
  const secondSite = await coreCommand(admin, 'site.save', {
    name: 'Beta 100% selector site',
  });
  const inactiveSite = await coreCommand(admin, 'site.save', {
    name: 'Inactive selector site',
    status: 'inactive',
  });
  const hr = await getContext(ids.hr, company.id);
  const save = (input: Record<string, unknown> = {}) =>
    attendanceCommand(admin, 'site-access.save', {
      personId: first.id,
      mode: 'selected',
      siteIds: [],
      version: 0,
      idempotencyKey: randomUUID(),
      ...input,
    }) as Promise<AttendanceSiteAccess>;
  return {
    ids,
    company,
    admin,
    hr,
    first,
    second,
    inactivePerson,
    prospect,
    firstSite,
    secondSite,
    inactiveSite,
    save,
  };
}

test('real HR and admin selectors return only active same-company minimal summaries', async () => {
  const f = await fixture();
  const foreign = await fixture();
  for (const ctx of [f.hr, f.admin]) {
    const p = await people(ctx);
    assert.deepEqual(
      p.items.map((row) => row.id),
      [f.first.id, f.second.id]
    );
    assert.equal(p.total, 2);
    assert.deepEqual(Object.keys(p.items[0]!).sort(), [
      'id',
      'name',
      'personCode',
    ]);
    const s = await sites(ctx);
    assert.deepEqual(s.items, [
      { id: f.firstSite.id, name: 'Alpha selector site', fence: null },
      { id: f.secondSite.id, name: 'Beta 100% selector site', fence: null },
    ]);
    assert.equal(s.total, 2);
    for (const id of [foreign.first.id, f.inactivePerson.id, f.prospect.id])
      assert.deepEqual((await people(ctx, { id })).items, []);
    for (const id of [foreign.firstSite.id, f.inactiveSite.id])
      assert.deepEqual((await sites(ctx, { id })).items, []);
    await assert.rejects(
      access(ctx, foreign.first.id),
      /not found in this company/
    );
  }
});

test('management selectors paginate and search literal names or personnel codes', async () => {
  const f = await fixture();
  const p = await people(f.hr, {
    page: '2',
    pageSize: '1',
    companyId: f.company.id,
  });
  assert.equal(p.total, 2);
  assert.equal(p.page, 2);
  assert.equal(p.pageSize, 1);
  assert.equal(p.items[0]!.id, f.second.id);
  assert.equal(
    (await people(f.hr, { search: 'aLPHa' })).items[0]!.id,
    f.first.id
  );
  assert.equal(
    (await people(f.hr, { search: p.items[0]!.personCode })).items[0]!.id,
    f.second.id
  );
  assert.deepEqual(
    (await sites(f.hr, { search: '%' })).items.map((row) => row.id),
    [f.secondSite.id]
  );
  assert.equal(
    (await sites(f.hr, { page: 2, pageSize: 1 })).items[0]!.id,
    f.secondSite.id
  );
  assert.deepEqual((await sites(f.hr, { search: "' OR 1=1 --" })).items, []);
  await assert.rejects(sites(f.hr, { pageSize: 51 }));
  await assert.rejects(people(f.hr, { search: 'a'.repeat(161) }));
});

test('self-read, finance and foreman capabilities do not authorize management selectors', async () => {
  const f = await fixture();
  for (const role of ['employee', 'finance', 'foreman'] as const) {
    const ctx = await getContext(f.ids[role], f.company.id);
    await assert.rejects(people(ctx), denied);
    await assert.rejects(sites(ctx), denied);
  }
});

test('a bound manager with selected empty self access still sees all management options', async () => {
  const f = await fixture();
  await f.save();
  assert.deepEqual((await access(f.hr, f.first.id)).siteIds, []);
  assert.equal((await people(f.hr)).total, 2);
  assert.equal((await sites(f.hr)).total, 2);
  const discovery: any = await attendanceCommand(f.hr, 'sites.discover', {
    location: { status: 'not_requested' },
  });
  assert.equal(discovery.total, 0);
});

test('isolated capability fixture: selectors need only attendance.sites.manage', async () => {
  const f = await fixture();
  await f.save();
  // The production HR policy currently locks attendance/manage and schedule/manage.
  // Narrow only this test process's baseline to prove the new selector boundary;
  // this is not a claim that the current role editor creates this capability set.
  const original = ROLE_PERMISSIONS.hr;
  try {
    ROLE_PERMISSIONS.hr = ['attendance.sites.manage'];
    const ctx = await getContext(f.ids.hr, f.company.id);
    assert.deepEqual(ctx.permissions, ['attendance.sites.manage']);
    assert.equal((await people(ctx)).total, 2);
    assert.equal((await sites(ctx)).total, 2);
    await assert.rejects(
      getAttendance(ctx, { view: 'people', month: '2026-10' }),
      denied
    );
  } finally {
    ROLE_PERMISSIONS.hr = original;
  }
});

test('real HR role revocation and role or membership version changes reject old contexts', async () => {
  const f = await fixture();
  const policyId = randomUUID();
  await db().insert(hrTenantRolePolicy).values({
    id: policyId,
    companyId: f.company.id,
    role: 'hr',
    permissionsJson: '[]',
    version: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await assert.rejects(people(f.hr), changed);
  await assert.rejects(sites(f.hr), changed);
  const revoked = await getContext(f.ids.hr, f.company.id);
  await assert.rejects(people(revoked), denied);
  await assert.rejects(sites(revoked), denied);
  await db()
    .update(hrTenantRolePolicy)
    .set({ permissionsJson: '["attendance.sites.manage"]', version: 2 })
    .where(eq(hrTenantRolePolicy.id, policyId));
  const restored = await getContext(f.ids.hr, f.company.id);
  assert.equal((await sites(restored)).total, 2);
  await db()
    .update(hrTenantRolePolicy)
    .set({ version: 3 })
    .where(eq(hrTenantRolePolicy.id, policyId));
  await assert.rejects(people(restored), changed);
  await assert.rejects(sites(restored), changed);
  const current = await getContext(f.ids.hr, f.company.id);
  await db()
    .update(hrMembership)
    .set({ version: current.authorization.membershipVersion + 1 })
    .where(eq(hrMembership.id, current.membershipId));
  await assert.rejects(people(current), changed);
  await assert.rejects(sites(current), changed);
  const beforeDisable = await getContext(f.ids.hr, f.company.id);
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, current.membershipId));
  await assert.rejects(people(beforeDisable), denied);
  await assert.rejects(sites(beforeDisable), denied);
});

test('selected labels retain inactive local sites and hide foreign or missing names; save receipts stay unchanged', async () => {
  const f = await fixture();
  const foreign = await fixture();
  const initial = await f.save({ siteIds: [f.firstSite.id, f.secondSite.id] });
  await db()
    .update(hrSite)
    .set({ status: 'inactive' })
    .where(eq(hrSite.id, f.secondSite.id));
  const missingId = randomUUID();
  const siteIds = [
    f.firstSite.id,
    f.secondSite.id,
    missingId,
    foreign.firstSite.id,
  ];
  // Simulate a historical/deleted/corrupted reference without widening save rules.
  await db()
    .update(hrAttendanceSiteAccess)
    .set({ siteIdsJson: JSON.stringify(siteIds) })
    .where(
      and(
        eq(hrAttendanceSiteAccess.companyId, f.company.id),
        eq(hrAttendanceSiteAccess.personId, f.first.id)
      )
    );
  const read = await access(f.hr, f.first.id);
  assert.deepEqual(read.siteIds, siteIds);
  assert.deepEqual(read.selectedSites, [
    { id: f.firstSite.id, name: 'Alpha selector site', status: 'active' },
    {
      id: f.secondSite.id,
      name: 'Beta 100% selector site',
      status: 'inactive',
    },
    { id: missingId, name: null, status: 'unknown' },
    { id: foreign.firstSite.id, name: null, status: 'unknown' },
  ]);
  const input = {
    personId: f.first.id,
    mode: 'selected',
    siteIds: [f.firstSite.id],
    version: initial.version,
    idempotencyKey: randomUUID(),
  };
  const saved = await attendanceCommand(f.hr, 'site-access.save', input);
  assert.deepEqual(saved, {
    personId: f.first.id,
    mode: 'selected',
    siteIds: [f.firstSite.id],
    version: 2,
  });
  assert.deepEqual(
    await attendanceCommand(f.hr, 'site-access.save', input),
    saved
  );
  assert.deepEqual((await access(f.hr, f.first.id)).selectedSites, [
    { id: f.firstSite.id, name: 'Alpha selector site', status: 'active' },
  ]);
});
