import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createClient } from '@libsql/client';
import { and, eq, sql } from 'drizzle-orm';

import type { HrContext } from '../src/config/hr/types';
import type { AtomicGuard } from '../src/core/db/atomic';
import { configuredText } from '../src/lib/hr-config-text';
import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(
  join(tmpdir(), 'workpass-tenant-organization-')
);
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-organization-isolated-tests',
});
// Build the database only from the shipped D1 chain, as production does, so a
// broken 0020/0021 fails here instead of being masked by a schema push.
const migrator = createClient({ url: process.env.DATABASE_URL! });
await applyD1Migrations(migrator, { until: '0021_company_organization.sql' });
assert.equal(
  (
    await migrator.execute(
      "select name from sqlite_master where type='table' and name='hr_organization_unit'"
    )
  ).rows.length,
  0
);
// Backup the disposable baseline before additive migration. No user/runtime database is read.
await copyFile(
  join(directory, 'test.db'),
  join(directory, 'before-migration.db')
);
await migrator.batch(
  await readD1Migration('0021_company_organization.sql'),
  'write'
);
// Exercise current application code against the complete shipped schema after
// separately checking that 0021 can upgrade the historical baseline.
await applyD1Migrations(migrator, { from: '0022_' });
migrator.close();
const disposeD1 =
  process.env.HR_ORGANIZATION_D1 === '1'
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(directory, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { atomic, setAtomicModeForTests } = await import('../src/core/db/atomic');
setAtomicModeForTests('batch');
const { hrCompany, hrMembership, hrPerson, hrAuditLog } =
  await import('../src/config/db/hr-core-schema');
const { hrOrganizationUnit, hrPersonOrganization } =
  await import('../src/config/db/hr-org-schema');
const { hrTenantRolePolicy } =
  await import('../src/config/db/hr-tenant-templates-schema');
const { getContext, permissionGuard } =
  await import('../src/modules/hr/core/context');
const { permissionsForRole } = await import('../src/config/hr/permissions');
const {
  getOrganizationOptions,
  getOrganizationManagement,
  resolvePersonOrganization,
  personOrganizationGuard,
  organizationCommand,
} = await import('../src/modules/hr/organization');
after(async () => {
  await disposeD1?.();
  await cleanupHrTest(directory, disposeD1 ? undefined : db());
});

async function fixture() {
  const companyId = randomUUID(),
    personId = randomUUID(),
    personB = randomUUID(),
    owner = randomUUID(),
    hrUser = randomUUID(),
    employeeUser = randomUUID();
  const t = Date.now();
  await db().insert(hrCompany).values({
    id: companyId,
    name: 'Synthetic organization company',
    version: 1,
    createdAt: t,
    updatedAt: t,
  });
  await db()
    .insert(hrPerson)
    .values([
      {
        id: personId,
        companyId,
        fullName: 'Synthetic organization employee',
        status: 'active',
        occupation: 'Original free text retained',
        detailsJson: '{"department":"Untrusted old details"}',
        version: 1,
        createdBy: owner,
        createdAt: t,
        updatedAt: t,
      },
      {
        id: personB,
        companyId,
        fullName: 'Synthetic second employee',
        status: 'active',
        version: 1,
        createdBy: owner,
        createdAt: t,
        updatedAt: t,
      },
    ]);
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
        createdAt: t,
        updatedAt: t,
      },
      {
        id: randomUUID(),
        companyId,
        userId: hrUser,
        role: 'hr',
        active: true,
        version: 1,
        createdAt: t,
        updatedAt: t,
      },
      {
        id: randomUUID(),
        companyId,
        userId: employeeUser,
        personId,
        role: 'employee',
        active: true,
        version: 1,
        createdAt: t,
        updatedAt: t,
      },
    ]);
  const admin = await getContext(owner, companyId),
    hr = await getContext(hrUser, companyId),
    employee = await getContext(employeeUser, companyId);
  const unit = (
    kind: 'department' | 'position' | 'group',
    name: string,
    patch: Record<string, unknown> = {}
  ) =>
    organizationCommand(admin, 'unit.save', {
      version: 0,
      kind,
      name,
      active: true,
      ...patch,
    }) as Promise<{
      id: string;
      kind: string;
      name: string;
      active: boolean;
      version: number;
    }>;
  const profile = (patch: Record<string, unknown> = {}) =>
    organizationCommand(admin, 'person.save', {
      personId,
      version: 0,
      departmentId: null,
      positionId: null,
      groupIds: [],
      ...patch,
    }) as Promise<{
      personId: string;
      departmentId: string | null;
      positionId: string | null;
      groupIds: string[];
      version: number;
    }>;
  return { companyId, personId, personB, admin, hr, employee, unit, profile };
}

test('authoritative facts are empty before explicit configuration and never infer old free text', async () => {
  const f = await fixture();
  const facts = await resolvePersonOrganization(f.employee, f.personId);
  assert.deepEqual(facts.departmentIds, []);
  assert.deepEqual(facts.positionIds, []);
  assert.deepEqual(facts.groupIds, []);
  assert.equal(facts.version, 0);
  assert.equal(facts.personVersion, 1);
  assert.equal(facts.companyId, f.companyId);
  await atomic(() => [
    permissionGuard(f.employee),
    personOrganizationGuard(f.employee, facts),
  ]);
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, f.personId));
  assert.equal(person.occupation, 'Original free text retained');
  assert.equal(person.detailsJson, '{"department":"Untrusted old details"}');
});

test('same names across tenants remain independent; foreign person and organization IDs are rejected', async () => {
  const a = await fixture(),
    b = await fixture();
  const da = await a.unit('department', 'Operations'),
    dbb = await b.unit('department', 'Operations');
  assert.notEqual(da.id, dbb.id);
  await assert.rejects(
    a.profile({ departmentId: dbb.id }),
    /active organization unit/
  );
  await assert.rejects(
    a.profile({ personId: b.personId, departmentId: da.id }),
    /not found/
  );
  await assert.rejects(
    resolvePersonOrganization(a.admin, b.personId),
    /not found/
  );
  await assert.rejects(
    a.unit('department', 'Stolen', { id: dbb.id, version: dbb.version }),
    /not found/
  );
  assert.deepEqual(
    (await getOrganizationOptions(a.admin)).departments.map((row) => row.id),
    [da.id]
  );
});

test('unit kinds, duplicate names, ambiguous groups and spoofed attributes are rejected', async () => {
  const f = await fixture();
  const department = await f.unit('department', 'Operations');
  await assert.rejects(f.unit('department', ' operations '), /already exists/);
  await assert.rejects(
    f.unit('position', 'Operations', { id: department.id, version: 1 }),
    /cannot change/
  );
  await assert.rejects(
    f.profile({ positionId: department.id }),
    /correct type/
  );
  const group = await f.unit('group', 'Crew');
  await assert.rejects(f.profile({ groupIds: [group.id, group.id] }), /unique/);
  await assert.rejects(
    f.profile({ departmentIds: ['forged'] }),
    /Unrecognized/
  );
  await assert.rejects(
    organizationCommand(f.admin, 'unit.save', {
      version: 0,
      kind: 'role',
      name: 'Platform admin',
      active: true,
    }),
    /Invalid option/
  );
});

test('profile copies explicit stable IDs and inactive units stop matching while remaining repairable', async () => {
  const f = await fixture();
  const department = await f.unit('department', 'Operations'),
    position = await f.unit('position', 'Operator'),
    group = await f.unit('group', 'Crew');
  const saved = await f.profile({
    departmentId: department.id,
    positionId: position.id,
    groupIds: [group.id],
  });
  assert.equal(saved.version, 1);
  const before = await resolvePersonOrganization(f.admin, f.personId);
  assert.deepEqual(before.departmentIds, [department.id]);
  assert.deepEqual(before.positionIds, [position.id]);
  assert.deepEqual(before.groupIds, [group.id]);
  await f.unit('department', 'Operations', {
    id: department.id,
    version: 1,
    active: false,
  });
  const afterFacts = await resolvePersonOrganization(f.employee, f.personId);
  assert.deepEqual(afterFacts.departmentIds, []);
  assert.equal(
    afterFacts.unitSnapshots.find((s) => s.id === department.id)?.active,
    false
  );
  assert.deepEqual((await getOrganizationOptions(f.admin)).departments, []);
  const settings = await getOrganizationManagement(f.hr);
  assert.equal(
    settings.organizationUnits.find((row) => row.id === department.id)?.active,
    false
  );
  assert.equal(
    settings.profiles.find((row) => row.personId === f.personId)?.departmentId,
    department.id
  );
  assert.equal(settings.people.length, 2);
  await assert.rejects(
    f.profile({ version: 1, departmentId: department.id }),
    /active organization unit/
  );
  await f.unit('department', 'Operations', {
    id: department.id,
    version: 2,
    active: true,
  });
  assert.deepEqual(
    (await resolvePersonOrganization(f.employee, f.personId)).departmentIds,
    [department.id]
  );
});

test('organization names retain per-language values, legacy edits and tenant isolation', async () => {
  const a = await fixture(),
    b = await fixture();
  const unit = await a.unit('department', 'Operations', {
    nameTranslations: {
      zh: '运营部',
      en: ' Operations team ',
      bn: 'কর্মপরিচালনা',
    },
  });
  const option = (await getOrganizationOptions(a.admin)).departments.find(
    (row) => row.id === unit.id
  )!;
  assert.deepEqual(option.nameTranslations, {
    zh: '运营部',
    en: 'Operations team',
    bn: 'কর্মপরিচালনা',
  });
  assert.equal(
    configuredText(option.name, option.nameTranslations, 'zh'),
    '运营部'
  );
  assert.equal(
    configuredText(option.name, option.nameTranslations, 'ms'),
    'Operations'
  );
  assert.equal(
    (await getOrganizationOptions(b.admin)).departments.some(
      (row) => row.id === unit.id
    ),
    false
  );
  await assert.rejects(getOrganizationOptions(a.employee), /Permission denied/);
  const saved = await a.profile({ departmentId: unit.id });
  const facts = await resolvePersonOrganization(a.admin, a.personId);
  const oldClientEdit = await a.unit('department', 'Operations renamed', {
    id: unit.id,
    version: unit.version,
  });
  assert.equal(oldClientEdit.version, 2);
  const retained = (
    await getOrganizationManagement(a.hr)
  ).organizationUnits.find((row) => row.id === unit.id)!;
  assert.deepEqual(retained.nameTranslations, option.nameTranslations);
  await assert.rejects(
    atomic(() => [personOrganizationGuard(a.admin, facts)]),
    /changed/i
  );
  assert.equal(saved.departmentId, unit.id);
  await assert.rejects(
    a.unit('department', 'Operations renamed', {
      id: unit.id,
      version: 2,
      nameTranslations: { xx: 'Invalid' },
    })
  );
  await assert.rejects(
    a.unit('department', 'Operations renamed', {
      id: unit.id,
      version: 2,
      nameTranslations: { zh: ' '.repeat(3) },
    })
  );
  await assert.rejects(
    a.unit('department', 'Operations renamed', {
      id: unit.id,
      version: 2,
      nameTranslations: { zh: 'x'.repeat(121) },
    })
  );
  await assert.rejects(
    a.unit('department', 'Operations renamed', {
      id: unit.id,
      version: 1,
      nameTranslations: { zh: '旧版本' },
    }),
    /changed/i
  );
  const cleared = await a.unit('department', 'Operations renamed', {
    id: unit.id,
    version: 2,
    nameTranslations: {},
  });
  assert.equal(cleared.version, 3);
  const after = (await getOrganizationOptions(a.admin)).departments.find(
    (row) => row.id === unit.id
  )!;
  assert.deepEqual(after.nameTranslations, {});
  assert.equal(
    configuredText(after.name, after.nameTranslations, 'zh'),
    'Operations renamed'
  );
});

test('role and employee data scope are enforced for every organization entry point', async () => {
  const f = await fixture();
  await assert.rejects(getOrganizationOptions(f.employee), /Permission denied/);
  await assert.rejects(
    getOrganizationManagement(f.employee),
    /Permission denied/
  );
  await assert.rejects(
    organizationCommand(f.employee, 'unit.save', {
      version: 0,
      kind: 'department',
      name: 'Bad',
      active: true,
    }),
    /Permission denied/
  );
  await assert.rejects(
    resolvePersonOrganization(f.employee, f.personB),
    (error: unknown) =>
      error instanceof Error &&
      error.message === 'Permission denied: organization details' &&
      (error as { status?: number }).status === 403
  );
  const options = await getOrganizationOptions(f.hr);
  assert.deepEqual(options.departments, []);
});

test('profile creation, modification, deletion and person updates invalidate frozen facts', async () => {
  const f = await fixture();
  const absent = await resolvePersonOrganization(f.admin, f.personId);
  await f.profile();
  await assert.rejects(
    atomic(() => [personOrganizationGuard(f.admin, absent)]),
    /Organization details changed/
  );
  const old = await resolvePersonOrganization(f.admin, f.personId);
  await f.profile({ version: 1 });
  await assert.rejects(
    atomic(() => [personOrganizationGuard(f.admin, old)]),
    /Organization details changed/
  );
  const deleted = await resolvePersonOrganization(f.admin, f.personId);
  await db()
    .delete(hrPersonOrganization)
    .where(
      and(
        eq(hrPersonOrganization.companyId, f.companyId),
        eq(hrPersonOrganization.personId, f.personId)
      )
    );
  await assert.rejects(
    atomic(() => [personOrganizationGuard(f.admin, deleted)]),
    /Organization details changed/
  );
  const person = await resolvePersonOrganization(f.admin, f.personId);
  await db()
    .update(hrPerson)
    .set({ version: 2 })
    .where(eq(hrPerson.id, f.personId));
  await assert.rejects(
    atomic(() => [personOrganizationGuard(f.admin, person)]),
    /Organization details changed/
  );
});

test('a bound foreman can resolve their own profile without a site assignment but not unassigned peers', async () => {
  const f = await fixture();
  await db()
    .update(hrMembership)
    .set({ role: 'foreman', version: 2 })
    .where(eq(hrMembership.id, f.employee.membershipId));
  const foreman = await getContext(f.employee.userId, f.companyId);
  const facts = await resolvePersonOrganization(foreman, f.personId);
  assert.equal(facts.personId, f.personId);
  assert.equal(facts.version, 0);
  await atomic(() => [
    permissionGuard(foreman),
    personOrganizationGuard(foreman, facts),
  ]);
  await assert.rejects(
    resolvePersonOrganization(foreman, f.personB),
    /Record not found in this company/
  );
});

test('renamed, deactivated or deleted selected units invalidate the same submit guard', async () => {
  const f = await fixture();
  const group = await f.unit('group', 'Crew');
  await f.profile({ groupIds: [group.id] });
  let facts = await resolvePersonOrganization(f.admin, f.personId);
  await f.unit('group', 'Renamed Crew', { id: group.id, version: 1 });
  await assert.rejects(
    atomic(() => [personOrganizationGuard(f.admin, facts)]),
    /Organization details changed/
  );
  facts = await resolvePersonOrganization(f.admin, f.personId);
  await f.unit('group', 'Renamed Crew', {
    id: group.id,
    version: 2,
    active: false,
  });
  await assert.rejects(
    atomic(() => [personOrganizationGuard(f.admin, facts)]),
    /Organization details changed/
  );
  facts = await resolvePersonOrganization(f.admin, f.personId);
  await db()
    .delete(hrOrganizationUnit)
    .where(eq(hrOrganizationUnit.id, group.id));
  await assert.rejects(
    atomic(() => [personOrganizationGuard(f.admin, facts)]),
    /Organization details changed/
  );
});

test('cross-company facts cannot be supplied to a commit guard', async () => {
  const a = await fixture(),
    b = await fixture();
  const facts = await resolvePersonOrganization(a.admin, a.personId);
  assert.throws(
    () => personOrganizationGuard(b.admin, facts),
    /another company/
  );
});

test('concurrent first profile writes and concurrent unit edits have exactly one winner', async () => {
  const f = await fixture();
  const profiles = await Promise.allSettled([f.profile(), f.profile()]);
  assert.equal(
    profiles.filter((result) => result.status === 'fulfilled').length,
    1
  );
  const unit = await f.unit('department', 'Operations');
  const writes = await Promise.allSettled([
    f.unit('department', 'One', { id: unit.id, version: 1 }),
    f.unit('department', 'Two', { id: unit.id, version: 1 }),
  ]);
  assert.equal(
    writes.filter((result) => result.status === 'fulfilled').length,
    1
  );
  const [stored] = await db()
    .select()
    .from(hrOrganizationUnit)
    .where(eq(hrOrganizationUnit.id, unit.id));
  assert.equal(stored.version, 2);
});

test('failure in the audit write rolls back organization changes in the batch', async () => {
  const f = await fixture();
  const execute = (statement: string) =>
    disposeD1
      ? (globalThis as any).__CF_ENV__.DB.prepare(statement).run()
      : db().$client.execute(statement);
  await execute(
    "CREATE TRIGGER fail_org_audit BEFORE INSERT ON hr_audit_log WHEN NEW.action = 'organization.unit.save' BEGIN SELECT RAISE(ABORT, 'synthetic audit failure'); END"
  );
  try {
    await assert.rejects(
      f.unit('department', 'Rollback'),
      /synthetic audit failure/
    );
  } finally {
    await execute('DROP TRIGGER fail_org_audit');
  }
  const units = await db()
    .select()
    .from(hrOrganizationUnit)
    .where(eq(hrOrganizationUnit.companyId, f.companyId));
  assert.equal(units.length, 0);
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.companyId));
  assert.equal(audit.length, 0);
});

test('current effective permission revocation cannot be bypassed with an old HR context', async () => {
  const f = await fixture();
  const t = Date.now();
  await db()
    .insert(hrTenantRolePolicy)
    .values({
      id: randomUUID(),
      companyId: f.companyId,
      role: 'hr',
      permissionsJson: JSON.stringify(
        permissionsForRole('hr').filter(
          (permission) => permission !== 'organization.manage'
        )
      ),
      version: 1,
      createdAt: t,
      updatedAt: t,
    });
  await assert.rejects(
    organizationCommand(f.hr, 'unit.save', {
      version: 0,
      kind: 'department',
      name: 'Revoked',
      active: true,
    }),
    /Permission denied/
  );
  await assert.rejects(getOrganizationManagement(f.hr), /Permission denied/);
  await assert.rejects(
    atomic(() => [permissionGuard(f.hr)]),
    /Membership changed/
  );
});

test('50 groups remain within the D1 parameter budget and are checked atomically', async () => {
  const f = await fixture();
  const ids: string[] = [];
  const t = Date.now();
  for (let i = 0; i < 50; i++) {
    const id = randomUUID();
    ids.push(id);
    await db()
      .insert(hrOrganizationUnit)
      .values({
        id,
        companyId: f.companyId,
        kind: 'group',
        name: `Crew ${i}`,
        nameKey: `crew ${i}`,
        active: true,
        version: 1,
        createdAt: t,
        updatedAt: t,
      });
  }
  await f.profile({ groupIds: ids });
  const facts = await resolvePersonOrganization(f.admin, f.personId);
  assert.equal(facts.groupIds.length, 50);
  const step = personOrganizationGuard(f.admin, facts) as AtomicGuard;
  const built = db()
    .update(hrCompany)
    .set({
      id: sql`case when ${step.require} then ${hrCompany.id} else null end`,
    })
    .where(step.where)
    .toSQL();
  assert.ok(
    built.params.length <= 100,
    `${built.params.length} SQL parameters`
  );
  await atomic(() => [step]);
});

test('inactive employee cannot receive new organization configuration or workflow facts', async () => {
  const f = await fixture();
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: 2 })
    .where(eq(hrPerson.id, f.personId));
  await assert.rejects(f.profile(), /inactive/);
  await assert.rejects(
    resolvePersonOrganization(f.admin, f.personId),
    /inactive/
  );
  assert.ok(
    !(await getOrganizationManagement(f.admin)).people.some(
      (person) => person.id === f.personId
    )
  );
});
