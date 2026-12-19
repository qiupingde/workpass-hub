import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type { AttendanceFenceDefinition } from '../src/config/hr/attendance';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-attendance-fences-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-attendance-fence-tests',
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
const d1 = process.env.HR_ATTENDANCE_FENCES_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrMembership, hrAuditLog, hrTimeline } =
  await import('../src/config/db/hr-core-schema');
const { hrAttendanceFence: fences } =
  await import('../src/config/db/hr-attendance-schema');
const { hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const {
  createCompany,
  getContext,
  coreCommand,
  getWorkspace,
  auditLogValues,
  auditEvent,
} = await import('../src/modules/hr/core');
const {
  attendanceFenceCommand: command,
  attendanceFences: list,
  currentAttendanceFence: current,
} = await import('../src/modules/hr/attendance/fences');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
async function fixture() {
  const ids = Object.fromEntries(
    ['admin', 'finance', 'foreman', 'employee', 'caseworker'].map((k) => [
      k,
      randomUUID(),
    ])
  );
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({ id, name: id, email: `${id}@fence.example.test` });
  const company = await createCompany(ids.admin!, {
      name: 'Synthetic fence versions',
    }),
    admin = await getContext(ids.admin!, company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic fence employee',
    status: 'active',
  });
  for (const role of ['finance', 'foreman', 'employee', 'caseworker'] as const)
    await coreCommand(admin, 'member.save', {
      email: `${ids[role]}@fence.example.test`,
      role,
      personId: role === 'employee' ? person.id : null,
    });
  const site = await coreCommand(admin, 'site.save', {
      name: 'Synthetic fence A',
    }),
    second = await coreCommand(admin, 'site.save', {
      name: 'Synthetic fence B',
    });
  const definition: AttendanceFenceDefinition = {
    siteId: site.id,
    name: 'Test fence',
    latitude: 1.3,
    longitude: 103.8,
    radiusMeters: 100,
    maxAccuracyMeters: 30,
    maxLocationAgeSeconds: 60,
    maxFutureSkewSeconds: 5,
    mode: 'required',
  };
  const save = (data: Record<string, unknown> = {}) =>
    command(admin, 'fence.save', {
      definition,
      idempotencyKey: randomUUID(),
      ...data,
    });
  const publish = (id: string, version = 1) =>
    command(admin, 'fence.publish', {
      id,
      version,
      idempotencyKey: randomUUID(),
    });
  return {
    ids,
    company,
    admin,
    person,
    site,
    second,
    definition,
    save,
    publish,
  };
}
const stored = async (id: string) =>
  (await db().select().from(fences).where(eq(fences.id, id)))[0]!;

test('drafts stay private to management and only an explicitly published version becomes current', async () => {
  const f = await fixture();
  const draft = await f.save();
  assert.equal(await current(f.admin, f.site.id), null);
  const edited = await f.save({
    id: draft.id,
    version: 1,
    definition: { ...f.definition, radiusMeters: 150 },
  });
  assert.equal(edited.id, draft.id);
  await assert.rejects(f.publish(draft.id, 1), /changed/);
  await f.publish(draft.id, 2);
  const active = await current(f.admin, f.site.id);
  assert.equal(active?.version, 3);
  assert.equal(active?.definition.radiusMeters, 150);
  assert.equal(active?.revision, 1);
  await assert.rejects(f.publish(draft.id, 3), /changed/);
});
test('editing a published version creates a separate revision and publishing preserves old definition', async () => {
  const f = await fixture();
  const first = await f.save();
  await f.publish(first.id);
  const original = await stored(first.id);
  const next = await f.save({
    id: first.id,
    version: 2,
    definition: { ...f.definition, mode: 'advisory', radiusMeters: 200 },
  });
  assert.notEqual(next.id, first.id);
  assert.equal((await current(f.admin, f.site.id))?.id, first.id);
  await f.publish(next.id);
  const before = await stored(first.id),
    after = await current(f.admin, f.site.id);
  assert.equal(before.definitionJson, original.definitionJson);
  assert.equal(before.version, original.version);
  assert.equal(before.status, 'published');
  assert.equal(before.isCurrent, false);
  assert.equal(after?.revision, 2);
  assert.equal(after?.key, original.key);
  assert.equal(after?.definition.mode, 'advisory');
});
test('fence chain cannot change site or create competing independent chains for the same site', async () => {
  const f = await fixture();
  const first = await f.save();
  await assert.rejects(
    f.save({
      id: first.id,
      version: 1,
      definition: { ...f.definition, siteId: f.second.id },
    }),
    /changed/
  );
  await assert.rejects(f.save(), /changed/);
  await assert.rejects(
    f.save({
      version: 1,
      definition: { ...f.definition, siteId: f.second.id },
    }),
    /changed/
  );
  assert.ok(
    (await f.save({ definition: { ...f.definition, siteId: f.second.id } })).id
  );
});
test('same request replays once and a reused key with different payload or action conflicts', async () => {
  const f = await fixture();
  const data = { definition: f.definition, idempotencyKey: randomUUID() };
  const first = await command(f.admin, 'fence.save', data);
  assert.deepEqual(await command(f.admin, 'fence.save', data), first);
  await assert.rejects(
    command(f.admin, 'fence.save', {
      ...data,
      definition: { ...f.definition, radiusMeters: 200 },
    })
  );
  await assert.rejects(
    command(f.admin, 'fence.publish', {
      id: first.id,
      version: 1,
      idempotencyKey: data.idempotencyKey,
    })
  );
  assert.equal((await list(f.admin, {})).total, 1);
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
test('concurrent first creates serialize a single site chain', async () => {
  const f = await fixture();
  const outcomes = await Promise.allSettled([f.save(), f.save()]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal((await list(f.admin, {})).total, 1);
});
test('concurrent draft updates and publications each accept only one claimed version', async () => {
  const f = await fixture();
  const first = await f.save();
  const edits = await Promise.allSettled([
    f.save({
      id: first.id,
      version: 1,
      definition: { ...f.definition, radiusMeters: 101 },
    }),
    f.save({
      id: first.id,
      version: 1,
      definition: { ...f.definition, radiusMeters: 102 },
    }),
  ]);
  assert.equal(edits.filter((x) => x.status === 'fulfilled').length, 1);
  const published = await Promise.allSettled([
    f.publish(first.id, 2),
    f.publish(first.id, 2),
  ]);
  assert.equal(published.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal((await current(f.admin, f.site.id))?.version, 3);
});
test('concurrent identical keys return the same result without duplicate revisions', async () => {
  const f = await fixture();
  const data = { definition: f.definition, idempotencyKey: randomUUID() };
  const results = await Promise.all([
    command(f.admin, 'fence.save', data),
    command(f.admin, 'fence.save', data),
  ]);
  assert.equal(results[0]?.id, results[1]?.id);
  assert.equal((await list(f.admin, {})).total, 1);
});
test('publishing an older draft cannot roll back a newer published fence', async () => {
  const f = await fixture();
  const first = await f.save();
  await f.publish(first.id);
  const second = await f.save({ id: first.id, version: 2 }),
    third = await f.save({ id: first.id, version: 2 });
  await f.publish(third.id);
  await assert.rejects(f.publish(second.id), /newer/);
  assert.equal((await current(f.admin, f.site.id))?.id, third.id);
});
test('all management reads and writes are current-role and company scoped', async () => {
  const f = await fixture(),
    foreign = await fixture();
  const first = await f.save();
  for (const role of ['finance', 'foreman', 'employee'] as const) {
    const ctx = await getContext(f.ids[role]!, f.company.id);
    await assert.rejects(list(ctx, {}), /Permission/);
    await assert.rejects(
      command(ctx, 'fence.save', {
        definition: f.definition,
        idempotencyKey: randomUUID(),
      }),
      /Permission/
    );
    await assert.rejects(
      command(ctx, 'fence.publish', {
        id: first.id,
        version: 1,
        idempotencyKey: randomUUID(),
      }),
      /Permission/
    );
  }
  await assert.rejects(
    command(foreign.admin, 'fence.publish', {
      id: first.id,
      version: 1,
      idempotencyKey: randomUUID(),
    }),
    /not found/
  );
  await assert.rejects(
    f.save({ definition: { ...f.definition, siteId: foreign.site.id } }),
    /not found/
  );
  await assert.rejects(current(f.admin, foreign.site.id), /not found/);
  await assert.rejects(list(f.admin, { siteId: foreign.site.id }), /not found/);
  await db()
    .update(hrMembership)
    .set({ role: 'finance' })
    .where(eq(hrMembership.id, f.admin.membershipId));
  await assert.rejects(list(f.admin, {}), /changed/);
  await assert.rejects(f.publish(first.id), /changed/);
});
test('list pagination and status filters have tenant-local totals and stable pages', async () => {
  const f = await fixture(),
    foreign = await fixture();
  await foreign.save();
  const first = await f.save();
  await f.publish(first.id);
  await f.save({ id: first.id, version: 2 });
  await f.save({ definition: { ...f.definition, siteId: f.second.id } });
  const a = await list(f.admin, { page: 1, pageSize: 2 }),
    b = await list(f.admin, { page: 2, pageSize: 2 });
  assert.equal(a.total, 3);
  assert.equal(a.items.length, 2);
  assert.equal(b.items.length, 1);
  assert.equal(new Set([...a.items, ...b.items].map((x) => x.id)).size, 3);
  assert.equal((await list(f.admin, { status: 'published' })).total, 1);
  assert.equal((await list(f.admin, { siteId: f.site.id })).total, 2);
  await assert.rejects(list(f.admin, { pageSize: 51 }));
});
test('coordinate, accuracy, freshness and version boundaries are explicit and finite', async () => {
  const f = await fixture();
  for (const change of [
    { latitude: 91 },
    { longitude: -181 },
    { radiusMeters: 0 },
    { maxAccuracyMeters: -1 },
    { maxLocationAgeSeconds: 86401 },
    { maxFutureSkewSeconds: 0.5 },
    { latitude: NaN },
    { radiusMeters: Infinity },
    // Outside Singapore: swapped/typo coordinates and a point at 0,0.
    { latitude: 0, longitude: 0 },
    { latitude: 1.3, longitude: 1.38 },
    { latitude: 22.3, longitude: 114.2 },
    // A huge radius or accuracy makes "required" a no-op; 0 rejects every fix.
    { radiusMeters: 40_000_000 },
    { radiusMeters: 9.99 },
    { radiusMeters: 5001 },
    { maxAccuracyMeters: 40_000_000 },
    { maxAccuracyMeters: 0 },
    { maxAccuracyMeters: 501 },
  ])
    await assert.rejects(
      f.save({ definition: { ...f.definition, ...change } }),
      Error,
      JSON.stringify(change)
    );
  const boundary = await f.save({
    definition: {
      ...f.definition,
      latitude: 1.15,
      longitude: 104.1,
      radiusMeters: 5000,
      maxAccuracyMeters: 5,
      maxLocationAgeSeconds: 0,
      maxFutureSkewSeconds: 0,
    },
  });
  await f.publish(boundary.id);
  assert.equal((await current(f.admin, f.site.id))?.definition.latitude, 1.15);
});

test('a legacy draft outside Singapore can be read but not published', async () => {
  const f = await fixture();
  const draft = await f.save();
  await db()
    .update(fences)
    .set({
      definitionJson: JSON.stringify({
        ...f.definition,
        latitude: 0,
        longitude: 0,
        radiusMeters: 40_000_000,
      }),
    })
    .where(eq(fences.id, draft.id));
  const listed = await list(f.admin, { status: 'draft' });
  assert.equal(listed.items[0]?.definition.radiusMeters, 40_000_000);
  await assert.rejects(f.publish(draft.id));
  assert.equal(await current(f.admin, f.site.id), null);
});

test('general personnel audit access cannot expose attendance reasons or timeline evidence', async () => {
  const f = await fixture();
  const id = randomUUID();
  await db()
    .insert(hrAuditLog)
    .values(
      auditLogValues(f.admin, {
        personId: f.person.id,
        entityType: 'attendance',
        entityId: id,
        action: 'attendance.correction.submit',
        sensitivity: 'attendance',
        reason: 'Synthetic private correction reason',
        after: { id },
      })
    );
  await db()
    .insert(hrTimeline)
    .values(
      auditEvent(f.admin, {
        personId: f.person.id,
        category: 'attendance',
        eventType: 'correction_submitted',
        title: 'Synthetic correction',
        occurredOn: '2026-10-26',
        sourceType: 'attendance',
        sourceId: id,
        sensitivity: 'attendance',
        details: { reason: 'Synthetic private evidence' },
      })
    );
  const visible = await getWorkspace(f.admin);
  assert.ok(visible.auditLogs.some((row) => row.entityId === id));
  assert.ok(visible.timeline.some((row) => row.sourceId === id));
  for (const role of ['caseworker', 'finance'] as const) {
    const ctx = await getContext(f.ids[role]!, f.company.id);
    const hidden = await getWorkspace(ctx);
    assert.ok(!hidden.auditLogs.some((row) => row.entityId === id));
    assert.ok(!hidden.timeline.some((row) => row.sourceId === id));
    assert.ok(!JSON.stringify(hidden).includes('Synthetic private'));
  }
});
