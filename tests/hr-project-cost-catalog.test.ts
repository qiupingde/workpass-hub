import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createClient } from '@libsql/client';
import { and, eq } from 'drizzle-orm';

import { applyD1Migrations } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-cost-catalog-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-project-cost-tests',
});
const migrator = createClient({ url: process.env.DATABASE_URL! });
await applyD1Migrations(migrator);
migrator.close();
const dispose =
  process.env.HR_PROJECT_COST_D1 === '1'
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(dir, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { hrCompany, hrMembership, hrAuditLog } =
  await import('../src/config/db/hr-core-schema');
const { getContext } = await import('../src/modules/hr/core');
const { listProjectCostCatalog, saveProjectCostCatalog } =
  await import('../src/modules/hr/project-cost/catalog');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, dispose ? undefined : db());
});
async function fixture() {
  const companyId = randomUUID(),
    owner = randomUUID(),
    employee = randomUUID(),
    hr = randomUUID(),
    finance = randomUUID(),
    now = Date.now();
  await db().insert(hrCompany).values({
    id: companyId,
    name: 'Synthetic project company',
    createdAt: now,
    updatedAt: now,
  });
  await db()
    .insert(hrMembership)
    .values([
      {
        id: randomUUID(),
        companyId,
        userId: owner,
        role: 'admin',
        active: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        companyId,
        userId: employee,
        role: 'employee',
        active: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        companyId,
        userId: hr,
        role: 'hr',
        active: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: randomUUID(),
        companyId,
        userId: finance,
        role: 'finance',
        active: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    ]);
  return {
    companyId,
    admin: await getContext(owner, companyId),
    employee: await getContext(employee, companyId),
    hr: await getContext(hr, companyId),
    finance: await getContext(finance, companyId),
  };
}
const fresh = () => randomUUID();
test('shared group HTTP edit rejects a revoked session without changing the group or audit', async () => {
  const f = await fixture();
  const group = await saveProjectCostCatalog(f.admin, {
    kind: 'group',
    version: 0,
    status: 'active',
    code: 'SHARED',
    name: 'Shared group',
    idempotencyKey: fresh(),
  });
  const { user, session } = await import('../src/config/db/schema');
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const { hrProjectCostGroup } =
    await import('../src/config/db/hr-project-cost-schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET, POST } =
    await import('../src/routes/api/hr/project-cost-catalog');
  await db()
    .insert(user)
    .values({
      id: f.admin.userId,
      name: 'Synthetic',
      email: `${f.admin.userId}@project-session.test`,
    });
  const token = fresh();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const cookie = (value: string) =>
    `${cookieName}=${encodeURIComponent(`${value}.${createHmac('sha256', process.env.AUTH_SECRET!).update(value).digest('base64')}`)}`;
  const key = fresh();
  const post = (value: string) =>
    POST({
      request: new Request(
        'http://localhost:3000/api/hr/project-cost-catalog',
        {
          method: 'POST',
          headers: {
            cookie: cookie(value),
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            companyId: f.companyId,
            data: {
              kind: 'group',
              id: group.id,
              version: 1,
              status: 'archived',
              code: 'SHARED',
              name: 'Changed',
              idempotencyKey: key,
            },
          }),
        }
      ),
    });
  const q = db(),
    original = q.batch;
  const before = await q
    .select()
    .from(hrProjectCostGroup)
    .where(eq(hrProjectCostGroup.id, group.id));
  const audits = await q
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.companyId));
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q.delete(session).where(eq(session.id, token));
    }
    return original.call(q, statements);
  };
  try {
    assert.equal((await post(token)).ok, false);
    assert.equal(injected, true);
  } finally {
    q.batch = original;
  }
  assert.deepEqual(
    await q
      .select()
      .from(hrProjectCostGroup)
      .where(eq(hrProjectCostGroup.id, group.id)),
    before
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrAuditLog)
        .where(eq(hrAuditLog.companyId, f.companyId))
    ).length,
    audits.length
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, key))
    ).length,
    0
  );
  const next = fresh();
  await q.insert(session).values({
    id: next,
    token: next,
    userId: f.admin.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  assert.equal((await post(next)).ok, true);
  assert.equal((await post(next)).ok, true);
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, key))
    ).length,
    1
  );
  for (const operation of ['list', 'receipt'] as const) {
    const revoked = fresh();
    await q.insert(session).values({
      id: revoked,
      token: revoked,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    let intercepted = false;
    q.batch = async function (statements: any[]) {
      if (!intercepted) {
        intercepted = true;
        await q.delete(session).where(eq(session.id, revoked));
      }
      return original.call(q, statements);
    };
    try {
      const response =
        operation === 'receipt'
          ? await post(revoked)
          : await GET({
              request: new Request(
                `http://localhost:3000/api/hr/project-cost-catalog?companyId=${f.companyId}&kind=group`,
                { headers: { cookie: cookie(revoked) } }
              ),
            });
      assert.equal(intercepted, true);
      assert.equal(response.ok, false);
    } finally {
      q.batch = original;
    }
  }
});
test('tenant catalog supports project, reusable group, work and immutable identities', async () => {
  const a = await fixture(),
    b = await fixture();
  const projectInput = {
    kind: 'project',
    version: 0,
    status: 'active',
    code: 'P1',
    name: 'Synthetic Project',
    nameTranslations: { zh: '虚构项目' },
    idempotencyKey: fresh(),
  };
  const p = await saveProjectCostCatalog(a.admin, projectInput);
  assert.equal(
    (await listProjectCostCatalog(a.hr, { kind: 'project' })).items.length,
    1
  );
  await assert.rejects(listProjectCostCatalog(a.finance, { kind: 'project' }));
  await saveProjectCostCatalog(a.hr, {
    kind: 'group',
    version: 0,
    status: 'active',
    code: 'HR',
    name: 'HR configured',
    idempotencyKey: fresh(),
  });
  assert.deepEqual(await saveProjectCostCatalog(a.admin, projectInput), p);
  await assert.rejects(
    saveProjectCostCatalog(a.admin, { ...projectInput, name: 'Changed' }),
    /Idempotency/
  );
  await assert.rejects(
    saveProjectCostCatalog(a.admin, {
      ...projectInput,
      idempotencyKey: fresh(),
    }),
    /Project catalog changed\. Refresh and try again\./
  );
  const p2 = await saveProjectCostCatalog(a.admin, {
    ...projectInput,
    code: 'P2',
    idempotencyKey: fresh(),
  });
  const foreign = await saveProjectCostCatalog(b.admin, {
    ...projectInput,
    idempotencyKey: fresh(),
  });
  const g = await saveProjectCostCatalog(a.admin, {
    kind: 'group',
    version: 0,
    status: 'active',
    code: 'G1',
    name: 'Synthetic group',
    idempotencyKey: fresh(),
  });
  await assert.rejects(
    saveProjectCostCatalog(b.admin, {
      kind: 'link',
      version: 0,
      status: 'active',
      projectId: foreign.id,
      groupId: g.id,
      idempotencyKey: fresh(),
    })
  );
  const link = await saveProjectCostCatalog(a.admin, {
    kind: 'link',
    version: 0,
    status: 'active',
    projectId: p.id,
    groupId: g.id,
    idempotencyKey: fresh(),
  });
  await saveProjectCostCatalog(a.admin, {
    kind: 'link',
    version: 0,
    status: 'active',
    projectId: p2.id,
    groupId: g.id,
    idempotencyKey: fresh(),
  });
  await assert.rejects(
    saveProjectCostCatalog(a.admin, {
      kind: 'link',
      version: 0,
      status: 'active',
      projectId: p.id,
      groupId: g.id,
      idempotencyKey: fresh(),
    }),
    /This project and work group are already linked\./
  );
  const linksAfterDuplicate = await listProjectCostCatalog(a.admin, {
    kind: 'link',
  });
  assert.equal(linksAfterDuplicate.items.length, 2);
  const job = await saveProjectCostCatalog(a.admin, {
    kind: 'job',
    version: 0,
    status: 'active',
    projectGroupId: link.id,
    code: 'W1',
    name: 'Synthetic work',
    idempotencyKey: fresh(),
  });
  const page = await listProjectCostCatalog(a.admin, {
    kind: 'project',
    limit: 1,
  });
  assert.equal(page.items.length, 1);
  assert.ok(page.nextCursor);
  const page2 = await listProjectCostCatalog(a.admin, {
    kind: 'project',
    limit: 1,
    after: page.nextCursor,
  });
  assert.equal(page2.items.length, 1);
  assert.notEqual(page.items[0].id, page2.items[0].id);
  const records = await listProjectCostCatalog(a.admin, { kind: 'project' });
  assert.equal(
    records.items.find((x: any) => x.id === p.id).nameTranslations.zh,
    '虚构项目'
  );
  await assert.rejects(
    saveProjectCostCatalog(a.admin, {
      kind: 'job',
      id: job.id,
      version: 1,
      status: 'active',
      projectGroupId: link.id,
      code: 'OTHER',
      name: 'Edited',
      idempotencyKey: fresh(),
    }),
    /identity/
  );
  await assert.rejects(
    saveProjectCostCatalog(a.admin, {
      kind: 'project',
      id: p.id,
      version: 2,
      status: 'active',
      code: 'P1',
      name: 'Stale',
      idempotencyKey: fresh(),
    }),
    /changed/i
  );
  const updated = await saveProjectCostCatalog(a.admin, {
    kind: 'project',
    id: p.id,
    version: 1,
    status: 'archived',
    code: 'P1',
    name: 'Archived project',
    idempotencyKey: fresh(),
  });
  assert.equal(updated.version, 2);
  await assert.rejects(
    saveProjectCostCatalog(a.admin, {
      kind: 'job',
      version: 0,
      status: 'active',
      projectGroupId: link.id,
      code: 'W2',
      name: 'No active project',
      idempotencyKey: fresh(),
    })
  );
  await assert.rejects(listProjectCostCatalog(a.employee, { kind: 'project' }));
  await assert.rejects(
    saveProjectCostCatalog(a.employee, {
      ...projectInput,
      idempotencyKey: fresh(),
    })
  );
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(eq(hrAuditLog.companyId, a.companyId), eq(hrAuditLog.entityId, p.id))
    );
  assert.equal(audit.length, 2);
});

test('concurrent edits preserve one version and revoked membership cannot commit', async () => {
  const f = await fixture();
  const record = await saveProjectCostCatalog(f.admin, {
    kind: 'project',
    version: 0,
    status: 'active',
    code: 'P',
    name: 'Before',
    idempotencyKey: fresh(),
  });
  const change = (name: string) =>
    saveProjectCostCatalog(f.admin, {
      kind: 'project',
      id: record.id,
      version: 1,
      status: 'active',
      code: 'P',
      name,
      idempotencyKey: fresh(),
    });
  const results = await Promise.allSettled([change('One'), change('Two')]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const current = await listProjectCostCatalog(f.admin, { kind: 'project' });
  assert.equal(current.items[0].version, 2);
  const database = db(),
    originalBatch = database.batch;
  let revoked = false;
  database.batch = async function (statements: any[]) {
    if (
      !revoked &&
      statements.some((s) =>
        s.toSQL?.().sql.includes('insert into "hr_project_cost_group"')
      )
    ) {
      revoked = true;
      await database
        .update(hrMembership)
        .set({
          active: false,
          version: f.admin.authorization!.membershipVersion + 1,
        })
        .where(eq(hrMembership.id, f.admin.membershipId));
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(
      saveProjectCostCatalog(f.admin, {
        kind: 'group',
        version: 0,
        status: 'active',
        code: 'NO',
        name: 'Revoked',
        idempotencyKey: fresh(),
      })
    );
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(revoked, true);
  const { hrProjectCostGroup } =
    await import('../src/config/db/hr-project-cost-schema');
  assert.equal(
    (
      await database
        .select()
        .from(hrProjectCostGroup)
        .where(eq(hrProjectCostGroup.companyId, f.companyId))
    ).length,
    0
  );
});
