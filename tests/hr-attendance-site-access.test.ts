import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type { AttendanceLocation } from '../src/config/hr/attendance';
import type { HrContext } from '../src/config/hr/types';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

// All coordinates and users in this suite are synthetic. These tests prove
// server decisions, not live-device GPS, face identity, or liveness.
const directory = await mkdtemp(
  join(tmpdir(), 'workpass-attendance-site-access-')
);
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-attendance-site-access-tests',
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
const { atomic } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const { hrMembership, hrPerson, hrSite } =
  await import('../src/config/db/hr-core-schema');
const { hrAttendanceSiteAccess } =
  await import('../src/config/db/hr-attendance-schema');
const { hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { attendanceCommand: command, getAttendance: get } =
  await import('../src/modules/hr/attendance');
const { attendanceSiteGuard, assertAttendanceSite } =
  await import('../src/modules/hr/attendance/site-access');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});

// Synthetic points inside Singapore; fences elsewhere are policy-invalid.
const SG = { latitude: 1.3, longitude: 103.8 };
const latitudeAtMeters = (meters: number) =>
  SG.latitude + ((meters / 6_371_008.8) * 180) / Math.PI;
const freshLocation = (
  patch: Partial<AttendanceLocation> = {}
): AttendanceLocation => ({
  status: 'available',
  latitude: SG.latitude,
  longitude: SG.longitude,
  accuracyMeters: 5,
  capturedAt: Date.now(),
  mockReported: false,
  ...patch,
});
const discover = (
  ctx: HrContext,
  location = freshLocation(),
  extra: Record<string, unknown> = {}
): Promise<any> =>
  command(ctx, 'sites.discover', { location, page: 1, pageSize: 50, ...extra });
const access = (ctx: HrContext, personId: string): Promise<any> =>
  get(ctx, { view: 'site-access', personId });

test('bound HR personal restrictions do not hide sites from the management picker', async () => {
  const f = await fixture();
  await db()
    .update(hrMembership)
    .set({ personId: f.other.id })
    .where(
      and(
        eq(hrMembership.companyId, f.company.id),
        eq(hrMembership.userId, f.ids.hr!)
      )
    );
  const hr = await getContext(f.ids.hr!, f.company.id);
  await f.save({ personId: f.other.id, mode: 'selected', siteIds: [] });
  const management: any = await get(hr, {
    view: 'sites',
    businessDate: '2026-10-28',
  });
  assert.equal(management.total, 2);
  const personal: any = await get(hr, {
    view: 'sites',
    businessDate: '2026-10-28',
    personId: f.other.id,
  });
  assert.equal(personal.total, 0);
  assert.equal((await discover(hr)).total, 0);
  await assert.rejects(
    assertAttendanceSite(hr, f.other.id, f.site.id),
    /access denied/
  );
});

async function fixture() {
  const ids = Object.fromEntries(
    ['admin', 'hr', 'employee', 'foreman', 'finance', 'caseworker'].map(
      (key) => [key, randomUUID()]
    )
  );
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({ id, name: id, email: `${id}@attendance-site.example.test` });
  const company = await createCompany(ids.admin!, {
    name: 'Synthetic attendance site access',
  });
  const admin = await getContext(ids.admin!, company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic site employee',
    status: 'active',
  });
  const other = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic other employee',
    status: 'active',
  });
  for (const role of [
    'hr',
    'employee',
    'foreman',
    'finance',
    'caseworker',
  ] as const) {
    await coreCommand(admin, 'member.save', {
      email: `${ids[role]}@attendance-site.example.test`,
      role,
      personId: role === 'employee' ? person.id : null,
    });
  }
  const worker = await getContext(ids.employee!, company.id);
  const site = await coreCommand(admin, 'site.save', {
    name: 'Z nearest synthetic site',
    address: '1 Synthetic Road, Singapore',
    latitude: 1.3,
    longitude: 103.8,
  });
  const second = await coreCommand(admin, 'site.save', {
    name: 'A further synthetic site',
  });
  const save = (data: Record<string, unknown> = {}): Promise<any> =>
    command(admin, 'site-access.save', {
      personId: person.id,
      mode: 'selected',
      siteIds: [site.id],
      version: 0,
      idempotencyKey: randomUUID(),
      ...data,
    });
  const fence = async (
    siteId: string,
    meters = 0,
    patch: Record<string, unknown> = {}
  ) => {
    const saved = (await command(admin, 'fence.save', {
      idempotencyKey: randomUUID(),
      definition: {
        siteId,
        name: 'Synthetic published fence',
        latitude: latitudeAtMeters(meters),
        longitude: SG.longitude,
        radiusMeters: 100,
        maxAccuracyMeters: 20,
        maxLocationAgeSeconds: 60,
        maxFutureSkewSeconds: 5,
        mode: 'required',
        ...patch,
      },
    })) as { id: string };
    await command(admin, 'fence.publish', {
      id: saved.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
  };
  return {
    ids,
    company,
    admin,
    person,
    other,
    worker,
    site,
    second,
    save,
    fence,
  };
}

test('unconfigured personal access inherits all active company sites without any assignment', async () => {
  const f = await fixture();
  assert.deepEqual(await access(f.admin, f.person.id), {
    personId: f.person.id,
    mode: 'company_all',
    siteIds: [],
    version: 0,
  });
  const list = await discover(f.worker);
  assert.equal(list.mode, 'company_all');
  assert.equal(list.personId, f.person.id);
  assert.equal(list.total, 2);
  assert.deepEqual(
    new Set(list.items.map((s: any) => s.id)),
    new Set([f.site.id, f.second.id])
  );
  await assertAttendanceSite(f.worker, f.person.id, f.site.id);
  await atomic(() => [attendanceSiteGuard(f.worker, f.person.id, f.second.id)]);
  const legacy = (await get(f.worker, {
    view: 'sites',
    businessDate: '2026-10-28',
  })) as any;
  assert.equal(
    legacy.total,
    2,
    'the existing self picker must use the same authorization policy'
  );
});

test('discovery identifies changes anywhere in the authorized multi-page result', async () => {
  const f = await fixture();
  const location = freshLocation();
  const first = await discover(f.worker, location, { page: 1, pageSize: 1 });
  const next = await discover(f.worker, location, { page: 2, pageSize: 1 });
  assert.match(first.snapshot, /^[a-f0-9]{64}$/);
  assert.equal(next.snapshot, first.snapshot);
  const unseen = next.items[0].id;
  await db()
    .update(hrSite)
    .set({ name: 'Updated synthetic site' })
    .where(eq(hrSite.id, unseen));
  const changed = await discover(f.worker, location, { page: 2, pageSize: 1 });
  assert.equal(changed.total, first.total);
  assert.equal(changed.version, first.version);
  assert.equal(changed.recommendedSiteId, first.recommendedSiteId);
  assert.notEqual(changed.snapshot, first.snapshot);
});

test('new active sites are inherited and deactivated sites disappear immediately', async () => {
  const f = await fixture();
  const third = await coreCommand(f.admin, 'site.save', {
    name: 'New inherited site',
  });
  assert.equal((await discover(f.worker)).total, 3);
  await db()
    .update(hrSite)
    .set({ status: 'inactive' })
    .where(eq(hrSite.id, f.site.id));
  const list = await discover(f.worker);
  assert.deepEqual(
    new Set(list.items.map((s: any) => s.id)),
    new Set([f.second.id, third.id])
  );
  await assert.rejects(assertAttendanceSite(f.worker, f.person.id, f.site.id));
});

test('selected multiple sites and explicit empty selection never fall back to company_all', async () => {
  const f = await fixture();
  const third = await coreCommand(f.admin, 'site.save', {
    name: 'Not selected site',
  });
  const saved = await f.save({ siteIds: [f.site.id, f.second.id] });
  assert.equal(saved.version, 1);
  assert.equal((await discover(f.worker)).total, 2);
  await assert.rejects(assertAttendanceSite(f.worker, f.person.id, third.id));
  await f.save({ siteIds: [], version: 1 });
  const empty = await discover(f.worker);
  assert.equal(empty.mode, 'selected');
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.items, []);
  assert.equal(empty.recommendedSiteId, null);
  assert.ok(empty.reasonCodes.includes('no_authorized_sites'));
  await assert.rejects(assertAttendanceSite(f.worker, f.person.id, f.site.id));
  const back = await f.save({ mode: 'company_all', siteIds: [], version: 2 });
  assert.equal(back.version, 3);
  assert.equal((await discover(f.worker)).total, 3);
});

test('granting, reading, discovering and direct site assertions are tenant scoped', async () => {
  const f = await fixture(),
    foreign = await fixture();
  await assert.rejects(f.save({ siteIds: [foreign.site.id] }));
  await assert.rejects(f.save({ personId: foreign.person.id }));
  await assert.rejects(access(f.admin, foreign.person.id));
  await assert.rejects(
    assertAttendanceSite(f.worker, f.person.id, foreign.site.id)
  );
  await assert.rejects(
    assertAttendanceSite(f.worker, f.person.id, randomUUID())
  );
  const list = await discover(f.worker);
  assert.ok(!JSON.stringify(list).includes(foreign.site.id));
  assert.ok(!JSON.stringify(list).includes(foreign.person.id));
  await assert.rejects(
    discover(f.worker, freshLocation(), { personId: foreign.person.id })
  );
});

test('only current HR/admin permissions allow personal site configuration', async () => {
  const f = await fixture();
  const hr = await getContext(f.ids.hr!, f.company.id);
  assert.equal((await access(hr, f.person.id)).mode, 'company_all');
  await command(hr, 'site-access.save', {
    personId: f.person.id,
    mode: 'selected',
    siteIds: [],
    version: 0,
    idempotencyKey: randomUUID(),
  });
  for (const role of ['employee', 'foreman', 'finance', 'caseworker']) {
    const ctx = await getContext(f.ids[role]!, f.company.id);
    if (role === 'employee') {
      assert.equal((await access(ctx, f.person.id)).mode, 'selected');
      await assert.rejects(access(ctx, f.other.id));
    } else await assert.rejects(access(ctx, f.person.id));
    await assert.rejects(
      command(ctx, 'site-access.save', {
        personId: f.person.id,
        mode: 'company_all',
        siteIds: [],
        version: 1,
        idempotencyKey: randomUUID(),
      })
    );
  }
  await db()
    .update(hrMembership)
    .set({ role: 'finance' })
    .where(eq(hrMembership.id, f.admin.membershipId));
  await assert.rejects(access(f.admin, f.person.id));
  await assert.rejects(f.save({ version: 1 }));
});

test('changed person binding and disabled membership cannot reuse a discovery context', async () => {
  const f = await fixture();
  await db()
    .update(hrMembership)
    .set({ personId: f.other.id })
    .where(eq(hrMembership.id, f.worker.membershipId));
  await assert.rejects(discover(f.worker));
  const rebound = await getContext(f.ids.employee!, f.company.id);
  assert.equal((await discover(rebound)).personId, f.other.id);
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, rebound.membershipId));
  await assert.rejects(discover(rebound));
});

test('inactive employees cannot acquire a new site authorization', async () => {
  const f = await fixture();
  await db()
    .update(hrPerson)
    .set({ status: 'inactive' })
    .where(eq(hrPerson.id, f.person.id));
  await assert.rejects(assertAttendanceSite(f.worker, f.person.id, f.site.id));
  await assert.rejects(
    atomic(() => [attendanceSiteGuard(f.worker, f.person.id, f.site.id)])
  );
});

test('discovery orders distance, preserves overlapping choices, and recommends nearest eligible site', async () => {
  const f = await fixture();
  await f.fence(f.site.id, 10);
  await f.fence(f.second.id, 40);
  const list = await discover(f.worker);
  assert.deepEqual(
    list.items.map((s: any) => s.id),
    [f.site.id, f.second.id]
  );
  assert.deepEqual(
    list.items.map((s: any) => s.location.distanceMeters),
    [10, 40]
  );
  assert.ok(
    list.items.every((s: any) => s.eligible && s.location.geometry === 'within')
  );
  assert.ok(
    list.items.every((s: any) => s.location.identityVerified === false)
  );
  assert.equal(list.recommendedSiteId, f.site.id);
  assert.deepEqual(list.reasonCodes, []);
  // The worker app shows the same map-picked point and address read-only.
  assert.deepEqual(
    list.items.map((s: any) => [s.address, s.latitude, s.longitude]),
    [
      ['1 Synthetic Road, Singapore', 1.3, 103.8],
      ['', null, null],
    ]
  );
  const secondPage = await discover(f.worker, freshLocation(), {
    page: 2,
    pageSize: 1,
  });
  assert.equal(secondPage.total, 2);
  assert.equal(secondPage.items[0].id, f.second.id);
  assert.equal(
    secondPage.recommendedSiteId,
    f.site.id,
    'recommendation is global, not limited to the current page'
  );
});

test('an unfenced site has no fabricated distance or compliant status', async () => {
  const f = await fixture();
  const list = await discover(f.worker);
  for (const item of list.items) {
    assert.equal(item.fence, null);
    assert.equal(item.location.distanceMeters, null);
    assert.equal(item.location.geometry, 'unknown');
    assert.equal(item.eligible, false);
    assert.ok(item.location.flags.includes('fence_not_configured'));
  }
  assert.equal(list.recommendedSiteId, null);
  assert.ok(list.reasonCodes.includes('no_compliant_sites'));
});

for (const status of ['denied', 'unavailable', 'not_requested'] as const) {
  test(`discovery preserves ${status} and ignores leftover coordinates`, async () => {
    const f = await fixture();
    await f.fence(f.site.id);
    await f.save();
    const list = await discover(f.worker, freshLocation({ status }));
    const item = list.items[0];
    assert.equal(item.location.distanceMeters, null);
    assert.equal(item.location.geometry, 'unknown');
    assert.equal(item.eligible, false);
    assert.ok(item.location.flags.includes(`location_${status}`));
    assert.equal(list.recommendedSiteId, null);
  });
}

for (const [label, patch, flag] of [
  ['stale', { capturedAt: Date.now() - 90_000 }, 'location_stale'],
  ['low precision', { accuracyMeters: 21 }, 'location_low_accuracy'],
  ['future fix', { capturedAt: Date.now() + 300_000 }, 'location_from_future'],
  ['mock signal', { mockReported: true }, 'location_mock_reported'],
  ['outside', { latitude: latitudeAtMeters(110) }, 'location_outside'],
  [
    'boundary uncertainty',
    { latitude: latitudeAtMeters(98) },
    'location_boundary_uncertain',
  ],
] as const) {
  test(`nearby ${label} evidence cannot become an eligible recommendation`, async () => {
    const f = await fixture();
    await f.fence(f.site.id);
    await f.save();
    const list = await discover(f.worker, freshLocation(patch));
    assert.equal(list.items[0].eligible, false);
    assert.ok(list.items[0].location.flags.includes(flag));
    assert.equal(list.recommendedSiteId, null);
    assert.ok(list.reasonCodes.includes('no_compliant_sites'));
  });
}

test('advisory fence warning remains visible and is never advertised as eligible', async () => {
  const f = await fixture();
  await f.fence(f.site.id, 0, { mode: 'advisory' });
  await f.save();
  const list = await discover(f.worker, freshLocation({ status: 'denied' }));
  assert.equal(list.items[0].location.disposition, 'warning');
  assert.equal(list.items[0].eligible, false);
  assert.equal(list.recommendedSiteId, null);
});

test('selection changes and stop/delete races are caught inside atomic authorization guards', async () => {
  const f = await fixture();
  const allowedGuard = attendanceSiteGuard(f.worker, f.person.id, f.site.id);
  await f.save({ siteIds: [] });
  await assert.rejects(atomic(() => [allowedGuard]));
  await f.save({ mode: 'company_all', siteIds: [], version: 1 });
  const stoppedGuard = attendanceSiteGuard(f.worker, f.person.id, f.site.id);
  await db()
    .update(hrSite)
    .set({ status: 'inactive' })
    .where(eq(hrSite.id, f.site.id));
  await assert.rejects(atomic(() => [stoppedGuard]));
  const deletedGuard = attendanceSiteGuard(f.worker, f.person.id, f.second.id);
  await db().delete(hrSite).where(eq(hrSite.id, f.second.id));
  await assert.rejects(
    atomic(() => [deletedGuard]),
    'a missing site row must fail closed'
  );
});

test('optimistic version claims admit only one concurrent first save and one concurrent update', async () => {
  const f = await fixture();
  const first = await Promise.allSettled([
    f.save(),
    f.save({ siteIds: [f.second.id] }),
  ]);
  assert.equal(first.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await access(f.admin, f.person.id)).version, 1);
  const next = await Promise.allSettled([
    f.save({ version: 1 }),
    f.save({ siteIds: [], version: 1 }),
  ]);
  assert.equal(next.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await access(f.admin, f.person.id)).version, 2);
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceSiteAccess)
        .where(
          and(
            eq(hrAttendanceSiteAccess.companyId, f.company.id),
            eq(hrAttendanceSiteAccess.personId, f.person.id)
          )
        )
    ).length,
    1
  );
});

test('identical request retries replay once while reused keys with different content conflict', async () => {
  const f = await fixture();
  const data = {
    personId: f.person.id,
    mode: 'selected',
    siteIds: [f.site.id],
    version: 0,
    idempotencyKey: randomUUID(),
  };
  const [a, b] = await Promise.all([
    command(f.admin, 'site-access.save', data),
    command(f.admin, 'site-access.save', data),
  ]);
  assert.deepEqual(a, b);
  assert.deepEqual(await command(f.admin, 'site-access.save', data), a);
  await assert.rejects(
    command(f.admin, 'site-access.save', { ...data, siteIds: [] })
  );
  assert.equal((await access(f.admin, f.person.id)).version, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(
          and(
            eq(hrOperationReceipt.companyId, f.company.id),
            eq(hrOperationReceipt.requestKey, data.idempotencyKey)
          )
        )
    ).length,
    1
  );
});

test('invalid mode, duplicate IDs, incomplete version and malformed location are rejected', async () => {
  const f = await fixture();
  for (const patch of [
    { mode: 'all' },
    { mode: 'company_all' },
    { siteIds: [f.site.id, f.site.id] },
    { version: -1 },
    { version: undefined },
    { siteIds: [randomUUID()] },
  ]) {
    await assert.rejects(f.save(patch));
  }
  await assert.rejects(discover(f.worker, freshLocation({ latitude: 91 })));
  await assert.rejects(
    discover(f.worker, freshLocation({ accuracyMeters: -1 }))
  );
  await assert.rejects(discover(f.worker, freshLocation(), { pageSize: 51 }));
  assert.equal((await access(f.admin, f.person.id)).version, 0);
});
