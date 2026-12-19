import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createClient } from '@libsql/client';
import { and, eq, sql } from 'drizzle-orm';

import { applyD1Migrations } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-tenant-templates-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-template-test-not-a-credential',
});
// Build the database only from the shipped D1 chain, as production does, so
// 0020 really runs (on tables that do not exist yet) and drift fails here.
const migrator = createClient({ url: process.env.DATABASE_URL! });
await applyD1Migrations(migrator, { until: '0020_tenant_templates.sql' });
assert.equal(
  (
    await migrator.execute(
      "select name from sqlite_master where type='table' and name='hr_tenant_role_policy'"
    )
  ).rows.length,
  0
);
await applyD1Migrations(migrator, { from: '0020_tenant_templates.sql' });
migrator.close();
const dispose =
  process.env.HR_TENANT_TEMPLATES_D1 === '1'
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(dir, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const {
  hrCompany,
  hrCompanyLogin,
  hrEmployeeLogin,
  hrMembership,
  hrPerson,
  hrAuditLog,
} = await import('../src/config/db/hr-core-schema');
const {
  hrTenantRolePolicy,
  hrTenantTemplateApplication,
  hrCompanyCreationRequest,
} = await import('../src/config/db/hr-tenant-templates-schema');
const { createCompany, getContext, coreCommand, permissionGuard } =
  await import('../src/modules/hr/core');
const { hrAttendanceFacePolicy } =
  await import('../src/config/db/hr-attendance-schema');
const { atomic } = await import('../src/core/db/atomic');
const {
  applyTenantTemplate,
  previewTenantTemplate,
  saveTenantRole,
  getRolePolicies,
} = await import('../src/modules/hr/tenant-templates/service');
const { permissionsForRole } = await import('../src/config/hr/permissions');
const { searchLoginCompanies } =
  await import('../src/modules/hr/core/employee-login');
const { lockedRolePermissions } =
  await import('../src/config/hr/tenant-templates');
const { runWithTenantRequestBinding } =
  await import('../src/core/tenant-domains/scope');
for (const id of ['template-owner', 'template-other', 'template-hr'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const owner = 'template-owner',
  hrUser = 'template-hr';
let n = 0;
async function company(template = false) {
  const i = ++n;
  const c = await createCompany(owner, {
    name: `Synthetic Company ${i}`,
    ...(template
      ? {
          templateId: 'standard',
          templateVersion: 1,
          idempotencyKey: `initial-${i}`,
        }
      : {}),
  });
  return { id: c.id, ctx: await getContext(owner, c.id) };
}
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, dispose ? undefined : db());
});

test('companies without role templates retain six role defaults; attendance permission preserved', async () => {
  const c = await company();
  assert.deepEqual(c.ctx.permissions, permissionsForRole('admin'));
  assert.ok(c.ctx.permissions.includes('attendance.sites.manage'));
  assert.ok(c.ctx.permissions.includes('company.domains.manage'));
  assert.equal(c.ctx.authorization.roleVersion, 0);
});
test('company quick-start concurrent replay creates one company, owner, six role copies and one provenance row', async () => {
  const p = {
    name: 'Synthetic Quick Start',
    uen: 'TEST',
    cpfNumber: '',
    templateId: 'standard',
    templateVersion: 1,
    idempotencyKey: 'concurrent-new-company',
  };
  const results = await Promise.all([
    createCompany(owner, p),
    createCompany(owner, p),
  ]);
  assert.equal(results[0].id, results[1].id);
  const id = results[0].id;
  assert.equal(
    (
      await db()
        .select()
        .from(hrTenantRolePolicy)
        .where(eq(hrTenantRolePolicy.companyId, id))
    ).length,
    6
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrMembership)
        .where(eq(hrMembership.companyId, id))
    ).length,
    1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrTenantTemplateApplication)
        .where(eq(hrTenantTemplateApplication.companyId, id))
    ).length,
    1
  );
  assert.equal(
    (await db().select().from(hrPerson).where(eq(hrPerson.companyId, id)))
      .length,
    0
  );
  const policies = await db()
    .select()
    .from(hrAttendanceFacePolicy)
    .where(eq(hrAttendanceFacePolicy.companyId, id));
  assert.equal(policies.length, 1);
  assert.equal(policies[0].mode, 'review');
  assert.equal(policies[0].version, 1);
  const logs = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, id));
  const created = logs.find((row: any) => row.action === 'company.create');
  assert.equal(JSON.parse(created.afterJson).faceAttendanceDefault, 'review');
  assert.deepEqual(await createCompany(owner, p), results[0]);
  await assert.rejects(
    createCompany(owner, { ...p, name: 'Different' }),
    /request key/
  );
});
test('quick-start company code uses the existing directory, is opt-in, and issues no credentials', async () => {
  const p = {
    name: 'Code QA',
    publicCode: 'h-qa-code',
    templateId: 'standard',
    templateVersion: 1,
    idempotencyKey: 'code-qa-new',
  };
  const c = await createCompany(owner, p);
  const [login] = await db()
    .select()
    .from(hrCompanyLogin)
    .where(eq(hrCompanyLogin.companyId, c.id));
  assert.equal(login.publicCode, 'H-QA-CODE');
  assert.equal(login.enabled, false);
  assert.deepEqual(await searchLoginCompanies('H-QA-CODE'), []);
  assert.equal(
    (
      await db()
        .select()
        .from(hrEmployeeLogin)
        .where(eq(hrEmployeeLogin.companyId, c.id))
    ).length,
    0
  );
  const before = (await db().select().from(hrCompany)).length;
  await assert.rejects(
    createCompany(owner, { ...p, idempotencyKey: 'code-qa-collision' }),
    /already in use/
  );
  assert.equal((await db().select().from(hrCompany)).length, before);
  await assert.rejects(
    createCompany(owner, { name: 'No code', directoryEnabled: true }),
    /public company code/
  );
  const enabled = await createCompany(owner, {
    ...p,
    publicCode: 'H-QA-SEARCH',
    directoryEnabled: true,
    idempotencyKey: 'code-qa-enabled',
  });
  assert.equal(
    (
      await db()
        .select()
        .from(hrCompanyLogin)
        .where(eq(hrCompanyLogin.companyId, enabled.id))
    )[0].enabled,
    true
  );
  assert.deepEqual(
    (await searchLoginCompanies('H-QA-SEARCH')).map(
      (row: { id: string }) => row.id
    ),
    [enabled.id]
  );
});

test('concurrent public company code claims create only one complete tenant', async () => {
  const before = (await db().select().from(hrCompany)).length;
  const base = {
    name: 'Concurrent Code QA',
    publicCode: 'H-QA-RACE',
    templateId: 'standard',
    templateVersion: 1,
  };
  const results = await Promise.allSettled([
    createCompany(owner, { ...base, idempotencyKey: 'code-race-one' }),
    createCompany('template-other', {
      ...base,
      idempotencyKey: 'code-race-two',
    }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await db().select().from(hrCompany)).length, before + 1);
});

test('template apply concurrent replay is once-only and creates no people or employee credentials', async () => {
  const c = await company();
  const preview = await previewTenantTemplate(c.ctx, {
    templateId: 'standard',
    templateVersion: 1,
  });
  const p = {
    templateId: 'standard',
    templateVersion: 1,
    companyVersion: preview.companyVersion,
    idempotencyKey: 'apply-concurrent',
  };
  const results = await Promise.all([
    applyTenantTemplate(c.ctx, p),
    applyTenantTemplate(c.ctx, p),
  ]);
  assert.equal(results[0].id, results[1].id);
  assert.equal(
    (
      await db()
        .select()
        .from(hrTenantRolePolicy)
        .where(eq(hrTenantRolePolicy.companyId, c.id))
    ).length,
    6
  );
  assert.equal(
    (await db().select().from(hrPerson).where(eq(hrPerson.companyId, c.id)))
      .length,
    0
  );
  const fresh = await getContext(owner, c.id);
  assert.equal(
    (
      await applyTenantTemplate(fresh, {
        ...p,
        idempotencyKey: 'new-key-same-template',
      })
    ).reused,
    true
  );
  await assert.rejects(
    applyTenantTemplate(fresh, { ...p, templateId: 'restricted' }),
    /request key/
  );
});
test('apply preserves existing role settings and company identity; template copies remain independent', async () => {
  const a = await company();
  const b = await company();
  await saveTenantRole(a.ctx, {
    role: 'hr',
    version: 0,
    permissions: lockedRolePermissions('hr'),
  });
  const before = (
    await db().select().from(hrCompany).where(eq(hrCompany.id, a.id))
  )[0];
  const preview = await previewTenantTemplate(a.ctx, {
    templateId: 'standard',
    templateVersion: 1,
  });
  assert.deepEqual(preview.rolesPreserved, ['hr']);
  await applyTenantTemplate(a.ctx, {
    templateId: 'standard',
    templateVersion: 1,
    companyVersion: preview.companyVersion,
    idempotencyKey: 'preserve-custom',
  });
  const afterRow = (
    await db().select().from(hrCompany).where(eq(hrCompany.id, a.id))
  )[0];
  assert.equal(afterRow.name, before.name);
  assert.equal(afterRow.currency, before.currency);
  const policy = (await getRolePolicies(await getContext(owner, a.id))).find(
    (p) => p.role === 'hr'
  )!;
  assert.equal(policy.permissions.includes('person.write'), false);
  const otherPolicy = (await getRolePolicies(b.ctx)).find(
    (p) => p.role === 'hr'
  )!;
  assert.ok(otherPolicy.permissions.includes('person.write'));
});

test('every successful reuse key is bound and cannot later select a different template', async () => {
  const c = await company(true);
  const p = {
    templateId: 'standard',
    templateVersion: 1,
    companyVersion: 1,
    idempotencyKey: 'reused-key-bound',
  };
  assert.equal((await applyTenantTemplate(c.ctx, p)).reused, true);
  await assert.rejects(
    applyTenantTemplate(c.ctx, { ...p, templateId: 'restricted' }),
    /request key/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrTenantTemplateApplication)
        .where(eq(hrTenantTemplateApplication.companyId, c.id))
    ).length,
    1
  );
  const raceKey = 'reuse-race-key';
  const race = await Promise.allSettled([
    applyTenantTemplate(c.ctx, { ...p, idempotencyKey: raceKey }),
    applyTenantTemplate(c.ctx, {
      ...p,
      templateId: 'restricted',
      idempotencyKey: raceKey,
    }),
  ]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
});

test('changing a role policy after preview rejects the stale preview instead of changing its diff', async () => {
  const c = await company();
  const preview = await previewTenantTemplate(c.ctx, {
    templateId: 'standard',
    templateVersion: 1,
  });
  await saveTenantRole(c.ctx, {
    role: 'hr',
    version: 0,
    permissions: lockedRolePermissions('hr'),
  });
  await assert.rejects(
    applyTenantTemplate(c.ctx, {
      templateId: 'standard',
      templateVersion: 1,
      companyVersion: preview.companyVersion,
      idempotencyKey: 'stale-preview-key',
    }),
    /settings changed/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrTenantTemplateApplication)
        .where(eq(hrTenantTemplateApplication.companyId, c.id))
    ).length,
    0
  );
  const next = await previewTenantTemplate(c.ctx, {
    templateId: 'standard',
    templateVersion: 1,
  });
  assert.deepEqual(next.rolesPreserved, ['hr']);
});

test('concurrent reuse of two existing applications binds one payload to the new request key', async () => {
  const c = await company(true);
  await applyTenantTemplate(c.ctx, {
    templateId: 'restricted',
    templateVersion: 1,
    companyVersion: 1,
    idempotencyKey: 'existing-restricted',
  });
  const p = {
    templateVersion: 1,
    companyVersion: 2,
    idempotencyKey: 'two-existing-race',
  };
  const results = await Promise.allSettled([
    applyTenantTemplate(c.ctx, { ...p, templateId: 'standard' }),
    applyTenantTemplate(c.ctx, { ...p, templateId: 'restricted' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const winner = results.find(
    (r) => r.status === 'fulfilled'
  )! as PromiseFulfilledResult<{ templateId: string; id: string }>;
  assert.equal(
    (
      await applyTenantTemplate(c.ctx, {
        ...p,
        templateId: winner.value.templateId,
      })
    ).id,
    winner.value.id
  );
});

test('leave management and assigned approval permissions use the same tenant-local resolver', async () => {
  const c = await company();
  await coreCommand(c.ctx, 'member.save', {
    email: `${hrUser}@example.test`,
    role: 'hr',
    active: true,
  });
  await saveTenantRole(c.ctx, {
    role: 'hr',
    version: 0,
    permissions: permissionsForRole('hr').filter(
      (p) => p !== 'leave.manage' && p !== 'leave.approve'
    ),
  });
  const h = await getContext(hrUser, c.id);
  assert.equal(h.permissions.includes('leave.manage'), false);
  assert.equal(h.permissions.includes('leave.approve'), false);
  assert.ok(permissionsForRole('employee').includes('leave.approve'));
});
test('effective revocation denies fresh writes and old in-flight writes without side effects', async () => {
  const c = await company(true);
  await coreCommand(c.ctx, 'member.save', {
    email: `${hrUser}@example.test`,
    role: 'hr',
    active: true,
  });
  const stale = await getContext(hrUser, c.id);
  const admin = await getContext(owner, c.id);
  await saveTenantRole(admin, {
    role: 'hr',
    version: 1,
    permissions: permissionsForRole('hr').filter((p) => p !== 'person.write'),
  });
  const fresh = await getContext(hrUser, c.id);
  assert.equal(fresh.permissions.includes('person.write'), false);
  await assert.rejects(
    coreCommand(fresh, 'person.save', { fullName: 'Denied fresh' }),
    /Permission denied/
  );
  await assert.rejects(
    coreCommand(stale, 'person.save', { fullName: 'Denied stale' }),
    /Membership changed/
  );
  assert.equal(
    (await db().select().from(hrPerson).where(eq(hrPerson.companyId, c.id)))
      .length,
    0
  );
});
test('role CAS rejects stale and concurrent writes; escalation and locked capability removal denied', async () => {
  const c = await company();
  const perms = permissionsForRole('hr');
  // Current role policies can only reduce the role ceiling; HR cannot be
  // granted the two capabilities required for fixed-salary project allocation.
  await assert.rejects(
    saveTenantRole(c.ctx, {
      role: 'hr',
      version: 0,
      permissions: [...perms, 'finance.read', 'payroll.write'],
    }),
    /configurable/
  );
  await assert.rejects(
    saveTenantRole(c.ctx, {
      role: 'hr',
      version: 0,
      permissions: [...perms, 'platform.admin'],
    }),
    /configurable/
  );
  await assert.rejects(
    saveTenantRole(c.ctx, {
      role: 'hr',
      version: 0,
      permissions: perms.filter((p) => p !== 'self.read'),
    }),
    /configurable/
  );
  await assert.rejects(
    saveTenantRole(c.ctx, {
      role: 'employee',
      version: 0,
      permissions: [...permissionsForRole('employee'), 'member.write'],
    }),
    /configurable/
  );
  const results = await Promise.allSettled([
    saveTenantRole(c.ctx, { role: 'hr', version: 0, permissions: perms }),
    saveTenantRole(c.ctx, {
      role: 'hr',
      version: 0,
      permissions: lockedRolePermissions('hr'),
    }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  await assert.rejects(
    saveTenantRole(c.ctx, { role: 'hr', version: 0, permissions: perms }),
    /changed/
  );
});

test('template and role guards report a company version race without misreporting membership', async () => {
  for (const operation of ['template', 'role', 'revocation'] as const) {
    const c = await company();
    const preview = await previewTenantTemplate(c.ctx, {
      templateId: 'standard',
      templateVersion: 1,
    });
    const database = db();
    const originalBatch = database.batch;
    let changed = false;
    database.batch = async function (statements: any[]) {
      if (
        !changed &&
        statements.some((s) =>
          s.toSQL?.().sql.includes('insert into "hr_tenant_role_policy"')
        )
      ) {
        changed = true;
        if (operation === 'revocation') {
          await database
            .update(hrMembership)
            .set({
              active: false,
              version: c.ctx.authorization!.membershipVersion + 1,
            })
            .where(eq(hrMembership.id, c.ctx.membershipId));
        } else {
          await database
            .update(hrCompany)
            .set({ version: preview.companyVersion + 1 })
            .where(eq(hrCompany.id, c.id));
        }
      }
      return originalBatch.call(this, statements);
    };
    try {
      const result =
        operation === 'template'
          ? applyTenantTemplate(c.ctx, {
              templateId: 'standard',
              templateVersion: 1,
              companyVersion: preview.companyVersion,
              idempotencyKey: `company-race-${operation}`,
            })
          : saveTenantRole(c.ctx, {
              role: 'hr',
              version: 0,
              permissions: lockedRolePermissions('hr'),
            });
      await assert.rejects(
        result,
        operation === 'template'
          ? /Company settings changed\. Refresh the template preview\./
          : operation === 'role'
            ? /Role permissions changed\. Reload and try again\./
            : /Membership changed\. Reload and try again\./
      );
    } finally {
      database.batch = originalBatch;
    }
    assert.equal(changed, true);
    assert.equal(
      (
        await database
          .select()
          .from(hrTenantRolePolicy)
          .where(eq(hrTenantRolePolicy.companyId, c.id))
      ).length,
      0
    );
    assert.equal(
      (
        await database
          .select()
          .from(hrTenantTemplateApplication)
          .where(eq(hrTenantTemplateApplication.companyId, c.id))
      ).length,
      0
    );
  }
});
test('deleted membership cannot pass an atomic guard and membership role changes invalidate old contexts', async () => {
  const c = await company();
  await coreCommand(c.ctx, 'member.save', {
    email: `${hrUser}@example.test`,
    role: 'hr',
    active: true,
  });
  const member = await getContext(hrUser, c.id);
  await db()
    .delete(hrMembership)
    .where(eq(hrMembership.id, member.membershipId));
  await assert.rejects(
    atomic((q) => [
      permissionGuard(member),
      q.update(hrCompany).set({ name: 'Wrong' }).where(eq(hrCompany.id, c.id)),
    ]),
    /Membership changed/
  );
  assert.notEqual(
    (await db().select().from(hrCompany).where(eq(hrCompany.id, c.id)))[0].name,
    'Wrong'
  );
  await coreCommand(c.ctx, 'member.save', {
    email: `${hrUser}@example.test`,
    role: 'hr',
    active: true,
  });
  const beforeRoleChange = await getContext(hrUser, c.id);
  await db()
    .update(hrMembership)
    .set({ role: 'caseworker', version: 2 })
    .where(eq(hrMembership.id, beforeRoleChange.membershipId));
  await assert.rejects(
    atomic((q) => [
      permissionGuard(beforeRoleChange),
      q
        .update(hrCompany)
        .set({ name: 'Wrong role' })
        .where(eq(hrCompany.id, c.id)),
    ]),
    /Membership changed/
  );
  assert.notEqual(
    (await db().select().from(hrCompany).where(eq(hrCompany.id, c.id)))[0].name,
    'Wrong role'
  );
});
test('administrator permissions cannot be removed and last administrator remains protected', async () => {
  const c = await company(true);
  await assert.rejects(
    saveTenantRole(c.ctx, { role: 'admin', version: 1, permissions: [] }),
    /fixed/
  );
  const m = (
    await db()
      .select()
      .from(hrMembership)
      .where(eq(hrMembership.id, c.ctx.membershipId))
  )[0];
  await assert.rejects(
    coreCommand(c.ctx, 'member.save', {
      id: m.id,
      version: m.version,
      email: `${owner}@example.test`,
      role: 'hr',
      active: true,
    }),
    /At least one/
  );
});
test('tenant boundaries reject foreign company identities and central creation from bound host', async () => {
  const a = await company();
  const b = await createCompany('template-other', { name: 'Other Tenant' });
  await assert.rejects(getContext(owner, b.id), /access denied/);
  await assert.rejects(
    runWithTenantRequestBinding(
      {
        companyId: a.id,
        origin: 'https://tenant.example.test',
        hostname: 'tenant.example.test',
      },
      () => getContext(owner, b.id)
    ),
    /another company/
  );
  await assert.rejects(
    runWithTenantRequestBinding(
      {
        companyId: a.id,
        origin: 'https://tenant.example.test',
        hostname: 'tenant.example.test',
      },
      () => createCompany(owner, { name: 'Forbidden' })
    ),
    /central application/
  );
  await coreCommand(a.ctx, 'member.save', {
    email: `${hrUser}@example.test`,
    role: 'hr',
    active: true,
  });
  await assert.rejects(
    saveTenantRole(await getContext(hrUser, a.id), {
      role: 'hr',
      version: 0,
      permissions: permissionsForRole('hr'),
    }),
    /Permission denied/
  );
});
test('a failing application write rolls back all copied roles and company revision', async () => {
  const c = await company();
  await db().run(
    sql.raw(
      "CREATE TRIGGER template_test_failure BEFORE INSERT ON hr_tenant_template_application BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END"
    )
  );
  try {
    await assert.rejects(
      applyTenantTemplate(c.ctx, {
        templateId: 'standard',
        templateVersion: 1,
        companyVersion: 1,
        idempotencyKey: 'rollback-application',
      }),
      /synthetic failure/
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrTenantRolePolicy)
          .where(eq(hrTenantRolePolicy.companyId, c.id))
      ).length,
      0
    );
    assert.equal(
      (await db().select().from(hrCompany).where(eq(hrCompany.id, c.id)))[0]
        .version,
      1
    );
  } finally {
    await db().run(sql.raw('DROP TRIGGER template_test_failure'));
  }
});
test('failed quick-start rolls back company, owner and replay record together', async () => {
  const before = (await db().select().from(hrCompany)).length;
  await db().run(
    sql.raw(
      "CREATE TRIGGER template_creation_failure BEFORE INSERT ON hr_tenant_template_application BEGIN SELECT RAISE(ABORT, 'synthetic creation failure'); END"
    )
  );
  try {
    await assert.rejects(
      createCompany(owner, {
        name: 'Rollback',
        templateId: 'standard',
        templateVersion: 1,
        idempotencyKey: 'creation-rollback-key',
      }),
      /synthetic creation failure/
    );
    assert.equal((await db().select().from(hrCompany)).length, before);
    assert.equal(
      (
        await db()
          .select()
          .from(hrCompanyCreationRequest)
          .where(
            eq(hrCompanyCreationRequest.requestKey, 'creation-rollback-key')
          )
      ).length,
      0
    );
  } finally {
    await db().run(sql.raw('DROP TRIGGER template_creation_failure'));
  }
});
