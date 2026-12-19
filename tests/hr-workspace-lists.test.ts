import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-lists-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'only-local-isolated-test-key-not-credential',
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
const { hrTimeline } = await import('../src/config/db/hr-core-schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const core = await import('../src/modules/hr/core');
const { createCompany, getContext, coreCommand, getWorkspace } = core;
const { getOperations } = await import('../src/modules/hr/operations');
after(() => cleanupHrTest(dir, db()));

for (const id of ['owner', 'other', 'foreman', 'finance', 'caseworker'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const company = await createCompany('owner', { name: 'Lists A' });
const companyB = await createCompany('other', { name: 'Lists B' });
const admin = await getContext('owner', company.id);
const other = await getContext('other', companyB.id);
for (const role of ['foreman', 'finance', 'caseworker'])
  await coreCommand(admin, 'member.save', {
    email: `${role}@example.test`,
    role,
    active: true,
  });
const foreman = await getContext('foreman', company.id),
  finance = await getContext('finance', company.id),
  caseworker = await getContext('caseworker', company.id);

const people: Array<{ id: string; version: number }> = [];
for (let i = 0; i < 30; i++)
  people.push(
    await coreCommand(admin, 'person.save', {
      fullName: `Worker ${String(i).padStart(2, '0')}`,
      passportNumber: `LIST-P${i}`,
      status: i % 3 === 0 ? 'active' : 'prospect',
    })
  );
await coreCommand(other, 'person.save', { fullName: 'Worker foreign' });
const site = await coreCommand(admin, 'site.save', {
  name: 'Tuas Yard',
  foremanUserId: 'foreman',
});
const otherSite = await coreCommand(admin, 'site.save', { name: 'Jurong' });
// people[1] is currently assigned to the foreman; people[3]'s assignment ended,
// so only its in-window timesheets stay visible and the person leaves the list.
await coreCommand(admin, 'assignment.save', {
  personId: people[1].id,
  siteId: site.id,
  startOn: '2026-10-01',
});
await coreCommand(admin, 'assignment.save', {
  personId: people[3].id,
  siteId: site.id,
  startOn: '2026-10-01',
  endOn: '2026-10-15',
});
await coreCommand(admin, 'assignment.save', {
  personId: people[2].id,
  siteId: otherSite.id,
  startOn: '2026-10-01',
});
const now = Date.now();
const sheet = (
  personId: string,
  siteId: string,
  date: string,
  status: string,
  n: number
) => ({
  id: `ts-${n}`,
  companyId: company.id,
  personId,
  siteId,
  date,
  normalMinutes: 480,
  status,
  version: 1,
  createdAt: now + n,
  updatedAt: now + n,
  createdBy: 'owner',
});
const rows = [];
for (let d = 1; d <= 31; d++) {
  const date = `2026-10-${String(d).padStart(2, '0')}`;
  rows.push(
    sheet(people[1].id, site.id, date, d % 2 ? 'submitted' : 'approved', d),
    sheet(people[2].id, otherSite.id, date, 'draft', 100 + d),
    sheet(people[3].id, site.id, date, 'draft', 200 + d)
  );
}
await db().insert(hrTimesheet).values(rows);

test('people list pages on the server with a hard limit cap and stable order', async () => {
  const first = await core.listPeople(admin, { page: 1, limit: 12 });
  assert.equal(first.total, 30);
  assert.equal(first.items.length, 12);
  assert.equal(first.items[0].fullName, 'Worker 00');
  const third = await core.listPeople(admin, { page: 3, limit: 12 });
  assert.deepEqual(
    third.items.map((p) => p.fullName),
    Array.from({ length: 6 }, (_, i) => `Worker ${24 + i}`)
  );
  const capped = await core.listPeople(admin, { limit: 100000 });
  assert.equal(capped.limit, core.HR_LIST_MAX_LIMIT);
  assert.ok(capped.items.every((p) => p.companyId === company.id));
  await assert.rejects(core.listPeople(admin, { page: 0 }));
});

test('people list filters by search, status and tags in the query', async () => {
  assert.deepEqual(
    (await core.listPeople(admin, { q: 'worker 07' })).items.map((p) => p.id),
    [people[7].id]
  );
  assert.deepEqual(
    (await core.listPeople(admin, { q: 'list-p12' })).items.map((p) => p.id),
    [people[12].id]
  );
  const active = await core.listPeople(admin, { status: 'active', limit: 100 });
  assert.equal(active.total, 10);
  assert.ok(active.items.every((p) => p.status === 'active'));
  await assert.rejects(core.listPeople(admin, { status: 'bogus' }));
  const tag = await coreCommand(admin, 'tag.save', { name: 'Crew A' });
  await coreCommand(admin, 'person.tags.save', {
    personId: people[4].id,
    version: people[4].version,
    tagIds: [tag.id],
    changeReason: 'grouping',
  });
  assert.deepEqual(
    (await core.listPeople(admin, { tagIds: tag.id })).items.map((p) => p.id),
    [people[4].id]
  );
});

test('people list keeps role scope and masking in the query', async () => {
  const mine = await core.listPeople(foreman, { limit: 100 });
  assert.deepEqual(
    mine.items.map((p) => p.id),
    [people[1].id]
  );
  assert.equal(mine.total, 1);
  assert.equal(mine.items[0].passportNumber, null);
  // Foreman cannot discover people by identity numbers they are not shown.
  assert.equal((await core.listPeople(foreman, { q: 'LIST-P1' })).total, 0);
  const masked = await core.listPeople(finance, { q: 'LIST-P1' });
  assert.equal(masked.total, 0);
  assert.equal(
    (await core.listPeople(finance, { limit: 1 })).items[0].passportNumber,
    null
  );
  assert.equal((await core.listPeople(other, {})).total, 1);
});

test('timesheet list filters by status, date range and person with a total', async () => {
  const page = await core.listTimesheets(admin, { limit: 10 });
  assert.equal(page.total, 93);
  assert.equal(page.items.length, 10);
  assert.equal(page.items[0].date, '2026-10-31');
  const submitted = await core.listTimesheets(admin, {
    status: 'submitted',
    from: '2026-10-10',
    to: '2026-10-20',
    limit: 100,
  });
  assert.equal(submitted.total, 5);
  assert.ok(
    submitted.items.every(
      (r) =>
        r.status === 'submitted' &&
        r.date >= '2026-10-10' &&
        r.date <= '2026-10-20'
    )
  );
  const byPerson = await core.listTimesheets(admin, {
    personId: people[2].id,
    limit: 5,
    page: 7,
  });
  assert.equal(byPerson.total, 31);
  assert.equal(byPerson.items.length, 1);
  assert.equal(
    (await core.listTimesheets(admin, { q: 'jurong', limit: 1 })).total,
    31
  );
  await assert.rejects(
    core.listTimesheets(admin, { from: '2026-10-20', to: '2026-10-10' })
  );
  await assert.rejects(core.listTimesheets(admin, { status: 'nope' }));
  assert.equal(
    (await core.listTimesheets(admin, { limit: 5000 })).limit,
    core.HR_LIST_MAX_LIMIT
  );
});

test('timesheet list applies the foreman assignment window in the query', async () => {
  const mine = await core.listTimesheets(foreman, { limit: 100 });
  assert.equal(mine.total, 46);
  assert.ok(
    mine.items.every(
      (r) =>
        r.siteId === site.id &&
        (r.personId === people[1].id ||
          (r.personId === people[3].id && r.date <= '2026-10-15'))
    )
  );
  // Out-of-scope people are indistinguishable from missing ones.
  await assert.rejects(
    core.listTimesheets(foreman, { personId: people[2].id }),
    /not found/
  );
  await assert.rejects(core.listTimesheets(caseworker, {}), /time\.read/);
  assert.equal((await core.listTimesheets(other, {})).total, 0);
});

test('workspace bundle scopes the foreman in SQL and bounds timeline and timesheets', async () => {
  const ws = await getWorkspace(foreman);
  assert.deepEqual(
    ws.people.map((p) => p.id),
    [people[1].id]
  );
  assert.deepEqual(
    ws.sites.map((s) => s.id),
    [site.id]
  );
  assert.ok(ws.assignments.every((a) => a.foremanUserId === 'foreman'));
  await db()
    .insert(hrTimeline)
    .values(
      Array.from({ length: core.WORKSPACE_TIMELINE_LIMIT + 5 }, (_, i) => ({
        id: `tl-${i}`,
        companyId: company.id,
        personId: people[0].id,
        category: 'person',
        eventType: 'note',
        title: 'Event',
        occurredOn: '2026-09-01',
        sourceType: 'person',
        sourceId: people[0].id,
        sensitivity: 'person',
        actorUserId: 'owner',
        createdAt: now + i,
      }))
    );
  const full = await getWorkspace(admin, { timeline: 'all', audit: false });
  assert.equal(full.timeline.length, core.WORKSPACE_TIMELINE_LIMIT);
  const ops = await getOperations(admin, {
    finance: false,
    timesheetLimit: 7,
  });
  assert.equal(ops.timesheets.length, 7);
  assert.equal(ops.timesheets[0].date, '2026-10-31');
  assert.equal(
    (await getOperations(admin, { finance: false })).timesheets.length,
    93
  );
});

test('foreman day board keeps every in-window timesheet; office bundle is capped', async () => {
  assert.equal(
    core.workspaceTimesheetLimit(admin),
    core.WORKSPACE_TIMESHEET_LIMIT
  );
  assert.equal(
    core.workspaceTimesheetLimit(finance),
    core.WORKSPACE_TIMESHEET_LIMIT
  );
  assert.equal(core.workspaceTimesheetLimit(foreman), undefined);
  // The foreman board derives each picked date's rows from the bundle, so an
  // older recorded day must not disappear behind the office cap.
  const board = await getOperations(foreman, {
    finance: false,
    timesheetLimit: core.workspaceTimesheetLimit(foreman),
  });
  assert.equal(board.timesheets.length, 46);
  assert.ok(board.timesheets.some((r) => r.date === '2026-10-10'));
});

test('web people and time tabs read server pages, not the whole workspace', async () => {
  const [peopleView, timeView, route] = await Promise.all([
    readFile('src/blocks/hr/workspace/people.tsx', 'utf8'),
    readFile('src/blocks/hr/workspace/time.tsx', 'utf8'),
    readFile('src/routes/api/hr/workspace.ts', 'utf8'),
  ]);
  assert.match(peopleView, /list="people"/);
  assert.doesNotMatch(peopleView, /RecordGrid/);
  assert.match(timeView, /list="timesheets"/);
  assert.doesNotMatch(timeView, /w\?\.timesheets/);
  assert.match(route, /listPeople/);
  assert.match(route, /timesheetLimit: workspaceTimesheetLimit\(ctx\)/);
});
