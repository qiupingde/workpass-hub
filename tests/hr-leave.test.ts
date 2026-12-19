import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-leave-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-leave-test-secret',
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
const useD1 = process.env.HR_LEAVE_D1 === '1';
let disposeD1: (() => Promise<void>) | undefined;
if (useD1) {
  const { useLocalD1 } = await import('./helpers/local-d1');
  disposeD1 = await useLocalD1(dir, process.env.DATABASE_URL!);
}
const { db } = await import('../src/core/db');
const { user, session } = await import('../src/config/db/schema');
const { hrMembership, hrTimeline, hrAuditLog, hrAssignment } =
  await import('../src/config/db/hr-core-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { hrTimesheet, hrPayroll, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { coreCommand, createCompany, getContext } =
  await import('../src/modules/hr/core');
const { leaveCommand, getLeaveRequests } =
  await import('../src/modules/hr/leave');
for (const id of [
  'owner',
  'other',
  'employee',
  'employee2',
  'foreman',
  'hr',
  'finance',
  'unbound',
])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const company = await createCompany('owner', { name: 'Leave A' });
const foreignCompany = await createCompany('other', { name: 'Leave B' });
const admin = await getContext('owner', company.id),
  other = await getContext('other', foreignCompany.id);
const employeePerson = await coreCommand(admin, 'person.save', {
  fullName: 'Applicant',
});
const secondPerson = await coreCommand(admin, 'person.save', {
  fullName: 'Second applicant',
});
const foremanPerson = await coreCommand(admin, 'person.save', {
  fullName: 'Foreman applicant',
});
for (const [id, role, personId] of [
  ['employee', 'employee', employeePerson.id],
  ['employee2', 'employee', secondPerson.id],
  ['foreman', 'foreman', foremanPerson.id],
  ['hr', 'hr', null],
  ['finance', 'finance', null],
  ['unbound', 'hr', null],
] as const)
  await coreCommand(admin, 'member.save', {
    email: `${id}@example.test`,
    role,
    personId,
  });
const employee = await getContext('employee', company.id),
  second = await getContext('employee2', company.id);
const foreman = await getContext('foreman', company.id),
  hr = await getContext('hr', company.id),
  finance = await getContext('finance', company.id);
const site = await coreCommand(admin, 'site.save', {
  name: 'Foreman site',
  foremanUserId: foreman.userId,
});
const assignment = async (
  personId: string,
  startOn: string,
  endOn: string | null
) =>
  coreCommand(admin, 'assignment.save', {
    personId,
    siteId: site.id,
    foremanUserId: foreman.userId,
    startOn,
    endOn,
  });
await assignment(employee.personId!, '2030-01-01', '2030-01-10');
await assignment(employee.personId!, '2030-01-12', '2030-12-31');
await assignment(foreman.personId!, '2030-01-01', '2030-12-31');
after(async () => {
  await disposeD1?.();
  await cleanupHrTest(dir, useD1 ? undefined : db());
});
const request = (startOn: string, endOn = startOn) => ({
  leaveType: 'annual',
  startOn,
  endOn,
  reason: 'Family appointment',
  idempotencyKey: randomUUID(),
});
const read = async (id: string) =>
  (
    await db().select().from(hrLeaveRequest).where(eq(hrLeaveRequest.id, id))
  )[0];
async function updateMember(
  email: string,
  role: string,
  personId: string | null
) {
  const accountId = email.split('@')[0];
  const [current] = await db()
    .select()
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.companyId, company.id),
        eq(hrMembership.userId, accountId)
      )
    );
  return coreCommand(admin, 'member.save', {
    email,
    role,
    personId,
    version: current.version,
  });
}

test('submit binds the caller, paginates and handles concurrent retries with one audit', async () => {
  const data = request('2030-01-03', '2030-01-04');
  const [a, b] = await Promise.all([
    leaveCommand(employee, 'submit', data),
    leaveCommand(employee, 'submit', data),
  ]);
  assert.equal(a.id, b.id);
  assert.equal((await leaveCommand(employee, 'submit', data)).id, a.id);
  await assert.rejects(
    leaveCommand(employee, 'submit', { ...data, reason: 'Changed payload' }),
    /Idempotency/
  );
  await assert.rejects(
    leaveCommand(employee, 'submit', {
      ...request('2030-01-05'),
      personId: second.personId,
    })
  );
  await assert.rejects(
    leaveCommand(
      await getContext('unbound', company.id),
      'submit',
      request('2030-01-05')
    ),
    /not linked/
  );
  const list = await getLeaveRequests(employee, { scope: 'mine', pageSize: 1 });
  assert.equal(list.total, 1);
  assert.equal(list.items[0].id, a.id);
  assert.equal(list.items[0].canCancel, true);
  assert.equal(list.items[0].canReview, false);
  assert.equal((await getLeaveRequests(second, { scope: 'mine' })).total, 0);
  await assert.rejects(getLeaveRequests(employee, { pageSize: 51 }));
  assert.equal(
    (await db().select().from(hrAuditLog).where(eq(hrAuditLog.entityId, a.id)))
      .length,
    1
  );
  assert.equal(
    (await db().select().from(hrTimeline).where(eq(hrTimeline.sourceId, a.id)))
      .length,
    1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, data.idempotencyKey))
    ).length,
    1
  );
});

test('overlap races, inclusive endpoints, invalid dates and date-range limit are enforced', async () => {
  const results = await Promise.allSettled([
    leaveCommand(employee, 'submit', request('2030-02-01', '2030-02-03')),
    leaveCommand(employee, 'submit', request('2030-02-03', '2030-02-05')),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(
    String(
      (results.find((r) => r.status === 'rejected') as PromiseRejectedResult)
        .reason
    ),
    /overlap/
  );
  for (const data of [
    request('2030-01-02', '2030-01-01'),
    request('2030-01-01', '2030-02-01'),
    request('2030-02-30'),
    { ...request('2030-04-01'), reason: ' ' },
    { ...request('2030-04-01'), reason: 'x'.repeat(1001) },
  ])
    await assert.rejects(leaveCommand(employee, 'submit', data));
  const fullMonth = await leaveCommand(
    second,
    'submit',
    request('2030-01-01', '2030-01-31')
  );
  assert.equal((await read(fullMonth.id)).status, 'pending');
});

test('legacy keyed withdrawal can be replayed without applying it twice', async () => {
  const created = await leaveCommand(employee, 'submit', request('2032-05-01'));
  const input = { id: created.id, version: 1, idempotencyKey: randomUUID() };
  const results = await Promise.allSettled([
    leaveCommand(employee, 'cancel', input),
    leaveCommand(employee, 'cancel', input),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2);
  assert.deepEqual(await leaveCommand(employee, 'cancel', input), {
    id: created.id,
  });
  await assert.rejects(leaveCommand(second, 'cancel', input));
  await assert.rejects(
    leaveCommand(employee, 'cancel', { ...input, version: 2 })
  );
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.entityId, created.id),
        eq(hrAuditLog.action, 'leave.cancel')
      )
    );
  assert.equal(audit.length, 1);
});

test('withdrawal and rejection release dates; approval is final and creates no payroll or time', async () => {
  const initial = await leaveCommand(employee, 'submit', request('2030-03-01'));
  await assert.rejects(
    leaveCommand(second, 'cancel', { id: initial.id, version: 1 }),
    /own pending/
  );
  await leaveCommand(employee, 'cancel', { id: initial.id, version: 1 });
  await assert.rejects(
    leaveCommand(employee, 'cancel', { id: initial.id, version: 1 }),
    /changed/
  );
  const retry = await leaveCommand(employee, 'submit', request('2030-03-01'));
  await leaveCommand(hr, 'review', {
    id: retry.id,
    version: 1,
    decision: 'rejected',
    reason: 'Please choose another day',
  });
  const approved = await leaveCommand(
    employee,
    'submit',
    request('2030-03-01')
  );
  await leaveCommand(foreman, 'review', {
    id: approved.id,
    version: 1,
    decision: 'approved',
    reason: 'Coverage arranged',
  });
  await assert.rejects(
    leaveCommand(employee, 'cancel', { id: approved.id, version: 2 }),
    /changed/
  );
  await assert.rejects(
    leaveCommand(employee, 'submit', request('2030-03-01')),
    /overlap/
  );
  const row = await read(approved.id);
  assert.equal(row.status, 'approved');
  assert.equal(row.version, 2);
  assert.equal(row.reviewReason, 'Coverage arranged');
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.entityId, approved.id),
        eq(hrAuditLog.action, 'leave.review')
      )
    );
  assert.equal(audit.length, 1);
  assert.equal(
    JSON.parse(audit[0].beforeJson).leaveRequests[0].status,
    'pending'
  );
  assert.equal(
    JSON.parse(audit[0].afterJson).leaveRequests[0].status,
    'approved'
  );
  assert.equal((await db().select().from(hrTimesheet)).length, 0);
  assert.equal((await db().select().from(hrPayroll)).length, 0);
});

test('review requires every assignment date, rejects gaps and foreign IDs, and forbids self approval', async () => {
  const gap = await leaveCommand(
    employee,
    'submit',
    request('2030-01-10', '2030-01-12')
  );
  const own = await leaveCommand(foreman, 'submit', request('2030-05-01'));
  const allowed = await leaveCommand(employee, 'submit', request('2030-06-01'));
  const team = await getLeaveRequests(foreman, {
    scope: 'review',
    status: 'pending',
  });
  assert.equal(team.canReview, true);
  assert.ok(!team.items.some((r: any) => r.id === gap.id || r.id === own.id));
  assert.ok(team.items.some((r: any) => r.id === allowed.id && r.canReview));
  const review = (id: string) => ({
    id,
    version: 1,
    decision: 'approved',
    reason: 'Reviewed',
  });
  await assert.rejects(
    leaveCommand(foreman, 'review', review(gap.id)),
    /outside/
  );
  await assert.rejects(
    leaveCommand(foreman, 'review', review(own.id)),
    /own leave/
  );
  await assert.rejects(
    leaveCommand(other, 'review', review(allowed.id)),
    /not found/
  );
  for (const ctx of [employee, finance]) {
    await assert.rejects(
      getLeaveRequests(ctx, { scope: 'review' }),
      /cannot review/
    );
    await assert.rejects(
      leaveCommand(ctx, 'review', review(allowed.id)),
      /cannot review/
    );
  }
  await leaveCommand(hr, 'review', review(gap.id));
  await leaveCommand(admin, 'review', review(own.id));
});

test('competing review and withdrawal commit one final state and transition audit', async () => {
  const item = await leaveCommand(employee, 'submit', request('2030-07-01'));
  const results = await Promise.allSettled([
    leaveCommand(employee, 'cancel', { id: item.id, version: 1 }),
    leaveCommand(hr, 'review', {
      id: item.id,
      version: 1,
      decision: 'approved',
      reason: 'Reviewed',
    }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await read(item.id)).version, 2);
  assert.equal(
    (
      await db()
        .select()
        .from(hrAuditLog)
        .where(eq(hrAuditLog.entityId, item.id))
    ).length,
    2
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimeline)
        .where(eq(hrTimeline.sourceId, item.id))
    ).length,
    2
  );
});

test('revoked membership and changed employee binding cannot commit a request or receipt', async () => {
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, employee.membershipId));
  const data = request('2030-08-01');
  await assert.rejects(
    leaveCommand(employee, 'submit', data),
    /Membership changed/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, data.idempotencyKey))
    ).length,
    0
  );
  await db()
    .update(hrMembership)
    .set({ active: true, personId: null })
    .where(eq(hrMembership.id, employee.membershipId));
  await assert.rejects(
    leaveCommand(employee, 'submit', request('2030-08-01')),
    /Membership changed/
  );
  await db()
    .update(hrMembership)
    .set({ personId: employee.personId })
    .where(eq(hrMembership.id, employee.membershipId));
});

test('HTTP routes reject anonymous, CSRF and actor injection and localize a real overlap conflict', async () => {
  const { getAuth } = await import('../src/core/auth');
  const { Route } = await import('../src/routes/api/hr/mobile/leave');
  const handlers = (Route.options as any).server.handlers;
  const token = 'leave-test-session';
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: employee.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  const post = (body: unknown, headers: Record<string, string> = { cookie }) =>
    handlers.POST({
      request: new Request('http://localhost:3000/api/hr/mobile/leave', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }),
    });
  const envelope = {
    companyId: company.id,
    action: 'submit',
    data: request('2030-09-01'),
  };
  assert.equal((await post(envelope, {})).status, 401);
  assert.equal(
    (await post(envelope, { cookie, origin: 'https://attacker.invalid' }))
      .status,
    403
  );
  assert.equal(
    (await post(envelope, { cookie, 'sec-fetch-site': 'cross-site' })).status,
    403
  );
  assert.equal((await post({ ...envelope, userId: 'other' })).status, 400);
  const submitted = await post(envelope);
  assert.equal(submitted.status, 200);
  const submittedId = (await submitted.json()).data.id;
  const conflict = await post(
    { ...envelope, data: { ...envelope.data, idempotencyKey: randomUUID() } },
    { cookie, 'x-hr-locale': 'zh' }
  );
  assert.equal(conflict.status, 409);
  assert.match((await conflict.json()).message, /重叠/);
  const list = await handlers.GET({
    request: new Request(
      `http://localhost:3000/api/hr/mobile/leave?companyId=${company.id}&scope=mine`,
      { headers: { cookie } }
    ),
  });
  assert.equal(list.status, 200);
  assert.equal(list.headers.get('cache-control'), 'private, no-store');
  assert.ok(
    (await list.json()).data.items.every(
      (item: any) => item.personId === employee.personId
    )
  );
  const capability = await handlers.GET({
    request: new Request(
      `http://localhost:3000/api/hr/mobile/leave?${new URLSearchParams({ companyId: company.id, view: 'withdrawal-recovery-capability' })}`,
      { headers: { cookie } }
    ),
  });
  assert.equal(capability.status, 200);
  assert.equal(capability.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual((await capability.json()).data, {
    withdrawalRecoveryVersion: 1,
    companyId: company.id,
    userId: employee.userId,
    personId: employee.personId,
  });
  const foreignCapability = await handlers.GET({
    request: new Request(
      `http://localhost:3000/api/hr/mobile/leave?${new URLSearchParams({ companyId: foreignCompany.id, view: 'withdrawal-recovery-capability' })}`,
      { headers: { cookie } }
    ),
  });
  assert.equal(foreignCapability.status, 403);
  const withdrawal = {
    companyId: company.id,
    action: 'cancel',
    data: { id: submittedId, version: 1, idempotencyKey: randomUUID() },
  };
  const first = await post(withdrawal);
  assert.equal(first.status, 200);
  assert.deepEqual((await first.json()).data, { id: submittedId });
  const replay = await post(withdrawal);
  assert.equal(replay.status, 200);
  assert.deepEqual((await replay.json()).data, { id: submittedId });
  assert.equal(
    (await post({ ...withdrawal, data: { ...withdrawal.data, version: 2 } }))
      .status,
    400
  );
});

test('adjacent assignments cover every leave date, and withdrawing coverage removes review authority', async () => {
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Adjacent dates applicant',
  });
  const tenant = await createCompany('owner', {
    name: 'Unrelated leave tenant',
  });
  await assignment(person.id, '2032-01-01', '2032-01-02');
  const later = await assignment(person.id, '2032-01-03', '2032-01-04');
  // Use an existing account in a distinct company to test tenant separation too.
  await updateMember('unbound@example.test', 'employee', person.id);
  const applicant = await getContext('unbound', company.id);
  const item = await leaveCommand(
    applicant,
    'submit',
    request('2032-01-01', '2032-01-04')
  );
  const review = {
    id: item.id,
    version: 1,
    decision: 'approved',
    reason: 'Covered',
  };
  assert.ok(
    (await getLeaveRequests(foreman, { scope: 'review' })).items.some(
      (row: any) => row.id === item.id
    )
  );
  await assert.rejects(
    leaveCommand(await getContext('owner', tenant.id), 'review', review),
    /not found/
  );
  await db()
    .update(hrAssignment)
    .set({ foremanUserId: null })
    .where(eq(hrAssignment.id, later.id));
  assert.equal(
    (await getLeaveRequests(foreman, { scope: 'review' })).items.some(
      (row: any) => row.id === item.id
    ),
    false
  );
  await assert.rejects(leaveCommand(foreman, 'review', review), /outside/);
  assert.equal((await read(item.id)).version, 1);
  // Restoring the immediately adjacent period permits exactly this complete range.
  await db()
    .update(hrAssignment)
    .set({ foremanUserId: foreman.userId })
    .where(eq(hrAssignment.id, later.id));
  await leaveCommand(foreman, 'review', review);
  assert.equal((await read(item.id)).status, 'approved');
});

test('two reviewers cannot approve and reject the same version or repeat a terminal transition', async () => {
  const item = await leaveCommand(employee, 'submit', request('2030-10-01'));
  const attempts = await Promise.allSettled([
    leaveCommand(hr, 'review', {
      id: item.id,
      version: 1,
      decision: 'approved',
      reason: 'HR approves',
    }),
    leaveCommand(admin, 'review', {
      id: item.id,
      version: 1,
      decision: 'rejected',
      reason: 'Admin rejects',
    }),
  ]);
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(
    String(
      (attempts.find((r) => r.status === 'rejected') as PromiseRejectedResult)
        .reason
    ),
    /changed/
  );
  const row = await read(item.id);
  assert.equal(row.version, 2);
  assert.ok(['approved', 'rejected'].includes(row.status));
  for (const version of [1, 2])
    await assert.rejects(
      leaveCommand(hr, 'review', {
        id: item.id,
        version,
        decision: 'approved',
        reason: 'Replay',
      }),
      /changed/
    );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAuditLog)
        .where(eq(hrAuditLog.entityId, item.id))
    ).length,
    2
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimeline)
        .where(eq(hrTimeline.sourceId, item.id))
    ).length,
    2
  );
});

test('revoked reviewer role blocks a stale context without a transition or audit', async () => {
  const item = await leaveCommand(employee, 'submit', request('2030-10-02'));
  await db()
    .update(hrMembership)
    .set({ role: 'caseworker' })
    .where(eq(hrMembership.id, hr.membershipId));
  try {
    const fresh = await getContext(hr.userId, company.id);
    await assert.rejects(
      getLeaveRequests(fresh, { scope: 'review' }),
      /cannot review/
    );
    const data = {
      id: item.id,
      version: 1,
      decision: 'approved',
      reason: 'Role was revoked',
    };
    await assert.rejects(leaveCommand(fresh, 'review', data), /cannot review/);
    await assert.rejects(
      leaveCommand(hr, 'review', data),
      /Membership changed/
    );
    assert.equal((await read(item.id)).status, 'pending');
    assert.equal(
      (
        await db()
          .select()
          .from(hrAuditLog)
          .where(eq(hrAuditLog.entityId, item.id))
      ).length,
      1
    );
  } finally {
    await db()
      .update(hrMembership)
      .set({ role: 'hr' })
      .where(eq(hrMembership.id, hr.membershipId));
  }
});

test('rebinding and promoting an applicant does not allow self approval or idempotency key reuse', async () => {
  const data = request('2030-10-03');
  const item = await leaveCommand(employee, 'submit', data);
  const replacement = await coreCommand(admin, 'person.save', {
    fullName: 'Replacement identity',
  });
  await updateMember('employee@example.test', 'hr', replacement.id);
  try {
    const fresh = await getContext(employee.userId, company.id);
    assert.equal((await getLeaveRequests(fresh, { scope: 'mine' })).total, 0);
    assert.equal(
      (await getLeaveRequests(fresh, { scope: 'review' })).items.some(
        (row: any) => row.id === item.id
      ),
      false
    );
    await assert.rejects(
      leaveCommand(fresh, 'review', {
        id: item.id,
        version: 1,
        decision: 'approved',
        reason: 'Applicant promoted',
      }),
      /own leave/
    );
    await assert.rejects(
      leaveCommand(fresh, 'cancel', { id: item.id, version: 1 }),
      /own pending/
    );
    await assert.rejects(leaveCommand(fresh, 'submit', data), /Idempotency/);
    assert.equal((await read(item.id)).version, 1);
  } finally {
    await updateMember('employee@example.test', 'employee', employee.personId!);
  }
});

test('HTTP refreshes company access and employee binding on an existing authenticated session', async () => {
  const { getAuth } = await import('../src/core/auth');
  const { Route } = await import('../src/routes/api/hr/mobile/leave');
  const handlers = (Route.options as any).server.handlers;
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: employee.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  const list = (companyId = company.id, scope = 'mine') =>
    handlers.GET({
      request: new Request(
        `http://localhost:3000/api/hr/mobile/leave?companyId=${companyId}&scope=${scope}`,
        { headers: { cookie } }
      ),
    });
  assert.equal((await list(foreignCompany.id)).status, 403);
  assert.equal((await list(company.id, 'review')).status, 403);
  const before = await list();
  assert.ok((await before.json()).data.total > 0);
  const replacement = await coreCommand(admin, 'person.save', {
    fullName: 'New session identity',
  });
  await updateMember('employee@example.test', 'employee', replacement.id);
  try {
    const rebound = await list();
    assert.equal(rebound.status, 200);
    assert.deepEqual((await rebound.json()).data.items, []);
    await db()
      .update(hrMembership)
      .set({ active: false })
      .where(eq(hrMembership.id, employee.membershipId));
    assert.equal((await list()).status, 403);
    const rejected = await handlers.POST({
      request: new Request('http://localhost:3000/api/hr/mobile/leave', {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          companyId: company.id,
          action: 'submit',
          data: request('2030-10-04'),
        }),
      }),
    });
    assert.equal(rejected.status, 403);
  } finally {
    await db()
      .update(hrMembership)
      .set({ active: true, personId: employee.personId })
      .where(eq(hrMembership.id, employee.membershipId));
  }
});
