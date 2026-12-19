import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { checkerFor } from './helpers/hr-independent-checker';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-consistency-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-consistency-secret-not-a-real-credential',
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
  { env: process.env, stdio: 'pipe' }
);
const useD1 = process.env.HR_CONSISTENCY_D1 === '1';
const disposeD1 = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrMembership, hrPerson, hrAuditLog } =
  await import('../src/config/db/hr-core-schema');
const { hrPayroll, hrTimesheet, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { coreCommand, createCompany, getContext } =
  await import('../src/modules/hr/core');
const { operationsCommand } = await import('../src/modules/hr/operations');
const { leaveCommand, getLeaveRequests } =
  await import('../src/modules/hr/leave');
const { mobilePayrolls } = await import('../src/modules/hr/mobile');
const { getPayrollWindows } = await import('../src/modules/hr/payroll-windows');
const { prepareLeaveEmploymentGuard } =
  await import('../src/modules/hr/core/leave-employment');
const { atomic } = await import('../src/core/db/atomic');
const { localizeHrError } = await import('../src/server/hr/error-localization');
after(async () => {
  await disposeD1?.();
  await cleanupHrTest(directory, useD1 ? undefined : db());
});

async function fixture(identity?: { id: string; email: string }) {
  const owner = randomUUID();
  const account = identity || {
    id: randomUUID(),
    email: `${randomUUID()}@example.test`,
  };
  await db()
    .insert(user)
    .values({ id: owner, name: 'QA owner', email: `${owner}@example.test` });
  if (!identity)
    await db()
      .insert(user)
      .values({ ...account, name: 'QA employee' });
  const company = await createCompany(owner, {
    name: 'Isolated consistency employer',
  });
  const admin = await getContext(owner, company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'QA worker',
    status: 'active',
    passportNumber: 'QA-SAME-PASSPORT',
  });
  await coreCommand(admin, 'member.save', {
    email: account.email,
    role: 'employee',
    personId: person.id,
  });
  const employee = await getContext(account.id, company.id);
  const site = await coreCommand(admin, 'site.save', { name: 'QA site' });
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    startOn: '2026-01-01',
  });
  return { company, admin, person, employee, site, account };
}
const request = (date: string) => ({
  leaveType: 'annual',
  startOn: date,
  endOn: date,
  reason: 'Isolated test',
  idempotencyKey: randomUUID(),
});
const read = async (table: any, id: string) =>
  (await db().select().from(table).where(eq(table.id, id)))[0];
async function payroll(
  f: Awaited<ReturnType<typeof fixture>>,
  period = '2035-02'
) {
  return operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period,
    grossCents: 100000,
    otherDeductionsCents: 0,
    idempotencyKey: randomUUID(),
  });
}

test('inactive personnel retain history and pending withdrawal but cannot submit new leave', async () => {
  const f = await fixture();
  const pending = await leaveCommand(
    f.employee,
    'submit',
    request('2035-01-01')
  );
  await coreCommand(f.admin, 'person.save', {
    id: f.person.id,
    version: f.person.version,
    status: 'inactive',
  });
  assert.equal(
    (await getLeaveRequests(f.employee, { scope: 'mine' })).items[0].id,
    pending.id
  );
  const data = request('2035-01-02');
  await assert.rejects(leaveCommand(f.employee, 'submit', data), /inactive/);
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, data.idempotencyKey))
    ).length,
    0
  );
  await leaveCommand(f.employee, 'cancel', { id: pending.id, version: 1 });
  assert.equal((await read(hrLeaveRequest, pending.id)).status, 'cancelled');
});

test('a bound active foreman can request personal leave without a supervisory assignment to himself', async () => {
  const f = await fixture();
  await coreCommand(f.admin, 'member.save', {
    email: f.account.email,
    role: 'foreman',
    personId: f.person.id,
    version: 1,
  });
  const self = await getContext(f.account.id, f.company.id);
  const submitted = await leaveCommand(self, 'submit', request('2035-01-03'));
  const list = await getLeaveRequests(self, { scope: 'mine' });
  assert.equal(list.items[0].id, submitted.id);
  assert.equal(list.items[0].canReview, false);
});

test('ending employment prevents new leave without altering profile or membership history', async () => {
  const f = await fixture();
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const before = (days: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) - days * 86400000)
      .toISOString()
      .slice(0, 10);
  await coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'QA employer',
    startOn: before(30),
    endOn: before(1),
    status: 'ended',
  });
  const current = await getContext(f.account.id, f.company.id);
  assert.equal((await read(hrPerson, f.person.id)).status, 'active');
  assert.equal((await read(hrMembership, current.membershipId)).active, true);
  await assert.rejects(
    leaveCommand(current, 'submit', request('2035-02-01')),
    /employment is not active/i
  );
});

test('current employment gates new leave while end date is inclusive and other tenant history survives', async () => {
  const a = await fixture();
  const b = await fixture(a.account);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const shift = (days: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) + days * 86400000)
      .toISOString()
      .slice(0, 10);
  const pendingInput = request('2035-05-01');
  const pending = await leaveCommand(a.employee, 'submit', pendingInput);
  const future: any = await coreCommand(a.admin, 'employment.save', {
    personId: a.person.id,
    employerName: 'Synthetic employer',
    startOn: shift(1),
    status: 'active',
  });
  await assert.rejects(
    leaveCommand(a.employee, 'submit', request('2035-05-02')),
    /employment is not active/i
  );
  const last: any = await coreCommand(a.admin, 'employment.save', {
    id: future.id,
    version: future.version,
    startOn: shift(-10),
    endOn: today,
    status: 'ended',
  });
  const finalDay = await leaveCommand(
    a.employee,
    'submit',
    request('2035-05-03')
  );
  assert.ok(finalDay.id);
  await coreCommand(a.admin, 'employment.save', {
    id: future.id,
    version: last.version,
    endOn: shift(-1),
    status: 'ended',
  });
  await assert.rejects(
    leaveCommand(a.employee, 'submit', request('2035-05-04')),
    /employment is not active/i
  );
  const replay = await leaveCommand(a.employee, 'submit', pendingInput);
  assert.equal(
    replay.id,
    pending.id,
    'A successful prior request remains idempotently readable'
  );
  assert.ok(
    (await getLeaveRequests(a.employee, { scope: 'mine' })).items.some(
      (row: any) => row.id === pending.id
    )
  );
  await leaveCommand(a.employee, 'cancel', { id: pending.id, version: 1 });
  const secondTenant = await leaveCommand(
    b.employee,
    'submit',
    request('2035-05-04')
  );
  assert.ok(secondTenant.id);
});

test('leave employment guard rejects an employment ending before transaction commit', async () => {
  const f = await fixture();
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const shift = (days: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) + days * 86400000)
      .toISOString()
      .slice(0, 10);
  const employment: any = await coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic',
    startOn: shift(-10),
    status: 'active',
  });
  const guard = await prepareLeaveEmploymentGuard(f.employee, f.person.id);
  await coreCommand(f.admin, 'employment.save', {
    id: employment.id,
    version: employment.version,
    endOn: shift(-1),
    status: 'ended',
  });
  await assert.rejects(
    atomic(() => [guard]),
    /employment changed/i
  );
});

test('employment restrictions provide localized errors for all eight supported languages', () => {
  const en = localizeHrError(
    new Error('Employee employment is not active.'),
    'en'
  );
  for (const locale of ['zh', 'bn', 'ms', 'hi', 'ta', 'my', 'th'] as const) {
    const result = localizeHrError(
      new Error('Employee employment is not active.'),
      locale
    );
    assert.ok(
      result && result !== en,
      `${locale} must not fall back to English`
    );
    const changed = localizeHrError(
      new Error('Employee employment changed. Reload and try again.'),
      locale
    );
    assert.ok(
      changed &&
        changed !== 'Employee employment changed. Reload and try again.',
      `${locale} concurrency error`
    );
  }
});

test('approved whole-day leave blocks conflicting attendance; payroll remains explicit manual calculation', async () => {
  const f = await fixture();
  const leave = await leaveCommand(f.employee, 'submit', request('2035-02-02'));
  await leaveCommand(f.admin, 'review', {
    id: leave.id,
    version: 1,
    decision: 'approved',
    reason: 'Reviewed',
  });
  const time = await operationsCommand(f.admin, 'time.save', {
    personId: f.person.id,
    siteId: f.site.id,
    date: '2035-02-02',
    startTime: '09:00',
    endTime: '17:00',
    normalMinutes: 480,
    otMinutes: 0,
  });
  await operationsCommand(f.admin, 'time.submit', { id: time.id, version: 1 });
  await assert.rejects(
    operationsCommand(f.admin, 'time.approve', { id: time.id, version: 2 }),
    /Approved leave overlaps/
  );
  const pay = await payroll(f);
  await operationsCommand(await checkerFor(f.admin), 'payroll.approve', {
    id: pay.id,
    version: 1,
    ruleReviewNote: 'Explicit manual calculation',
  });
  assert.equal((await read(hrLeaveRequest, leave.id)).status, 'approved');
  assert.equal((await read(hrTimesheet, time.id)).status, 'submitted');
  const stored = await read(hrPayroll, pay.id);
  assert.equal(JSON.parse(stored.snapshotJson).netCents, 100000);
});

test('approved payroll freezes monthly time changes and rejects a second regular settlement for the same person-month', async () => {
  const f = await fixture();
  const first = await payroll(f);
  await operationsCommand(await checkerFor(f.admin), 'payroll.approve', {
    id: first.id,
    version: 1,
    ruleReviewNote: 'Manual review',
  });
  const snapshot = (await read(hrPayroll, first.id)).snapshotJson;
  await assert.rejects(
    operationsCommand(f.admin, 'payroll.save', {
      id: first.id,
      version: 2,
      lines: [
        { type: 'earning', label: 'Changed salary', amountCents: 200000 },
      ],
    })
  );
  await assert.rejects(payroll(f), /Another regular payroll already exists/);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(
          and(
            eq(hrPayroll.companyId, f.company.id),
            eq(hrPayroll.personId, f.person.id),
            eq(hrPayroll.period, '2035-02')
          )
        )
    ).length,
    1
  );
  await assert.rejects(
    operationsCommand(f.admin, 'time.save', {
      personId: f.person.id,
      siteId: f.site.id,
      date: '2035-02-03',
      normalMinutes: 60,
      otMinutes: 0,
    }),
    /Approved payroll protects these employee dates/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimesheet)
        .where(eq(hrTimesheet.companyId, f.company.id))
    ).length,
    0
  );
  assert.equal((await read(hrPayroll, first.id)).snapshotJson, snapshot);
});

test('the same account across companies keeps leave and legacy payroll visibility separate', async () => {
  const a = await fixture(),
    b = await fixture(a.account);
  assert.notEqual(a.person.id, b.person.id);
  const leave = await leaveCommand(a.employee, 'submit', request('2035-03-01'));
  assert.equal(
    (await getLeaveRequests(b.employee, { scope: 'mine' })).total,
    0
  );
  await assert.rejects(
    leaveCommand(b.employee, 'cancel', { id: leave.id, version: 1 }),
    /not found/
  );
  const pay = await payroll(a);
  await operationsCommand(await checkerFor(a.admin), 'payroll.approve', {
    id: pay.id,
    version: 1,
    ruleReviewNote: 'Manual review',
  });
  const payrollRequest = {
    view: 'payrolls',
    scope: 'mine',
    settlementRepresentation: 'published_financial_v4',
  };
  const own = (await getPayrollWindows(a.employee, payrollRequest)) as any;
  const foreign = (await getPayrollWindows(b.employee, payrollRequest)) as any;
  assert.equal(own.unsupportedLegacyCount, 1);
  assert.equal(foreign.unsupportedLegacyCount, 0);
  assert.ok(own.items.every((item: any) => item.id !== pay.id));
  assert.ok(foreign.items.every((item: any) => item.id !== pay.id));
  for (const employee of [a.employee, b.employee])
    await assert.rejects(
      () => mobilePayrolls(employee, { month: '2035-02' }),
      (error: any) =>
        error.status === 409 && error.reasonCode === 'payroll_upgrade_required'
    );
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, a.employee.membershipId));
  await assert.rejects(getContext(a.account.id, a.company.id), /access denied/);
  assert.equal(
    (await getContext(b.account.id, b.company.id)).personId,
    b.person.id
  );
});
