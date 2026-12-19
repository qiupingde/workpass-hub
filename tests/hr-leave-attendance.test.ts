import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-leave-attendance-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-conflict-test-not-a-real-credential',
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
const useD1 = process.env.HR_CONFLICT_D1 === '1';
const disposeD1 = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { atomic, guard } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const { hrCompany } = await import('../src/config/db/hr-core-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { hrLeavePolicy, hrLeaveBalance, hrLeaveManagedRequest, hrLeaveSegment } =
  await import('../src/config/db/hr-leave-management-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { operationsCommand } = await import('../src/modules/hr/operations');
const { leaveCommand } = await import('../src/modules/hr/leave');
const {
  assertLeaveAttendanceClear,
  leaveAttendanceApprovalGuard,
  leaveSegmentsApprovalGuard,
} = await import('../src/modules/hr/leave-attendance');
const { localizeHrError } = await import('../src/server/hr/error-localization');
const { hrDictionary, hrTextKey } =
  await import('../src/server/hr/localized-text');
after(async () => {
  await disposeD1?.();
  await cleanupHrTest(directory, useD1 ? undefined : db());
});

async function fixture() {
  const owner = randomUUID(),
    worker = randomUUID(),
    email = `${worker}@example.test`;
  await db()
    .insert(user)
    .values([
      { id: owner, name: 'Synthetic HR', email: `${owner}@example.test` },
      { id: worker, name: 'Synthetic employee', email },
    ]);
  const company = await createCompany(owner, {
    name: 'Synthetic conflict company',
  });
  const admin = await getContext(owner, company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic employee',
    status: 'active',
  });
  await coreCommand(admin, 'member.save', {
    email,
    role: 'employee',
    personId: person.id,
  });
  const employee = await getContext(worker, company.id);
  const site = await coreCommand(admin, 'site.save', {
    name: 'Synthetic site',
  });
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    startOn: '2030-01-01',
  });
  return { admin, employee, company, person, site };
}
const read = async (table: any, id: string) =>
  (await db().select().from(table).where(eq(table.id, id)))[0];
async function leave(
  f: Awaited<ReturnType<typeof fixture>>,
  date = '2035-02-02',
  endOn = date
) {
  return leaveCommand(f.employee, 'submit', {
    leaveType: 'annual',
    startOn: date,
    endOn,
    reason: 'Synthetic leave',
    idempotencyKey: randomUUID(),
  });
}
async function time(
  f: Awaited<ReturnType<typeof fixture>>,
  startTime: string | null = '09:00',
  endTime: string | null = '17:00',
  minutes = 480,
  date = '2035-02-02'
) {
  const row = await operationsCommand(f.admin, 'time.save', {
    personId: f.person.id,
    siteId: f.site.id,
    date,
    startTime,
    endTime,
    normalMinutes: minutes,
    otMinutes: 0,
  });
  await operationsCommand(f.admin, 'time.submit', { id: row.id, version: 1 });
  return row;
}
const approveLeave = (f: Awaited<ReturnType<typeof fixture>>, id: string) =>
  leaveCommand(f.admin, 'review', {
    id,
    version: 1,
    decision: 'approved',
    reason: 'Synthetic review',
  });
const approveTime = (f: Awaited<ReturnType<typeof fixture>>, id: string) =>
  operationsCommand(f.admin, 'time.approve', { id, version: 2 });

test('legacy whole-day leave blocks attendance approval while preserving the submitted source', async () => {
  const f = await fixture(),
    l = await leave(f),
    t = await time(f);
  await approveLeave(f, l.id);
  await assert.rejects(approveTime(f, t.id), /Approved leave overlaps/);
  assert.equal((await read(hrTimesheet, t.id)).status, 'submitted');
  assert.equal((await read(hrTimesheet, t.id)).version, 2);
});
test('approved attendance blocks leave until the conflicting entry is explicitly voided', async () => {
  const f = await fixture(),
    l = await leave(f),
    t = await time(f);
  await approveTime(f, t.id);
  await assert.rejects(approveLeave(f, l.id), /Approved attendance overlaps/);
  assert.equal((await read(hrLeaveRequest, l.id)).status, 'pending');
  await operationsCommand(f.admin, 'time.void', {
    id: t.id,
    version: 3,
    reason: 'Correct conflict before approval',
  });
  await approveLeave(f, l.id);
  assert.equal((await read(hrLeaveRequest, l.id)).status, 'approved');
});
test('racing leave and attendance approvals cannot both commit', async () => {
  const f = await fixture(),
    l = await leave(f),
    t = await time(f);
  const results = await Promise.allSettled([
    approveLeave(f, l.id),
    approveTime(f, t.id),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const count =
    Number((await read(hrLeaveRequest, l.id)).status === 'approved') +
    Number((await read(hrTimesheet, t.id)).status === 'approved');
  assert.equal(count, 1);
});

/** Direct synthetic rows isolate segment matching from policy/accrual/workflow
 * tests. Approval still uses the production atomic guard; full management
 * command flows are covered by the leave-management suite.
 */
async function segmentFixture(startMinute: number, endMinute: number) {
  const f = await fixture(),
    l = await leave(f),
    policyId = randomUUID(),
    policyKey = randomUUID(),
    balanceId = randomUUID();
  await db().insert(hrLeavePolicy).values({
    id: policyId,
    companyId: f.company.id,
    key: policyKey,
    revision: 1,
    status: 'published',
    isCurrent: true,
    definitionJson: '{}',
    code: 'synthetic',
    createdBy: f.admin.userId,
    createdAt: 1,
    updatedAt: 1,
  });
  await db().insert(hrLeaveBalance).values({
    id: balanceId,
    companyId: f.company.id,
    personId: f.person.id,
    policyKey,
    year: 2035,
    grantedMinutes: 10000,
    updatedAt: 1,
  });
  await db()
    .insert(hrLeaveManagedRequest)
    .values({
      requestId: l.id,
      companyId: f.company.id,
      policyId,
      policyKey,
      policyName: 'Synthetic policy',
      balanceId,
      currentStep: 0,
      stepCount: 1,
      durationMinutes: endMinute - startMinute,
      unit: 'hours',
      year: 2035,
      snapshotJson: '{}',
    });
  await db()
    .insert(hrLeaveSegment)
    .values({
      id: randomUUID(),
      companyId: f.company.id,
      requestId: l.id,
      date: '2035-02-02',
      startMinute,
      endMinute,
      chargeMinutes: endMinute - startMinute,
    });
  return { ...f, leaveId: l.id };
}
async function approveSegment(f: Awaited<ReturnType<typeof segmentFixture>>) {
  await assertLeaveAttendanceClear(f.admin, f.leaveId);
  await atomic((q) => [
    leaveSegmentsApprovalGuard(f.admin, f.leaveId),
    leaveAttendanceApprovalGuard(f.admin, f.leaveId),
    q
      .update(hrLeaveRequest)
      .set({ status: 'approved' })
      .where(eq(hrLeaveRequest.id, f.leaveId)),
  ]);
}
test('hour and half-day leave use real segments; exact adjacent intervals are allowed', async () => {
  const f = await segmentFixture(540, 720);
  const t = await time(f, '12:00', '17:00', 300);
  await approveTime(f, t.id);
  await approveSegment(f);
  assert.equal((await read(hrLeaveRequest, f.leaveId)).status, 'approved');
});
test('minute overlap and unknown positive attendance intervals block managed leave', async () => {
  for (const unknown of [false, true]) {
    const f = await segmentFixture(540, 720);
    const t = unknown
      ? await time(f, null, null, 60)
      : await time(f, '11:59', '12:59', 60);
    await approveTime(f, t.id);
    await assert.rejects(approveSegment(f), /Approved attendance overlaps/);
  }
});
test('a managed request with missing segments conservatively blocks same-day attendance in both approval directions', async () => {
  const a = await segmentFixture(540, 720);
  await db()
    .delete(hrLeaveSegment)
    .where(eq(hrLeaveSegment.requestId, a.leaveId));
  const sameDay = await time(a, '13:00', '14:00', 60);
  await db()
    .update(hrLeaveRequest)
    .set({ status: 'approved' })
    .where(eq(hrLeaveRequest.id, a.leaveId));
  await assert.rejects(approveTime(a, sameDay.id), /Approved leave overlaps/);
  assert.equal((await read(hrTimesheet, sameDay.id)).status, 'submitted');
  const nextDay = await time(a, '13:00', '14:00', 60, '2035-02-03');
  await approveTime(a, nextDay.id);

  const b = await segmentFixture(540, 720);
  await db()
    .delete(hrLeaveSegment)
    .where(eq(hrLeaveSegment.requestId, b.leaveId));
  const approvedTime = await time(b, '13:00', '14:00', 60);
  await approveTime(b, approvedTime.id);
  await assert.rejects(approveSegment(b), /Leave time segments are incomplete/);
  assert.equal((await read(hrLeaveRequest, b.leaveId)).status, 'pending');
});
test('managed segment-integrity errors are localized in all supported languages', () => {
  for (const error of [
    'Leave time segments are incomplete or inconsistent. Contact HR to review the request.',
    'Approved leave overlaps this attendance or its time segments need review. Contact HR before approving attendance.',
  ])
    for (const locale of [
      'en',
      'zh',
      'bn',
      'ms',
      'th',
      'hi',
      'ta',
      'my',
    ] as const) {
      const expected = hrDictionary(locale)[hrTextKey(error)];
      assert.ok(expected, locale);
      assert.equal(localizeHrError(new Error(error), locale), expected, locale);
    }
});
test('a separate payroll guard failure retains its own error when segments are valid', async () => {
  const f = await segmentFixture(540, 720);
  await assert.rejects(
    atomic(() => [
      leaveSegmentsApprovalGuard(f.admin, f.leaveId),
      guard({
        table: hrCompany,
        column: 'uen',
        where: eq(hrCompany.id, f.company.id),
        require: sql`0`,
        message: 'Synthetic payroll protection.',
      }),
    ]),
    /Synthetic payroll protection/
  );
});
test('segment loss after preflight blocks final approval atomically', async () => {
  const f = await segmentFixture(540, 720);
  await assertLeaveAttendanceClear(f.admin, f.leaveId);
  await db()
    .delete(hrLeaveSegment)
    .where(eq(hrLeaveSegment.requestId, f.leaveId));
  await assert.rejects(
    atomic((q) => [
      leaveSegmentsApprovalGuard(f.admin, f.leaveId),
      leaveAttendanceApprovalGuard(f.admin, f.leaveId),
      q
        .update(hrLeaveRequest)
        .set({ status: 'approved' })
        .where(eq(hrLeaveRequest.id, f.leaveId)),
    ]),
    /Leave time segments are incomplete/
  );
  assert.equal((await read(hrLeaveRequest, f.leaveId)).status, 'pending');
});
test('an invalid calendar date in a managed segment cannot be approved', async () => {
  const f = await segmentFixture(540, 720);
  await db()
    .update(hrLeaveSegment)
    .set({ date: '2035-02-30' })
    .where(eq(hrLeaveSegment.requestId, f.leaveId));
  await assert.rejects(approveSegment(f), /Leave time segments are incomplete/);
  assert.equal((await read(hrLeaveRequest, f.leaveId)).status, 'pending');
});
test('incomplete or inconsistent segment totals fail closed without blocking other dates', async () => {
  for (const corruption of ['missing-part', 'wrong-charge'] as const) {
    const f = await segmentFixture(540, 720);
    if (corruption === 'missing-part')
      await db()
        .update(hrLeaveManagedRequest)
        .set({ durationMinutes: 360 })
        .where(eq(hrLeaveManagedRequest.requestId, f.leaveId));
    else
      await db()
        .update(hrLeaveSegment)
        .set({ chargeMinutes: 1 })
        .where(eq(hrLeaveSegment.requestId, f.leaveId));
    const sameDay = await time(f, '13:00', '14:00', 60);
    await db()
      .update(hrLeaveRequest)
      .set({ status: 'approved' })
      .where(eq(hrLeaveRequest.id, f.leaveId));
    await assert.rejects(approveTime(f, sameDay.id), /Approved leave overlaps/);
    const nextDay = await time(f, '13:00', '14:00', 60, '2035-02-03');
    await approveTime(f, nextDay.id);
  }
});
test('zero attendance and another tenant do not consume a leave interval', async () => {
  const f = await fixture(),
    other = await fixture(),
    l = await leave(f);
  const empty = await time(f, null, null, 0),
    foreign = await time(other);
  await approveTime(f, empty.id);
  await approveTime(other, foreign.id);
  // Re-point the foreign row at this tenant's person so only company scoping,
  // not the person join, can keep it out of the conflict check.
  await db()
    .update(hrTimesheet)
    .set({ personId: f.person.id })
    .where(eq(hrTimesheet.id, foreign.id));
  await approveLeave(f, l.id);
  assert.equal((await read(hrLeaveRequest, l.id)).status, 'approved');
});
test('another tenant approved leave for the same person id does not block attendance', async () => {
  const f = await fixture(),
    other = await fixture(),
    foreign = await leave(other);
  await approveLeave(other, foreign.id);
  await db()
    .update(hrLeaveRequest)
    .set({ personId: f.person.id })
    .where(eq(hrLeaveRequest.id, foreign.id));
  const t = await time(f);
  await approveTime(f, t.id);
  assert.equal((await read(hrTimesheet, t.id)).status, 'approved');
});

test('attendance protection handles cross-midnight segments outside the business date', async () => {
  const f = await segmentFixture(1380, 1440);
  await db().insert(hrLeaveSegment).values({
    id: randomUUID(),
    companyId: f.company.id,
    requestId: f.leaveId,
    date: '2035-02-03',
    startMinute: 0,
    endMinute: 60,
    chargeMinutes: 60,
  });
  await db()
    .update(hrLeaveManagedRequest)
    .set({ durationMinutes: 120 })
    .where(eq(hrLeaveManagedRequest.requestId, f.leaveId));
  const conflicting = await time(f, '00:30', '01:00', 30, '2035-02-03');
  await db()
    .update(hrLeaveRequest)
    .set({ status: 'approved' })
    .where(eq(hrLeaveRequest.id, f.leaveId));
  await assert.rejects(
    approveTime(f, conflicting.id),
    /Approved leave overlaps/
  );
  const adjacent = await time(f, '01:00', '02:00', 60, '2035-02-03');
  await approveTime(f, adjacent.id);
});

test('corrupt or orphaned cross-midnight segments block their known next day, even outside their interval', async () => {
  for (const corruption of [
    'inconsistent-total',
    'missing-metadata',
  ] as const) {
    const f = await segmentFixture(1380, 1440);
    await db().insert(hrLeaveSegment).values({
      id: randomUUID(),
      companyId: f.company.id,
      requestId: f.leaveId,
      date: '2035-02-03',
      startMinute: 0,
      endMinute: 60,
      chargeMinutes: 60,
    });
    if (corruption === 'inconsistent-total') {
      // The real intervals add up to 120 minutes, but the frozen total is 180.
      await db()
        .update(hrLeaveManagedRequest)
        .set({ durationMinutes: 180 })
        .where(eq(hrLeaveManagedRequest.requestId, f.leaveId));
    } else {
      await db()
        .delete(hrLeaveManagedRequest)
        .where(eq(hrLeaveManagedRequest.requestId, f.leaveId));
    }
    const sameKnownDate = await time(f, '13:00', '14:00', 60, '2035-02-03');
    await db()
      .update(hrLeaveRequest)
      .set({ status: 'approved' })
      .where(eq(hrLeaveRequest.id, f.leaveId));
    await assert.rejects(
      approveTime(f, sameKnownDate.id),
      /Approved leave overlaps/
    );
    assert.equal(
      (await read(hrTimesheet, sameKnownDate.id)).status,
      'submitted'
    );
    const unrelatedDate = await time(f, '13:00', '14:00', 60, '2035-02-04');
    await approveTime(f, unrelatedDate.id);
  }
});

test('future same-day split segments allow their gap but corrupted overlaps fail closed', async () => {
  // Isolated fixture only: the production unique index remains in place.
  await db().run(sql.raw('DROP INDEX hr_leave_segment_request_date'));
  const inserted: string[] = [];
  try {
    const a = await segmentFixture(540, 600);
    const addSegment = async (
      f: Awaited<ReturnType<typeof segmentFixture>>,
      startMinute: number,
      endMinute: number
    ) => {
      const id = randomUUID();
      inserted.push(id);
      await db()
        .insert(hrLeaveSegment)
        .values({
          id,
          companyId: f.company.id,
          requestId: f.leaveId,
          date: '2035-02-02',
          startMinute,
          endMinute,
          chargeMinutes: endMinute - startMinute,
        });
    };
    await addSegment(a, 660, 720);
    await db()
      .update(hrLeaveManagedRequest)
      .set({ durationMinutes: 120 })
      .where(eq(hrLeaveManagedRequest.requestId, a.leaveId));
    const conflict = await time(a, '11:00', '11:30', 30);
    await db()
      .update(hrLeaveRequest)
      .set({ status: 'approved' })
      .where(eq(hrLeaveRequest.id, a.leaveId));
    const gap = await time(a, '10:00', '11:00', 60);
    await approveTime(a, gap.id);
    await assert.rejects(
      approveTime(a, conflict.id),
      /Approved leave overlaps/
    );

    const b = await segmentFixture(540, 660);
    await addSegment(b, 600, 720);
    await db()
      .update(hrLeaveManagedRequest)
      .set({ durationMinutes: 240 })
      .where(eq(hrLeaveManagedRequest.requestId, b.leaveId));
    const outside = await time(b, '13:00', '14:00', 60);
    await db()
      .update(hrLeaveRequest)
      .set({ status: 'approved' })
      .where(eq(hrLeaveRequest.id, b.leaveId));
    await assert.rejects(approveTime(b, outside.id), /Approved leave overlaps/);
  } finally {
    for (const id of inserted)
      await db().delete(hrLeaveSegment).where(eq(hrLeaveSegment.id, id));
    await db().run(
      sql.raw(
        'CREATE UNIQUE INDEX hr_leave_segment_request_date ON hr_leave_segment(request_id, date)'
      )
    );
  }
});

test('an already approved leave blocks a new timesheet submission with 409', async () => {
  const f = await fixture();
  const l = await leave(f);
  await approveLeave(f, l.id);
  await assert.rejects(time(f), {
    status: 409,
    message: /Approved leave overlaps/,
  });
});

test('leave approved after submit preflight rolls back the entire time submission', async () => {
  const f = await fixture();
  const l = await leave(f, '2035-02-02', '2035-02-03');
  const row = await operationsCommand(f.admin, 'time.save', {
    personId: f.person.id,
    siteId: f.site.id,
    date: '2035-02-03',
    normalMinutes: 480,
    otMinutes: 0,
  });
  const { prepareTimeSubmit } =
    await import('../src/modules/hr/operations/time-plan');
  const plan = await prepareTimeSubmit(f.admin, { id: row.id, version: 1 });
  await approveLeave(f, l.id);
  await assert.rejects(atomic(plan.build), /Approved leave overlaps/);
  const draft = await read(hrTimesheet, row.id);
  assert.equal(draft.status, 'draft');
  assert.equal(draft.version, 1);
});

test('approved annual leave excludes previously submitted hours from payroll and allows safe receipt replay', async () => {
  const f = await fixture();
  const l = await leave(f);
  const row = await operationsCommand(f.admin, 'time.save', {
    personId: f.person.id,
    siteId: f.site.id,
    date: '2035-02-02',
    normalMinutes: 480,
    otMinutes: 0,
  });
  const input = { id: row.id, version: 1, idempotencyKey: randomUUID() };
  await operationsCommand(f.admin, 'time.submit', input);
  await approveLeave(f, l.id);
  const { loadPayrollSourceData } =
    await import('../src/modules/hr/payroll-settlement/source-data');
  const base = await loadPayrollSourceData(f.admin, {
    personId: f.person.id,
    period: '2035-02',
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    absenceDays: [],
    manualLines: [],
    employeeNote: '',
    managementNote: '',
  });
  assert.equal(base.times.length, 0);
  await operationsCommand(f.admin, 'time.submit', input);
  assert.equal((await read(hrTimesheet, row.id)).version, 2);
  await assert.rejects(approveTime(f, row.id), /Approved leave overlaps/);
});
