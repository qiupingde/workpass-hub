import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-leave-conflicts-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-conflict-link-secret-not-live',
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
const useD1 = process.env.HR_CONFLICT_LINKS_D1 === '1';
const disposeD1 = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user, session } = await import('../src/config/db/schema');
const { hrMembership, hrAssignment } =
  await import('../src/config/db/hr-core-schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { createCompany, coreCommand, getContext } =
  await import('../src/modules/hr/core');
const { operationsCommand } = await import('../src/modules/hr/operations');
const { leaveCommand, getLeaveRequests } =
  await import('../src/modules/hr/leave');
const { mobileTimesheets } = await import('../src/modules/hr/mobile');
const { leaveManagementCommand } =
  await import('../src/modules/hr/leave-management');
const { leaveAttendanceConflicts: conflicts } =
  await import('../src/modules/hr/leave-management/conflicts');
const { assertLeaveAttendanceClear, assertTimeLeaveClear } =
  await import('../src/modules/hr/leave-attendance');
after(async () => {
  await disposeD1?.();
  await cleanupHrTest(directory, useD1 ? undefined : db());
});

async function fixture(managed = false, financeApprover = false) {
  const ids = {
    owner: randomUUID(),
    worker: randomUUID(),
    delegate: randomUUID(),
    finance: randomUUID(),
    foreman: randomUUID(),
    caseworker: randomUUID(),
  };
  await db()
    .insert(user)
    .values(
      Object.entries(ids).map(([name, id]) => ({
        id,
        name,
        email: `${id}@example.test`,
      }))
    );
  const company = await createCompany(ids.owner, {
      name: 'Synthetic conflict link company',
    }),
    admin = await getContext(ids.owner, company.id);
  const person = await coreCommand(admin, 'person.save', {
      fullName: 'Synthetic applicant',
      status: 'active',
    }),
    other = await coreCommand(admin, 'person.save', {
      fullName: 'Synthetic employee reviewer',
      status: 'active',
    });
  for (const [kind, role, personId] of [
    ['worker', 'employee', person.id],
    ['delegate', 'employee', other.id],
    ['finance', 'finance', null],
    ['foreman', 'foreman', null],
    ['caseworker', 'caseworker', null],
  ] as const)
    await coreCommand(admin, 'member.save', {
      email: `${ids[kind]}@example.test`,
      role,
      personId,
    });
  const worker = await getContext(ids.worker, company.id),
    delegate = await getContext(ids.delegate, company.id),
    finance = await getContext(ids.finance, company.id),
    foreman = await getContext(ids.foreman, company.id),
    caseworker = await getContext(ids.caseworker, company.id);
  const site = await coreCommand(admin, 'site.save', { name: 'Visible site' }),
    otherSite = await coreCommand(admin, 'site.save', {
      name: 'Restricted site',
    });
  const assignment = await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    foremanUserId: ids.foreman,
    startOn: '2020-01-01',
  });
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: otherSite.id,
    startOn: '2020-01-01',
  });
  let policyId: string | undefined;
  if (managed) {
    const workflow = await leaveManagementCommand(admin, 'workflow.save', {
      definition: {
        name: 'Explicit reviewers',
        routes: [
          {
            name: 'Default',
            leaveTypes: [],
            steps: [
              {
                name: 'Review',
                mode: 'any',
                approvers: {
                  kind: 'users',
                  userIds: [
                    ids.delegate,
                    ids.caseworker,
                    ...(financeApprover ? [ids.finance] : []),
                  ],
                },
              },
            ],
          },
        ],
      },
      idempotencyKey: randomUUID(),
    });
    await leaveManagementCommand(admin, 'workflow.publish', {
      id: workflow.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    const policy = await leaveManagementCommand(admin, 'policy.save', {
      definition: {
        code: 'SICK',
        name: 'Sensitive medical policy',
        leaveType: 'sick',
        dailyMinutes: 480,
        dayStartTime: '09:00',
        workWeek: [1, 2, 3, 4, 5, 6, 7],
        entitlementMode: 'manual',
        annualGrantMinutes: 0,
        monthlyAccrualMinutes: 0,
        allowNegative: true,
        allowedUnits: ['day', 'half_day', 'hours'],
      },
      idempotencyKey: randomUUID(),
    });
    await leaveManagementCommand(admin, 'policy.publish', {
      id: policy.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    policyId = policy.id;
  }
  return {
    ids,
    company,
    admin,
    worker,
    delegate,
    finance,
    foreman,
    caseworker,
    person,
    other,
    site,
    otherSite,
    assignment,
    policyId,
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const read = async (table: any, id: string) =>
  (await db().select().from(table).where(eq(table.id, id)))[0];
async function leave(
  f: Fixture,
  date = '2035-02-02',
  endOn = date,
  extra = {}
) {
  return leaveCommand(f.worker, 'submit', {
    leaveType: f.policyId ? 'sick' : 'annual',
    ...(f.policyId ? { policyId: f.policyId } : {}),
    startOn: date,
    endOn,
    reason: 'Secret health and family details',
    idempotencyKey: randomUUID(),
    ...extra,
  });
}
async function time(
  f: Fixture,
  date = '2035-02-02',
  options: {
    startTime?: string | null;
    endTime?: string | null;
    normalMinutes?: number;
    otMinutes?: number;
    siteId?: string;
    approve?: boolean;
  } = {}
) {
  const value = await operationsCommand(f.admin, 'time.save', {
    personId: f.person.id,
    siteId: options.siteId ?? f.site.id,
    date,
    startTime: options.startTime === undefined ? '09:00' : options.startTime,
    endTime: options.endTime === undefined ? '17:00' : options.endTime,
    normalMinutes: options.normalMinutes ?? 480,
    otMinutes: options.otMinutes ?? 0,
    remark: 'Private attendance remark',
  });
  await operationsCommand(f.admin, 'time.submit', { id: value.id, version: 1 });
  if (options.approve)
    await operationsCommand(f.admin, 'time.approve', {
      id: value.id,
      version: 2,
    });
  return value;
}
const view = (
  f: Fixture,
  sourceType: 'leave' | 'timesheet',
  sourceId: string,
  ctx = f.worker,
  extra = {}
) => conflicts(ctx, { sourceType, sourceId, ...extra });
async function approveLeave(f: Fixture, id: string) {
  await leaveCommand(f.policyId ? f.delegate : f.admin, 'review', {
    id,
    version: 1,
    decision: 'approved',
    reason: 'Private reviewer reason',
  });
}

test('authorized own source reuses approval predicate and returns exact conflict links without private fields', async () => {
  const f = await fixture(),
    t = await time(f, undefined, { approve: true }),
    l = await leave(f);
  const result = await view(f, 'leave', l.id);
  assert.equal(result.total, 1);
  assert.equal(result.source.id, l.id);
  assert.equal(result.source.canOpenRecord, true);
  assert.equal(result.source.detailScope, 'mine');
  assert.equal(result.items[0].id, t.id);
  assert.equal(result.items[0].normalMinutes, 480);
  assert.equal(result.items[0].canOpenRecord, true);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('Secret health'), false);
  assert.equal(serialized.includes('Private attendance'), false);
  assert.equal(serialized.includes('reason'), false);
  assert.equal(serialized.includes('balance'), false);
  await assert.rejects(
    () => assertLeaveAttendanceClear(f.admin, l.id),
    /overlaps/
  );
  assert.equal(
    (await mobileTimesheets(f.worker, { id: t.id })).items[0].id,
    t.id
  );
});

test('an explicit employee or caseworker leave approver only receives a narrow unreadable time target', async () => {
  const f = await fixture(true),
    t = await time(f, undefined, { approve: true }),
    l = await leave(f);
  for (const ctx of [f.delegate, f.caseworker]) {
    const result = await view(f, 'leave', l.id, ctx);
    assert.equal(result.total, 1);
    assert.equal(result.source.detailScope, 'review');
    assert.equal(result.items[0].canOpenRecord, false);
    for (const field of [
      'normalMinutes',
      'otMinutes',
      'siteId',
      'siteName',
      'remark',
      'reviewReason',
    ])
      assert.equal(field in result.items[0], false);
    await assert.rejects(() => view(f, 'timesheet', t.id, ctx), /not found/);
  }
  assert.equal((await mobileTimesheets(f.delegate, { id: t.id })).total, 0);
  await assert.rejects(
    () => mobileTimesheets(f.caseworker, { id: t.id }),
    /Permission/
  );
  const detail = await getLeaveRequests(f.delegate, {
    scope: 'review',
    id: l.id,
  });
  assert.equal(detail.items[0].id, l.id);
});

test('finance cannot infer a medical category or the rest of a long leave period from a readable time source', async () => {
  const f = await fixture(true),
    l = await leave(f, '2035-02-01', '2035-02-20');
  const t = await time(f, '2035-02-10');
  await approveLeave(f, l.id);
  const result = await view(f, 'timesheet', t.id, f.finance);
  assert.equal(result.total, 1);
  const item = result.items[0];
  assert.equal(item.id, l.id);
  assert.equal(item.canOpenRecord, false);
  assert.equal(item.startOn, '2035-02-10');
  assert.equal(item.endOn, '2035-02-10');
  assert.deepEqual(item.intervals, [
    { date: '2035-02-10', startMinute: 540, endMinute: 1020 },
  ]);
  for (const field of [
    'leaveType',
    'policyName',
    'durationMinutes',
    'unit',
    'detailScope',
    'reason',
    'reviewReason',
  ])
    assert.equal(field in item, false);
  assert.equal(
    JSON.stringify(result).includes('Sensitive medical policy'),
    false
  );
  await assert.rejects(() => view(f, 'leave', l.id, f.finance), /not found/);
  await assert.rejects(
    () => getLeaveRequests(f.finance, { scope: 'review', id: l.id }),
    /cannot review/
  );
});

test('a finance member explicitly assigned to this leave retains existing time rights without gaining unrelated leave rights', async () => {
  const f = await fixture(true, true),
    t = await time(f, undefined, { approve: true }),
    l = await leave(f);
  const result = await view(f, 'leave', l.id, f.finance);
  assert.equal(result.source.detailScope, 'review');
  assert.equal(result.items[0].canOpenRecord, true);
  const detail = (await mobileTimesheets(f.finance, { id: t.id })).items[0];
  assert.equal(detail.canVoid, false);
  assert.equal(detail.canApprove, false);
  const other = await fixture();
  const unrelated = await leave(other);
  await assert.rejects(
    () => view(f, 'leave', unrelated.id, f.finance),
    /not found/
  );
});

test('source authorization rejects other companies, unassigned leave, stale memberships and changed employee bindings', async () => {
  const f = await fixture(true),
    other = await fixture(),
    l = await leave(f),
    t = await time(f, undefined, { approve: true }),
    foreign = await leave(other);
  await assert.rejects(() => view(f, 'leave', foreign.id), /not found/);
  await assert.rejects(
    () => view(f, 'timesheet', t.id, f.delegate),
    /not found/
  );
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, f.delegate.membershipId));
  await assert.rejects(
    () => view(f, 'leave', l.id, f.delegate),
    /Membership changed/
  );
  await db()
    .update(hrMembership)
    .set({ active: true, personId: null })
    .where(eq(hrMembership.id, f.delegate.membershipId));
  await db()
    .update(hrMembership)
    .set({ personId: f.other.id })
    .where(eq(hrMembership.id, f.worker.membershipId));
  await assert.rejects(() => view(f, 'leave', l.id), /Membership changed/);
  const rebound = await getContext(f.worker.userId, f.company.id);
  await assert.rejects(() => view(f, 'leave', l.id, rebound), /not found/);
});

test('foreman source and target visibility obey full dated leave scope and exact site/date time scope', async () => {
  const f = await fixture(),
    t = await time(f, undefined, { siteId: f.otherSite.id, approve: true }),
    l = await leave(f);
  const result = await view(f, 'leave', l.id, f.foreman);
  assert.equal(result.total, 1);
  assert.equal(result.items[0].canOpenRecord, false);
  assert.equal((await mobileTimesheets(f.foreman, { id: t.id })).total, 0);
  await assert.rejects(
    () => view(f, 'timesheet', t.id, f.foreman),
    /not found/
  );
  await db()
    .update(hrAssignment)
    .set({ endOn: '2035-02-01' })
    .where(eq(hrAssignment.id, f.assignment.id));
  await assert.rejects(() => view(f, 'leave', l.id, f.foreman), /not found/);
  assert.equal(
    (await getLeaveRequests(f.foreman, { scope: 'review', id: l.id })).total,
    0
  );
});

test('half-open segments exclude adjacent time and include overlapping or unknown positive work in both directions', async () => {
  const f = await fixture(true),
    morning = await leave(f, undefined, undefined, {
      unit: 'half_day',
      halfDay: 'am',
    });
  const adjacent = await time(f, undefined, {
    startTime: '13:00',
    endTime: '17:00',
    normalMinutes: 240,
    approve: true,
  });
  assert.equal((await view(f, 'leave', morning.id)).total, 0);
  await assertLeaveAttendanceClear(f.admin, morning.id);
  await approveLeave(f, morning.id);
  assert.equal((await view(f, 'timesheet', adjacent.id)).total, 0);
  const overlap = await time(f, '2035-02-03', {
      startTime: null,
      endTime: null,
      normalMinutes: 60,
      approve: true,
    }),
    half = await leave(f, '2035-02-03', undefined, {
      unit: 'half_day',
      halfDay: 'pm',
    });
  assert.equal((await view(f, 'leave', half.id)).items[0].id, overlap.id);
  const hour = await leave(f, '2035-02-04', undefined, {
    unit: 'hours',
    startTime: '12:00',
    endTime: '13:00',
  });
  const unknown = await time(f, '2035-02-04', {
    startTime: null,
    endTime: null,
    normalMinutes: 1,
  });
  await approveLeave(f, hour.id);
  assert.equal((await view(f, 'timesheet', unknown.id)).total, 1);
  const stored = await read(hrTimesheet, unknown.id);
  await assert.rejects(() => assertTimeLeaveClear(f.admin, stored), /overlaps/);
});

test('zero-minute entries do not conflict and legacy leave uses the full calendar date', async () => {
  const f = await fixture(),
    zero = await time(f, undefined, {
      startTime: null,
      endTime: null,
      normalMinutes: 0,
      approve: true,
    }),
    l = await leave(f);
  assert.equal((await view(f, 'leave', l.id)).total, 0);
  await approveLeave(f, l.id);
  assert.equal((await view(f, 'timesheet', zero.id)).total, 0);
  const positive = await time(f, '2035-02-03', {
      startTime: '23:00',
      endTime: '24:00',
      normalMinutes: 0,
      otMinutes: 60,
      approve: true,
    }),
    legacy = await leave(f, '2035-02-03');
  const result = await view(f, 'leave', legacy.id);
  assert.equal(result.items[0].id, positive.id);
  assert.equal(result.items[0].otMinutes, 60);
  assert.deepEqual(result.source.intervals, [
    { date: '2035-02-03', startMinute: null, endMinute: null },
  ]);
});

test('pagination reaches every related record and exact-id endpoints bypass implicit month or first-page scans', async () => {
  const f = await fixture(),
    ids: string[] = [];
  for (let day = 1; day <= 23; day++) {
    const date = `2035-03-${String(day).padStart(2, '0')}`;
    ids.push((await time(f, date, { approve: true })).id);
  }
  const l = await leave(f, '2035-03-01', '2035-03-23');
  const first = await view(f, 'leave', l.id, f.worker),
    second = await view(f, 'leave', l.id, f.worker, { page: 2 });
  assert.equal(first.total, 23);
  assert.equal(first.pages, 2);
  assert.equal(first.items.length, 20);
  assert.equal(second.items.length, 3);
  assert.equal(
    new Set([...first.items, ...second.items].map((i) => i.id)).size,
    23
  );
  assert.equal(
    first.items.some((i) => i.id === ids[0]),
    false
  );
  assert.equal(
    (await mobileTimesheets(f.worker, { id: ids[0], pageSize: '1' })).items[0]
      .id,
    ids[0]
  );
  assert.equal(
    (await mobileTimesheets(f.worker, { id: ids[0], month: '2035-04' })).total,
    0
  );
  assert.equal(
    (await getLeaveRequests(f.worker, { id: l.id, pageSize: 1 })).items[0].id,
    l.id
  );
  assert.equal(
    (await getLeaveRequests(f.worker, { id: randomUUID() })).total,
    0
  );
  assert.equal(
    (await view(f, 'leave', l.id, f.worker, { page: 9 })).items.length,
    0
  );
  await assert.rejects(() =>
    view(f, 'leave', l.id, f.worker, { pageSize: 51 })
  );
});

test('time action flags mirror existing command permission, state and assignment checks; void then refresh removes conflict', async () => {
  const f = await fixture(),
    t = await time(f, undefined, { approve: true }),
    l = await leave(f);
  const admin = (await mobileTimesheets(f.admin, { id: t.id })).items[0],
    worker = (await mobileTimesheets(f.worker, { id: t.id })).items[0],
    foreman = (await mobileTimesheets(f.foreman, { id: t.id })).items[0];
  assert.equal(admin.canVoid, true);
  assert.equal(admin.canEdit, false);
  assert.equal(worker.canVoid, false);
  assert.equal(foreman.canVoid, false);
  await assert.rejects(
    () =>
      operationsCommand(f.foreman, 'time.void', {
        id: t.id,
        version: 3,
        reason: 'Not authorized',
      }),
    /Permission/
  );
  await operationsCommand(f.admin, 'time.void', {
    id: t.id,
    version: 3,
    reason: 'Correct approved attendance',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await view(f, 'leave', l.id)).total, 0);
  const pending = await time(f, '2035-02-03');
  assert.equal(
    (await mobileTimesheets(f.admin, { id: pending.id })).items[0].canApprove,
    true
  );
  await db()
    .update(hrAssignment)
    .set({ endOn: '2035-02-01' })
    .where(eq(hrAssignment.id, f.assignment.id));
  const out = (await mobileTimesheets(f.admin, { id: pending.id })).items[0];
  assert.equal(out.canApprove, false);
  assert.equal(out.canVoid, false);
  await assert.rejects(
    () =>
      operationsCommand(f.admin, 'time.void', {
        id: pending.id,
        version: 2,
        reason: 'Scope lost',
      }),
    /assignment/
  );
});

test('target approval and source revision changes are visible on a fresh query, without cached conflict rows', async () => {
  const f = await fixture(true),
    l = await leave(f),
    t = await time(f);
  assert.equal((await view(f, 'timesheet', t.id, f.finance)).total, 0);
  await approveLeave(f, l.id);
  assert.equal((await view(f, 'timesheet', t.id, f.finance)).total, 1);
  assert.equal(
    (await view(f, 'timesheet', t.id, f.finance)).items[0].version,
    2
  );
  await operationsCommand(f.admin, 'time.reject', {
    id: t.id,
    version: 2,
    reason: 'Correct conflicting attendance before resubmission',
  });
  const refreshed = await view(f, 'timesheet', t.id, f.finance);
  assert.equal(refreshed.source.version, 3);
  assert.equal(refreshed.source.status, 'rejected');
  assert.equal(refreshed.total, 1);
});

test('HTTP conflict and exact-id reads require real sessions and preserve private responses', async () => {
  const f = await fixture(true),
    l = await leave(f);
  const t = await time(f);
  await approveLeave(f, l.id);
  const { GET } = await import('../src/routes/api/hr/leave-management');
  const { Route: timeRoute } =
    await import('../src/routes/api/hr/mobile/timesheets');
  const { Route: leaveRoute } =
    await import('../src/routes/api/hr/mobile/leave');
  const { getAuth } = await import('../src/core/auth');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.finance.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  const url = `http://localhost:3000/api/hr/leave-management?view=conflicts&companyId=${f.company.id}&sourceType=timesheet&sourceId=${t.id}`;
  assert.equal((await GET({ request: new Request(url) })).status, 401);
  const response = await GET({
    request: new Request(url, { headers: { cookie } }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const body = await response.json();
  assert.equal(body.data.items[0].canOpenRecord, false);
  assert.equal(body.data.items[0].leaveType, undefined);
  const transient = randomUUID();
  await db()
    .insert(session)
    .values({
      id: transient,
      token: transient,
      userId: f.finance.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const transientSignature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(transient)
    .digest('base64');
  const transientCookie = `${cookieName}=${encodeURIComponent(`${transient}.${transientSignature}`)}`;
  const q = db(),
    originalBatch = q.batch;
  let revoked = false;
  q.batch = async function (statements: any[]) {
    if (!revoked) {
      revoked = true;
      await q.delete(session).where(eq(session.id, transient));
    }
    return originalBatch.call(q, statements);
  };
  try {
    const stale = await GET({
      request: new Request(url, { headers: { cookie: transientCookie } }),
    });
    assert.equal(revoked, true);
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).data, undefined);
  } finally {
    q.batch = originalBatch;
  }
  const detail = await (timeRoute.options as any).server.handlers.GET({
    request: new Request(
      `http://localhost:3000/api/hr/mobile/timesheets?companyId=${f.company.id}&id=${t.id}`,
      { headers: { cookie } }
    ),
  });
  assert.equal((await detail.json()).data.items[0].id, t.id);
  const forbidden = await (leaveRoute.options as any).server.handlers.GET({
    request: new Request(
      `http://localhost:3000/api/hr/mobile/leave?companyId=${f.company.id}&scope=review&id=${l.id}`,
      { headers: { cookie } }
    ),
  });
  assert.equal(forbidden.status, 403);
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, f.finance.membershipId));
  assert.equal(
    (await GET({ request: new Request(url, { headers: { cookie } }) })).status,
    403
  );
});
