import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-mobile-inbox-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-inbox-test-not-a-real-credential',
  CONFIG_ENCRYPTION_KEY: 'isolated-inbox-test-encryption-not-a-real-credential',
  NOTIFY_SEND_MODE: 'disabled',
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
  { env: process.env, stdio: 'pipe' }
);
const { db } = await import('../src/core/db');
const { hrCompany, hrMembership, hrPerson, hrSite, hrAssignment } =
  await import('../src/config/db/hr-core-schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { hrNotification, hrNotificationDelivery, hrNotificationEndpoint } =
  await import('../src/config/db/hr-notification-schema');
const { getContext, singaporeToday } = await import('../src/modules/hr/core');
const { mobileInbox, markMobileNoticeRead } =
  await import('../src/server/hr/mobile-inbox');
const actualFetch = globalThis.fetch;
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { leaveCommand, getLeaveRequests } =
  await import('../src/modules/hr/leave');
const { notificationCandidates } =
  await import('../src/server/hr/notifications/candidates');
const { notificationView, notificationSource, refreshNotifications } =
  await import('../src/server/hr/notifications/inbox');
const { notificationCommand } =
  await import('../src/server/hr/notifications/commands');
let outboundRequests = 0;
globalThis.fetch = (async () => {
  outboundRequests++;
  throw new Error('Inbox must never make external network requests');
}) as typeof fetch;
after(async () => {
  globalThis.fetch = actualFetch;
  assert.equal(outboundRequests, 0);
  await cleanupHrTest(dir, db());
});
const timestamps = () => ({ createdAt: Date.now(), updatedAt: Date.now() });

async function fixture(count = 1) {
  const companyId = randomUUID(),
    adminId = randomUUID(),
    foremanId = randomUUID(),
    employeeId = randomUUID(),
    personId = randomUUID(),
    siteId = randomUUID();
  await db()
    .insert(hrCompany)
    .values({ id: companyId, name: 'Inbox test company', ...timestamps() });
  await db()
    .insert(hrPerson)
    .values({
      id: personId,
      companyId,
      fullName: 'Visible person',
      createdBy: adminId,
      ...timestamps(),
    });
  for (const [userId, role] of [
    [adminId, 'admin'],
    [foremanId, 'foreman'],
    [employeeId, 'employee'],
  ])
    await db()
      .insert(hrMembership)
      .values({
        id: randomUUID(),
        companyId,
        userId,
        role,
        personId: role === 'employee' ? personId : null,
        ...timestamps(),
      });
  await db()
    .insert(hrSite)
    .values({
      id: siteId,
      companyId,
      name: 'Inbox test site',
      ...timestamps(),
    });
  await db()
    .insert(hrAssignment)
    .values({
      id: randomUUID(),
      companyId,
      personId,
      siteId,
      foremanUserId: foremanId,
      startOn: '2020-01-01',
      ...timestamps(),
    });
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = randomUUID();
    ids.push(id);
    await db()
      .insert(hrTimesheet)
      .values({
        id,
        companyId,
        personId,
        siteId,
        date: singaporeToday(),
        normalMinutes: 10,
        otMinutes: 0,
        status: 'submitted',
        createdBy: foremanId,
        ...timestamps(),
      });
  }
  return {
    companyId,
    personId,
    siteId,
    ids,
    admin: await getContext(adminId, companyId),
    foreman: await getContext(foremanId, companyId),
    employee: await getContext(employeeId, companyId),
  };
}

test('inbox exposes a bounded safe projection, stable pagination and current unread count without dispatch', async () => {
  const f = await fixture(23);
  await db()
    .insert(hrNotificationEndpoint)
    .values({
      id: randomUUID(),
      companyId: f.companyId,
      userId: f.admin.userId,
      channel: 'email',
      address: 'PRIVATE-CHANNEL-ADDRESS',
      masked: 'MASKED-ADDRESS',
      ...timestamps(),
    });
  const first = await mobileInbox(f.admin, { page: 1 });
  const second = await mobileInbox(f.admin, { page: 2 });
  assert.equal(first.total, 23);
  assert.equal(first.unread, 23);
  assert.equal(first.pageSize, 20);
  assert.equal(first.pages, 2);
  assert.equal(first.items.length, 20);
  assert.equal(second.items.length, 3);
  assert.equal(
    new Set([...first.items, ...second.items].map((x) => x.id)).size,
    23
  );
  assert.deepEqual(
    (await mobileInbox(f.admin, { page: 1 })).items.map((x) => x.id),
    first.items.map((x) => x.id)
  );
  assert.deepEqual(Object.keys(first).sort(), [
    'items',
    'page',
    'pageSize',
    'pages',
    'total',
    'unread',
  ]);
  const serialized = JSON.stringify(first);
  for (const sensitive of [
    'PRIVATE-CHANNEL-ADDRESS',
    'MASKED-ADDRESS',
    'providers',
    'endpoints',
    'channels',
    'templateCipher',
    'permissionKey',
  ])
    assert.equal(serialized.includes(sensitive), false);
  assert.equal(
    (
      await db()
        .select()
        .from(hrNotification)
        .where(eq(hrNotification.companyId, f.companyId))
    ).length,
    0,
    'GET does not persist or send notifications'
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrNotificationDelivery)
        .where(eq(hrNotificationDelivery.companyId, f.companyId))
    ).length,
    0
  );
});

test('mark-read persists only the caller notice, clears its unread count and never approves a timesheet', async () => {
  const f = await fixture();
  const item = (await mobileInbox(f.admin)).items[0];
  const result = await markMobileNoticeRead(f.admin, { id: item.id });
  assert.ok(result.readAt);
  const again = await markMobileNoticeRead(f.admin, { id: item.id });
  assert.equal(again.id, item.id);
  assert.equal((await mobileInbox(f.admin)).unread, 0);
  assert.equal(
    (await mobileInbox(f.admin, { filter: 'unread' })).items.length,
    0
  );
  const stored = await db()
    .select()
    .from(hrNotification)
    .where(
      and(
        eq(hrNotification.companyId, f.companyId),
        eq(hrNotification.userId, f.admin.userId)
      )
    );
  assert.equal(stored.length, 1);
  assert.equal(stored[0].acknowledgedAt, null);
  const [timesheet] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, f.ids[0]));
  assert.equal(timesheet.status, 'submitted');
  assert.equal(
    (
      await db()
        .select()
        .from(hrNotificationDelivery)
        .where(eq(hrNotificationDelivery.companyId, f.companyId))
    ).length,
    0
  );
});

test('another user or company cannot mark someone else notice read', async () => {
  const f = await fixture();
  const other = await fixture();
  const item = (await mobileInbox(f.admin)).items[0];
  await assert.rejects(
    markMobileNoticeRead(f.foreman, { id: item.id }),
    /sourceUnavailable/
  );
  await assert.rejects(
    markMobileNoticeRead(f.employee, { id: item.id }),
    /sourceUnavailable/
  );
  await assert.rejects(
    markMobileNoticeRead(other.admin, { id: item.id }),
    /sourceUnavailable/
  );
  assert.equal((await mobileInbox(f.admin)).unread, 1);
  const otherItems = (await mobileInbox(other.admin)).items;
  assert.equal(
    otherItems.some((x) => x.sourceId === f.ids[0]),
    false
  );
});

test('changed membership/source invalidates old notice access even with a stale caller context', async () => {
  const f = await fixture();
  const item = (await mobileInbox(f.admin)).items[0];
  await markMobileNoticeRead(f.admin, { id: item.id });
  await db()
    .update(hrTimesheet)
    .set({ status: 'approved' })
    .where(eq(hrTimesheet.id, f.ids[0]));
  assert.equal((await mobileInbox(f.admin)).total, 0);
  await assert.rejects(
    markMobileNoticeRead(f.admin, { id: item.id }),
    /sourceUnavailable/
  );
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, f.admin.membershipId));
  await assert.rejects(mobileInbox(f.admin), /access denied/);
  await assert.rejects(
    markMobileNoticeRead(f.admin, { id: item.id }),
    /access denied/
  );
});

test('foreman inbox obeys assignment scope and removes read notices after reassignment', async () => {
  const f = await fixture();
  await db()
    .update(hrTimesheet)
    .set({ status: 'rejected' })
    .where(eq(hrTimesheet.id, f.ids[0]));
  const view = await mobileInbox(f.foreman, { filter: 'important' });
  assert.equal(view.total, 1);
  assert.equal(view.items[0].sourceId, f.ids[0]);
  await markMobileNoticeRead(f.foreman, { id: view.items[0].id });
  await db()
    .update(hrAssignment)
    .set({ foremanUserId: 'different-supervisor' })
    .where(
      and(
        eq(hrAssignment.companyId, f.companyId),
        eq(hrAssignment.personId, f.personId)
      )
    );
  assert.equal((await mobileInbox(f.foreman)).total, 0);
  await assert.rejects(
    markMobileNoticeRead(f.foreman, { id: view.items[0].id }),
    /sourceUnavailable/
  );
});

test('employee sees an honest empty inbox when no current source is authorized, and malformed queries are rejected', async () => {
  const f = await fixture();
  const view = await mobileInbox(f.employee);
  assert.equal(view.total, 0);
  assert.equal(view.unread, 0);
  assert.deepEqual(view.items, []);
  await assert.rejects(mobileInbox(f.admin, { page: -1 }));
  await assert.rejects(mobileInbox(f.admin, { page: 1.5 }));
  await assert.rejects(mobileInbox(f.admin, { filter: 'everything' }));
  await assert.rejects(
    markMobileNoticeRead(f.admin, { id: 'x', userId: f.admin.userId })
  );
});

test('real leave submission produces reviewer inbox work and approved results for only the employee; reading is never approval', async () => {
  const f = await fixture(0);
  const other = await fixture(0);
  const submitted: any = await leaveCommand(f.employee, 'submit', {
    leaveType: 'annual',
    startOn: singaporeToday(),
    endOn: singaporeToday(),
    reason: 'PRIVATE-LEAVE-REASON',
    idempotencyKey: randomUUID(),
  });
  const pending = (await mobileInbox(f.foreman)).items.find(
    (item) => item.kind === 'leave'
  );
  assert.ok(pending);
  assert.equal(pending.sourceId, submitted.id);
  assert.equal(pending.data.status, 'pending');
  const webPending = (
    await notificationView(f.foreman, { fresh: true })
  ).items.find((item) => item.kind === 'leave');
  assert.ok(webPending);
  assert.equal(webPending.id, pending.id);
  assert.deepEqual(await notificationSource(f.foreman, webPending.id), {
    type: 'leave_review',
    id: submitted.id,
  });
  const exact = await getLeaveRequests(f.foreman, {
    scope: 'review',
    id: submitted.id,
  });
  assert.equal(exact.total, 1);
  assert.equal(exact.items[0].id, submitted.id);
  const foreignExact = await getLeaveRequests(other.admin, {
    scope: 'review',
    id: submitted.id,
  });
  assert.equal(foreignExact.total, 0);
  assert.equal(
    JSON.stringify(webPending).includes('PRIVATE-LEAVE-REASON'),
    false
  );
  assert.equal(
    (await notificationView(other.admin, { fresh: true })).items.some(
      (item) => item.sourceId === submitted.id
    ),
    false
  );
  await assert.rejects(
    notificationSource(other.admin, webPending.id),
    /sourceUnavailable/
  );
  await refreshNotifications(f.foreman);
  await notificationCommand(f.foreman, 'read', { id: webPending.id });
  assert.equal(JSON.stringify(pending).includes('PRIVATE-LEAVE-REASON'), false);
  assert.equal(
    (await mobileInbox(f.employee)).items.some((item) => item.kind === 'leave'),
    false
  );
  assert.equal(
    (await mobileInbox(other.admin)).items.some(
      (item) => item.sourceId === submitted.id
    ),
    false
  );
  await assert.rejects(
    markMobileNoticeRead(other.admin, { id: pending.id }),
    /sourceUnavailable/
  );
  await markMobileNoticeRead(f.foreman, { id: pending.id });
  let [row] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, submitted.id));
  assert.equal(row.status, 'pending');
  assert.equal((await mobileInbox(f.foreman)).unread, 0);
  assert.equal(
    (await notificationCandidates(f.admin)).some(
      (item) => item.sourceType === 'leave'
    ),
    false
  );
  await leaveCommand(f.foreman, 'review', {
    id: row.id,
    version: row.version,
    decision: 'approved',
    reason: 'Approved for test',
  });
  assert.equal(
    (await notificationView(f.foreman, { fresh: true })).items.some(
      (item) => item.sourceId === submitted.id
    ),
    false
  );
  await assert.rejects(
    notificationSource(f.foreman, webPending.id),
    /sourceUnavailable/
  );
  assert.equal(
    (await mobileInbox(f.foreman)).items.some((item) => item.kind === 'leave'),
    false
  );
  await assert.rejects(
    markMobileNoticeRead(f.foreman, { id: pending.id }),
    /sourceUnavailable/
  );
  const result = (await mobileInbox(f.employee)).items.find(
    (item) => item.kind === 'leave'
  );
  assert.ok(result);
  const webResult = (
    await notificationView(f.employee, { fresh: true })
  ).items.find((item) => item.sourceId === submitted.id);
  assert.ok(webResult);
  assert.deepEqual(await notificationSource(f.employee, webResult.id), {
    type: 'leave_mine',
    id: submitted.id,
  });
  assert.equal(result.data.status, 'approved');
  assert.ok(result.createdAt > 0);
  await markMobileNoticeRead(f.employee, { id: result.id });
  assert.equal((await mobileInbox(f.employee)).unread, 0);
  [row] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, submitted.id));
  assert.equal(row.status, 'approved');
  assert.equal(
    (
      await db()
        .select()
        .from(hrNotificationDelivery)
        .where(eq(hrNotificationDelivery.companyId, f.companyId))
    ).length,
    0
  );
});

test('leave result window is 30 days and old result/changed employee bindings cannot be marked read', async () => {
  const f = await fixture(0);
  const submitted: any = await leaveCommand(f.employee, 'submit', {
    leaveType: 'unpaid',
    startOn: singaporeToday(),
    endOn: singaporeToday(),
    reason: 'Time away',
    idempotencyKey: randomUUID(),
  });
  await leaveCommand(f.admin, 'review', {
    id: submitted.id,
    version: 1,
    decision: 'rejected',
    reason: 'Not covered',
  });
  const item = (await mobileInbox(f.employee)).items.find(
    (value) => value.kind === 'leave'
  );
  assert.ok(item);
  assert.equal(item.severity, 'important');
  await db()
    .update(hrLeaveRequest)
    .set({ updatedAt: Date.now() - 31 * 86400000 })
    .where(eq(hrLeaveRequest.id, submitted.id));
  assert.equal((await mobileInbox(f.employee)).items.length, 0);
  await assert.rejects(
    markMobileNoticeRead(f.employee, { id: item.id }),
    /sourceUnavailable/
  );
  await db()
    .update(hrLeaveRequest)
    .set({ updatedAt: Date.now() })
    .where(eq(hrLeaveRequest.id, submitted.id));
  await db()
    .update(hrMembership)
    .set({ personId: null, version: 2 })
    .where(eq(hrMembership.id, f.employee.membershipId));
  assert.equal((await mobileInbox(f.employee)).items.length, 0);
  await assert.rejects(
    markMobileNoticeRead(f.employee, { id: item.id }),
    /sourceUnavailable/
  );
});

test('leave reviewer notifications reuse complete dated assignment scope and exclude self review', async () => {
  const f = await fixture(0);
  const submitted: any = await leaveCommand(f.employee, 'submit', {
    leaveType: 'sick',
    startOn: '2026-11-01',
    endOn: '2026-11-02',
    reason: 'Recovery',
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (await mobileInbox(f.foreman)).items.some(
      (item) => item.sourceId === submitted.id
    ),
    true
  );
  await db()
    .update(hrAssignment)
    .set({ endOn: '2026-11-01' })
    .where(
      and(
        eq(hrAssignment.companyId, f.companyId),
        eq(hrAssignment.personId, f.personId)
      )
    );
  assert.equal(
    (await mobileInbox(f.foreman)).items.some(
      (item) => item.sourceId === submitted.id
    ),
    false
  );
  const ownPersonId = randomUUID();
  await db()
    .insert(hrPerson)
    .values({
      id: ownPersonId,
      companyId: f.companyId,
      fullName: 'HR own identity',
      createdBy: f.admin.userId,
      ...timestamps(),
    });
  await db()
    .update(hrMembership)
    .set({ personId: ownPersonId, version: 2 })
    .where(eq(hrMembership.id, f.admin.membershipId));
  const currentAdmin = await getContext(f.admin.userId, f.companyId);
  const own: any = await leaveCommand(currentAdmin, 'submit', {
    leaveType: 'other',
    startOn: '2026-11-05',
    endOn: '2026-11-05',
    reason: 'HR own request',
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (await mobileInbox(currentAdmin)).items.some(
      (item) => item.sourceId === own.id
    ),
    false
  );
});

test('cancelling leave removes reviewer work and produces only an employee result without an external delivery', async () => {
  const f = await fixture(0);
  const submitted = await leaveCommand(f.employee, 'submit', {
    leaveType: 'other',
    startOn: singaporeToday(),
    endOn: singaporeToday(),
    reason: 'PRIVATE-CANCELLED-REASON',
    idempotencyKey: randomUUID(),
  });
  const pending = (await mobileInbox(f.foreman)).items.find(
    (item) => item.sourceId === submitted.id
  );
  assert.ok(pending);
  await leaveCommand(f.employee, 'cancel', { id: submitted.id, version: 1 });
  assert.equal(
    (await mobileInbox(f.foreman)).items.some(
      (item) => item.sourceId === submitted.id
    ),
    false
  );
  await assert.rejects(
    markMobileNoticeRead(f.foreman, { id: pending.id }),
    /sourceUnavailable/
  );
  const result = (await mobileInbox(f.employee)).items.find(
    (item) => item.sourceId === submitted.id
  );
  assert.ok(result);
  assert.equal(result.data.status, 'cancelled');
  assert.equal(
    JSON.stringify(result).includes('PRIVATE-CANCELLED-REASON'),
    false
  );
  await markMobileNoticeRead(f.employee, { id: result.id });
  await markMobileNoticeRead(f.employee, { id: result.id });
  assert.equal((await mobileInbox(f.employee)).unread, 0);
  assert.equal(
    (await notificationCandidates(f.admin)).some(
      (item) => item.sourceType === 'leave'
    ),
    false
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrNotificationDelivery)
        .where(eq(hrNotificationDelivery.companyId, f.companyId))
    ).length,
    0
  );
  const [row] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, submitted.id));
  assert.equal(row.status, 'cancelled');
  assert.equal(row.version, 2);
});
