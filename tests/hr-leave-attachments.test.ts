import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const project = process.cwd();
const dir = await mkdtemp(join(tmpdir(), 'workpass-leave-evidence-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-leave-attachment-test-secret',
  CONFIG_ENCRYPTION_KEY: 'isolated-leave-attachment-encryption-key',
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
// Local workerd D1 exercises the real D1 driver; private files stay in the
// isolated temporary directory (no production R2 binding or network storage).
const useD1 = process.env.HR_LEAVE_ATTACHMENT_D1 === '1';
const disposeD1 = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user, session } = await import('../src/config/db/schema');
const { hrAuditLog, hrMembership } =
  await import('../src/config/db/hr-core-schema');
const { hrLeaveAttachment } =
  await import('../src/config/db/hr-leave-attachment-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { leaveCommand } = await import('../src/modules/hr/leave');
const {
  uploadLeaveAttachment: upload,
  listLeaveAttachments: list,
  downloadLeaveAttachment: download,
} = await import('../src/server/hr/leave-attachments');
const { filePath } = await import('../src/server/hr/private-files');
for (const id of [
  'owner',
  'other',
  'worker',
  'second',
  'hr',
  'hr2',
  'finance',
  'foreman',
])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@leave-attachment.test` });
const company = await createCompany('owner', {
  name: 'Synthetic leave proof company',
});
const otherCompany = await createCompany('other', {
  name: 'Other synthetic company',
});
const admin = await getContext('owner', company.id);
const person = await coreCommand(admin, 'person.save', {
  fullName: 'Worker',
  status: 'active',
});
const secondPerson = await coreCommand(admin, 'person.save', {
  fullName: 'Second worker',
  status: 'active',
});
for (const [id, role, personId] of [
  ['worker', 'employee', person.id],
  ['second', 'employee', secondPerson.id],
  ['hr', 'hr', null],
  ['hr2', 'hr', null],
  ['finance', 'finance', null],
  ['foreman', 'foreman', null],
] as const)
  await coreCommand(admin, 'member.save', {
    email: `${id}@leave-attachment.test`,
    role,
    personId,
  });
const worker = await getContext('worker', company.id),
  second = await getContext('second', company.id),
  hr = await getContext('hr', company.id),
  finance = await getContext('finance', company.id),
  foreman = await getContext('foreman', company.id),
  foreign = await getContext('other', otherCompany.id);
let hr2 = await getContext('hr2', company.id);
process.chdir(dir);
after(async () => {
  process.chdir(project);
  await disposeD1?.();
  await cleanupHrTest(dir, useD1 ? undefined : db());
});
const document = '%PDF-1.7\nSynthetic private medical proof only.\n%%EOF';
function form(requestId: string, key = randomUUID(), content = document) {
  const data = new FormData();
  data.set('companyId', company.id);
  data.set('requestId', requestId);
  data.set('clientUploadId', key);
  data.set(
    'file',
    new File([content], 'proof.pdf', { type: 'application/pdf' })
  );
  return data;
}
const leave = await leaveCommand(worker, 'submit', {
  leaveType: 'sick',
  startOn: '2030-03-01',
  endOn: '2030-03-01',
  reason: 'Synthetic leave',
  idempotencyKey: randomUUID(),
});
let id = '';

test('employee uploads after submission; ciphertext is private and same key safely retries', async () => {
  const key = randomUUID();
  const withMedical = () => {
    const data = form(leave.id, key);
    data.set('certificateDate', '2030-03-01');
    data.set('certificateDays', '2');
    data.set('clinic', 'Synthetic clinic');
    return data;
  };
  const first = await upload(worker, withMedical());
  id = first.id;
  assert.deepEqual(first.medical, {
    certificateDate: '2030-03-01',
    certificateDays: 2,
    clinic: 'Synthetic clinic',
  });
  assert.equal((await upload(worker, withMedical())).id, id);
  const changed = withMedical();
  changed.set('clinic', 'Other clinic');
  await assert.rejects(upload(worker, changed), /different content/);
  const changedDate = withMedical();
  changedDate.set('certificateDate', '2030-03-02');
  await assert.rejects(upload(worker, changedDate), /different content/);
  const changedDays = withMedical();
  changedDays.set('certificateDays', '3');
  await assert.rejects(upload(worker, changedDays), /different content/);
  const renamed = withMedical();
  renamed.set(
    'file',
    new File([document], 'renamed.pdf', { type: 'application/pdf' })
  );
  await assert.rejects(upload(worker, renamed), /different content/);
  await assert.rejects(
    upload(worker, form(leave.id, key, document + 'changed')),
    /different content/
  );
  const [row] = await db()
    .select()
    .from(hrLeaveAttachment)
    .where(eq(hrLeaveAttachment.id, id));
  const stored = await readFile(filePath(row.storageKey));
  assert.ok(!stored.includes(Buffer.from(document)));
  assert.ok(
    row.medicalMetadataCipher &&
      !row.medicalMetadataCipher.includes('Synthetic clinic')
  );
  assert.equal(await (await download(worker, id)).text(), document);
  assert.deepEqual((await list(worker, leave.id))[0].medical, first.medical);
  const logs = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, id));
  assert.equal(
    logs.filter(
      (r: typeof hrAuditLog.$inferSelect) =>
        r.action === 'leave.attachment.upload'
    ).length,
    1
  );
  assert.equal(
    logs.filter(
      (r: typeof hrAuditLog.$inferSelect) =>
        r.action === 'leave.attachment.read'
    ).length,
    1
  );
  assert.ok(!JSON.stringify(logs).includes(document));
  assert.ok(!JSON.stringify(logs).includes('Synthetic clinic'));
});

test('medical metadata list is audited without private content and rechecks access after decryption', async () => {
  const before: (typeof hrAuditLog.$inferSelect)[] = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, leave.id));
  const visible = await list(hr, leave.id);
  assert.equal(visible[0].medical?.clinic, 'Synthetic clinic');
  const after: (typeof hrAuditLog.$inferSelect)[] = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, leave.id));
  const newEvents = after.filter(
    (event) => !before.some((old) => old.id === event.id)
  );
  assert.equal(
    newEvents.filter((event) => event.action === 'leave.attachment.list')
      .length,
    1
  );
  assert.ok(!JSON.stringify(newEvents).includes('Synthetic clinic'));
  const subtle = crypto.subtle;
  const original = subtle.decrypt.bind(subtle);
  let revoked = false;
  Object.defineProperty(subtle, 'decrypt', {
    configurable: true,
    value: async (...args: Parameters<SubtleCrypto['decrypt']>) => {
      if (!revoked) {
        revoked = true;
        await db()
          .update(hrMembership)
          .set({ active: false })
          .where(eq(hrMembership.id, hr.membershipId));
      }
      return original(...args);
    },
  });
  try {
    await assert.rejects(list(hr, leave.id));
    assert.ok(revoked);
  } finally {
    delete (subtle as any).decrypt;
    await db()
      .update(hrMembership)
      .set({ active: true })
      .where(eq(hrMembership.id, hr.membershipId));
  }
  const final: (typeof hrAuditLog.$inferSelect)[] = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, leave.id));
  assert.equal(
    final.filter((event) => event.action === 'leave.attachment.list').length,
    after.filter((event) => event.action === 'leave.attachment.list').length
  );
});

test('upload and retry recheck the request after decrypting returned medical metadata', async () => {
  const request = await leaveCommand(worker, 'submit', {
    leaveType: 'sick',
    startOn: '2030-05-01',
    endOn: '2030-05-01',
    reason: 'Synthetic status race',
    idempotencyKey: randomUUID(),
  });
  for (const retry of [false, true]) {
    const key = randomUUID();
    const input = () => {
      const data = form(request.id, key);
      data.set('clinic', 'Synthetic clinic');
      return data;
    };
    if (retry) await upload(worker, input());
    const subtle = crypto.subtle;
    const original = subtle.decrypt.bind(subtle);
    let count = 0;
    let changed = false;
    Object.defineProperty(subtle, 'decrypt', {
      configurable: true,
      value: async (...args: Parameters<SubtleCrypto['decrypt']>) => {
        count++;
        if (count === (retry ? 2 : 1)) {
          changed = true;
          await db()
            .update(hrLeaveRequest)
            .set({ status: 'rejected' })
            .where(eq(hrLeaveRequest.id, request.id));
        }
        return original(...args);
      },
    });
    try {
      await assert.rejects(upload(worker, input()));
      assert.equal(changed, true);
    } finally {
      delete (subtle as any).decrypt;
      await db()
        .update(hrLeaveRequest)
        .set({ status: 'pending' })
        .where(eq(hrLeaveRequest.id, request.id));
    }
    const rows = await db()
      .select()
      .from(hrLeaveAttachment)
      .where(eq(hrLeaveAttachment.clientUploadId, key));
    assert.equal(rows.length, 1);
    assert.equal((await upload(worker, input())).id, rows[0].id);
  }
});

test('old clients omit medical fields; malformed and duplicate metadata is rejected', async () => {
  const invalidDate = form(leave.id);
  invalidDate.set('certificateDate', '2030-02-30');
  await assert.rejects(upload(worker, invalidDate));
  const invalidDays = form(leave.id);
  invalidDays.set('certificateDays', '1.5');
  await assert.rejects(upload(worker, invalidDays));
  const duplicate = form(leave.id);
  duplicate.append('clinic', 'one');
  duplicate.append('clinic', 'two');
  await assert.rejects(upload(worker, duplicate));
  const legacy = await upload(worker, form(leave.id));
  assert.equal(legacy.medical, null);
});

test('authenticated multipart HTTP carries manually entered metadata and denies other workers', async () => {
  const { getAuth } = await import('../src/core/auth');
  const { Route } = await import('../src/routes/api/hr/leave-attachments');
  const handlers = (Route.options as any).server.handlers;
  const cookieFor = async (userId: string) => {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const name = (await (await getAuth()).$context).authCookies.sessionToken
      .name;
    return `${name}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  };
  const cookie = await cookieFor(worker.userId);
  const payload = form(leave.id);
  payload.set('certificateDate', '2030-03-01');
  payload.set('certificateDays', '3');
  payload.set('clinic', 'HTTP synthetic clinic');
  const response = await handlers.POST({
    request: new Request('http://localhost:3000/api/hr/leave-attachments', {
      method: 'POST',
      headers: { cookie, origin: 'http://localhost:3000' },
      body: payload,
    }),
  });
  assert.equal(response.status, 200);
  const body: any = await response.json();
  assert.equal(body.data.medical.clinic, 'HTTP synthetic clinic');
  const denied = await handlers.GET({
    request: new Request(
      `http://localhost:3000/api/hr/leave-attachments?companyId=${company.id}&requestId=${leave.id}`,
      { headers: { cookie: await cookieFor(second.userId) } }
    ),
  });
  assert.equal(denied.status, 404);
});

test('only the owner and authorized leave reviewer can see proof; other people, finance and tenants cannot', async () => {
  assert.equal(await (await download(hr, id)).text(), document);
  for (const ctx of [second, finance, foreman, foreign]) {
    await assert.rejects(download(ctx, id));
    await assert.rejects(list(ctx, leave.id));
    await assert.rejects(upload(ctx, form(leave.id)));
  }
});

test('encrypted file tampering is rejected and missing encryption configuration fails closed', async () => {
  const [row] = await db()
    .select()
    .from(hrLeaveAttachment)
    .where(eq(hrLeaveAttachment.id, id));
  const path = filePath(row.storageKey),
    bytes = await readFile(path);
  const modified = Buffer.from(bytes);
  modified[modified.length - 1] ^= 1;
  await writeFile(path, modified);
  await assert.rejects(download(worker, id), /integrity/);
  await writeFile(path, bytes);
  const encryptedMetadata = row.medicalMetadataCipher!;
  const broken = Buffer.from(encryptedMetadata, 'base64');
  broken[broken.length - 1] ^= 1;
  await db()
    .update(hrLeaveAttachment)
    .set({ medicalMetadataCipher: broken.toString('base64') })
    .where(eq(hrLeaveAttachment.id, id));
  await assert.rejects(list(worker, leave.id), /integrity/);
  await db()
    .update(hrLeaveAttachment)
    .set({ medicalMetadataCipher: encryptedMetadata })
    .where(eq(hrLeaveAttachment.id, id));
  const secret = process.env.CONFIG_ENCRYPTION_KEY;
  process.env.CONFIG_ENCRYPTION_KEY = '';
  await assert.rejects(
    upload(worker, form(leave.id)),
    /encryption is unavailable/
  );
  process.env.CONFIG_ENCRYPTION_KEY = secret;
});

test('cancelled or non-sick requests cannot receive a medical attachment', async () => {
  const annual = await leaveCommand(worker, 'submit', {
    leaveType: 'annual',
    startOn: '2030-04-01',
    endOn: '2030-04-01',
    reason: 'Synthetic leave',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(upload(worker, form(annual.id)));
  const result = await list(worker, leave.id);
  assert.equal(result.length, 3);
  const requests = await db()
    .select()
    .from((await import('../src/config/db/hr-leave-schema')).hrLeaveRequest)
    .where(
      eq(
        (await import('../src/config/db/hr-leave-schema')).hrLeaveRequest.id,
        leave.id
      )
    );
  await leaveCommand(worker, 'cancel', {
    id: leave.id,
    version: requests[0].version,
  });
  await assert.rejects(upload(worker, form(leave.id)));
});

test('managed workflow restricts proof to its current reviewer; later stage becomes eligible only after advancement', async () => {
  const { leaveManagementCommand: command } =
    await import('../src/modules/hr/leave-management');
  const flow = await command(admin, 'workflow.save', {
    definition: {
      name: 'Medical review',
      routes: [
        {
          name: 'Two stages',
          leaveTypes: [],
          steps: [
            {
              name: 'First',
              mode: 'any',
              approvers: { kind: 'users', userIds: ['hr'] },
            },
            {
              name: 'Second',
              mode: 'any',
              approvers: { kind: 'users', userIds: ['hr2'] },
            },
          ],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'workflow.publish', {
    id: flow.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const policy = await command(admin, 'policy.save', {
    definition: {
      code: 'SICK',
      name: 'Sick leave',
      leaveType: 'sick',
      dailyMinutes: 480,
      dayStartTime: '09:00',
      workWeek: [1, 2, 3, 4, 5],
      entitlementMode: 'manual',
      annualGrantMinutes: 0,
      monthlyAccrualMinutes: 0,
      allowNegative: true,
      allowedUnits: ['day'],
    },
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'policy.publish', {
    id: policy.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const request = await leaveCommand(worker, 'submit', {
    leaveType: 'sick',
    policyId: policy.id,
    startOn: '2030-03-04',
    endOn: '2030-03-04',
    reason: 'Synthetic proof',
    idempotencyKey: randomUUID(),
  });
  const uploadKey = randomUUID();
  const file = await upload(worker, form(request.id, uploadKey));
  assert.equal(await (await download(hr, file.id)).text(), document);
  await assert.rejects(download(hr2, file.id));
  await leaveCommand(hr, 'review', {
    id: request.id,
    version: 1,
    decision: 'approved',
    reason: 'Review complete',
  });
  await assert.rejects(download(hr, file.id));
  assert.equal(await (await download(hr2, file.id)).text(), document);
  const { hrMembership } = await import('../src/config/db/hr-core-schema');
  const [membership] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.userId, hr2.userId));
  await coreCommand(admin, 'member.save', {
    email: 'hr2@leave-attachment.test',
    role: 'hr',
    personId: null,
    active: false,
    version: membership.version,
  });
  await assert.rejects(download(hr2, file.id));
  const uploads = await Promise.allSettled(
    Array.from({ length: 8 }, () => upload(worker, form(request.id)))
  );
  assert.equal(
    uploads.filter((entry) => entry.status === 'fulfilled').length,
    7
  );
  assert.equal((await list(worker, request.id)).length, 8);
  assert.equal((await upload(worker, form(request.id, uploadKey))).id, file.id);
  const [disabled] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, membership.id));
  await coreCommand(admin, 'member.save', {
    email: 'hr2@leave-attachment.test',
    role: 'hr',
    personId: null,
    active: true,
    version: disabled.version,
  });
  hr2 = await getContext('hr2', company.id);
});

test('HTTP list hides proof status when approval advances during reading', async () => {
  const { leaveManagementCommand: command } =
    await import('../src/modules/hr/leave-management');
  const flow = await command(admin, 'workflow.save', {
    definition: {
      name: 'Proof boundary',
      routes: [
        {
          name: 'All',
          leaveTypes: [],
          steps: [
            {
              name: 'First',
              mode: 'any',
              approvers: { kind: 'users', userIds: ['hr'] },
            },
            {
              name: 'Second',
              mode: 'any',
              approvers: { kind: 'users', userIds: ['hr2'] },
            },
          ],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'workflow.publish', {
    id: flow.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const policy = await command(admin, 'policy.save', {
    definition: {
      code: 'SICK_BOUNDARY',
      name: 'Synthetic proof boundary',
      leaveType: 'sick',
      dailyMinutes: 480,
      dayStartTime: '09:00',
      workWeek: [1, 2, 3, 4, 5, 6, 7],
      entitlementMode: 'manual',
      annualGrantMinutes: 0,
      monthlyAccrualMinutes: 0,
      allowNegative: true,
      allowedUnits: ['day'],
      medicalEvidence: {
        requiredBeforeFinalApproval: true,
        dueDaysAfterStart: 2,
      },
    },
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'policy.publish', {
    id: policy.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const leave = await leaveCommand(worker, 'submit', {
    leaveType: 'sick',
    policyId: policy.id,
    startOn: '2030-03-11',
    endOn: '2030-03-11',
    reason: 'Synthetic stage boundary',
    idempotencyKey: randomUUID(),
  });
  const { getAuth } = await import('../src/core/auth');
  const { GET } = await import('../src/routes/api/hr/mobile/leave');
  const token = randomUUID(),
    q = db();
  await q.insert(session).values({
    id: token,
    token,
    userId: hr.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
  const cookie = `${name}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const read = () =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/mobile/leave?companyId=${company.id}&scope=review&id=${leave.id}`,
        { headers: { cookie } }
      ),
    });
  const baseline = await read();
  assert.equal(baseline.status, 200);
  assert.match(await baseline.text(), /"medicalEvidenceStatus":"missing"/);
  const original = q.batch;
  let advanced = false;
  q.batch = async function (statements: any[]) {
    if (!advanced) {
      advanced = true;
      q.batch = original;
      await leaveCommand(hr, 'review', {
        id: leave.id,
        version: 1,
        decision: 'approved',
        reason: 'Synthetic first approval',
      });
    }
    return original.call(q, statements);
  };
  try {
    const response = await read();
    assert.equal(advanced, true);
    assert.equal(response.status, 409);
    assert.doesNotMatch(await response.text(), /medicalEvidenceStatus/);
  } finally {
    q.batch = original;
  }
  const after = await read();
  assert.equal(after.status, 200);
  const body = await after.text();
  assert.match(body, /Synthetic stage boundary/);
  assert.doesNotMatch(body, /medicalEvidenceStatus/);
});

test('medical proof reminder uses the tenant local date and conservatively escalates an invalid zone', async () => {
  const { evidenceDue } = await import('../src/modules/hr/leave');
  const instant = new Date('2026-12-08T16:30:00Z');
  assert.equal(evidenceDue('2026-12-09', 'Asia/Singapore', instant), true);
  assert.equal(
    evidenceDue('2026-12-09', 'America/Los_Angeles', instant),
    false
  );
  assert.equal(evidenceDue('2026-12-09', 'invalid-zone', instant), true);
  assert.equal(evidenceDue(undefined, 'invalid-zone', instant), false);
});

test('a frozen company proof rule blocks only final approval until the employee supplies evidence', async () => {
  const { leaveManagementCommand: command, getLeaveManagement } =
    await import('../src/modules/hr/leave-management');
  const { getLeaveRequests } = await import('../src/modules/hr/leave');
  const workflow = await command(admin, 'workflow.save', {
    definition: {
      name: 'Evidence review',
      routes: [
        {
          name: 'Default',
          leaveTypes: [],
          steps: [
            {
              name: 'HR',
              mode: 'any',
              approvers: { kind: 'users', userIds: ['hr'] },
            },
          ],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'workflow.publish', {
    id: workflow.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const definition = {
    code: 'SICK_PROOF',
    name: 'Sick proof',
    leaveType: 'sick',
    dailyMinutes: 480,
    dayStartTime: '09:00',
    workWeek: [1, 2, 3, 4, 5],
    entitlementMode: 'manual',
    annualGrantMinutes: 0,
    monthlyAccrualMinutes: 0,
    allowNegative: true,
    allowedUnits: ['day'],
    medicalEvidence: {
      requiredBeforeFinalApproval: true,
      dueDaysAfterStart: 2,
    },
  };
  const policy = await command(admin, 'policy.save', {
    definition,
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'policy.publish', {
    id: policy.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const input = {
    leaveType: 'sick',
    policyId: policy.id,
    unit: 'day',
    startOn: '2030-03-06',
    endOn: '2030-03-06',
  };
  const preview: any = await getLeaveManagement(worker, {
    view: 'preview',
    ...input,
  });
  assert.deepEqual(preview.medicalEvidence, {
    requiredBeforeFinalApproval: true,
    dueOn: '2030-03-08',
  });
  const request = await leaveCommand(worker, 'submit', {
    ...input,
    reason: 'Proof required',
    idempotencyKey: randomUUID(),
  });
  const mine = async () =>
    (await getLeaveRequests(worker, { scope: 'mine', id: request.id }))
      .items[0]!;
  const reviewer = async () =>
    (await getLeaveRequests(hr, { scope: 'review', id: request.id })).items[0]!;
  assert.equal((await mine()).medicalEvidenceStatus, 'missing');
  assert.equal((await reviewer()).medicalEvidenceStatus, 'missing');
  assert.equal('proofPresent' in (await mine()), false);
  const notCurrent = (
    await getLeaveRequests(hr2, { scope: 'review', id: request.id })
  ).items[0];
  assert.equal(notCurrent?.medicalEvidenceStatus, undefined);
  assert.equal(
    (await getLeaveRequests(second, { scope: 'mine', id: request.id })).items
      .length,
    0
  );
  const { mobileInbox, markMobileNoticeRead } =
    await import('../src/server/hr/mobile-inbox');
  const { notificationView, notificationSource } =
    await import('../src/server/hr/notifications/inbox');
  const reminder = (await mobileInbox(worker)).items.find(
    (v) => v.sourceId === request.id && v.sourceType === 'leave_evidence'
  );
  assert.ok(reminder);
  assert.equal(reminder.data.status, 'evidence_required');
  assert.equal(reminder.data.date, '2030-03-08');
  assert.equal(JSON.stringify(reminder).includes('Proof required'), false);
  assert.equal(
    (await mobileInbox(second)).items.some((v) => v.id === reminder.id),
    false
  );
  assert.equal(
    (await mobileInbox(foreign)).items.some((v) => v.id === reminder.id),
    false
  );
  assert.equal(
    (await mobileInbox(hr)).items.some(
      (v) => v.sourceType === 'leave_evidence' && v.sourceId === request.id
    ),
    false
  );
  const web = (await notificationView(worker, { fresh: true })).items.find(
    (v) => v.id === reminder.id
  );
  assert.ok(web);
  assert.deepEqual(await notificationSource(worker, reminder.id), {
    type: 'leave_mine',
    id: request.id,
  });
  await markMobileNoticeRead(worker, { id: reminder.id });
  assert.ok(
    (await mobileInbox(worker)).items.find((v) => v.id === reminder.id)?.readAt
  );
  await assert.rejects(
    markMobileNoticeRead(second, { id: reminder.id }),
    /sourceUnavailable/
  );
  const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
  await db()
    .update(hrLeaveRequest)
    .set({ startOn: '2020-01-01', endOn: '2020-01-01' })
    .where(eq(hrLeaveRequest.id, request.id));
  assert.equal((await mine()).medicalEvidenceStatus, 'overdue');
  assert.equal((await reviewer()).medicalEvidenceStatus, 'overdue');
  const overdue = (await mobileInbox(worker)).items.find(
    (v) => v.sourceType === 'leave_evidence' && v.sourceId === request.id
  );
  assert.ok(overdue);
  assert.equal(overdue.severity, 'important');
  assert.equal(overdue.readAt, null);
  await db()
    .update(hrLeaveRequest)
    .set({ startOn: input.startOn, endOn: input.endOn })
    .where(eq(hrLeaveRequest.id, request.id));
  const { hrCompany } = await import('../src/config/db/hr-core-schema');
  const local = (timeZone: string) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  const east = local('Pacific/Kiritimati'),
    west = local('Etc/GMT+12');
  assert.ok(east > west, 'fixture zones must straddle different dates');
  const start = new Date(Date.parse(east + 'T00:00:00Z') - 2 * 86400000)
    .toISOString()
    .slice(0, 10);
  await db()
    .update(hrLeaveRequest)
    .set({ startOn: start, endOn: start })
    .where(eq(hrLeaveRequest.id, request.id));
  await db()
    .update(hrCompany)
    .set({ timezone: 'Pacific/Kiritimati' })
    .where(eq(hrCompany.id, company.id));
  assert.equal(
    (await mobileInbox(worker)).items.find(
      (v) => v.sourceType === 'leave_evidence' && v.sourceId === request.id
    )?.severity,
    'important'
  );
  await db()
    .update(hrCompany)
    .set({ timezone: 'Etc/GMT+12' })
    .where(eq(hrCompany.id, company.id));
  assert.equal(
    (await mobileInbox(worker)).items.find(
      (v) => v.sourceType === 'leave_evidence' && v.sourceId === request.id
    )?.severity,
    'normal'
  );
  await db()
    .update(hrCompany)
    .set({ timezone: 'Asia/Singapore' })
    .where(eq(hrCompany.id, company.id));
  await db()
    .update(hrLeaveRequest)
    .set({ startOn: input.startOn, endOn: input.endOn })
    .where(eq(hrLeaveRequest.id, request.id));
  assert.deepEqual((await mine()).medicalEvidence, {
    requiredBeforeFinalApproval: true,
    dueOn: '2030-03-08',
  });
  await assert.rejects(
    leaveCommand(hr, 'review', {
      id: request.id,
      version: 1,
      decision: 'approved',
      reason: 'reviewed',
    }),
    /Medical proof is required/
  );
  assert.equal((await mine()).status, 'pending');
  const cancelled = await leaveCommand(worker, 'submit', {
    ...input,
    startOn: '2030-03-07',
    endOn: '2030-03-07',
    reason: 'Synthetic cancellation',
    idempotencyKey: randomUUID(),
  });
  const cancelNotice = (await mobileInbox(worker)).items.find(
    (v) => v.sourceType === 'leave_evidence' && v.sourceId === cancelled.id
  );
  assert.ok(cancelNotice);
  await leaveCommand(worker, 'cancel', { id: cancelled.id, version: 1 });
  assert.equal(
    (await mobileInbox(worker)).items.some((v) => v.id === cancelNotice.id),
    false
  );
  await assert.rejects(
    notificationSource(worker, cancelNotice.id),
    /sourceUnavailable/
  );
  const revision = await command(admin, 'policy.save', {
    id: policy.id,
    version: 2,
    definition: { ...definition, medicalEvidence: undefined },
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'policy.publish', {
    id: revision.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    leaveCommand(hr, 'review', {
      id: request.id,
      version: 1,
      decision: 'approved',
      reason: 'reviewed',
    }),
    /Medical proof is required/
  );
  const [, concurrentRead] = await Promise.all([
    upload(worker, form(request.id)),
    mine(),
  ]);
  assert.ok(
    ['missing', 'received'].includes(concurrentRead.medicalEvidenceStatus!)
  );
  assert.equal((await mine()).medicalEvidenceStatus, 'received');
  assert.equal((await reviewer()).medicalEvidenceStatus, 'received');
  assert.equal(
    (await mobileInbox(worker)).items.some((v) => v.id === reminder.id),
    false
  );
  assert.equal(
    (await notificationView(worker, { fresh: true })).items.some(
      (v) => v.id === reminder.id
    ),
    false
  );
  await assert.rejects(
    notificationSource(worker, reminder.id),
    /sourceUnavailable/
  );
  await assert.rejects(
    markMobileNoticeRead(worker, { id: reminder.id }),
    /sourceUnavailable/
  );
  await leaveCommand(hr, 'review', {
    id: request.id,
    version: 1,
    decision: 'approved',
    reason: 'reviewed',
  });
  assert.equal((await mine()).status, 'approved');
});

test('multi-stage reviewers can progress and reject without proof, but the final approval requires it', async () => {
  const { leaveManagementCommand: command } =
    await import('../src/modules/hr/leave-management');
  const { hrMembership } = await import('../src/config/db/hr-core-schema');
  const [old] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.userId, 'hr2'));
  await coreCommand(admin, 'member.save', {
    email: 'hr2@leave-attachment.test',
    role: 'hr',
    personId: null,
    active: true,
    version: old.version,
  });
  const refreshedHr2 = await getContext('hr2', company.id);
  const flow = await command(admin, 'workflow.save', {
    definition: {
      name: 'Two stage required proof',
      routes: [
        {
          name: 'Default',
          leaveTypes: [],
          steps: [
            {
              name: 'HR one',
              mode: 'any',
              approvers: { kind: 'users', userIds: ['hr'] },
            },
            {
              name: 'HR two',
              mode: 'any',
              approvers: { kind: 'users', userIds: ['hr2'] },
            },
          ],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'workflow.publish', {
    id: flow.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const definition = {
    code: 'SICK_STAGES',
    name: 'Staged proof',
    leaveType: 'sick',
    dailyMinutes: 480,
    dayStartTime: '09:00',
    workWeek: [1, 2, 3, 4, 5],
    entitlementMode: 'manual',
    annualGrantMinutes: 0,
    monthlyAccrualMinutes: 0,
    allowNegative: true,
    allowedUnits: ['day'],
    medicalEvidence: { requiredBeforeFinalApproval: true },
  };
  const policy = await command(admin, 'policy.save', {
    definition,
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'policy.publish', {
    id: policy.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const request = await leaveCommand(worker, 'submit', {
    leaveType: 'sick',
    policyId: policy.id,
    unit: 'day',
    startOn: '2030-03-07',
    endOn: '2030-03-07',
    reason: 'Pending proof',
    idempotencyKey: randomUUID(),
  });
  await leaveCommand(hr, 'review', {
    id: request.id,
    version: 1,
    decision: 'approved',
    reason: 'First review',
  });
  await assert.rejects(
    leaveCommand(refreshedHr2, 'review', {
      id: request.id,
      version: 2,
      decision: 'approved',
      reason: 'Final review',
    }),
    /Medical proof is required/
  );
  await leaveCommand(refreshedHr2, 'review', {
    id: request.id,
    version: 2,
    decision: 'rejected',
    reason: 'Missing evidence',
  });
  const { getLeaveRequests } = await import('../src/modules/hr/leave');
  const mine = await getLeaveRequests(worker, {
    scope: 'mine',
    id: request.id,
  });
  assert.equal(mine.items[0]!.status, 'rejected');
});
