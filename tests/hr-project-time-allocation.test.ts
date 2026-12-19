import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createClient } from '@libsql/client';
import { and, eq, sql } from 'drizzle-orm';

import { applyD1Migrations } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-project-time-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-project-time-tests',
});
const migrator = createClient({ url: process.env.DATABASE_URL! });
await applyD1Migrations(migrator);
migrator.close();
const useD1 = process.env.HR_PROJECT_TIME_D1 === '1';
// Load application modules before starting the idle-sensitive local bridge.
// Select the provider first; db() remains lazy until after the bridge starts.
if (useD1) process.env.DATABASE_PROVIDER = 'd1';
const { envConfigs } = await import('../src/config');
assert.equal(envConfigs.database_url, `file:${dir}/test.db`);
assert.equal(envConfigs.database_provider, useD1 ? 'd1' : 'sqlite');
const { db } = await import('../src/core/db');
const { hrCompany, hrMembership, hrPerson, hrSite } =
  await import('../src/config/db/hr-core-schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { hrProjectTimeAllocation } =
  await import('../src/config/db/hr-project-cost-schema');
const { getContext } = await import('../src/modules/hr/core');
const { saveProjectCostCatalog } =
  await import('../src/modules/hr/project-cost/catalog');
const {
  saveProjectTimeAllocation,
  readProjectTimeAllocation,
  readProjectTimeQuantities,
  checkProjectTimeReceipt,
} = await import('../src/modules/hr/project-cost/time-allocation');
const dispose = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, dispose ? undefined : db());
});
const key = () => randomUUID();
async function fixture() {
  const companyId = key(),
    adminId = key(),
    employeeId = key(),
    personId = key(),
    siteId = key(),
    timesheetId = key(),
    now = Date.now();
  await db().insert(hrCompany).values({
    id: companyId,
    name: 'Synthetic cost company',
    createdAt: now,
    updatedAt: now,
  });
  await db()
    .insert(hrMembership)
    .values([
      {
        id: key(),
        companyId,
        userId: adminId,
        role: 'admin',
        active: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: key(),
        companyId,
        userId: employeeId,
        role: 'employee',
        active: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    ]);
  await db().insert(hrPerson).values({
    id: personId,
    companyId,
    fullName: 'Synthetic worker',
    createdBy: adminId,
    createdAt: now,
    updatedAt: now,
  });
  await db().insert(hrSite).values({
    id: siteId,
    companyId,
    name: 'Synthetic site',
    createdBy: adminId,
    createdAt: now,
    updatedAt: now,
  });
  await db().insert(hrTimesheet).values({
    id: timesheetId,
    companyId,
    personId,
    siteId,
    date: '2026-10-28',
    normalMinutes: 480,
    otMinutes: 120,
    status: 'approved',
    version: 2,
    createdBy: adminId,
    createdAt: now,
    updatedAt: now,
  });
  const admin = await getContext(adminId, companyId),
    employee = await getContext(employeeId, companyId);
  const base = { version: 0, status: 'active', idempotencyKey: key() };
  const p = await saveProjectCostCatalog(admin, {
      ...base,
      kind: 'project',
      code: 'P',
      name: 'Project',
    }),
    g = await saveProjectCostCatalog(admin, {
      ...base,
      idempotencyKey: key(),
      kind: 'group',
      code: 'G',
      name: 'Group',
    }),
    l = await saveProjectCostCatalog(admin, {
      ...base,
      idempotencyKey: key(),
      kind: 'link',
      projectId: p.id,
      groupId: g.id,
    }),
    j = await saveProjectCostCatalog(admin, {
      ...base,
      idempotencyKey: key(),
      kind: 'job',
      projectGroupId: l.id,
      code: 'J',
      name: 'Work',
    });
  return {
    companyId,
    admin,
    employee,
    personId,
    siteId,
    timesheetId,
    jobId: j.id,
    projectId: p.id,
    groupId: g.id,
    linkId: l.id,
  };
}
const request = (
  f: Awaited<ReturnType<typeof fixture>>,
  parts: any[],
  extra: Record<string, unknown> = {}
) => ({
  timesheetId: f.timesheetId,
  timesheetVersion: 2,
  expectedRevision: 0,
  allocations: parts,
  idempotencyKey: key(),
  ...extra,
});
test('HTTP allocation rejects a session revoked before read, write or receipt guards', async () => {
  const f = await fixture();
  const { user, session } = await import('../src/config/db/schema');
  const { hrAuditLog } = await import('../src/config/db/hr-core-schema');
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET, POST } =
    await import('../src/routes/api/hr/project-time-allocation');
  const { GET: GET_QUANTITIES } =
    await import('../src/routes/api/hr/project-time-quantities');
  const { POST: CHECK_RECEIPT } =
    await import('../src/routes/api/hr/project-time-receipt');
  const q = db();
  await q.insert(user).values({
    id: f.admin.userId,
    name: 'Synthetic',
    email: `${f.admin.userId}@allocation-session.test`,
  });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const cookie = (token: string) =>
    `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const sessionForAdmin = async () => {
    const token = key();
    await q.insert(session).values({
      id: token,
      token,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    return token;
  };
  const payload = request(f, [
    { jobId: f.jobId, normalMinutes: 120, overtimeMinutes: 0 },
  ]);
  const post = (token: string) =>
    POST({
      request: new Request(
        'http://localhost:3000/api/hr/project-time-allocation',
        {
          method: 'POST',
          headers: {
            cookie: cookie(token),
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ companyId: f.companyId, data: payload }),
        }
      ),
    });
  const get = (token: string) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/project-time-allocation?companyId=${f.companyId}&timesheetId=${f.timesheetId}`,
        { headers: { cookie: cookie(token) } }
      ),
    });
  const quantities = (token: string) =>
    GET_QUANTITIES({
      request: new Request(
        `http://localhost:3000/api/hr/project-time-quantities?companyId=${f.companyId}&startOn=2026-10-01&endOn=2026-10-31`,
        { headers: { cookie: cookie(token) } }
      ),
    });
  const checkReceipt = (token: string) =>
    CHECK_RECEIPT({
      request: new Request(
        'http://localhost:3000/api/hr/project-time-receipt',
        {
          method: 'POST',
          headers: {
            cookie: cookie(token),
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            companyId: f.companyId,
            requestKey: payload.idempotencyKey,
          }),
        }
      ),
    });
  const original = q.batch;
  const revokeBeforeBatch = async (
    token: string,
    operation: () => Promise<Response>
  ) => {
    let injected = false;
    q.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        await q.delete(session).where(eq(session.id, token));
      }
      return original.call(q, statements);
    };
    try {
      assert.equal((await operation()).ok, false);
      assert.equal(injected, true);
    } finally {
      q.batch = original;
    }
  };
  const beforeAudit = await q
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.companyId));
  const revokedWrite = await sessionForAdmin();
  await revokeBeforeBatch(revokedWrite, () => post(revokedWrite));
  assert.equal(
    (
      await q
        .select()
        .from(hrProjectTimeAllocation)
        .where(eq(hrProjectTimeAllocation.timesheetId, f.timesheetId))
    ).length,
    0
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, payload.idempotencyKey))
    ).length,
    0
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrAuditLog)
        .where(eq(hrAuditLog.companyId, f.companyId))
    ).length,
    beforeAudit.length
  );
  const valid = await sessionForAdmin();
  assert.equal(
    (await (await checkReceipt(valid)).json()).data.outcome,
    'unresolved'
  );
  assert.equal((await post(valid)).ok, true);
  const receiptResponse = await checkReceipt(valid);
  assert.equal(
    receiptResponse.headers.get('cache-control'),
    'private, no-store'
  );
  assert.equal((await receiptResponse.json()).data.outcome, 'confirmed');
  const filtered = await GET_QUANTITIES({
    request: new Request(
      `http://localhost:3000/api/hr/project-time-quantities?companyId=${f.companyId}&startOn=2026-10-01&endOn=2026-10-31&employeeSearch=worker&siteSearch=site`,
      { headers: { cookie: cookie(valid) } }
    ),
  });
  assert.equal(filtered.ok, true);
  assert.equal((await filtered.json()).data.sourceCount, 1);
  await q
    .update(hrPerson)
    .set({ fullName: 'ÉLODIE' })
    .where(eq(hrPerson.id, f.personId));
  await q.update(hrSite).set({ name: 'ÖSTRA' }).where(eq(hrSite.id, f.siteId));
  const unicodeQuery = new URLSearchParams({
    companyId: f.companyId,
    startOn: '2026-10-01',
    endOn: '2026-10-31',
    employeeSearch: 'élodie',
    siteSearch: 'östra',
  });
  const unicodeResponse = await GET_QUANTITIES({
    request: new Request(
      `http://localhost:3000/api/hr/project-time-quantities?${unicodeQuery}`,
      { headers: { cookie: cookie(valid) } }
    ),
  });
  assert.equal(unicodeResponse.status, 200);
  assert.equal((await unicodeResponse.json()).data.sourceCount, 1);
  const report = await quantities(valid);
  assert.equal(report.ok, true);
  assert.equal(report.headers.get('cache-control'), 'private, no-store');
  assert.equal((await post(valid)).ok, true);
  assert.equal(
    (
      await q
        .select()
        .from(hrProjectTimeAllocation)
        .where(eq(hrProjectTimeAllocation.timesheetId, f.timesheetId))
    ).length,
    1
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, payload.idempotencyKey))
    ).length,
    1
  );
  for (const operation of ['read', 'receipt'] as const) {
    const revoked = await sessionForAdmin();
    await revokeBeforeBatch(revoked, () =>
      operation === 'read' ? get(revoked) : post(revoked)
    );
  }
  const revokedReport = await sessionForAdmin();
  await revokeBeforeBatch(revokedReport, () => quantities(revokedReport));
  const revokedCheck = await sessionForAdmin();
  await revokeBeforeBatch(revokedCheck, () => checkReceipt(revokedCheck));
});
test('shared group keeps approved time attributed to each project separately', async () => {
  const f = await fixture(),
    other = await fixture();
  const base = { version: 0, status: 'active', idempotencyKey: key() };
  const project = await saveProjectCostCatalog(f.admin, {
    ...base,
    kind: 'project',
    code: 'P2',
    name: 'Second project',
  });
  const link = await saveProjectCostCatalog(f.admin, {
    ...base,
    idempotencyKey: key(),
    kind: 'link',
    projectId: project.id,
    groupId: f.groupId,
  });
  const job = await saveProjectCostCatalog(f.admin, {
    ...base,
    idempotencyKey: key(),
    kind: 'job',
    projectGroupId: link.id,
    code: 'J',
    name: 'Second project work',
  });
  await saveProjectTimeAllocation(
    f.admin,
    request(f, [
      { jobId: f.jobId, normalMinutes: 300, overtimeMinutes: 40 },
      { jobId: job.id, normalMinutes: 180, overtimeMinutes: 80 },
    ])
  );
  const read = () =>
    readProjectTimeAllocation(f.admin, { timesheetId: f.timesheetId });
  const before = await read();
  const byProject = new Map(
    before.current?.allocations.map((part) => [part.project.id, part])
  );
  assert.equal(byProject.size, 2);
  assert.equal(byProject.get(f.projectId)?.group.id, f.groupId);
  assert.equal(byProject.get(project.id)?.group.id, f.groupId);
  assert.equal(byProject.get(f.projectId)?.normalMinutes, 300);
  assert.equal(byProject.get(project.id)?.normalMinutes, 180);
  assert.equal(byProject.get(f.projectId)?.overtimeMinutes, 40);
  assert.equal(byProject.get(project.id)?.overtimeMinutes, 80);
  assert.deepEqual(before.current?.unallocated, {
    normalMinutes: 0,
    overtimeMinutes: 0,
  });
  await saveProjectCostCatalog(f.admin, {
    kind: 'group',
    id: f.groupId,
    version: 1,
    status: 'active',
    code: 'G',
    name: 'Renamed shared group',
    idempotencyKey: key(),
  });
  const afterRename = await read();
  assert.deepEqual(
    afterRename.current?.allocations,
    before.current?.allocations
  );
  await assert.rejects(
    readProjectTimeAllocation(other.admin, { timesheetId: f.timesheetId })
  );
});
test('approved timesheet allocations retain explicit unassigned minutes and revision history', async () => {
  const f = await fixture(),
    other = await fixture();
  const part = { jobId: f.jobId, normalMinutes: 300, overtimeMinutes: 60 },
    input = request(f, [part]);
  const first = await saveProjectTimeAllocation(f.admin, input);
  assert.deepEqual(await saveProjectTimeAllocation(f.admin, input), first);
  let view = await readProjectTimeAllocation(f.admin, {
    timesheetId: f.timesheetId,
  });
  assert.equal(view.current?.stale, false);
  assert.deepEqual(view.current?.unallocated, {
    normalMinutes: 180,
    overtimeMinutes: 60,
  });
  assert.equal(view.current?.allocations[0].jobId, f.jobId);
  await assert.rejects(
    saveProjectTimeAllocation(
      f.admin,
      request(f, [{ ...part, normalMinutes: 481 }], { expectedRevision: 1 })
    ),
    /exceed/
  );
  await assert.rejects(
    saveProjectTimeAllocation(
      f.admin,
      request(f, [part, part], { expectedRevision: 1 })
    )
  );
  await assert.rejects(
    saveProjectTimeAllocation(
      f.admin,
      request(f, [{ ...part, jobId: other.jobId }], { expectedRevision: 1 })
    )
  );
  await assert.rejects(
    readProjectTimeAllocation(f.employee, { timesheetId: f.timesheetId })
  );
  await assert.rejects(
    readProjectTimeAllocation(other.admin, { timesheetId: f.timesheetId })
  );
  const next = await saveProjectTimeAllocation(
    f.admin,
    request(f, [{ ...part, normalMinutes: 480, overtimeMinutes: 120 }], {
      expectedRevision: 1,
    })
  );
  assert.equal(next.revision, 2);
  view = await readProjectTimeAllocation(f.admin, {
    timesheetId: f.timesheetId,
  });
  assert.deepEqual(view.current?.unallocated, {
    normalMinutes: 0,
    overtimeMinutes: 0,
  });
  const cleared = await saveProjectTimeAllocation(
    f.admin,
    request(f, [], { expectedRevision: 2 })
  );
  assert.equal(cleared.revision, 3);
  view = await readProjectTimeAllocation(f.admin, {
    timesheetId: f.timesheetId,
  });
  assert.deepEqual(view.current?.unallocated, {
    normalMinutes: 480,
    overtimeMinutes: 120,
  });
  const history = await db()
    .select()
    .from(hrProjectTimeAllocation)
    .where(eq(hrProjectTimeAllocation.timesheetId, f.timesheetId));
  assert.equal(history.length, 3);
  assert.equal(history.filter((x: any) => x.status === 'superseded').length, 2);
  await assert.rejects(
    db()
      .delete(hrProjectTimeAllocation)
      .where(eq(hrProjectTimeAllocation.id, first.id))
  );
  await db()
    .update(hrTimesheet)
    .set({ startTime: '08:00' })
    .where(eq(hrTimesheet.id, f.timesheetId));
  view = await readProjectTimeAllocation(f.admin, {
    timesheetId: f.timesheetId,
  });
  assert.equal(
    view.current?.stale,
    true,
    'old writers that omit version changes still invalidate the classification'
  );
  await db()
    .update(hrTimesheet)
    .set({ normalMinutes: 479, version: 3 })
    .where(eq(hrTimesheet.id, f.timesheetId));
  view = await readProjectTimeAllocation(f.admin, {
    timesheetId: f.timesheetId,
  });
  assert.equal(view.current?.stale, true);
  await assert.rejects(
    saveProjectTimeAllocation(
      f.admin,
      request(f, [part], { expectedRevision: 3 })
    ),
    /changed/i
  );
});
test('archived parent and non-approved source cannot produce project assignments', async () => {
  const f = await fixture();
  await db()
    .update(hrTimesheet)
    .set({ status: 'draft' })
    .where(eq(hrTimesheet.id, f.timesheetId));
  await assert.rejects(
    saveProjectTimeAllocation(
      f.admin,
      request(f, [{ jobId: f.jobId, normalMinutes: 1, overtimeMinutes: 0 }])
    )
  );
  await db()
    .update(hrTimesheet)
    .set({ status: 'approved' })
    .where(eq(hrTimesheet.id, f.timesheetId));
  await saveProjectCostCatalog(f.admin, {
    kind: 'project',
    id: f.projectId,
    version: 1,
    status: 'archived',
    code: 'P',
    name: 'Project',
    idempotencyKey: key(),
  });
  await assert.rejects(
    saveProjectTimeAllocation(
      f.admin,
      request(f, [{ jobId: f.jobId, normalMinutes: 1, overtimeMinutes: 0 }])
    )
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrProjectTimeAllocation)
        .where(
          and(
            eq(hrProjectTimeAllocation.companyId, f.companyId),
            eq(hrProjectTimeAllocation.timesheetId, f.timesheetId)
          )
        )
    ).length,
    0
  );
});

test('concurrent revisions and source or hierarchy changes cannot commit stale classification', async () => {
  const f = await fixture();
  const part = { jobId: f.jobId, normalMinutes: 100, overtimeMinutes: 10 };
  const attempts = await Promise.allSettled([
    saveProjectTimeAllocation(f.admin, request(f, [part])),
    saveProjectTimeAllocation(f.admin, request(f, [part])),
  ]);
  assert.equal(attempts.filter((v) => v.status === 'fulfilled').length, 1);
  const database = db(),
    originalBatch = database.batch;
  let changed = false;
  database.batch = async function (statements: any[]) {
    if (
      !changed &&
      statements.some((s) =>
        s.toSQL?.().sql.includes('insert into "hr_project_time_allocation"')
      )
    ) {
      changed = true;
      await database
        .update(hrTimesheet)
        .set({ breakMinutes: 1 })
        .where(eq(hrTimesheet.id, f.timesheetId));
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(
      saveProjectTimeAllocation(
        f.admin,
        request(f, [part], { expectedRevision: 1 })
      )
    );
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(changed, true);
  assert.equal(
    (
      await database
        .select()
        .from(hrProjectTimeAllocation)
        .where(eq(hrProjectTimeAllocation.timesheetId, f.timesheetId))
    ).length,
    1
  );
  changed = false;
  const { hrProjectCostProject } =
    await import('../src/config/db/hr-project-cost-schema');
  database.batch = async function (statements: any[]) {
    if (
      !changed &&
      statements.some((s) =>
        s.toSQL?.().sql.includes('insert into "hr_project_time_allocation"')
      )
    ) {
      changed = true;
      await database
        .update(hrProjectCostProject)
        .set({ name: 'Changed project', version: 2 })
        .where(eq(hrProjectCostProject.id, f.projectId));
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(
      saveProjectTimeAllocation(
        f.admin,
        request(f, [part], { expectedRevision: 1 })
      )
    );
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(changed, true);
  assert.equal(
    (
      await database
        .select()
        .from(hrProjectTimeAllocation)
        .where(eq(hrProjectTimeAllocation.timesheetId, f.timesheetId))
    ).length,
    1
  );
});

test('fifty explicit work allocations fit the D1 parameter budget', async () => {
  const f = await fixture();
  const { hrProjectCostJob } =
    await import('../src/config/db/hr-project-cost-schema');
  const jobs = [f.jobId],
    now = Date.now();
  for (let i = 1; i < 50; i++) {
    const jobId = key();
    await db()
      .insert(hrProjectCostJob)
      .values({
        id: jobId,
        companyId: f.companyId,
        projectGroupId: f.linkId,
        code: `J${i}`,
        name: `Synthetic ${i}`,
        createdAt: now,
        updatedAt: now,
      });
    jobs.push(jobId);
  }
  await saveProjectTimeAllocation(
    f.admin,
    request(
      f,
      jobs.map((jobId) => ({ jobId, normalMinutes: 1, overtimeMinutes: 0 }))
    )
  );
  const view = await readProjectTimeAllocation(f.admin, {
    timesheetId: f.timesheetId,
  });
  assert.equal(view.current?.allocations.length, 50);
  assert.deepEqual(view.current?.unallocated, {
    normalMinutes: 430,
    overtimeMinutes: 120,
  });
});

test('revoking membership during a save prevents the allocation from committing', async () => {
  const f = await fixture();
  const database = db(),
    originalBatch = database.batch;
  let revoked = false;
  database.batch = async function (statements: any[]) {
    if (
      !revoked &&
      statements.some((s) =>
        s.toSQL?.().sql.includes('insert into "hr_project_time_allocation"')
      )
    ) {
      revoked = true;
      await database
        .update(hrMembership)
        .set({ active: false, version: 2 })
        .where(
          and(
            eq(hrMembership.companyId, f.companyId),
            eq(hrMembership.userId, f.admin.userId)
          )
        );
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(
      saveProjectTimeAllocation(
        f.admin,
        request(f, [{ jobId: f.jobId, normalMinutes: 1, overtimeMinutes: 0 }])
      )
    );
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(revoked, true);
  assert.equal(
    (
      await database
        .select()
        .from(hrProjectTimeAllocation)
        .where(eq(hrProjectTimeAllocation.timesheetId, f.timesheetId))
    ).length,
    0
  );
});

test('read rejects an allocation created or revised while it is being loaded', async () => {
  const f = await fixture();
  const database = db(),
    originalBatch = database.batch;
  const part = { jobId: f.jobId, normalMinutes: 100, overtimeMinutes: 0 };
  for (const expectedRevision of [0, 1]) {
    let injected = false;
    database.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        await saveProjectTimeAllocation(
          f.admin,
          request(f, [{ ...part, normalMinutes: 100 + expectedRevision }], {
            expectedRevision,
          })
        );
      }
      return originalBatch.call(this, statements);
    };
    try {
      await assert.rejects(
        readProjectTimeAllocation(f.admin, { timesheetId: f.timesheetId }),
        /changed/i
      );
      assert.equal(injected, true);
    } finally {
      database.batch = originalBatch;
    }
    const refreshed = await readProjectTimeAllocation(f.admin, {
      timesheetId: f.timesheetId,
    });
    assert.equal(refreshed.current?.revision, expectedRevision + 1);
    assert.equal(
      refreshed.current?.allocations[0].normalMinutes,
      100 + expectedRevision
    );
  }
});

test('approved quantity report separates allocated, unallocated and stale sources by tenant', async () => {
  const f = await fixture();
  const other = await fixture();
  const range = { startOn: '2026-10-01', endOn: '2026-10-31' };
  await db()
    .update(hrPerson)
    .set({ personnelCode: 'SYN-001' })
    .where(eq(hrPerson.id, f.personId));
  await saveProjectTimeAllocation(
    f.admin,
    request(f, [{ jobId: f.jobId, normalMinutes: 200, overtimeMinutes: 30 }])
  );
  const first = await readProjectTimeQuantities(f.admin, range);
  assert.equal(first.sourceCount, 1);
  assert.deepEqual(first.unallocated, {
    normalMinutes: 280,
    overtimeMinutes: 90,
  });
  assert.deepEqual(first.staleTimesheetIds, []);
  assert.equal(first.groups.length, 1);
  assert.equal(first.groups[0]?.projectId, f.projectId);
  assert.equal(first.groups[0]?.groupId, f.groupId);
  assert.equal(first.groups[0]?.jobId, f.jobId);
  assert.equal(first.groups[0]?.personId, f.personId);
  assert.equal(first.groups[0]?.personName, 'Synthetic worker');
  assert.equal(first.groups[0]?.personnelCode, 'SYN-001');
  assert.equal(first.groups[0]?.normalMinutes, 200);
  assert.equal(first.groups[0]?.overtimeMinutes, 30);
  assert.deepEqual(
    (await readProjectTimeQuantities(other.admin, range)).unallocated,
    { normalMinutes: 480, overtimeMinutes: 120 }
  );
  await assert.rejects(readProjectTimeQuantities(f.employee, range));
  await db()
    .update(hrTimesheet)
    .set({ version: 3, normalMinutes: 450 })
    .where(eq(hrTimesheet.id, f.timesheetId));
  const stale = await readProjectTimeQuantities(f.admin, range);
  assert.deepEqual(stale.staleTimesheetIds, [f.timesheetId]);
  assert.deepEqual(stale.staleSources, [
    {
      id: f.timesheetId,
      personId: f.personId,
      personName: 'Synthetic worker',
      personnelCode: 'SYN-001',
      date: '2026-10-28',
    },
  ]);
  assert.deepEqual(stale.groups, []);
  assert.deepEqual(stale.unallocated, { normalMinutes: 0, overtimeMinutes: 0 });
});

test('quantity report filters current employee and site names within tenant and rechecks the selected set', async () => {
  const f = await fixture();
  const other = await fixture();
  const range = { startOn: '2026-10-01', endOn: '2026-10-31' };
  await db()
    .update(hrPerson)
    .set({ personnelCode: 'EMP-123' })
    .where(eq(hrPerson.id, f.personId));
  await db()
    .update(hrSite)
    .set({ name: 'Harbour North' })
    .where(eq(hrSite.id, f.siteId));
  const find = (employeeSearch: string, siteSearch: string) =>
    readProjectTimeQuantities(f.admin, {
      ...range,
      employeeSearch,
      siteSearch,
    });
  assert.equal((await find('emp-123', 'harbour')).sourceCount, 1);
  assert.equal((await find('worker', 'north')).sourceCount, 1);
  assert.equal((await find('EMP-999', 'north')).sourceCount, 0);
  assert.equal((await find('EMP-123', 'missing')).sourceCount, 0);
  assert.equal((await find('%', '')).sourceCount, 0);
  assert.equal(
    (
      await readProjectTimeQuantities(other.admin, {
        ...range,
        employeeSearch: 'EMP-123',
      })
    ).sourceCount,
    0
  );
  await assert.rejects(find('x'.repeat(101), ''));
  const q = db(),
    batch = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q
        .update(hrSite)
        .set({ name: 'South' })
        .where(eq(hrSite.id, f.siteId));
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(find('EMP-123', 'north'), /changed/i);
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
  assert.equal((await find('EMP-123', 'north')).sourceCount, 0);
});

test('quantity report searches Unicode names and sites without missing case variants', async () => {
  const f = await fixture();
  await db()
    .update(hrPerson)
    .set({ fullName: 'ÉLODIE Example', personnelCode: 'ÅBC-1' })
    .where(eq(hrPerson.id, f.personId));
  await db()
    .update(hrSite)
    .set({ name: 'ÖSTRA Site' })
    .where(eq(hrSite.id, f.siteId));
  const range = { startOn: '2026-10-01', endOn: '2026-10-31' };
  assert.equal(
    (
      await readProjectTimeQuantities(f.admin, {
        ...range,
        employeeSearch: 'élodie',
        siteSearch: 'östra',
      })
    ).sourceCount,
    1
  );
  assert.equal(
    (
      await readProjectTimeQuantities(f.admin, {
        ...range,
        employeeSearch: 'åbc',
        siteSearch: 'site',
      })
    ).sourceCount,
    1
  );
  assert.equal(
    (
      await readProjectTimeQuantities(f.admin, {
        ...range,
        employeeSearch: 'e\u0301lodie',
        siteSearch: 'o\u0308stra',
      })
    ).sourceCount,
    1
  );
  assert.equal(
    (
      await readProjectTimeQuantities(f.admin, {
        ...range,
        employeeSearch: 'a\u030abc-１',
      })
    ).sourceCount,
    1
  );
  assert.equal(
    (
      await readProjectTimeQuantities(f.admin, {
        ...range,
        employeeSearch: 'unknown',
      })
    ).sourceCount,
    0
  );
});

test('Unicode-filtered report refuses identities that become matches during the read', async () => {
  for (const field of ['person', 'site'] as const) {
    const f = await fixture();
    const q = db(),
      original = q.batch;
    let injected = false;
    q.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        if (field === 'person')
          await q
            .update(hrPerson)
            .set({ fullName: 'ÉLODIE' })
            .where(eq(hrPerson.id, f.personId));
        else
          await q
            .update(hrSite)
            .set({ name: 'ÖSTRA' })
            .where(eq(hrSite.id, f.siteId));
      }
      return original.call(q, statements);
    };
    try {
      await assert.rejects(
        readProjectTimeQuantities(f.admin, {
          startOn: '2026-10-01',
          endOn: '2026-10-31',
          ...(field === 'person'
            ? { employeeSearch: 'élodie' }
            : { siteSearch: 'östra' }),
        }),
        /changed/i
      );
      assert.equal(injected, true);
    } finally {
      q.batch = original;
    }
    const result = await readProjectTimeQuantities(f.admin, {
      startOn: '2026-10-01',
      endOn: '2026-10-31',
      ...(field === 'person'
        ? { employeeSearch: 'élodie' }
        : { siteSearch: 'östra' }),
    });
    assert.equal(result.sourceCount, 1);
  }
});

test(
  'filtered project-time report refuses an oversized relevant identity set',
  { skip: process.env.HR_PROJECT_TIME_SCALE !== '1' },
  async () => {
    const f = await fixture();
    const numbers = JSON.stringify(Array.from({ length: 10000 }, (_, i) => i));
    const prefix = key();
    const now = Date.now();
    await db()
      .run(sql`insert into hr_person (id, company_id, full_name, created_by, created_at, updated_at)
    select ${prefix} || '-p-' || value, ${f.companyId}, 'Synthetic worker', ${f.admin.userId}, ${now}, ${now} from json_each(${numbers})`);
    await db()
      .run(sql`insert into hr_timesheet (id, company_id, person_id, site_id, date, normal_minutes, status, created_by, created_at, updated_at)
    select ${prefix} || '-t-' || value, ${f.companyId}, ${prefix} || '-p-' || value, ${f.siteId}, '2026-10-28', 60, 'approved', ${f.admin.userId}, ${now}, ${now} from json_each(${numbers})`);
    const q = db(),
      original = q.batch;
    let revoked = false;
    q.batch = async function (statements: any[]) {
      if (!revoked) {
        revoked = true;
        await q
          .update(hrMembership)
          .set({ active: false })
          .where(eq(hrMembership.id, f.admin.membershipId));
      }
      return original.call(q, statements);
    };
    try {
      await assert.rejects(
        readProjectTimeQuantities(f.admin, {
          startOn: '2026-10-01',
          endOn: '2026-10-31',
          employeeSearch: 'not present',
        }),
        /changed|permission|access/i
      );
      assert.equal(revoked, true);
    } finally {
      q.batch = original;
      await q
        .update(hrMembership)
        .set({ active: true })
        .where(eq(hrMembership.id, f.admin.membershipId));
    }
    await assert.rejects(
      readProjectTimeQuantities(f.admin, {
        startOn: '2026-10-01',
        endOn: '2026-10-31',
        employeeSearch: 'not present',
      }),
      /too many search identities/i
    );
    await db()
      .delete(hrTimesheet)
      .where(eq(hrTimesheet.id, `${prefix}-t-0`));
    await db()
      .update(hrPerson)
      .set({ fullName: 'Élodie bounded test' })
      .where(eq(hrPerson.id, f.personId));
    const result = await readProjectTimeQuantities(f.admin, {
      startOn: '2026-10-01',
      endOn: '2026-10-31',
      employeeSearch: 'élodie bounded',
    });
    assert.equal(result.sourceCount, 1);
  }
);

test('quantity report refuses an employee name or code changed during reading', async () => {
  for (const field of ['fullName', 'personnelCode'] as const) {
    const f = await fixture();
    await saveProjectTimeAllocation(
      f.admin,
      request(f, [{ jobId: f.jobId, normalMinutes: 200, overtimeMinutes: 30 }])
    );
    const database = db(),
      originalBatch = database.batch;
    let injected = false;
    database.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        await database
          .update(hrPerson)
          .set({ [field]: 'Synthetic changed' })
          .where(eq(hrPerson.id, f.personId));
      }
      return originalBatch.call(this, statements);
    };
    try {
      await assert.rejects(
        readProjectTimeQuantities(f.admin, {
          startOn: '2026-10-01',
          endOn: '2026-10-31',
        }),
        /changed/i
      );
      assert.equal(injected, true);
    } finally {
      database.batch = originalBatch;
    }
  }
});

test('quantity report refuses a concurrently created allocation or a new approved source', async () => {
  for (const change of ['allocation', 'source'] as const) {
    const f = await fixture();
    const database = db(),
      originalBatch = database.batch;
    let injected = false;
    database.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        if (change === 'allocation')
          await saveProjectTimeAllocation(
            f.admin,
            request(f, [
              { jobId: f.jobId, normalMinutes: 1, overtimeMinutes: 0 },
            ])
          );
        else {
          const now = Date.now();
          await database.insert(hrTimesheet).values({
            id: key(),
            companyId: f.companyId,
            personId: f.personId,
            siteId: f.siteId,
            date: '2026-10-29',
            normalMinutes: 1,
            otMinutes: 0,
            status: 'approved',
            version: 1,
            createdBy: f.admin.userId,
            createdAt: now,
            updatedAt: now,
          });
        }
      }
      return originalBatch.call(this, statements);
    };
    try {
      await assert.rejects(
        readProjectTimeQuantities(f.admin, {
          startOn: '2026-10-01',
          endOn: '2026-10-31',
        }),
        /changed/i
      );
      assert.equal(injected, true);
    } finally {
      database.batch = originalBatch;
    }
  }
});

test('quantity report rejects an oversized result instead of returning partial totals', async () => {
  const f = await fixture();
  const now = Date.now();
  for (let page = 0; page < 100; page++) {
    await db()
      .insert(hrTimesheet)
      .values(
        Array.from({ length: page === 99 ? 4 : 5 }, () => ({
          id: key(),
          companyId: f.companyId,
          personId: f.personId,
          siteId: f.siteId,
          date: '2026-10-29',
          normalMinutes: 1,
          otMinutes: 0,
          status: 'approved',
          version: 1,
          createdBy: f.admin.userId,
          createdAt: now,
          updatedAt: now,
        }))
      );
  }
  const exact = await readProjectTimeQuantities(f.admin, {
    startOn: '2026-10-01',
    endOn: '2026-10-31',
  });
  assert.equal(exact.sourceCount, 500);
  assert.equal(exact.unallocated.normalMinutes, 979);
  await db().insert(hrTimesheet).values({
    id: key(),
    companyId: f.companyId,
    personId: f.personId,
    siteId: f.siteId,
    date: '2026-10-29',
    normalMinutes: 1,
    otMinutes: 0,
    status: 'approved',
    version: 1,
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  await assert.rejects(
    readProjectTimeQuantities(f.admin, {
      startOn: '2026-10-01',
      endOn: '2026-10-31',
    }),
    /narrow the date range/i
  );
  assert.equal(
    (
      await readProjectTimeQuantities(f.admin, {
        startOn: '2026-10-28',
        endOn: '2026-10-28',
      })
    ).sourceCount,
    1
  );
  const filteredPerson = key();
  await db().insert(hrPerson).values({
    id: filteredPerson,
    companyId: f.companyId,
    fullName: 'Unique filter worker',
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  await db()
    .update(hrTimesheet)
    .set({ personId: filteredPerson })
    .where(eq(hrTimesheet.id, f.timesheetId));
  const filtered = await readProjectTimeQuantities(f.admin, {
    startOn: '2026-10-01',
    endOn: '2026-10-31',
    employeeSearch: 'Unique filter worker',
  });
  assert.equal(filtered.sourceCount, 1);
  assert.equal(filtered.unallocated.normalMinutes, 480);
});

test('allocation receipt confirms only the original actor and never treats missing as failed', async () => {
  const f = await fixture(),
    other = await fixture();
  const p = request(f, [
    { jobId: f.jobId, normalMinutes: 100, overtimeMinutes: 0 },
  ]);
  assert.deepEqual(
    await checkProjectTimeReceipt(f.admin, { requestKey: p.idempotencyKey }),
    { outcome: 'unresolved' }
  );
  await saveProjectTimeAllocation(f.admin, p);
  assert.deepEqual(
    await checkProjectTimeReceipt(f.admin, { requestKey: p.idempotencyKey }),
    { outcome: 'confirmed' }
  );
  assert.deepEqual(
    await checkProjectTimeReceipt(other.admin, {
      requestKey: p.idempotencyKey,
    }),
    { outcome: 'unresolved' }
  );
  const otherAdmin = key(),
    now = Date.now();
  await db().insert(hrMembership).values({
    id: key(),
    companyId: f.companyId,
    userId: otherAdmin,
    role: 'admin',
    active: true,
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  assert.deepEqual(
    await checkProjectTimeReceipt(await getContext(otherAdmin, f.companyId), {
      requestKey: p.idempotencyKey,
    }),
    { outcome: 'unresolved' }
  );
  await assert.rejects(
    checkProjectTimeReceipt(f.employee, { requestKey: p.idempotencyKey })
  );
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await database
        .update(hrMembership)
        .set({ active: false, version: 2 })
        .where(
          and(
            eq(hrMembership.companyId, f.companyId),
            eq(hrMembership.userId, f.admin.userId)
          )
        );
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(
      checkProjectTimeReceipt(f.admin, { requestKey: p.idempotencyKey })
    );
    assert.equal(injected, true);
  } finally {
    database.batch = originalBatch;
  }
});
