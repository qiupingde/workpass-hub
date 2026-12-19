import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import { measureD1 } from './helpers/d1-metrics';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { quantityFixture } from './helpers/hr-work-quantities-fixture';

const directory = await mkdtemp(join(tmpdir(), 'workpass-payroll-access-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-payroll-access-tests',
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
const d1 = process.env.HR_PAYROLL_ACCESS_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(directory, process.env.DATABASE_URL!)
    : undefined;
if (d1)
  (globalThis as any).__CF_ENV__.DB = measureD1(
    (globalThis as any).__CF_ENV__.DB
  ).binding;
const { db } = await import('../src/core/db'),
  { hrPerson, hrMembership } = await import('../src/config/db/hr-core-schema'),
  { hrPayroll } = await import('../src/config/db/hr-operations-schema'),
  { hrPayrollCalculation: calculations, hrPayrollPublication: publications } =
    await import('../src/config/db/hr-payroll-settlement-schema'),
  { mobilePayrolls, mobileBootstrap } =
    await import('../src/modules/hr/mobile'),
  { getPayrollWindows } = await import('../src/modules/hr/payroll-windows'),
  { readPayrollStatementInput } = await import('../src/server/hr/payslip-read'),
  { payrollStatementView } = await import('../src/server/hr/payslip'),
  { getContext } = await import('../src/modules/hr/core');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
type Fixture = Awaited<ReturnType<typeof quantityFixture>>;

/** Persisted access-matrix fixtures, not evidence that source approval/publishing commands ran. */
async function source(
  f: Fixture,
  period: string,
  visibility: 'published' | 'withdrawn' | 'none' = 'published',
  status = 'approved',
  personId = f.person.id
) {
  const id = randomUUID(),
    calculationId = randomUUID(),
    publicationId = randomUUID(),
    now = Date.now(),
    lines = [
      { type: 'earning', label: 'Frozen monthly salary', amountCents: 100000 },
      {
        type: 'deduction',
        label: 'Frozen explicit deduction',
        amountCents: 10000,
      },
    ],
    snapshot = {
      payrollId: id,
      calculationId,
      person: {
        id: personId,
        fullName: 'Frozen employee name',
        personnelCode: 'OLD',
      },
      company: { id: f.company.id, name: 'Frozen company', uen: '' },
      period,
      currency: 'SGD',
      lines,
      grossCents: 100000,
      otherDeductionsCents: 10000,
      allocatedCents: 10000,
      netCents: 80000,
      allocations: [],
      reviewedAt: now,
      reviewedBy: f.admin.userId,
      frozenIdentity: {
        companyName: 'Frozen company',
        personName: 'Frozen employee name',
        personCode: 'OLD',
        beneficiary: null,
      },
      leaveSnapshot: {
        asOf: now,
        effectiveDate: '2030-01-15',
        basis: 'posted_ledger_at_approval',
        balances: [],
      },
      privateMedical: 'DO_NOT_EXPOSE',
    };
  await db()
    .insert(hrPayroll)
    .values({
      id,
      companyId: f.company.id,
      personId,
      period,
      mode: 'source',
      grossCents: 100000,
      otherDeductionsCents: 10000,
      allocatedCents: status === 'void' ? 0 : 10000,
      paidCents: status === 'approved' ? 5000 : 0,
      bankReservedCents: status === 'approved' ? 1000 : 0,
      status,
      linesJson: JSON.stringify(lines),
      snapshotJson: JSON.stringify(snapshot),
      notes: 'PRIVATE MANAGEMENT NOTES',
      createdBy: f.admin.userId,
      createdAt: now,
      updatedAt: now,
    });
  await db()
    .insert(calculations)
    .values({
      id: calculationId,
      companyId: f.company.id,
      personId,
      payrollId: id,
      revision: 1,
      sourceFingerprint: 'a'.repeat(64),
      intentFingerprint: 'b'.repeat(64),
      inputJson: '{}',
      sourceJson: '{}',
      resultJson: '{}',
      createdAt: now,
      createdBy: f.admin.userId,
    });
  await db()
    .update(hrPayroll)
    .set({ currentCalculationId: calculationId })
    .where(eq(hrPayroll.id, id));
  if (visibility !== 'none')
    await db()
      .insert(publications)
      .values({
        id: publicationId,
        companyId: f.company.id,
        personId,
        payrollId: id,
        calculationId,
        revision: 1,
        contentVersion: 1,
        publishedAt: now,
        publishedBy: f.admin.userId,
        status: visibility,
        ...(visibility === 'withdrawn'
          ? {
              withdrawnAt: now,
              withdrawnBy: f.admin.userId,
              withdrawalReason: 'Synthetic withdrawal',
            }
          : {}),
      });
  return { id, calculationId, publicationId, snapshot };
}
async function legacy(f: Fixture, period = '2030-01') {
  const id = randomUUID();
  await db()
    .insert(hrPayroll)
    .values({
      id,
      companyId: f.company.id,
      personId: f.person.id,
      period,
      grossCents: 60000,
      otherDeductionsCents: 5000,
      allocatedCents: 5000,
      status: 'approved',
      snapshotJson: JSON.stringify({
        netCents: 50000,
        private: 'DO_NOT_EXPOSE',
      }),
      createdBy: f.admin.userId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  return id;
}

for (const change of ['revoke', 'expire'] as const) {
  test(`legacy management payslip HTTP rejects a session that becomes ${change}d before its final guard`, async () => {
    const { handlePayslipGet } = await import('../src/server/hr/payslip-http');
    const { session } = await import('../src/config/db/schema');
    const { getAuth } = await import('../src/core/auth');
    const f = await quantityFixture();
    const id = await legacy(f);
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.admin.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
    const url = `http://localhost:3000/api/hr/payslip?${new URLSearchParams({ companyId: f.company.id, id })}`;
    const database = db();
    const originalBatch = database.batch;
    let injected = false;
    database.batch = async function (statements: any[]) {
      if (
        !injected &&
        statements.some((statement) => {
          const query = statement.toSQL?.().sql ?? '';
          return query.includes('expires_at') && query.includes('unixepoch');
        })
      ) {
        injected = true;
        if (change === 'revoke')
          await database.delete(session).where(eq(session.id, token));
        else
          await database
            .update(session)
            .set({ expiresAt: new Date(0) })
            .where(eq(session.id, token));
      }
      return originalBatch.call(this, statements);
    };
    try {
      const response = await handlePayslipGet(
        new Request(url, { headers: { cookie } }),
        ''
      );
      assert.equal(injected, true);
      assert.notEqual(response.status, 200);
      assert.doesNotMatch(
        await response.text(),
        /DO_NOT_EXPOSE|Payroll statement/
      );
    } finally {
      database.batch = originalBatch;
    }
  });
}

test('management print uses the employee language and denies workers and other tenants', async () => {
  const { handlePayslipGet } = await import('../src/server/hr/payslip-http');
  const { localizedHrText } = await import('../src/server/hr/localized-text');
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const f = await quantityFixture(),
    foreign = await quantityFixture();
  const row = await source(f, '2030-01');
  let person = await f.coreCommand(f.admin, 'person.save', {
    id: f.person.id,
    version: f.person.version,
    nationality: 'Bangladesh',
    payslipLocale: 'auto',
  });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function cookie(userId: string) {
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
  const admin = await cookie(f.admin.userId),
    worker = await cookie(f.contexts.worker!.userId),
    outsider = await cookie(foreign.admin.userId);
  const url = `http://localhost:3000/api/hr/payslip?${new URLSearchParams({ companyId: f.company.id, id: row.id })}`;
  const get = (value: string) =>
    handlePayslipGet(
      new Request(url, { headers: { cookie: value, 'x-hr-locale': 'zh' } }),
      ''
    );
  const bangla = await get(admin);
  assert.equal(bangla.status, 200);
  assert.equal(bangla.headers.get('content-language'), 'en, bn');
  assert.equal(bangla.headers.get('cache-control'), 'private, no-store');
  const bnTitle = localizedHrText('bn', 'Payroll statement', '工资明细');
  assert.notEqual(bnTitle, 'Payroll statement');
  assert.ok((await bangla.text()).includes(`Payroll statement / ${bnTitle}`));
  assert.notEqual((await get(worker)).status, 200);
  assert.notEqual((await get(outsider)).status, 200);
  person = await f.coreCommand(f.admin, 'person.save', {
    id: f.person.id,
    version: person.version,
    payslipLocale: 'ta',
  });
  const tamil = await get(admin);
  assert.equal(tamil.status, 200);
  assert.equal(tamil.headers.get('content-language'), 'en, ta');
  const taTitle = localizedHrText('ta', 'Payroll statement', '工资明细');
  assert.notEqual(taTitle, 'Payroll statement');
  assert.ok((await tamil.text()).includes(`Payroll statement / ${taTitle}`));
  const preserved = await f.coreCommand(f.admin, 'person.save', {
    id: f.person.id,
    version: person.version,
    phone: '12345678',
  });
  assert.equal(preserved.payslipLocale, 'ta');
});

test('self payslip policy survives member recreation and remains attached to the person', async () => {
  const { setEmployeePayslipAccess } =
    await import('../src/modules/hr/core/employee-login');
  const { user } = await import('../src/config/db/schema');
  const f = await quantityFixture(),
    worker = f.contexts.worker!;
  const [account] = await db()
    .select()
    .from(user)
    .where(eq(user.id, worker.userId));
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, worker.membershipId));
  await setEmployeePayslipAccess(f.admin, {
    personId: f.person.id,
    membershipId: member.id,
    version: member.version,
    enabled: false,
  });
  // Fault injection simulates loss of a membership; it is not a supported user operation.
  await db().delete(hrMembership).where(eq(hrMembership.id, member.id));
  await f.coreCommand(f.admin, 'member.save', {
    email: account.email,
    role: 'employee',
    personId: f.person.id,
    active: true,
  });
  const restored = await getContext(worker.userId, f.company.id);
  assert.equal(restored.selfPayslipEnabled, false);
  const newPerson = await f.coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic replacement',
    status: 'active',
  });
  const [newMember] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, restored.membershipId));
  await f.coreCommand(f.admin, 'member.save', {
    id: newMember.id,
    version: newMember.version,
    email: account.email,
    role: 'employee',
    personId: newPerson.id,
    active: true,
  });
  const rebound = await getContext(worker.userId, f.company.id);
  assert.equal(rebound.selfPayslipEnabled, true);
  const { hrPersonSelfAccess } =
    await import('../src/config/db/hr-core-schema');
  const [original] = await db()
    .select()
    .from(hrPersonSelfAccess)
    .where(
      and(
        eq(hrPersonSelfAccess.companyId, f.company.id),
        eq(hrPersonSelfAccess.personId, f.person.id)
      )
    );
  assert.equal(original.payslipEnabled, false);
  const { issueEmployeeLogin } =
    await import('../src/modules/hr/core/employee-login');
  const { hrEmployeeLogin } = await import('../src/config/db/hr-core-schema');
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, f.person.id));
  await issueEmployeeLogin(f.admin, {
    personId: f.person.id,
    version: person.version,
  });
  const [login] = await db()
    .select()
    .from(hrEmployeeLogin)
    .where(
      and(
        eq(hrEmployeeLogin.companyId, f.company.id),
        eq(hrEmployeeLogin.personId, f.person.id)
      )
    );
  assert.notEqual(login.userId, worker.userId);
  assert.equal(
    (await getContext(login.userId, f.company.id)).selfPayslipEnabled,
    false
  );
  assert.equal(
    (await getContext(worker.userId, f.company.id)).selfPayslipEnabled,
    true
  );
});

test('person and membership disagreement fails closed and can be reconciled', async () => {
  const { setEmployeePayslipAccess, employeeLoginSettings } =
    await import('../src/modules/hr/core/employee-login');
  const { hrPersonSelfAccess } =
    await import('../src/config/db/hr-core-schema');
  const { configuration: attendanceConfiguration } =
    await import('../src/modules/hr/attendance/reads');
  const f = await quantityFixture(),
    old = f.contexts.worker!;
  await db().insert(hrPersonSelfAccess).values({
    companyId: f.company.id,
    personId: f.person.id,
    payslipEnabled: false,
    version: 1,
    updatedAt: Date.now(),
  });
  await assert.rejects(mobilePayrolls(old, {}), /changed/i);
  const denied = await getContext(old.userId, f.company.id);
  assert.equal(denied.selfPayslipEnabled, false);
  assert.equal((await attendanceConfiguration(denied)).canRecordOwn, true);
  const visible = await employeeLoginSettings(f.admin);
  assert.equal(
    visible.members.find((m: any) => m.personId === f.person.id)
      ?.selfPayslipEnabled,
    false
  );
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, old.membershipId));
  const changed = await setEmployeePayslipAccess(f.admin, {
    personId: f.person.id,
    membershipId: member.id,
    version: member.version,
    enabled: true,
  });
  assert.equal(
    (await getContext(old.userId, f.company.id)).selfPayslipEnabled,
    true
  );
  // A stale legacy mirror also fails closed until explicitly reconciled.
  await db()
    .update(hrMembership)
    .set({ selfPayslipEnabled: false, version: changed.version + 1 })
    .where(eq(hrMembership.id, member.id));
  assert.equal(
    (await getContext(old.userId, f.company.id)).selfPayslipEnabled,
    false
  );
  const listed = await employeeLoginSettings(f.admin);
  assert.equal(
    listed.members.find((m: any) => m.personId === f.person.id)
      ?.selfPayslipEnabled,
    false
  );
  await setEmployeePayslipAccess(f.admin, {
    personId: f.person.id,
    membershipId: member.id,
    version: changed.version + 1,
    enabled: true,
  });
  assert.equal(
    (await getContext(old.userId, f.company.id)).selfPayslipEnabled,
    true
  );
});

test('person policy change during a member rebind rejects the old captured policy', async () => {
  const { user } = await import('../src/config/db/schema');
  const { hrPersonSelfAccess } =
    await import('../src/config/db/hr-core-schema');
  const f = await quantityFixture(),
    worker = f.contexts.worker!;
  const [account] = await db()
    .select()
    .from(user)
    .where(eq(user.id, worker.userId));
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, worker.membershipId));
  const target = await f.coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic policy race',
    status: 'active',
  });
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
      await database.insert(hrPersonSelfAccess).values({
        companyId: f.company.id,
        personId: target.id,
        payslipEnabled: false,
        version: 1,
        updatedAt: Date.now(),
      });
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(
      f.coreCommand(f.admin, 'member.save', {
        id: member.id,
        version: member.version,
        email: account.email,
        role: 'employee',
        personId: target.id,
        active: true,
      })
    );
    assert.equal(injected, true);
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(
    (await getContext(worker.userId, f.company.id)).personId,
    f.person.id
  );
  await f.coreCommand(f.admin, 'member.save', {
    id: member.id,
    version: member.version,
    email: account.email,
    role: 'employee',
    personId: target.id,
    active: true,
  });
  const rebound = await getContext(worker.userId, f.company.id);
  assert.equal(rebound.personId, target.id);
  assert.equal(rebound.selfPayslipEnabled, false);
  const { setEmployeePayslipAccess } =
    await import('../src/modules/hr/core/employee-login');
  await setEmployeePayslipAccess(f.admin, {
    personId: target.id,
    membershipId: rebound.membershipId,
    version: rebound.authorization.membershipVersion,
    enabled: true,
  });
  assert.equal(
    (await getContext(worker.userId, f.company.id)).selfPayslipEnabled,
    true
  );
});

test('unbound employee payslip policy is reviewed before account issuance', async () => {
  const {
    unboundPersonPayslipAccess: read,
    setUnboundPersonPayslipAccess: set,
    issueEmployeeLogin,
  } = await import('../src/modules/hr/core/employee-login');
  const { hrEmployeeLogin, hrPersonSelfAccess, hrAuditLog } =
    await import('../src/config/db/hr-core-schema');
  const f = await quantityFixture(),
    other = await quantityFixture();
  const person = await f.coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic unbound worker',
    status: 'active',
  });
  assert.deepEqual(await read(f.admin, person.id), {
    available: true,
    enabled: true,
    version: 0,
  });
  await assert.rejects(read(f.contexts.hr!, person.id), /permission/i);
  await assert.rejects(
    set(f.contexts.worker!, {
      personId: person.id,
      version: 0,
      enabled: false,
    }),
    /permission/i
  );
  await assert.rejects(read(other.admin, person.id), /not found/i);
  await assert.rejects(
    set(other.admin, { personId: person.id, version: 0, enabled: false }),
    /not found/i
  );
  await set(f.admin, { personId: person.id, version: 0, enabled: false });
  assert.deepEqual(await read(f.admin, person.id), {
    available: true,
    enabled: false,
    version: 1,
  });
  await assert.rejects(
    set(f.admin, { personId: person.id, version: 0, enabled: true }),
    /changed/i
  );
  const [audit] = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, f.company.id),
        eq(hrAuditLog.entityId, person.id),
        eq(hrAuditLog.action, 'person.selfPayslipAccess')
      )
    );
  assert.ok(audit);
  await issueEmployeeLogin(f.admin, {
    personId: person.id,
    version: person.version,
  });
  const [login] = await db()
    .select()
    .from(hrEmployeeLogin)
    .where(
      and(
        eq(hrEmployeeLogin.companyId, f.company.id),
        eq(hrEmployeeLogin.personId, person.id)
      )
    );
  assert.equal(
    (await getContext(login.userId, f.company.id)).selfPayslipEnabled,
    false
  );
  assert.equal((await read(f.admin, person.id)).available, false);
  await assert.rejects(
    set(f.admin, { personId: person.id, version: 1, enabled: true }),
    /changed/i
  );
  const [policy] = await db()
    .select()
    .from(hrPersonSelfAccess)
    .where(
      and(
        eq(hrPersonSelfAccess.companyId, f.company.id),
        eq(hrPersonSelfAccess.personId, person.id)
      )
    );
  assert.equal(policy.payslipEnabled, false);
});

test('unbound policy change rejects concurrent member creation atomically', async () => {
  const { setUnboundPersonPayslipAccess: set } =
    await import('../src/modules/hr/core/employee-login');
  const { hrPersonSelfAccess, hrAuditLog } =
    await import('../src/config/db/hr-core-schema');
  const { user } = await import('../src/config/db/schema');
  const f = await quantityFixture();
  const target = await f.coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic concurrent account',
    status: 'active',
  });
  const userId = randomUUID(),
    memberId = randomUUID();
  await db()
    .insert(user)
    .values({
      id: userId,
      name: 'Synthetic concurrent account',
      email: `${userId}@quantity-test.example`,
    });
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (statements: any[]) {
    if (
      !injected &&
      statements.some((statement) =>
        statement.toSQL?.().sql.includes('insert into "hr_person_self_access"')
      )
    ) {
      injected = true;
      await database.insert(hrMembership).values({
        id: memberId,
        companyId: f.company.id,
        userId,
        personId: target.id,
        role: 'employee',
        active: true,
        selfPayslipEnabled: true,
        version: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(
      set(f.admin, { personId: target.id, version: 0, enabled: false }),
      /Record changed\. Reload before saving\./
    );
    assert.equal(injected, true);
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(
    (
      await db()
        .select()
        .from(hrPersonSelfAccess)
        .where(
          and(
            eq(hrPersonSelfAccess.companyId, f.company.id),
            eq(hrPersonSelfAccess.personId, target.id)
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
            eq(hrAuditLog.companyId, f.company.id),
            eq(hrAuditLog.entityId, target.id),
            eq(hrAuditLog.action, 'person.selfPayslipAccess')
          )
        )
    ).length,
    0
  );
  assert.equal(
    (await getContext(userId, f.company.id)).selfPayslipEnabled,
    true
  );
});

test('revoking administrator access during an unbound policy update prevents the write', async () => {
  const { setUnboundPersonPayslipAccess: set } =
    await import('../src/modules/hr/core/employee-login');
  const { hrPersonSelfAccess } =
    await import('../src/config/db/hr-core-schema');
  const f = await quantityFixture();
  const target = await f.coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic revoked administrator race',
    status: 'active',
  });
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (statements: any[]) {
    if (
      !injected &&
      statements.some((statement) =>
        statement.toSQL?.().sql.includes('insert into "hr_person_self_access"')
      )
    ) {
      injected = true;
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
      set(f.admin, { personId: target.id, version: 0, enabled: false }),
      /Membership changed\. Reload and try again\./
    );
    assert.equal(injected, true);
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(
    (
      await database
        .select()
        .from(hrPersonSelfAccess)
        .where(
          and(
            eq(hrPersonSelfAccess.companyId, f.company.id),
            eq(hrPersonSelfAccess.personId, target.id)
          )
        )
    ).length,
    0
  );
});

test('person policy change during first login issuance does not open access', async () => {
  const { issueEmployeeLogin } =
    await import('../src/modules/hr/core/employee-login');
  const { hrPersonSelfAccess, hrEmployeeLogin } =
    await import('../src/config/db/hr-core-schema');
  const f = await quantityFixture();
  const target = await f.coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic issue race',
    status: 'active',
  });
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (statements: any[]) {
    if (
      !injected &&
      statements.some((statement) =>
        statement.toSQL?.().sql.includes('insert into "hr_membership"')
      )
    ) {
      injected = true;
      await database.insert(hrPersonSelfAccess).values({
        companyId: f.company.id,
        personId: target.id,
        payslipEnabled: false,
        version: 1,
        updatedAt: Date.now(),
      });
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(
      issueEmployeeLogin(f.admin, {
        personId: target.id,
        version: target.version,
      }),
      /Record changed\. Reload before saving\./
    );
    assert.equal(injected, true);
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(
    (
      await db()
        .select()
        .from(hrMembership)
        .where(eq(hrMembership.personId, target.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrEmployeeLogin)
        .where(eq(hrEmployeeLogin.personId, target.id))
    ).length,
    0
  );
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, target.id));
  assert.equal(person.version, target.version);
  await issueEmployeeLogin(f.admin, {
    personId: target.id,
    version: person.version,
  });
  const [login] = await db()
    .select()
    .from(hrEmployeeLogin)
    .where(eq(hrEmployeeLogin.personId, target.id));
  assert.equal(
    (await getContext(login.userId, f.company.id)).selfPayslipEnabled,
    false
  );
});

test('employee payslip switch is tenant-scoped and independent of clock access', async () => {
  const { setEmployeePayslipAccess } =
    await import('../src/modules/hr/core/employee-login');
  const { getPayrollSettlement } =
    await import('../src/modules/hr/payroll-settlement');
  const { getPayrollAdjustments } =
    await import('../src/modules/hr/payroll-adjustments');
  const { requirePayrollRead } =
    await import('../src/modules/hr/payroll-settlement/access');
  const { configuration: attendanceConfiguration } =
    await import('../src/modules/hr/attendance/reads');
  const f = await quantityFixture(),
    foreign = await quantityFixture();
  const payroll = await source(f, '2030-01');
  const employee = f.contexts.worker!;
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, employee.membershipId));
  assert.equal(member.selfPayslipEnabled, true);
  assert.equal(
    (await requirePayrollRead(employee, payroll.id, 'mine')).payroll.id,
    payroll.id
  );
  await assert.rejects(
    setEmployeePayslipAccess(f.contexts.hr!, {
      personId: f.person.id,
      membershipId: member.id,
      version: member.version,
      enabled: false,
    }),
    /permission denied/i
  );
  await assert.rejects(
    setEmployeePayslipAccess(foreign.admin, {
      personId: f.person.id,
      membershipId: member.id,
      version: member.version,
      enabled: false,
    })
  );
  const updated = await setEmployeePayslipAccess(f.admin, {
    personId: f.person.id,
    membershipId: member.id,
    version: member.version,
    enabled: false,
  });
  await assert.rejects(
    mobilePayrolls(employee, { id: payroll.id }),
    /changed/i
  );
  await assert.rejects(
    setEmployeePayslipAccess(f.admin, {
      personId: f.person.id,
      membershipId: member.id,
      version: member.version,
      enabled: true,
    }),
    /changed/i
  );
  const disabled = await getContext(employee.userId, f.company.id);
  assert.equal(disabled.selfPayslipEnabled, false);
  assert.equal(disabled.permissions.includes('self.clock'), true);
  assert.equal((await attendanceConfiguration(disabled)).canRecordOwn, true);
  const { recordEvent } = await import('../src/modules/hr/attendance/events');
  const punch = await recordEvent(disabled, {
    clientEventId: randomUUID(),
    clientSessionId: randomUUID(),
    expectedPersonId: f.person.id,
    kind: 'clock_in',
    siteId: f.site.id,
    deviceCapturedAt: Date.now(),
    device: { installationId: randomUUID(), platform: 'android' },
    location: { status: 'not_requested' },
  });
  assert.equal(punch.receipt.disposition, 'accepted');
  const boot = await mobileBootstrap(
    { id: disabled.userId, name: 'Synthetic', email: 'synthetic@example.test' },
    f.company.id
  );
  assert.ok(boot.capabilities);
  assert.equal(boot.capabilities.canReadOwnPayroll, false);
  assert.equal(boot.capabilities.canReadPayroll, false);
  await assert.rejects(
    mobilePayrolls(disabled, { id: payroll.id }),
    /permission denied/i
  );
  await assert.rejects(
    requirePayrollRead(disabled, payroll.id, 'mine'),
    /permission denied/i
  );
  const { readEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  await assert.rejects(
    readEmployeePrintablePayslip(disabled, payroll.id),
    /permission denied/i
  );
  await assert.rejects(
    getPayrollSettlement(disabled, {
      view: 'payrolls',
      scope: 'mine',
      settlementRepresentation: 'published_financial_v4',
    }),
    /permission denied/i
  );
  assert.equal(
    ((await getPayrollSettlement(disabled, { view: 'configuration' })) as any)
      .canReadMine,
    false
  );
  assert.equal(
    ((await getPayrollAdjustments(disabled, { view: 'configuration' })) as any)
      .canReadMine,
    false
  );
  await assert.rejects(
    getPayrollAdjustments(disabled, { view: 'cases', scope: 'mine' }),
    /permission denied/i
  );
  assert.equal(
    (
      await mobilePayrolls(f.contexts.finance!, {
        id: payroll.id,
        scope: 'management',
      })
    ).total,
    1
  );
  assert.equal(
    (await getContext(f.contexts.other!.userId, f.company.id))
      .selfPayslipEnabled,
    true
  );
  assert.equal(
    (await getContext(foreign.contexts.worker!.userId, foreign.company.id))
      .selfPayslipEnabled,
    true
  );
  await setEmployeePayslipAccess(f.admin, {
    personId: f.person.id,
    membershipId: member.id,
    version: updated.version,
    enabled: true,
  });
  const restored = await getContext(employee.userId, f.company.id);
  assert.equal(restored.selfPayslipEnabled, true);
  assert.equal(
    (await requirePayrollRead(restored, payroll.id, 'mine')).payroll.id,
    payroll.id
  );
  const restoredVersion = (
    await db().select().from(hrMembership).where(eq(hrMembership.id, member.id))
  )[0].version;
  const input = {
    personId: f.person.id,
    membershipId: member.id,
    version: restoredVersion,
    enabled: false,
  };
  const concurrent = await Promise.allSettled([
    setEmployeePayslipAccess(f.admin, input),
    setEmployeePayslipAccess(f.admin, input),
  ]);
  assert.equal(concurrent.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(concurrent.filter((r) => r.status === 'rejected').length, 1);
});

test('PA01 current employee list shows only published source and reports unavailable legacy records', async () => {
  const f = await quantityFixture(),
    visible = await source(f, '2030-01'),
    hidden = await source(f, '2030-02', 'none'),
    withdrawn = await source(f, '2030-03', 'withdrawn'),
    old = await legacy(f);
  const own = (await getPayrollWindows(f.contexts.worker!, {
    view: 'payrolls',
    scope: 'mine',
    settlementRepresentation: 'published_financial_v4',
  })) as any;
  assert.equal(own.total, 1);
  assert.deepEqual(
    own.items.map((r: any) => r.id),
    [visible.id]
  );
  assert.equal(own.unsupportedLegacyCount, 1);
  assert.ok(own.items.every((r: any) => r.id !== old));
  for (const row of [hidden, withdrawn]) {
    assert.ok(own.items.every((item: any) => item.id !== row.id));
    await assert.rejects(() =>
      getPayrollWindows(f.contexts.worker!, {
        view: 'payroll',
        scope: 'mine',
        id: row.id,
        settlementRepresentation: 'published_financial_v4',
      })
    );
  }
  assert.equal(own.items[0].period.postingMonth, '2030-01');
  await assert.rejects(
    () => mobilePayrolls(f.contexts.worker!, { id: visible.id }),
    (e: any) => e.status === 409 && e.reasonCode === 'payroll_upgrade_required'
  );
  const json = JSON.stringify(own);
  assert.equal(json.includes('DO_NOT_EXPOSE'), false);
  assert.equal(json.includes('PRIVATE MANAGEMENT'), false);
  assert.equal(json.includes('snapshotJson'), false);
  assert.equal(
    (await mobilePayrolls(f.contexts.finance!, { id: hidden.id })).total,
    1
  );
});

test('PA02 employee list keeps published void history while hiding draft and withdrawal', async () => {
  const f = await quantityFixture(),
    old = await source(f, '2030-04', 'published', 'void'),
    hidden = await source(f, '2030-05', 'none', 'void'),
    draft = await source(f, '2030-06', 'published', 'draft');
  const list = async () =>
    getPayrollWindows(f.contexts.worker!, {
      view: 'payrolls',
      scope: 'mine',
      settlementRepresentation: 'published_financial_v4',
    });
  const page = (await list()) as any;
  assert.deepEqual(
    page.items.map((item: any) => item.id),
    [old.id]
  );
  const row = page.items[0];
  assert.equal(row.status, 'void');
  assert.equal(row.totals.allocatedCents, 10000);
  assert.equal(row.totals.netCents, 80000);
  assert.equal(
    page.items.some((item: any) => [hidden.id, draft.id].includes(item.id)),
    false
  );
  await db()
    .update(publications)
    .set({
      status: 'withdrawn',
      withdrawnAt: Date.now(),
      withdrawnBy: f.admin.userId,
      withdrawalReason: 'Hide published history',
      version: 2,
    })
    .where(eq(publications.id, old.publicationId));
  assert.equal(((await list()) as any).items.length, 0);
});

test('PA03 bound HR and foreman receive own capability and mine-only salary scope without financial authority', async () => {
  const f = await quantityFixture();
  const membership = (
    await db()
      .select()
      .from(hrMembership)
      .where(eq(hrMembership.id, f.contexts.worker!.membershipId))
  )[0]!;
  await f.coreCommand(f.admin, 'member.save', {
    id: membership.id,
    version: membership.version,
    email: `${f.ids.worker}@quantity-test.example`,
    role: 'hr',
    personId: f.person.id,
  });
  let ctx = await getContext(f.ids.worker!, f.company.id);
  const mine = await source(f, '2030-01'),
    other = await source(f, '2030-01', 'published', 'approved', f.other.id);
  const boot = await mobileBootstrap(
    {
      id: f.ids.worker!,
      name: 'Synthetic',
      email: `${f.ids.worker}@quantity-test.example`,
    },
    f.company.id
  );
  assert.equal(boot.capabilities!.canReadOwnPayroll, true);
  assert.equal(boot.capabilities!.canReadPayroll, true);
  const own = (context: typeof ctx) =>
    getPayrollWindows(context, {
      view: 'payrolls',
      scope: 'mine',
      settlementRepresentation: 'published_financial_v4',
    });
  let page = (await own(ctx)) as any;
  assert.deepEqual(
    page.items.map((item: any) => item.id),
    [mine.id]
  );
  assert.equal(
    page.items.some((item: any) => item.id === other.id),
    false
  );
  const otherFilter = (await getPayrollWindows(ctx, {
    view: 'payrolls',
    scope: 'mine',
    personId: f.other.id,
    settlementRepresentation: 'published_financial_v4',
  })) as any;
  assert.equal(otherFilter.total, 0);
  await assert.rejects(() =>
    getPayrollWindows(ctx, {
      view: 'payrolls',
      scope: 'management',
      settlementRepresentation: 'adjustments_v3',
    })
  );
  await f.coreCommand(f.admin, 'member.save', {
    id: membership.id,
    version: membership.version + 1,
    email: `${f.ids.worker}@quantity-test.example`,
    role: 'foreman',
    personId: f.person.id,
  });
  ctx = await getContext(f.ids.worker!, f.company.id);
  page = (await own(ctx)) as any;
  assert.deepEqual(
    page.items.map((item: any) => item.id),
    [mine.id]
  );
  await assert.rejects(() =>
    getPayrollWindows(ctx, {
      view: 'payrolls',
      scope: 'management',
      settlementRepresentation: 'adjustments_v3',
    })
  );
});

test('PA04 employee list preserves frozen identity and rejects corrupted source snapshots', async () => {
  const f = await quantityFixture(),
    s = await source(f, '2030-01');
  await db()
    .update(hrPerson)
    .set({ fullName: 'Renamed current employee', personnelCode: 'NEW' })
    .where(eq(hrPerson.id, f.person.id));
  const list = () =>
    getPayrollWindows(f.contexts.worker!, {
      view: 'payrolls',
      scope: 'mine',
      settlementRepresentation: 'published_financial_v4',
    });
  const page = (await list()) as any;
  const row = page.items.find((item: any) => item.id === s.id);
  assert.ok(row);
  assert.equal(row.personName, 'Frozen employee name');
  assert.equal(row.totals.grossCents, 100000);
  assert.equal(row.totals.netCents, 80000);
  assert.equal('paidCents' in row, false);
  assert.equal('bankReservedCents' in row, false);
  assert.equal(JSON.stringify(row).includes('DO_NOT_EXPOSE'), false);
  await db()
    .update(hrPayroll)
    .set({
      snapshotJson: JSON.stringify({
        ...s.snapshot,
        person: { ...s.snapshot.person, id: f.other.id },
      }),
    })
    .where(eq(hrPayroll.id, s.id));
  await assert.rejects(list(), /snapshot does not match/);
});

test('legacy approved detail never substitutes current lines for a missing approval snapshot', async () => {
  const { checkerFor } = await import('./helpers/hr-independent-checker');
  const f = await quantityFixture();
  const original = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2030-07',
    grossCents: 10000,
    lines: [{ type: 'earning', label: 'Approved amount', amountCents: 10000 }],
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(await checkerFor(f.admin), 'payroll.approve', {
    id: original.id,
    version: 1,
    ruleReviewNote: 'Synthetic review',
  });
  const read = () =>
    getPayrollWindows(f.contexts.finance!, {
      view: 'lines',
      scope: 'management',
      id: original.id,
      settlementRepresentation: 'adjustments_v3',
    });
  assert.equal(((await read()) as any).items[0].label, 'Approved amount');
  const [stored] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, original.id));
  const snapshot = JSON.parse(stored.snapshotJson!);
  await db()
    .update(hrPayroll)
    .set({
      linesJson: JSON.stringify([
        { type: 'earning', label: 'Altered current value', amountCents: 10000 },
      ]),
    })
    .where(eq(hrPayroll.id, original.id));
  assert.equal(((await read()) as any).items[0].label, 'Approved amount');
  delete snapshot.lines;
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: JSON.stringify(snapshot) })
    .where(eq(hrPayroll.id, original.id));
  await assert.rejects(read, (e: any) => e.status === 409);
  snapshot.lines = [
    { type: 'earning', label: 'Invalid amount', amountCents: -1 },
  ];
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: JSON.stringify(snapshot) })
    .where(eq(hrPayroll.id, original.id));
  await assert.rejects(read, (e: any) => e.status === 409);
  const draft = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2030-08',
    grossCents: 12000,
    lines: [{ type: 'earning', label: 'Draft value', amountCents: 12000 }],
    idempotencyKey: randomUUID(),
  });
  const draftLines = (await getPayrollWindows(f.contexts.finance!, {
    view: 'lines',
    scope: 'management',
    id: draft.id,
    settlementRepresentation: 'adjustments_v3',
  })) as any;
  assert.equal(draftLines.items[0].label, 'Draft value');
  await assert.rejects(
    () =>
      getPayrollWindows(f.contexts.worker!, {
        view: 'lines',
        scope: 'management',
        id: original.id,
        settlementRepresentation: 'adjustments_v3',
      }),
    (e: any) => e.status === 403
  );
});

test('legacy cash payment refuses an unverified or changed approval snapshot', async () => {
  const { checkerFor } = await import('./helpers/hr-independent-checker');
  const { singaporeToday } = await import('../src/modules/hr/core');
  const { hrPayment } = await import('../src/config/db/hr-operations-schema');
  const f = await quantityFixture();
  const p = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2030-07',
    grossCents: 10000,
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(await checkerFor(f.admin), 'payroll.approve', {
    id: p.id,
    version: 1,
    ruleReviewNote: 'Synthetic review',
  });
  const [original] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, p.id));
  const pay = (version: number) =>
    f.operationsCommand(f.admin, 'payment.create', {
      payrollId: p.id,
      version,
      amountCents: 1000,
      paidOn: singaporeToday(),
      method: 'cash',
      idempotencyKey: randomUUID(),
    });
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: null })
    .where(eq(hrPayroll.id, p.id));
  await assert.rejects(
    () => pay(original.version),
    (e: any) => e.status === 409
  );
  const detail = (await getPayrollWindows(f.contexts.finance!, {
    view: 'payroll',
    scope: 'management',
    id: p.id,
    settlementRepresentation: 'adjustments_v3',
  })) as any;
  assert.equal(detail.currentPayment.status, 'unavailable');
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: original.snapshotJson, grossCents: 20000 })
    .where(eq(hrPayroll.id, p.id));
  await assert.rejects(
    () => pay(original.version),
    (e: any) => e.status === 409
  );
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, p.id)))
      .length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ grossCents: original.grossCents, reviewedBy: null })
    .where(eq(hrPayroll.id, p.id));
  await assert.rejects(
    () => pay(original.version),
    (e: any) => e.status === 409
  );
  await db()
    .update(hrPayroll)
    .set({ reviewedBy: original.reviewedBy })
    .where(eq(hrPayroll.id, p.id));
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (queries: any[], ...rest: any[]) {
    if (
      !injected &&
      queries.some((query) =>
        /insert\s+into\s+"?hr_payment"?/i.test(query.toSQL?.().sql ?? '')
      )
    ) {
      injected = true;
      database.batch = originalBatch;
      await database
        .update(hrPayroll)
        .set({ snapshotJson: null })
        .where(eq(hrPayroll.id, p.id));
    }
    return originalBatch.call(this, queries, ...rest);
  };
  try {
    await assert.rejects(() => pay(original.version));
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(injected, true);
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, p.id)))
      .length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: original.snapshotJson })
    .where(eq(hrPayroll.id, p.id));
  await pay(original.version);
  const payments = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.payrollId, p.id));
  assert.equal(payments.length, 1);
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: null })
    .where(eq(hrPayroll.id, p.id));
  await f.operationsCommand(f.admin, 'payment.reverse', {
    id: payments[0].id,
    version: payments[0].version,
    occurredOn: singaporeToday(),
    reason: 'Synthetic correction',
    idempotencyKey: randomUUID(),
  });
  const [afterReverse] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, p.id));
  assert.equal(afterReverse.paidCents, 0);
});

test('legacy missing snapshot guidance is localized for every supported language', async () => {
  const { localizeHrError } =
    await import('../src/server/hr/error-localization');
  const english =
    'Historical payroll lines are unavailable. Please review the original records.';
  const expected: Record<string, string> = {
    en: english,
    zh: '历史工资明细不可用，请核对原始记录。',
  };
  for (const locale of [
    'en',
    'zh',
    'bn',
    'ms',
    'th',
    'hi',
    'my',
    'ta',
  ] as const) {
    const text = localizeHrError(new Error(english), locale);
    assert.ok(text);
    if (locale in expected) assert.equal(text, expected[locale]);
    else assert.notEqual(text, english);
  }
});

test('legacy payment evidence error is localized for every supported language', async () => {
  const { localizeHrError } =
    await import('../src/server/hr/error-localization');
  const english =
    'Legacy payroll approval evidence is unavailable or inconsistent. Review the original records before payment.';
  assert.equal(
    localizeHrError(new Error(english), 'zh'),
    '旧工资审批依据缺失或不一致，付款前请核对原始记录。'
  );
  for (const locale of ['bn', 'ms', 'th', 'hi', 'my', 'ta'] as const)
    assert.notEqual(localizeHrError(new Error(english), locale), english);
});

test('financial statement rejects payment changes during its multi-query read', async () => {
  const f = await quantityFixture();
  const row = await source(f, '2030-01', 'none');
  const { hrPayment } = await import('../src/config/db/hr-operations-schema');
  const { atomic } = await import('../src/core/db/atomic');
  const client = db().$client as any;
  let injected = false;
  const mutate = async () => {
    if (injected) return;
    injected = true;
    const now = Date.now();
    await atomic((q: any) => [
      q
        .update(hrPayroll)
        .set({ paidCents: 6000 })
        .where(eq(hrPayroll.id, row.id)),
      q.insert(hrPayment).values({
        id: randomUUID(),
        companyId: f.company.id,
        personId: f.person.id,
        payrollId: row.id,
        kind: 'payroll',
        amountCents: 1000,
        paidOn: '2030-01-10',
        method: 'cash',
        createdAt: now,
        updatedAt: now,
        createdBy: f.admin.userId,
      }),
    ]);
  };
  const match = (query: string) => /from "hr_payment"/i.test(query);
  if (d1) {
    const original = client.prepare;
    client.prepare = function (query: string) {
      const statement = original.call(client, query);
      if (!match(query)) return statement;
      const wrap = (target: any): any =>
        new Proxy(target, {
          get(object, property) {
            if (property === 'bind')
              return (...args: any[]) => wrap(object.bind(...args));
            if (property === 'all' || property === 'raw')
              return async (...args: any[]) => {
                await mutate();
                return object[property](...args);
              };
            const value = object[property];
            return typeof value === 'function' ? value.bind(object) : value;
          },
        });
      return wrap(statement);
    };
    try {
      await assert.rejects(
        readPayrollStatementInput(f.contexts.finance!, row.id)
      );
    } finally {
      client.prepare = original;
    }
  } else {
    const original = client.execute;
    client.execute = async function (query: any) {
      const text = typeof query === 'string' ? query : query.sql;
      if (typeof text === 'string' && match(text)) await mutate();
      return original.call(client, query);
    };
    try {
      await assert.rejects(
        readPayrollStatementInput(f.contexts.finance!, row.id)
      );
    } finally {
      client.execute = original;
    }
  }
  assert.equal(injected, true);
});

for (const change of ['payment details', 'adjustment lineage'] as const) {
  test(`financial statement rejects concurrent ${change} even when payroll totals are unchanged`, async () => {
    const f = await quantityFixture();
    const row = await source(f, '2030-01', 'none');
    const { hrPayment } = await import('../src/config/db/hr-operations-schema');
    const paymentId = randomUUID(),
      now = Date.now();
    await db().insert(hrPayment).values({
      id: paymentId,
      companyId: f.company.id,
      personId: f.person.id,
      payrollId: row.id,
      kind: 'payroll',
      amountCents: 1000,
      paidOn: '2030-01-10',
      method: 'cash',
      reference: 'before',
      createdAt: now,
      updatedAt: now,
      createdBy: f.admin.userId,
    });
    const baseline = await readPayrollStatementInput(
      f.contexts.finance!,
      row.id
    );
    assert.equal(baseline.payments[0]?.reference, 'before');
    const client = db().$client as any;
    let injected = false;
    const mutate = async () => {
      if (injected) return;
      injected = true;
      if (change === 'payment details') {
        await db()
          .update(hrPayment)
          .set({ reference: 'after' })
          .where(eq(hrPayment.id, paymentId));
      } else {
        const { hrPayrollLineage } =
          await import('../src/config/db/hr-payroll-adjustment-schema');
        await db()
          .insert(hrPayrollLineage)
          .values({
            id: randomUUID(),
            companyId: f.company.id,
            personId: f.person.id,
            originalPayrollId: row.id,
            originalFingerprint: 'a'.repeat(64),
            earnedCents: 80000,
            settledAdvanceCents: 0,
            valuationsJson: '[]',
            createdAt: now,
            updatedAt: now,
            createdBy: f.admin.userId,
          });
      }
    };
    const match = (query: string) =>
      query.includes('json_each') &&
      query.includes('hr_payment') &&
      query.includes('hr_allocation');
    if (d1) {
      const original = client.prepare;
      client.prepare = function (query: string) {
        const statement = original.call(client, query);
        if (!match(query)) return statement;
        const wrap = (target: any): any =>
          new Proxy(target, {
            get(object, property) {
              if (property === 'bind')
                return (...args: any[]) => wrap(object.bind(...args));
              if (property === 'all' || property === 'raw')
                return async (...args: any[]) => {
                  await mutate();
                  return object[property](...args);
                };
              const value = object[property];
              return typeof value === 'function' ? value.bind(object) : value;
            },
          });
        return wrap(statement);
      };
      try {
        await assert.rejects(
          readPayrollStatementInput(f.contexts.finance!, row.id)
        );
      } finally {
        client.prepare = original;
      }
    } else {
      const original = client.execute;
      client.execute = async function (query: any) {
        const text = typeof query === 'string' ? query : query.sql;
        if (typeof text === 'string' && match(text)) await mutate();
        return original.call(client, query);
      };
      try {
        await assert.rejects(
          readPayrollStatementInput(f.contexts.finance!, row.id)
        );
      } finally {
        client.execute = original;
      }
    }
    assert.equal(injected, true);
    if (change === 'adjustment lineage')
      await assert.rejects(
        readPayrollStatementInput(f.contexts.finance!, row.id),
        /requires a client/
      );
  });
}

test('PA05 financial HTML retains finance-only scope and does not gain employee access through publication', async () => {
  const f = await quantityFixture(),
    s = await source(f, '2030-01', 'none');
  const input = await readPayrollStatementInput(f.contexts.finance!, s.id);
  assert.equal(payrollStatementView(input).netCents, 80000);
  for (const role of ['worker', 'hr', 'foreman'])
    await assert.rejects(
      readPayrollStatementInput(f.contexts[role]!, s.id),
      /Permission denied/
    );
  const other = await quantityFixture();
  await assert.rejects(
    readPayrollStatementInput(other.admin, s.id),
    /not found/
  );
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, f.contexts.finance!.membershipId));
  await assert.rejects(readPayrollStatementInput(f.contexts.finance!, s.id));
});

test('PA06 unavailable legacy records are counted without leaking historical details into pages', async () => {
  const f = await quantityFixture();
  for (let i = 0; i < 21; i++) await legacy(f, '2030-10');
  await source(f, '2030-10', 'none');
  const request = {
    view: 'payrolls',
    scope: 'mine',
    settlementRepresentation: 'published_financial_v4',
    postingMonth: '2030-10',
    pageSize: '20',
  };
  const a = (await getPayrollWindows(f.contexts.worker!, request)) as any,
    b = (await getPayrollWindows(f.contexts.worker!, {
      ...request,
      page: '2',
    })) as any;
  assert.equal(a.total, 0);
  assert.equal(b.total, 0);
  assert.equal(a.unsupportedLegacyCount, 21);
  assert.equal(b.unsupportedLegacyCount, 21);
  assert.deepEqual(a.items, []);
  assert.deepEqual(b.items, []);
});

test('PA07 existing contexts become unusable after actual revocation or person rebinding', async () => {
  const f = await quantityFixture(),
    s = await source(f, '2030-01');
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, f.contexts.worker!.membershipId));
  await assert.rejects(mobilePayrolls(f.contexts.worker!, { id: s.id }));
  await db()
    .update(hrMembership)
    .set({ active: true, personId: null })
    .where(eq(hrMembership.id, f.contexts.worker!.membershipId));
  await assert.rejects(mobilePayrolls(f.contexts.worker!, { id: s.id }));
  const fresh = await getContext(f.ids.worker!, f.company.id);
  await assert.rejects(mobilePayrolls(fresh, { id: s.id }));
});

async function afterPayrollRows<T>(
  change: () => Promise<void>,
  run: () => Promise<T>
) {
  const client = db().$client as any;
  let triggered = false;
  const fire = async () => {
    if (!triggered) {
      triggered = true;
      await change();
    }
  };
  const matches = (sql: string) =>
    /\bfrom\s+"?hr_payroll_window"?(?:\s|$)/i.test(sql);
  if (d1) {
    const prepare = client.prepare,
      batch = client.batch,
      meta = new WeakMap<object, { raw: any; sql: string }>();
    const wrap = (raw: any, sql: string): any => {
      const proxy = new Proxy(raw, {
        get(target, property) {
          if (property === 'bind')
            return (...args: any[]) => wrap(target.bind(...args), sql);
          if (property === 'all' || property === 'raw')
            return async (...args: any[]) => {
              const result = await target[property](...args);
              if (matches(sql)) await fire();
              return result;
            };
          const v = target[property];
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
      meta.set(proxy, { raw, sql });
      return proxy;
    };
    client.prepare = function (sql: string) {
      return wrap(prepare.call(client, sql), sql);
    };
    client.batch = async function (statements: any[]) {
      const entries = statements.map((s) => meta.get(s));
      const result = await batch.call(
        client,
        statements.map((s, i) => entries[i]?.raw ?? s)
      );
      if (entries.some((e) => e && matches(e.sql))) await fire();
      return result;
    };
    try {
      await assert.rejects(
        run,
        (e: any) => e.status === 409 || e.status === 403
      );
      assert.equal(
        triggered,
        true,
        'The actual window SELECT must finish before the injected change.'
      );
    } finally {
      client.prepare = prepare;
      client.batch = batch;
    }
    return;
  }
  const execute = client.execute,
    batch = client.batch;
  client.execute = async function (query: any) {
    const result = await execute.call(client, query);
    const sql = typeof query === 'string' ? query : query.sql;
    if (typeof sql === 'string' && matches(sql)) await fire();
    return result;
  };
  client.batch = async function (queries: any[], ...args: any[]) {
    const result = await batch.call(client, queries, ...args);
    if (queries.some((q) => matches(typeof q === 'string' ? q : (q.sql ?? ''))))
      await fire();
    return result;
  };
  try {
    return await assert.rejects(
      run,
      (e: any) => e.status === 409 || e.status === 403
    );
  } finally {
    client.execute = execute;
    client.batch = batch;
    assert.equal(
      triggered,
      true,
      'The actual window SELECT must finish before the injected change.'
    );
  }
}

test('PA08 withdrawal during window lookup prevents amounts from escaping in the response', async () => {
  const f = await quantityFixture(),
    s = await source(f, '2030-01');
  await afterPayrollRows(
    async () => {
      await db()
        .update(publications)
        .set({
          status: 'withdrawn',
          version: 2,
          withdrawnAt: Date.now(),
          withdrawnBy: f.admin.userId,
          withdrawalReason: 'Actual concurrent withdrawal',
        })
        .where(eq(publications.id, s.publicationId));
    },
    () =>
      getPayrollWindows(f.contexts.worker!, {
        view: 'payrolls',
        scope: 'mine',
        settlementRepresentation: 'published_financial_v4',
      })
  );
  assert.equal(
    (
      await db()
        .select()
        .from(publications)
        .where(eq(publications.id, s.publicationId))
    )[0].status,
    'withdrawn'
  );
  assert.equal(
    (
      (await getPayrollWindows(f.contexts.worker!, {
        view: 'payrolls',
        scope: 'mine',
        settlementRepresentation: 'published_financial_v4',
      })) as any
    ).total,
    0
  );
});

test('PA09 member revocation during window lookup is rechecked before response delivery', async () => {
  const f = await quantityFixture(),
    s = await source(f, '2030-01');
  await afterPayrollRows(
    async () => {
      await db()
        .update(hrMembership)
        .set({ active: false })
        .where(eq(hrMembership.id, f.contexts.worker!.membershipId));
    },
    () =>
      getPayrollWindows(f.contexts.worker!, {
        view: 'payrolls',
        scope: 'mine',
        settlementRepresentation: 'published_financial_v4',
      })
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrMembership)
        .where(eq(hrMembership.id, f.contexts.worker!.membershipId))
    )[0].active,
    false
  );
});
