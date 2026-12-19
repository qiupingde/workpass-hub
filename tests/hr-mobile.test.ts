import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-mobile-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-mobile-test-not-a-credential',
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
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const { hrMembership } = await import('../src/config/db/hr-core-schema');
const { hrPayroll, hrTimesheet, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const {
  coreCommand,
  createCompany,
  getContext,
  getWorkspace,
  permissionGuard,
  requirePerson,
} = await import('../src/modules/hr/core');
const { operationsCommand, getOperations } =
  await import('../src/modules/hr/operations');
const {
  mobileBootstrap,
  mobilePeople,
  mobileSites,
  mobileTimesheets,
  mobilePayrolls,
} = await import('../src/modules/hr/mobile');
const accounts = [
  'owner',
  'other',
  'hr',
  'foreman',
  'employee',
  'employee2',
  'unbound',
  'candidate1',
  'candidate2',
];
for (const id of accounts)
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const company = await createCompany('owner', { name: 'Mobile Company A' });
const companyB = await createCompany('other', { name: 'Company B' });
const admin = await getContext('owner', company.id);
const other = await getContext('other', companyB.id);
const worker = await coreCommand(admin, 'person.save', {
  fullName: 'Employee One',
  personnelCode: 'E-001',
  passportNumber: 'TEST-SECRET-1',
});
const second = await coreCommand(admin, 'person.save', {
  fullName: 'Employee Two',
  personnelCode: 'E-002',
});
const unassigned = await coreCommand(admin, 'person.save', {
  fullName: 'Unassigned',
});
const foreign = await coreCommand(other, 'person.save', {
  fullName: 'Foreign',
});
for (const role of ['hr', 'foreman'])
  await coreCommand(admin, 'member.save', {
    email: `${role}@example.test`,
    role,
    active: true,
  });
await coreCommand(admin, 'member.save', {
  email: 'employee@example.test',
  role: 'employee',
  personId: worker.id,
  active: true,
});
await coreCommand(admin, 'member.save', {
  email: 'employee2@example.test',
  role: 'employee',
  personId: second.id,
  active: true,
});
const employee = await getContext('employee', company.id);
const foreman = await getContext('foreman', company.id);
const hr = await getContext('hr', company.id);
const site = await coreCommand(admin, 'site.save', {
  name: 'Mobile Site',
  foremanUserId: 'foreman',
});
const otherSite = await coreCommand(admin, 'site.save', {
  name: 'Outside Site',
});
for (const person of [worker, second])
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    foremanUserId: 'foreman',
    startOn: '2026-10-01',
    endOn: '2026-10-31',
  });
await coreCommand(admin, 'assignment.save', {
  personId: unassigned.id,
  siteId: otherSite.id,
  startOn: '2026-10-01',
});
after(() => cleanupHrTest(dir, db()));

test('employee binding is explicit, tenant scoped, unique, and unavailable to employees', async () => {
  await assert.rejects(
    coreCommand(admin, 'member.save', {
      email: 'unbound@example.test',
      role: 'employee',
      active: true,
    }),
    /must be linked/
  );
  await assert.rejects(
    coreCommand(admin, 'member.save', {
      email: 'unbound@example.test',
      role: 'employee',
      personId: foreign.id,
    }),
    /not found/
  );
  await assert.rejects(
    coreCommand(admin, 'member.save', {
      email: 'unbound@example.test',
      role: 'employee',
      personId: worker.id,
    }),
    /already linked/
  );
  await assert.rejects(
    coreCommand(employee, 'member.save', {
      email: 'unbound@example.test',
      role: 'admin',
    }),
    /Permission denied/
  );
  await assert.rejects(getContext('employee', companyB.id), /access denied/);
});

test('employee cannot use legacy workspace or person APIs to read coworkers or financial admin data', async () => {
  assert.equal(employee.personId, worker.id);
  const workspace = await getWorkspace(employee);
  assert.deepEqual(
    workspace.people.map((p) => p.id),
    [worker.id]
  );
  for (const field of [
    'members',
    'applications',
    'records',
    'documents',
    'auditLogs',
    'sites',
    'assignments',
  ] as const)
    assert.deepEqual(workspace[field], []);
  assert.deepEqual((await getOperations(employee)).payrolls, []);
  await assert.rejects(
    requirePerson(employee, second.id),
    /only access your linked/
  );
  await assert.rejects(
    operationsCommand(employee, 'time.save', {
      personId: worker.id,
      siteId: site.id,
      date: '2026-10-12',
      normalMinutes: 60,
      otMinutes: 0,
    }),
    /Permission denied/
  );
});

test('mobile roster is minimal and obeys dated foreman assignments, with bounded stable pages', async () => {
  const own = await mobilePeople(employee, { date: '2026-10-10' });
  assert.equal(own.total, 1);
  assert.equal(own.items[0].id, worker.id);
  assert.equal('passportNumber' in own.items[0], false);
  assert.deepEqual(own.items[0].assignedSiteIds, [site.id]);
  await assert.rejects(
    mobilePeople(employee, { personId: second.id }),
    /only access your linked/
  );
  const first = await mobilePeople(foreman, {
    date: '2026-10-10',
    page: '1',
    pageSize: '1',
  });
  const next = await mobilePeople(foreman, {
    date: '2026-10-10',
    page: '2',
    pageSize: '1',
  });
  assert.equal(first.total, 2);
  assert.notEqual(first.items[0].id, next.items[0].id);
  assert.equal((await mobilePeople(foreman, { date: '2026-11-01' })).total, 0);
  assert.deepEqual(
    (await mobileSites(foreman, { date: '2026-10-10' })).items.map(
      (s: any) => s.id
    ),
    [site.id]
  );
  await assert.rejects(mobilePeople(foreman, { pageSize: '51' }));
  await assert.rejects(mobileTimesheets(employee, { month: '2026-99' }));
});

test('mobile time command retries are idempotent and approval preserves role and version checks', async () => {
  const body = {
    personId: worker.id,
    siteId: site.id,
    date: '2026-10-12',
    startTime: '08:00',
    endTime: '10:00',
    normalMinutes: 120,
    otMinutes: 0,
    idempotencyKey: 'mobile-time-create-001',
  };
  const results = await Promise.all([
    operationsCommand(foreman, 'time.save', body),
    operationsCommand(foreman, 'time.save', body),
  ]);
  assert.equal(results[0].id, results[1].id);
  const id = results[0].id;
  assert.equal(
    (await db().select().from(hrTimesheet).where(eq(hrTimesheet.id, id)))
      .length,
    1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, body.idempotencyKey))
    ).length,
    1
  );
  await assert.rejects(
    operationsCommand(foreman, 'time.save', {
      ...body,
      normalMinutes: 60,
      endTime: '09:00',
    }),
    /different request/
  );
  const submit = { id, version: 1, idempotencyKey: 'mobile-time-submit-001' };
  await operationsCommand(foreman, 'time.submit', submit);
  await operationsCommand(foreman, 'time.submit', submit);
  await assert.rejects(
    operationsCommand(foreman, 'time.approve', { id, version: 2 }),
    /Permission denied/
  );
  await operationsCommand(hr, 'time.reject', {
    id,
    version: 2,
    reason: 'Please confirm the interval',
    idempotencyKey: 'mobile-time-reject-001',
  });
  await operationsCommand(foreman, 'time.save', {
    ...body,
    id,
    version: 3,
    idempotencyKey: 'mobile-time-revise-001',
  });
  await operationsCommand(foreman, 'time.submit', {
    id,
    version: 4,
    idempotencyKey: 'mobile-time-resubmit-001',
  });
  await operationsCommand(hr, 'time.approve', {
    id,
    version: 5,
    idempotencyKey: 'mobile-time-approve-001',
  });
  const own = await mobileTimesheets(employee, { month: '2026-10' });
  assert.equal(own.total, 1);
  assert.equal(own.items[0].status, 'approved');
  assert.equal(own.items[0].version, 6);
  assert.equal(own.items[0].personName, 'Employee One');
  await assert.rejects(
    mobileTimesheets(employee, { month: '2026-10', personId: second.id }),
    /only access your linked/
  );
});

test('legacy employee payroll cannot disclose financial amounts and requires an upgrade', async () => {
  const meta = {
    companyId: company.id,
    period: '2026-10',
    grossCents: 100000,
    otherDeductionsCents: 1000,
    allocatedCents: 5000,
    paidCents: 20000,
    currency: 'SGD',
    createdBy: 'owner',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    version: 1,
  };
  await db()
    .insert(hrPayroll)
    .values([
      {
        ...meta,
        id: 'pay-own',
        personId: worker.id,
        status: 'approved',
        snapshotJson: JSON.stringify({ netCents: 94000, internal: 'private' }),
      },
      { ...meta, id: 'pay-draft', personId: worker.id, status: 'draft' },
      { ...meta, id: 'pay-other', personId: second.id, status: 'approved' },
    ]);
  await assert.rejects(
    mobilePayrolls(employee, { month: '2026-10' }),
    (error: any) =>
      error.status === 409 && error.reasonCode === 'payroll_upgrade_required'
  );
  await assert.rejects(
    mobilePayrolls(foreman, { month: '2026-10' }),
    /Permission denied/
  );
});

test('competing account bindings cannot attach one person twice', async () => {
  const results = await Promise.allSettled(
    ['candidate1', 'candidate2'].map((name) =>
      coreCommand(admin, 'member.save', {
        email: `${name}@example.test`,
        role: 'employee',
        personId: unassigned.id,
      })
    )
  );
  assert.equal(
    results.filter((result) => result.status === 'fulfilled').length,
    1
  );
  const links = await db()
    .select()
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, company.id),
        eq(hrMembership.personId, unassigned.id)
      )
    );
  assert.equal(links.length, 1);
});

test('binding changes invalidate stale write context and bootstrap reports scoped identity', async () => {
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, employee.membershipId));
  const replacement = await coreCommand(admin, 'person.save', {
    fullName: 'Replacement employee identity',
  });
  await coreCommand(admin, 'member.save', {
    id: member.id,
    email: 'employee@example.test',
    version: member.version,
    role: 'employee',
    personId: replacement.id,
    active: true,
  });
  await assert.rejects(
    atomic(() => [permissionGuard(employee)]),
    /Membership changed/
  );
  const fresh = await getContext('employee', company.id);
  assert.equal(fresh.personId, replacement.id);
  assert.deepEqual(
    (await mobilePeople(fresh, {})).items.map((p: any) => p.id),
    [replacement.id]
  );
  await coreCommand(admin, 'member.save', {
    id: member.id,
    email: 'employee@example.test',
    version: member.version + 1,
    role: 'employee',
    personId: replacement.id,
    active: false,
  });
  await assert.rejects(
    mobileBootstrap(
      { id: 'employee', name: 'Employee', email: 'employee@example.test' },
      company.id
    ),
    /access denied/
  );
  const empty = await mobileBootstrap({
    id: 'unbound',
    name: 'Unbound',
    email: 'unbound@example.test',
  });
  assert.equal(empty.company, null);
  assert.deepEqual(empty.companies, []);
});

test('a foreman bound to a personnel profile reads their own timesheets without supervising themselves', async () => {
  const self = await coreCommand(admin, 'person.save', {
    fullName: 'Foreman Self',
  });
  // Assigned as a worker at a site supervised by nobody (or another foreman).
  await coreCommand(admin, 'assignment.save', {
    personId: self.id,
    siteId: otherSite.id,
    startOn: '2026-10-01',
  });
  const t = Date.now();
  await db().insert(hrTimesheet).values({
    id: 'foreman-own-time',
    companyId: company.id,
    personId: self.id,
    siteId: otherSite.id,
    date: '2026-10-12',
    normalMinutes: 480,
    status: 'approved',
    createdBy: 'owner',
    createdAt: t,
    updatedAt: t,
  });
  const [m] = await db()
    .select()
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, company.id),
        eq(hrMembership.userId, 'foreman')
      )
    );
  await db()
    .update(hrMembership)
    .set({ personId: self.id, version: m.version + 1 })
    .where(eq(hrMembership.id, m.id));
  try {
    const bound = await getContext('foreman', company.id);
    const own = await mobileTimesheets(bound, {
      month: '2026-10',
      personId: self.id,
    });
    assert.deepEqual(
      own.items.map((r: any) => r.id),
      ['foreman-own-time']
    );
    // Supervision of unassigned workers is still closed.
    const outside = await mobileTimesheets(bound, {
      month: '2026-10',
      personId: unassigned.id,
    });
    assert.equal(outside.total, 0);
  } finally {
    await db()
      .update(hrMembership)
      .set({ personId: m.personId, version: m.version + 2 })
      .where(eq(hrMembership.id, m.id));
  }
});
