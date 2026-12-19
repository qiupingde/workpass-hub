import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { and, eq, sql } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-employee-login-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-employee-login-test-not-a-real-secret',
  AUTH_URL: 'http://localhost:3000',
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
const dispose =
  process.env.HR_EMPLOYEE_LOGIN_D1 === '1'
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(dir, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { user, account, session } = await import('../src/config/db/schema');
const { hrMembership, hrPerson, hrEmployeeLogin, hrAuditLog } =
  await import('../src/config/db/hr-core-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const {
  configureEmployeeLogin,
  employeeLoginSettings,
  issueEmployeeLogin,
  resetEmployeeLogin,
  searchLoginCompanies,
  resolveEmployeeLogin,
  allowEmployeeAuth,
} = await import('../src/modules/hr/core/employee-login');
const { employeeSignIn, employeeChangePassword, loginCompanies } =
  await import('../src/server/hr/employee-auth');
const { getAuth } = await import('../src/core/auth');
const { authenticatedUser, errorResponse } =
  await import('../src/server/hr/http');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, dispose ? undefined : db());
});
for (const id of ['owner', 'owner-b', 'hr', 'finance', 'existing'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test`, emailVerified: true });
const company = await createCompany('owner', { name: 'Alpha Workplace' }),
  companyB = await createCompany('owner-b', { name: 'Beta Workplace' });
const admin = await getContext('owner', company.id),
  adminB = await getContext('owner-b', companyB.id);
for (const role of ['hr', 'finance'])
  await coreCommand(admin, 'member.save', {
    email: `${role}@example.test`,
    role,
    active: true,
  });
const hr = await getContext('hr', company.id),
  finance = await getContext('finance', company.id);
let requestId = 0;
const request = (path: string, body: unknown, cookie?: string) =>
  new Request(`http://localhost:3000${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-real-ip': `198.51.100.${++requestId}`,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
const signIn = (companyId: string, employeeNumber: string, password: string) =>
  employeeSignIn(
    request('/api/hr/mobile/sign-in', { companyId, employeeNumber, password })
  );
const cookie = (r: Response) =>
  r.headers
    .getSetCookie()
    .map((s) => s.split(';')[0])
    .join('; ');
let number: string,
  initialPassword: string,
  employeeId: string,
  personId: string;

test('employee access directory respects per-tenant HR permission and stale contexts', async () => {
  const { hrTenantRolePolicy } =
    await import('../src/config/db/hr-tenant-templates-schema');
  const ownerId = randomUUID(),
    hrId = randomUUID();
  for (const id of [ownerId, hrId])
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic user',
        email: `${id}@example.test`,
        emailVerified: true,
      });
  const c = await createCompany(ownerId, {
    name: 'Synthetic permission company',
  });
  const owner = await getContext(ownerId, c.id);
  await coreCommand(owner, 'member.save', {
    email: `${hrId}@example.test`,
    role: 'hr',
    active: true,
  });
  const authorized = await getContext(hrId, c.id);
  const p = await coreCommand(owner, 'person.save', {
    fullName: 'Synthetic directory person',
    status: 'active',
  });
  await issueEmployeeLogin(authorized, { personId: p.id, version: p.version });
  assert.equal((await employeeLoginSettings(authorized)).accounts.length, 1);
  const id = randomUUID(),
    t = Date.now();
  await db().insert(hrTenantRolePolicy).values({
    id,
    companyId: c.id,
    role: 'hr',
    permissionsJson: '[]',
    version: 1,
    createdAt: t,
    updatedAt: t,
  });
  await assert.rejects(employeeLoginSettings(authorized), /changed/i);
  const revoked = await getContext(hrId, c.id);
  await assert.rejects(employeeLoginSettings(revoked), /permission denied/i);
  const { GET } = await import('../src/routes/api/hr/employee-access');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: hrId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
  const readRoute = (companyId: string, withCookie = true) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/employee-access?${new URLSearchParams({ companyId })}`,
        {
          headers: withCookie
            ? { cookie: `${cookieName}=${encodeURIComponent(signed)}` }
            : {},
        }
      ),
    });
  assert.equal((await readRoute(c.id)).status, 403);
  assert.equal((await readRoute(c.id, false)).status, 401);
  assert.equal((await readRoute(company.id)).status, 403);
  assert.equal((await employeeLoginSettings(owner)).accounts.length, 1);
  await assert.rejects(employeeLoginSettings(finance), /Only HR/);
  assert.equal(
    (await employeeLoginSettings(hr)).accounts.some(
      (a: { personId: string }) => a.personId === p.id
    ),
    false
  );
  await db()
    .update(hrTenantRolePolicy)
    .set({ permissionsJson: '["employee_access.issue"]', version: 2 })
    .where(eq(hrTenantRolePolicy.id, id));
  await assert.rejects(employeeLoginSettings(revoked), /changed/i);
  const restored = await getContext(hrId, c.id);
  assert.equal((await employeeLoginSettings(restored)).accounts.length, 1);
  const allowed = await readRoute(c.id);
  assert.equal(allowed.status, 200);
  assert.match(allowed.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(((await allowed.json()) as any).data.accounts.length, 1);
  const database = db(),
    originalSelect = database.select;
  let injected = false;
  database.select = function (...args: any[]) {
    const builder = originalSelect.apply(database, args),
      originalFrom = builder.from;
    builder.from = function (table: unknown) {
      const query = originalFrom.call(builder, table);
      if (table === hrEmployeeLogin) {
        const originalThen = query.then;
        query.then = function (resolve: any, reject: any) {
          return originalThen
            .call(
              query,
              async (rows: any[]) => {
                if (!injected) {
                  injected = true;
                  await database
                    .update(hrTenantRolePolicy)
                    .set({ permissionsJson: '[]', version: 3 })
                    .where(eq(hrTenantRolePolicy.id, id));
                }
                return rows;
              },
              reject
            )
            .then(resolve, reject);
        };
      }
      return query;
    };
    return builder;
  };
  try {
    await assert.rejects(employeeLoginSettings(restored), /changed/i);
    assert.equal(injected, true);
  } finally {
    database.select = originalSelect;
  }
});
test('issued employee login cannot be rebound while unrelated company access remains independent', async () => {
  const ownerId = randomUUID(),
    workerId = randomUUID(),
    email = `${workerId}@example.test`;
  for (const id of [ownerId, workerId])
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic account',
        email: id === workerId ? email : `${id}@example.test`,
        emailVerified: true,
      });
  await db()
    .insert(account)
    .values({
      id: randomUUID(),
      accountId: workerId,
      userId: workerId,
      providerId: 'credential',
      password: await hashPassword('Synthetic-test-password-only!'),
    });
  const c = await createCompany(ownerId, { name: 'Synthetic binding company' });
  const owner = await getContext(ownerId, c.id);
  await configureEmployeeLogin(owner, {
    publicCode: `SYN${randomUUID().replaceAll('-', '').slice(0, 12)}`,
    enabled: true,
    version: 0,
  });
  const original = await coreCommand(owner, 'person.save', {
    fullName: 'Synthetic original',
    status: 'active',
  });
  const replacement = await coreCommand(owner, 'person.save', {
    fullName: 'Synthetic replacement',
    status: 'active',
  });
  await coreCommand(owner, 'member.save', {
    email,
    role: 'employee',
    personId: original.id,
    active: true,
  });
  const issued = await issueEmployeeLogin(owner, {
    personId: original.id,
    version: original.version,
  });
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(
      and(eq(hrMembership.companyId, c.id), eq(hrMembership.userId, workerId))
    );
  assert.ok(await resolveEmployeeLogin(c.id, issued.employeeNumber));
  await assert.rejects(
    coreCommand(owner, 'member.save', {
      id: member.id,
      email,
      role: 'employee',
      personId: replacement.id,
      active: true,
      version: member.version,
    }),
    /issued employee account cannot be reassigned/i
  );
  assert.equal((await getContext(workerId, c.id)).personId, original.id);
  assert.ok(await resolveEmployeeLogin(c.id, issued.employeeNumber));
  await coreCommand(owner, 'member.save', {
    id: member.id,
    email,
    role: 'employee',
    personId: original.id,
    active: false,
    version: member.version,
  });
  assert.equal(await resolveEmployeeLogin(c.id, issued.employeeNumber), null);
  await coreCommand(owner, 'member.save', {
    id: member.id,
    email,
    role: 'employee',
    personId: original.id,
    active: true,
    version: member.version + 1,
  });
  assert.ok(await resolveEmployeeLogin(c.id, issued.employeeNumber));
  const otherCompany = await createCompany(ownerId, {
    name: 'Synthetic separate company',
  });
  const otherOwner = await getContext(ownerId, otherCompany.id);
  const a = await coreCommand(otherOwner, 'person.save', {
    fullName: 'Synthetic other A',
    status: 'active',
  });
  const b = await coreCommand(otherOwner, 'person.save', {
    fullName: 'Synthetic other B',
    status: 'active',
  });
  const linked = await coreCommand(otherOwner, 'member.save', {
    email,
    role: 'employee',
    personId: a.id,
    active: true,
  });
  const [otherMember] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, linked.id));
  await coreCommand(otherOwner, 'member.save', {
    id: otherMember.id,
    email,
    role: 'employee',
    personId: b.id,
    active: true,
    version: otherMember.version,
  });
  assert.equal((await getContext(workerId, otherCompany.id)).personId, b.id);
  assert.ok(await resolveEmployeeLogin(c.id, issued.employeeNumber));
  const { setEmployeePayslipAccess } =
    await import('../src/modules/hr/core/employee-login');
  const [beforeLoss] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, member.id));
  await setEmployeePayslipAccess(owner, {
    personId: original.id,
    membershipId: member.id,
    version: beforeLoss.version,
    enabled: false,
  });
  // Fault-injected missing membership must not permit an issued login to be rebound.
  await db().delete(hrMembership).where(eq(hrMembership.id, member.id));
  await assert.rejects(
    coreCommand(owner, 'member.save', {
      email,
      role: 'employee',
      personId: replacement.id,
      active: true,
    }),
    /issued employee account cannot be reassigned/i
  );
  await coreCommand(owner, 'member.save', {
    email,
    role: 'employee',
    personId: original.id,
    active: true,
  });
  assert.ok(await resolveEmployeeLogin(c.id, issued.employeeNumber));
  assert.equal((await getContext(workerId, c.id)).selfPayslipEnabled, false);
  assert.equal(
    (await getContext(workerId, otherCompany.id)).selfPayslipEnabled,
    true
  );
});

test('concurrent issued-login creation blocks an already prepared membership rebind', async () => {
  const ownerId = randomUUID(),
    workerId = randomUUID(),
    email = `${workerId}@example.test`;
  for (const id of [ownerId, workerId])
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic race account',
        email: id === workerId ? email : `${id}@example.test`,
        emailVerified: true,
      });
  const c = await createCompany(ownerId, {
    name: 'Synthetic concurrent binding company',
  });
  const owner = await getContext(ownerId, c.id);
  const oldPerson = await coreCommand(owner, 'person.save', {
    fullName: 'Synthetic race old',
    status: 'active',
  });
  const newPerson = await coreCommand(owner, 'person.save', {
    fullName: 'Synthetic race new',
    status: 'active',
  });
  const linked = await coreCommand(owner, 'member.save', {
    email,
    role: 'employee',
    personId: oldPerson.id,
    active: true,
  });
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, linked.id));
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (statements: any[]) {
    if (
      !injected &&
      statements.some((statement) =>
        statement.toSQL?.().sql.includes('update "hr_membership"')
      )
    ) {
      injected = true;
      await database.insert(hrEmployeeLogin).values({
        id: randomUUID(),
        companyId: c.id,
        personId: oldPerson.id,
        userId: workerId,
        employeeNumber: `RACE${randomUUID().replaceAll('-', '').slice(0, 12)}`,
        managedAccount: false,
        requiresPasswordChange: false,
        createdAt: Date.now(),
        createdBy: owner.userId,
      });
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(
      coreCommand(owner, 'member.save', {
        id: member.id,
        email,
        role: 'employee',
        personId: newPerson.id,
        active: true,
        version: member.version,
      })
    );
    assert.equal(injected, true);
  } finally {
    database.batch = originalBatch;
  }
  const [after] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, member.id));
  assert.equal(after.personId, oldPerson.id);
  assert.equal(after.version, member.version);
  assert.equal(
    (
      await db()
        .select()
        .from(hrEmployeeLogin)
        .where(eq(hrEmployeeLogin.userId, workerId))
    ).length,
    1
  );
});
test('company directory is explicitly opted in, bounded and exposes only public labels', async () => {
  assert.deepEqual(await searchLoginCompanies('Workplace'), []);
  await assert.rejects(
    configureEmployeeLogin(hr, {
      publicCode: 'ALPHA',
      enabled: true,
      version: 0,
    }),
    /administrators/
  );
  await configureEmployeeLogin(admin, {
    publicCode: 'alpha',
    enabled: true,
    version: 0,
  });
  const rows = await searchLoginCompanies('Alpha');
  assert.deepEqual(rows, [
    { id: company.id, name: 'Alpha Workplace', code: 'ALPHA' },
  ]);
  assert.deepEqual(await searchLoginCompanies('%%'), []);
  await assert.rejects(
    configureEmployeeLogin(adminB, {
      publicCode: 'ALPHA',
      enabled: true,
      version: 0,
    }),
    /already in use/
  );
  await assert.rejects(
    configureEmployeeLogin(admin, {
      publicCode: 'ALPHA',
      enabled: true,
      version: 0,
    }),
    /changed/
  );
});
test('HR issues one number and new employee credentials atomically, no email is needed', async () => {
  const p = await coreCommand(admin, 'person.save', {
    fullName: 'Test Employee',
    status: 'active',
  });
  personId = p.id;
  await assert.rejects(
    issueEmployeeLogin(finance, { personId, version: p.version }),
    /Only HR/
  );
  const result = await issueEmployeeLogin(hr, { personId, version: p.version });
  assert.match(result.employeeNumber, /^EMP-[A-F0-9]{8}$/);
  assert.equal(result.requiresPasswordChange, true);
  assert.ok(result.initialPassword);
  number = result.employeeNumber;
  initialPassword = result.initialPassword!;
  const [stored] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, personId));
  assert.equal(stored.personnelCode, number);
  const identity = await resolveEmployeeLogin(company.id, number.toLowerCase());
  assert.ok(identity);
  employeeId = identity!.userId;
  const [internalUser] = await db()
    .select()
    .from(user)
    .where(eq(user.id, employeeId));
  assert.equal(internalUser.emailVerified, false);
  const [credential] = await db()
    .select()
    .from(account)
    .where(eq(account.userId, employeeId));
  assert.notEqual(credential.password, initialPassword);
  assert.ok(
    await verifyPassword({
      hash: credential.password!,
      password: initialPassword,
    })
  );
  const logs = await db().select().from(hrAuditLog);
  assert.ok(!JSON.stringify(logs).includes(initialPassword));
  assert.ok(!JSON.stringify(logs).includes(credential.password!));
  const repeated = await issueEmployeeLogin(hr, {
    personId,
    version: stored.version,
  });
  assert.equal(repeated.initialPassword, null);
  assert.equal(repeated.alreadyIssued, true);
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      id: personId,
      version: stored.version,
      personnelCode: 'RENAMED',
    }),
    /cannot be changed/
  );
});
test('repeat issue does not record a stale password-change status after a concurrent change', async () => {
  const created = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic concurrent access',
    status: 'active',
  });
  await issueEmployeeLogin(admin, {
    personId: created.id,
    version: created.version,
  });
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, created.id));
  const database = db(),
    originalSelect = database.select;
  let injected = false;
  database.select = function (...args: any[]) {
    const builder = originalSelect.apply(database, args),
      originalFrom = builder.from;
    builder.from = function (table: unknown) {
      const query = originalFrom.call(builder, table);
      if (table === hrEmployeeLogin) {
        const originalThen = query.then;
        query.then = function (resolve: any, reject: any) {
          return originalThen
            .call(
              query,
              async (rows: any[]) => {
                if (
                  !injected &&
                  rows.some((row) => row.personId === person.id)
                ) {
                  injected = true;
                  await database
                    .update(hrEmployeeLogin)
                    .set({ requiresPasswordChange: false })
                    .where(eq(hrEmployeeLogin.personId, person.id));
                }
                return rows;
              },
              reject
            )
            .then(resolve, reject);
        };
      }
      return query;
    };
    return builder;
  };
  const input = {
    personId: person.id,
    version: person.version,
    idempotencyKey: randomUUID(),
  };
  try {
    await assert.rejects(issueEmployeeLogin(admin, input), /changed/i);
    assert.equal(injected, true);
  } finally {
    database.select = originalSelect;
  }
  const result = await issueEmployeeLogin(admin, input);
  assert.equal(result.alreadyIssued, true);
  assert.equal(result.requiresPasswordChange, false);
  assert.equal(result.initialPassword, null);
});
test('bounded employee access views preserve person, role and tenant boundaries', async () => {
  const {
    employeeAccessSummary,
    employeeAccessPerson,
    setEmployeePayslipAccess,
  } = await import('../src/modules/hr/core/employee-login');
  const { GET } = await import('../src/routes/api/hr/employee-access');
  const p = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic bounded view',
    status: 'active',
  });
  const summary = await employeeAccessSummary(admin);
  assert.equal(summary.format, 'employee-access-v2');
  assert.equal('accounts' in summary, false);
  assert.equal('members' in summary, false);
  let detail = await employeeAccessPerson(admin, p.id);
  assert.equal(detail.companyId, company.id);
  assert.equal(detail.personId, p.id);
  assert.equal(detail.account, null);
  assert.equal(detail.member, null);
  assert.deepEqual(detail.unbound, {
    available: true,
    enabled: true,
    version: 0,
  });
  assert.equal((await employeeAccessPerson(hr, p.id)).unbound, null);
  await assert.rejects(employeeAccessPerson(adminB, p.id), /not found/i);
  await assert.rejects(employeeAccessPerson(finance, p.id), /only HR/i);
  await issueEmployeeLogin(admin, { personId: p.id, version: p.version });
  detail = await employeeAccessPerson(admin, p.id);
  const full = await employeeLoginSettings(admin);
  assert.deepEqual(
    detail.account,
    full.accounts.find((x: any) => x.personId === p.id)
  );
  assert.deepEqual(
    detail.member,
    full.members.find((x: any) => x.personId === p.id)
  );
  assert.equal(detail.unbound, null);
  assert.ok(detail.member);
  await setEmployeePayslipAccess(admin, {
    personId: p.id,
    membershipId: detail.member!.membershipId,
    version: detail.member!.membershipVersion,
    enabled: false,
  });
  detail = await employeeAccessPerson(admin, p.id);
  assert.equal(detail.member?.selfPayslipEnabled, false);
  assert.equal(detail.account?.selfPayslipEnabled, false);
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, detail.member!.membershipId));
  const inactive = await employeeAccessPerson(admin, p.id),
    inactiveLegacy = await employeeLoginSettings(admin);
  assert.deepEqual(
    inactive.account,
    inactiveLegacy.accounts.find((x: any) => x.personId === p.id)
  );
  assert.deepEqual(
    inactive.member,
    inactiveLegacy.members.find((x: any) => x.personId === p.id)
  );
  assert.equal(inactive.member?.membershipActive, false);
  await db()
    .update(hrMembership)
    .set({ active: true })
    .where(eq(hrMembership.id, detail.member!.membershipId));
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64'),
    cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  const get = (view: string, id?: string) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/employee-access?${new URLSearchParams({ companyId: company.id, view, ...(id ? { personId: id } : {}) })}`,
        { headers: { cookie } }
      ),
    });
  const summaryResponse = await get('summary');
  assert.equal(summaryResponse.status, 200);
  assert.match(summaryResponse.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(
    ((await summaryResponse.json()) as any).data.format,
    'employee-access-v2'
  );
  const personResponse = await get('person', p.id);
  assert.equal(personResponse.status, 200);
  assert.equal(
    ((await personResponse.json()) as any).data.member.selfPayslipEnabled,
    false
  );
  assert.equal((await get('person', 'foreign-person')).status, 404);
  assert.equal((await get('unknown')).status, 400);
  // Fault injection uses an isolated user so other account tests remain independent.
  const mismatchedUserId = randomUUID();
  await db()
    .insert(user)
    .values({
      id: mismatchedUserId,
      name: 'Synthetic mismatched user',
      email: `${mismatchedUserId}@example.test`,
    });
  await db()
    .update(hrEmployeeLogin)
    .set({ userId: mismatchedUserId })
    .where(
      and(
        eq(hrEmployeeLogin.companyId, company.id),
        eq(hrEmployeeLogin.personId, p.id)
      )
    );
  const mismatch = await employeeAccessPerson(admin, p.id),
    legacy = await employeeLoginSettings(admin);
  assert.deepEqual(
    mismatch.account,
    legacy.accounts.find((x: any) => x.personId === p.id)
  );
  assert.deepEqual(
    mismatch.member,
    legacy.members.find((x: any) => x.personId === p.id)
  );
  assert.equal(mismatch.account?.membershipId, null);
  assert.equal(mismatch.member?.selfPayslipEnabled, false);
});
test('bounded employee access read rejects permission revocation during the query', async () => {
  const { employeeAccessPerson } =
    await import('../src/modules/hr/core/employee-login');
  const { hrTenantRolePolicy } =
    await import('../src/config/db/hr-tenant-templates-schema');
  const ownerId = randomUUID(),
    hrId = randomUUID();
  for (const id of [ownerId, hrId])
    await db()
      .insert(user)
      .values({ id, name: 'Synthetic race user', email: `${id}@example.test` });
  const c = await createCompany(ownerId, { name: 'Synthetic access race' }),
    owner = await getContext(ownerId, c.id);
  const p = await coreCommand(owner, 'person.save', {
    fullName: 'Synthetic race person',
    status: 'active',
  });
  await coreCommand(owner, 'member.save', {
    email: `${hrId}@example.test`,
    role: 'hr',
    active: true,
  });
  const actor = await getContext(hrId, c.id),
    database = db(),
    originalSelect = database.select;
  let injected = false;
  database.select = function (...args: any[]) {
    const builder = originalSelect.apply(database, args),
      originalFrom = builder.from;
    builder.from = function (table: unknown) {
      const query = originalFrom.call(builder, table);
      if (table === hrPerson) {
        const originalThen = query.then;
        query.then = function (resolve: any, reject: any) {
          return originalThen
            .call(
              query,
              async (rows: any[]) => {
                if (!injected) {
                  injected = true;
                  const now = Date.now();
                  await database.insert(hrTenantRolePolicy).values({
                    id: randomUUID(),
                    companyId: c.id,
                    role: 'hr',
                    permissionsJson: '[]',
                    version: 1,
                    createdAt: now,
                    updatedAt: now,
                  });
                }
                return rows;
              },
              reject
            )
            .then(resolve, reject);
        };
      }
      return query;
    };
    return builder;
  };
  try {
    await assert.rejects(employeeAccessPerson(actor, p.id), /changed/i);
    assert.equal(injected, true);
  } finally {
    database.select = originalSelect;
  }
  await assert.rejects(
    employeeAccessPerson(await getContext(hrId, c.id), p.id),
    /permission/i
  );
});
test('employee access people search is bounded, tenant scoped and permission checked', async () => {
  const { searchEmployeeAccessPeople } =
    await import('../src/modules/hr/core/employee-login');
  const { hrTenantRolePolicy } =
    await import('../src/config/db/hr-tenant-templates-schema');
  const { GET } = await import('../src/routes/api/hr/employee-access');
  const ownerId = randomUUID(),
    hrId = randomUUID();
  for (const id of [ownerId, hrId])
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic search user',
        email: `${id}@example.test`,
      });
  const c = await createCompany(ownerId, { name: 'Synthetic search tenant' }),
    owner = await getContext(ownerId, c.id);
  await coreCommand(owner, 'member.save', {
    email: `${hrId}@example.test`,
    role: 'hr',
    active: true,
  });
  const searchHr = await getContext(hrId, c.id);
  const now = Date.now();
  const rows = Array.from({ length: 56 }, (_, i) => ({
    id: randomUUID(),
    companyId: c.id,
    fullName: `Search Worker ${String(i).padStart(2, '0')}`,
    personnelCode: `FIND-${String(i).padStart(3, '0')}`,
    status: 'active',
    passportNumber: `SYN-${i}`,
    version: 1,
    createdAt: now,
    updatedAt: now,
    createdBy: ownerId,
  }));
  for (let i = 0; i < rows.length; i += 2)
    await db()
      .insert(hrPerson)
      .values(rows.slice(i, i + 2));
  await db().insert(hrPerson).values({
    id: randomUUID(),
    companyId: c.id,
    fullName: 'Search inactive',
    personnelCode: 'FIND-INACTIVE',
    status: 'inactive',
    version: 1,
    createdAt: now,
    updatedAt: now,
    createdBy: ownerId,
  });
  await db().insert(hrPerson).values({
    id: randomUUID(),
    companyId: companyB.id,
    fullName: 'Search foreign',
    personnelCode: 'FIND-FOREIGN',
    status: 'active',
    version: 1,
    createdAt: now,
    updatedAt: now,
    createdBy: 'owner-b',
  });
  const first = await searchEmployeeAccessPeople(searchHr, 'Search Worker');
  assert.equal(first.items.length, 50);
  assert.equal(first.hasMore, true);
  const second = await searchEmployeeAccessPeople(searchHr, 'Search Worker', 2);
  assert.equal(second.page, 2);
  assert.equal(second.items.length, 6);
  assert.equal(second.hasMore, false);
  assert.equal(second.items[5]?.id, rows[55]?.id);
  assert.ok(
    second.items.every(
      (row) => !first.items.some((prior) => prior.id === row.id)
    )
  );
  await assert.rejects(searchEmployeeAccessPeople(searchHr, '', 0));
  assert.deepEqual(Object.keys(first.items[0]!).sort(), [
    'fullName',
    'id',
    'personnelCode',
    'version',
  ]);
  const match = await searchEmployeeAccessPeople(searchHr, 'find-055');
  assert.equal(match.items.length, 1);
  assert.equal(match.items[0]?.id, rows[55]?.id);
  assert.equal(match.hasMore, false);
  assert.equal(
    (await searchEmployeeAccessPeople(searchHr, 'FIND-INACTIVE')).items.length,
    0
  );
  assert.equal(
    (await searchEmployeeAccessPeople(searchHr, 'FIND-FOREIGN')).items.length,
    0
  );
  assert.equal(
    (await searchEmployeeAccessPeople(searchHr, 'SYN-55')).items.length,
    0
  );
  await assert.rejects(searchEmployeeAccessPeople(finance, ''), /only HR/i);
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: hrId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
      .name,
    signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  const get = (q: string) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/employee-access?${new URLSearchParams({ companyId: c.id, peopleSearch: q })}`,
        { headers: { cookie } }
      ),
    });
  const response = await get('find-055');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(((await response.json()) as any).data.items[0].id, rows[55]?.id);
  const pageResponse = await GET({
    request: new Request(
      `http://localhost:3000/api/hr/employee-access?${new URLSearchParams({ companyId: c.id, peopleSearch: 'Search Worker', peoplePage: '2' })}`,
      { headers: { cookie } }
    ),
  });
  assert.equal(pageResponse.status, 200);
  const pageData = ((await pageResponse.json()) as any).data;
  assert.equal(pageData.page, 2);
  assert.equal(pageData.items.length, 6);
  assert.equal(pageData.items[5].id, rows[55]?.id);
  const policyId = randomUUID();
  await db().insert(hrTenantRolePolicy).values({
    id: policyId,
    companyId: c.id,
    role: 'hr',
    permissionsJson: '["employee_access.issue"]',
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  await assert.rejects(searchEmployeeAccessPeople(searchHr, ''), /changed/i);
  // HR's person.read is locked by the current role model and remains present.
  assert.equal(
    (await searchEmployeeAccessPeople(await getContext(hrId, c.id), 'find-055'))
      .items.length,
    1
  );
  assert.equal((await get('find-055')).status, 200);
  await db()
    .update(hrTenantRolePolicy)
    .set({ permissionsJson: '["person.read"]', version: 2 })
    .where(eq(hrTenantRolePolicy.id, policyId));
  await assert.rejects(
    searchEmployeeAccessPeople(await getContext(hrId, c.id), ''),
    /permission/i
  );
  assert.equal((await get('find-055')).status, 403);
});
test('unbound payslip policy HTTP is tenant scoped and ready before issuance', async () => {
  const { GET, POST } = await import('../src/routes/api/hr/employee-access');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function sessionCookie(userId: string) {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    return `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  }
  const adminCookie = await sessionCookie(admin.userId),
    hrCookie = await sessionCookie(hr.userId),
    otherCookie = await sessionCookie(adminB.userId);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic unbound HTTP',
    status: 'active',
  });
  const endpoint = 'http://localhost:3000/api/hr/employee-access';
  const get = (credential: string) =>
    GET({
      request: new Request(
        `${endpoint}?${new URLSearchParams({ companyId: company.id, unboundPayslipPersonId: person.id })}`,
        { headers: { cookie: credential } }
      ),
    });
  const post = (credential: string, data: unknown) =>
    POST({
      request: new Request(endpoint, {
        method: 'POST',
        headers: {
          cookie: credential,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: company.id,
          action: 'unboundPayslipAccess',
          data,
        }),
      }),
    });
  assert.equal((await get('')).status, 401);
  assert.equal((await get(hrCookie)).status, 403);
  assert.equal((await get(otherCookie)).status, 403);
  const response = await get(adminCookie);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  assert.deepEqual(((await response.json()) as any).data, {
    available: true,
    enabled: true,
    version: 0,
  });
  const change = { personId: person.id, version: 0, enabled: false };
  assert.equal((await post(hrCookie, change)).status, 403);
  assert.equal((await post(adminCookie, change)).status, 200);
  assert.equal((await post(adminCookie, change)).status, 409);
  const state = ((await (await get(adminCookie)).json()) as any).data;
  assert.deepEqual(state, { available: true, enabled: false, version: 1 });
  await issueEmployeeLogin(admin, {
    personId: person.id,
    version: person.version,
  });
  const [login] = await db()
    .select()
    .from(hrEmployeeLogin)
    .where(
      and(
        eq(hrEmployeeLogin.companyId, company.id),
        eq(hrEmployeeLogin.personId, person.id)
      )
    );
  assert.equal(
    (await getContext(login.userId, company.id)).selfPayslipEnabled,
    false
  );
  assert.equal(
    ((await (await get(adminCookie)).json()) as any).data.available,
    false
  );
  assert.equal(
    (await post(adminCookie, { ...change, version: 1, enabled: true })).status,
    409
  );
});
test('payslip switch HTTP requires company administrator and does not disable employee sign-in', async () => {
  const { GET, POST } = await import('../src/routes/api/hr/employee-access');
  const { createHmac } = await import('node:crypto');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function sessionCookie(userId: string) {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    return `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  }
  const adminCookie = await sessionCookie(admin.userId),
    hrCookie = await sessionCookie(hr.userId),
    foreignCookie = await sessionCookie(adminB.userId);
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, company.id),
        eq(hrMembership.personId, personId)
      )
    );
  const endpoint = 'http://localhost:3000/api/hr/employee-access';
  const post = (credential: string, data: unknown) =>
    POST({
      request: new Request(endpoint, {
        method: 'POST',
        headers: {
          cookie: credential,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: company.id,
          action: 'payslipAccess',
          data,
        }),
      }),
    });
  const data = {
    personId,
    membershipId: member.id,
    version: member.version,
    enabled: false,
  };
  assert.equal((await post(hrCookie, data)).status, 403);
  assert.equal((await post(foreignCookie, data)).status, 403);
  assert.equal((await post('', data)).status, 401);
  assert.equal(
    (await post(adminCookie, { ...data, personId: 'foreign-person' })).status,
    404
  );
  const result = await post(adminCookie, data);
  assert.equal(result.status, 200);
  const updated = ((await result.json()) as any).data;
  const otherId = randomUUID();
  await db()
    .insert(user)
    .values({
      id: otherId,
      name: 'Synthetic linked employee',
      email: `${otherId}@example.test`,
      emailVerified: true,
    });
  const otherPerson = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic linked person',
    status: 'active',
  });
  await coreCommand(admin, 'member.save', {
    email: `${otherId}@example.test`,
    role: 'employee',
    personId: otherPerson.id,
    active: true,
  });
  const directory = await GET({
    request: new Request(`${endpoint}?companyId=${company.id}`, {
      headers: { cookie: adminCookie },
    }),
  });
  assert.equal(directory.status, 200);
  const employee = ((await directory.json()) as any).data.accounts.find(
    (r: any) => r.personId === personId
  );
  assert.equal(employee.selfPayslipEnabled, false);
  assert.equal(employee.membershipVersion, updated.version);
  const resultData = await employeeLoginSettings(admin);
  assert.equal(
    resultData.members.some(
      (r: { personId: string | null }) => r.personId === otherPerson.id
    ),
    true
  );
  assert.equal(
    resultData.accounts.some(
      (r: { personId: string }) => r.personId === otherPerson.id
    ),
    false
  );
  const linked = resultData.members.find(
    (r: { personId: string | null }) => r.personId === otherPerson.id
  )!;
  const linkedChange = await post(adminCookie, {
    personId: otherPerson.id,
    membershipId: linked.membershipId,
    version: linked.membershipVersion,
    enabled: false,
  });
  assert.equal(linkedChange.status, 200);
  assert.equal(
    (await getContext(otherId, company.id)).selfPayslipEnabled,
    false
  );
  assert.equal((await signIn(company.id, number, initialPassword)).status, 200);
  assert.equal((await post(adminCookie, data)).status, 409);
  assert.equal(
    (
      await post(adminCookie, {
        ...data,
        version: updated.version,
        enabled: true,
      })
    ).status,
    200
  );
});
test('first sign-in returns standard cookie but all HR business access is blocked until password change', async () => {
  const response = await signIn(company.id, number, initialPassword);
  assert.equal(response.status, 200);
  assert.ok(cookie(response));
  assert.deepEqual((await response.json()).data, {
    companyId: company.id,
    requiresPasswordChange: true,
  });
  const credentials = cookie(response);
  await assert.rejects(
    authenticatedUser(
      new Request('http://localhost:3000/api/hr/mobile', {
        headers: { cookie: credentials },
      })
    ),
    (e: any) => {
      assert.equal(e.status, 403);
      assert.equal(e.reasonCode, 'employee_password_change_required');
      assert.equal(errorResponse(e).status, 403);
      return true;
    }
  );
  const wrong = await employeeChangePassword(
    request(
      '/api/hr/mobile/change-password',
      {
        currentPassword: 'incorrect',
        newPassword: 'Another-strong-password-2026',
      },
      credentials
    )
  );
  assert.equal(wrong.status, 401);
  await new Promise((r) => setTimeout(r, 550));
  const short = await employeeChangePassword(
    request(
      '/api/hr/mobile/change-password',
      { currentPassword: initialPassword, newPassword: 'short' },
      credentials
    )
  );
  assert.equal(short.status, 400);
  await new Promise((r) => setTimeout(r, 550));
  await db()
    .insert(session)
    .values({
      id: 'other-employee-session',
      token: 'isolated-other-session',
      userId: employeeId,
      expiresAt: new Date(Date.now() + 600000),
    });
  const changed = await employeeChangePassword(
    request(
      '/api/hr/mobile/change-password',
      {
        currentPassword: initialPassword,
        newPassword: 'Another-strong-password-2026',
      },
      credentials
    )
  );
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).data.companyId, company.id);
  assert.equal(
    (
      await authenticatedUser(
        new Request('http://localhost:3000/api/hr/mobile', {
          headers: { cookie: credentials },
        })
      )
    ).id,
    employeeId
  );
  assert.equal(
    (
      await db()
        .select()
        .from(session)
        .where(eq(session.id, 'other-employee-session'))
    ).length,
    0
  );
  assert.equal((await signIn(company.id, number, initialPassword)).status, 401);
  const newLogin = await signIn(
    company.id,
    number,
    'Another-strong-password-2026'
  );
  assert.equal(newLogin.status, 200);
  assert.equal((await newLogin.json()).data.requiresPasswordChange, false);
});
test('wrong company, unknown code, disabled identity and cross-origin login fail without account disclosure', async () => {
  const bad1 = await signIn(
    companyB.id,
    number,
    'Another-strong-password-2026'
  );
  const bad2 = await signIn(
    company.id,
    'UNKNOWN-123',
    'Another-strong-password-2026'
  );
  assert.equal(bad1.status, 401);
  assert.equal(bad2.status, 401);
  assert.equal((await bad1.json()).message, (await bad2.json()).message);
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(
      and(
        eq(hrMembership.companyId, company.id),
        eq(hrMembership.userId, employeeId)
      )
    );
  assert.equal(
    (await signIn(company.id, number, 'Another-strong-password-2026')).status,
    401
  );
  await db()
    .update(hrMembership)
    .set({ active: true })
    .where(
      and(
        eq(hrMembership.companyId, company.id),
        eq(hrMembership.userId, employeeId)
      )
    );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive' })
    .where(eq(hrPerson.id, personId));
  assert.equal(await resolveEmployeeLogin(company.id, number), null);
  await db()
    .update(hrPerson)
    .set({ status: 'active' })
    .where(eq(hrPerson.id, personId));
  const cross = request('/api/hr/mobile/sign-in', {
    companyId: company.id,
    employeeNumber: number,
    password: 'Another-strong-password-2026',
  });
  cross.headers.set('origin', 'https://untrusted.example');
  assert.equal((await employeeSignIn(cross)).status, 403);
});
test('issuing an existing linked account retains its password and personnel code', async () => {
  const originalHash = await hashPassword('Existing-account-password-2026');
  await db().insert(account).values({
    id: 'existing-credential',
    accountId: 'existing',
    userId: 'existing',
    providerId: 'credential',
    password: originalHash,
  });
  const p = await coreCommand(admin, 'person.save', {
    fullName: 'Existing Employee',
    status: 'active',
    personnelCode: 'WK-001',
  });
  await coreCommand(admin, 'member.save', {
    email: 'existing@example.test',
    role: 'employee',
    personId: p.id,
    active: true,
  });
  const issued = await issueEmployeeLogin(hr, {
    personId: p.id,
    version: p.version,
  });
  assert.equal(issued.employeeNumber, 'WK-001');
  assert.equal(issued.initialPassword, null);
  assert.equal(issued.requiresPasswordChange, false);
  const [same] = await db()
    .select()
    .from(account)
    .where(eq(account.id, 'existing-credential'));
  assert.equal(same.password, originalHash);
  assert.equal(
    (await signIn(company.id, 'wk-001', 'Existing-account-password-2026'))
      .status,
    200
  );
});
test('HR can reset a lost password on a company-issued login; own accounts are never reset', async () => {
  const p = await coreCommand(admin, 'person.save', {
    fullName: 'Lost Slip Employee',
    status: 'active',
  });
  const issued = await issueEmployeeLogin(hr, {
    personId: p.id,
    version: p.version,
  });
  const signedIn = await signIn(
    company.id,
    issued.employeeNumber,
    issued.initialPassword!
  );
  assert.equal(signedIn.status, 200);
  const identity = await resolveEmployeeLogin(
    company.id,
    issued.employeeNumber
  );
  const [fresh] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, p.id));
  await assert.rejects(
    resetEmployeeLogin(finance, {
      reason: 'Verified employee request',
      personId: p.id,
      version: fresh.version,
    }),
    /Only HR/
  );
  await assert.rejects(
    resetEmployeeLogin(hr, {
      reason: 'Verified employee request',
      personId: p.id,
      version: fresh.version - 1,
    }),
    /changed/
  );
  await assert.rejects(
    resetEmployeeLogin(hr, { personId: p.id, version: fresh.version })
  );
  await assert.rejects(
    resetEmployeeLogin(hr, {
      personId: p.id,
      version: fresh.version,
      reason: '   ',
    })
  );
  await assert.rejects(
    resetEmployeeLogin(hr, {
      personId: p.id,
      version: fresh.version,
      reason: 'x'.repeat(501),
    })
  );
  const [beforeReset] = await db()
    .select()
    .from(account)
    .where(eq(account.userId, identity!.userId));
  assert.ok(
    await verifyPassword({
      hash: beforeReset.password!,
      password: issued.initialPassword!,
    })
  );
  assert.ok(
    (
      await db()
        .select()
        .from(session)
        .where(eq(session.userId, identity!.userId))
    ).length > 0
  );
  const reset = await resetEmployeeLogin(hr, {
    reason: 'Verified employee request',
    personId: p.id,
    version: fresh.version,
  });
  assert.ok(reset.initialPassword);
  assert.notEqual(reset.initialPassword, issued.initialPassword);
  assert.equal(reset.employeeNumber, issued.employeeNumber);
  assert.equal(reset.requiresPasswordChange, true);
  assert.equal(
    (
      await db()
        .select()
        .from(session)
        .where(eq(session.userId, identity!.userId))
    ).length,
    0,
    'Every session of the account is signed out'
  );
  const [login] = await db()
    .select()
    .from(hrEmployeeLogin)
    .where(eq(hrEmployeeLogin.personId, p.id));
  assert.equal(login.requiresPasswordChange, true);
  assert.equal(
    (await signIn(company.id, issued.employeeNumber, issued.initialPassword!))
      .status,
    401
  );
  const again = await signIn(
    company.id,
    issued.employeeNumber,
    reset.initialPassword
  );
  assert.equal(again.status, 200);
  assert.equal((await again.json()).data.requiresPasswordChange, true);
  const logs = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.action, 'person.employeeLogin.reset'));
  assert.equal(logs.length, 1);
  assert.equal(logs[0].reason, 'Verified employee request');
  assert.ok(!JSON.stringify(logs).includes(reset.initialPassword));
  // The linked global account from the previous test keeps its own password.
  const [existing] = await db()
    .select()
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, company.id),
        eq(hrPerson.personnelCode, 'WK-001')
      )
    );
  await assert.rejects(
    resetEmployeeLogin(hr, {
      reason: 'Verified employee request',
      personId: existing.id,
      version: existing.version,
    }),
    /their own account/
  );
  const unissued = await coreCommand(admin, 'person.save', {
    fullName: 'Never issued',
    status: 'active',
  });
  await assert.rejects(
    resetEmployeeLogin(hr, {
      reason: 'Verified employee request',
      personId: unissued.id,
      version: unissued.version,
    }),
    /Issue employee access first/
  );
});
test('a company cannot reset a shared employee account linked to another tenant', async () => {
  const p = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic shared employee',
    status: 'active',
    personnelCode: 'SHARED-RESET',
  });
  const issued = await issueEmployeeLogin(hr, {
    personId: p.id,
    version: p.version,
  });
  const [identity] = await db()
    .select()
    .from(hrEmployeeLogin)
    .where(eq(hrEmployeeLogin.personId, p.id));
  assert.ok(identity);
  const foreignPerson = await coreCommand(adminB, 'person.save', {
    fullName: 'Synthetic other tenant employee',
    status: 'active',
  });
  const now = Date.now();
  await db().insert(hrMembership).values({
    id: 'shared-reset-membership',
    companyId: companyB.id,
    userId: identity.userId,
    personId: foreignPerson.id,
    role: 'employee',
    active: true,
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  await db()
    .insert(session)
    .values({
      id: 'shared-reset-session',
      token: 'synthetic-shared-reset-session',
      userId: identity.userId,
      expiresAt: new Date(Date.now() + 600000),
    });
  const [current] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, p.id));
  await assert.rejects(
    resetEmployeeLogin(hr, {
      reason: 'Verified employee request',
      personId: p.id,
      version: current.version,
    }),
    /different recovery process/i
  );
  const [credential] = await db()
    .select()
    .from(account)
    .where(eq(account.userId, identity.userId));
  assert.ok(
    await verifyPassword({
      hash: credential.password!,
      password: issued.initialPassword!,
    })
  );
  assert.equal(
    (
      await db()
        .select()
        .from(session)
        .where(eq(session.id, 'shared-reset-session'))
    ).length,
    1
  );
});

test('reset rechecks another tenant membership atomically after the initial read', async () => {
  const p = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic concurrent membership',
    status: 'active',
    personnelCode: 'SHARED-RACE',
  });
  const issued = await issueEmployeeLogin(hr, {
    personId: p.id,
    version: p.version,
  });
  const [identity] = await db()
    .select()
    .from(hrEmployeeLogin)
    .where(eq(hrEmployeeLogin.personId, p.id));
  const foreignPerson = await coreCommand(adminB, 'person.save', {
    fullName: 'Synthetic other company',
    status: 'active',
  });
  const [current] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, p.id));
  await db()
    .insert(session)
    .values({
      id: 'shared-reset-race-session',
      token: 'synthetic-shared-reset-race-session',
      userId: identity.userId,
      expiresAt: new Date(Date.now() + 600000),
    });
  const q = db();
  const originalBatch = q.batch;
  let intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = originalBatch;
    intercepted = true;
    const now = Date.now();
    await q.insert(hrMembership).values({
      id: 'shared-reset-race-membership',
      companyId: companyB.id,
      userId: identity.userId,
      personId: foreignPerson.id,
      role: 'employee',
      active: true,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(
      resetEmployeeLogin(hr, {
        reason: 'Verified employee request',
        personId: p.id,
        version: current.version,
      }),
      /different recovery process/i
    );
  } finally {
    q.batch = originalBatch;
  }
  assert.equal(intercepted, true);
  const [credential] = await db()
    .select()
    .from(account)
    .where(eq(account.userId, identity.userId));
  assert.ok(
    await verifyPassword({
      hash: credential.password!,
      password: issued.initialPassword!,
    })
  );
  assert.equal(
    (
      await db()
        .select()
        .from(session)
        .where(eq(session.id, 'shared-reset-race-session'))
    ).length,
    1
  );
});

test('same employee number in another company maps only to its own identity and password', async () => {
  await configureEmployeeLogin(adminB, {
    publicCode: 'BETA',
    enabled: true,
    version: 0,
  });
  const p = await coreCommand(adminB, 'person.save', {
    fullName: 'Other employee',
    status: 'active',
    personnelCode: 'WK-001',
  });
  const issued = await issueEmployeeLogin(adminB, {
    personId: p.id,
    version: p.version,
  });
  assert.ok(issued.initialPassword);
  assert.equal(
    (await signIn(companyB.id, 'WK-001', 'Existing-account-password-2026'))
      .status,
    401
  );
  assert.equal(
    (await signIn(companyB.id, 'WK-001', issued.initialPassword!)).status,
    200
  );
  const a = await resolveEmployeeLogin(company.id, 'WK-001'),
    b = await resolveEmployeeLogin(companyB.id, 'WK-001');
  assert.notEqual(a!.userId, b!.userId);
});
test('concurrent issue for one person cannot produce duplicate/orphan login accounts', async () => {
  const p = await coreCommand(admin, 'person.save', {
    fullName: 'Concurrent Employee',
    status: 'active',
  });
  const before = await db()
    .select({ n: sql<number>`count(*)` })
    .from(user);
  const results = await Promise.allSettled([
    issueEmployeeLogin(hr, { personId: p.id, version: p.version }),
    issueEmployeeLogin(hr, { personId: p.id, version: p.version }),
  ]);
  assert.ok(results.some((r) => r.status === 'fulfilled'));
  const logins = await db()
    .select()
    .from(hrEmployeeLogin)
    .where(eq(hrEmployeeLogin.personId, p.id));
  assert.equal(logins.length, 1);
  const after = await db()
    .select({ n: sql<number>`count(*)` })
    .from(user);
  assert.equal(after[0].n, before[0].n + 1);
});
test('duplicate unissued personnel codes and foreign personnel IDs cannot be issued', async () => {
  const a = await coreCommand(admin, 'person.save', {
    fullName: 'Duplicate A',
    status: 'active',
    personnelCode: 'DUP-01',
  });
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      fullName: 'Duplicate B',
      status: 'active',
      personnelCode: 'dup-01',
    }),
    /already used by another person/
  );
  // Duplicates saved before personnel codes were unique still block issuing.
  const b = await coreCommand(admin, 'person.save', {
    fullName: 'Duplicate B',
    status: 'active',
  });
  await db()
    .update(hrPerson)
    .set({ personnelCode: 'dup-01' })
    .where(eq(hrPerson.id, b.id));
  await assert.rejects(
    issueEmployeeLogin(hr, { personId: a.id, version: a.version }),
    /duplicated/
  );
  await assert.rejects(
    issueEmployeeLogin(adminB, { personId: a.id, version: a.version }),
    /not found/
  );
});
test('DB throttles are atomic across concurrent callers and reset only after the window', async () => {
  const time = Date.now();
  const results = await Promise.all(
    Array.from({ length: 15 }, () =>
      allowEmployeeAuth('test', 'same-key', 5, 60000, time)
    )
  );
  assert.equal(results.filter(Boolean).length, 5);
  assert.equal(
    await allowEmployeeAuth('test', 'same-key', 5, 60000, time + 1),
    false
  );
  assert.equal(
    await allowEmployeeAuth('test', 'same-key', 5, 60000, time + 60001),
    true
  );
});
test('both direct auth and mobile wrapper share IP throttling; company search is rate limited', async () => {
  const direct = new Request(
    'http://localhost:3000/api/auth/sign-in/employee-number',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-real-ip': '192.0.2.201',
      },
      body: JSON.stringify({
        companyId: company.id,
        employeeNumber: 'NO-SUCH-EMPLOYEE',
        password: 'not-a-password',
      }),
    }
  );
  assert.equal((await (await getAuth()).handler(direct)).status, 401);
  const wrapper = request('/api/hr/mobile/sign-in', {
    companyId: company.id,
    employeeNumber: 'ANOTHER-NUMBER',
    password: 'not-a-password',
  });
  wrapper.headers.set('x-real-ip', '192.0.2.201');
  assert.equal((await employeeSignIn(wrapper)).status, 429);
  const search = new Request(
    'http://localhost:3000/api/hr/mobile/companies?search=Al',
    { headers: { 'x-real-ip': '192.0.2.202' } }
  );
  assert.equal((await loginCompanies(search)).status, 200);
  assert.equal((await loginCompanies(search)).status, 429);
});
test('HR-managed credentials do not claim email verification or bypass verification of existing human accounts', async () => {
  await db()
    .update(user)
    .set({ emailVerified: false })
    .where(eq(user.id, 'existing'));
  const auth = getAuth({
    email_verification_enabled: 'true',
    resend_api_key: 'local-test-provider-not-used',
    resend_sender_email: 'test@example.test',
  });
  const managed = await auth.api.employeeNumberSignIn({
    body: {
      companyId: company.id,
      employeeNumber: number,
      password: 'Another-strong-password-2026',
    },
    headers: new Headers({ 'x-real-ip': '192.0.2.210' }),
    asResponse: true,
  });
  assert.equal(managed.status, 200);
  const external = await auth.api.employeeNumberSignIn({
    body: {
      companyId: company.id,
      employeeNumber: 'WK-001',
      password: 'Existing-account-password-2026',
    },
    headers: new Headers({ 'x-real-ip': '192.0.2.211' }),
    asResponse: true,
  });
  assert.equal(external.status, 401);
  const [stillUnverified] = await db()
    .select()
    .from(user)
    .where(eq(user.id, employeeId));
  assert.equal(stillUnverified.emailVerified, false);
});

test(
  'password change during a paused sign-in cannot leave a new session authenticated with the old password',
  { timeout: 10000 },
  async () => {
    const person = await coreCommand(admin, 'person.save', {
      fullName: 'Password race employee',
      status: 'active',
    });
    const issued = await issueEmployeeLogin(admin, {
      personId: person.id,
      version: person.version,
    });
    const auth = getAuth();
    const initial = await auth.api.employeeNumberSignIn({
      body: {
        companyId: company.id,
        employeeNumber: issued.employeeNumber,
        password: issued.initialPassword!,
      },
      headers: new Headers({ 'x-real-ip': '192.0.2.220' }),
      asResponse: true,
    });
    assert.equal(initial.status, 200);
    const originalCookie = cookie(initial);
    const identity = await resolveEmployeeLogin(
      company.id,
      issued.employeeNumber
    );
    const context = await auth.$context;
    const originalCreate = context.internalAdapter.createSession.bind(
      context.internalAdapter
    );
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    context.internalAdapter.createSession = async (...args: any[]) => {
      if (args[0] === identity!.userId) {
        enter();
        await gate;
      }
      return originalCreate(...args);
    };
    let raced: Promise<Response> | undefined;
    try {
      raced = auth.api.employeeNumberSignIn({
        body: {
          companyId: company.id,
          employeeNumber: issued.employeeNumber,
          password: issued.initialPassword!,
        },
        headers: new Headers({ 'x-real-ip': '192.0.2.221' }),
        asResponse: true,
      });
      await entered;
      const changed = await employeeChangePassword(
        request(
          '/api/hr/mobile/change-password',
          {
            currentPassword: issued.initialPassword,
            newPassword: 'Replacement-password-after-race',
          },
          originalCookie
        )
      );
      assert.equal(changed.status, 200);
      release();
      const denied = await raced!;
      assert.equal(denied.status, 401);
      assert.equal(denied.headers.getSetCookie().length, 0);
      const remaining = await db()
        .select()
        .from(session)
        .where(eq(session.userId, identity!.userId));
      assert.equal(
        remaining.length,
        1,
        'Only the password-changing session remains'
      );
      assert.equal(
        (
          await authenticatedUser(
            new Request('http://localhost:3000/api/hr/mobile', {
              headers: { cookie: originalCookie },
            })
          )
        ).id,
        identity!.userId
      );
    } finally {
      release();
      context.internalAdapter.createSession = originalCreate;
      await raced;
    }
  }
);

test('password change cannot commit after its authenticated session is revoked, expires or changes owner', async () => {
  const isolatedCompany = await createCompany('owner', {
    name: 'Synthetic session race company',
  });
  const isolatedAdmin = await getContext('owner', isolatedCompany.id);
  await configureEmployeeLogin(isolatedAdmin, {
    publicCode: 'SESSION-RACE',
    enabled: true,
    version: 0,
  });
  for (const mutation of ['revoked', 'expired', 'reassigned'] as const) {
    const person = await coreCommand(isolatedAdmin, 'person.save', {
      fullName: `Synthetic ${mutation}`,
      status: 'active',
    });
    const issued = await issueEmployeeLogin(isolatedAdmin, {
      personId: person.id,
      version: person.version,
    });
    const first = await signIn(
      isolatedCompany.id,
      issued.employeeNumber,
      issued.initialPassword!
    );
    const second = await signIn(
      isolatedCompany.id,
      issued.employeeNumber,
      issued.initialPassword!
    );
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    const currentCookie = cookie(first);
    const auth = getAuth();
    const current = await auth.api.getSession({
      headers: new Headers({ cookie: currentCookie }),
      method: 'GET',
    });
    const other = await auth.api.getSession({
      headers: new Headers({ cookie: cookie(second) }),
      method: 'GET',
    });
    assert.ok(current && other && current.session.id !== other.session.id);
    const q = db(),
      originalBatch = q.batch;
    let intercepted = false;
    q.batch = async function (...args: any[]) {
      q.batch = originalBatch;
      intercepted = true;
      if (mutation === 'revoked')
        await q.delete(session).where(eq(session.id, current!.session.id));
      else if (mutation === 'expired')
        await q
          .update(session)
          .set({ expiresAt: new Date(Date.now() - 5000) })
          .where(eq(session.id, current!.session.id));
      else
        await q
          .update(session)
          .set({ userId: 'owner-b' })
          .where(eq(session.id, current!.session.id));
      return originalBatch.apply(this, args);
    };
    try {
      const changed = await employeeChangePassword(
        request(
          '/api/hr/mobile/change-password',
          {
            companyId: isolatedCompany.id,
            currentPassword: issued.initialPassword,
            newPassword: 'Replacement-password-after-revoke',
          },
          currentCookie
        )
      );
      assert.equal(changed.status, 409, mutation);
    } finally {
      q.batch = originalBatch;
    }
    assert.ok(intercepted);
    const [credential] = await db()
      .select()
      .from(account)
      .where(eq(account.userId, current.user.id));
    assert.ok(
      await verifyPassword({
        hash: credential.password!,
        password: issued.initialPassword!,
      })
    );
    assert.equal(
      (
        await db()
          .select()
          .from(session)
          .where(eq(session.id, other.session.id))
      ).length,
      1
    );
    const [login] = await db()
      .select()
      .from(hrEmployeeLogin)
      .where(eq(hrEmployeeLogin.personId, person.id));
    assert.equal(login.requiresPasswordChange, true);
  }
});

test('employment ending is tenant scoped, inclusive of the final day, and rechecked after session creation', async () => {
  const uid = 'offboarding-shared-user';
  const password = 'Synthetic-shared-user-password-2026';
  await db()
    .insert(user)
    .values({
      id: uid,
      name: uid,
      email: `${uid}@example.test`,
      emailVerified: true,
    });
  await db()
    .insert(account)
    .values({
      id: `${uid}-credential`,
      accountId: uid,
      userId: uid,
      providerId: 'credential',
      password: await hashPassword(password),
    });
  const a = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic A',
    status: 'active',
    personnelCode: 'END-A-101',
  });
  const b = await coreCommand(adminB, 'person.save', {
    fullName: 'Synthetic B',
    status: 'active',
    personnelCode: 'END-B-101',
  });
  for (const [owner, person] of [
    [admin, a],
    [adminB, b],
  ] as const) {
    await coreCommand(owner, 'member.save', {
      email: `${uid}@example.test`,
      role: 'employee',
      personId: person.id,
      active: true,
    });
    await issueEmployeeLogin(owner, {
      personId: person.id,
      version: person.version,
    });
  }
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const shifted = (n: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000)
      .toISOString()
      .slice(0, 10);
  const employment = (await coreCommand(admin, 'employment.save', {
    personId: a.id,
    employerName: 'Synthetic',
    startOn: shifted(-10),
    status: 'active',
  })) as any;
  const future = (await coreCommand(admin, 'employment.save', {
    id: employment.id,
    version: employment.version,
    status: 'ended',
    endOn: shifted(1),
  })) as any;
  assert.ok(
    await resolveEmployeeLogin(company.id, 'END-A-101'),
    'A future end date must not block current access'
  );
  const lastDay = (await coreCommand(admin, 'employment.save', {
    id: employment.id,
    version: future.version,
    status: 'ended',
    endOn: today,
  })) as any;
  assert.ok(
    await resolveEmployeeLogin(company.id, 'END-A-101'),
    'Final employment date remains eligible'
  );
  const otherSession = await signIn(companyB.id, 'END-B-101', password);
  assert.equal(otherSession.status, 200);
  const otherCookie = cookie(otherSession);
  const auth = getAuth();
  const context = await auth.$context;
  const originalCreate = context.internalAdapter.createSession.bind(
    context.internalAdapter
  );
  let enter!: () => void, release!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  context.internalAdapter.createSession = async (...args: any[]) => {
    if (args[0] === uid) {
      enter();
      await gate;
    }
    return originalCreate(...args);
  };
  let raced: Promise<Response> | undefined;
  try {
    raced = auth.api.employeeNumberSignIn({
      body: { companyId: company.id, employeeNumber: 'END-A-101', password },
      headers: new Headers({ 'x-real-ip': '192.0.2.230' }),
      asResponse: true,
    });
    await entered;
    await coreCommand(admin, 'employment.save', {
      id: employment.id,
      version: lastDay.version,
      status: 'ended',
      endOn: shifted(-1),
    });
    release();
    const rejected = await raced!;
    assert.equal(rejected.status, 401);
    assert.equal(rejected.headers.getSetCookie().length, 0);
    assert.equal(await resolveEmployeeLogin(company.id, 'END-A-101'), null);
    assert.ok(await resolveEmployeeLogin(companyB.id, 'END-B-101'));
    assert.equal(
      (
        await authenticatedUser(
          new Request('http://localhost:3000/api/hr/mobile', {
            headers: { cookie: otherCookie },
          })
        )
      ).id,
      uid
    );
    const remaining = await db()
      .select()
      .from(session)
      .where(eq(session.userId, uid));
    assert.equal(
      remaining.length,
      1,
      'Ending one employment must not revoke the other company session'
    );
  } finally {
    release();
    context.internalAdapter.createSession = originalCreate;
    await raced;
  }
});

test('employee-access HTTP rejects a revoked session before issuing credentials', async () => {
  const { POST } = await import('../src/routes/api/hr/employee-access');
  const q = db();
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic session race',
    status: 'active',
  });
  const token = randomUUID();
  await q.insert(session).values({
    id: token,
    token,
    userId: admin.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
  const before = await q
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, company.id));
  const original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q.delete(session).where(eq(session.id, token));
    }
    return original.call(q, statements);
  };
  let response: Response;
  try {
    response = await POST({
      request: new Request('http://localhost:3000/api/hr/employee-access', {
        method: 'POST',
        headers: {
          cookie: `${cookieName}=${encodeURIComponent(signed)}`,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: company.id,
          action: 'issue',
          data: { personId: person.id, version: person.version },
        }),
      }),
    });
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(response!.status, 401);
  assert.doesNotMatch(await response!.text(), /initialPassword/);
  assert.equal(
    (
      await q
        .select()
        .from(hrEmployeeLogin)
        .where(eq(hrEmployeeLogin.personId, person.id))
    ).length,
    0
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrAuditLog)
        .where(eq(hrAuditLog.companyId, company.id))
    ).length,
    before.length
  );
});

test('employee-access HTTP rolls back every sensitive write and existing-account read when the session is revoked', async () => {
  const { POST } = await import('../src/routes/api/hr/employee-access');
  const { hrCompany, hrCompanyLogin, hrPersonSelfAccess } =
    await import('../src/config/db/hr-core-schema');
  const q = db(),
    ownerId = randomUUID();
  await q.insert(user).values({
    id: ownerId,
    name: 'Synthetic owner',
    email: `${ownerId}@example.test`,
  });
  const tenant = await createCompany(ownerId, {
      name: 'Synthetic session tenant',
    }),
    ctx = await getContext(ownerId, tenant.id);
  const pending = await coreCommand(ctx, 'person.save', {
    fullName: 'Pending synthetic',
    status: 'active',
  });
  const registered = await coreCommand(ctx, 'person.save', {
    fullName: 'Registered synthetic',
    status: 'active',
  });
  await issueEmployeeLogin(ctx, {
    personId: registered.id,
    version: registered.version,
  });
  const [person] = await q
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, registered.id));
  const [login] = await q
    .select()
    .from(hrEmployeeLogin)
    .where(eq(hrEmployeeLogin.personId, registered.id));
  const [member] = await q
    .select()
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, tenant.id),
        eq(hrMembership.personId, registered.id)
      )
    );
  const workerSession = randomUUID();
  await q.insert(session).values({
    id: workerSession,
    token: workerSession,
    userId: login.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const { createHash } = await import('node:crypto');
  const snapshot = async () =>
    createHash('sha256')
      .update(
        JSON.stringify(
          await Promise.all([
            q.select().from(hrCompany).where(eq(hrCompany.id, tenant.id)),
            q
              .select()
              .from(hrCompanyLogin)
              .where(eq(hrCompanyLogin.companyId, tenant.id)),
            q.select().from(hrPerson).where(eq(hrPerson.companyId, tenant.id)),
            q
              .select()
              .from(hrPersonSelfAccess)
              .where(eq(hrPersonSelfAccess.companyId, tenant.id)),
            q
              .select()
              .from(hrMembership)
              .where(eq(hrMembership.companyId, tenant.id)),
            q
              .select()
              .from(hrEmployeeLogin)
              .where(eq(hrEmployeeLogin.companyId, tenant.id)),
            q
              .select()
              .from(hrAuditLog)
              .where(eq(hrAuditLog.companyId, tenant.id)),
            q.select().from(account).where(eq(account.userId, login.userId)),
            q.select({ count: sql`count(*)` }).from(user),
            q.select({ count: sql`count(*)` }).from(account),
            q.select().from(session).where(eq(session.id, workerSession)),
          ])
        )
      )
      .digest('hex');
  const operations = [
    {
      action: 'configure',
      data: {
        publicCode: `C-${randomUUID().slice(0, 8).toUpperCase()}`,
        enabled: true,
        version: 0,
      },
    },
    {
      action: 'unboundPayslipAccess',
      data: { personId: pending.id, version: 0, enabled: false },
    },
    {
      action: 'payslipAccess',
      data: {
        personId: registered.id,
        membershipId: member.id,
        version: member.version,
        enabled: false,
      },
    },
    {
      action: 'issue',
      data: { personId: pending.id, version: pending.version },
    },
    {
      action: 'issue',
      data: { personId: registered.id, version: person.version },
    },
    {
      action: 'reset',
      data: {
        personId: registered.id,
        version: person.version,
        reason: 'Synthetic reset',
      },
    },
  ];
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  for (const operation of operations) {
    const token = randomUUID();
    await q.insert(session).values({
      id: token,
      token,
      userId: ownerId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
    const before = await snapshot();
    const staleSessionResponse = await POST({
      request: new Request('http://localhost:3000/api/hr/employee-access', {
        method: 'POST',
        headers: {
          cookie: `${cookieName}=${encodeURIComponent(signed)}`,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: tenant.id,
          ...operation,
          expectedSessionId: randomUUID(),
        }),
      }),
    });
    assert.equal(staleSessionResponse.status, 401, operation.action);
    assert.equal(await snapshot(), before, operation.action);
    const original = q.batch;
    let injected = false;
    q.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        await q.delete(session).where(eq(session.id, token));
      }
      return original.call(q, statements);
    };
    let response: Response;
    try {
      response = await POST({
        request: new Request('http://localhost:3000/api/hr/employee-access', {
          method: 'POST',
          headers: {
            cookie: `${cookieName}=${encodeURIComponent(signed)}`,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ companyId: tenant.id, ...operation }),
        }),
      });
    } finally {
      q.batch = original;
    }
    assert.equal(injected, true, operation.action);
    assert.equal(response!.status, 401, operation.action);
    assert.doesNotMatch(await response!.text(), /initialPassword/);
    assert.equal(await snapshot(), before, operation.action);
  }
  const renewed = randomUUID();
  await q.insert(session).values({
    id: renewed,
    token: renewed,
    userId: ownerId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const signed = `${renewed}.${createHmac('sha256', process.env.AUTH_SECRET!).update(renewed).digest('base64')}`;
  const response = await POST({
    request: new Request('http://localhost:3000/api/hr/employee-access', {
      method: 'POST',
      headers: {
        cookie: `${cookieName}=${encodeURIComponent(signed)}`,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ companyId: tenant.id, ...operations[3] }),
    }),
  });
  assert.equal(response.status, 200);
  const result = (await response.json()) as any;
  assert.ok(result.data.initialPassword);
  assert.equal(
    (
      await q
        .select()
        .from(hrEmployeeLogin)
        .where(eq(hrEmployeeLogin.personId, pending.id))
    ).length,
    1
  );
  const matchingSession = await POST({
    request: new Request('http://localhost:3000/api/hr/employee-access', {
      method: 'POST',
      headers: {
        cookie: `${cookieName}=${encodeURIComponent(signed)}`,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        companyId: tenant.id,
        ...operations[0],
        expectedSessionId: renewed,
      }),
    }),
  });
  assert.equal(matchingSession.status, 200);
});

test('employee-access GET rejects session revocation, expiry and owner change before every read returns', async () => {
  const { GET } = await import('../src/routes/api/hr/employee-access');
  const q = db(),
    ownerId = randomUUID();
  await q.insert(user).values({
    id: ownerId,
    name: 'Synthetic read owner',
    email: `${ownerId}@example.test`,
  });
  const tenant = await createCompany(ownerId, {
      name: 'Synthetic read session tenant',
    }),
    ctx = await getContext(ownerId, tenant.id);
  const registered = await coreCommand(ctx, 'person.save', {
    fullName: 'Synthetic confidential worker',
    personnelCode: 'SECRET-101',
    status: 'active',
  });
  await issueEmployeeLogin(ctx, {
    personId: registered.id,
    version: registered.version,
  });
  const unbound = await coreCommand(ctx, 'person.save', {
    fullName: 'Synthetic unbound worker',
    status: 'active',
  });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const views: Array<Record<string, string>> = [
    { view: 'summary' },
    { view: 'person', personId: registered.id },
    { peopleSearch: 'SECRET-101', peoplePage: '1' },
    { unboundPayslipPersonId: unbound.id },
    {},
  ];
  for (const view of views) {
    for (const change of ['deleted', 'expired', 'reassigned'] as const) {
      const token = randomUUID();
      await q.insert(session).values({
        id: token,
        token,
        userId: ownerId,
        expiresAt: new Date(Date.now() + 3600000),
      });
      const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
      const makeRequest = () =>
        new Request(
          `http://localhost:3000/api/hr/employee-access?${new URLSearchParams({ companyId: tenant.id, ...view })}`,
          { headers: { cookie: `${cookieName}=${encodeURIComponent(signed)}` } }
        );
      const baseline = await GET({ request: makeRequest() });
      assert.equal(baseline.status, 200, JSON.stringify(view));
      assert.match(baseline.headers.get('cache-control') ?? '', /no-store/);
      const original = q.batch;
      let injected = false;
      q.batch = async function (statements: any[]) {
        if (!injected) {
          injected = true;
          if (change === 'deleted')
            await q.delete(session).where(eq(session.id, token));
          else if (change === 'expired')
            await q
              .update(session)
              .set({ expiresAt: new Date(0) })
              .where(eq(session.id, token));
          else
            await q
              .update(session)
              .set({ userId: 'owner-b' })
              .where(eq(session.id, token));
        }
        return original.call(q, statements);
      };
      let response: Response;
      try {
        response = await GET({ request: makeRequest() });
      } finally {
        q.batch = original;
      }
      assert.equal(injected, true, `${JSON.stringify(view)} ${change}`);
      assert.equal(response!.status, 401, `${JSON.stringify(view)} ${change}`);
      const body = await response!.text();
      assert.doesNotMatch(
        body,
        /SECRET-101|Synthetic confidential worker|employee-access-person-v2|employee-access-v2/
      );
      assert.match(response!.headers.get('cache-control') ?? '', /no-store/);
    }
  }
  const token = randomUUID();
  await q.insert(session).values({
    id: token,
    token,
    userId: ownerId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
  const request = new Request(
    `http://localhost:3000/api/hr/employee-access?${new URLSearchParams({ companyId: tenant.id, view: 'person', personId: registered.id })}`,
    { headers: { cookie: `${cookieName}=${encodeURIComponent(signed)}` } }
  );
  const original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q
        .update(hrMembership)
        .set({ active: false })
        .where(eq(hrMembership.id, ctx.membershipId));
    }
    return original.call(q, statements);
  };
  let response: Response;
  try {
    response = await GET({ request });
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(response!.status, 409);
  assert.doesNotMatch(
    await response!.text(),
    /SECRET-101|employee-access-person-v2/
  );
});

test('employee issue receipts prevent duplicate credentials and make cancellation win over a delayed issue', async () => {
  const {
    readEmployeeIssueReceipt,
    cancelEmployeeIssue,
    employeeIssueStorageKey,
  } = await import('../src/modules/hr/core/employee-issue-recovery');
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const q = db(),
    ownerId = randomUUID(),
    otherId = randomUUID();
  for (const id of [ownerId, otherId])
    await q.insert(user).values({
      id,
      name: 'Synthetic receipt actor',
      email: `${id}@example.test`,
    });
  const tenant = await createCompany(ownerId, {
      name: 'Synthetic issue receipt',
    }),
    ctx = await getContext(ownerId, tenant.id);
  await coreCommand(ctx, 'member.save', {
    email: `${otherId}@example.test`,
    role: 'hr',
    active: true,
  });
  const other = await getContext(otherId, tenant.id);
  const pending = await coreCommand(ctx, 'person.save', {
      fullName: 'Synthetic receipt worker',
      status: 'active',
    }),
    key = randomUUID();
  assert.deepEqual(await readEmployeeIssueReceipt(ctx, { requestKey: key }), {
    status: 'unresolved',
  });
  assert.equal(
    (await cancelEmployeeIssue(other, { requestKey: key })).status,
    'cancelled'
  );
  const issued = await issueEmployeeLogin(ctx, {
    personId: pending.id,
    version: pending.version,
    idempotencyKey: key,
  });
  assert.ok(issued.initialPassword);
  const receipt = await readEmployeeIssueReceipt(ctx, { requestKey: key });
  assert.equal(receipt.status, 'issued');
  assert.doesNotMatch(JSON.stringify(receipt), /initialPassword|passwordHash/);
  if (receipt.status === 'issued') {
    assert.equal(receipt.result.personId, pending.id);
    assert.equal(receipt.result.createdNewAccount, true);
  }
  const replay = await issueEmployeeLogin(ctx, {
    personId: pending.id,
    version: pending.version,
    idempotencyKey: key,
  });
  assert.equal(replay.initialPassword, null);
  assert.equal(replay.employeeNumber, issued.employeeNumber);
  await assert.rejects(
    issueEmployeeLogin(ctx, {
      personId: pending.id,
      version: pending.version + 1,
      idempotencyKey: key,
    }),
    /unavailable/i
  );
  assert.equal(
    (await readEmployeeIssueReceipt(other, { requestKey: key })).status,
    'cancelled'
  );
  assert.deepEqual(
    await readEmployeeIssueReceipt(adminB, { requestKey: key }),
    { status: 'unresolved' }
  );
  const stored = await q
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, tenant.id),
        eq(
          hrOperationReceipt.requestKey,
          employeeIssueStorageKey(ctx.userId, key)
        )
      )
    );
  assert.equal(stored.length, 1);
  assert.doesNotMatch(
    JSON.stringify(stored),
    new RegExp(issued.initialPassword!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  );
  assert.equal(
    (await cancelEmployeeIssue(ctx, { requestKey: key })).status,
    'issued'
  );
  const cancelled = await coreCommand(ctx, 'person.save', {
      fullName: 'Synthetic cancelled worker',
      status: 'active',
    }),
    cancelKey = randomUUID();
  assert.equal(
    (await cancelEmployeeIssue(ctx, { requestKey: cancelKey })).status,
    'cancelled'
  );
  await assert.rejects(
    issueEmployeeLogin(ctx, {
      personId: cancelled.id,
      version: cancelled.version,
      idempotencyKey: cancelKey,
    }),
    /cancelled/i
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrEmployeeLogin)
        .where(eq(hrEmployeeLogin.personId, cancelled.id))
    ).length,
    0
  );
  const race = await coreCommand(ctx, 'person.save', {
      fullName: 'Synthetic racing worker',
      status: 'active',
    }),
    raceKey = randomUUID();
  const batch = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      assert.equal(
        (await cancelEmployeeIssue(ctx, { requestKey: raceKey })).status,
        'cancelled'
      );
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      issueEmployeeLogin(ctx, {
        personId: race.id,
        version: race.version,
        idempotencyKey: raceKey,
      }),
      /cancelled/i
    );
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
  assert.equal(
    (
      await q
        .select()
        .from(hrEmployeeLogin)
        .where(eq(hrEmployeeLogin.personId, race.id))
    ).length,
    0
  );
  const winner = await coreCommand(ctx, 'person.save', {
    fullName: 'Synthetic first-issue worker',
    status: 'active',
  });
  const winningKey = randomUUID();
  injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      const first = await issueEmployeeLogin(ctx, {
        personId: winner.id,
        version: winner.version,
        idempotencyKey: winningKey,
      });
      assert.ok(first.initialPassword);
    }
    return batch.call(q, statements);
  };
  try {
    const outcome = await cancelEmployeeIssue(ctx, { requestKey: winningKey });
    assert.equal(outcome.status, 'issued');
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
  assert.equal(
    (
      await q
        .select()
        .from(hrEmployeeLogin)
        .where(eq(hrEmployeeLogin.personId, winner.id))
    ).length,
    1
  );
  const duplicate = await coreCommand(ctx, 'person.save', {
    fullName: 'Synthetic duplicate worker',
    status: 'active',
  });
  const duplicateKey = randomUUID();
  injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      const first = await issueEmployeeLogin(ctx, {
        personId: duplicate.id,
        version: duplicate.version,
        idempotencyKey: duplicateKey,
      });
      assert.ok(first.initialPassword);
    }
    return batch.call(q, statements);
  };
  try {
    const outcome = await issueEmployeeLogin(ctx, {
      personId: duplicate.id,
      version: duplicate.version,
      idempotencyKey: duplicateKey,
    });
    assert.equal(outcome.initialPassword, null);
    assert.equal('recovered' in outcome && outcome.recovered, true);
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
  assert.equal(
    (
      await q
        .select()
        .from(hrEmployeeLogin)
        .where(eq(hrEmployeeLogin.personId, duplicate.id))
    ).length,
    1
  );
});

test('employee issue receipt HTTP is private, session guarded and never returns a password', async () => {
  const { POST } = await import('../src/routes/api/hr/employee-access');
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const { employeeIssueStorageKey } =
    await import('../src/modules/hr/core/employee-issue-recovery');
  const q = db(),
    ownerId = randomUUID(),
    otherId = randomUUID();
  for (const id of [ownerId, otherId])
    await q.insert(user).values({
      id,
      name: 'Synthetic HTTP receipt',
      email: `${id}@example.test`,
    });
  const tenant = await createCompany(ownerId, {
      name: 'Synthetic HTTP receipt tenant',
    }),
    ctx = await getContext(ownerId, tenant.id);
  await coreCommand(ctx, 'member.save', {
    email: `${otherId}@example.test`,
    role: 'hr',
    active: true,
  });
  const person = await coreCommand(ctx, 'person.save', {
    fullName: 'Synthetic HTTP receipt worker',
    status: 'active',
  });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const sessionFor = async (userId: string) => {
    const token = randomUUID();
    await q.insert(session).values({
      id: token,
      token,
      userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
    return { token, cookie: `${cookieName}=${encodeURIComponent(signed)}` };
  };
  const send = (
    cookie: string,
    action: string,
    data: unknown,
    expectedSessionId = decodeURIComponent(
      cookie.slice(cookie.indexOf('=') + 1)
    ).split('.')[0]
  ) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/employee-access', {
        method: 'POST',
        headers: {
          cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: tenant.id,
          action,
          data,
          expectedSessionId,
        }),
      }),
    });
  const a = await sessionFor(ownerId),
    b = await sessionFor(otherId),
    requestKey = randomUUID();
  const unknown = await send(a.cookie, 'issueReceipt', { requestKey });
  assert.deepEqual((await unknown.json()).data, { status: 'unresolved' });
  assert.equal(
    (
      await send(
        a.cookie,
        'issue',
        {
          personId: person.id,
          version: person.version,
          idempotencyKey: requestKey,
        },
        b.token
      )
    ).status,
    401
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrEmployeeLogin)
        .where(eq(hrEmployeeLogin.personId, person.id))
    ).length,
    0
  );
  const issued = await send(a.cookie, 'issue', {
    personId: person.id,
    version: person.version,
    idempotencyKey: requestKey,
  });
  assert.equal(issued.status, 200);
  const secret = (await issued.json()).data.initialPassword;
  assert.ok(secret);
  const response = await send(a.cookie, 'issueReceipt', { requestKey });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  const data = await response.json();
  assert.equal(data.data.status, 'issued');
  assert.equal(data.data.result.personId, person.id);
  assert.equal('fingerprint' in data.data, false);
  assert.doesNotMatch(JSON.stringify(data), /initialPassword|passwordHash/);
  assert.equal(JSON.stringify(data).includes(secret), false);
  assert.deepEqual(
    (await (await send(b.cookie, 'issueReceipt', { requestKey })).json()).data,
    { status: 'unresolved' }
  );
  const cancelKey = randomUUID(),
    cancelled = await send(a.cookie, 'cancelIssue', { requestKey: cancelKey });
  assert.equal((await cancelled.json()).data.status, 'cancelled');
  // Reset uses its own session-bound key and exposes only a password-free receipt.
  const [freshResetPerson] = await q
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, person.id));
  const resetKey = randomUUID();
  const resetInput = {
    personId: person.id,
    version: freshResetPerson.version,
    reason: 'Verified request',
    idempotencyKey: resetKey,
  };
  assert.equal(
    (await send(a.cookie, 'reset', resetInput, b.token)).status,
    401
  );
  assert.deepEqual(
    (
      await (
        await send(a.cookie, 'resetReceipt', { requestKey: resetKey })
      ).json()
    ).data,
    { status: 'unresolved' }
  );
  const resetResponse = await send(a.cookie, 'reset', resetInput);
  assert.equal(resetResponse.status, 200);
  const resetSecret = (await resetResponse.json()).data.initialPassword;
  assert.ok(resetSecret);
  const resetReceipt = await send(a.cookie, 'resetReceipt', {
    requestKey: resetKey,
  });
  assert.equal(resetReceipt.status, 200);
  assert.match(resetReceipt.headers.get('cache-control') ?? '', /no-store/);
  const resetData = (await resetReceipt.json()).data;
  assert.equal(resetData.status, 'reset');
  assert.equal(resetData.result.personId, person.id);
  assert.equal('fingerprint' in resetData, false);
  assert.equal(JSON.stringify(resetData).includes(resetSecret), false);
  assert.deepEqual(
    (
      await (
        await send(b.cookie, 'resetReceipt', { requestKey: resetKey })
      ).json()
    ).data,
    { status: 'unresolved' }
  );
  assert.equal(
    (await send(a.cookie, 'resetReceipt', { requestKey: resetKey }, b.token))
      .status,
    401
  );
  const resetCancelKey = randomUUID();
  assert.equal(
    (
      await (
        await send(a.cookie, 'cancelReset', { requestKey: resetCancelKey })
      ).json()
    ).data.status,
    'cancelled'
  );
  assert.equal(
    (
      await send(a.cookie, 'reset', {
        ...resetInput,
        idempotencyKey: resetCancelKey,
      })
    ).status,
    409
  );
  const revoked = await sessionFor(ownerId),
    revokedKey = randomUUID(),
    original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q.delete(session).where(eq(session.id, revoked.token));
    }
    return original.call(q, statements);
  };
  let denied: Response;
  try {
    denied = await send(revoked.cookie, 'cancelIssue', {
      requestKey: revokedKey,
    });
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(denied!.status, 401);
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(
          and(
            eq(hrOperationReceipt.companyId, tenant.id),
            eq(
              hrOperationReceipt.requestKey,
              employeeIssueStorageKey(ownerId, revokedKey)
            )
          )
        )
    ).length,
    0
  );
});

test('password reset receipt is idempotent and cancellation prevents a delayed reset', async () => {
  const { readEmployeeResetReceipt, cancelEmployeeReset } =
    await import('../src/modules/hr/core/employee-reset-recovery');
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Reset Receipt Employee',
    status: 'active',
  });
  const issued = await issueEmployeeLogin(hr, {
    personId: person.id,
    version: person.version,
  });
  const [fresh] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, person.id));
  const identity = await resolveEmployeeLogin(
    company.id,
    issued.employeeNumber
  );
  assert.ok(identity);
  const key = randomUUID();
  const input = {
    personId: person.id,
    version: fresh.version,
    reason: 'Verified reset request',
    idempotencyKey: key,
  };
  assert.equal(
    (await readEmployeeResetReceipt(hr, { requestKey: key })).status,
    'unresolved'
  );
  const first = await resetEmployeeLogin(hr, input);
  assert.ok(first.initialPassword);
  const [before] = await db()
    .select()
    .from(account)
    .where(eq(account.userId, identity.userId));
  assert.equal(
    (await signIn(company.id, issued.employeeNumber, first.initialPassword))
      .status,
    200
  );
  const sessionsBefore = await db()
    .select()
    .from(session)
    .where(eq(session.userId, identity.userId));
  assert.ok(sessionsBefore.length);
  const replay = await resetEmployeeLogin(hr, input);
  assert.equal(replay.initialPassword, null);
  assert.equal(replay.recovered, true);
  const [after] = await db()
    .select()
    .from(account)
    .where(eq(account.userId, identity.userId));
  assert.equal(after.password, before.password);
  assert.equal(
    (
      await db()
        .select()
        .from(session)
        .where(eq(session.userId, identity.userId))
    ).length,
    sessionsBefore.length
  );
  const receipt = await readEmployeeResetReceipt(hr, { requestKey: key });
  assert.equal(receipt.status, 'reset');
  assert.equal(
    (await readEmployeeResetReceipt(admin, { requestKey: key })).status,
    'unresolved'
  );
  assert.equal(
    (await readEmployeeResetReceipt(adminB, { requestKey: key })).status,
    'unresolved'
  );
  await assert.rejects(
    resetEmployeeLogin(hr, { ...input, reason: 'Different reason' }),
    /unavailable/
  );
  const rows = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      eq(hrOperationReceipt.action, 'person.employeeLogin.reset.receipt.v1')
    );
  assert.equal(
    rows.filter(
      (row: any) => row.actorId === hr.userId && row.companyId === company.id
    ).length,
    1
  );
  assert.ok(!JSON.stringify(rows).includes(first.initialPassword));
  assert.ok(!JSON.stringify(rows).includes(input.reason));
  const cancelKey = randomUUID();
  assert.equal(
    (await cancelEmployeeReset(hr, { requestKey: cancelKey })).status,
    'cancelled'
  );
  await assert.rejects(
    resetEmployeeLogin(hr, { ...input, idempotencyKey: cancelKey }),
    /cancelled/
  );
  const [afterCancel] = await db()
    .select()
    .from(account)
    .where(eq(account.userId, identity.userId));
  assert.equal(afterCancel.password, before.password);
  assert.equal(
    (
      await db()
        .select()
        .from(session)
        .where(eq(session.userId, identity.userId))
    ).length,
    sessionsBefore.length
  );
  const logs = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.action, 'person.employeeLogin.reset'),
        eq(hrAuditLog.personId, person.id)
      )
    );
  assert.equal(logs.length, 1);
});

test('password reset and cancellation serialize at the receipt when both were prepared', async () => {
  const { cancelEmployeeReset, readEmployeeResetReceipt } =
    await import('../src/modules/hr/core/employee-reset-recovery');
  const q = db();
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic reset race worker',
    status: 'active',
  });
  const issued = await issueEmployeeLogin(hr, {
    personId: person.id,
    version: person.version,
  });
  const identity = await resolveEmployeeLogin(
    company.id,
    issued.employeeNumber
  );
  assert.ok(identity);
  const [fresh] = await q
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, person.id));
  const input = {
    personId: person.id,
    version: fresh.version,
    reason: 'Verified race test',
    idempotencyKey: randomUUID(),
  };
  const [original] = await q
    .select()
    .from(account)
    .where(eq(account.userId, identity.userId));
  const batch = q.batch;
  let calls = 0,
    injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected && ++calls === 2) {
      injected = true;
      assert.equal(
        (await cancelEmployeeReset(hr, { requestKey: input.idempotencyKey }))
          .status,
        'cancelled'
      );
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(resetEmployeeLogin(hr, input), /cancelled/i);
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
  const [afterCancel] = await q
    .select()
    .from(account)
    .where(eq(account.userId, identity.userId));
  assert.equal(afterCancel.password, original.password);
  assert.equal(
    (await readEmployeeResetReceipt(hr, { requestKey: input.idempotencyKey }))
      .status,
    'cancelled'
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrAuditLog)
        .where(
          and(
            eq(hrAuditLog.action, 'person.employeeLogin.reset'),
            eq(hrAuditLog.personId, person.id)
          )
        )
    ).length,
    0
  );

  const winner = { ...input, idempotencyKey: randomUUID() };
  calls = 0;
  injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected && ++calls === 2) {
      injected = true;
      const first = await resetEmployeeLogin(hr, winner);
      assert.ok(first.initialPassword);
    }
    return batch.call(q, statements);
  };
  try {
    assert.equal(
      (await cancelEmployeeReset(hr, { requestKey: winner.idempotencyKey }))
        .status,
      'reset'
    );
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
  const [afterWinner] = await q
    .select()
    .from(account)
    .where(eq(account.userId, identity.userId));
  assert.notEqual(afterWinner.password, original.password);
  assert.equal(
    (
      await q
        .select()
        .from(hrAuditLog)
        .where(
          and(
            eq(hrAuditLog.action, 'person.employeeLogin.reset'),
            eq(hrAuditLog.personId, person.id)
          )
        )
    ).length,
    1
  );

  const duplicate = { ...input, idempotencyKey: randomUUID() };
  calls = 0;
  injected = false;
  let firstHash: string | null = null;
  q.batch = async function (statements: any[]) {
    if (!injected && ++calls === 2) {
      injected = true;
      const first = await resetEmployeeLogin(hr, duplicate);
      assert.ok(first.initialPassword);
      const [row] = await q
        .select()
        .from(account)
        .where(eq(account.userId, identity.userId));
      firstHash = row.password;
    }
    return batch.call(q, statements);
  };
  try {
    const replay = await resetEmployeeLogin(hr, duplicate);
    assert.equal(replay.initialPassword, null);
    assert.equal(replay.recovered, true);
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
  const [afterDuplicate] = await q
    .select()
    .from(account)
    .where(eq(account.userId, identity.userId));
  assert.equal(afterDuplicate.password, firstHash);
  assert.equal(
    (
      await q
        .select()
        .from(hrAuditLog)
        .where(
          and(
            eq(hrAuditLog.action, 'person.employeeLogin.reset'),
            eq(hrAuditLog.personId, person.id)
          )
        )
    ).length,
    2
  );
});
