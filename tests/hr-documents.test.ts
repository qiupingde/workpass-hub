import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const project = process.cwd();
const directory = await mkdtemp(join(tmpdir(), 'workpass-documents-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-document-test-secret-not-a-real-credential',
  VITE_APP_URL: 'http://localhost:3000',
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
  { stdio: 'pipe', env: process.env }
);
const dispose =
  process.env.HR_DOCUMENTS_D1 === '1'
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(directory, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrDocument, hrTimeline, hrPerson, hrAuditLog } =
  await import('../src/config/db/hr-core-schema');
const { createCompany, getContext, coreCommand, getWorkspace, singaporeToday } =
  await import('../src/modules/hr/core');
const { operationsCommand } = await import('../src/modules/hr/operations');
const { uploadDocument, downloadDocument } =
  await import('../src/server/hr/documents');
const { limitedBody, readForm } = await import('../src/server/hr/http');
const { collectDeadlines } = await import('../src/lib/hr-deadlines');
const { notificationSource, notificationView, refreshNotifications } =
  await import('../src/server/hr/notifications');
for (const id of ['owner', 'other', 'finance', 'foreman', 'caseworker'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const a = await createCompany('owner', { name: 'A' }),
  b = await createCompany('other', { name: 'B' });
const admin = await getContext('owner', a.id),
  other = await getContext('other', b.id);
for (const role of ['finance', 'foreman', 'caseworker'])
  await coreCommand(admin, 'member.save', {
    email: `${role}@example.test`,
    role,
  });
const finance = await getContext('finance', a.id),
  foreman = await getContext('foreman', a.id),
  caseworker = await getContext('caseworker', a.id);
const person = await coreCommand(admin, 'person.save', {
    fullName: 'Document Test Person',
  }),
  second = await coreCommand(admin, 'person.save', {
    fullName: 'Second Test Person',
  }),
  foreign = await coreCommand(other, 'person.save', {
    fullName: 'Foreign Tenant Person',
  });
const advance = await operationsCommand(finance, 'advance.create', {
  personId: person.id,
  amountCents: 10000,
  occurredOn: '2026-10-14',
  reason: 'Test advance',
  idempotencyKey: 'document-advance-1',
});
const foreignAdvance = await operationsCommand(other, 'advance.create', {
  personId: foreign.id,
  amountCents: 10000,
  occurredOn: '2026-10-14',
  reason: 'Other tenant test advance',
  idempotencyKey: 'document-advance-2',
});
// Files are stored only inside the isolated test directory, never the real data folder.
process.chdir(directory);
after(async () => {
  process.chdir(project);
  await dispose?.();
  await cleanupHrTest(directory, dispose ? undefined : db());
});
const bytes = '%PDF-1.7\nA harmless local test attachment.\n%%EOF';
function form(values: Record<string, string> = {}) {
  const data = new FormData();
  data.set('personId', person.id);
  data.set('kind', 'passport');
  data.set(
    'file',
    new File([bytes], '../passport.pdf', { type: 'application/pdf' })
  );
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
}

test('an undated uploaded replacement keeps the old reminder until a later version supplies an expiry', async () => {
  const worker = await coreCommand(admin, 'person.save', {
    fullName: 'Document expiry replacement worker',
  });
  const future = (days: number) => {
    const value = new Date(singaporeToday() + 'T00:00:00Z');
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
  };
  const oldDate = future(5),
    newDate = future(20);
  const fields = { personId: worker.id, kind: 'insurance' };
  const first = await uploadDocument(
    admin,
    form({ ...fields, expiresOn: oldDate })
  );
  const second = await uploadDocument(
    admin,
    form({ ...fields, supersedesId: first.id })
  );
  const deadlines = async () => {
    const workspace = await getWorkspace(admin);
    return collectDeadlines(
      workspace.people,
      workspace.applications,
      workspace.records,
      workspace.documents
    ).filter((row) => row.personId === worker.id);
  };
  assert.deepEqual(
    (await deadlines()).map((row) => [row.source.id, row.date]),
    [[first.id, oldDate]]
  );
  await refreshNotifications(admin);
  const oldNotice = (await notificationView(admin)).items.find(
    (item) => item.sourceId === first.id && item.kind === 'expiry'
  );
  assert.ok(oldNotice);
  assert.deepEqual(await notificationSource(admin, oldNotice.id), {
    type: 'document',
    id: first.id,
  });
  const third = await uploadDocument(
    admin,
    form({ ...fields, supersedesId: second.id, expiresOn: newDate })
  );
  assert.deepEqual(
    (await deadlines()).map((row) => [row.source.id, row.date]),
    [[third.id, newDate]]
  );
  await assert.rejects(notificationSource(admin, oldNotice.id));
  assert.equal(
    (await notificationView(admin)).items.some(
      (item) => item.id === oldNotice.id
    ),
    false
  );
  await refreshNotifications(admin);
  const newNotice = (await notificationView(admin)).items.find(
    (item) => item.sourceId === third.id && item.kind === 'expiry'
  );
  assert.ok(newNotice);
  assert.equal(newNotice.data.date, newDate);
  assert.deepEqual(await notificationSource(admin, newNotice.id), {
    type: 'document',
    id: third.id,
  });
  assert.equal(
    (await notificationView(finance, { fresh: true })).items.some(
      (item) => item.sourceId === first.id || item.sourceId === third.id
    ),
    false
  );
  assert.equal(
    (await notificationView(other, { fresh: true })).items.some(
      (item) => item.sourceId === first.id || item.sourceId === third.id
    ),
    false
  );
  assert.ok(
    !(await getWorkspace(other)).documents.some(
      (document) => document.personId === worker.id
    )
  );
});

test('private documents enforce tenant and role checks; client responses never contain storage keys', async () => {
  const doc = await uploadDocument(admin, form());
  assert.ok(!('storageKey' in doc));
  assert.equal(doc.filename, '.._passport.pdf');
  await assert.rejects(downloadDocument(other, doc.id), /not found/);
  await assert.rejects(downloadDocument(foreman, doc.id), /Permission denied/);
  await assert.rejects(downloadDocument(finance, doc.id), /Permission denied/);
  const response = await downloadDocument(caseworker, doc.id);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.match(response.headers.get('content-security-policy')!, /sandbox/);
  assert.equal(await response.text(), bytes);
  await assert.rejects(uploadDocument(foreman, form()), /Permission denied/);
});

test('finance can attach receipts only, and source links must match both person and company', async () => {
  const receipt = await uploadDocument(
    finance,
    form({
      kind: 'payment_receipt',
      sourceType: 'advance',
      sourceId: advance.id,
    })
  );
  assert.equal(receipt.sourceId, advance.id);
  const audit = (await getWorkspace(finance)).auditLogs.find(
    (l) => l.entityId === receipt.id
  )!;
  assert.equal(audit.sensitivity, 'finance');
  assert.equal(audit.beforeJson, null);
  assert.ok(!('storageKey' in JSON.parse(audit.afterJson!)));
  assert.equal(JSON.parse(audit.afterJson!).sourceId, advance.id);
  assert.equal(
    await (await downloadDocument(finance, receipt.id)).text(),
    bytes
  );
  await assert.rejects(
    downloadDocument(caseworker, receipt.id),
    /Permission denied/
  );
  await assert.rejects(uploadDocument(finance, form()), /Permission denied/);
  await assert.rejects(
    uploadDocument(
      finance,
      form({
        kind: 'payment_receipt',
        sourceType: 'advance',
        sourceId: foreignAdvance.id,
      })
    ),
    /Source record/
  );
  await assert.rejects(
    uploadDocument(
      finance,
      form({
        kind: 'payment_receipt',
        sourceType: 'advance',
        sourceId: advance.id,
        personId: second.id,
      })
    ),
    /Source record/
  );
  await assert.rejects(
    uploadDocument(
      finance,
      form({ kind: 'payment_receipt', sourceType: 'advance' })
    ),
    /valid source/
  );
  const visible = await getWorkspace(finance);
  assert.ok(visible.documents.every((d) => d.kind === 'payment_receipt'));
  assert.ok(visible.documents.some((d) => d.id === receipt.id));
});

test('an attachment may link only to the same tenant, person and record kind', async () => {
  const source = await coreCommand(admin, 'record.save', {
    personId: person.id,
    kind: 'insurance',
    title: 'Policy',
    endOn: '2035-01-01',
  });
  const foreignSource = await coreCommand(other, 'record.save', {
    personId: foreign.id,
    kind: 'insurance',
    title: 'Other policy',
    endOn: '2035-01-01',
  });
  const input = {
    kind: 'insurance',
    sourceType: 'record',
    sourceId: source.id,
    expiresOn: '2035-01-01',
  };
  const attached = await uploadDocument(admin, form(input));
  assert.equal(attached.sourceId, source.id);
  await assert.rejects(
    uploadDocument(admin, form({ ...input, personId: second.id })),
    /Source record/
  );
  await assert.rejects(
    uploadDocument(admin, form({ ...input, sourceId: foreignSource.id })),
    /Source record/
  );
  await assert.rejects(
    uploadDocument(admin, form({ ...input, kind: 'contract' })),
    /Source record/
  );
  await assert.rejects(
    uploadDocument(finance, form(input)),
    /Permission denied/
  );
  const renewed = await coreCommand(admin, 'record.save', {
    personId: person.id,
    kind: 'insurance',
    title: 'Renewed policy',
    endOn: '2036-01-01',
    detailsJson: { supersedesRecordId: source.id },
  });
  const { collectDeadlines } = await import('../src/lib/hr-deadlines');
  const ws = await getWorkspace(admin);
  const ids = collectDeadlines(
    ws.people,
    ws.applications,
    ws.records,
    ws.documents
  ).map((row) => row.id);
  assert.ok(ids.includes('record:' + renewed.id));
  assert.ok(!ids.includes('document:' + attached.id));
});

test('medical attachments and cross-person versions stay private', async () => {
  const medical = await uploadDocument(admin, form({ kind: 'medical' }));
  await assert.rejects(
    downloadDocument(caseworker, medical.id),
    /Permission denied/
  );
  await assert.rejects(
    uploadDocument(caseworker, form({ kind: 'medical' })),
    /Permission denied/
  );
  await assert.rejects(
    uploadDocument(
      admin,
      form({ kind: 'medical', supersedesId: medical.id, personId: second.id })
    ),
    /different record/
  );
  assert.ok(
    (await getWorkspace(caseworker)).documents.every((d) => d.id !== medical.id)
  );
});

test('document replacement is a linear atomic chain even for concurrent uploads', async () => {
  const initial = await uploadDocument(admin, form());
  const beforeFiles = (await readdir(join(directory, 'data', 'hr-files')))
    .length;
  const beforeEvents = (
    await db()
      .select()
      .from(hrTimeline)
      .where(eq(hrTimeline.personId, person.id))
  ).length;
  const replacements = await Promise.allSettled([
    uploadDocument(admin, form({ supersedesId: initial.id })),
    uploadDocument(admin, form({ supersedesId: initial.id })),
  ]);
  assert.equal(replacements.filter((x) => x.status === 'fulfilled').length, 1);
  const next = replacements.find((x) => x.status === 'fulfilled');
  assert.ok(next && next.status === 'fulfilled');
  assert.equal(next.value.version, 2);
  const children = await db()
    .select()
    .from(hrDocument)
    .where(eq(hrDocument.supersedesId, initial.id));
  assert.equal(children.length, 1);
  assert.equal(
    (await readdir(join(directory, 'data', 'hr-files'))).length,
    beforeFiles + 1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimeline)
        .where(eq(hrTimeline.personId, person.id))
    ).length,
    beforeEvents + 1
  );
  await assert.rejects(
    uploadDocument(admin, form({ supersedesId: initial.id })),
    /newer version/
  );
  const latest = await uploadDocument(
    admin,
    form({ supersedesId: next.value.id })
  );
  assert.equal(latest.version, 3);
  assert.equal(await (await downloadDocument(admin, initial.id)).text(), bytes);
});

test('a renewed passport document updates the profile expiry the deadline list reads', async () => {
  const { collectDeadlines } = await import('../src/lib/hr-deadlines');
  const profile = async () =>
    (await db().select().from(hrPerson).where(eq(hrPerson.id, second.id)))[0];
  let current = await coreCommand(admin, 'person.save', {
    id: second.id,
    version: (await profile()).version,
    status: 'active',
    passportExpiry: '2026-11-15',
  });
  const passport = (values: Record<string, string>) => {
    const data = form(values);
    data.set('personId', second.id);
    return data;
  };
  const original = await uploadDocument(
    admin,
    passport({ expiresOn: '2026-11-15' })
  );
  const renewed = await uploadDocument(
    admin,
    passport({ supersedesId: original.id, expiresOn: '2036-05-01' })
  );
  current = await profile();
  assert.equal(current.passportExpiry, '2036-05-01');
  const [audit] = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.action, 'person.passportExpiry.fromDocument'));
  assert.deepEqual(JSON.parse(audit.beforeJson!), {
    passportExpiry: '2026-11-15',
  });
  assert.equal(JSON.parse(audit.afterJson!).documentId, renewed.id);
  const ws = await getWorkspace(admin);
  const row = collectDeadlines(ws.people, ws.applications, ws.records).find(
    (r) => r.id === 'passport:' + second.id
  );
  assert.equal(row?.date, '2036-05-01');
  // An unrelated older scan uploaded later does not roll the renewal back.
  const olderScan = await uploadDocument(
    admin,
    passport({ expiresOn: '2030-01-01' })
  );
  assert.equal((await profile()).passportExpiry, '2036-05-01');
  // Replacing a version of that older passport is not the current passport
  // either: another current passport document still expires later.
  await uploadDocument(
    admin,
    passport({ supersedesId: olderScan.id, expiresOn: '2030-01-01' })
  );
  assert.equal((await profile()).passportExpiry, '2036-05-01');
  // Correcting the current passport's own expiry still applies.
  await uploadDocument(
    admin,
    passport({ supersedesId: renewed.id, expiresOn: '2036-04-30' })
  );
  assert.equal((await profile()).passportExpiry, '2036-04-30');
});

test('multipart inputs reject wrong signatures, oversized bodies and multiple attachments', async () => {
  for (const expiresOn of ['2026-13-01', '2026-02-30']) {
    await assert.rejects(
      uploadDocument(admin, form({ expiresOn })),
      (error: any) =>
        error.status === 400 && error.message === 'Invalid expiry date.'
    );
  }
  const fake = form();
  fake.set(
    'file',
    new File(['<script>alert(1)</script>'], 'fake.pdf', {
      type: 'application/pdf',
    })
  );
  await assert.rejects(uploadDocument(admin, fake), /does not match/);
  const multi = form();
  multi.append(
    'file',
    new File([bytes], 'second.pdf', { type: 'application/pdf' })
  );
  await assert.rejects(uploadDocument(admin, multi), /exactly one/);
  const large = new Request('http://localhost/upload', {
    method: 'POST',
    body: '123456',
    headers: { 'content-type': 'text/plain' },
  });
  await assert.rejects(limitedBody(large, 5), /too large/);
  await assert.rejects(
    readForm(
      new Request('http://localhost/upload', {
        method: 'POST',
        body: 'hi',
        headers: { 'content-type': 'text/plain' },
      })
    ),
    /multipart/
  );
});
