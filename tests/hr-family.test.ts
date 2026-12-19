import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-family-test-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  VITE_APP_URL: 'http://localhost:3000',
  AUTH_SECRET: 'synthetic-family-test-auth-secret',
  CONFIG_ENCRYPTION_KEY: 'synthetic-family-encryption-key-123456789',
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
const d1 = process.env.HR_FAMILY_D1 === '1';
// Load the service modules before starting the local worker so compilation
// cannot leave its proxy idle during startup. No database call occurs here.
if (d1) process.env.DATABASE_PROVIDER = 'd1';
const { db } = await import('../src/core/db');
const { user, session } = await import('../src/config/db/schema');
const { hrAuditLog, hrMembership } =
  await import('../src/config/db/hr-core-schema');
const { hrFamilyMember, hrFamilyCorrection } =
  await import('../src/config/db/hr-family-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const {
  getFamilyPolicy,
  saveFamilyPolicy,
  listFamilyMembers,
  ownFamilyMembers,
  changeFamilyMember,
} = await import('../src/modules/hr/family/service');
const {
  submitFamilyCorrectionCandidate,
  decideFamilyCorrectionCandidate,
  readFamilyCorrectionCandidate,
  listFamilyCorrectionsCandidate,
} = await import('../src/modules/hr/family/correction-candidate');
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
});
async function fixture() {
  const suffix = randomUUID(),
    ids = {
      admin: 'admin-' + suffix,
      hr: 'hr-' + suffix,
      worker: 'worker-' + suffix,
      caseworker: 'case-' + suffix,
    };
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({ id, name: 'Synthetic', email: `${id}@example.test` });
  const company = await createCompany(ids.admin, { name: 'Synthetic' }),
    admin = await getContext(ids.admin, company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic employee',
    status: 'active',
  });
  for (const [id, role, pid] of [
    [ids.hr, 'hr', null],
    [ids.worker, 'employee', person.id],
    [ids.caseworker, 'caseworker', null],
  ] as const)
    await coreCommand(admin, 'member.save', {
      email: `${id}@example.test`,
      role,
      personId: pid,
    });
  return {
    company,
    admin,
    person,
    hr: await getContext(ids.hr, company.id),
    worker: await getContext(ids.worker, company.id),
    caseworker: await getContext(ids.caseworker, company.id),
  };
}
const draft = (personId: string) => ({
  personId,
  name: 'Synthetic family name',
  relation: 'child',
  birthDate: '2016-04-03',
  idempotencyKey: randomUUID(),
});

test('self family read is opt-in, scoped to the bound person and hides archived records', async () => {
  const f = await fixture();
  assert.deepEqual(await ownFamilyMembers(f.worker, {}), {
    companyId: f.company.id,
    personId: f.person.id,
    enabled: false,
    items: [],
    nextCursor: null,
  });
  await assert.rejects(
    ownFamilyMembers(f.worker, { personId: 'someone-else' })
  );
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const first = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const archived = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  await changeFamilyMember(f.hr, 'archive', {
    personId: f.person.id,
    id: archived.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const other = await coreCommand(f.admin, 'person.save', {
    fullName: 'Another employee',
  });
  await changeFamilyMember(f.hr, 'save', draft(other.id));
  const own = await ownFamilyMembers(f.worker, {});
  assert.equal(own.enabled, true);
  assert.deepEqual(
    own.items.map((x) => x.id),
    [first.id]
  );
  assert.equal(own.items[0].personId, f.person.id);
  assert.equal(own.items[0].name, 'Synthetic family name');
  const second = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const page1 = await ownFamilyMembers(f.worker, { limit: 1 });
  assert.ok(page1.nextCursor);
  const page2 = await ownFamilyMembers(f.worker, {
    limit: 1,
    cursor: page1.nextCursor,
  });
  assert.deepEqual(
    new Set([...page1.items, ...page2.items].map((x) => x.id)),
    new Set([first.id, second.id])
  );
  assert.equal(page2.nextCursor, null);
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.company.id));
  const selfAudit = audit.find((x: any) => x.action === 'family.self.list');
  assert.ok(selfAudit);
  assert.doesNotMatch(
    JSON.stringify(selfAudit),
    /Synthetic family name|2016-04-03/
  );
  await saveFamilyPolicy(f.admin, { enabled: false, version: 1 });
  assert.equal((await ownFamilyMembers(f.worker, {})).items.length, 0);
});

test('tenant opt-in, separate role permissions and encrypted idempotent family records', async () => {
  const f = await fixture(),
    other = await fixture();
  assert.deepEqual(await getFamilyPolicy(f.admin), {
    enabled: false,
    version: 0,
    canConfigure: true,
  });
  await assert.rejects(
    listFamilyMembers(f.hr, { personId: f.person.id }),
    /disabled/
  );
  await assert.rejects(
    saveFamilyPolicy(f.hr, { enabled: true, version: 0 }),
    /administrators/
  );
  await assert.rejects(getFamilyPolicy(f.worker));
  await assert.rejects(getFamilyPolicy(f.caseworker));
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  await assert.rejects(
    saveFamilyPolicy(f.admin, { enabled: true, version: 0 }),
    /changed/
  );
  const data = draft(f.person.id),
    created = await changeFamilyMember(f.hr, 'save', data);
  assert.deepEqual(await changeFamilyMember(f.hr, 'save', data), created);
  await assert.rejects(
    changeFamilyMember(f.hr, 'save', { ...data, name: 'Different' }),
    /Idempotency/
  );
  await saveFamilyPolicy(other.admin, { enabled: true, version: 0 });
  await assert.rejects(
    listFamilyMembers(other.admin, { personId: f.person.id })
  );
  const records = await listFamilyMembers(f.hr, { personId: f.person.id });
  assert.equal(records.items.length, 1);
  assert.equal(records.items[0].name, data.name);
  assert.equal(records.items[0].birthDate, data.birthDate);
  const [raw] = await db()
    .select()
    .from(hrFamilyMember)
    .where(eq(hrFamilyMember.id, created.id));
  assert.match(raw.payloadCipher, /^enc:v1:/);
  assert.doesNotMatch(JSON.stringify(raw), /Synthetic family name|2016-04-03/);
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, created.id));
  assert.doesNotMatch(
    JSON.stringify(audit),
    /Synthetic family name|2016-04-03/
  );
  const familyAudit = (
    await db()
      .select()
      .from(hrAuditLog)
      .where(eq(hrAuditLog.companyId, f.company.id))
  ).filter((entry: any) => entry.action.startsWith('family.'));
  assert.ok(familyAudit.some((entry: any) => entry.action === 'family.list'));
  assert.doesNotMatch(
    JSON.stringify(familyAudit),
    /Synthetic family name|2016-04-03/
  );
  const changed = await changeFamilyMember(f.hr, 'save', {
    ...data,
    id: created.id,
    version: created.version,
    name: 'Synthetic corrected',
    idempotencyKey: randomUUID(),
  });
  assert.equal(changed.version, 2);
  await assert.rejects(
    changeFamilyMember(f.hr, 'archive', {
      personId: f.person.id,
      id: created.id,
      version: 1,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  await changeFamilyMember(f.hr, 'archive', {
    personId: f.person.id,
    id: created.id,
    version: 2,
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (await listFamilyMembers(f.hr, { personId: f.person.id })).items.length,
    0
  );
  await saveFamilyPolicy(f.admin, { enabled: false, version: 1 });
  await assert.rejects(
    listFamilyMembers(f.hr, { personId: f.person.id }),
    /disabled/
  );
});

test('family read rechecks session, tenant setting and membership after decryption', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.hr.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    injected = true;
    await q.delete(session).where(eq(session.id, token));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(
      listFamilyMembers(f.hr, { personId: f.person.id }, token)
    );
  } finally {
    q.batch = original;
  }
  assert.ok(injected);
  q.batch = async function (...args: any[]) {
    q.batch = original;
    await q
      .update(hrMembership)
      .set({ active: false })
      .where(
        and(
          eq(hrMembership.companyId, f.company.id),
          eq(hrMembership.userId, f.hr.userId)
        )
      );
    return original.apply(this, args);
  };
  try {
    await assert.rejects(listFamilyMembers(f.hr, { personId: f.person.id }));
  } finally {
    q.batch = original;
  }
});

test('self family disclosure fails when session, membership or setting changes during read', async () => {
  for (const change of ['session', 'membership', 'policy'] as const) {
    const f = await fixture();
    await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
    await changeFamilyMember(f.hr, 'save', draft(f.person.id));
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.worker.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const q = db(),
      original = q.batch;
    let injected = false;
    q.batch = async function (...args: any[]) {
      q.batch = original;
      injected = true;
      if (change === 'session')
        await q.delete(session).where(eq(session.id, token));
      if (change === 'membership')
        await q
          .update(hrMembership)
          .set({ active: false })
          .where(eq(hrMembership.id, f.worker.membershipId));
      if (change === 'policy')
        await saveFamilyPolicy(f.admin, { enabled: false, version: 1 });
      return original.apply(this, args);
    };
    try {
      await assert.rejects(ownFamilyMembers(f.worker, {}, token));
    } finally {
      q.batch = original;
    }
    assert.ok(injected);
  }
});

test('self family read refuses a record archived during decryption', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const created = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    injected = true;
    await changeFamilyMember(f.hr, 'archive', {
      personId: f.person.id,
      id: created.id,
      version: created.version,
      idempotencyKey: randomUUID(),
    });
    return original.apply(this, args);
  };
  try {
    await assert.rejects(ownFamilyMembers(f.worker, {}));
  } finally {
    q.batch = original;
  }
  assert.ok(injected);
  assert.deepEqual((await ownFamilyMembers(f.worker, {})).items, []);
});

test('family writes fail atomically when the tenant turns off the feature', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    injected = true;
    await saveFamilyPolicy(f.admin, { enabled: false, version: 1 });
    return original.apply(this, args);
  };
  try {
    await assert.rejects(changeFamilyMember(f.hr, 'save', draft(f.person.id)));
  } finally {
    q.batch = original;
  }
  assert.ok(injected);
  const rows = await db()
    .select()
    .from(hrFamilyMember)
    .where(eq(hrFamilyMember.personId, f.person.id));
  assert.equal(rows.length, 0);
});

test('family ciphertext cannot be swapped across people or accepted as plaintext', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const other = await coreCommand(f.admin, 'person.save', {
    fullName: 'Another synthetic employee',
  });
  const a = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const b = await changeFamilyMember(f.hr, 'save', draft(other.id));
  const [first] = await db()
    .select()
    .from(hrFamilyMember)
    .where(eq(hrFamilyMember.id, a.id));
  const [second] = await db()
    .select()
    .from(hrFamilyMember)
    .where(eq(hrFamilyMember.id, b.id));
  await db()
    .update(hrFamilyMember)
    .set({ payloadCipher: second.payloadCipher })
    .where(eq(hrFamilyMember.id, first.id));
  await assert.rejects(
    listFamilyMembers(f.hr, { personId: f.person.id }),
    /unavailable/
  );
  await assert.rejects(
    db()
      .update(hrFamilyMember)
      .set({ payloadCipher: '{"name":"plaintext"}' })
      .where(eq(hrFamilyMember.id, first.id))
  );
  await assert.rejects(
    listFamilyMembers(f.hr, { personId: f.person.id }),
    /unavailable/
  );
  await assert.rejects(
    changeFamilyMember(f.hr, 'archive', {
      personId: f.person.id,
      id: first.id,
      version: first.version,
      idempotencyKey: randomUUID(),
    }),
    /unavailable/
  );
});

test('test-gated family correction HTTP connects employee submission and independent review', async () => {
  const f = await fixture(),
    other = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const member = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const { GET, POST } =
    await import('../src/routes/api/hr/family-correction-candidate');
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
  const worker = await cookieFor(f.worker.userId),
    hr = await cookieFor(f.hr.userId),
    hrOtherSession = await cookieFor(f.hr.userId),
    outsider = await cookieFor(other.admin.userId);
  const get = (cookie: string, query: Record<string, string>) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/family-correction-candidate?${new URLSearchParams(query)}`,
        { headers: { cookie } }
      ),
    });
  const post = (
    cookie: string,
    action: string,
    data: unknown,
    origin = 'http://localhost:3000'
  ) =>
    POST({
      request: new Request(
        'http://localhost:3000/api/hr/family-correction-candidate',
        {
          method: 'POST',
          headers: { cookie, origin, 'content-type': 'application/json' },
          body: JSON.stringify({ companyId: f.company.id, action, data }),
        }
      ),
    });
  const command = {
    memberId: member.id,
    memberVersion: 1,
    proposed: {
      name: 'Synthetic corrected',
      relation: 'child',
      birthDate: '2015-01-02',
    },
    reason: 'Correct typo',
    idempotencyKey: randomUUID(),
  };
  const capabilityQuery = {
    companyId: f.company.id,
    mode: 'self',
    view: 'capability',
  };
  const writeCapabilityQuery = { ...capabilityQuery, view: 'write-capability' };
  delete process.env.HR_FAMILY_CORRECTION_TEST_GATE;
  assert.equal((await get(worker, capabilityQuery)).status, 404);
  assert.equal((await get(worker, writeCapabilityQuery)).status, 404);
  assert.equal((await post(worker, 'submit', command)).status, 404);
  process.env.HR_FAMILY_CORRECTION_TEST_GATE = '1';
  try {
    process.env.NODE_ENV = 'production';
    assert.equal((await get(worker, capabilityQuery)).status, 404);
    assert.equal((await get(worker, writeCapabilityQuery)).status, 404);
    assert.equal((await post(worker, 'submit', command)).status, 404);
    process.env.NODE_ENV = 'test';
    assert.equal((await get('', capabilityQuery)).status, 401);
    assert.equal((await get(outsider, capabilityQuery)).status, 403);
    assert.equal((await get(outsider, writeCapabilityQuery)).status, 403);
    assert.equal(
      (await get(worker, { ...capabilityQuery, mode: 'review' })).status,
      400
    );
    const capability = await get(worker, capabilityQuery);
    assert.equal(capability.status, 200);
    assert.match(capability.headers.get('cache-control') || '', /no-store/);
    assert.deepEqual(((await capability.json()) as any).data, {
      version: 1,
      companyId: f.company.id,
      userId: f.worker.userId,
      personId: f.person.id,
    });
    const writeCapability = await get(worker, writeCapabilityQuery);
    assert.equal(writeCapability.status, 200);
    assert.deepEqual(((await writeCapability.json()) as any).data, {
      version: 1,
      companyId: f.company.id,
      userId: f.worker.userId,
      personId: f.person.id,
    });
    assert.equal((await post('', 'submit', command)).status, 401);
    assert.equal(
      (await post(worker, 'submit', command, 'https://attacker.example'))
        .status,
      403
    );
    const response = await post(worker, 'submit', command);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') || '', /no-store/);
    const created = ((await response.json()) as any).data;
    const confirmed = await post(worker, 'recover', {
      operation: 'submit',
      requestKey: command.idempotencyKey,
    });
    assert.equal(confirmed.status, 200);
    assert.match(confirmed.headers.get('cache-control') || '', /no-store/);
    assert.deepEqual(((await confirmed.json()) as any).data, {
      outcome: 'confirmed',
      operation: 'submit',
      requestId: created.id,
      version: 1,
    });
    assert.deepEqual(
      (
        (await (
          await post(worker, 'recover', {
            operation: 'cancel',
            requestKey: command.idempotencyKey,
          })
        ).json()) as any
      ).data,
      { outcome: 'unresolved' }
    );
    assert.deepEqual(
      (
        (await (
          await post(worker, 'recover', {
            operation: 'submit',
            requestKey: randomUUID(),
          })
        ).json()) as any
      ).data,
      { outcome: 'unresolved' }
    );
    assert.equal(
      (
        await post(outsider, 'recover', {
          operation: 'submit',
          requestKey: command.idempotencyKey,
        })
      ).status,
      403
    );
    const otherUser = `synthetic-other-${randomUUID()}`;
    await db()
      .insert(user)
      .values({
        id: otherUser,
        name: 'Synthetic other',
        email: `${otherUser}@example.test`,
      });
    const otherPerson = await coreCommand(f.admin, 'person.save', {
      fullName: 'Synthetic other employee',
      status: 'active',
    });
    await coreCommand(f.admin, 'member.save', {
      email: `${otherUser}@example.test`,
      role: 'employee',
      personId: otherPerson.id,
    });
    const otherCookie = await cookieFor(otherUser);
    assert.deepEqual(
      (
        (await (
          await post(otherCookie, 'recover', {
            operation: 'submit',
            requestKey: command.idempotencyKey,
          })
        ).json()) as any
      ).data,
      { outcome: 'unresolved' }
    );
    assert.deepEqual(
      ((await (await post(worker, 'submit', command)).json()) as any).data,
      created
    );
    const query = {
      companyId: f.company.id,
      mode: 'review',
      view: 'detail',
      id: created.id,
    };
    assert.equal((await get(worker, query)).status, 403);
    assert.equal((await get(outsider, query)).status, 403);
    const list = await get(hr, {
      companyId: f.company.id,
      mode: 'review',
      view: 'list',
    });
    assert.equal(list.status, 200);
    const { pageSchema, detailSchema } =
      await import('../src/blocks/hr/workspace/family-correction-review-candidate');
    assert.equal(
      pageSchema.parse(((await list.json()) as any).data).items[0].id,
      created.id
    );
    const detailResponse = await get(hr, query);
    assert.equal(detailResponse.status, 200);
    const detail = detailSchema.parse(
      ((await detailResponse.json()) as any).data
    );
    assert.equal(detail.proposed.name, 'Synthetic corrected');
    const decision = {
      id: created.id,
      version: 1,
      decision: 'approve',
      reason: 'Verified',
      snapshotFingerprint: detail.snapshotFingerprint,
      idempotencyKey: randomUUID(),
    };
    assert.equal((await post(hrOtherSession, 'decide', decision)).ok, false);
    assert.equal(
      (await ownFamilyMembers(f.worker, {})).items[0].name,
      'Synthetic family name'
    );
    assert.equal((await post(hr, 'decide', decision)).status, 200);
    assert.equal((await post(hr, 'decide', decision)).status, 200);
    assert.equal(
      (await ownFamilyMembers(f.worker, {})).items[0].name,
      'Synthetic corrected'
    );
    const history = await get(worker, {
      companyId: f.company.id,
      mode: 'self',
      view: 'detail',
      id: created.id,
    });
    assert.equal(history.status, 200);
    const { familyHistoryDetailSchema, familyHistoryPageSchema } =
      await import('../src/blocks/hr/profile-change/family-correction-history-candidate');
    const ownDetail = familyHistoryDetailSchema.parse(
      ((await history.json()) as any).data
    );
    assert.equal(ownDetail.status, 'approved');
    assert.equal(ownDetail.review?.reason, 'Verified');
    const ownList = await get(worker, {
      companyId: f.company.id,
      mode: 'self',
      view: 'list',
      status: 'closed',
    });
    assert.equal(
      familyHistoryPageSchema.parse(((await ownList.json()) as any).data)
        .items[0].id,
      created.id
    );
    const next = (
      (await (
        await post(worker, 'submit', {
          ...command,
          memberVersion: 2,
          proposed: { ...command.proposed, name: 'Second synthetic change' },
          idempotencyKey: randomUUID(),
        })
      ).json()) as any
    ).data;
    const withdrawal = {
      id: next.id,
      version: 1,
      decision: 'cancel',
      reason: 'No longer needed',
      idempotencyKey: randomUUID(),
    };
    assert.equal((await post(worker, 'decide', withdrawal)).status, 200);
    assert.equal((await post(worker, 'decide', withdrawal)).status, 200);
    const cancelled = await get(worker, {
      companyId: f.company.id,
      mode: 'self',
      view: 'detail',
      id: next.id,
    });
    const cancelledDetail = familyHistoryDetailSchema.parse(
      ((await cancelled.json()) as any).data
    );
    assert.equal(cancelledDetail.status, 'cancelled');
    assert.equal(cancelledDetail.review?.reason, 'No longer needed');
    assert.deepEqual(
      (
        (await (
          await post(worker, 'recover', {
            operation: 'cancel',
            requestKey: withdrawal.idempotencyKey,
          })
        ).json()) as any
      ).data,
      {
        outcome: 'confirmed',
        operation: 'cancel',
        requestId: next.id,
        version: 2,
      }
    );
    const token = decodeURIComponent(worker.split('=')[1]).split('.')[0];
    const q = db(),
      originalBatch = q.batch;
    const auditsBefore = await q
      .select()
      .from(hrAuditLog)
      .where(eq(hrAuditLog.companyId, f.company.id));
    let revoked = false;
    q.batch = async function (statements: any[]) {
      if (!revoked) {
        revoked = true;
        await q.delete(session).where(eq(session.id, token));
      }
      return originalBatch.call(q, statements);
    };
    try {
      assert.equal(
        (
          await post(worker, 'recover', {
            operation: 'submit',
            requestKey: command.idempotencyKey,
          })
        ).ok,
        false
      );
      assert.equal(revoked, true);
    } finally {
      q.batch = originalBatch;
    }
    assert.equal(
      (
        await q
          .select()
          .from(hrAuditLog)
          .where(eq(hrAuditLog.companyId, f.company.id))
      ).length,
      auditsBefore.length
    );
    const refreshedCookie = await cookieFor(f.worker.userId);
    const { hrOperationReceipt } =
      await import('../src/config/db/hr-operations-schema');
    let tampered = false;
    q.batch = async function (statements: any[]) {
      if (!tampered) {
        tampered = true;
        await q
          .update(hrOperationReceipt)
          .set({ resultJson: JSON.stringify({ id: randomUUID(), version: 1 }) })
          .where(eq(hrOperationReceipt.requestKey, command.idempotencyKey));
      }
      return originalBatch.call(q, statements);
    };
    try {
      assert.equal(
        (
          await post(refreshedCookie, 'recover', {
            operation: 'submit',
            requestKey: command.idempotencyKey,
          })
        ).ok,
        false
      );
      assert.equal(tampered, true);
    } finally {
      q.batch = originalBatch;
    }
  } finally {
    delete process.env.HR_FAMILY_CORRECTION_TEST_GATE;
    process.env.NODE_ENV = 'test';
  }
});

test('family HTTP enforces sessions, tenant isolation and origin before writes', async () => {
  const f = await fixture(),
    other = await fixture();
  const { GET, POST } = await import('../src/routes/api/hr/family');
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
  const admin = await cookieFor(f.admin.userId),
    worker = await cookieFor(f.worker.userId),
    hr = await cookieFor(f.hr.userId);
  const url = (q: Record<string, string>) =>
    `http://localhost:3000/api/hr/family?${new URLSearchParams(q)}`;
  const get = (cookie: string, q: Record<string, string>) =>
    GET({
      request: new Request(url(q), { headers: cookie ? { cookie } : {} }),
    });
  const post = (
    cookie: string,
    body: unknown,
    origin = 'http://localhost:3000'
  ) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/family', {
        method: 'POST',
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  assert.equal(
    (await get('', { companyId: f.company.id, view: 'policy' })).status,
    401
  );
  assert.equal(
    (await get(worker, { companyId: f.company.id, view: 'policy' })).status,
    403
  );
  assert.equal(
    (await get(admin, { companyId: other.company.id, view: 'policy' })).status,
    403
  );
  assert.equal(
    (
      await post(
        admin,
        {
          companyId: f.company.id,
          action: 'policy.save',
          data: { enabled: true, version: 0 },
        },
        'https://attacker.example'
      )
    ).status,
    403
  );
  assert.equal(
    (
      await post(admin, {
        companyId: f.company.id,
        action: 'policy.save',
        data: { enabled: true, version: 0 },
      })
    ).status,
    200
  );
  const response = await post(hr, {
    companyId: f.company.id,
    action: 'member.save',
    data: draft(f.person.id),
  });
  assert.equal(response.status, 200);
  const created = ((await response.json()) as any).data;
  const list = await get(hr, {
    companyId: f.company.id,
    view: 'list',
    personId: f.person.id,
  });
  assert.equal(list.status, 200);
  assert.match(list.headers.get('cache-control') || '', /no-store/);
  assert.equal(((await list.json()) as any).data.items.length, 1);
  const self = await get(worker, { companyId: f.company.id, view: 'mine' });
  assert.equal(self.status, 200);
  assert.match(self.headers.get('cache-control') || '', /no-store/);
  assert.equal(((await self.json()) as any).data.items[0].id, created.id);
  assert.equal(
    (
      await get(worker, {
        companyId: f.company.id,
        view: 'mine',
        personId: f.person.id,
      })
    ).status,
    400
  );
  assert.equal(
    (
      await get(worker, {
        companyId: f.company.id,
        view: 'mine',
        status: 'archived',
      })
    ).status,
    400
  );
  assert.equal(
    (await get(worker, { companyId: other.company.id, view: 'mine' })).status,
    403
  );
  const archived = await post(hr, {
    companyId: f.company.id,
    action: 'member.archive',
    data: {
      personId: f.person.id,
      id: created.id,
      version: created.version,
      idempotencyKey: randomUUID(),
    },
  });
  assert.equal(archived.status, 200);
  const archivedData = ((await archived.json()) as any).data;
  const archivedList = await get(hr, {
    companyId: f.company.id,
    view: 'list',
    personId: f.person.id,
    status: 'archived',
  });
  assert.equal(
    ((await archivedList.json()) as any).data.items[0].id,
    created.id
  );
  assert.equal(
    (
      await post(hr, {
        companyId: f.company.id,
        action: 'member.restore',
        data: {
          personId: f.person.id,
          id: created.id,
          version: archivedData.version,
          idempotencyKey: randomUUID(),
        },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await get(worker, {
        companyId: f.company.id,
        view: 'list',
        personId: f.person.id,
      })
    ).status,
    403
  );
});

test('family idempotency and optimistic version prevent duplicate and conflicting writes', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const input = draft(f.person.id);
  const attempts = await Promise.allSettled([
    changeFamilyMember(f.hr, 'save', input),
    changeFamilyMember(f.hr, 'save', input),
  ]);
  const successful = attempts.filter(
    (r): r is PromiseFulfilledResult<{ id: string; version: number }> =>
      r.status === 'fulfilled'
  );
  assert.ok(successful.length >= 1);
  assert.ok(successful.every((r) => r.value.id === successful[0].value.id));
  const retry = await changeFamilyMember(f.hr, 'save', input);
  assert.equal(retry.id, successful[0].value.id);
  const stored = await db()
    .select()
    .from(hrFamilyMember)
    .where(eq(hrFamilyMember.personId, f.person.id));
  assert.equal(stored.length, 1);
  const updates = await Promise.allSettled(
    ['One', 'Two'].map((name) =>
      changeFamilyMember(f.hr, 'save', {
        ...input,
        id: retry.id,
        version: retry.version,
        name,
        idempotencyKey: randomUUID(),
      })
    )
  );
  assert.equal(updates.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(
    (await listFamilyMembers(f.hr, { personId: f.person.id })).items[0].version,
    2
  );
});

test('family read refuses records changed or disabled after decryption', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const created = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const q = db(),
    original = q.batch;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    await q
      .update(hrFamilyMember)
      .set({ version: 2 })
      .where(eq(hrFamilyMember.id, created.id));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(
      listFamilyMembers(f.hr, { personId: f.person.id }),
      /changed/
    );
  } finally {
    q.batch = original;
  }
  q.batch = async function (...args: any[]) {
    q.batch = original;
    await saveFamilyPolicy(f.admin, { enabled: false, version: 1 });
    return original.apply(this, args);
  };
  try {
    await assert.rejects(listFamilyMembers(f.hr, { personId: f.person.id }));
  } finally {
    q.batch = original;
  }
});

test('family secret loss and role permission revocation fail closed', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const secret = process.env.CONFIG_ENCRYPTION_KEY!;
  try {
    process.env.CONFIG_ENCRYPTION_KEY =
      'different-family-test-secret-123456789';
    await assert.rejects(
      listFamilyMembers(f.hr, { personId: f.person.id }),
      /unavailable/
    );
  } finally {
    process.env.CONFIG_ENCRYPTION_KEY = secret;
  }
  const { saveTenantRole } =
    await import('../src/modules/hr/tenant-templates/service');
  const { permissionsForRole } = await import('../src/config/hr/permissions');
  await saveTenantRole(f.admin, {
    role: 'hr',
    version: 0,
    permissions: permissionsForRole('hr').filter(
      (p: string) => p !== 'family.read'
    ),
  });
  const fresh = await getContext(f.hr.userId, f.company.id);
  assert.equal(fresh.permissions.includes('family.read'), false);
  await assert.rejects(listFamilyMembers(fresh, { personId: f.person.id }));
  await assert.rejects(changeFamilyMember(fresh, 'save', draft(f.person.id)));
  await assert.rejects(listFamilyMembers(f.hr, { personId: f.person.id }));
});

test('archived family records restore with isolated permissions, version and idempotency', async () => {
  const f = await fixture(),
    other = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  await saveFamilyPolicy(other.admin, { enabled: true, version: 0 });
  const created = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const archived = await changeFamilyMember(f.hr, 'archive', {
    personId: f.person.id,
    id: created.id,
    version: created.version,
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (await listFamilyMembers(f.hr, { personId: f.person.id })).items.length,
    0
  );
  assert.equal(
    (
      await listFamilyMembers(f.hr, {
        personId: f.person.id,
        status: 'archived',
      })
    ).items[0].id,
    created.id
  );
  const op = {
    personId: f.person.id,
    id: created.id,
    version: archived.version,
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(changeFamilyMember(other.admin, 'restore', op));
  await assert.rejects(
    changeFamilyMember(f.hr, 'restore', {
      ...op,
      version: created.version,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  const restored = await changeFamilyMember(f.hr, 'restore', op);
  assert.deepEqual(await changeFamilyMember(f.hr, 'restore', op), restored);
  assert.equal(restored.version, archived.version + 1);
  assert.equal(
    (await listFamilyMembers(f.hr, { personId: f.person.id })).items[0].id,
    created.id
  );
  assert.equal(
    (
      await listFamilyMembers(f.hr, {
        personId: f.person.id,
        status: 'archived',
      })
    ).items.length,
    0
  );
  await assert.rejects(
    changeFamilyMember(f.hr, 'restore', {
      ...op,
      version: restored.version,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  const secondArchive = await changeFamilyMember(f.hr, 'archive', {
    ...op,
    version: restored.version,
    idempotencyKey: randomUUID(),
  });
  await saveFamilyPolicy(f.admin, { enabled: false, version: 1 });
  await assert.rejects(
    changeFamilyMember(f.hr, 'restore', {
      ...op,
      version: secondArchive.version,
      idempotencyKey: randomUUID(),
    }),
    /disabled/
  );
  await saveFamilyPolicy(f.admin, { enabled: true, version: 2 });
  const attempts = await Promise.allSettled(
    Array.from({ length: 2 }, () =>
      changeFamilyMember(f.hr, 'restore', {
        ...op,
        version: secondArchive.version,
        idempotencyKey: randomUUID(),
      })
    )
  );
  assert.equal(attempts.filter((v) => v.status === 'fulfilled').length, 1);
  assert.equal(attempts.filter((v) => v.status === 'rejected').length, 1);
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, created.id));
  assert.ok(audit.some((entry: any) => entry.action === 'family.restore'));
  assert.doesNotMatch(
    JSON.stringify(audit),
    /Synthetic family name|2016-04-03/
  );
  const { saveTenantRole } =
    await import('../src/modules/hr/tenant-templates/service');
  const { permissionsForRole } = await import('../src/config/hr/permissions');
  await saveTenantRole(f.admin, {
    role: 'hr',
    version: 0,
    permissions: permissionsForRole('hr').filter(
      (p: string) => p !== 'family.write'
    ),
  });
  const readonly = await getContext(f.hr.userId, f.company.id);
  assert.equal(
    (await listFamilyMembers(readonly, { personId: f.person.id })).items.length,
    1
  );
  await assert.rejects(
    listFamilyMembers(readonly, { personId: f.person.id, status: 'archived' })
  );
  await assert.rejects(changeFamilyMember(readonly, 'restore', op));
  await assert.rejects(
    listFamilyMembers(f.hr, { personId: f.person.id, status: 'archived' })
  );
});

test('family listing paginates stable same-timestamp records without crossing person or tenant', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const { encryptSecret } = await import('../src/lib/crypto');
  const rows = await Promise.all(
    Array.from({ length: 28 }, async (_, n) => {
      const id = randomUUID();
      return {
        id,
        companyId: f.company.id,
        personId: f.person.id,
        payloadCipher: await encryptSecret(
          JSON.stringify({
            companyId: f.company.id,
            personId: f.person.id,
            id,
            data: {
              name: `Synthetic ${n}`,
              relation: 'child',
              birthDate: null,
            },
          })
        ),
        status: 'active',
        version: 1,
        createdBy: f.hr.userId,
        createdAt: 1000,
        updatedAt: 1000,
      };
    })
  );
  // Keep fixture inserts within D1 binding limits; this is not a bulk API.
  for (let i = 0; i < rows.length; i += 8)
    await db()
      .insert(hrFamilyMember)
      .values(rows.slice(i, i + 8));
  const a = await listFamilyMembers(f.hr, { personId: f.person.id, limit: 25 });
  assert.equal(a.items.length, 25);
  assert.ok(a.nextCursor);
  const b = await listFamilyMembers(f.hr, {
    personId: f.person.id,
    limit: 25,
    cursor: a.nextCursor,
  });
  assert.equal(b.items.length, 3);
  assert.equal(b.nextCursor, null);
  assert.equal(new Set([...a.items, ...b.items].map((r) => r.id)).size, 28);
});

test('family correction candidate keeps data encrypted until independent approval and is idempotent', async () => {
  const f = await fixture(),
    other = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  await saveFamilyPolicy(other.admin, { enabled: true, version: 0 });
  const original = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const command = {
    memberId: original.id,
    memberVersion: 1,
    proposed: {
      name: 'Corrected synthetic',
      relation: 'child',
      birthDate: '2015-01-02',
    },
    reason: 'Correct typo',
    idempotencyKey: randomUUID(),
  };
  const created = await submitFamilyCorrectionCandidate(f.worker, command);
  assert.deepEqual(
    await submitFamilyCorrectionCandidate(f.worker, command),
    created
  );
  await assert.rejects(
    submitFamilyCorrectionCandidate(f.worker, {
      ...command,
      reason: 'Different',
    })
  );
  await assert.rejects(
    submitFamilyCorrectionCandidate(other.worker, {
      ...command,
      idempotencyKey: randomUUID(),
    })
  );
  await assert.rejects(
    submitFamilyCorrectionCandidate(f.worker, {
      ...command,
      idempotencyKey: randomUUID(),
    }),
    /A family correction is already pending for this member\./
  );
  assert.equal(
    (await ownFamilyMembers(f.worker, {})).items[0].name,
    'Synthetic family name'
  );
  const [row] = await db()
    .select()
    .from(hrFamilyCorrection)
    .where(eq(hrFamilyCorrection.id, created.id));
  assert.match(row.proposalCipher, /^enc:v1:/);
  assert.doesNotMatch(
    JSON.stringify(row),
    /Corrected synthetic|2015-01-02|Correct typo/
  );
  await assert.rejects(
    decideFamilyCorrectionCandidate(f.worker, {
      id: created.id,
      version: 1,
      decision: 'approve',
      reason: 'No',
      snapshotFingerprint: '0'.repeat(64),
      idempotencyKey: randomUUID(),
    })
  );
  await assert.rejects(
    decideFamilyCorrectionCandidate(other.admin, {
      id: created.id,
      version: 1,
      decision: 'approve',
      reason: 'No',
      snapshotFingerprint: '0'.repeat(64),
      idempotencyKey: randomUUID(),
    })
  );
  const detail = await readFamilyCorrectionCandidate(
    f.hr,
    { id: created.id },
    'review'
  );
  assert.equal(detail.before.name, 'Synthetic family name');
  assert.equal(detail.personName, 'Synthetic employee');
  assert.equal(detail.proposed.name, 'Corrected synthetic');
  assert.equal(detail.stale, false);
  await assert.rejects(
    readFamilyCorrectionCandidate(f.worker, { id: created.id }, 'review')
  );
  await assert.rejects(
    readFamilyCorrectionCandidate(other.admin, { id: created.id }, 'review')
  );
  const review = {
    id: created.id,
    version: 1,
    decision: 'approve',
    reason: 'Verified',
    snapshotFingerprint: detail.snapshotFingerprint,
    idempotencyKey: randomUUID(),
  };
  const decided = await decideFamilyCorrectionCandidate(f.hr, review);
  assert.deepEqual(
    await decideFamilyCorrectionCandidate(f.hr, review),
    decided
  );
  assert.equal(
    (await ownFamilyMembers(f.worker, {})).items[0].name,
    'Corrected synthetic'
  );
  const [done] = await db()
    .select()
    .from(hrFamilyCorrection)
    .where(eq(hrFamilyCorrection.id, created.id));
  assert.equal(done.status, 'approved');
  assert.equal(done.reviewerId, f.hr.userId);
  assert.match(done.reviewCipher!, /^enc:v1:/);
  assert.equal(
    (await listFamilyCorrectionsCandidate(f.worker, {}, 'self')).items.length,
    0
  );
  const history = await listFamilyCorrectionsCandidate(
    f.worker,
    { status: 'closed' },
    'self'
  );
  assert.equal(history.items[0].status, 'approved');
  assert.doesNotMatch(
    JSON.stringify(history),
    /Corrected synthetic|Correct typo|Verified/
  );
  const employeeHistory = await readFamilyCorrectionCandidate(
    f.worker,
    { id: created.id },
    'self'
  );
  assert.equal(employeeHistory.status, 'approved');
  assert.equal(employeeHistory.review?.reason, 'Verified');
  assert.equal(employeeHistory.review?.decision, 'approve');
  assert.equal(employeeHistory.stale, null);
  assert.equal(employeeHistory.snapshotFingerprint, undefined);
  const hrHistory = await readFamilyCorrectionCandidate(
    f.hr,
    { id: created.id },
    'review'
  );
  assert.equal(hrHistory.personName, 'Synthetic employee');
  assert.equal(hrHistory.snapshotFingerprint, undefined);
  assert.equal(
    (
      await listFamilyCorrectionsCandidate(
        other.admin,
        { status: 'closed' },
        'review'
      )
    ).items.length,
    0
  );
  await assert.rejects(
    readFamilyCorrectionCandidate(other.admin, { id: created.id }, 'review')
  );
  const next = await submitFamilyCorrectionCandidate(f.worker, {
    ...command,
    memberVersion: 2,
    proposed: { ...command.proposed, name: 'Another correction' },
    idempotencyKey: randomUUID(),
  });
  assert.notEqual(next.id, created.id);
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.company.id));
  assert.doesNotMatch(
    JSON.stringify(audits),
    /Corrected synthetic|2015-01-02|Correct typo|Verified/
  );
});

test('family correction rejects a draft created before HR updated the source', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const member = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  await changeFamilyMember(f.hr, 'save', {
    personId: f.person.id,
    id: member.id,
    version: 1,
    name: 'Updated by HR',
    relation: 'child',
    birthDate: null,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    submitFamilyCorrectionCandidate(f.worker, {
      memberId: member.id,
      memberVersion: 1,
      proposed: {
        name: 'Older employee draft',
        relation: 'child',
        birthDate: null,
      },
      reason: 'Synthetic stale correction',
      idempotencyKey: randomUUID(),
    })
  );
  const rows = await db()
    .select()
    .from(hrFamilyCorrection)
    .where(eq(hrFamilyCorrection.memberId, member.id));
  assert.equal(rows.length, 0);
  const current = (await ownFamilyMembers(f.worker, {})).items[0];
  assert.equal(current.name, 'Updated by HR');
  assert.equal(current.version, 2);
});

test('family correction candidate rejects stale source and concurrent decisions', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const member = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const request = await submitFamilyCorrectionCandidate(f.worker, {
    memberId: member.id,
    memberVersion: 1,
    proposed: {
      name: 'Corrected synthetic',
      relation: 'child',
      birthDate: null,
    },
    reason: 'Correction',
    idempotencyKey: randomUUID(),
  });
  const snapshot = (
    await readFamilyCorrectionCandidate(f.hr, { id: request.id }, 'review')
  ).snapshotFingerprint;
  const decide = (decision: 'approve' | 'reject') =>
    decideFamilyCorrectionCandidate(f.hr, {
      id: request.id,
      version: 1,
      decision,
      reason: 'Reviewed',
      snapshotFingerprint: snapshot,
      idempotencyKey: randomUUID(),
    });
  const outcomes = await Promise.allSettled([
    decide('approve'),
    decide('reject'),
  ]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  const [row] = await db()
    .select()
    .from(hrFamilyCorrection)
    .where(eq(hrFamilyCorrection.id, request.id));
  assert.ok(['approved', 'rejected'].includes(row.status));
  const current = (await ownFamilyMembers(f.worker, {})).items[0];
  assert.equal(
    current.name,
    row.status === 'approved' ? 'Corrected synthetic' : 'Synthetic family name'
  );
  const next = await submitFamilyCorrectionCandidate(f.worker, {
    memberId: member.id,
    memberVersion: current.version,
    proposed: { name: 'Second synthetic', relation: 'child', birthDate: null },
    reason: 'Correction',
    idempotencyKey: randomUUID(),
  });
  const staleSnapshot = (
    await readFamilyCorrectionCandidate(f.admin, { id: next.id }, 'review')
  ).snapshotFingerprint;
  await changeFamilyMember(f.hr, 'save', {
    personId: f.person.id,
    id: member.id,
    version: current.version,
    name: 'HR correction',
    relation: 'child',
    birthDate: null,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    decideFamilyCorrectionCandidate(f.admin, {
      id: next.id,
      version: 1,
      decision: 'approve',
      reason: 'Reviewed',
      snapshotFingerprint: staleSnapshot,
      idempotencyKey: randomUUID(),
    })
  );
  assert.equal(
    (await readFamilyCorrectionCandidate(f.admin, { id: next.id }, 'review'))
      .stale,
    true
  );
  assert.equal(
    (await ownFamilyMembers(f.worker, {})).items[0].name,
    'HR correction'
  );
  const cancel = {
    id: next.id,
    version: 1,
    decision: 'cancel',
    reason: 'No longer needed',
    idempotencyKey: randomUUID(),
  };
  const cancelled = await decideFamilyCorrectionCandidate(f.worker, cancel);
  assert.deepEqual(
    await decideFamilyCorrectionCandidate(f.worker, cancel),
    cancelled
  );
  const [closed] = await db()
    .select()
    .from(hrFamilyCorrection)
    .where(eq(hrFamilyCorrection.id, next.id));
  assert.equal(closed.status, 'cancelled');
  const cancelledHistory = await readFamilyCorrectionCandidate(
    f.worker,
    { id: next.id },
    'self'
  );
  assert.equal(cancelledHistory.review?.decision, 'cancel');
  assert.equal(cancelledHistory.review?.reason, 'No longer needed');
  const currentAgain = (await ownFamilyMembers(f.worker, {})).items[0];
  await submitFamilyCorrectionCandidate(f.worker, {
    memberId: member.id,
    memberVersion: currentAgain.version,
    proposed: { name: 'Fresh correction', relation: 'child', birthDate: null },
    reason: 'Correction',
    idempotencyKey: randomUUID(),
  });
});

test('family correction candidate fails closed when policy or source changes during commit', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const member = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const request = {
    memberId: member.id,
    memberVersion: 1,
    proposed: { name: 'Correction', relation: 'child', birthDate: null },
    reason: 'Fix',
    idempotencyKey: randomUUID(),
  };
  const q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    injected = true;
    await saveFamilyPolicy(f.admin, { enabled: false, version: 1 });
    return original.apply(this, args);
  };
  try {
    await assert.rejects(submitFamilyCorrectionCandidate(f.worker, request));
  } finally {
    q.batch = original;
  }
  assert.ok(injected);
  assert.equal(
    (
      await q
        .select()
        .from(hrFamilyCorrection)
        .where(eq(hrFamilyCorrection.companyId, f.company.id))
    ).length,
    0
  );
  await saveFamilyPolicy(f.admin, { enabled: true, version: 2 });
  const created = await submitFamilyCorrectionCandidate(f.worker, {
    ...request,
    idempotencyKey: randomUUID(),
  });
  const guardedSnapshot = (
    await readFamilyCorrectionCandidate(f.admin, { id: created.id }, 'review')
  ).snapshotFingerprint;
  injected = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    injected = true;
    await changeFamilyMember(f.hr, 'save', {
      personId: f.person.id,
      id: member.id,
      version: 1,
      name: 'HR update',
      relation: 'child',
      birthDate: null,
      idempotencyKey: randomUUID(),
    });
    return original.apply(this, args);
  };
  try {
    await assert.rejects(
      decideFamilyCorrectionCandidate(f.admin, {
        id: created.id,
        version: 1,
        decision: 'approve',
        reason: 'Verified',
        snapshotFingerprint: guardedSnapshot,
        idempotencyKey: randomUUID(),
      })
    );
  } finally {
    q.batch = original;
  }
  assert.ok(injected);
  const [row] = await q
    .select()
    .from(hrFamilyCorrection)
    .where(eq(hrFamilyCorrection.id, created.id));
  assert.equal(row.status, 'pending');
  assert.equal(
    (await ownFamilyMembers(f.worker, {})).items[0].name,
    'HR update'
  );
});

test('corrupted family correction cannot be approved but can be withdrawn by its owner', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const member = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const request = await submitFamilyCorrectionCandidate(f.worker, {
    memberId: member.id,
    memberVersion: 1,
    proposed: { name: 'Correction', relation: 'child', birthDate: null },
    reason: 'Fix',
    idempotencyKey: randomUUID(),
  });
  const snapshot = (
    await readFamilyCorrectionCandidate(f.hr, { id: request.id }, 'review')
  ).snapshotFingerprint;
  await db()
    .update(hrFamilyCorrection)
    .set({ proposalCipher: 'enc:v1:invalid' })
    .where(eq(hrFamilyCorrection.id, request.id));
  await assert.rejects(
    decideFamilyCorrectionCandidate(f.hr, {
      id: request.id,
      version: 1,
      decision: 'approve',
      reason: 'Review',
      snapshotFingerprint: snapshot,
      idempotencyKey: randomUUID(),
    })
  );
  assert.equal(
    (await ownFamilyMembers(f.worker, {})).items[0].name,
    'Synthetic family name'
  );
  await decideFamilyCorrectionCandidate(f.worker, {
    id: request.id,
    version: 1,
    decision: 'cancel',
    reason: 'Withdraw',
    idempotencyKey: randomUUID(),
  });
  const [row] = await db()
    .select()
    .from(hrFamilyCorrection)
    .where(eq(hrFamilyCorrection.id, request.id));
  assert.equal(row.status, 'cancelled');
});

test('family correction receipt cannot be recovered after employee is rebound', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const member = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const input = {
    memberId: member.id,
    memberVersion: 1,
    proposed: { name: 'Correction', relation: 'child', birthDate: null },
    reason: 'Fix',
    idempotencyKey: randomUUID(),
  };
  await submitFamilyCorrectionCandidate(f.worker, input);
  const other = await coreCommand(f.admin, 'person.save', {
    fullName: 'Another synthetic',
  });
  await db()
    .update(hrMembership)
    .set({
      personId: other.id,
      version: f.worker.authorization.membershipVersion + 1,
    })
    .where(eq(hrMembership.id, f.worker.membershipId));
  const rebound = await getContext(f.worker.userId, f.company.id);
  await assert.rejects(submitFamilyCorrectionCandidate(rebound, input));
});

test('family correction candidate queue is scoped and review snapshots are session-bound', async () => {
  const f = await fixture(),
    other = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  await saveFamilyPolicy(other.admin, { enabled: true, version: 0 });
  const first = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const second = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const make = (id: string) =>
    submitFamilyCorrectionCandidate(f.worker, {
      memberId: id,
      memberVersion: 1,
      proposed: {
        name: 'Corrected synthetic',
        relation: 'child',
        birthDate: null,
      },
      reason: 'Correct typo',
      idempotencyKey: randomUUID(),
    });
  const one = await make(first.id),
    two = await make(second.id);
  const page1 = await listFamilyCorrectionsCandidate(
    f.worker,
    { limit: 1 },
    'self'
  );
  assert.ok(page1.nextCursor);
  const page2 = await listFamilyCorrectionsCandidate(
    f.worker,
    { limit: 1, cursor: page1.nextCursor },
    'self'
  );
  assert.deepEqual(
    new Set([...page1.items, ...page2.items].map((x) => x.id)),
    new Set([one.id, two.id])
  );
  assert.doesNotMatch(
    JSON.stringify(page1),
    /Corrected synthetic|Correct typo|Synthetic family name/
  );
  assert.equal(
    (await listFamilyCorrectionsCandidate(other.admin, {}, 'review')).items
      .length,
    0
  );
  assert.equal(
    (await listFamilyCorrectionsCandidate(f.hr, {}, 'review')).items.length,
    2
  );
  await assert.rejects(
    readFamilyCorrectionCandidate(other.admin, { id: one.id }, 'review')
  );
  const self = await readFamilyCorrectionCandidate(
    f.worker,
    { id: one.id },
    'self'
  );
  assert.equal(self.reason, 'Correct typo');
  assert.equal(self.snapshotFingerprint, undefined);
  const sessionA = randomUUID(),
    sessionB = randomUUID();
  for (const id of [sessionA, sessionB])
    await db()
      .insert(session)
      .values({
        id,
        token: id,
        userId: f.hr.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
  const review = await readFamilyCorrectionCandidate(
    f.hr,
    { id: one.id },
    'review',
    sessionA
  );
  const decision = {
    id: one.id,
    version: 1,
    decision: 'approve',
    reason: 'Reviewed',
    idempotencyKey: randomUUID(),
    snapshotFingerprint: review.snapshotFingerprint,
  };
  await assert.rejects(decideFamilyCorrectionCandidate(f.admin, decision));
  await assert.rejects(
    decideFamilyCorrectionCandidate(f.hr, decision, sessionB)
  );
  await assert.rejects(
    decideFamilyCorrectionCandidate(
      f.hr,
      { ...decision, snapshotFingerprint: '0'.repeat(64) },
      sessionA
    )
  );
  await db()
    .update(hrFamilyCorrection)
    .set({ createdAt: review.createdAt + 1 })
    .where(eq(hrFamilyCorrection.id, one.id));
  await assert.rejects(
    decideFamilyCorrectionCandidate(f.hr, decision, sessionA)
  );
  const refreshed = await readFamilyCorrectionCandidate(
    f.hr,
    { id: one.id },
    'review',
    sessionA
  );
  await decideFamilyCorrectionCandidate(
    f.hr,
    { ...decision, snapshotFingerprint: refreshed.snapshotFingerprint },
    sessionA
  );
  assert.equal(
    (await ownFamilyMembers(f.worker, {})).items.find((x) => x.id === first.id)
      ?.name,
    'Corrected synthetic'
  );
});

test('family correction detail and queue refuse membership changes during disclosure', async () => {
  for (const operation of ['detail', 'queue'] as const) {
    const f = await fixture();
    await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
    const member = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
    const request = await submitFamilyCorrectionCandidate(f.worker, {
      memberId: member.id,
      memberVersion: 1,
      proposed: { name: 'Correction', relation: 'child', birthDate: null },
      reason: 'Fix',
      idempotencyKey: randomUUID(),
    });
    const q = db(),
      original = q.batch;
    let injected = false;
    q.batch = async function (...args: any[]) {
      q.batch = original;
      injected = true;
      await q
        .update(hrMembership)
        .set({ active: false })
        .where(eq(hrMembership.id, f.hr.membershipId));
      return original.apply(this, args);
    };
    try {
      await assert.rejects(
        operation === 'detail'
          ? readFamilyCorrectionCandidate(f.hr, { id: request.id }, 'review')
          : listFamilyCorrectionsCandidate(f.hr, {}, 'review')
      );
    } finally {
      q.batch = original;
    }
    assert.ok(injected);
  }
});

test('family correction detail rejects a request changed after decryption', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const member = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const request = await submitFamilyCorrectionCandidate(f.worker, {
    memberId: member.id,
    memberVersion: 1,
    proposed: { name: 'Correction', relation: 'child', birthDate: null },
    reason: 'Fix',
    idempotencyKey: randomUUID(),
  });
  const q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    injected = true;
    await q
      .update(hrFamilyCorrection)
      .set({ proposalCipher: 'enc:v1:tampered' })
      .where(eq(hrFamilyCorrection.id, request.id));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(
      readFamilyCorrectionCandidate(f.hr, { id: request.id }, 'review')
    );
  } finally {
    q.batch = original;
  }
  assert.ok(injected);
  const audits = await q
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.company.id));
  assert.equal(
    audits.filter((x: any) => x.action === 'family.correction.read').length,
    0
  );
});

test('family correction history rejects forged or changed review evidence', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const member = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const request = await submitFamilyCorrectionCandidate(f.worker, {
    memberId: member.id,
    memberVersion: 1,
    proposed: { name: 'Correction', relation: 'child', birthDate: null },
    reason: 'Fix',
    idempotencyKey: randomUUID(),
  });
  const review = await readFamilyCorrectionCandidate(
    f.hr,
    { id: request.id },
    'review'
  );
  await decideFamilyCorrectionCandidate(f.hr, {
    id: request.id,
    version: 1,
    decision: 'reject',
    reason: 'Needs details',
    snapshotFingerprint: review.snapshotFingerprint,
    idempotencyKey: randomUUID(),
  });
  const original = await readFamilyCorrectionCandidate(
    f.worker,
    { id: request.id },
    'self'
  );
  assert.equal(original.review?.decision, 'reject');
  assert.equal(original.review?.reason, 'Needs details');
  const q = db(),
    batch = q.batch;
  let injected = false;
  q.batch = async function (...args: any[]) {
    q.batch = batch;
    injected = true;
    await q
      .update(hrFamilyCorrection)
      .set({ reviewCipher: 'enc:v1:tampered' })
      .where(eq(hrFamilyCorrection.id, request.id));
    return batch.apply(this, args);
  };
  try {
    await assert.rejects(
      readFamilyCorrectionCandidate(f.worker, { id: request.id }, 'self')
    );
  } finally {
    q.batch = batch;
  }
  assert.ok(injected);
  await assert.rejects(
    readFamilyCorrectionCandidate(f.worker, { id: request.id }, 'self')
  );
  await assert.rejects(
    listFamilyCorrectionsCandidate(f.worker, { status: 'closed' }, 'self')
  );
});

test('family correction history binds decision time and original request evidence', async () => {
  const f = await fixture();
  await saveFamilyPolicy(f.admin, { enabled: true, version: 0 });
  const member = await changeFamilyMember(f.hr, 'save', draft(f.person.id));
  const request = await submitFamilyCorrectionCandidate(f.worker, {
    memberId: member.id,
    memberVersion: 1,
    proposed: { name: 'Correction', relation: 'child', birthDate: null },
    reason: 'Fix',
    idempotencyKey: randomUUID(),
  });
  const review = await readFamilyCorrectionCandidate(
    f.hr,
    { id: request.id },
    'review'
  );
  await decideFamilyCorrectionCandidate(f.hr, {
    id: request.id,
    version: 1,
    decision: 'approve',
    reason: 'Checked',
    snapshotFingerprint: review.snapshotFingerprint,
    idempotencyKey: randomUUID(),
  });
  const [saved] = await db()
    .select()
    .from(hrFamilyCorrection)
    .where(eq(hrFamilyCorrection.id, request.id));
  await db()
    .update(hrFamilyCorrection)
    .set({ proposalCipher: 'enc:v1:tampered' })
    .where(eq(hrFamilyCorrection.id, request.id));
  await assert.rejects(
    listFamilyCorrectionsCandidate(f.worker, { status: 'closed' }, 'self')
  );
  await assert.rejects(
    readFamilyCorrectionCandidate(f.worker, { id: request.id }, 'self')
  );
  await db()
    .update(hrFamilyCorrection)
    .set({
      proposalCipher: saved.proposalCipher,
      decidedAt: saved.decidedAt! + 1,
    })
    .where(eq(hrFamilyCorrection.id, request.id));
  await assert.rejects(
    listFamilyCorrectionsCandidate(f.worker, { status: 'closed' }, 'self')
  );
  await assert.rejects(
    readFamilyCorrectionCandidate(f.worker, { id: request.id }, 'self')
  );
});
