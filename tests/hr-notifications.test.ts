import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-notifications-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  AUTH_SECRET: 'isolated-notifications-secret',
  CONFIG_ENCRYPTION_KEY: 'isolated-notifications-encryption-secret',
  NODE_ENV: 'test',
  NOTIFY_SEND_MODE: 'disabled',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=./src/config/db/schema.sqlite.ts',
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const dispose =
  process.env.HR_NOTIFICATIONS_D1 === '1'
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(dir, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { setAtomicModeForTests } = await import('../src/core/db/atomic');
setAtomicModeForTests('batch');
const { coreCommand, getContext, singaporeToday } =
  await import('../src/modules/hr/core');
const {
  hrCompany,
  hrMembership,
  hrPerson,
  hrTask,
  hrSite,
  hrAssignment,
  hrApplication,
  hrAuditLog,
  hrRecord,
  hrDocument,
} = await import('../src/config/db/hr-core-schema');
const { hrTimesheet, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const {
  hrNotification: notice,
  hrNotificationEndpoint: endpoint,
  hrNotificationBinding: binding,
  hrNotificationDelivery: delivery,
  hrNotificationRule: notificationRule,
  hrExpirySnooze,
} = await import('../src/config/db/hr-notification-schema');
const { saveExpirySnooze, restoreExpirySnooze, listExpirySnoozes } =
  await import('../src/server/hr/expiry-snooze');
const {
  notificationCommand: command,
  notificationView: view,
  notificationSource: source,
  refreshNotifications: refresh,
  dispatchNotifications: dispatch,
  receiveWhatsappBinding: receive,
  whatsappDeliveryReceipt: receipt,
} = await import('../src/server/hr/notifications');
const cmd = async (...args: Parameters<typeof command>): Promise<any> =>
  command(...args);
const {
  notificationConfig,
  sendNotificationMessage,
  verifyNotificationSignature,
} = await import('../src/server/hr/notification-provider');
const { CloudflareEmailProvider } =
  await import('../src/core/email/cloudflare');
let seq = 0;
const id = () => `notification-test-${++seq}`;
const now = () => ({ createdAt: Date.now(), updatedAt: Date.now() });
const realFetch = globalThis.fetch;
const http: { url: string; body: any }[] = [];
let outcome = 'ok';
globalThis.fetch = (async (url: any, options: any) => {
  http.push({ url: String(url), body: JSON.parse(options?.body || '{}') });
  if (outcome === 'throw') throw new Error('isolated timeout');
  if (outcome === 'reject') return new Response('{}', { status: 400 });
  if (outcome === 'rate') return new Response('{}', { status: 429 });
  if (String(url).includes('graph.facebook'))
    return Response.json({ messages: [{ id: id() }] });
  const body = JSON.parse(options.body);
  return Response.json({
    success: true,
    result: { queued: Array.isArray(body.to) ? body.to : [body.to] },
  });
}) as typeof fetch;
after(async () => {
  globalThis.fetch = realFetch;
  await dispose?.();
  await cleanupHrTest(dir, dispose ? undefined : db());
});
function configure() {
  Object.assign(process.env, {
    NOTIFY_SEND_MODE: 'test',
    NOTIFY_PUBLIC_BASE_URL: 'https://workpass.unit.test',
    CLOUDFLARE_EMAIL_ACCOUNT_ID: 'test-account',
    CLOUDFLARE_EMAIL_API_TOKEN: 'fake-token',
    CLOUDFLARE_EMAIL_SENDER_EMAIL: 'notifications@workpass.unit.test',
    WHATSAPP_WABA_ID: 'test-waba',
    WHATSAPP_PHONE_NUMBER_ID: 'test-phone',
    WHATSAPP_BUSINESS_NUMBER: '6590000000',
    WHATSAPP_ACCESS_TOKEN: 'fake-token',
    WHATSAPP_APP_SECRET: 'fake-app-secret',
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'fake-verify-secret',
    WHATSAPP_GRAPH_API_VERSION: 'v24.0',
    WHATSAPP_TEMPLATE_IMPORTANT: 'workpass_important',
    WHATSAPP_TEMPLATE_DIGEST: 'workpass_digest',
    WHATSAPP_TEMPLATE_TEST: 'workpass_test',
    NOTIFY_TEST_EMAILS: 'worker@workpass.unit.test',
    NOTIFY_TEST_WHATSAPP_NUMBERS: '6591234567',
  });
  outcome = 'ok';
}
async function fixture(count = 1) {
  configure();
  await db()
    .update(endpoint)
    .set({ status: 'paused', consentAt: null })
    .where(eq(endpoint.channel, 'whatsapp'));
  const companyId = id(),
    userId = id(),
    foremanId = id(),
    financeId = id(),
    personId = id(),
    otherPersonId = id(),
    siteId = id();
  await db()
    .insert(hrCompany)
    .values({ id: companyId, name: 'Fictional company', ...now() });
  for (const [uid, role] of [
    [userId, 'admin'],
    [foremanId, 'foreman'],
    [financeId, 'finance'],
  ])
    await db()
      .insert(hrMembership)
      .values({ id: id(), companyId, userId: uid, role, ...now() });
  for (const pid of [personId, otherPersonId])
    await db()
      .insert(hrPerson)
      .values({
        id: pid,
        companyId,
        fullName: pid === personId ? 'Visible Worker' : 'Other Worker',
        createdBy: userId,
        ...now(),
      });
  await db()
    .insert(hrSite)
    .values({
      id: siteId,
      companyId,
      name: 'Site',
      foremanUserId: foremanId,
      ...now(),
    });
  await db()
    .insert(hrAssignment)
    .values({
      id: id(),
      companyId,
      personId,
      siteId,
      foremanUserId: foremanId,
      startOn: singaporeToday(),
      ...now(),
    });
  const tasks = [];
  for (let i = 0; i < count; i++) {
    const tid = id();
    tasks.push(tid);
    await db()
      .insert(hrTask)
      .values({
        id: tid,
        companyId,
        personId,
        title: 'Review expiry',
        dueOn: singaporeToday(),
        assigneeUserId: userId,
        ...now(),
      });
  }
  return {
    ctx: await getContext(userId, companyId),
    foreman: await getContext(foremanId, companyId),
    finance: await getContext(financeId, companyId),
    personId,
    otherPersonId,
    siteId,
    tasks,
  };
}
async function row(table: any, target: string) {
  const [r] = await db().select().from(table).where(eq(table.id, target));
  return r;
}
async function email(ctx: any) {
  await cmd(ctx, 'endpoint.save', {
    channel: 'email',
    address: 'worker@workpass.unit.test',
    consent: true,
  });
  const started = await cmd(ctx, 'binding.start', { channel: 'email' });
  const url = http.at(-1)!.body.text.match(/https:\/\/\S+/)[0];
  const token = new URL(url).searchParams.get('notificationToken');
  await cmd(ctx, 'binding.confirm', { id: started.id, token });
  return started;
}
async function whatsapp(ctx: any) {
  await cmd(ctx, 'endpoint.save', {
    channel: 'whatsapp',
    address: '+65 9123 4567',
    consent: true,
  });
  const b = await cmd(ctx, 'binding.start', { channel: 'whatsapp' });
  await receive('6591234567', b.message as string);
  await cmd(ctx, 'binding.confirm', { id: b.id });
  return b;
}
async function enabled(
  ctx: any,
  channels: { email?: boolean; whatsapp?: boolean; fallbackEmail?: boolean } = {
    email: true,
  }
) {
  const v = await view(ctx);
  await cmd(ctx, 'preferences', {
    version: v.preferenceVersion,
    data: {
      ...v.preference,
      ...channels,
      quietStart: '00:00',
      quietEnd: '00:00',
    },
  });
  await cmd(ctx, 'rule', {
    kind: 'task',
    version: v.rules.find((x) => x.kind === 'task')!.version,
    data: {
      enabled: true,
      importantDays: 7,
      digestHour: 0,
      recipients: [ctx.userId],
    },
  });
}

test('disabled / placeholders make no external request while inbox and progress work', async () => {
  const f = await fixture();
  process.env.NOTIFY_SEND_MODE = 'disabled';
  process.env.NOTIFY_PUBLIC_BASE_URL = 'https://app.example.invalid';
  const before = http.length;
  const r = await sendNotificationMessage(
    'email',
    'worker@workpass.unit.test',
    'test',
    { subject: 'test', link: '', language: 'en', kind: 'test' }
  );
  assert.equal(r.reason, 'notConfigured');
  await refresh(f.ctx);
  const v = await view(f.ctx);
  assert.equal(v.total, 1);
  assert.equal(v.channels.email.ready, false);
  assert.equal((await dispatch(f.ctx)).processed, 0);
  await cmd(f.ctx, 'preferences', {
    version: 0,
    data: { ...v.preference, setup: { email: 2, whatsapp: 1 } },
  });
  assert.equal((await view(f.ctx)).preference.setup.whatsapp, 1);
  assert.equal(http.length, before);
  await assert.rejects(cmd(f.ctx, 'binding.start', { channel: 'email' }));
});
test('refresh deduplicates, paginates, filters and acknowledge preserves source task', async () => {
  const f = await fixture(27);
  await refresh(f.ctx);
  await refresh(f.ctx);
  let v = await view(f.ctx);
  assert.equal(v.total, 27);
  assert.equal(v.items.length, 20);
  assert.equal((await view(f.ctx, { page: 2 })).items.length, 7);
  assert.equal((await view(f.ctx, { search: 'Nobody' })).total, 0);
  await cmd(f.ctx, 'acknowledge', { id: v.items[0].id });
  assert.equal((await row(hrTask, v.items[0].sourceId)).status, 'todo');
  assert.equal((await view(f.ctx, { filter: 'unread' })).total, 26);
  assert.deepEqual(await source(f.ctx, v.items[0].id), {
    type: 'task',
    id: v.items[0].sourceId,
  });
  await db()
    .update(hrTask)
    .set({ status: 'done' })
    .where(eq(hrTask.id, v.items[0].sourceId));
  await assert.rejects(source(f.ctx, v.items[0].id));
  assert.equal((await view(f.ctx)).total, 26);
});
test('own account, role, company, and current site assignment scope are rechecked', async () => {
  const f = await fixture(),
    other = await fixture();
  await refresh(f.ctx);
  const n = (await view(f.ctx)).items[0];
  await assert.rejects(source(other.ctx, n.id));
  await assert.rejects(source(f.foreman, n.id));
  await assert.rejects(
    cmd(f.finance, 'rule', {
      kind: 'task',
      version: 0,
      data: { enabled: true, importantDays: 7, digestHour: 9, recipients: [] },
    })
  );
  const tid = id();
  await db()
    .insert(hrTimesheet)
    .values({
      id: tid,
      companyId: f.ctx.companyId,
      personId: f.personId,
      siteId: f.siteId,
      date: singaporeToday(),
      normalMinutes: 480,
      createdBy: f.foreman.userId,
      ...now(),
    });
  await refresh(f.foreman);
  const times = (await view(f.foreman)).items.filter(
    (x) => x.sourceType === 'timesheet'
  );
  assert.equal(times.length, 1);
  await db()
    .update(hrAssignment)
    .set({ foremanUserId: null })
    .where(eq(hrAssignment.companyId, f.ctx.companyId));
  await assert.rejects(source(f.foreman, times[0].id));
  assert.equal((await view(f.foreman)).items.length, 0);
});
test('permit issued suppresses original IPA expiry while permit expiry remains', async () => {
  const f = await fixture();
  await db()
    .insert(hrApplication)
    .values({
      id: id(),
      companyId: f.ctx.companyId,
      personId: f.personId,
      employerName: 'Fictional company',
      status: 'issued',
      ipaExpiry: singaporeToday(),
      permitExpiry: singaporeToday(),
      issuedOn: singaporeToday(),
      createdBy: f.ctx.userId,
      ...now(),
    });
  await refresh(f.ctx);
  const notices = (await view(f.ctx)).items.filter((x) => x.kind === 'expiry');
  assert.equal(notices.length, 1);
  assert.equal(notices[0].data.status, 'work_permit');
  assert.equal((await view(f.finance)).items.length, 0);
});
test('company expiry window controls future alerts and older rule editors preserve it', async () => {
  const f = await fixture(0),
    other = await fixture(0);
  const date = new Date(singaporeToday() + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + 40);
  const applicationId = id();
  await db()
    .insert(hrApplication)
    .values({
      id: applicationId,
      companyId: f.ctx.companyId,
      personId: f.personId,
      employerName: 'Fictional company',
      status: 'ipa_approved',
      ipaExpiry: date.toISOString().slice(0, 10),
      createdBy: f.ctx.userId,
      ...now(),
    });
  const overdueId = id();
  const overdueDate = new Date(singaporeToday() + 'T00:00:00Z');
  overdueDate.setUTCDate(overdueDate.getUTCDate() - 1);
  await db()
    .insert(hrApplication)
    .values({
      id: overdueId,
      companyId: f.ctx.companyId,
      personId: f.otherPersonId,
      employerName: 'Fictional company',
      status: 'ipa_approved',
      ipaExpiry: overdueDate.toISOString().slice(0, 10),
      createdBy: f.ctx.userId,
      ...now(),
    });
  const visible = async () =>
    (await view(f.ctx, { fresh: true })).items.some(
      (x) => x.sourceId === applicationId
    );
  assert.equal(await visible(), false);
  let rule = (await view(f.ctx)).rules.find((x) => x.kind === 'expiry')!;
  for (const invalid of [-1, 366, 1.5])
    await assert.rejects(
      cmd(f.ctx, 'rule', {
        kind: 'expiry',
        version: rule.version,
        data: { ...rule.data, expiryWindowDays: invalid },
      })
    );
  await cmd(f.ctx, 'rule', {
    kind: 'expiry',
    version: rule.version,
    data: { ...rule.data, expiryWindowDays: 60 },
  });
  assert.equal(await visible(), true);
  const rows = await db()
    .select()
    .from(notificationRule)
    .where(eq(notificationRule.companyId, f.ctx.companyId));
  const main = rows.find((entry: any) => entry.kind === 'expiry')!;
  assert.deepEqual(Object.keys(JSON.parse(main.dataJson)).sort(), [
    'digestHour',
    'enabled',
    'importantDays',
    'recipients',
  ]);
  assert.equal(
    rows.find((entry: any) => entry.kind === '_expiry_window_v1')?.dataJson,
    '{"days":60}'
  );
  // Simulate the previous server's strict parser and a legacy server edit.
  const { z } = await import('zod');
  const oldSchema = z
    .object({
      enabled: z.boolean(),
      importantDays: z.number(),
      digestHour: z.number(),
      recipients: z.array(z.string()),
    })
    .strict();
  const oldData = oldSchema.parse(JSON.parse(main.dataJson));
  await db()
    .update(notificationRule)
    .set({
      dataJson: JSON.stringify({ ...oldData, digestHour: 10 }),
      version: main.version + 1,
    })
    .where(eq(notificationRule.id, main.id));
  assert.equal(
    (await view(f.ctx)).rules.find((x) => x.kind === 'expiry')!.data
      .expiryWindowDays,
    60
  );
  assert.equal(
    (await view(other.ctx, { fresh: true })).items.some(
      (x) => x.sourceId === applicationId
    ),
    false
  );
  rule = (await view(f.ctx)).rules.find((x) => x.kind === 'expiry')!;
  const { expiryWindowDays: _omitted, ...legacyData } = rule.data;
  await cmd(f.ctx, 'rule', {
    kind: 'expiry',
    version: rule.version,
    data: legacyData,
  });
  rule = (await view(f.ctx)).rules.find((x) => x.kind === 'expiry')!;
  assert.equal(rule.data.expiryWindowDays, 60);
  assert.equal(await visible(), true);
  await assert.rejects(
    cmd(f.finance, 'rule', {
      kind: 'expiry',
      version: rule.version,
      data: { ...rule.data, expiryWindowDays: 1 },
    })
  );
  const windows = [45, 90];
  const concurrent = await Promise.allSettled(
    windows.map((days) =>
      cmd(f.ctx, 'rule', {
        kind: 'expiry',
        version: rule.version,
        data: { ...rule.data, expiryWindowDays: days },
      })
    )
  );
  assert.equal(
    concurrent.filter((result) => result.status === 'fulfilled').length,
    1
  );
  const winner =
    windows[concurrent.findIndex((result) => result.status === 'fulfilled')];
  rule = (await view(f.ctx)).rules.find((x) => x.kind === 'expiry')!;
  assert.equal(rule.data.expiryWindowDays, winner);
  await cmd(f.ctx, 'rule', {
    kind: 'expiry',
    version: rule.version,
    data: { ...rule.data, expiryWindowDays: 0 },
  });
  assert.equal(await visible(), false);
  assert.ok(
    (await view(f.ctx, { fresh: true })).items.some(
      (x) => x.sourceId === overdueId
    )
  );
  const embedded = await fixture(0);
  const oldRuleData = {
    enabled: true,
    importantDays: 7,
    digestHour: 9,
    recipients: [],
    expiryWindowDays: 55,
  };
  const embeddedId = id();
  await db()
    .insert(notificationRule)
    .values({
      id: embeddedId,
      companyId: embedded.ctx.companyId,
      kind: 'expiry',
      dataJson: JSON.stringify(oldRuleData),
      version: 1,
      updatedAt: Date.now(),
    });
  const { expiryWindowDays: _oldWindow, ...oldEditorData } = oldRuleData;
  await cmd(embedded.ctx, 'rule', {
    kind: 'expiry',
    version: 1,
    data: oldEditorData,
  });
  const normalized = await row(notificationRule, embeddedId);
  assert.deepEqual(
    oldSchema.parse(JSON.parse(normalized.dataJson)),
    oldEditorData
  );
  assert.equal(
    (await view(embedded.ctx)).rules.find((x) => x.kind === 'expiry')!.data
      .expiryWindowDays,
    55
  );
});
test('internal expiry snooze writes are owner-scoped, versioned and auditable', async () => {
  const f = await fixture(0),
    other = await fixture(0);
  const appId = id(),
    due = singaporeToday();
  await db()
    .insert(hrApplication)
    .values({
      id: appId,
      companyId: f.ctx.companyId,
      personId: f.personId,
      employerName: 'Fictional company',
      status: 'ipa_approved',
      ipaExpiry: due,
      createdBy: f.ctx.userId,
      ...now(),
    });
  await db()
    .insert(hrRecord)
    .values({
      id: id(),
      companyId: f.ctx.companyId,
      personId: f.personId,
      kind: 'insurance',
      title: 'Synthetic legacy malformed metadata',
      detailsJson: '{bad',
      ...now(),
    });
  const input = {
    personId: f.personId,
    sourceType: 'application',
    sourceId: appId,
    deadlineKind: 'ipa',
    dueOn: due,
    version: 0,
    untilAt: Date.now() + 3600000,
    reason: ' Waiting for renewal ',
    idempotencyKey: id(),
  };
  const configuredKey = process.env.CONFIG_ENCRYPTION_KEY;
  delete process.env.CONFIG_ENCRYPTION_KEY;
  try {
    await assert.rejects(saveExpirySnooze(f.ctx, input), /not configured/i);
  } finally {
    if (configuredKey !== undefined)
      process.env.CONFIG_ENCRYPTION_KEY = configuredKey;
  }
  await assert.rejects(saveExpirySnooze(f.finance, input), /Permission denied/);
  await assert.rejects(saveExpirySnooze(other.ctx, input), /not found/i);
  await assert.rejects(saveExpirySnooze(f.ctx, { ...input, reason: '  ' }));
  await assert.rejects(
    saveExpirySnooze(f.ctx, { ...input, untilAt: Date.now() - 1 })
  );
  await assert.rejects(
    saveExpirySnooze(f.ctx, { ...input, dueOn: '2030-99-99' })
  );
  const attempts = await Promise.allSettled([
    saveExpirySnooze(f.ctx, input),
    saveExpirySnooze(f.ctx, input),
  ]);
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 2);
  const saved = (
    attempts.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<
      Awaited<ReturnType<typeof saveExpirySnooze>>
    >
  ).value;
  await assert.rejects(saveExpirySnooze(other.ctx, input), /not found/i);
  assert.deepEqual(
    (attempts[1] as PromiseFulfilledResult<typeof saved>).value,
    saved
  );
  await assert.rejects(
    saveExpirySnooze(f.ctx, { ...input, reason: 'Different reason' }),
    /different request/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrExpirySnooze)
        .where(eq(hrExpirySnooze.id, saved.id))
    ).length,
    1
  );
  const otherAdminId = id();
  await db()
    .insert(hrMembership)
    .values({
      id: id(),
      companyId: f.ctx.companyId,
      userId: otherAdminId,
      role: 'admin',
      ...now(),
    });
  const otherAdmin = await getContext(otherAdminId, f.ctx.companyId);
  await assert.rejects(
    saveExpirySnooze(otherAdmin, input),
    /different request/i
  );
  await assert.rejects(
    restoreExpirySnooze(f.ctx, {
      id: saved.id,
      version: saved.version,
      reason: 'Wrong action',
      idempotencyKey: input.idempotencyKey,
    }),
    /different request/i
  );
  await assert.rejects(
    restoreExpirySnooze(otherAdmin, {
      id: saved.id,
      version: saved.version,
      reason: 'Other user',
      idempotencyKey: id(),
    }),
    /not found/i
  );
  await assert.rejects(
    restoreExpirySnooze(f.ctx, {
      id: saved.id,
      version: saved.version + 1,
      reason: 'Stale',
      idempotencyKey: id(),
    }),
    /changed/i
  );
  const restoreInput = {
    id: saved.id,
    version: saved.version,
    reason: 'Resolved',
    idempotencyKey: id(),
  };
  const restored = await restoreExpirySnooze(f.ctx, restoreInput);
  assert.equal(restored.version, saved.version + 1);
  assert.deepEqual(await restoreExpirySnooze(f.ctx, restoreInput), restored);
  assert.deepEqual(await saveExpirySnooze(f.ctx, input), saved);
  const previousKey = process.env.CONFIG_ENCRYPTION_KEY;
  process.env.CONFIG_ENCRYPTION_KEY =
    'different-isolated-encryption-key-for-test-only';
  try {
    await assert.rejects(saveExpirySnooze(f.ctx, input), /different request/i);
  } finally {
    if (previousKey === undefined) delete process.env.CONFIG_ENCRYPTION_KEY;
    else process.env.CONFIG_ENCRYPTION_KEY = previousKey;
  }
  await assert.rejects(
    restoreExpirySnooze(f.ctx, {
      id: saved.id,
      version: restored.version,
      reason: 'Again',
      idempotencyKey: id(),
    }),
    /changed/i
  );
  const logs = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, saved.id));
  assert.deepEqual(logs.map((x: any) => x.action).sort(), [
    'expiry.snooze',
    'expiry.snooze.restore',
  ]);
  const receipts = await db()
    .select()
    .from(hrOperationReceipt)
    .where(eq(hrOperationReceipt.companyId, f.ctx.companyId));
  assert.equal(receipts.length, 2);
  assert.ok(
    receipts.every(
      (entry: any) =>
        !JSON.stringify(entry).includes('Waiting for renewal') &&
        !JSON.stringify(entry).includes('Resolved')
    )
  );
  const savedReceipt = receipts.find(
    (entry: any) => entry.requestKey === input.idempotencyKey
  )!;
  await db()
    .update(hrOperationReceipt)
    .set({ resultJson: '{bad' })
    .where(eq(hrOperationReceipt.id, savedReceipt.id));
  await assert.rejects(
    saveExpirySnooze(f.ctx, input),
    /receipt is unavailable/i
  );
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, f.ctx.membershipId));
  await assert.rejects(saveExpirySnooze(f.ctx, input));
  await assert.rejects(restoreExpirySnooze(f.ctx, restoreInput));
});
test('internal snooze replay rechecks membership and receipt at its final boundary', async () => {
  for (const changed of ['membership', 'receipt'] as const) {
    const f = await fixture(0),
      appId = id(),
      due = singaporeToday();
    await db()
      .insert(hrApplication)
      .values({
        id: appId,
        companyId: f.ctx.companyId,
        personId: f.personId,
        employerName: 'Synthetic',
        status: 'ipa_approved',
        ipaExpiry: due,
        createdBy: f.ctx.userId,
        ...now(),
      });
    const input = {
      personId: f.personId,
      sourceType: 'application',
      sourceId: appId,
      deadlineKind: 'ipa',
      dueOn: due,
      version: 0,
      untilAt: Date.now() + 3600000,
      reason: 'Review',
      idempotencyKey: id(),
    };
    await saveExpirySnooze(f.ctx, input);
    const q = db() as any,
      original = q.batch;
    q.batch = async function (...args: any[]) {
      q.batch = original;
      if (changed === 'membership')
        await db()
          .update(hrMembership)
          .set({ active: false })
          .where(eq(hrMembership.id, f.ctx.membershipId));
      else
        await db()
          .update(hrOperationReceipt)
          .set({ resultJson: '{}' })
          .where(
            and(
              eq(hrOperationReceipt.companyId, f.ctx.companyId),
              eq(hrOperationReceipt.requestKey, input.idempotencyKey)
            )
          );
      return original.apply(this, args);
    };
    try {
      await assert.rejects(saveExpirySnooze(f.ctx, input));
    } finally {
      q.batch = original;
    }
  }
});
test('different snooze requests racing for the same version cannot both commit', async () => {
  const f = await fixture(0),
    appId = id(),
    due = singaporeToday();
  await db()
    .insert(hrApplication)
    .values({
      id: appId,
      companyId: f.ctx.companyId,
      personId: f.personId,
      employerName: 'Synthetic',
      status: 'ipa_approved',
      ipaExpiry: due,
      createdBy: f.ctx.userId,
      ...now(),
    });
  const data = {
    personId: f.personId,
    sourceType: 'application',
    sourceId: appId,
    deadlineKind: 'ipa',
    dueOn: due,
    version: 0,
    untilAt: Date.now() + 3600000,
    reason: 'Review',
  };
  const results = await Promise.allSettled([
    saveExpirySnooze(f.ctx, { ...data, idempotencyKey: id() }),
    saveExpirySnooze(f.ctx, { ...data, idempotencyKey: id() }),
  ]);
  assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(hrExpirySnooze)
        .where(eq(hrExpirySnooze.companyId, f.ctx.companyId))
    ).length,
    1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.companyId, f.ctx.companyId))
    ).length,
    1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAuditLog)
        .where(
          and(
            eq(hrAuditLog.companyId, f.ctx.companyId),
            eq(hrAuditLog.action, 'expiry.snooze')
          )
        )
    ).length,
    1
  );
});
test('internal expiry snooze rolls back when its source or membership changes before commit', async () => {
  for (const changed of [
    'source',
    'legacy_date',
    'related',
    'membership',
  ] as const) {
    const f = await fixture(0),
      appId = id(),
      due = singaporeToday();
    await db()
      .insert(hrApplication)
      .values({
        id: appId,
        companyId: f.ctx.companyId,
        personId: f.personId,
        employerName: 'Synthetic',
        status: 'ipa_approved',
        ipaExpiry: due,
        createdBy: f.ctx.userId,
        ...now(),
      });
    const input = {
      personId: f.personId,
      sourceType: 'application',
      sourceId: appId,
      deadlineKind: 'ipa',
      dueOn: due,
      version: 0,
      untilAt: Date.now() + 3600000,
      reason: 'Review',
      idempotencyKey: id(),
    };
    const q = db() as any,
      original = q.batch;
    q.batch = async function (...args: any[]) {
      q.batch = original;
      if (changed === 'source')
        await db()
          .update(hrApplication)
          .set({ version: 2 })
          .where(eq(hrApplication.id, appId));
      else if (changed === 'legacy_date')
        await db()
          .update(hrApplication)
          .set({ ipaExpiry: '2099-01-01' })
          .where(eq(hrApplication.id, appId));
      else if (changed === 'related')
        await db()
          .insert(hrRecord)
          .values({
            id: id(),
            companyId: f.ctx.companyId,
            personId: f.personId,
            kind: 'insurance',
            title: 'Synthetic related record',
            ...now(),
          });
      else
        await db()
          .update(hrMembership)
          .set({ active: false })
          .where(eq(hrMembership.id, f.ctx.membershipId));
      return original.apply(this, args);
    };
    try {
      await assert.rejects(saveExpirySnooze(f.ctx, input));
    } finally {
      q.batch = original;
    }
    assert.equal(
      (
        await db()
          .select()
          .from(hrExpirySnooze)
          .where(eq(hrExpirySnooze.sourceId, appId))
      ).length,
      0
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrAuditLog)
          .where(
            and(
              eq(hrAuditLog.companyId, f.ctx.companyId),
              eq(hrAuditLog.action, 'expiry.snooze')
            )
          )
      ).length,
      0
    );
  }
});
test('internal snooze list hides stale and expired sources and rechecks access', async () => {
  const f = await fixture(0),
    other = await fixture(0),
    due = singaporeToday();
  await db()
    .update(hrPerson)
    .set({ passportExpiry: due })
    .where(eq(hrPerson.id, f.personId));
  const saved = await saveExpirySnooze(f.ctx, {
    personId: f.personId,
    sourceType: 'person',
    sourceId: f.personId,
    deadlineKind: 'passport',
    dueOn: due,
    version: 0,
    untilAt: Date.now() + 3600000,
    reason: 'Synthetic review',
    idempotencyKey: id(),
  });
  assert.equal((await listExpirySnoozes(f.ctx)).items[0]?.id, saved.id);
  assert.deepEqual((await listExpirySnoozes(other.ctx)).items, []);
  const colleagueId = id();
  await db()
    .insert(hrMembership)
    .values({
      id: id(),
      companyId: f.ctx.companyId,
      userId: colleagueId,
      role: 'admin',
      ...now(),
    });
  assert.deepEqual(
    (await listExpirySnoozes(await getContext(colleagueId, f.ctx.companyId)))
      .items,
    []
  );
  await db()
    .update(hrPerson)
    .set({ passportExpiry: '2099-01-01' })
    .where(eq(hrPerson.id, f.personId));
  assert.deepEqual((await listExpirySnoozes(f.ctx)).items, []);
  await db()
    .update(hrPerson)
    .set({ passportExpiry: due })
    .where(eq(hrPerson.id, f.personId));
  const q = db() as any,
    original = q.batch;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    await db()
      .update(hrMembership)
      .set({ active: false })
      .where(eq(hrMembership.id, f.ctx.membershipId));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(listExpirySnoozes(f.ctx));
  } finally {
    q.batch = original;
  }
  await db()
    .update(hrMembership)
    .set({ active: true })
    .where(eq(hrMembership.id, f.ctx.membershipId));
  q.batch = async function (...args: any[]) {
    q.batch = original;
    await db()
      .update(hrPerson)
      .set({ passportExpiry: '2099-01-01' })
      .where(eq(hrPerson.id, f.personId));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(listExpirySnoozes(f.ctx));
  } finally {
    q.batch = original;
  }
  await db()
    .update(hrPerson)
    .set({ passportExpiry: due })
    .where(eq(hrPerson.id, f.personId));
  await db()
    .update(hrExpirySnooze)
    .set({ untilAt: Date.now() - 1 })
    .where(eq(hrExpirySnooze.id, saved.id));
  assert.deepEqual((await listExpirySnoozes(f.ctx)).items, []);
});
test('internal snooze pages advance past stale records without crossing owners', async () => {
  const f = await fixture(0),
    due = singaporeToday(),
    prefix = id();
  for (let n = 0; n < 55; n++) {
    const sourceId = `${prefix}-source-${n}`;
    await db()
      .insert(hrRecord)
      .values({
        id: sourceId,
        companyId: f.ctx.companyId,
        personId: f.personId,
        kind: 'insurance',
        title: 'Synthetic',
        endOn: n < 50 ? '2099-01-01' : due,
        ...now(),
      });
    await db()
      .insert(hrExpirySnooze)
      .values({
        id: `${prefix}-${String(n).padStart(3, '0')}`,
        companyId: f.ctx.companyId,
        userId: f.ctx.userId,
        personId: f.personId,
        sourceType: 'record',
        sourceId,
        deadlineKind: 'insurance',
        dueOn: due,
        untilAt: Date.now() + 3600000,
        reason: 'Synthetic',
        ...now(),
      });
  }
  const first = await listExpirySnoozes(f.ctx);
  assert.deepEqual(first.items, []);
  assert.ok(first.nextCursor);
  const second = await listExpirySnoozes(f.ctx, first.nextCursor!);
  assert.equal(second.items.length, 5);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set(second.items.map((item) => item.id)).size, 5);
  const colleagueId = id();
  await db()
    .insert(hrMembership)
    .values({
      id: id(),
      companyId: f.ctx.companyId,
      userId: colleagueId,
      role: 'admin',
      ...now(),
    });
  assert.deepEqual(
    (
      await listExpirySnoozes(
        await getContext(colleagueId, f.ctx.companyId),
        first.nextCursor!
      )
    ).items,
    []
  );
  await assert.rejects(listExpirySnoozes(f.ctx, ''));
});
test('internal snooze rejects legacy date changes for passport, record and document', async () => {
  for (const sourceType of ['person', 'record', 'document'] as const) {
    const f = await fixture(0),
      due = singaporeToday(),
      sourceId = sourceType === 'person' ? f.personId : id();
    if (sourceType === 'person')
      await db()
        .update(hrPerson)
        .set({ passportExpiry: due })
        .where(eq(hrPerson.id, sourceId));
    else if (sourceType === 'record')
      await db()
        .insert(hrRecord)
        .values({
          id: sourceId,
          companyId: f.ctx.companyId,
          personId: f.personId,
          kind: 'insurance',
          title: 'Synthetic',
          endOn: due,
          ...now(),
        });
    else
      await db()
        .insert(hrDocument)
        .values({
          id: sourceId,
          companyId: f.ctx.companyId,
          personId: f.personId,
          kind: 'insurance',
          filename: 'synthetic.pdf',
          mime: 'application/pdf',
          size: 1,
          sha256: 'synthetic',
          storageKey: id(),
          expiresOn: due,
          createdBy: f.ctx.userId,
          ...now(),
        });
    const key = id(),
      q = db() as any,
      original = q.batch;
    q.batch = async function (...args: any[]) {
      q.batch = original;
      if (sourceType === 'person')
        await db()
          .update(hrPerson)
          .set({ passportExpiry: '2099-01-01' })
          .where(eq(hrPerson.id, sourceId));
      else if (sourceType === 'record')
        await db()
          .update(hrRecord)
          .set({ endOn: '2099-01-01' })
          .where(eq(hrRecord.id, sourceId));
      else
        await db()
          .update(hrDocument)
          .set({ expiresOn: '2099-01-01' })
          .where(eq(hrDocument.id, sourceId));
      return original.apply(this, args);
    };
    try {
      await assert.rejects(
        saveExpirySnooze(f.ctx, {
          personId: f.personId,
          sourceType,
          sourceId,
          deadlineKind: sourceType === 'person' ? 'passport' : 'insurance',
          dueOn: due,
          version: 0,
          untilAt: Date.now() + 3600000,
          reason: 'Review',
          idempotencyKey: key,
        })
      );
    } finally {
      q.batch = original;
    }
    assert.equal(
      (
        await db()
          .select()
          .from(hrExpirySnooze)
          .where(eq(hrExpirySnooze.sourceId, sourceId))
      ).length,
      0
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrOperationReceipt)
          .where(
            and(
              eq(hrOperationReceipt.companyId, f.ctx.companyId),
              eq(hrOperationReceipt.requestKey, key)
            )
          )
      ).length,
      0
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrAuditLog)
          .where(
            and(
              eq(hrAuditLog.companyId, f.ctx.companyId),
              eq(hrAuditLog.action, 'expiry.snooze')
            )
          )
      ).length,
      0
    );
  }
});
test('internal snoozes can target passport, record and document deadlines separately', async () => {
  const f = await fixture(0),
    due = singaporeToday(),
    recordId = id(),
    docId = id();
  await db()
    .update(hrPerson)
    .set({ passportExpiry: due })
    .where(eq(hrPerson.id, f.personId));
  await db()
    .insert(hrRecord)
    .values({
      id: recordId,
      companyId: f.ctx.companyId,
      personId: f.personId,
      kind: 'insurance',
      title: 'Synthetic',
      endOn: due,
      detailsJson: '{bad',
      ...now(),
    });
  await db()
    .insert(hrDocument)
    .values({
      id: docId,
      companyId: f.ctx.companyId,
      personId: f.personId,
      kind: 'insurance',
      filename: 'synthetic.pdf',
      mime: 'application/pdf',
      size: 1,
      sha256: 'synthetic',
      storageKey: id(),
      expiresOn: due,
      createdBy: f.ctx.userId,
      ...now(),
    });
  for (const [sourceType, sourceId, deadlineKind] of [
    ['person', f.personId, 'passport'],
    ['record', recordId, 'insurance'],
    ['document', docId, 'insurance'],
  ] as const) {
    const saved = await saveExpirySnooze(f.ctx, {
      personId: f.personId,
      sourceType,
      sourceId,
      deadlineKind,
      dueOn: due,
      version: 0,
      untilAt: Date.now() + 3600000,
      reason: 'Synthetic review',
      idempotencyKey: id(),
    });
    const [stored] = await db()
      .select()
      .from(hrExpirySnooze)
      .where(eq(hrExpirySnooze.id, saved.id));
    assert.equal(stored.sourceId, sourceId);
  }
  assert.equal(
    (
      await db()
        .select()
        .from(hrExpirySnooze)
        .where(eq(hrExpirySnooze.companyId, f.ctx.companyId))
    ).length,
    3
  );
});
test('application issuance replaces an existing IPA inbox reminder with the permit reminder', async () => {
  const f = await fixture(0);
  const today = singaporeToday();
  const dateAfter = (days: number) => {
    const date = new Date(`${today}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  let application = await coreCommand(f.ctx, 'application.save', {
    personId: f.personId,
    employerName: 'Fictional company',
    origin: 'ipa',
    status: 'ipa_approved',
    ipaExpiry: dateAfter(10),
  });
  await refresh(f.ctx);
  const old = (await view(f.ctx)).items.find(
    (item) => item.kind === 'expiry' && item.sourceId === application.id
  );
  assert.equal(old?.data.status, 'ipa');
  application = await coreCommand(f.ctx, 'application.transition', {
    id: application.id,
    version: application.version,
    status: 'issued',
    occurredOn: today,
    permitExpiry: dateAfter(20),
  });
  // The old alert must no longer be visible even before the next refresh.
  assert.equal(
    (await view(f.ctx)).items.some((item) => item.id === old?.id),
    false
  );
  await refresh(f.ctx);
  const current = (await view(f.ctx)).items.filter(
    (item) => item.kind === 'expiry' && item.sourceId === application.id
  );
  assert.equal(current.length, 1);
  assert.equal(current[0].data.status, 'work_permit');
  assert.equal(current[0].data.date, dateAfter(20));
  assert.equal(
    (await view(f.finance)).items.some(
      (item) => item.sourceId === application.id
    ),
    false
  );
  const other = await fixture(0);
  assert.equal(
    (await view(other.ctx, { fresh: true })).items.some(
      (item) => item.sourceId === application.id
    ),
    false
  );
  let renewal = await coreCommand(f.ctx, 'application.save', {
    personId: f.personId,
    employerName: 'Fictional company',
    origin: 'ipa',
    type: 'renewal',
    status: 'ipa_approved',
    ipaExpiry: dateAfter(15),
  });
  await refresh(f.ctx);
  let expiry = (await view(f.ctx)).items.filter(
    (item) => item.kind === 'expiry'
  );
  assert.ok(
    expiry.some(
      (item) =>
        item.sourceId === application.id && item.data.status === 'work_permit'
    )
  );
  assert.ok(
    expiry.some(
      (item) => item.sourceId === renewal.id && item.data.status === 'ipa'
    )
  );
  renewal = await coreCommand(f.ctx, 'application.transition', {
    id: renewal.id,
    version: renewal.version,
    status: 'issued',
    occurredOn: today,
    permitExpiry: dateAfter(25),
  });
  await refresh(f.ctx);
  expiry = (await view(f.ctx)).items.filter((item) => item.kind === 'expiry');
  assert.deepEqual(
    expiry.map((item) => [item.sourceId, item.data.status, item.data.date]),
    [[renewal.id, 'work_permit', dateAfter(25)]]
  );
});
test('consent, encryption and verified ownership are required; secrets never returned', async () => {
  const f = await fixture();
  const v = await view(f.ctx);
  await assert.rejects(
    cmd(f.ctx, 'endpoint.save', {
      channel: 'email',
      address: 'worker@workpass.unit.test',
      consent: false,
    })
  );
  const key = process.env.CONFIG_ENCRYPTION_KEY;
  delete process.env.CONFIG_ENCRYPTION_KEY;
  await assert.rejects(
    cmd(f.ctx, 'endpoint.save', {
      channel: 'email',
      address: 'worker@workpass.unit.test',
      consent: true,
    })
  );
  process.env.CONFIG_ENCRYPTION_KEY = key;
  await cmd(f.ctx, 'endpoint.save', {
    channel: 'email',
    address: 'worker@workpass.unit.test',
    consent: true,
  });
  await assert.rejects(
    cmd(f.ctx, 'preferences', {
      version: 0,
      data: { ...v.preference, email: true },
    })
  );
  const [ep] = await db()
    .select()
    .from(endpoint)
    .where(eq(endpoint.companyId, f.ctx.companyId));
  assert.ok(ep.address.startsWith('enc:v1:'));
  const text = JSON.stringify(await view(f.ctx));
  assert.ok(!text.includes('worker@workpass.unit.test'));
  assert.ok(!text.includes('fake-token'));
  assert.ok(!text.includes('addressHash'));
});
test('email binding requires signed-in owner, exact token, TTL and cannot replay', async () => {
  const f = await fixture(),
    other = await fixture();
  await cmd(f.ctx, 'endpoint.save', {
    channel: 'email',
    address: 'worker@workpass.unit.test',
    consent: true,
  });
  const b = await cmd(f.ctx, 'binding.start', { channel: 'email' });
  const url = new URL(http.at(-1)!.body.text.match(/https:\/\/\S+/)[0]);
  const token = url.searchParams.get('notificationToken')!;
  assert.equal(token.length, 48);
  assert.ok(!(await row(binding, b.id as string)).tokenHash.includes(token));
  await assert.rejects(cmd(other.ctx, 'binding.confirm', { id: b.id, token }));
  await assert.rejects(
    cmd(f.ctx, 'binding.confirm', { id: b.id, token: 'wrong' })
  );
  await cmd(f.ctx, 'binding.confirm', { id: b.id, token });
  await assert.rejects(cmd(f.ctx, 'binding.confirm', { id: b.id, token }));
  assert.equal((await view(f.ctx)).endpoints[0].status, 'verified');
  const b2 = await cmd(f.ctx, 'binding.start', { channel: 'email' });
  await db()
    .update(binding)
    .set({ expiresAt: Date.now() - 1 })
    .where(eq(binding.id, b2.id as string));
  await assert.rejects(cmd(f.ctx, 'binding.confirm', { id: b2.id, token }));
});
test('WhatsApp binding is two-phase, exact sender only; signed receipts cannot regress', async () => {
  const f = await fixture();
  await cmd(f.ctx, 'endpoint.save', {
    channel: 'whatsapp',
    address: '+6591234567',
    consent: true,
  });
  const b = await cmd(f.ctx, 'binding.start', { channel: 'whatsapp' });
  await assert.rejects(cmd(f.ctx, 'binding.confirm', { id: b.id }));
  await receive('6599999999', b.message as string);
  assert.equal((await row(binding, b.id as string)).status, 'pending');
  await receive('6591234567', b.message as string);
  assert.equal((await row(binding, b.id as string)).status, 'received');
  assert.equal((await view(f.ctx)).endpoints[0].status, 'pending');
  await cmd(f.ctx, 'binding.confirm', { id: b.id });
  await receive('6591234567', b.message as string);
  assert.equal((await row(binding, b.id as string)).status, 'confirmed');
  const raw = new TextEncoder().encode(
    '{"object":"whatsapp_business_account"}'
  );
  const sig =
    'sha256=' +
    createHmac('sha256', process.env.WHATSAPP_APP_SECRET!)
      .update(raw)
      .digest('hex');
  assert.equal(verifyNotificationSignature(raw, sig), true);
  assert.equal(
    verifyNotificationSignature(new TextEncoder().encode('changed'), sig),
    false
  );
  assert.equal(verifyNotificationSignature(raw, null), false);
  const d = await cmd(f.ctx, 'test', { channel: 'whatsapp' });
  const r = await row(delivery, d.id as string);
  assert.equal(r.status, 'accepted');
  await receipt(r.providerId, 'delivered');
  await receipt(r.providerId, 'sent');
  await receipt(r.providerId, 'failed');
  assert.equal((await row(delivery, r.id)).status, 'delivered');
});
test('one WhatsApp number cannot be verified by a different account', async () => {
  const f = await fixture(),
    g = await fixture();
  await whatsapp(f.ctx);
  await cmd(g.ctx, 'endpoint.save', {
    channel: 'whatsapp',
    address: '6591234567',
    consent: true,
  });
  const b = await cmd(g.ctx, 'binding.start', { channel: 'whatsapp' });
  await receive('6591234567', b.message as string);
  await assert.rejects(cmd(g.ctx, 'binding.confirm', { id: b.id }));
  await receive('6591234567', 'STOP');
  await cmd(g.ctx, 'binding.confirm', { id: b.id }).then(
    () => assert.fail('STOP invalidates binding'),
    () => {}
  );
});
test('test mode whitelist blocks all HTTP for unlisted recipient', async () => {
  const f = await fixture();
  await cmd(f.ctx, 'endpoint.save', {
    channel: 'email',
    address: 'unlisted@workpass.unit.test',
    consent: true,
  });
  const before = http.length;
  await assert.rejects(cmd(f.ctx, 'binding.start', { channel: 'email' }));
  assert.equal(http.length, before);
});
test('preferences version conflict prevents stale overwrite', async () => {
  const f = await fixture();
  const v = await view(f.ctx);
  await cmd(f.ctx, 'preferences', { version: 0, data: v.preference });
  await assert.rejects(
    cmd(f.ctx, 'preferences', {
      version: 0,
      data: { ...v.preference, important: false },
    })
  );
  assert.equal((await view(f.ctx)).preference.important, true);
});
test('daily aggregation and concurrent dispatch issue one provider request', async () => {
  const f = await fixture(3);
  await email(f.ctx);
  await enabled(f.ctx);
  await refresh(f.ctx);
  await refresh(f.ctx);
  const before = http.length;
  await Promise.all([dispatch(f.ctx), dispatch(f.ctx)]);
  const rows = await db()
    .select()
    .from(delivery)
    .where(eq(delivery.companyId, f.ctx.companyId));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'accepted');
  assert.equal(rows[0].attempts, 1);
  assert.equal(http.length, before + 1);
  assert.ok(http.at(-1)!.body.text.includes('Fictional company'));
  assert.ok(!http.at(-1)!.body.text.includes('Visible Worker'));
});
test('pause and resolved business state cancel queued delivery before HTTP', async () => {
  for (const pause of [true, false]) {
    const f = await fixture();
    await email(f.ctx);
    await enabled(f.ctx);
    await refresh(f.ctx);
    if (pause) await cmd(f.ctx, 'endpoint.pause', { channel: 'email' });
    else
      await db()
        .update(hrTask)
        .set({ status: 'done' })
        .where(eq(hrTask.id, f.tasks[0]));
    const before = http.length;
    await dispatch(f.ctx);
    assert.equal(http.length, before);
    const [r] = await db()
      .select()
      .from(delivery)
      .where(eq(delivery.companyId, f.ctx.companyId));
    assert.equal(r.status, 'cancelled');
  }
});
test('queued daily delivery follows changed tasks before it is sent', async () => {
  const f = await fixture();
  await email(f.ctx);
  await enabled(f.ctx);
  await refresh(f.ctx);
  const [old] = await db()
    .select()
    .from(delivery)
    .where(eq(delivery.companyId, f.ctx.companyId));
  const backoff = Date.now() + 600000;
  await db()
    .update(delivery)
    .set({ nextAttemptAt: backoff, attempts: 1, reason: 'rateLimited' })
    .where(eq(delivery.id, old.id));
  await db()
    .update(hrTask)
    .set({ status: 'done' })
    .where(eq(hrTask.id, f.tasks[0]));
  await db()
    .insert(hrTask)
    .values({
      id: id(),
      companyId: f.ctx.companyId,
      personId: f.personId,
      title: 'New synthetic task',
      dueOn: singaporeToday(),
      assigneeUserId: f.ctx.userId,
      ...now(),
    });
  await refresh(f.ctx);
  const [updated] = await db()
    .select()
    .from(delivery)
    .where(eq(delivery.companyId, f.ctx.companyId));
  assert.notEqual(updated.dataJson, old.dataJson);
  assert.equal(updated.nextAttemptAt, backoff);
  assert.equal(updated.attempts, 1);
  assert.equal(updated.reason, 'rateLimited');
  await db()
    .update(delivery)
    .set({ nextAttemptAt: Date.now() - 1 })
    .where(eq(delivery.id, old.id));
  const before = http.length;
  await dispatch(f.ctx);
  assert.equal(http.length, before + 1);
  assert.equal((await row(delivery, old.id)).status, 'accepted');
});
test('same-day restored task can requeue a cancelled delivery but not resend an accepted one', async () => {
  const f = await fixture();
  await email(f.ctx);
  await enabled(f.ctx);
  await refresh(f.ctx);
  await db()
    .update(hrTask)
    .set({ status: 'done' })
    .where(eq(hrTask.id, f.tasks[0]));
  const before = http.length;
  await dispatch(f.ctx);
  const [cancelled] = await db()
    .select()
    .from(delivery)
    .where(eq(delivery.companyId, f.ctx.companyId));
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.reason, 'resolved');
  await db()
    .update(hrTask)
    .set({ status: 'todo' })
    .where(eq(hrTask.id, f.tasks[0]));
  await Promise.all([refresh(f.ctx), refresh(f.ctx)]);
  await Promise.all([dispatch(f.ctx), dispatch(f.ctx)]);
  assert.equal(http.length, before + 1);
  const [sent] = await db()
    .select()
    .from(delivery)
    .where(eq(delivery.companyId, f.ctx.companyId));
  assert.equal(sent.status, 'accepted');
  await refresh(f.ctx);
  await dispatch(f.ctx);
  assert.equal(http.length, before + 1);
});
test('revoked membership version invalidates previously queued events even after restore', async () => {
  const f = await fixture();
  await email(f.ctx);
  await enabled(f.ctx);
  await refresh(f.ctx);
  await db()
    .update(hrMembership)
    .set({ version: 3 })
    .where(eq(hrMembership.id, f.ctx.membershipId));
  const before = http.length;
  await dispatch(f.ctx);
  assert.equal(http.length, before);
  const [r] = await db()
    .select()
    .from(delivery)
    .where(eq(delivery.companyId, f.ctx.companyId));
  assert.equal(r.status, 'cancelled');
});
test('network timeout remains unknown and is never automatically resent', async () => {
  const f = await fixture();
  await email(f.ctx);
  outcome = 'throw';
  const before = http.length;
  const result = await cmd(f.ctx, 'test', { channel: 'email' });
  assert.equal((await row(delivery, result.id as string)).status, 'unknown');
  await dispatch(f.ctx);
  assert.equal(http.length, before + 1);
  outcome = 'ok';
});
test('definitive WhatsApp failure queues consented email fallback exactly once', async () => {
  const f = await fixture();
  await email(f.ctx);
  await whatsapp(f.ctx);
  await enabled(f.ctx, { email: false, whatsapp: true, fallbackEmail: true });
  await refresh(f.ctx);
  outcome = 'reject';
  await dispatch(f.ctx);
  outcome = 'ok';
  await dispatch(f.ctx);
  await dispatch(f.ctx);
  const rs = await db()
    .select()
    .from(delivery)
    .where(eq(delivery.companyId, f.ctx.companyId));
  assert.equal(rs.length, 2);
  assert.equal(rs.find((x: any) => x.channel === 'email')!.status, 'accepted');
  assert.equal(rs.find((x: any) => x.channel === 'whatsapp')!.status, 'failed');
});
test('Cloudflare provider preserves recipient arrays and does not invent email as message ID', async () => {
  const provider = new CloudflareEmailProvider({
    apiToken: 'fake',
    accountId: 'fake',
    defaultFrom: 'sender@unit.test',
  });
  const result = await provider.sendEmail({
    to: ['a@unit.test', 'b@unit.test'],
    subject: 'test',
    text: 'test',
  });
  assert.equal(result.success, true);
  assert.equal(result.deliveries?.length, 2);
  assert.equal(result.messageId, undefined);
  assert.deepEqual(http.at(-1)!.body.to, ['a@unit.test', 'b@unit.test']);
  const save = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({
      success: true,
      result: { permanent_bounces: ['a@unit.test'] },
    });
  try {
    const failed = await provider.sendEmail({
      to: 'a@unit.test',
      subject: 'test',
      text: 'test',
    });
    assert.equal(failed.success, false);
    assert.equal(failed.deliveries?.[0].status, 'bounced');
  } finally {
    globalThis.fetch = save;
  }
});

test('signed webhook enforces WABA / phone identity, verifies handshake and ignores forged bodies', async () => {
  const f = await fixture();
  await cmd(f.ctx, 'endpoint.save', {
    channel: 'whatsapp',
    address: '6591234567',
    consent: true,
  });
  const b = await cmd(f.ctx, 'binding.start', { channel: 'whatsapp' });
  const { Route } = await import('../src/routes/api/hr/notifications-webhook');
  const h = (Route.options as any).server.handlers;
  const handshake = (token: string) =>
    h.GET({
      request: new Request(
        'https://workpass.unit.test/api/hr/notifications-webhook?hub.mode=subscribe&hub.challenge=123&hub.verify_token=' +
          encodeURIComponent(token)
      ),
    });
  assert.equal((await handshake('fake-verify-secret')).status, 200);
  assert.equal(await (await handshake('fake-verify-secret')).text(), '123');
  assert.equal(
    (await handshake('é'.repeat('fake-verify-secret'.length))).status,
    403
  );
  const payload = (account = 'test-waba', phone = 'test-phone') => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: account,
        changes: [
          {
            value: {
              metadata: { phone_number_id: phone },
              messages: [
                { type: 'text', from: '6591234567', text: { body: b.message } },
              ],
            },
          },
        ],
      },
    ],
  });
  const post = async (body: any, signed = true) => {
    const raw = JSON.stringify(body);
    const signature =
      'sha256=' +
      createHmac('sha256', 'fake-app-secret').update(raw).digest('hex');
    return h.POST({
      request: new Request(
        'https://workpass.unit.test/api/hr/notifications-webhook',
        {
          method: 'POST',
          headers: signed ? { 'x-hub-signature-256': signature } : {},
          body: raw,
        }
      ),
    });
  };
  assert.equal((await post(payload(), false)).status, 403);
  assert.equal((await post(payload('foreign'))).status, 200);
  assert.equal((await row(binding, b.id)).status, 'pending');
  await post(payload('test-waba', 'foreign'));
  assert.equal((await row(binding, b.id)).status, 'pending');
  await post(payload());
  assert.equal((await row(binding, b.id)).status, 'received');
  await post(payload());
  assert.equal((await row(binding, b.id)).status, 'received');
});
test('authenticated API blocks anonymous, cross-site and forged-account mutations', async () => {
  const f = await fixture();
  const { user, session } = await import('../src/config/db/schema');
  await db()
    .insert(user)
    .values({
      id: f.ctx.userId,
      name: 'QA Notification API',
      email: f.ctx.userId + '@unit.test',
    });
  const { getAuth } = await import('../src/core/auth');
  const auth = await getAuth();
  const cookieName = (await auth.$context).authCookies.sessionToken.name;
  const token = 'notification-session-' + id();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.ctx.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const signature = createHmac('sha256', 'isolated-notifications-secret')
    .update(token)
    .digest('base64');
  const cookie = cookieName + '=' + encodeURIComponent(token + '.' + signature);
  const { Route } = await import('../src/routes/api/hr/notifications');
  const h = (Route.options as any).server.handlers;
  const post = (
    body: any,
    extra: Record<string, string> = {},
    authenticated = true
  ) =>
    h.POST({
      request: new Request('http://localhost:3000/api/hr/notifications', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(authenticated ? { cookie } : {}),
          ...extra,
        },
        body: JSON.stringify(body),
      }),
    });
  const body = { companyId: f.ctx.companyId, action: 'refresh', data: {} };
  assert.equal((await post(body, {}, false)).status, 401);
  assert.equal(
    (await post(body, { origin: 'https://attacker.invalid' })).status,
    403
  );
  assert.equal(
    (await post(body, { 'sec-fetch-site': 'cross-site' })).status,
    403
  );
  assert.equal((await post({ ...body, userId: 'forged' })).status, 400);
  assert.equal(
    (await post(body, { 'content-type': 'text/plain' })).status,
    415
  );
  const response = await post(body);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const foreign = await fixture();
  assert.notEqual(
    (await post({ ...body, companyId: foreign.ctx.companyId })).status,
    200
  );
  const get = await h.GET({
    request: new Request(
      'http://localhost:3000/api/hr/notifications?companyId=' + f.ctx.companyId,
      { headers: { cookie } }
    ),
  });
  assert.equal(get.status, 200);
  assert.equal((await get.json()).data.items.length, 1);
});
test('quiet hours defer normal delivery, 429 retries are capped, rule withdrawal cancels', async () => {
  const f = await fixture();
  await email(f.ctx);
  await enabled(f.ctx);
  const v = await view(f.ctx);
  await cmd(f.ctx, 'preferences', {
    version: v.preferenceVersion,
    data: { ...v.preference, quietStart: '00:00', quietEnd: '23:59' },
  });
  await refresh(f.ctx);
  const before = http.length;
  await dispatch(f.ctx);
  assert.equal(http.length, before);
  const v2 = await view(f.ctx);
  await cmd(f.ctx, 'preferences', {
    version: v2.preferenceVersion,
    data: { ...v2.preference, quietEnd: '00:00' },
  });
  outcome = 'rate';
  for (let i = 0; i < 3; i++) {
    await db()
      .update(delivery)
      .set({ nextAttemptAt: 0 })
      .where(eq(delivery.companyId, f.ctx.companyId));
    await dispatch(f.ctx);
  }
  const [r] = await db()
    .select()
    .from(delivery)
    .where(eq(delivery.companyId, f.ctx.companyId));
  assert.equal(r.attempts, 3);
  assert.equal(r.status, 'failed');
  outcome = 'ok';
  const g = await fixture();
  await email(g.ctx);
  await enabled(g.ctx);
  await refresh(g.ctx);
  const gv = await view(g.ctx);
  await cmd(g.ctx, 'rule', {
    kind: 'task',
    version: gv.rules.find((x) => x.kind === 'task')!.version,
    data: { enabled: true, importantDays: 7, digestHour: 0, recipients: [] },
  });
  const count = http.length;
  await dispatch(g.ctx);
  assert.equal(http.length, count);
});
test('asynchronous WhatsApp failure queues one email fallback; repeated receipt is harmless', async () => {
  const f = await fixture();
  await email(f.ctx);
  await whatsapp(f.ctx);
  await enabled(f.ctx, { email: false, whatsapp: true, fallbackEmail: true });
  await refresh(f.ctx);
  await dispatch(f.ctx);
  const [r] = await db()
    .select()
    .from(delivery)
    .where(
      and(
        eq(delivery.companyId, f.ctx.companyId),
        eq(delivery.channel, 'whatsapp')
      )
    );
  await receipt(r.providerId!, 'failed');
  await receipt(r.providerId!, 'failed');
  await dispatch(f.ctx);
  const rs = await db()
    .select()
    .from(delivery)
    .where(eq(delivery.companyId, f.ctx.companyId));
  assert.equal(rs.length, 2);
  assert.equal(rs.find((x: any) => x.channel === 'email')!.status, 'accepted');
});

// Complete notification action matrix: intentionally separate from the business-record matrix.
const { NOTIFICATION_AGENT_ACTIONS } =
  await import('../src/config/hr/notification-agent-actions');
const { agentSnapshot, prepareAgentAction, confirmAgentAction } =
  await import('../src/server/hr/agent-tools');
const { createConversation, cancelProposal, conversationView } =
  await import('../src/server/hr/agent-store');
const {
  queryAgentNotifications,
  queryAgentNotificationSettings,
  queryAgentNotificationDeliveries,
} = await import('../src/server/hr/agent-notifications');
const { hrAgentProposal } = await import('../src/config/db/hr-agent-schema');
const { toolsFor, runAgentTurn } = await import('../src/server/hr/agent');
const { hrPayroll } = await import('../src/config/db/hr-operations-schema');
const executedNotificationActions = new Set<string>();
async function prepareNotification(ctx: any, action: string, data: any) {
  const chat = await createConversation(ctx, 'QA notification action');
  return (
    await prepareAgentAction(
      ctx,
      chat.id,
      await agentSnapshot(ctx),
      { action, data },
      'zh'
    )
  ).proposal;
}
async function notificationTables() {
  const { hrNotificationPreference: p, hrNotificationRule: r } =
    await import('../src/config/db/hr-notification-schema');
  const result = [];
  for (const table of [notice, p, r, endpoint, binding, delivery])
    result.push(await db().select().from(table));
  return result;
}

test('agent notification queries are fresh, paginated, strictly read-only and never disclose credentials or binding tokens', async () => {
  const f = await fixture(27);
  const before = await notificationTables(),
    calls = http.length;
  let q = await queryAgentNotifications(f.ctx, { filter: 'unread', page: 1 });
  assert.equal(q.total, 27);
  assert.equal(q.items.length, 20);
  assert.equal(
    (await queryAgentNotifications(f.ctx, { page: 2 })).items.length,
    7
  );
  assert.equal(
    (await queryAgentNotifications(f.ctx, { kind: 'payroll' })).total,
    0
  );
  const s = await queryAgentNotificationSettings(f.ctx, {});
  assert.equal(s.bindings.length, 0);
  assert.equal(s.canManageCompanyRules, true);
  const foremanSettings = await queryAgentNotificationSettings(f.foreman, {});
  assert.equal(foremanSettings.canManageOwnPreferences, true);
  assert.equal(foremanSettings.canManageOwnReceiver, true);
  assert.equal(foremanSettings.canManageOwnBinding, true);
  assert.equal(foremanSettings.canManageCompanyRules, false);
  assert.ok(!('canManage' in foremanSettings));
  assert.ok(!('rules' in foremanSettings));
  assert.equal((await queryAgentNotificationDeliveries(f.ctx, {})).total, 0);
  assert.deepEqual(await notificationTables(), before);
  assert.equal(http.length, calls);
  assert.equal((await queryAgentNotifications(f.foreman, {})).total, 0);
  assert.ok(!JSON.stringify(s).includes('fake-token'));
  assert.ok(!JSON.stringify(s).includes('addressHash'));
  await assert.rejects(
    queryAgentNotificationSettings(f.ctx, { userId: f.foreman.userId })
  );
  await assert.rejects(
    queryAgentNotificationDeliveries(f.ctx, { companyId: 'foreign' })
  );
  await cmd(f.ctx, 'endpoint.save', {
    channel: 'whatsapp',
    address: '6591234567',
    consent: true,
  });
  const b = await cmd(f.ctx, 'binding.start', { channel: 'whatsapp' });
  const settings = JSON.stringify(
    await queryAgentNotificationSettings(f.ctx, {})
  );
  assert.ok(!settings.includes((b.message as string).slice(5)));
  assert.ok(!settings.includes('wa.me'));
  assert.ok(!settings.includes('6591234567'));
  assert.ok(settings.includes(b.id));
});

test('all five roles: every notification action requires immutable confirmation, own scope, and executes only once', async () => {
  for (const role of ['admin', 'hr', 'caseworker', 'finance', 'foreman']) {
    const f = await fixture();
    let ctx = f.ctx;
    if (role === 'foreman') ctx = f.foreman;
    else if (role === 'finance') ctx = f.finance;
    else if (role !== 'admin') {
      const uid = id();
      await db()
        .insert(hrMembership)
        .values({
          id: id(),
          companyId: f.ctx.companyId,
          userId: uid,
          role,
          ...now(),
        });
      ctx = await getContext(uid, f.ctx.companyId);
    }
    const run = async (action: string, data: any) => {
      const before = await notificationTables(),
        calls = http.length;
      const p = await prepareNotification(ctx, action, data);
      assert.equal(p.status, 'pending');
      assert.deepEqual(
        await notificationTables(),
        before,
        role + ': preparation must not mutate'
      );
      assert.equal(http.length, calls);
      await assert.rejects(
        confirmAgentAction((await fixture()).ctx, p.id, 1, 'zh')
      ); // foreign owner/company cannot confirm
      const done = await confirmAgentAction(ctx, p.id, 1, 'zh');
      assert.equal(
        done.status,
        'completed',
        role + ':' + action + ':' + done.error
      );
      assert.equal(done.result?.reference?.type, 'notifications');
      const after = await notificationTables(),
        sent = http.length;
      const replay = await confirmAgentAction(ctx, p.id, 1, 'zh');
      assert.equal(replay.status, 'completed');
      assert.deepEqual(await notificationTables(), after);
      assert.equal(http.length, sent);
      executedNotificationActions.add(action);
      return done;
    };
    // Avoid fixture() during confirmation preflight: it only pauses WhatsApp; email/prefs unaffected.
    await run('notification.preferences', {
      changes: { digest: false, quietStart: '22:00', quietEnd: '07:00' },
    });
    if (role === 'admin')
      await run('notification.rule', {
        kind: 'task',
        changes: { recipients: [ctx.userId], digestHour: 10 },
      });
    else
      await assert.rejects(
        prepareNotification(ctx, 'notification.rule', {
          kind: 'task',
          changes: { enabled: false },
        })
      );
    await run('notification.endpoint.save', {
      channel: 'email',
      address: 'worker@workpass.unit.test',
      consent: true,
    });
    const epProposal = await prepareNotification(
      ctx,
      'notification.endpoint.save',
      { channel: 'email', address: 'other@workpass.unit.test', consent: true }
    );
    assert.ok(
      !(await row(hrAgentProposal, epProposal.id)).dataJson.includes(
        'other@workpass.unit.test'
      )
    );
    await cancelProposal(ctx, epProposal.id, 1);
    const started = await run('notification.binding.start', {
      channel: 'email',
    });
    const mail = http.at(-1)!.body.text;
    const url = new URL(mail.match(/https:\/\/\S+/)[0]);
    const bid = url.searchParams.get('notificationBinding')!,
      token = url.searchParams.get('notificationToken')!;
    await assert.rejects(
      prepareNotification(ctx, 'notification.binding.confirm', { id: bid }),
      /emailWebsiteOnly/
    );
    await cmd(ctx, 'binding.confirm', { id: bid, token });
    await run('notification.test', { channel: 'email' });
    await run('notification.endpoint.pause', { channel: 'email' });
    await cmd(ctx, 'endpoint.save', {
      channel: 'whatsapp',
      address: '6591234567',
      consent: true,
    });
    // WhatsApp preparation itself is read-only; final signed-in confirmation still follows the sender message.
    const w = await prepareNotification(ctx, 'notification.binding.start', {
      channel: 'whatsapp',
    });
    const wDone = await confirmAgentAction(ctx, w.id, 1, 'zh');
    assert.equal(wDone.status, 'completed', wDone.error);
    const link = wDone.result?.notificationBinding;
    assert.ok(link?.url.startsWith('https://wa.me/'));
    assert.ok(
      !(await row(hrAgentProposal, w.id)).resultJson.includes(
        link!.message.slice(5)
      )
    );
    const readSettings = JSON.stringify(
      await queryAgentNotificationSettings(ctx, {})
    );
    assert.ok(!readSettings.includes(link!.message.slice(5)));
    await receive('6591234567', link!.message);
    // No unrelated fixture creation between preparing/confirming the WhatsApp action.
    const confirm = await prepareNotification(
      ctx,
      'notification.binding.confirm',
      { id: link!.id }
    );
    const verified = await confirmAgentAction(ctx, confirm.id, 1, 'zh');
    assert.equal(verified.status, 'completed', verified.error);
    executedNotificationActions.add('notification.binding.confirm');
    await cmd(ctx, 'endpoint.pause', { channel: 'whatsapp' });
    if (role === 'foreman')
      await db()
        .insert(hrTimesheet)
        .values({
          id: id(),
          companyId: ctx.companyId,
          personId: f.personId,
          siteId: f.siteId,
          date: singaporeToday(),
          normalMinutes: 480,
          createdBy: ctx.userId,
          ...now(),
        });
    if (role === 'finance')
      await db()
        .insert(hrPayroll)
        .values({
          id: id(),
          companyId: ctx.companyId,
          personId: f.personId,
          period: '2026-10',
          grossCents: 100000,
          status: 'approved',
          createdBy: ctx.userId,
          ...now(),
        });
    if (role !== 'foreman' && role !== 'finance')
      await db()
        .update(hrTask)
        .set({ assigneeUserId: ctx.userId })
        .where(eq(hrTask.id, f.tasks[0]));
    await refresh(ctx);
    const reminders = await queryAgentNotifications(ctx, {});
    assert.ok(reminders.items.length > 0, role);
    await run('notification.read', { id: reminders.items[0].id });
    await run('notification.acknowledge', { id: reminders.items[0].id });
  }
  assert.deepEqual(
    [...executedNotificationActions].sort(),
    Object.keys(NOTIFICATION_AGENT_ACTIONS).sort(),
    'Every new notification action needs confirmed execution coverage'
  );
});

test('cancelled, expired, stale and tampered notification cards cannot change settings or rebind', async () => {
  const f = await fixture();
  const data = { changes: { digest: false } };
  const p = await prepareNotification(f.ctx, 'notification.preferences', data);
  await cancelProposal(f.ctx, p.id, 1);
  await assert.rejects(confirmAgentAction(f.ctx, p.id, 1, 'zh'));
  const expired = await prepareNotification(
    f.ctx,
    'notification.preferences',
    data
  );
  await db()
    .update(hrAgentProposal)
    .set({ expiresAt: Date.now() - 1 })
    .where(eq(hrAgentProposal.id, expired.id));
  await assert.rejects(confirmAgentAction(f.ctx, expired.id, 1, 'zh'));
  const stale = await prepareNotification(
    f.ctx,
    'notification.preferences',
    data
  );
  const v = await view(f.ctx);
  await cmd(f.ctx, 'preferences', {
    version: v.preferenceVersion,
    data: { ...v.preference, quietStart: '21:00' },
  });
  const failed = await confirmAgentAction(f.ctx, stale.id, 1, 'zh');
  assert.equal(failed.status, 'failed');
  assert.equal((await view(f.ctx)).preference.digest, true);
  for (const reserved of [
    'userId',
    'companyId',
    'version',
    '__notificationGuard',
    'permissionKey',
  ])
    await assert.rejects(
      prepareNotification(f.ctx, 'notification.endpoint.pause', {
        channel: 'email',
        [reserved]: 'forged',
      })
    );
  const bindingCard = await prepareNotification(
    f.ctx,
    'notification.endpoint.save',
    { channel: 'email', address: 'worker@workpass.unit.test', consent: true }
  );
  await cmd(f.ctx, 'endpoint.save', {
    channel: 'email',
    address: 'changed@workpass.unit.test',
    consent: true,
  });
  const before = await notificationTables();
  assert.equal(
    (await confirmAgentAction(f.ctx, bindingCard.id, 1, 'zh')).status,
    'failed'
  );
  assert.deepEqual(await notificationTables(), before);
});

test('agent sends exactly its approved test, not existing unrelated queued notifications', async () => {
  const f = await fixture();
  await email(f.ctx);
  await enabled(f.ctx);
  await refresh(f.ctx);
  const before = http.length;
  const p = await prepareNotification(f.ctx, 'notification.test', {
    channel: 'email',
  });
  assert.equal(http.length, before);
  const result = await confirmAgentAction(f.ctx, p.id, 1, 'en');
  assert.equal(result.status, 'completed', result.error);
  assert.equal(http.length, before + 1);
  const pending = await db()
    .select()
    .from(delivery)
    .where(
      and(eq(delivery.companyId, f.ctx.companyId), eq(delivery.kind, 'task'))
    );
  assert.equal(pending[0].status, 'queued');
  const history = await queryAgentNotificationDeliveries(f.ctx, {
    channel: 'email',
    status: 'accepted',
  });
  assert.equal(history.total, 1);
  assert.equal(
    (await queryAgentNotificationDeliveries(f.foreman, {})).total,
    0
  );
});

test('unconfigured channel and unverified or unconsented addresses cannot prepare an agent send', async () => {
  const f = await fixture();
  await assert.rejects(
    prepareNotification(f.ctx, 'notification.endpoint.save', {
      channel: 'email',
      address: 'worker@workpass.unit.test',
      consent: false,
    })
  );
  await assert.rejects(
    prepareNotification(f.ctx, 'notification.preferences', {
      changes: { email: true },
    })
  );
  await assert.rejects(
    prepareNotification(f.ctx, 'notification.test', { channel: 'email' })
  );
  await cmd(f.ctx, 'endpoint.save', {
    channel: 'email',
    address: 'worker@workpass.unit.test',
    consent: true,
  });
  process.env.NOTIFY_SEND_MODE = 'disabled';
  const before = http.length;
  await assert.rejects(
    prepareNotification(f.ctx, 'notification.binding.start', {
      channel: 'email',
    })
  );
  await assert.rejects(
    prepareNotification(f.ctx, 'notification.test', { channel: 'email' })
  );
  assert.equal(http.length, before);
});

test('model tool loop queries notifications without a confirmation and cannot execute a mutation or obtain binding nonce', async () => {
  const f = await fixture(25);
  process.env.HR_AGENT_PROVIDER = 'deepseek';
  process.env.DEEPSEEK_API_KEY = 'fake-test-model';
  const tools = toolsFor(f.ctx);
  for (const name of [
    'query_notifications',
    'get_notification_settings',
    'query_notification_deliveries',
  ])
    assert.ok(tools.some((x) => x.function.name === name));
  assert.ok(
    !tools.some((x) =>
      /confirm|execute|notification\.test/.test(x.function.name)
    )
  );
  const chat = await createConversation(f.ctx, 'QA read notification tools');
  const before = await notificationTables();
  let turn = 0;
  const result = await runAgentTurn(
    f.ctx,
    {
      conversationId: chat.id,
      version: chat.version,
      requestKey: id(),
      message: '查看我的提醒、绑定进度和发送记录',
    },
    'zh',
    {
      complete: async (_c, messages) => {
        if (turn++ === 0)
          return {
            role: 'assistant',
            content: null,
            tool_calls: [
              'query_notifications',
              'get_notification_settings',
              'query_notification_deliveries',
              'notification.test',
              'confirm_action',
            ].map((name, i) => ({
              id: 'query-' + i,
              type: 'function',
              function: { name, arguments: '{}' },
            })),
          };
        const replies = messages.filter((m) => m.role === 'tool');
        assert.equal(replies.length, 5);
        for (const r of replies.slice(3))
          assert.ok(JSON.parse(r.content as string).error);
        assert.ok(!JSON.stringify(replies).includes('fake-app-secret'));
        return {
          role: 'assistant',
          content: '已查询，仅查看，没有更改设置或发送消息。',
        };
      },
    }
  );
  assert.equal(result.proposals.length, 0);
  const links = result.messages.at(-1)!.references!;
  assert.equal(links.length, 10);
  for (const target of ['channels', 'history'])
    assert.ok(
      links.some((link) => link.type === 'notifications' && link.id === target),
      'Many reminder sources must not hide the notification navigation: ' +
        target
    );
  assert.equal(result.messages.at(-1)!.toolRuns!.filter((x) => x.ok).length, 3);
  assert.deepEqual(await notificationTables(), before);
  const chat2 = await createConversation(
    f.ctx,
    'QA immutable notification proposal'
  );
  let step = 0;
  const prepared = await runAgentTurn(
    f.ctx,
    {
      conversationId: chat2.id,
      version: chat2.version,
      requestKey: id(),
      message: '把每日摘要关掉',
    },
    'zh',
    {
      complete: async () =>
        step++ === 0
          ? {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'prepare-pref',
                  type: 'function',
                  function: {
                    name: 'prepare_action',
                    arguments: JSON.stringify({
                      action: 'notification.preferences',
                      data: { changes: { digest: false } },
                    }),
                  },
                },
              ],
            }
          : { role: 'assistant', content: '已经关闭。' },
    }
  );
  assert.equal(prepared.proposals.length, 1);
  assert.equal(prepared.proposals[0].status, 'pending');
  assert.ok(!prepared.messages.at(-1)!.text.includes('已经关闭'));
  assert.equal((await view(f.ctx)).preference.digest, true);
});

test('changed receiver and revoked membership reject approved send cards before any provider request', async () => {
  const f = await fixture();
  await email(f.ctx);
  const p = await prepareNotification(f.ctx, 'notification.test', {
    channel: 'email',
  });
  await cmd(f.ctx, 'endpoint.pause', { channel: 'email' });
  const before = http.length;
  assert.equal(
    (await confirmAgentAction(f.ctx, p.id, 1, 'zh')).status,
    'failed'
  );
  assert.equal(http.length, before);
  await email(f.ctx);
  const revoked = await prepareNotification(f.ctx, 'notification.test', {
    channel: 'email',
  });
  await db()
    .update(hrMembership)
    .set({ version: 99 })
    .where(eq(hrMembership.id, f.ctx.membershipId));
  const sent = http.length;
  await assert.rejects(
    confirmAgentAction(f.ctx, revoked.id, 1, 'zh'),
    /Membership changed/
  );
  assert.equal(http.length, sent);
  f.ctx = await getContext(f.ctx.userId, f.ctx.companyId);
  assert.equal(
    (await confirmAgentAction(f.ctx, revoked.id, 1, 'zh')).status,
    'failed'
  );
  assert.equal(http.length, sent);
});

test('approved binding nonce reaches only the human UI and disappears after confirmation, never a later model turn', async () => {
  const f = await fixture();
  await cmd(f.ctx, 'endpoint.save', {
    channel: 'whatsapp',
    address: '6591234567',
    consent: true,
  });
  const p = await prepareNotification(f.ctx, 'notification.binding.start', {
    channel: 'whatsapp',
  });
  const done = await confirmAgentAction(f.ctx, p.id, 1, 'zh');
  const secret = done.result!.notificationBinding!;
  assert.ok(secret.url);
  const stored = await row(hrAgentProposal, p.id);
  assert.ok(!stored.resultJson.includes(secret.message.slice(5)));
  process.env.HR_AGENT_PROVIDER = 'deepseek';
  process.env.DEEPSEEK_API_KEY = 'fake-test-model';
  const chat = await conversationView(f.ctx, p.conversationId);
  let step = 0;
  await runAgentTurn(
    f.ctx,
    {
      conversationId: chat.id,
      version: chat.version,
      requestKey: id(),
      message: '继续查绑定进度',
    },
    'zh',
    {
      complete: async (_c, messages) => {
        assert.ok(!JSON.stringify(messages).includes(secret.message.slice(5)));
        return step++ === 0
          ? {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'read-binding',
                  type: 'function',
                  function: {
                    name: 'get_notification_settings',
                    arguments: '{}',
                  },
                },
              ],
            }
          : { role: 'assistant', content: '等待本人发送绑定消息。' };
      },
    }
  );
  await receive('6591234567', secret.message);
  await cmd(f.ctx, 'binding.confirm', { id: secret.id });
  const updated = await conversationView(f.ctx, p.conversationId);
  assert.equal(
    updated.proposals.find((x) => x.id === p.id)!.result!.notificationBinding,
    undefined
  );
});

test('concurrent confirmation of one notification test card makes only one provider request', async () => {
  const f = await fixture();
  await email(f.ctx);
  const p = await prepareNotification(f.ctx, 'notification.test', {
    channel: 'email',
  });
  const before = http.length;
  const settled = await Promise.allSettled([
    confirmAgentAction(f.ctx, p.id, 1, 'zh'),
    confirmAgentAction(f.ctx, p.id, 1, 'zh'),
  ]);
  assert.ok(
    settled.some(
      (x) => x.status === 'fulfilled' && x.value.status === 'completed'
    )
  );
  assert.equal(http.length, before + 1);
  const rows = await db()
    .select()
    .from(delivery)
    .where(
      and(eq(delivery.companyId, f.ctx.companyId), eq(delivery.kind, 'test'))
    );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].attempts, 1);
});

test('agent delivery history pages beyond 50 rows, filters SGT dates and drops records after membership change', async () => {
  const f = await fixture();
  const { notificationPermissionKey } =
    await import('../src/server/hr/notifications');
  const key = notificationPermissionKey({
    ...f.ctx,
    notificationMembershipVersion: 1,
  } as typeof f.ctx);
  const at = Date.parse('2026-10-14T16:05:00Z');
  for (let i = 0; i < 61; i++)
    await db()
      .insert(delivery)
      .values({
        id: id(),
        companyId: f.ctx.companyId,
        userId: f.ctx.userId,
        eventKey: id(),
        endpointId: id(),
        permissionKey: key,
        channel: 'email',
        kind: 'test',
        dataJson: '{"ids":[]}',
        status: 'accepted',
        nextAttemptAt: at,
        createdAt: at + i,
        updatedAt: at + i,
      });
  const first = await queryAgentNotificationDeliveries(f.ctx, {
    channel: 'email',
    from: '2026-10-15',
    to: '2026-10-15',
  });
  assert.equal(first.total, 61);
  assert.equal(first.items.length, 20);
  assert.equal(first.hasMore, true);
  assert.equal(
    (await queryAgentNotificationDeliveries(f.ctx, { page: 4 })).items.length,
    1
  );
  assert.equal(
    (await queryAgentNotificationDeliveries(f.ctx, { to: '2026-10-14' })).total,
    0
  );
  assert.equal(
    (await queryAgentNotificationDeliveries(f.foreman, {})).total,
    0
  );
  await db()
    .update(hrMembership)
    .set({ version: 2 })
    .where(eq(hrMembership.id, f.ctx.membershipId));
  assert.equal((await queryAgentNotificationDeliveries(f.ctx, {})).total, 0);
});

test('exact reminder lookup finds read items beyond the first page without writes or cross-account access', async () => {
  const f = await fixture(30);
  await refresh(f.ctx);
  const second = await queryAgentNotifications(f.ctx, { page: 2 });
  const target = second.items.at(-1)!.id;
  await cmd(f.ctx, 'read', { id: target });
  const before = await notificationTables(),
    calls = http.length;
  const exact = await queryAgentNotifications(f.ctx, {
    id: target,
    page: 99,
    filter: 'unread',
    search: 'does-not-match',
    kind: 'payroll',
  });
  assert.equal(exact.total, 1);
  assert.equal(exact.page, 1);
  assert.equal(exact.items[0].id, target);
  assert.ok(exact.items[0].readAt);
  assert.equal(
    (await queryAgentNotifications(f.foreman, { id: target })).total,
    0
  );
  assert.deepEqual(await notificationTables(), before);
  const other = await fixture();
  assert.equal(
    (await queryAgentNotifications(other.ctx, { id: target })).total,
    0
  );
  // fixture creation adds unrelated data; the lookup itself must not mutate its owner scope.
  const afterFixture = await notificationTables();
  await queryAgentNotifications(f.ctx, { id: target });
  assert.deepEqual(await notificationTables(), afterFixture);
  assert.equal(http.length, calls);
});

test('fresh never-stored reminders prepare without writes and materialize only after confirmation', async () => {
  const f = await fixture(3);
  const queried = await queryAgentNotifications(f.ctx, {});
  assert.equal(queried.link.type, 'notifications');
  assert.equal(queried.link.id, 'inbox');
  const id = queried.items[0].id;
  const before = await notificationTables();
  const card = await prepareNotification(f.ctx, 'notification.acknowledge', {
    id,
  });
  assert.deepEqual(await notificationTables(), before);
  assert.equal((await source(f.ctx, id)).id, queried.items[0].sourceId);
  const done = await confirmAgentAction(f.ctx, card.id, card.version, 'zh');
  assert.equal(done.status, 'completed', done.error);
  const stored = await row(notice, id);
  assert.ok(stored.readAt);
  assert.ok(stored.acknowledgedAt);
  assert.equal(
    (await view(f.ctx)).items.length,
    1,
    'only the confirmed reminder materializes'
  );
  await assert.rejects(
    prepareNotification(f.foreman, 'notification.read', { id })
  );
  const foreign = await fixture();
  await assert.rejects(
    prepareNotification(foreign.ctx, 'notification.read', { id })
  );
});

test('membership version refresh and confirmed fresh action use consistent read state', async () => {
  const f = await fixture();
  await refresh(f.ctx);
  const id = (await queryAgentNotifications(f.ctx, {})).items[0].id;
  await cmd(f.ctx, 'acknowledge', { id });
  await db()
    .update(hrMembership)
    .set({ version: 2 })
    .where(eq(hrMembership.id, f.ctx.membershipId));
  assert.equal(
    (await queryAgentNotifications(f.ctx, { id })).items[0].readAt,
    null
  );
  f.ctx = await getContext(f.ctx.userId, f.ctx.companyId);
  await refresh(f.ctx);
  assert.equal((await view(f.ctx)).items[0].readAt, null);
  assert.equal((await view(f.ctx)).items[0].acknowledgedAt, null);
  await db()
    .update(hrMembership)
    .set({ version: 3 })
    .where(eq(hrMembership.id, f.ctx.membershipId));
  await assert.rejects(
    createConversation(f.ctx, 'Stale notification context'),
    /Membership changed/
  );
  f.ctx = await getContext(f.ctx.userId, f.ctx.companyId);
  const card = await prepareNotification(f.ctx, 'notification.read', { id });
  assert.equal(
    (await confirmAgentAction(f.ctx, card.id, card.version, 'zh')).status,
    'completed'
  );
  assert.ok((await view(f.ctx)).items[0].readAt);
});

test('failed or uncertain re-verification preserves existing verified consented receivers', async () => {
  const f = await fixture();
  await email(f.ctx);
  for (const failure of ['reject', 'throw']) {
    outcome = failure;
    await assert.rejects(cmd(f.ctx, 'binding.start', { channel: 'email' }));
    const v = await view(f.ctx),
      ep = v.endpoints.find((x) => x.channel === 'email')!;
    assert.equal(ep.status, 'verified');
    assert.ok(ep.consentAt);
  }
  outcome = 'ok';
});

test('preparing from a direct receiver form never stores contacts in a transcript or plaintext proposal', async () => {
  const f = await fixture();
  const chat = await createConversation(f.ctx, 'Notification receiver form');
  const p = await prepareAgentAction(
    f.ctx,
    chat.id,
    {},
    {
      action: 'notification.endpoint.save',
      data: {
        channel: 'email',
        address: 'form-only@workpass.unit.test',
        consent: true,
      },
    },
    'en'
  );
  assert.equal((await conversationView(f.ctx, chat.id)).messages.length, 0);
  assert.ok(
    !(await row(hrAgentProposal, p.proposal.id)).dataJson.includes(
      'form-only@workpass.unit.test'
    )
  );
  assert.equal((await view(f.ctx)).endpoints.length, 0);
  assert.equal(
    (await confirmAgentAction(f.ctx, p.proposal.id, 1, 'en')).status,
    'completed'
  );
  assert.equal((await view(f.ctx)).endpoints.length, 1);
});

test('reminder link categories use the chat locale independently of delivery language', async () => {
  const f = await fixture();
  const english = await queryAgentNotifications(f.ctx, {}, 'en');
  const chinese = await queryAgentNotifications(f.ctx, {}, 'zh');
  const en = (await import('../messages/en.json')).default;
  const zh = (await import('../messages/zh.json')).default;
  assert.ok(
    english.items[0].link.label.includes(en['hr.notifications.kind.task'])
  );
  assert.ok(
    chinese.items[0].link.label.includes(zh['hr.notifications.kind.task'])
  );
});
