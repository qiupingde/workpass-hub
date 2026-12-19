import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-profile-change-test-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-profile-change-auth-secret',
  VITE_APP_URL: 'http://localhost:3000',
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
const d1 = process.env.HR_PROFILE_CHANGE_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user, session } = await import('../src/config/db/schema');
const { hrPerson, hrAuditLog, hrMembership } =
  await import('../src/config/db/hr-core-schema');
const { hrProfileChange } =
  await import('../src/config/db/hr-profile-change-schema');
const { hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { createCompany, coreCommand, getContext } =
  await import('../src/modules/hr/core');
const {
  submitProfileChange: submitProfileChangeRaw,
  reviewProfileChange,
  listProfileChanges,
  ownContactProfile,
  ownWorkHistory,
} = await import('../src/modules/hr/profile-change/service');
const submitProfileChange = (ctx: any, input: any, sessionId?: string) =>
  submitProfileChangeRaw(
    ctx,
    { expectedPersonId: ctx.personId, ...input },
    sessionId
  );
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
});
async function fixture() {
  const suffix = randomUUID();
  const ids = {
    admin: `admin-${suffix}`,
    employee: `employee-${suffix}`,
    hr: `hr-${suffix}`,
    other: `other-${suffix}`,
  };
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({ id, name: 'Synthetic', email: `${id}@example.test` });
  const c = await createCompany(ids.admin, { name: 'Synthetic company' }),
    admin = await getContext(ids.admin, c.id);
  const p = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic person',
    phone: '111',
    status: 'active',
  });
  const otherPerson = await coreCommand(admin, 'person.save', {
    fullName: 'Other synthetic person',
    status: 'active',
  });
  for (const [id, role, personId] of [
    [ids.employee, 'employee', p.id],
    [ids.hr, 'hr', null],
    [ids.other, 'employee', otherPerson.id],
  ] as const)
    await coreCommand(admin, 'member.save', {
      email: `${id}@example.test`,
      role,
      personId,
    });
  return {
    admin,
    personId: p.id,
    employee: await getContext(ids.employee, c.id),
    hr: await getContext(ids.hr, c.id),
    other: await getContext(ids.other, c.id),
  };
}
async function person(id: string) {
  const [p] = await db().select().from(hrPerson).where(eq(hrPerson.id, id));
  return p;
}
async function change(id: string) {
  const [v] = await db()
    .select()
    .from(hrProfileChange)
    .where(eq(hrProfileChange.id, id));
  return v;
}
const key = () => randomUUID();

test('own organization returns only scoped assigned labels and guards stale facts and sessions', async () => {
  const { ownOrganization } =
    await import('../src/modules/hr/profile-change/service');
  const { organizationCommand } =
    await import('../src/modules/hr/organization');
  const { hrOrganizationUnit, hrPersonOrganization } =
    await import('../src/config/db/hr-org-schema');
  const { mobileBootstrap } = await import('../src/modules/hr/mobile');
  const f = await fixture(),
    foreign = await fixture();
  assert.deepEqual(await ownOrganization(f.employee), {
    companyId: f.employee.companyId,
    personId: f.personId,
    department: null,
    position: null,
    groups: [],
  });
  const department: any = await organizationCommand(f.admin, 'unit.save', {
    version: 0,
    kind: 'department',
    name: 'Synthetic operations',
    nameTranslations: { zh: '合成运营部' },
    active: true,
  });
  const position: any = await organizationCommand(f.admin, 'unit.save', {
    version: 0,
    kind: 'position',
    name: 'Synthetic engineer',
    active: true,
  });
  const group: any = await organizationCommand(f.admin, 'unit.save', {
    version: 0,
    kind: 'group',
    name: 'Synthetic group',
    active: true,
  });
  await organizationCommand(f.admin, 'person.save', {
    personId: f.personId,
    version: 0,
    departmentId: department.id,
    positionId: position.id,
    groupIds: [group.id],
  });
  await organizationCommand(f.admin, 'unit.save', {
    id: group.id,
    version: group.version,
    kind: 'group',
    name: group.name,
    active: false,
  });
  const result = await ownOrganization(f.employee);
  assert.deepEqual(result.department, {
    name: 'Synthetic operations',
    nameTranslations: { zh: '合成运营部' },
    active: true,
  });
  assert.equal(result.position?.name, 'Synthetic engineer');
  assert.equal(result.groups[0].active, false);
  assert.equal((await ownOrganization(f.other)).department, null);
  assert.equal((await ownOrganization(foreign.employee)).department, null);
  await assert.rejects(() => ownOrganization(f.admin), /not linked/i);
  await db()
    .update(hrPersonOrganization)
    .set({
      departmentId: position.id,
      version: sql`${hrPersonOrganization.version}+1`,
    })
    .where(eq(hrPersonOrganization.personId, f.personId));
  await assert.rejects(
    () => ownOrganization(f.employee),
    /organization details changed/i
  );
  await db()
    .update(hrPersonOrganization)
    .set({
      departmentId: department.id,
      version: sql`${hrPersonOrganization.version}+1`,
    })
    .where(eq(hrPersonOrganization.personId, f.personId));
  const boot = await mobileBootstrap(
    {
      id: f.employee.userId,
      name: 'Synthetic',
      email: 'synthetic@example.test',
    },
    f.employee.companyId
  );
  assert.equal(boot.capabilities?.canReadOwnOrganization, true);
  const adminBoot = await mobileBootstrap(
    { id: f.admin.userId, name: 'Synthetic', email: 'synthetic@example.test' },
    f.admin.companyId
  );
  assert.equal(adminBoot.capabilities?.canReadOwnOrganization, false);

  const { GET } = await import('../src/routes/api/hr/profile-change');
  const { getAuth } = await import('../src/core/auth');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.employee.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const request = (params: Record<string, string>, useCookie = true) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/profile-change?${new URLSearchParams(params)}`,
        { headers: useCookie ? { cookie } : {} }
      ),
    });
  const params = { companyId: f.employee.companyId, scope: 'organization' };
  const response = await request(params);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(
    (await response.json()).data.department.name,
    'Synthetic operations'
  );
  assert.notEqual(
    (await request({ ...params, personId: f.other.personId! })).status,
    200
  );
  assert.notEqual(
    (await request({ ...params, companyId: foreign.employee.companyId }))
      .status,
    200
  );
  assert.notEqual((await request(params, false)).status, 200);

  const database = db(),
    original = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await database
      .update(hrOrganizationUnit)
      .set({ version: sql`${hrOrganizationUnit.version}+1` })
      .where(eq(hrOrganizationUnit.id, department.id));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() => ownOrganization(f.employee));
  } finally {
    database.batch = original;
  }
  assert.equal(injected, true);
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await database.delete(session).where(eq(session.id, token));
    return original.apply(this, args);
  };
  injected = false;
  try {
    await assert.rejects(() => ownOrganization(f.employee, token));
  } finally {
    database.batch = original;
  }
  assert.equal(injected, true);
});

test('own work history is paged, tenant-scoped, minimal and revoked sessions cannot read', async () => {
  const f = await fixture(),
    foreign = await fixture();
  const add = (admin: any, personId: string, title: string) =>
    coreCommand(admin, 'record.save', {
      personId,
      kind: 'work_history',
      title,
      issuer: 'Synthetic employer',
      startOn: '2020-01-01',
      endOn: '2022-01-01',
      reference: 'HR-PRIVATE',
      detailsJson: { notes: 'HR-ONLY-NOTE', internalFlag: 'PRIVATE' },
    });
  for (let i = 0; i < 3; i++) await add(f.admin, f.personId, `Work ${i}`);
  await add(f.admin, f.other.personId!, 'Other worker');
  await add(foreign.admin, foreign.personId, 'Foreign worker');
  await coreCommand(f.admin, 'record.save', {
    personId: f.personId,
    kind: 'education',
    title: 'Private education',
  });
  const first = await ownWorkHistory(f.employee, { limit: 2 });
  assert.equal(first.items.length, 2);
  assert.ok(first.nextCursor);
  const second = await ownWorkHistory(f.employee, {
    limit: 2,
    cursor: first.nextCursor,
  });
  assert.equal(second.items.length, 1);
  assert.equal(second.nextCursor, null);
  assert.equal(
    new Set([...first.items, ...second.items].map((v: any) => v.id)).size,
    3
  );
  const text = JSON.stringify([first, second]);
  assert.doesNotMatch(
    text,
    /HR-ONLY-NOTE|HR-PRIVATE|PRIVATE|Other worker|Foreign worker|Private education/
  );
  assert.equal((await ownWorkHistory(f.other, {})).items.length, 1);
  await assert.rejects(ownWorkHistory(f.hr, {}), /not linked/i);
  await assert.rejects(
    ownWorkHistory(f.employee, { personId: f.other.personId })
  );
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.employee.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const database = db(),
    original = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await database.delete(session).where(eq(session.id, token));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(ownWorkHistory(f.employee, {}, token));
  } finally {
    database.batch = original;
  }
  assert.ok(injected);
});

test('own work history HTTP rejects other tenants and arbitrary person parameters', async () => {
  const f = await fixture(),
    foreign = await fixture();
  await coreCommand(f.admin, 'record.save', {
    personId: f.personId,
    kind: 'work_history',
    title: 'Synthetic technician',
    issuer: 'Synthetic employer',
    detailsJson: { notes: 'PRIVATE-HR-NOTE' },
  });
  const { GET } = await import('../src/routes/api/hr/profile-change');
  const { getAuth } = await import('../src/core/auth');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.employee.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const request = (query: Record<string, string>, withCookie = true) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/profile-change?${new URLSearchParams(query)}`,
        { headers: withCookie ? { cookie } : {} }
      ),
    });
  const response = await request({
    companyId: f.employee.companyId,
    scope: 'work-history',
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') || '', /no-store/);
  const body = (await response.json()) as any;
  assert.equal(body.data.companyId, f.employee.companyId);
  assert.equal(body.data.personId, f.personId);
  assert.equal(body.data.items.length, 1);
  assert.doesNotMatch(JSON.stringify(body), /PRIVATE-HR-NOTE/);
  assert.equal(
    (
      await request({
        companyId: foreign.employee.companyId,
        scope: 'work-history',
      })
    ).status,
    403
  );
  assert.equal(
    (
      await request({
        companyId: f.employee.companyId,
        scope: 'work-history',
        personId: f.other.personId!,
      })
    ).status,
    400
  );
  assert.equal(
    (
      await request(
        { companyId: f.employee.companyId, scope: 'work-history' },
        false
      )
    ).status,
    401
  );
});

test('exact contact lookup reaches an older record without crossing tenant or person boundaries', async () => {
  const f = await fixture(),
    foreign = await fixture(),
    initial = await person(f.personId);
  const target = await submitProfileChange(f.employee, {
    personVersion: initial.version,
    changes: { phone: '222222' },
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  for (let i = 0; i < 26; i++)
    await db()
      .insert(hrProfileChange)
      .values({
        id: key(),
        companyId: f.employee.companyId,
        personId: f.personId,
        applicantId: f.employee.userId,
        personVersion: initial.version,
        beforeJson: '{"phone":"111"}',
        changesJson: '{"phone":"222222"}',
        reason: 'Synthetic historical record',
        status: 'approved',
        version: 2,
        reviewerId: f.hr.userId,
        reviewReason: 'Checked',
        createdAt: Date.now() + i + 1000,
        decidedAt: Date.now() + i + 1000,
      });
  assert.equal(
    (
      await listProfileChanges(f.employee, { scope: 'mine', limit: 20 })
    ).items.some((v: { id: string }) => v.id === target.id),
    false
  );
  const found = await listProfileChanges(f.employee, {
    scope: 'mine',
    id: target.id,
  });
  assert.deepEqual(
    found.items.map((v: { id: string }) => v.id),
    [target.id]
  );
  assert.equal(found.nextCursor, null);
  assert.equal(
    (await listProfileChanges(f.other, { scope: 'mine', id: target.id })).items
      .length,
    0
  );
  assert.equal(
    (await listProfileChanges(foreign.hr, { scope: 'pending', id: target.id }))
      .items.length,
    0
  );
  assert.deepEqual(
    (
      await listProfileChanges(f.hr, { scope: 'pending', id: target.id })
    ).items.map((v: { id: string }) => v.id),
    [target.id]
  );
  await assert.rejects(() =>
    listProfileChanges(f.employee, {
      scope: 'mine',
      id: target.id,
      cursor: { createdAt: 1, id: 'cursor' },
    })
  );
  await reviewProfileChange(f.employee, {
    id: target.id,
    version: 1,
    decision: 'cancel',
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  assert.equal(
    (await listProfileChanges(f.hr, { scope: 'pending', id: target.id })).items
      .length,
    0
  );
  assert.equal(
    (await listProfileChanges(f.employee, { scope: 'mine', id: target.id }))
      .items[0].status,
    'cancelled'
  );
});

test('profile notices are opt-in, role scoped, privacy minimal and disappear when access changes', async () => {
  const { mobileInbox, markMobileNoticeRead } =
    await import('../src/server/hr/mobile-inbox');
  const { notificationView, notificationSource } =
    await import('../src/server/hr/notifications/inbox');
  const { notificationCommand } =
    await import('../src/server/hr/notifications/commands');
  const f = await fixture(),
    foreign = await fixture(),
    initial = await person(f.personId);
  const request = await submitProfileChange(f.employee, {
    personVersion: initial.version,
    changes: { phone: '222222' },
    reason: 'private synthetic reason',
    idempotencyKey: key(),
  });
  const web = await notificationView(f.hr, { fresh: true, profileV1: true });
  const notice = web.items.find((v) => v.kind === 'profile');
  assert.ok(notice);
  assert.equal(notice.sourceType, 'profile_review');
  assert.deepEqual(Object.keys(notice.data).sort(), ['name', 'status']);
  assert.equal(
    JSON.stringify(notice).includes('private synthetic reason'),
    false
  );
  assert.equal(
    (await notificationView(f.hr, { fresh: true })).items.some(
      (v) => v.kind === 'profile'
    ),
    false
  );
  assert.equal(
    (
      await notificationView(foreign.hr, { fresh: true, profileV1: true })
    ).items.some((v) => v.kind === 'profile'),
    false
  );
  assert.equal(
    (
      await notificationView(f.employee, { fresh: true, profileV1: true })
    ).items.some((v) => v.kind === 'profile'),
    false
  );
  assert.deepEqual(await notificationSource(f.hr, notice.id, true), {
    type: 'profile_review',
    id: request.id,
  });
  await assert.rejects(() => notificationSource(f.hr, notice.id));
  await notificationCommand(f.hr, 'read', { id: notice.id }, true);
  assert.ok(
    (await notificationView(f.hr, { fresh: true, profileV1: true })).items.find(
      (v) => v.id === notice.id
    )?.readAt
  );
  await reviewProfileChange(f.hr, {
    id: request.id,
    version: 1,
    decision: 'approve',
    reason: 'Checked',
    idempotencyKey: key(),
  });
  await assert.rejects(() => notificationSource(f.hr, notice.id, true));
  assert.equal(
    (await notificationView(f.hr, { fresh: true, profileV1: true })).items.some(
      (v) => v.id === notice.id
    ),
    false
  );
  assert.equal(
    (await mobileInbox(f.employee, {}, false, false)).items.some(
      (v) => v.kind === 'profile'
    ),
    false
  );
  const result = (await mobileInbox(f.employee, {}, false, true)).items.find(
    (v) => v.kind === 'profile'
  );
  assert.ok(result);
  assert.equal(result.sourceType, 'profile_result');
  assert.deepEqual(result.data, {
    name: undefined,
    date: undefined,
    status: 'approved',
  });
  assert.equal(
    (await mobileInbox(f.other, {}, false, true)).items.some(
      (v) => v.id === result.id
    ),
    false
  );
  await assert.rejects(() =>
    markMobileNoticeRead(f.other, { id: result.id }, false, true)
  );
  await markMobileNoticeRead(f.employee, { id: result.id }, false, true);
  assert.ok(
    (await mobileInbox(f.employee, {}, false, true)).items.find(
      (v) => v.id === result.id
    )?.readAt
  );
  await db()
    .update(hrProfileChange)
    .set({ decidedAt: Date.now() - 31 * 86400000 })
    .where(eq(hrProfileChange.id, request.id));
  assert.equal(
    (await mobileInbox(f.employee, {}, false, true)).items.some(
      (v) => v.id === result.id
    ),
    false
  );
  await assert.rejects(() =>
    markMobileNoticeRead(f.employee, { id: result.id }, false, true)
  );
  await db()
    .update(hrProfileChange)
    .set({ decidedAt: Date.now() })
    .where(eq(hrProfileChange.id, request.id));
  await db()
    .update(hrMembership)
    .set({ personId: null, version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.employee.membershipId));
  const unlinked = await getContext(f.employee.userId, f.employee.companyId);
  assert.equal(
    (await mobileInbox(unlinked, {}, false, true)).items.some(
      (v) => v.kind === 'profile'
    ),
    false
  );
  await assert.rejects(() =>
    markMobileNoticeRead(unlinked, { id: result.id }, false, true)
  );
});

test('legacy refresh does not deactivate profile notices outside its declared format', async () => {
  const { mobileInbox, markMobileNoticeRead } =
    await import('../src/server/hr/mobile-inbox');
  const { notificationView, refreshNotifications } =
    await import('../src/server/hr/notifications/inbox');
  const { notificationCommand } =
    await import('../src/server/hr/notifications/commands');
  const { hrNotification } =
    await import('../src/config/db/hr-notification-schema');
  const f = await fixture();
  const initial = await person(f.personId);
  const request = await submitProfileChange(f.employee, {
    personVersion: initial.version,
    changes: { phone: '222222' },
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  const review = (
    await notificationView(f.hr, { fresh: true, profileV1: true })
  ).items.find((item) => item.sourceId === request.id);
  assert.ok(review);
  await notificationCommand(f.hr, 'read', { id: review.id }, true);
  await refreshNotifications(f.hr);
  const storedReview = (
    await db()
      .select()
      .from(hrNotification)
      .where(eq(hrNotification.id, review.id))
  )[0];
  assert.equal(storedReview.active, true);
  assert.ok(storedReview.readAt);
  assert.ok(
    (await notificationView(f.hr, { profileV1: true })).items.find(
      (item) => item.id === review.id
    )
  );

  await reviewProfileChange(f.hr, {
    id: request.id,
    version: 1,
    decision: 'approve',
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  await refreshNotifications(f.hr, true);
  assert.equal(
    (
      await db()
        .select()
        .from(hrNotification)
        .where(eq(hrNotification.id, review.id))
    )[0].active,
    false
  );
  const result = (await mobileInbox(f.employee, {}, false, true)).items.find(
    (item) => item.sourceId === request.id
  );
  assert.ok(result);
  await markMobileNoticeRead(f.employee, { id: result.id }, false, true);
  await refreshNotifications(f.employee, true);
  const storedResult = (
    await db()
      .select()
      .from(hrNotification)
      .where(eq(hrNotification.id, result.id))
  )[0];
  assert.equal(storedResult.active, true);
  assert.ok(storedResult.readAt);
  await db()
    .update(hrMembership)
    .set({ personId: null, version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.employee.membershipId));
  const unlinked = await getContext(f.employee.userId, f.employee.companyId);
  await refreshNotifications(unlinked, true);
  const afterUnlink = (
    await db()
      .select()
      .from(hrNotification)
      .where(eq(hrNotification.id, result.id))
  )[0];
  assert.equal(afterUnlink.active, false);
  assert.equal(
    (await mobileInbox(unlinked, {}, false, true)).items.some(
      (item) => item.id === result.id
    ),
    false
  );
});

test('a profile notice cannot be marked read after concurrent approval', async () => {
  const { notificationView } =
    await import('../src/server/hr/notifications/inbox');
  const { notificationCommand } =
    await import('../src/server/hr/notifications/commands');
  const { hrNotification } =
    await import('../src/config/db/hr-notification-schema');
  const f = await fixture(),
    initial = await person(f.personId);
  const request = await submitProfileChange(f.employee, {
    personVersion: initial.version,
    changes: { phone: '222222' },
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  const notice = (
    await notificationView(f.hr, { fresh: true, profileV1: true })
  ).items.find((v) => v.kind === 'profile');
  assert.ok(notice);
  const database = db(),
    original = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await reviewProfileChange(f.hr, {
      id: request.id,
      version: 1,
      decision: 'approve',
      reason: 'Checked',
      idempotencyKey: key(),
    });
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() =>
      notificationCommand(f.hr, 'read', { id: notice.id }, true)
    );
  } finally {
    database.batch = original;
  }
  assert.ok(injected);
  assert.equal(
    (
      await database
        .select()
        .from(hrNotification)
        .where(eq(hrNotification.id, notice.id))
    ).length,
    0
  );
});

test('an employee with HR permissions does not receive their own review notice', async () => {
  const { notificationView } =
    await import('../src/server/hr/notifications/inbox');
  const { notificationCandidates } =
    await import('../src/server/hr/notifications/candidates');
  const f = await fixture(),
    initial = await person(f.personId);
  await submitProfileChange(f.employee, {
    personVersion: initial.version,
    changes: { phone: '222222' },
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  await db()
    .update(hrMembership)
    .set({ role: 'hr', version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.employee.membershipId));
  const promoted = await getContext(f.employee.userId, f.employee.companyId);
  assert.equal(
    (
      await notificationView(promoted, { fresh: true, profileV1: true })
    ).items.some((v) => v.kind === 'profile'),
    false
  );
  assert.equal(
    (await notificationCandidates(f.hr)).some(
      (v) => v.sourceType === 'profile_review'
    ),
    false
  );
});

test('profile inbox does not return or persist data after session revocation during the request', async () => {
  const { mobileInbox, markMobileNoticeRead } =
    await import('../src/server/hr/mobile-inbox');
  const { hrNotification } =
    await import('../src/config/db/hr-notification-schema');
  const f = await fixture(),
    initial = await person(f.personId);
  const request = await submitProfileChange(f.employee, {
    personVersion: initial.version,
    changes: { phone: '222222' },
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  await reviewProfileChange(f.hr, {
    id: request.id,
    version: 1,
    decision: 'approve',
    reason: 'Checked',
    idempotencyKey: key(),
  });
  const result = (await mobileInbox(f.employee, {}, false, true)).items.find(
    (v) => v.kind === 'profile'
  );
  assert.ok(result);
  const database = db(),
    original = database.batch;
  async function withRevocation(fn: (sessionId: string) => Promise<unknown>) {
    const sessionId = randomUUID();
    await database.insert(session).values({
      id: sessionId,
      token: sessionId,
      userId: f.employee.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    let injected = false;
    database.batch = async function (...args: any[]) {
      database.batch = original;
      injected = true;
      await database.delete(session).where(eq(session.id, sessionId));
      return original.apply(this, args);
    };
    try {
      await assert.rejects(() => fn(sessionId));
    } finally {
      database.batch = original;
    }
    assert.ok(injected);
  }
  await withRevocation((id) => mobileInbox(f.employee, {}, false, true, id));
  await withRevocation((id) =>
    markMobileNoticeRead(f.employee, { id: result.id }, false, true, id)
  );
  assert.equal(
    (
      await database
        .select()
        .from(hrNotification)
        .where(eq(hrNotification.id, result.id))
    ).length,
    0
  );
});

test('a rejected contact request creates an important private result for its applicant', async () => {
  const { mobileInbox } = await import('../src/server/hr/mobile-inbox');
  const f = await fixture(),
    initial = await person(f.personId);
  const request = await submitProfileChange(f.employee, {
    personVersion: initial.version,
    changes: { phone: '222222' },
    reason: 'PRIVATE-SUBMISSION',
    idempotencyKey: key(),
  });
  await reviewProfileChange(f.hr, {
    id: request.id,
    version: 1,
    decision: 'reject',
    reason: 'PRIVATE-REVIEW',
    idempotencyKey: key(),
  });
  const result = (await mobileInbox(f.employee, {}, false, true)).items.find(
    (v) => v.sourceId === request.id && v.kind === 'profile'
  );
  assert.ok(result);
  assert.equal(result.data.status, 'rejected');
  assert.equal(result.severity, 'important');
  assert.equal(JSON.stringify(result).includes('PRIVATE-'), false);
  assert.equal((await person(f.personId)).phone, '111');
  assert.equal(
    (await mobileInbox(f.other, {}, false, true)).items.some(
      (v) => v.id === result.id
    ),
    false
  );
});

test('clearing an existing contact field requires independent approval', async () => {
  const f = await fixture(),
    initial = await person(f.personId);
  await assert.rejects(() =>
    submitProfileChange(f.employee, {
      personVersion: initial.version,
      changes: { emergencyContactName: '' },
      reason: 'No change',
      idempotencyKey: key(),
    })
  );
  const request = await submitProfileChange(f.employee, {
    personVersion: initial.version,
    changes: { phone: '  ' },
    reason: 'Remove outdated number',
    idempotencyKey: key(),
  });
  assert.equal((await person(f.personId)).phone, '111');
  assert.equal(JSON.parse((await change(request.id)).changesJson).phone, '');
  const item = (await listProfileChanges(f.hr, { scope: 'pending' })).items[0];
  await assert.rejects(() =>
    reviewProfileChange(f.employee, {
      id: request.id,
      version: 1,
      decision: 'approve',
      reason: 'Self',
      idempotencyKey: key(),
    })
  );
  await reviewProfileChange(f.hr, {
    id: request.id,
    version: 1,
    decision: 'approve',
    reason: 'Checked',
    idempotencyKey: key(),
    snapshotFingerprint: item.snapshotFingerprint,
  });
  assert.equal((await person(f.personId)).phone, '');
  assert.equal((await person(f.personId)).version, initial.version + 1);
});

test('contact recovery confirms only the original employee receipt and rejects revoked sessions', async () => {
  const f = await fixture(),
    otherTenant = await fixture();
  const { recoverOwnProfileChange } =
    await import('../src/modules/hr/profile-change/service');
  const token = randomUUID(),
    q = db();
  await q.insert(session).values({
    id: token,
    token,
    userId: f.employee.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const submitKey = key();
  const data = {
    personVersion: (await person(f.personId)).version,
    changes: { phone: '222222' },
    reason: 'Synthetic update',
    idempotencyKey: submitKey,
  };
  const input = { operation: 'submit', requestKey: submitKey };
  assert.deepEqual(await recoverOwnProfileChange(f.employee, input, token), {
    outcome: 'unresolved',
  });
  const created = await submitProfileChange(f.employee, data, token);
  assert.deepEqual(await recoverOwnProfileChange(f.employee, input, token), {
    outcome: 'confirmed',
    operation: 'submit',
    requestId: created.id,
  });
  assert.deepEqual(await recoverOwnProfileChange(f.other, input), {
    outcome: 'unresolved',
  });
  assert.deepEqual(await recoverOwnProfileChange(otherTenant.employee, input), {
    outcome: 'unresolved',
  });
  assert.deepEqual(
    await recoverOwnProfileChange(
      f.employee,
      { ...input, operation: 'cancel' },
      token
    ),
    { outcome: 'unresolved' }
  );
  const cancelKey = key();
  await reviewProfileChange(
    f.employee,
    {
      id: created.id,
      version: 1,
      decision: 'cancel',
      reason: 'Synthetic withdrawal',
      idempotencyKey: cancelKey,
    },
    token
  );
  assert.deepEqual(
    await recoverOwnProfileChange(
      f.employee,
      { operation: 'cancel', requestKey: cancelKey },
      token
    ),
    { outcome: 'confirmed', operation: 'cancel', requestId: created.id }
  );
  const original = q.batch;
  let revoked = false;
  q.batch = async function (statements: any[]) {
    if (!revoked) {
      revoked = true;
      await q.delete(session).where(eq(session.id, token));
    }
    return original.call(q, statements);
  };
  try {
    await assert.rejects(() =>
      recoverOwnProfileChange(f.employee, input, token)
    );
    assert.equal(revoked, true);
  } finally {
    q.batch = original;
  }
});

test('contact recovery HTTP returns private minimal receipt for the signed-in employee', async () => {
  const f = await fixture();
  const { getAuth } = await import('../src/core/auth');
  const { POST } = await import('../src/routes/api/hr/profile-change');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.employee.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
  const cookie = `${name}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const submitKey = key();
  const request = await submitProfileChange(
    f.employee,
    {
      personVersion: (await person(f.personId)).version,
      changes: { phone: '222222' },
      reason: 'Synthetic reason',
      idempotencyKey: submitKey,
    },
    token
  );
  const response = await POST({
    request: new Request('http://localhost:3000/api/hr/profile-change', {
      method: 'POST',
      headers: {
        cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        companyId: f.employee.companyId,
        action: 'recover',
        data: { operation: 'submit', requestKey: submitKey },
      }),
    }),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') || '', /no-store/);
  const body = await response.text();
  assert.match(body, /confirmed/);
  assert.ok(body.includes(request.id));
  assert.doesNotMatch(body, /222|Synthetic reason/);
});

test('contact request is unchanged until independent approval, with role and tenant boundaries', async () => {
  const f = await fixture(),
    foreign = await fixture(),
    old = await person(f.personId);
  const data = {
    personVersion: old.version,
    changes: { phone: '222222', emergencyContactName: 'Synthetic contact' },
    reason: 'New contact',
    idempotencyKey: key(),
  };
  await assert.rejects(() =>
    submitProfileChange(f.employee, {
      ...data,
      changes: { phone: undefined },
      idempotencyKey: key(),
    })
  );
  const request = await submitProfileChange(f.employee, data);
  assert.equal((await person(f.personId)).phone, '111');
  assert.equal(
    (await listProfileChanges(f.employee, { scope: 'mine' })).items.length,
    1
  );
  assert.equal(
    (await listProfileChanges(f.other, { scope: 'mine' })).items.length,
    0
  );
  assert.equal(
    (await listProfileChanges(foreign.hr, { scope: 'pending' })).items.length,
    0
  );
  assert.equal(
    (await listProfileChanges(f.hr, { scope: 'pending' })).items.length,
    1
  );
  await assert.rejects(() =>
    listProfileChanges(f.employee, { scope: 'pending' })
  );
  assert.deepEqual(await submitProfileChange(f.employee, data), request);
  await assert.rejects(() =>
    submitProfileChange(f.employee, { ...data, changes: { phone: '333333' } })
  );
  await assert.rejects(() =>
    submitProfileChange(f.other, {
      ...data,
      personId: f.personId,
      idempotencyKey: key(),
    })
  );
  await assert.rejects(() =>
    submitProfileChange(f.employee, {
      ...data,
      changes: { bankAccount: '123' },
      idempotencyKey: key(),
    })
  );
  const decision = {
    id: request.id,
    version: 1,
    decision: 'approve' as const,
    reason: 'Checked',
    idempotencyKey: key(),
  };
  await assert.rejects(() => reviewProfileChange(f.employee, decision));
  await db()
    .update(hrMembership)
    .set({ role: 'hr', version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.employee.membershipId));
  const selfReviewer = await getContext(
    f.employee.userId,
    f.employee.companyId
  );
  await assert.rejects(
    () => reviewProfileChange(selfReviewer, decision),
    /independent reviewer/
  );
  await assert.rejects(() => reviewProfileChange(foreign.hr, decision));
  await reviewProfileChange(f.hr, decision);
  assert.deepEqual(await reviewProfileChange(f.hr, decision), request);
  const updated = await person(f.personId);
  assert.equal(updated.phone, '222222');
  assert.equal(updated.emergencyContactName, 'Synthetic contact');
  assert.equal(updated.version, old.version + 1);
  const row = await change(request.id);
  assert.equal(row.status, 'approved');
  assert.equal(row.reviewerId, f.hr.userId);
  assert.equal(JSON.parse(row.beforeJson).phone, '111');
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, f.employee.companyId),
        eq(hrAuditLog.entityId, request.id)
      )
    );
  assert.deepEqual(audits.map((a: any) => a.action).sort(), [
    'profileChange.approve',
    'profileChange.submit',
  ]);
});

test('stale data, revoked permissions and concurrent decisions cannot overwrite profile', async () => {
  const f = await fixture(),
    old = await person(f.personId),
    request = await submitProfileChange(f.employee, {
      personVersion: old.version,
      changes: { phone: '222222' },
      reason: 'Synthetic',
      idempotencyKey: key(),
    });
  await db()
    .update(hrPerson)
    .set({ phone: '999', version: old.version + 1 })
    .where(eq(hrPerson.id, f.personId));
  await assert.rejects(() =>
    reviewProfileChange(f.hr, {
      id: request.id,
      version: 1,
      decision: 'approve',
      reason: 'Checked',
      idempotencyKey: key(),
    })
  );
  assert.equal((await person(f.personId)).phone, '999');
  assert.equal((await change(request.id)).status, 'pending');
  const reject = {
    id: request.id,
    version: 1,
    decision: 'reject' as const,
    reason: 'Profile changed',
    idempotencyKey: key(),
  };
  await reviewProfileChange(f.hr, reject);
  assert.equal((await change(request.id)).status, 'rejected');
  const current = await person(f.personId),
    next = await submitProfileChange(f.employee, {
      personVersion: current.version,
      changes: { phone: '333333' },
      reason: 'Synthetic',
      idempotencyKey: key(),
    });
  const database = db(),
    original = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await database
      .update(hrMembership)
      .set({ active: false })
      .where(eq(hrMembership.id, f.hr.membershipId));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() =>
      reviewProfileChange(f.hr, {
        id: next.id,
        version: 1,
        decision: 'approve',
        reason: 'Checked',
        idempotencyKey: key(),
      })
    );
  } finally {
    database.batch = original;
    await database
      .update(hrMembership)
      .set({ active: true })
      .where(eq(hrMembership.id, f.hr.membershipId));
  }
  assert.ok(injected);
  assert.equal((await person(f.personId)).phone, '999');
  assert.equal((await change(next.id)).status, 'pending');
  const decisions = await Promise.allSettled([
    reviewProfileChange(f.hr, {
      id: next.id,
      version: 1,
      decision: 'approve',
      reason: 'Checked',
      idempotencyKey: key(),
    }),
    reviewProfileChange(f.employee, {
      id: next.id,
      version: 1,
      decision: 'cancel',
      reason: 'Withdrawn',
      idempotencyKey: key(),
    }),
  ]);
  assert.equal(decisions.filter((r) => r.status === 'fulfilled').length, 1);
  const final = await change(next.id);
  assert.ok(['approved', 'cancelled'].includes(final.status));
  assert.equal(
    (await person(f.personId)).phone,
    final.status === 'approved' ? '333333' : '999'
  );
});

test('concurrent idempotent submissions produce one request and stale submissions roll back', async () => {
  const f = await fixture(),
    old = await person(f.personId);
  const stale = {
    personVersion: old.version,
    changes: { phone: '222222' },
    reason: 'Synthetic',
    idempotencyKey: key(),
  };
  const database = db(),
    original = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await database
      .update(hrPerson)
      .set({ version: old.version + 1 })
      .where(eq(hrPerson.id, f.personId));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() => submitProfileChange(f.employee, stale));
  } finally {
    database.batch = original;
  }
  assert.ok(injected);
  assert.equal(
    (await listProfileChanges(f.employee, { scope: 'mine' })).items.length,
    0
  );
  const now = await person(f.personId),
    data = { ...stale, personVersion: now.version, idempotencyKey: key() };
  const values = await Promise.all([
    submitProfileChange(f.employee, data),
    submitProfileChange(f.employee, data),
  ]);
  assert.deepEqual(values[0], values[1]);
  assert.equal(
    (await listProfileChanges(f.employee, { scope: 'mine' })).items.length,
    1
  );
  assert.equal((await person(f.personId)).phone, '111');
});

test('unversioned contact changes block approval and damaged requests can be rejected', async () => {
  const f = await fixture(),
    old = await person(f.personId);
  const request = await submitProfileChange(f.employee, {
    personVersion: old.version,
    changes: { phone: '222222' },
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  await db()
    .update(hrPerson)
    .set({ phone: '999' })
    .where(eq(hrPerson.id, f.personId));
  await assert.rejects(() =>
    reviewProfileChange(f.hr, {
      id: request.id,
      version: 1,
      decision: 'approve',
      reason: 'Checked',
      idempotencyKey: key(),
    })
  );
  assert.equal((await person(f.personId)).phone, '999');
  assert.equal((await change(request.id)).status, 'pending');
  await db()
    .update(hrProfileChange)
    .set({ changesJson: '{}' })
    .where(eq(hrProfileChange.id, request.id));
  await reviewProfileChange(f.hr, {
    id: request.id,
    version: 1,
    decision: 'reject',
    reason: 'Payload requires investigation',
    idempotencyKey: key(),
  });
  assert.equal((await change(request.id)).status, 'rejected');
  assert.equal((await person(f.personId)).phone, '999');
});

test('revoked session blocks submission, sensitive reads, approval and receipt recovery', async () => {
  const f = await fixture(),
    initial = await person(f.personId);
  async function issue(userId: string) {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    return token;
  }
  const workerSession = await issue(f.employee.userId),
    data = {
      personVersion: initial.version,
      changes: { phone: '222222' },
      reason: 'Synthetic',
      idempotencyKey: key(),
    };
  const database = db(),
    original = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await database.delete(session).where(eq(session.id, workerSession));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() =>
      submitProfileChange(f.employee, data, workerSession)
    );
  } finally {
    database.batch = original;
  }
  assert.ok(injected);
  const contactSession = await issue(f.employee.userId);
  injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await database.delete(session).where(eq(session.id, contactSession));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() => ownContactProfile(f.employee, contactSession));
  } finally {
    database.batch = original;
  }
  assert.ok(injected);
  assert.equal((await person(f.personId)).phone, '111');
  assert.equal(
    (await listProfileChanges(f.employee, { scope: 'mine' })).items.length,
    0
  );
  const activeWorker = await issue(f.employee.userId),
    request = await submitProfileChange(f.employee, data, activeWorker);
  injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await database.delete(session).where(eq(session.id, activeWorker));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() =>
      submitProfileChange(f.employee, data, activeWorker)
    );
  } finally {
    database.batch = original;
  }
  assert.ok(injected);
  const readSession = await issue(f.employee.userId);
  injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await database.delete(session).where(eq(session.id, readSession));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() =>
      listProfileChanges(f.employee, { scope: 'mine' }, readSession)
    );
  } finally {
    database.batch = original;
  }
  assert.ok(injected);
  const expired = await issue(f.employee.userId);
  await db()
    .update(session)
    .set({ expiresAt: new Date(0) })
    .where(eq(session.id, expired));
  await assert.rejects(() =>
    listProfileChanges(f.employee, { scope: 'mine' }, expired)
  );
  const hrSession = await issue(f.hr.userId),
    decision = {
      id: request.id,
      version: 1,
      decision: 'approve' as const,
      reason: 'Checked',
      idempotencyKey: key(),
    };
  injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await database.delete(session).where(eq(session.id, hrSession));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() => reviewProfileChange(f.hr, decision, hrSession));
  } finally {
    database.batch = original;
  }
  assert.ok(injected);
  assert.equal((await person(f.personId)).phone, '111');
  assert.equal((await change(request.id)).status, 'pending');
});

test('profile change HTTP enforces identity, tenant, independent review and CSRF', async (t) => {
  const f = await fixture(),
    foreign = await fixture(),
    initial = await person(f.personId);
  const { GET, POST } = await import('../src/routes/api/hr/profile-change');
  const webInbox = (await import('../src/routes/api/hr/notifications')).Route
    .options.server!.handlers as any;
  const mobileInboxRoute = (await import('../src/routes/api/hr/mobile/inbox'))
    .Route.options.server!.handlers as any;
  const { createServer } = await import('node:http');
  const { getAuth } = await import('../src/core/auth');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function cookieFor(userId: string) {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    return `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  }
  const worker = await cookieFor(f.employee.userId),
    reviewer = await cookieFor(f.hr.userId),
    otherWorker = await cookieFor(f.other.userId);
  // Loopback transport exercises the actual handler with an authenticated
  // cookie. It is a test harness, not a production server deployment.
  const server = createServer(async (req, res) => {
    try {
      const headers = new Headers();
      for (const name of [
        'cookie',
        'origin',
        'content-type',
        'x-workpass-profile-notices',
      ]) {
        const value = req.headers[name];
        if (typeof value === 'string') headers.set(name, value);
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const request = new Request(`http://localhost:3000${req.url}`, {
        method: req.method,
        headers,
        ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}),
      });
      const handler = req.url?.startsWith('/api/hr/mobile/inbox')
        ? mobileInboxRoute
        : req.url?.startsWith('/api/hr/notifications')
          ? webInbox
          : { GET, POST };
      const response = await handler[req.method === 'POST' ? 'POST' : 'GET']({
        request,
      });
      res.writeHead(
        response.status,
        Object.fromEntries(response.headers.entries())
      );
      res.end(await response.text());
    } catch {
      res.writeHead(500);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
  );
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const endpoint = `http://127.0.0.1:${address.port}/api/hr/profile-change`;
  function get(cookie: string, companyId: string, scope: string) {
    return fetch(`${endpoint}?${new URLSearchParams({ companyId, scope })}`, {
      headers: cookie ? { cookie } : {},
    });
  }
  function post(
    cookie: string,
    companyId: string,
    action: string,
    data: unknown,
    origin = 'http://localhost:3000'
  ) {
    return fetch(endpoint, {
      method: 'POST',
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId, action, data }),
    });
  }
  assert.equal((await get('', f.admin.companyId, 'mine')).status, 401);
  assert.equal(
    (await get(worker, foreign.admin.companyId, 'mine')).status,
    403
  );
  assert.equal((await get(worker, f.admin.companyId, 'pending')).status, 403);
  assert.equal(
    (await get(worker, foreign.admin.companyId, 'current')).status,
    403
  );
  assert.equal((await get(reviewer, f.admin.companyId, 'current')).status, 403);
  const ownResponse = await get(worker, f.admin.companyId, 'current');
  assert.equal(ownResponse.status, 200);
  assert.match(ownResponse.headers.get('cache-control') || '', /no-store/);
  const own = (await ownResponse.json()).data;
  assert.equal(own.phone, '111');
  assert.equal(own.companyId, f.admin.companyId);
  assert.equal(own.personId, f.personId);
  assert.equal(own.personVersion, initial.version);
  assert.deepEqual(
    Object.keys(own).sort(),
    [
      'companyId',
      'personId',
      'personVersion',
      'phone',
      'homeCountryAddress',
      'singaporeAddress',
      'emergencyContactName',
      'emergencyContactRelationship',
      'emergencyContactPhone',
    ].sort()
  );
  const input = {
    expectedPersonId: f.personId,
    personVersion: initial.version,
    changes: { phone: '222222' },
    reason: 'Synthetic',
    idempotencyKey: key(),
  };
  const { expectedPersonId: _identity, ...legacyInput } = input;
  assert.equal(
    (await post(worker, f.admin.companyId, 'submit', legacyInput)).status,
    409
  );
  assert.equal(
    (
      await post(worker, f.admin.companyId, 'submit', {
        ...input,
        expectedPersonId: 'foreign-person',
      })
    ).status,
    409
  );
  assert.equal(
    (
      await post(
        worker,
        f.admin.companyId,
        'submit',
        input,
        'http://other.example'
      )
    ).status,
    403
  );
  const created = await post(worker, f.admin.companyId, 'submit', input);
  assert.equal(created.status, 200);
  assert.match(created.headers.get('cache-control') ?? '', /no-store/);
  const { id } = ((await created.json()) as any).data;
  const exactUrl = `${endpoint}?${new URLSearchParams({ companyId: f.admin.companyId, scope: 'mine', id })}`;
  assert.equal(
    (
      (await (
        await fetch(exactUrl, { headers: { cookie: worker } })
      ).json()) as any
    ).data.items[0].id,
    id
  );
  assert.equal(
    (
      (await (
        await fetch(exactUrl, { headers: { cookie: otherWorker } })
      ).json()) as any
    ).data.items.length,
    0
  );
  assert.equal(
    (
      await fetch(exactUrl + '&cursorAt=1&cursorId=x', {
        headers: { cookie: worker },
      })
    ).status,
    400
  );
  const inboxUrl = `http://127.0.0.1:${address.port}/api/hr/notifications?companyId=${encodeURIComponent(f.admin.companyId)}`;
  const notify = (cookie: string, enabled: boolean) =>
    fetch(inboxUrl, {
      headers: {
        cookie,
        ...(enabled ? { 'x-workpass-profile-notices': 'v1' } : {}),
      },
    });
  assert.equal((await notify('', true)).status, 401);
  const oldWeb = (await (await notify(reviewer, false)).json()).data;
  const newWeb = (await (await notify(reviewer, true)).json()).data;
  assert.equal(
    oldWeb.items.some((x: any) => x.kind === 'profile'),
    false
  );
  assert.equal(
    newWeb.items.some((x: any) => x.kind === 'profile' && x.sourceId === id),
    true
  );
  assert.equal(
    (
      await post(worker, f.admin.companyId, 'submit', {
        ...input,
        idempotencyKey: key(),
      })
    ).status,
    409
  );
  assert.equal((await person(f.personId)).phone, '111');
  assert.equal(
    (await post(worker, f.admin.companyId, 'submit', input)).status,
    200
  );
  const list = await get(reviewer, f.admin.companyId, 'pending');
  assert.equal(list.status, 200);
  assert.match(list.headers.get('cache-control') ?? '', /no-store/);
  const queue = ((await list.json()) as any).data.items;
  assert.equal(queue.length, 1);
  assert.equal(queue[0].personName, 'Synthetic person');
  const decision = {
    id,
    version: 1,
    decision: 'approve',
    reason: 'Checked',
    idempotencyKey: key(),
    snapshotFingerprint: queue[0].snapshotFingerprint,
  };
  const { snapshotFingerprint: omitted, ...missingSnapshot } = decision;
  assert.equal(
    (await post(reviewer, f.admin.companyId, 'review', missingSnapshot)).status,
    400
  );
  await db()
    .update(hrProfileChange)
    .set({ changesJson: JSON.stringify({ phone: '999' }) })
    .where(eq(hrProfileChange.id, id));
  assert.equal(
    (await post(reviewer, f.admin.companyId, 'review', decision)).status,
    409
  );
  assert.equal((await person(f.personId)).phone, '111');
  await db()
    .update(hrProfileChange)
    .set({ changesJson: queue[0].changesJson })
    .where(eq(hrProfileChange.id, id));
  assert.equal(
    (await post(worker, f.admin.companyId, 'review', decision)).status,
    403
  );
  assert.equal(
    (await post(reviewer, f.admin.companyId, 'review', decision)).status,
    200
  );
  assert.equal((await person(f.personId)).phone, '222222');
  assert.equal((await change(id)).status, 'approved');
  const mobileUrl = `http://127.0.0.1:${address.port}/api/hr/mobile/inbox?companyId=${encodeURIComponent(f.admin.companyId)}`;
  const mobileNotice = async (enabled: boolean) =>
    (
      await (
        await fetch(mobileUrl, {
          headers: {
            cookie: worker,
            ...(enabled ? { 'x-workpass-profile-notices': 'v1' } : {}),
          },
        })
      ).json()
    ).data;
  assert.equal(
    (await mobileNotice(false)).items.some((x: any) => x.kind === 'profile'),
    false
  );
  assert.equal(
    (await mobileNotice(true)).items.some(
      (x: any) => x.kind === 'profile' && x.sourceId === id
    ),
    true
  );
  assert.equal((await get(worker, f.admin.companyId, 'all')).status, 403);
  const history = await get(reviewer, f.admin.companyId, 'all');
  assert.equal(history.status, 200);
  assert.equal(
    ((await history.json()) as any).data.items[0].status,
    'approved'
  );
  assert.equal((await get(worker, f.admin.companyId, 'mine')).status, 200);
  const current = await person(f.personId),
    otherPerson = await person(f.other.personId!);
  const a = await submitProfileChange(f.employee, {
    personVersion: current.version,
    changes: { phone: '333333' },
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  const b = await submitProfileChange(f.other, {
    personVersion: otherPerson.version,
    changes: { phone: '444444' },
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  const query = new URLSearchParams({
    companyId: f.admin.companyId,
    scope: 'pending',
    limit: '1',
  });
  const page = async (params: URLSearchParams) =>
    fetch(`${endpoint}?${params}`, { headers: { cookie: reviewer } });
  const pageOne = await page(query);
  assert.equal(pageOne.status, 200);
  const pageOneData = ((await pageOne.json()) as any).data;
  assert.ok(pageOneData.nextCursor);
  const invalid = new URLSearchParams(query);
  invalid.set('cursorAt', String(pageOneData.nextCursor.createdAt));
  assert.equal((await page(invalid)).status, 400);
  query.set('cursorAt', String(pageOneData.nextCursor.createdAt));
  query.set('cursorId', pageOneData.nextCursor.id);
  const pageTwo = await page(query);
  assert.equal(pageTwo.status, 200);
  const pageTwoData = ((await pageTwo.json()) as any).data;
  assert.equal(pageTwoData.nextCursor, null);
  assert.deepEqual(
    new Set([pageOneData.items[0].id, pageTwoData.items[0].id]),
    new Set([a.id, b.id])
  );
});

test('review queue keyset pagination is stable when timestamps are equal', async () => {
  const f = await fixture(),
    own = await person(f.personId),
    other = await person(f.other.personId!);
  const a = await submitProfileChange(f.employee, {
    personVersion: own.version,
    changes: { phone: '222222' },
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  const b = await submitProfileChange(f.other, {
    personVersion: other.version,
    changes: { phone: '333333' },
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  await db()
    .update(hrProfileChange)
    .set({ createdAt: 1000 })
    .where(eq(hrProfileChange.companyId, f.admin.companyId));
  const first = await listProfileChanges(f.hr, { scope: 'pending', limit: 1 });
  assert.equal(first.items.length, 1);
  assert.ok(first.nextCursor);
  const second = await listProfileChanges(f.hr, {
    scope: 'pending',
    limit: 1,
    cursor: first.nextCursor,
  });
  assert.equal(second.items.length, 1);
  assert.equal(second.nextCursor, null);
  assert.deepEqual(
    new Set([first.items[0].id, second.items[0].id]),
    new Set([a.id, b.id])
  );
  assert.equal(
    (await listProfileChanges(f.employee, { scope: 'mine', limit: 1 })).items
      .length,
    1
  );
  await assert.rejects(() =>
    listProfileChanges(f.employee, {
      scope: 'pending',
      limit: 1,
      cursor: first.nextCursor,
    })
  );
});

test('relinked employee cannot recover another profile receipt and prior request cannot be approved', async () => {
  const f = await fixture(),
    old = await person(f.personId),
    input = {
      personVersion: old.version,
      changes: { phone: '222222' },
      reason: 'Synthetic',
      idempotencyKey: key(),
    };
  const request = await submitProfileChange(f.employee, input);
  const replacement = await coreCommand(f.admin, 'person.save', {
    fullName: 'Replacement synthetic person',
    status: 'active',
  });
  await db()
    .update(hrMembership)
    .set({ personId: replacement.id, version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.employee.membershipId));
  const relinked = await getContext(f.employee.userId, f.employee.companyId);
  await assert.rejects(() => submitProfileChange(relinked, input));
  assert.equal(
    (await listProfileChanges(relinked, { scope: 'mine' })).items.length,
    0
  );
  await assert.rejects(() =>
    reviewProfileChange(f.hr, {
      id: request.id,
      version: 1,
      decision: 'approve',
      reason: 'Checked',
      idempotencyKey: key(),
    })
  );
  assert.equal((await person(f.personId)).phone, '111');
  assert.equal((await change(request.id)).status, 'pending');
  await reviewProfileChange(f.hr, {
    id: request.id,
    version: 1,
    decision: 'reject',
    reason: 'Identity was relinked',
    idempotencyKey: key(),
  });
  assert.equal((await change(request.id)).status, 'rejected');
});

test('an old contact form cannot submit against a newly linked employee with the same version', async () => {
  const f = await fixture();
  const old = await person(f.personId);
  const replacement = await coreCommand(f.admin, 'person.save', {
    fullName: 'Replacement synthetic person',
    phone: '444444',
    status: 'active',
  });
  const next = await person(replacement.id);
  assert.equal(next.version, old.version);
  await db()
    .update(hrMembership)
    .set({ personId: replacement.id, version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.employee.membershipId));
  const relinked = await getContext(f.employee.userId, f.employee.companyId);
  await assert.rejects(() =>
    submitProfileChangeRaw(relinked, {
      personVersion: old.version,
      changes: { phone: '222222' },
      reason: 'Old form',
      idempotencyKey: key(),
    })
  );
  await assert.rejects(() =>
    submitProfileChange(relinked, {
      expectedPersonId: f.personId,
      personVersion: old.version,
      changes: { phone: '222222' },
      reason: 'Old form',
      idempotencyKey: key(),
    })
  );
  assert.equal(
    (await listProfileChanges(relinked, { scope: 'mine' })).items.length,
    0
  );
  await submitProfileChange(relinked, {
    personVersion: next.version,
    changes: { phone: '555555' },
    reason: 'New form',
    idempotencyKey: key(),
  });
  assert.equal(
    (await listProfileChanges(relinked, { scope: 'mine' })).items.length,
    1
  );
});

test('employee relinking immediately before the atomic submission prevents any request', async () => {
  const f = await fixture();
  const originalPerson = await person(f.personId);
  const replacement = await coreCommand(f.admin, 'person.save', {
    fullName: 'Concurrent synthetic person',
    status: 'active',
  });
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = originalBatch;
    injected = true;
    await database
      .update(hrMembership)
      .set({
        personId: replacement.id,
        version: sql`${hrMembership.version}+1`,
      })
      .where(eq(hrMembership.id, f.employee.membershipId));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(() =>
      submitProfileChange(f.employee, {
        personVersion: originalPerson.version,
        changes: { phone: '222222' },
        reason: 'Synthetic race',
        idempotencyKey: key(),
      })
    );
  } finally {
    database.batch = originalBatch;
  }
  assert.ok(injected);
  const relinked = await getContext(f.employee.userId, f.employee.companyId);
  assert.equal(
    (await listProfileChanges(relinked, { scope: 'mine' })).items.length,
    0
  );
  const records = await database
    .select({ id: hrProfileChange.id })
    .from(hrProfileChange)
    .where(eq(hrProfileChange.reason, 'Synthetic race'));
  assert.equal(records.length, 0);
});

test('legacy receipt retry is recoverable only for the original linked employee', async () => {
  const f = await fixture();
  const old = await person(f.personId);
  const input = {
    personVersion: old.version,
    changes: { phone: '222222' },
    reason: 'Synthetic old receipt',
    idempotencyKey: key(),
  };
  const saved = await submitProfileChange(f.employee, input);
  // Model a receipt created by the earlier protocol, whose digest had no identity field.
  const digest = createHash('sha256')
    .update(JSON.stringify(['profileChange.submit', input]))
    .digest('hex');
  await db()
    .update(hrOperationReceipt)
    .set({ fingerprint: digest })
    .where(
      and(
        eq(hrOperationReceipt.companyId, f.employee.companyId),
        eq(hrOperationReceipt.requestKey, input.idempotencyKey)
      )
    );
  assert.deepEqual(await submitProfileChangeRaw(f.employee, input), saved);
  const replacement = await coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic replacement',
    status: 'active',
  });
  await db()
    .update(hrMembership)
    .set({ personId: replacement.id, version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.employee.membershipId));
  const relinked = await getContext(f.employee.userId, f.employee.companyId);
  await assert.rejects(() => submitProfileChangeRaw(relinked, input));
});

test('review snapshot changes and mid-transaction reason changes prevent approval', async () => {
  const f = await fixture(),
    initial = await person(f.personId);
  const request = await submitProfileChange(f.employee, {
    personVersion: initial.version,
    changes: { phone: '222222' },
    reason: 'Original reason',
    idempotencyKey: key(),
  });
  const row = (await listProfileChanges(f.hr, { scope: 'pending' })).items[0];
  const input = {
    id: request.id,
    version: 1,
    decision: 'approve' as const,
    reason: 'Checked',
    idempotencyKey: key(),
    snapshotFingerprint: row.snapshotFingerprint,
  };
  await db()
    .update(hrProfileChange)
    .set({ changesJson: JSON.stringify({ phone: '999' }) })
    .where(eq(hrProfileChange.id, request.id));
  await assert.rejects(() => reviewProfileChange(f.hr, input));
  assert.equal((await person(f.personId)).phone, '111');
  await db()
    .update(hrProfileChange)
    .set({ changesJson: row.changesJson })
    .where(eq(hrProfileChange.id, request.id));
  const database = db(),
    original = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await database
      .update(hrProfileChange)
      .set({ reason: 'Altered reason' })
      .where(eq(hrProfileChange.id, request.id));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() => reviewProfileChange(f.hr, input));
  } finally {
    database.batch = original;
  }
  assert.ok(injected);
  assert.equal((await person(f.personId)).phone, '111');
  assert.equal((await change(request.id)).status, 'pending');
});
