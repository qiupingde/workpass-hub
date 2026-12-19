import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  LeavePolicyDefinition,
  LeaveWorkflowDefinition,
} from '../src/config/hr/leave-management';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-leave-management-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-leave-management-test-secret',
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
const useD1 = process.env.HR_LEAVE_MANAGEMENT_D1 === '1';
let disposeD1: (() => Promise<void>) | undefined;
if (useD1) {
  const { useLocalD1 } = await import('./helpers/local-d1');
  disposeD1 = await useLocalD1(dir, process.env.DATABASE_URL!);
}
// Optional regression mode: the schema-push test fixture ordinarily has no
// migration triggers. Install 0052 to exercise existing fixed-mode clients.
if (process.env.HR_LEAVE_SEGMENT_GUARD_TEST === '1') {
  const { readD1Migration } = await import('./helpers/d1-migrations');
  const migration = await readD1Migration('0052_leave_segment_integrity.sql');
  if (process.env.HR_LEAVE_MULTI_GUARD_TEST === '1') {
    // db:push already creates 0053's indexes; install its trigger statements.
    migration.push(
      ...(await readD1Migration('0053_leave_segment_multi_storage.sql')).filter(
        (statement) =>
          /^CREATE TRIGGER hr_leave_segment_multi_/i.test(statement)
      )
    );
  }
  if (useD1) {
    const binding = (globalThis as any).__CF_ENV__.DB;
    await binding.batch(
      migration.map((statement) => binding.prepare(statement))
    );
  } else {
    const { createClient } = await import('@libsql/client');
    const client = createClient({ url: process.env.DATABASE_URL! });
    try {
      await client.batch(migration, 'write');
    } finally {
      client.close();
    }
  }
}
const { db } = await import('../src/core/db');
const { user, session } = await import('../src/config/db/schema');
const { hrMembership, hrEmployment, hrAssignment, hrAuditLog } =
  await import('../src/config/db/hr-core-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { hrPayroll, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { hrScheduleTeam, hrScheduleTeamMember } =
  await import('../src/config/db/hr-roster-schema');
const { hrTenantRolePolicy } =
  await import('../src/config/db/hr-tenant-templates-schema');
const {
  hrLeaveBalance,
  hrLeaveLedger,
  hrLeavePolicy,
  hrLeaveCalendar,
  hrLeaveWorkflow,
  hrLeaveManagedRequest,
  hrLeaveApprovalTask,
  hrLeaveSegment,
} = await import('../src/config/db/hr-leave-management-schema');
const { createCompany, coreCommand, getContext } =
  await import('../src/modules/hr/core');
const {
  leaveManagementCommand: command,
  getLeaveManagement,
  configuration,
  preview,
  balances,
  calendar,
} = await import('../src/modules/hr/leave-management');
const { leaveCommand, getLeaveRequests, getLeaveInboxCandidates } =
  await import('../src/modules/hr/leave');
for (const id of [
  'owner',
  'applicant',
  'second',
  'reviewer1',
  'reviewer2',
  'foreman',
  'finance',
])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@m1.example.test` });
after(async () => {
  await disposeD1?.();
  await cleanupHrTest(dir, useD1 ? undefined : db());
});
const policy: LeavePolicyDefinition = {
  code: 'ANNUAL',
  name: 'Configured annual leave',
  leaveType: 'annual',
  dailyMinutes: 480,
  dayStartTime: '09:00',
  workWeek: [1, 2, 3, 4, 5],
  entitlementMode: 'manual',
  annualGrantMinutes: 0,
  monthlyAccrualMinutes: 0,
  allowNegative: false,
  allowedUnits: ['day', 'half_day', 'hours'],
};
const flow: LeaveWorkflowDefinition = {
  name: 'Conditional two stages',
  routes: [
    {
      name: 'Short route',
      leaveTypes: [],
      maxMinutes: 960,
      steps: [
        {
          name: 'First',
          mode: 'any',
          approvers: { kind: 'users', userIds: ['reviewer1'] },
        },
      ],
    },
    {
      name: 'Long route',
      leaveTypes: [],
      steps: [
        {
          name: 'First',
          mode: 'any',
          approvers: { kind: 'users', userIds: ['reviewer1'] },
        },
        {
          name: 'Second',
          mode: 'all',
          approvers: { kind: 'users', userIds: ['reviewer2'] },
        },
      ],
    },
  ],
};
async function fixture(
  def: LeavePolicyDefinition = policy,
  workflow: LeaveWorkflowDefinition = flow,
  grant = 10000,
  sameName = false
) {
  const c = await createCompany('owner', { name: `M1 ${randomUUID()}` }),
    admin = await getContext('owner', c.id);
  const p = await coreCommand(admin, 'person.save', { fullName: 'Applicant' }),
    p2 = await coreCommand(admin, 'person.save', {
      fullName: sameName ? 'Applicant' : 'Other applicant',
    }),
    reviewerPerson = await coreCommand(admin, 'person.save', {
      fullName: 'Explicit employee reviewer',
    });
  for (const [id, role, personId] of [
    ['applicant', 'employee', p.id],
    ['second', 'employee', p2.id],
    ['reviewer1', 'hr', null],
    ['reviewer2', 'employee', reviewerPerson.id],
    ['foreman', 'foreman', null],
  ] as const)
    await coreCommand(admin, 'member.save', {
      email: `${id}@m1.example.test`,
      role,
      personId,
    });
  const employee = await getContext('applicant', c.id),
    second = await getContext('second', c.id),
    r1 = await getContext('reviewer1', c.id),
    r2 = await getContext('reviewer2', c.id),
    foreman = await getContext('foreman', c.id);
  const w = await command(admin, 'workflow.save', {
    definition: workflow,
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'workflow.publish', {
    id: w.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const saved = await command(admin, 'policy.save', {
    definition: def,
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'policy.publish', {
    id: saved.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  if (grant)
    await command(admin, 'entitlement.adjust', {
      personId: p.id,
      policyId: saved.id,
      year: 2030,
      version: 0,
      minutes: grant,
      reason: 'Explicit test company entitlement',
      idempotencyKey: randomUUID(),
    });
  return {
    admin,
    employee,
    second,
    r1,
    r2,
    foreman,
    policyId: saved.id,
    workflowId: w.id,
    personId: p.id,
    secondPersonId: p2.id,
  };
}
const application = (
  f: Awaited<ReturnType<typeof fixture>>,
  startOn = '2030-01-07',
  endOn = startOn,
  extra = {}
) => ({
  leaveType: 'annual',
  policyId: f.policyId,
  startOn,
  endOn,
  reason: 'Private applicant reason',
  idempotencyKey: randomUUID(),
  ...extra,
});

test('publishing an early unconditional route cannot silently hide later leave approval branches', async () => {
  const f = await fixture();
  const early = {
    ...structuredClone(flow.routes[1]!),
    name: 'Accidental first fallback',
  };
  const targeted = {
    ...structuredClone(flow.routes[0]!),
    name: 'Special short leave',
  };
  const final = { ...structuredClone(flow.routes[1]!), name: 'Final fallback' };
  const candidate = await command(f.admin, 'workflow.save', {
    definition: {
      name: 'Shadowed route test',
      routes: [early, targeted, final],
    },
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    () =>
      command(f.admin, 'workflow.publish', {
        id: candidate.id,
        version: 1,
        idempotencyKey: randomUUID(),
      }),
    /unconditional|fallback/i
  );
  const [row] = await db()
    .select()
    .from(hrLeaveWorkflow)
    .where(eq(hrLeaveWorkflow.id, candidate.id));
  assert.equal(row.status, 'draft');
  const allTypes = {
    ...early,
    leaveTypes: ['annual', 'sick', 'unpaid', 'other'] as const,
  };
  const explicitCandidate = await command(f.admin, 'workflow.save', {
    definition: {
      name: 'All types shadowed',
      routes: [allTypes, targeted, final],
    },
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    () =>
      command(f.admin, 'workflow.publish', {
        id: explicitCandidate.id,
        version: 1,
        idempotencyKey: randomUUID(),
      }),
    /unconditional/i
  );
  const [explicitRow] = await db()
    .select()
    .from(hrLeaveWorkflow)
    .where(eq(hrLeaveWorkflow.id, explicitCandidate.id));
  assert.equal(explicitRow.status, 'draft');

  const [stillCurrent] = await db()
    .select()
    .from(hrLeaveWorkflow)
    .where(eq(hrLeaveWorkflow.id, f.workflowId));
  assert.equal(stillCurrent.status, 'published');
  assert.equal(stillCurrent.isCurrent, true);
  await command(f.admin, 'workflow.save', {
    id: candidate.id,
    version: 1,
    definition: { name: 'Corrected routes', routes: [targeted, final] },
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'workflow.publish', {
    id: candidate.id,
    version: 2,
    idempotencyKey: randomUUID(),
  });
  const { reason: _reason, idempotencyKey: _key, ...input } = application(f);
  const result = await preview(f.employee, input);
  assert.equal(result.workflowMatch?.routeName, 'Special short leave');
});

test('already published legacy workflow still supports existing leave requests', async () => {
  const f = await fixture();
  const early = {
    ...structuredClone(flow.routes[0]!),
    name: 'Legacy first fallback',
    maxMinutes: undefined,
  };
  const legacy = {
    name: 'Legacy workflow',
    routes: [
      early,
      structuredClone(flow.routes[0]!),
      structuredClone(flow.routes[1]!),
    ],
  };
  await db()
    .update(hrLeaveWorkflow)
    .set({ definitionJson: JSON.stringify(legacy) })
    .where(eq(hrLeaveWorkflow.id, f.workflowId));
  const { reason: _reason, idempotencyKey: _key, ...input } = application(f);
  const result = await preview(f.employee, input);
  assert.equal(result.workflowMatch?.routeName, 'Legacy first fallback');
  const request = await leaveCommand(f.employee, 'submit', application(f));
  await decide(f.r1, request.id);
  assert.equal((await row(request.id)).status, 'approved');
});

test('leave preview exposes stable codes for insufficient balance and unpublished approval', async () => {
  const f = await fixture(policy, flow, 0);
  await db()
    .update(hrLeaveWorkflow)
    .set({ isCurrent: false })
    .where(eq(hrLeaveWorkflow.id, f.workflowId));
  const result = await preview(f.employee, {
    leaveType: 'annual',
    policyId: f.policyId,
    startOn: '2030-01-07',
    endOn: '2030-01-07',
    unit: 'day',
  });
  assert.equal(result.canSubmit, false);
  for (const [code, message] of [
    ['insufficient_balance', 'Insufficient leave balance.'],
    [
      'workflow_not_published',
      'Publish an approval workflow before submitting policy-based leave.',
    ],
  ]) {
    const found =
      result.blockerCodes?.filter((entry) => entry.code === code) ?? [];
    assert.equal(found.length, 1);
    assert.equal(result.blockers[found[0].index], message);
  }
});

test('leave blocker codes survive authenticated HTTP localization and tenant boundaries', async () => {
  const f = await fixture(policy, flow, 0);
  const other = await createCompany('reviewer1', {
    name: 'Separate synthetic company',
  });
  await db()
    .update(hrLeaveWorkflow)
    .set({ isCurrent: false })
    .where(eq(hrLeaveWorkflow.id, f.workflowId));
  const { createServer } = await import('node:http');
  const { GET } = await import('../src/routes/api/hr/leave-management');
  const { getAuth } = await import('../src/core/auth');
  const { leaveEligibilityBlockerKey } =
    await import('../src/blocks/hr/leave-workspace/eligibility-blocker');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.employee.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const cookie = `${name}=${encodeURIComponent(`${token}.${signature}`)}`;
  const server = createServer(async (req, res) => {
    try {
      const headers = new Headers();
      if (req.headers.cookie) headers.set('cookie', req.headers.cookie);
      if (typeof req.headers['x-hr-locale'] === 'string')
        headers.set('x-hr-locale', req.headers['x-hr-locale']);
      const response = await GET({
        request: new Request(`http://127.0.0.1${req.url}`, { headers }),
      });
      res.writeHead(
        response.status,
        Object.fromEntries(response.headers.entries())
      );
      res.end(await response.text());
    } catch {
      res.writeHead(500);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const endpoint = `http://127.0.0.1:${address.port}/api/hr/leave-management`;
    const params = new URLSearchParams({
      companyId: f.admin.companyId,
      view: 'preview',
      leaveType: 'annual',
      policyId: f.policyId,
      startOn: '2030-01-07',
      endOn: '2030-01-07',
      unit: 'day',
    });
    for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
      const response = await fetch(`${endpoint}?${params}`, {
        headers: { cookie, 'x-hr-locale': locale },
      });
      assert.equal(response.status, 200, locale);
      assert.match(response.headers.get('cache-control') ?? '', /no-store/);
      const body: any = await response.json();
      assert.equal(body.data.canSubmit, false);
      for (const [code, expectedKey] of [
        ['insufficient_balance', 'leaveBlockerInsufficientBalance'],
        ['workflow_not_published', 'leaveBlockerWorkflowNotPublished'],
      ]) {
        const entries = body.data.blockerCodes.filter(
          (entry: any) => entry.code === code
        );
        assert.equal(entries.length, 1, locale);
        const entry = entries[0];
        assert.equal(
          leaveEligibilityBlockerKey(
            body.data.blockers[entry.index],
            entry.code
          ),
          expectedKey,
          locale
        );
      }
    }
    // The warnings correspond to real submission guards. Once HR provisions
    // the balance and the fixture restores the published workflow, the same
    // employee can submit and an independent reviewer can approve.
    await assert.rejects(() =>
      leaveCommand(f.employee, 'submit', application(f))
    );
    assert.equal(
      (await getLeaveRequests(f.employee, { scope: 'mine' })).items.length,
      0
    );
    await db()
      .update(hrLeaveWorkflow)
      .set({ isCurrent: true })
      .where(eq(hrLeaveWorkflow.id, f.workflowId));
    await command(f.admin, 'entitlement.adjust', {
      personId: f.personId,
      policyId: f.policyId,
      year: 2030,
      version: 0,
      minutes: 480,
      reason: 'Synthetic leave entitlement',
      idempotencyKey: randomUUID(),
    });
    const readyResponse = await fetch(`${endpoint}?${params}`, {
      headers: { cookie, 'x-hr-locale': 'zh' },
    });
    assert.equal(readyResponse.status, 200);
    const ready: any = await readyResponse.json();
    assert.equal(ready.data.canSubmit, true);
    assert.ok(
      !(ready.data.blockerCodes ?? []).some((entry: any) =>
        ['insufficient_balance', 'workflow_not_published'].includes(entry.code)
      )
    );
    const submitted = await leaveCommand(f.employee, 'submit', application(f));
    await assert.rejects(() => decide(f.employee, submitted.id));
    await decide(f.r1, submitted.id);
    assert.equal((await row(submitted.id)).status, 'approved');
    const balance = (await balances(f.employee, { year: 2030 })).items[0];
    assert.equal(balance.reservedMinutes, 0);
    assert.equal(balance.usedMinutes, 480);
    params.set('companyId', other.id);
    assert.equal(
      (await fetch(`${endpoint}?${params}`, { headers: { cookie } })).status,
      403
    );
    assert.equal((await fetch(`${endpoint}?${params}`)).status, 401);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

test('leave managers can distinguish same-named employees without leaking other tenants', async () => {
  const f = await fixture(),
    other = await fixture();
  const first = await coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic Lee',
    personnelCode: 'E001',
  });
  const second = await coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic Lee',
    personnelCode: 'E002',
  });
  const foreign = await coreCommand(other.admin, 'person.save', {
    fullName: 'Synthetic Lee',
    personnelCode: 'E003',
  });
  const config = await configuration(f.admin);
  assert.deepEqual(
    config.people
      .filter((p) => p.name === 'Synthetic Lee')
      .map((p) => [p.id, p.personnelCode])
      .sort(),
    [
      [first.id, 'E001'],
      [second.id, 'E002'],
    ].sort()
  );
  assert.ok(!config.people.some((p) => p.id === foreign.id));
  assert.deepEqual((await configuration(f.employee)).people, []);
});

test('leave approver configuration provides company-scoped employee numbers for same-named reviewers', async () => {
  const f = await fixture(),
    other = await fixture();
  const reviewers: Array<{ userId: string; code: string }> = [];
  for (const code of ['HR001', 'HR002']) {
    const userId = randomUUID(),
      email = `${userId}@m1.example.test`;
    await db()
      .insert(user)
      .values({ id: userId, email, name: 'Synthetic reviewer' });
    const person = await coreCommand(f.admin, 'person.save', {
      fullName: 'Synthetic reviewer',
      personnelCode: code,
    });
    await coreCommand(f.admin, 'member.save', {
      email,
      role: 'hr',
      personId: person.id,
    });
    reviewers.push({ userId, code });
  }
  const listed = (await configuration(f.admin)).approvers;
  for (const reviewer of reviewers)
    assert.equal(
      listed.find((entry) => entry.userId === reviewer.userId)?.personnelCode,
      reviewer.code
    );
  const foreignPerson = await coreCommand(other.admin, 'person.save', {
    fullName: 'Foreign',
    personnelCode: 'FOREIGN-001',
  });
  // Simulate a corrupted cross-tenant link; never project that person's code.
  await db()
    .update(hrMembership)
    .set({ personId: foreignPerson.id })
    .where(
      and(
        eq(hrMembership.companyId, f.admin.companyId),
        eq(hrMembership.userId, reviewers[0].userId)
      )
    );
  assert.equal(
    (await configuration(f.admin)).approvers.find(
      (entry) => entry.userId === reviewers[0].userId
    )?.personnelCode,
    null
  );
  assert.deepEqual((await configuration(f.employee)).approvers, []);
});

test('leave configuration HTTP withholds employee numbers if the session is revoked during the read', async () => {
  const f = await fixture();
  await coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic Lee',
    personnelCode: 'E001',
  });
  const auth = await (await import('../src/core/auth')).getAuth();
  const cookieName = (await auth.$context).authCookies.sessionToken.name;
  const id = randomUUID();
  await db()
    .insert(session)
    .values({
      id,
      token: id,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(id)
    .digest('base64');
  const cookie = `${cookieName}=${encodeURIComponent(`${id}.${signature}`)}`;
  const { GET } = await import('../src/routes/api/hr/leave-management');
  const request = () =>
    new Request(
      `http://localhost:3000/api/hr/leave-management?companyId=${f.admin.companyId}&view=configuration`,
      { headers: { cookie } }
    );
  const normal = await GET({ request: request() });
  assert.equal(normal.status, 200);
  assert.ok(
    ((await normal.json()) as any).data.people.some(
      (p: any) => p.personnelCode === 'E001'
    )
  );
  const q = db(),
    original = q.batch;
  let revoked = false;
  q.batch = async function (statements: any[]) {
    if (!revoked) {
      revoked = true;
      await q.delete(session).where(eq(session.id, id));
    }
    return original.call(q, statements);
  };
  try {
    const result = await GET({ request: request() });
    assert.equal(revoked, true);
    assert.equal(result.status, 409);
    const body: any = await result.json();
    assert.equal(body.data, undefined);
  } finally {
    q.batch = original;
  }
});

for (const action of [
  'workflow.save',
  'workflow.publish',
  'policy.save',
  'policy.publish',
  'calendar.save',
  'entitlement.adjust',
] as const) {
  test(`leave configuration HTTP ${action} rejects a session revoked before its transaction`, async () => {
    const f = await fixture(policy, flow, 0);
    const candidate =
      action === 'workflow.publish'
        ? await command(f.admin, 'workflow.save', {
            definition: { ...flow, name: 'Session guard candidate' },
            idempotencyKey: randomUUID(),
          })
        : action === 'policy.publish'
          ? await command(f.admin, 'policy.save', {
              definition: {
                ...policy,
                code: 'SESSIONTEST',
                name: 'Session guard policy',
              },
              idempotencyKey: randomUUID(),
            })
          : undefined;
    const data =
      action === 'workflow.save'
        ? {
            definition: { ...flow, name: 'Session guard draft' },
            idempotencyKey: randomUUID(),
          }
        : action === 'policy.save'
          ? {
              definition: {
                ...policy,
                code: 'SESSIONTEST',
                name: 'Session guard policy',
              },
              idempotencyKey: randomUUID(),
            }
          : action === 'calendar.save'
            ? {
                version: 0,
                definition: {
                  timezone: 'Asia/Singapore',
                  holidays: ['2030-01-08'],
                  workingDates: [],
                },
                idempotencyKey: randomUUID(),
              }
            : action === 'entitlement.adjust'
              ? {
                  personId: f.personId,
                  policyId: f.policyId,
                  year: 2030,
                  version: 0,
                  minutes: 480,
                  reason: 'Synthetic adjustment',
                  idempotencyKey: randomUUID(),
                }
              : { id: candidate!.id, version: 1, idempotencyKey: randomUUID() };
    const { POST } = await import('../src/routes/api/hr/leave-management');
    const auth = await (await import('../src/core/auth')).getAuth();
    const cookieName = (await auth.$context).authCookies.sessionToken.name;
    async function createSession() {
      const id = randomUUID();
      await db()
        .insert(session)
        .values({
          id,
          token: id,
          userId: f.admin.userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
      const signature = createHmac('sha256', process.env.AUTH_SECRET!)
        .update(id)
        .digest('base64');
      return {
        id,
        cookie: `${cookieName}=${encodeURIComponent(`${id}.${signature}`)}`,
      };
    }
    const send = (cookie: string) =>
      POST({
        request: new Request('http://localhost:3000/api/hr/leave-management', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'http://localhost:3000',
            cookie,
          },
          body: JSON.stringify({ companyId: f.admin.companyId, action, data }),
        }),
      });
    const snapshot = async () => ({
      workflows: await db()
        .select()
        .from(hrLeaveWorkflow)
        .where(eq(hrLeaveWorkflow.companyId, f.admin.companyId)),
      policies: await db()
        .select()
        .from(hrLeavePolicy)
        .where(eq(hrLeavePolicy.companyId, f.admin.companyId)),
      calendars: await db()
        .select()
        .from(hrLeaveCalendar)
        .where(eq(hrLeaveCalendar.companyId, f.admin.companyId)),
      balances: await db()
        .select()
        .from(hrLeaveBalance)
        .where(eq(hrLeaveBalance.companyId, f.admin.companyId)),
      ledger: await db()
        .select()
        .from(hrLeaveLedger)
        .where(eq(hrLeaveLedger.companyId, f.admin.companyId)),
    });
    const before = await snapshot();
    const old = await createSession();
    const q = db(),
      original = q.batch;
    let revoked = false;
    q.batch = async function (statements: any[]) {
      if (!revoked) {
        revoked = true;
        await q.delete(session).where(eq(session.id, old.id));
      }
      return original.call(q, statements);
    };
    try {
      const result = await send(old.cookie);
      assert.equal(revoked, true);
      assert.equal(result.status, 409);
    } finally {
      q.batch = original;
    }
    const after = await snapshot();
    assert.deepEqual(after, before);
    const receipts = () =>
      db()
        .select()
        .from(hrOperationReceipt)
        .where(
          and(
            eq(hrOperationReceipt.companyId, f.admin.companyId),
            eq(hrOperationReceipt.requestKey, data.idempotencyKey)
          )
        );
    assert.equal((await receipts()).length, 0);
    const fresh = await createSession();
    const retry = await send(fresh.cookie);
    assert.equal(retry.status, 200);
    const retryResult = ((await retry.json()) as any).data;
    const replay = await send(fresh.cookie);
    assert.equal(replay.status, 200);
    assert.deepEqual(((await replay.json()) as any).data, retryResult);
    assert.equal((await receipts()).length, 1);
    let replayRevoked = false;
    q.batch = async function (statements: any[]) {
      if (!replayRevoked) {
        replayRevoked = true;
        await q.delete(session).where(eq(session.id, fresh.id));
      }
      return original.call(q, statements);
    };
    try {
      const revokedReplay = await send(fresh.cookie);
      assert.equal(replayRevoked, true);
      assert.equal(revokedReplay.status, 409);
      assert.equal(((await revokedReplay.json()) as any).data, undefined);
    } finally {
      q.batch = original;
    }
    const recovered = await createSession();
    const recoveredReplay = await send(recovered.cookie);
    assert.equal(recoveredReplay.status, 200);
    assert.deepEqual(((await recoveredReplay.json()) as any).data, retryResult);
  });
}

test('policy translations stay tenant scoped and are frozen on each submitted request', async () => {
  const def = {
    ...policy,
    nameTranslations: { zh: '原年假', bn: 'বার্ষিক ছুটি' },
  };
  const f = await fixture(def);
  const other = await fixture({
    ...policy,
    nameTranslations: { zh: '另一公司年假' },
  });
  const shown = await configuration(f.employee);
  assert.deepEqual(
    shown.policies[0].definition.nameTranslations,
    def.nameTranslations
  );
  assert.equal(
    shown.policies.some((p) => p.id === other.policyId),
    false
  );
  const {
    reason: _reason,
    idempotencyKey: _key,
    ...previewInput
  } = application(f);
  const p = await preview(f.employee, previewInput);
  assert.deepEqual(p.policyNameTranslations, def.nameTranslations);
  const submitted = await leaveCommand(f.employee, 'submit', application(f));
  const revision = await command(f.admin, 'policy.save', {
    id: f.policyId,
    version: 2,
    definition: { ...def, nameTranslations: { zh: '新版年假' } },
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'policy.publish', {
    id: revision.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  assert.deepEqual(
    (await getLeaveRequests(f.employee, { scope: 'mine', id: submitted.id }))
      .items[0].policyNameTranslations,
    def.nameTranslations
  );
  assert.deepEqual(
    (await configuration(f.employee)).policies[0].definition.nameTranslations,
    { zh: '新版年假' }
  );
  await assert.rejects(
    command(f.admin, 'policy.save', {
      definition: {
        ...def,
        code: 'OTHER',
        nameTranslations: { xx: 'unsupported' },
      },
      idempotencyKey: randomUUID(),
    })
  );
});

test('workflow, route and stage translations are tenant scoped and frozen with the request', async () => {
  const localized = structuredClone(flow);
  localized.nameTranslations = { zh: '请假流程', bn: 'ছুটির প্রক্রিয়া' };
  localized.routes[0].nameTranslations = { zh: '短假路线' };
  localized.routes[0].steps[0].nameTranslations = { zh: '主管审批' };
  const f = await fixture(policy, localized);
  const other = await fixture(policy, flow);
  assert.equal(
    (await configuration(f.admin)).workflows.some(
      (v) => v.id === other.workflowId
    ),
    false
  );
  const { reason: _reason, idempotencyKey: _key, ...input } = application(f);
  const initial = await preview(f.employee, input);
  assert.deepEqual(
    initial.workflowNameTranslations,
    localized.nameTranslations
  );
  assert.deepEqual(initial.workflowMatch?.routeNameTranslations, {
    zh: '短假路线',
  });
  assert.deepEqual(initial.stages[0].nameTranslations, { zh: '主管审批' });
  const request = await leaveCommand(f.employee, 'submit', application(f));
  const edited = structuredClone(localized);
  edited.nameTranslations = { zh: '新版流程' };
  edited.routes[0].nameTranslations = { zh: '新版路线' };
  edited.routes[0].steps[0].nameTranslations = { zh: '新版阶段' };
  const revision = await command(f.admin, 'workflow.save', {
    id: f.workflowId,
    version: 2,
    definition: edited,
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'workflow.publish', {
    id: revision.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const old = (
    await getLeaveRequests(f.employee, { scope: 'mine', id: request.id })
  ).items[0];
  assert.deepEqual(old.workflowNameTranslations, localized.nameTranslations);
  assert.deepEqual(old.workflowMatch?.routeNameTranslations, {
    zh: '短假路线',
  });
  assert.deepEqual(old.stages?.[0].nameTranslations, { zh: '主管审批' });
  const updated = await preview(f.employee, input);
  assert.deepEqual(updated.workflowNameTranslations, { zh: '新版流程' });
  assert.deepEqual(updated.workflowMatch?.routeNameTranslations, {
    zh: '新版路线',
  });
  assert.deepEqual(updated.stages[0].nameTranslations, { zh: '新版阶段' });
  await assert.rejects(
    command(f.admin, 'workflow.save', {
      definition: { ...edited, nameTranslations: { xx: 'unsupported' } },
      idempotencyKey: randomUUID(),
    })
  );
});

test('policy eligibility filters employee scope, checks leave dates and protects employment changes', async () => {
  const f = await fixture();
  const foreign = await fixture();
  const { organizationCommand } =
    await import('../src/modules/hr/organization');
  const department = (await organizationCommand(f.admin, 'unit.save', {
    version: 0,
    kind: 'department',
    name: 'Eligibility department',
    active: true,
  })) as { id: string };
  const position = (await organizationCommand(f.admin, 'unit.save', {
    version: 0,
    kind: 'position',
    name: 'Eligibility position',
    active: true,
  })) as { id: string };
  const foreignDepartment = (await organizationCommand(
    foreign.admin,
    'unit.save',
    { version: 0, kind: 'department', name: 'Foreign department', active: true }
  )) as { id: string };
  await organizationCommand(f.admin, 'person.save', {
    personId: f.personId,
    version: 0,
    departmentId: department.id,
    positionId: position.id,
    groupIds: [],
  });
  const eligibility = {
    mode: 'all' as const,
    personIds: [f.personId],
    departmentIds: [department.id],
    positionIds: [position.id],
    requireEmployment: true,
    waitingDays: 30,
  };
  const revision = await command(f.admin, 'policy.save', {
    id: f.policyId,
    version: 2,
    definition: { ...policy, eligibility },
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'policy.publish', {
    id: revision.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const allowed = await configuration(f.employee);
  const excluded = await configuration(f.second);
  assert.equal(allowed.policies.length, 1);
  assert.equal('eligibility' in allowed.policies[0].definition, false);
  assert.equal(excluded.managed, true);
  assert.equal(excluded.policies.length, 0);
  assert.equal((await balances(f.second, { year: 2030 })).items.length, 0);
  const noWork = await preview(f.employee, {
    leaveType: 'annual',
    policyId: revision.id,
    startOn: '2030-01-07',
    endOn: '2030-01-07',
    unit: 'day',
  });
  assert.ok(
    noWork.blockers.includes(
      'Confirmed employment must cover the requested leave dates.'
    )
  );
  assert.deepEqual(noWork.eligibilityBlockers, [
    { index: 0, code: 'employment_required' },
  ]);
  const wrongPerson = await preview(f.second, {
    leaveType: 'annual',
    policyId: revision.id,
    startOn: '2030-01-07',
    endOn: '2030-01-07',
    unit: 'day',
  });
  assert.ok(
    wrongPerson.blockers.includes('This leave policy does not apply to you.')
  );
  assert.deepEqual(wrongPerson.eligibilityBlockers, [
    { index: 0, code: 'not_in_scope' },
  ]);
  assert.equal(wrongPerson.policyName, undefined);
  const employment = await coreCommand(f.admin, 'employment.save', {
    personId: f.personId,
    employerName: 'Test',
    startOn: '2029-12-15',
    status: 'active',
  });
  const waiting = await preview(f.employee, {
    leaveType: 'annual',
    policyId: revision.id,
    startOn: '2030-01-07',
    endOn: '2030-01-07',
    unit: 'day',
  });
  assert.ok(
    waiting.blockers.includes(
      'The policy waiting period has not been completed for these dates.'
    )
  );
  assert.deepEqual(waiting.eligibilityBlockers, [
    { index: 0, code: 'waiting_period' },
  ]);
  // Exercise the real route handler over loopback HTTP, including its locale
  // transformation and authenticated company boundary. The surrounding HTTP
  // server is a test harness, not the production Vite server.
  const { createServer } = await import('node:http');
  const { GET } = await import('../src/routes/api/hr/leave-management');
  const { getAuth } = await import('../src/core/auth');
  const cookieFor = async (userId: string) => {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const name = (await (await getAuth()).$context).authCookies.sessionToken
      .name;
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    return `${name}=${encodeURIComponent(`${token}.${signature}`)}`;
  };
  const server = createServer(async (req, res) => {
    try {
      const headers = new Headers();
      if (req.headers.cookie) headers.set('cookie', req.headers.cookie);
      if (typeof req.headers['x-hr-locale'] === 'string')
        headers.set('x-hr-locale', req.headers['x-hr-locale']);
      const result = await GET({
        request: new Request(`http://127.0.0.1${req.url}`, { headers }),
      });
      res.writeHead(
        result.status,
        Object.fromEntries(result.headers.entries())
      );
      res.end(await result.text());
    } catch {
      res.writeHead(500);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const endpoint = `http://127.0.0.1:${address.port}/api/hr/leave-management`;
    const params = new URLSearchParams({
      companyId: f.admin.companyId,
      view: 'preview',
      leaveType: 'annual',
      policyId: revision.id,
      startOn: '2030-01-07',
      endOn: '2030-01-07',
      unit: 'day',
    });
    const employeeCookie = await cookieFor(f.employee.userId);
    const employeeResponse = await fetch(`${endpoint}?${params}`, {
      headers: { cookie: employeeCookie, 'x-hr-locale': 'zh' },
    });
    assert.equal(employeeResponse.status, 200);
    assert.match(
      employeeResponse.headers.get('cache-control') ?? '',
      /no-store/
    );
    const employeeBody: any = await employeeResponse.json();
    assert.equal(employeeBody.data.canSubmit, false);
    assert.deepEqual(employeeBody.data.eligibilityBlockers, [
      { index: 0, code: 'waiting_period' },
    ]);
    assert.notEqual(
      employeeBody.data.blockers[0],
      'The policy waiting period has not been completed for these dates.'
    );
    const excludedResponse = await fetch(`${endpoint}?${params}`, {
      headers: {
        cookie: await cookieFor(f.second.userId),
        'x-hr-locale': 'zh',
      },
    });
    assert.equal(excludedResponse.status, 200);
    const excludedBody: any = await excludedResponse.json();
    assert.deepEqual(excludedBody.data.eligibilityBlockers, [
      { index: 0, code: 'not_in_scope' },
    ]);
    assert.equal(excludedBody.data.policyName, undefined);
    const inaccessible = await createCompany('reviewer1', {
      name: 'Unrelated eligibility tenant',
    });
    params.set('companyId', inaccessible.id);
    assert.equal(
      (
        await fetch(`${endpoint}?${params}`, {
          headers: { cookie: employeeCookie },
        })
      ).status,
      403
    );
    assert.equal((await fetch(`${endpoint}?${params}`)).status, 401);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
  const input = {
    leaveType: 'annual',
    policyId: revision.id,
    startOn: '2030-01-21',
    endOn: '2030-01-21',
    unit: 'day',
  };
  const eligible = await preview(f.employee, input);
  assert.equal(eligible.canSubmit, true, JSON.stringify(eligible.blockers));
  const { loadLeaveEligibility } =
    await import('../src/modules/hr/leave-management/eligibility');
  const { atomic } = await import('../src/core/db/atomic');
  const orgSnapshot = await loadLeaveEligibility(
    f.employee,
    f.personId,
    eligibility,
    input.startOn,
    input.endOn
  );
  await organizationCommand(f.admin, 'person.save', {
    personId: f.personId,
    version: 1,
    departmentId: null,
    positionId: position.id,
    groupIds: [],
  });
  assert.equal((await configuration(f.employee)).policies.length, 0);
  assert.equal((await balances(f.employee, { year: 2030 })).items.length, 1);
  await assert.rejects(() => atomic(() => orgSnapshot.guards()));
  await organizationCommand(f.admin, 'person.save', {
    personId: f.personId,
    version: 2,
    departmentId: department.id,
    positionId: position.id,
    groupIds: [],
  });
  // The eligibility example's 2029 spell is future-dated relative to this
  // fixture's current day. Add a separate current spell so submission is
  // authorized today without changing the 2030 waiting-period assertions.
  const currentDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  await coreCommand(f.admin, 'employment.save', {
    personId: f.personId,
    employerName: 'Current synthetic employer',
    startOn: currentDay,
    endOn: currentDay,
    status: 'ended',
  });
  const refreshed = await preview(f.employee, input);
  assert.equal(refreshed.canSubmit, true);
  const submitted = await leaveCommand(f.employee, 'submit', {
    ...input,
    reason: 'Eligible application',
    idempotencyKey: randomUUID(),
    previewFingerprint: refreshed.previewFingerprint,
  });
  const saved = (
    await getLeaveRequests(f.employee, { id: submitted.id, scope: 'mine' })
  ).items[0];
  assert.equal(saved.status, 'pending');
  await leaveCommand(f.employee, 'cancel', {
    id: submitted.id,
    version: saved.version,
  });
  // The same configured eligibility must remain in force through a fresh
  // application and independent approval, not only during preview.
  const nextPreview = await preview(f.employee, input);
  assert.equal(nextPreview.canSubmit, true);
  const next = await leaveCommand(f.employee, 'submit', {
    ...input,
    reason: 'Eligible approval journey',
    idempotencyKey: randomUUID(),
    previewFingerprint: nextPreview.previewFingerprint,
  });
  const pending = (
    await getLeaveRequests(f.employee, { id: next.id, scope: 'mine' })
  ).items[0];
  const reserved = (await balances(f.employee, { year: 2030 })).items[0];
  assert.equal(pending.status, 'pending');
  assert.equal(reserved.reservedMinutes, 480);
  assert.equal(reserved.usedMinutes, 0);
  await assert.rejects(
    leaveCommand(f.employee, 'review', {
      id: next.id,
      version: pending.version,
      decision: 'approved',
      reason: 'Self approval',
    })
  );
  await leaveCommand(f.r1, 'review', {
    id: next.id,
    version: pending.version,
    decision: 'approved',
    reason: 'Independent review',
  });
  const approved = (
    await getLeaveRequests(f.employee, { id: next.id, scope: 'mine' })
  ).items[0];
  const settled = (await balances(f.employee, { year: 2030 })).items[0];
  assert.equal(approved.status, 'approved');
  assert.equal(settled.reservedMinutes, 0);
  assert.equal(settled.usedMinutes, 480);
  const snapshot = await loadLeaveEligibility(
    f.employee,
    f.personId,
    eligibility,
    input.startOn,
    input.endOn
  );
  await db()
    .update(hrEmployment)
    .set({ endOn: '2030-01-10', status: 'ended' })
    .where(eq(hrEmployment.id, employment.id));
  await assert.rejects(
    () => atomic(() => snapshot.guards()),
    /Employment changed/
  );
  await assert.rejects(
    leaveCommand(f.employee, 'submit', {
      ...input,
      reason: 'Test',
      idempotencyKey: randomUUID(),
      previewFingerprint: eligible.previewFingerprint,
    }),
    /eligibility changed|employment/i
  );
  await assert.rejects(
    command(f.admin, 'policy.save', {
      definition: {
        ...policy,
        code: 'FOREIGN',
        eligibility: { ...eligibility, personIds: [foreign.personId] },
      },
      idempotencyKey: randomUUID(),
    }),
    /unavailable company attribute/
  );
  await assert.rejects(
    command(f.admin, 'policy.save', {
      definition: {
        ...policy,
        code: 'FOREIGN_DEPT',
        eligibility: { ...eligibility, departmentIds: [foreignDepartment.id] },
      },
      idempotencyKey: randomUUID(),
    }),
    /unavailable company attribute/
  );
});

test('new annual policies default to whole-year employment while legacy versions preserve previously configured grants', async () => {
  const f = await fixture(
    { ...policy, entitlementMode: 'annual', annualGrantMinutes: 4800 },
    flow,
    0
  );
  assert.equal(
    (await configuration(f.admin)).policies[0].definition.annualGrantStrategy,
    'full_year_coverage'
  );
  assert.equal(
    (await balances(f.employee, { year: 2025 })).items[0].availableMinutes,
    0
  );
  const employment = await coreCommand(f.admin, 'employment.save', {
    personId: f.personId,
    employerName: 'Test',
    startOn: '2025-06-01',
    endOn: '2025-12-31',
    status: 'ended',
  });
  assert.equal(
    (await balances(f.employee, { year: 2025 })).items[0].availableMinutes,
    0
  );
  await db()
    .update(hrEmployment)
    .set({ startOn: '2025-01-01' })
    .where(eq(hrEmployment.id, employment.id));
  assert.equal(
    (await balances(f.employee, { year: 2025 })).items[0].availableMinutes,
    4800
  );
  const p = (
    await db()
      .select()
      .from(hrLeavePolicy)
      .where(eq(hrLeavePolicy.id, f.policyId))
  )[0];
  const { balancePlan, balanceSteps } =
    await import('../src/modules/hr/leave-management/balances');
  const { atomic } = await import('../src/core/db/atomic');
  const annualPlan = await balancePlan(f.admin, f.personId, p, 2025);
  assert.equal(annualPlan.grantDue, true);
  await db()
    .update(hrEmployment)
    .set({ endOn: '2025-11-30' })
    .where(eq(hrEmployment.id, employment.id));
  await assert.rejects(
    () => atomic((q) => balanceSteps(f.admin, annualPlan, q)),
    /Employment changed/
  );
  const oldDefinition = JSON.parse(p.definitionJson);
  delete oldDefinition.annualGrantStrategy;
  await db()
    .update(hrLeavePolicy)
    .set({ definitionJson: JSON.stringify(oldDefinition) })
    .where(eq(hrLeavePolicy.id, f.policyId));
  await db()
    .update(hrEmployment)
    .set({ startOn: '2025-06-01' })
    .where(eq(hrEmployment.id, employment.id));
  assert.equal(
    (await balances(f.employee, { year: 2025 })).items[0].availableMinutes,
    4800
  );
});
const row = async (id: string) =>
  (
    await db().select().from(hrLeaveRequest).where(eq(hrLeaveRequest.id, id))
  )[0];
const decide = async (
  ctx: any,
  id: string,
  decision = 'approved',
  reason = 'Reviewed'
) =>
  leaveCommand(ctx, 'review', {
    id,
    version: (await row(id)).version,
    decision,
    reason,
  });

test('published applicant routes distinguish same-named employees through submission and approval', async () => {
  const f = await fixture(policy, flow, 10000, true);
  await command(f.admin, 'entitlement.adjust', {
    personId: f.secondPersonId,
    policyId: f.policyId,
    year: 2030,
    version: 0,
    minutes: 10000,
    reason: 'Synthetic entitlement',
    idempotencyKey: randomUUID(),
  });
  const workflow = await command(f.admin, 'workflow.save', {
    id: f.workflowId,
    version: 2,
    definition: {
      name: 'Same-name applicant routing',
      routes: [
        {
          name: 'Selected employee',
          leaveTypes: [],
          applicant: {
            mode: 'all',
            rules: [{ field: 'personId', values: [f.secondPersonId] }],
          },
          steps: [
            {
              name: 'Selected reviewer',
              mode: 'any',
              approvers: { kind: 'users', userIds: ['reviewer2'] },
            },
          ],
        },
        {
          name: 'Fallback',
          leaveTypes: [],
          steps: [
            {
              name: 'Fallback reviewer',
              mode: 'any',
              approvers: { kind: 'users', userIds: ['reviewer1'] },
            },
          ],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'workflow.publish', {
    id: workflow.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const submit = async (employee: typeof f.employee, route: string) => {
    const data = application(f);
    const { reason: _reason, idempotencyKey: _key, ...input } = data;
    const result = await preview(employee, input);
    assert.equal(result.workflowMatch?.routeName, route);
    return leaveCommand(employee, 'submit', {
      ...data,
      previewFingerprint: result.previewFingerprint,
    });
  };
  const first = await submit(f.employee, 'Fallback');
  const second = await submit(f.second, 'Selected employee');
  await assert.rejects(() => decide(f.r2, first.id), /scope/);
  await assert.rejects(() => decide(f.r1, second.id), /scope/);
  await decide(f.r1, first.id);
  await decide(f.r2, second.id);
  assert.equal((await row(first.id)).status, 'approved');
  assert.equal((await row(second.id)).status, 'approved');
  for (const employee of [f.employee, f.second]) {
    const b = await balances(employee, { year: 2030 });
    assert.equal(b.items[0].usedMinutes, 480);
    assert.equal(b.items[0].reservedMinutes, 0);
  }
});

test('all-approver leave cannot finalize if another frozen task disappears', async () => {
  const workflow: LeaveWorkflowDefinition = {
    name: 'Two approvers required',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'Both reviewers',
            mode: 'all',
            approvers: { kind: 'users', userIds: ['reviewer1', 'reviewer2'] },
          },
        ],
      },
    ],
  };
  const f = await fixture(policy, workflow);
  const request = await leaveCommand(f.employee, 'submit', application(f));
  await db()
    .delete(hrLeaveApprovalTask)
    .where(
      and(
        eq(hrLeaveApprovalTask.requestId, request.id),
        eq(hrLeaveApprovalTask.userId, 'reviewer2')
      )
    );
  await assert.rejects(
    decide(f.r1, request.id),
    /approval tasks.*inconsistent/i
  );
  assert.equal((await row(request.id)).status, 'pending');
  const balance = (await balances(f.employee, { year: 2030 })).items[0];
  assert.equal(balance.reservedMinutes, 480);
  assert.equal(balance.usedMinutes, 0);
  await leaveCommand(f.employee, 'cancel', {
    id: request.id,
    version: (await row(request.id)).version,
  });
  assert.equal((await row(request.id)).status, 'cancelled');
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
    0
  );
});

test('approval task changes after preflight roll back the entire decision', async () => {
  const { prepareManagedDecision } =
    await import('../src/modules/hr/leave-management/requests');
  const { atomic } = await import('../src/core/db/atomic');
  const workflow: LeaveWorkflowDefinition = {
    name: 'Two approvers',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'Both',
            mode: 'all',
            approvers: { kind: 'users', userIds: ['reviewer1', 'reviewer2'] },
          },
        ],
      },
    ],
  };
  const f = await fixture(policy, workflow);
  const request = await leaveCommand(f.employee, 'submit', application(f));
  const old = await row(request.id);
  const prepared = await prepareManagedDecision(
    f.r1,
    'review',
    {
      id: request.id,
      version: old.version,
      decision: 'approved',
      reason: 'Reviewed',
    },
    old
  );
  assert.ok(prepared);
  await db()
    .delete(hrLeaveApprovalTask)
    .where(
      and(
        eq(hrLeaveApprovalTask.requestId, request.id),
        eq(hrLeaveApprovalTask.userId, 'reviewer2')
      )
    );
  await assert.rejects(
    atomic((q) => prepared.build(q)),
    /approval tasks.*inconsistent|Leave request changed/i
  );
  assert.equal((await row(request.id)).status, 'pending');
  const remaining = await db()
    .select()
    .from(hrLeaveApprovalTask)
    .where(eq(hrLeaveApprovalTask.requestId, request.id));
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].decision, 'pending');
  const balance = (await balances(f.employee, { year: 2030 })).items[0];
  assert.equal(balance.reservedMinutes, 480);
  assert.equal(balance.usedMinutes, 0);
});

test('incomplete approval tasks return a localized HTTP conflict to the assigned reviewer', async () => {
  const workflow: LeaveWorkflowDefinition = {
    name: 'Two approvers',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'Both',
            mode: 'all',
            approvers: { kind: 'users', userIds: ['reviewer1', 'reviewer2'] },
          },
        ],
      },
    ],
  };
  const f = await fixture(policy, workflow);
  const request = await leaveCommand(f.employee, 'submit', application(f));
  await db()
    .delete(hrLeaveApprovalTask)
    .where(
      and(
        eq(hrLeaveApprovalTask.requestId, request.id),
        eq(hrLeaveApprovalTask.userId, 'reviewer2')
      )
    );
  const { POST } = await import('../src/routes/api/hr/mobile/leave');
  const { getAuth } = await import('../src/core/auth');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.r1.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const url = 'http://localhost:3000/api/hr/mobile/leave';
  const response = await POST({
    request: new Request(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
        cookie: `${name}=${encodeURIComponent(`${token}.${signature}`)}`,
        'x-hr-locale': 'zh',
      },
      body: JSON.stringify({
        companyId: f.admin.companyId,
        action: 'review',
        data: {
          id: request.id,
          version: 1,
          decision: 'approved',
          reason: 'Reviewed',
        },
      }),
    }),
  });
  assert.equal(response.status, 409);
  assert.equal(
    (await response.json()).message,
    '请假审批任务记录不一致，请联系人事核查。'
  );
  assert.equal((await row(request.id)).status, 'pending');
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].usedMinutes,
    0
  );
});

test('a later leave approver cannot skip a lost prior approval', async () => {
  const f = await fixture();
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', '2030-01-09')
  );
  await decide(f.r1, request.id);
  await db()
    .update(hrLeaveApprovalTask)
    .set({ decision: 'pending', reason: '', decidedAt: null })
    .where(
      and(
        eq(hrLeaveApprovalTask.requestId, request.id),
        eq(hrLeaveApprovalTask.stepIndex, 0)
      )
    );
  await assert.rejects(
    decide(f.r2, request.id),
    /approval tasks.*inconsistent/i
  );
  assert.equal((await row(request.id)).status, 'pending');
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].usedMinutes,
    0
  );
});

test('damaged fixed leave is isolated from other requests and cannot be acted on', async () => {
  for (const snapshotJson of ['{', 'null', '{}', '{\"stages\":[]}']) {
    const f = await fixture();
    const request = await leaveCommand(f.employee, 'submit', application(f));
    const healthy = await leaveCommand(
      f.employee,
      'submit',
      application(f, '2030-01-08')
    );
    await db()
      .update(hrLeaveManagedRequest)
      .set({ snapshotJson })
      .where(eq(hrLeaveManagedRequest.requestId, request.id));
    for (const action of [
      () => decide(f.r1, request.id),
      () => leaveCommand(f.employee, 'cancel', { id: request.id, version: 1 }),
    ]) {
      await assert.rejects(
        action,
        (error: any) =>
          error.status === 409 &&
          /approval tasks.*inconsistent/i.test(error.message)
      );
    }
    for (const [viewer, scope] of [
      [f.employee, 'mine'],
      [f.r1, 'review'],
    ] as const) {
      const rows = (await getLeaveRequests(viewer, { scope })).items;
      const damaged = rows.find((item: any) => item.id === request.id)!;
      const normal = rows.find((item: any) => item.id === healthy.id)!;
      assert.equal(damaged.snapshotIssue, true);
      assert.equal(damaged.canCancel, false);
      assert.equal(damaged.canReview, false);
      assert.equal(normal.snapshotIssue, undefined);
      assert.equal(normal.status, 'pending');
    }
    assert.equal((await row(request.id)).status, 'pending');
    const balance = (await balances(f.employee, { year: 2030 })).items[0];
    assert.equal(balance.reservedMinutes, 960);
    assert.equal(balance.usedMinutes, 0);
  }
});

test('a damaged role-selected workflow cannot hide another request or leak review access', async () => {
  const workflow: LeaveWorkflowDefinition = {
    name: 'HR role',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'HR',
            mode: 'any',
            approvers: { kind: 'roles', roleIds: ['hr'] },
          },
        ],
      },
    ],
  };
  const f = await fixture(policy, workflow);
  const submitRole = async (date: string) => {
    const input = {
      leaveType: 'annual',
      policyId: f.policyId,
      startOn: date,
      endOn: date,
      unit: 'day',
    };
    const result = await preview(f.employee, input);
    return leaveCommand(f.employee, 'submit', {
      ...input,
      reason: 'Synthetic role workflow',
      idempotencyKey: randomUUID(),
      previewFingerprint: result.previewFingerprint,
    });
  };
  const damaged = await submitRole('2030-01-07');
  const healthy = await submitRole('2030-01-08');
  await db()
    .update(hrLeaveManagedRequest)
    .set({ snapshotJson: '{' })
    .where(eq(hrLeaveManagedRequest.requestId, damaged.id));
  const employeeRows = (await getLeaveRequests(f.employee, { scope: 'mine' }))
    .items;
  assert.equal(
    employeeRows.find((item: any) => item.id === damaged.id)?.snapshotIssue,
    true
  );
  const reviewRows = (await getLeaveRequests(f.r1, { scope: 'review' })).items;
  assert.ok(reviewRows.some((item: any) => item.id === healthy.id));
  assert.ok(!reviewRows.some((item: any) => item.id === damaged.id));
  await assert.rejects(
    () => decide(f.r1, damaged.id),
    /scope|review|inconsistent/i
  );
});

test('a managed request with missing time segments cannot be approved but can be cancelled', async () => {
  const f = await fixture();
  const request = await leaveCommand(f.employee, 'submit', application(f));
  await db()
    .delete(hrLeaveSegment)
    .where(eq(hrLeaveSegment.requestId, request.id));
  await assert.rejects(
    decide(f.r1, request.id),
    /Leave time segments are incomplete/
  );
  assert.equal((await row(request.id)).status, 'pending');
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
    480
  );
  await leaveCommand(f.employee, 'cancel', {
    id: request.id,
    version: (await row(request.id)).version,
  });
  assert.equal((await row(request.id)).status, 'cancelled');
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
    0
  );
});

test('orphaned managed leave never falls back to legacy approval or cancellation', async () => {
  for (const mode of ['all-evidence', 'ledger-only'] as const) {
    const f = await fixture();
    const request = await leaveCommand(f.employee, 'submit', application(f));
    await db()
      .delete(hrLeaveManagedRequest)
      .where(eq(hrLeaveManagedRequest.requestId, request.id));
    if (mode === 'ledger-only') {
      await db()
        .delete(hrLeaveSegment)
        .where(eq(hrLeaveSegment.requestId, request.id));
      await db()
        .delete(hrLeaveApprovalTask)
        .where(eq(hrLeaveApprovalTask.requestId, request.id));
    }
    await assert.rejects(
      leaveCommand(f.second, 'cancel', { id: request.id, version: 1 }),
      /only cancel your own/
    );
    await assert.rejects(
      decide(f.r1, request.id),
      /Leave time segments are incomplete/
    );
    await assert.rejects(
      leaveCommand(f.employee, 'cancel', { id: request.id, version: 1 }),
      /Leave time segments are incomplete/
    );
    assert.equal((await row(request.id)).status, 'pending');
    assert.equal(
      (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
      480
    );
  }
});

test('managed metadata deletion or mutation after preflight cannot finalize an approval', async () => {
  const { prepareManagedDecision } =
    await import('../src/modules/hr/leave-management/requests');
  const { atomic } = await import('../src/core/db/atomic');
  for (const change of ['delete', 'mutate'] as const) {
    const f = await fixture();
    const request = await leaveCommand(f.employee, 'submit', application(f));
    const old = await row(request.id);
    const input = {
      id: request.id,
      version: old.version,
      decision: 'approved' as const,
      reason: 'Reviewed',
    };
    const prepared = await prepareManagedDecision(f.r1, 'review', input, old);
    assert.ok(prepared);
    if (change === 'delete')
      await db()
        .delete(hrLeaveManagedRequest)
        .where(eq(hrLeaveManagedRequest.requestId, request.id));
    else
      await db()
        .update(hrLeaveManagedRequest)
        .set({ snapshotJson: '{"changed":true}' })
        .where(eq(hrLeaveManagedRequest.requestId, request.id));
    await assert.rejects(
      atomic((q) => prepared.build(q)),
      /Leave request changed/
    );
    assert.equal((await row(request.id)).status, 'pending');
    assert.equal(
      (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
      480
    );
  }
});

test('published conditional routes freeze revisions and explicit employee approvers can review only their stage', async () => {
  const f = await fixture();
  const short = await preview(f.employee, {
      leaveType: 'annual',
      policyId: f.policyId,
      startOn: '2030-01-07',
      endOn: '2030-01-08',
    }),
    long = await preview(f.employee, {
      leaveType: 'annual',
      policyId: f.policyId,
      startOn: '2030-01-07',
      endOn: '2030-01-09',
    });
  assert.equal(short.stages.length, 1);
  assert.equal(long.stages.length, 2);
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', '2030-01-09')
  );
  const draft = await command(f.admin, 'workflow.save', {
    id: f.workflowId,
    version: 2,
    definition: {
      ...flow,
      name: 'New publication',
      routes: [
        flow.routes[0],
        { ...flow.routes[1], steps: [flow.routes[1].steps[0]] },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'workflow.publish', {
    id: draft.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(() => decide(f.r2, request.id), /scope/);
  await decide(f.r1, request.id);
  assert.equal((await row(request.id)).status, 'pending');
  const list = await getLeaveRequests(f.r2, { scope: 'review' });
  assert.equal(list.canReview, true);
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].workflowRevision, 1);
  assert.equal(list.items[0].currentStep, 2);
  await decide(f.r2, request.id);
  assert.equal((await row(request.id)).status, 'approved');
  const final = await getLeaveRequests(f.employee, {});
  assert.ok(final.items[0].stages!.every((s: any) => s.status === 'completed'));
  const b = await balances(f.employee, { year: 2030 });
  assert.equal(b.items[0].usedMinutes, 1440);
  assert.equal(b.items[0].reservedMinutes, 0);
});

test('any concurrent reviewers advance exactly once; all approvals require both decisions and do not use balance early', async () => {
  const workflow: LeaveWorkflowDefinition = {
    name: 'Any then all',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'Any',
            mode: 'any',
            approvers: { kind: 'users', userIds: ['reviewer1', 'reviewer2'] },
          },
          {
            name: 'All',
            mode: 'all',
            approvers: { kind: 'users', userIds: ['reviewer1', 'reviewer2'] },
          },
        ],
      },
    ],
  };
  const f = await fixture(policy, workflow);
  const request = await leaveCommand(f.employee, 'submit', application(f));
  const race = await Promise.allSettled(
    [f.r1, f.r2].map((ctx) =>
      leaveCommand(ctx, 'review', {
        id: request.id,
        version: 1,
        decision: 'approved',
        reason: 'First stage',
      })
    )
  );
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await row(request.id)).version, 2);
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].usedMinutes,
    0
  );
  const second = await Promise.allSettled(
    [f.r1, f.r2].map((ctx) =>
      leaveCommand(ctx, 'review', {
        id: request.id,
        version: 2,
        decision: 'approved',
        reason: 'All stage',
      })
    )
  );
  assert.equal(second.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await row(request.id)).status, 'pending');
  const tasks = await db()
    .select()
    .from(hrLeaveApprovalTask)
    .where(
      and(
        eq(hrLeaveApprovalTask.requestId, request.id),
        eq(hrLeaveApprovalTask.stepIndex, 1)
      )
    );
  const pending = tasks.find((t: any) => t.decision === 'pending')!;
  await decide(pending.userId === 'reviewer1' ? f.r1 : f.r2, request.id);
  assert.equal((await row(request.id)).status, 'approved');
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].usedMinutes,
    480
  );
});

test('server day, half-day and hours previews match charged segments and exclude holidays', async () => {
  const f = await fixture();
  await command(f.admin, 'calendar.save', {
    version: 0,
    definition: {
      timezone: 'Asia/Singapore',
      holidays: ['2030-01-08'],
      workingDates: [],
    },
    idempotencyKey: randomUUID(),
  });
  const p = await preview(f.employee, {
    leaveType: 'annual',
    policyId: f.policyId,
    startOn: '2030-01-07',
    endOn: '2030-01-09',
  });
  assert.equal(p.durationMinutes, 960);
  assert.deepEqual(
    p.segments.map((s) => s.date),
    ['2030-01-07', '2030-01-09']
  );
  const half = await preview(f.employee, {
    leaveType: 'annual',
    policyId: f.policyId,
    startOn: '2030-01-07',
    endOn: '2030-01-07',
    unit: 'half_day',
    halfDay: 'am',
  });
  assert.equal(half.durationMinutes, 240);
  assert.deepEqual(
    [half.segments[0].startMinute, half.segments[0].endMinute],
    [540, 780]
  );
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', undefined, { unit: 'half_day', halfDay: 'am' })
  );
  const hour = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', undefined, {
      unit: 'hours',
      startTime: '13:00',
      endTime: '14:00',
    })
  );
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
    300
  );
  await assert.rejects(
    () =>
      leaveCommand(
        f.employee,
        'submit',
        application(f, '2030-01-07', undefined, {
          unit: 'hours',
          startTime: '12:00',
          endTime: '14:00',
        })
      ),
    /overlap/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveSegment)
        .where(eq(hrLeaveSegment.requestId, hour.id))
    )[0].chargeMinutes,
    60
  );
  assert.equal(
    (
      await preview(f.employee, {
        leaveType: 'annual',
        policyId: f.policyId,
        startOn: '2030-12-31',
        endOn: '2031-01-01',
      })
    ).canSubmit,
    false
  );
  assert.equal(
    (
      await preview(f.employee, {
        leaveType: 'annual',
        policyId: f.policyId,
        startOn: '2030-01-08',
        endOn: '2030-01-08',
      })
    ).canSubmit,
    false
  );
  assert.equal((await row(request.id)).status, 'pending');
});

test('concurrent overlapping hourly requests cannot both reserve despite sufficient balance', async () => {
  const f = await fixture(policy, flow, 10000);
  const a = application(f, '2030-01-07', undefined, {
    unit: 'hours',
    startTime: '10:00',
    endTime: '12:00',
  });
  const b = application(f, '2030-01-07', undefined, {
    unit: 'hours',
    startTime: '11:00',
    endTime: '13:00',
  });
  const race = await Promise.allSettled([
    leaveCommand(f.employee, 'submit', a),
    leaveCommand(f.employee, 'submit', b),
  ]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
    120
  );
  const adjacent = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', undefined, {
      unit: 'hours',
      startTime: '13:00',
      endTime: '14:00',
    })
  );
  assert.equal((await row(adjacent.id)).status, 'pending');
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
    180
  );
});

test('final approval binds exact submitted intervals and remains compatible with older snapshots', async () => {
  const f = await fixture(policy, flow, 10000);
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', undefined, {
      unit: 'hours',
      startTime: '09:00',
      endTime: '10:00',
    })
  );
  const [original] = await db()
    .select()
    .from(hrLeaveSegment)
    .where(eq(hrLeaveSegment.requestId, request.id));
  const { prepareManagedDecision } =
    await import('../src/modules/hr/leave-management/requests');
  const { atomic } = await import('../src/core/db/atomic');
  const decision = {
    id: request.id,
    version: 1,
    decision: 'approved' as const,
    reason: 'Synthetic review',
  };
  const prepared = await prepareManagedDecision(
    f.r1,
    'review',
    decision,
    await row(request.id)
  );
  assert.ok(prepared);
  // Change the interval without changing its length or the request version.
  await db()
    .update(hrLeaveSegment)
    .set({ startMinute: 600, endMinute: 660 })
    .where(eq(hrLeaveSegment.id, original.id));
  await assert.rejects(
    () => atomic((q) => prepared.build(q)),
    /segments are incomplete or inconsistent/i
  );
  await assert.rejects(
    () => leaveCommand(f.r1, 'review', decision),
    /segments are incomplete or inconsistent/i
  );
  assert.equal((await row(request.id)).status, 'pending');
  await db()
    .update(hrLeaveSegment)
    .set({ startMinute: original.startMinute, endMinute: original.endMinute })
    .where(eq(hrLeaveSegment.id, original.id));
  await leaveCommand(f.r1, 'review', decision);
  assert.equal((await row(request.id)).status, 'approved');

  const legacy = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-08', undefined, {
      unit: 'hours',
      startTime: '09:00',
      endTime: '10:00',
    })
  );
  const [managed] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(eq(hrLeaveManagedRequest.requestId, legacy.id));
  const snapshot = JSON.parse(managed.snapshotJson);
  delete snapshot.segmentSnapshot;
  await db()
    .update(hrLeaveManagedRequest)
    .set({ snapshotJson: JSON.stringify(snapshot) })
    .where(eq(hrLeaveManagedRequest.requestId, legacy.id));
  await leaveCommand(f.r1, 'review', {
    id: legacy.id,
    version: 1,
    decision: 'approved',
    reason: 'Historical snapshot compatibility',
  });
  assert.equal((await row(legacy.id)).status, 'approved');
  const cancelable = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-09', undefined, {
      unit: 'hours',
      startTime: '09:00',
      endTime: '10:00',
    })
  );
  const [cancelManaged] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(eq(hrLeaveManagedRequest.requestId, cancelable.id));
  const badSnapshot = JSON.parse(cancelManaged.snapshotJson);
  badSnapshot.segmentSnapshot = { version: 99 };
  await db()
    .update(hrLeaveManagedRequest)
    .set({ snapshotJson: JSON.stringify(badSnapshot) })
    .where(eq(hrLeaveManagedRequest.requestId, cancelable.id));
  await assert.rejects(
    () =>
      leaveCommand(f.r1, 'review', {
        id: cancelable.id,
        version: 1,
        decision: 'approved',
        reason: 'Synthetic',
      }),
    /segments are incomplete or inconsistent/i
  );
  await leaveCommand(f.employee, 'cancel', { id: cancelable.id, version: 1 });
  assert.equal((await row(cancelable.id)).status, 'cancelled');
});

test('foreign-company segment bound to a managed request blocks approval even when inserted after preflight', async () => {
  const f = await fixture(policy, flow, 10000);
  const foreign = await createCompany('owner', {
    name: `Synthetic foreign ${randomUUID()}`,
  });
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', undefined, {
      unit: 'hours',
      startTime: '09:00',
      endTime: '10:00',
    })
  );
  const decision = {
    id: request.id,
    version: 1,
    decision: 'approved' as const,
    reason: 'Synthetic',
  };
  const { prepareManagedDecision } =
    await import('../src/modules/hr/leave-management/requests');
  const { atomic } = await import('../src/core/db/atomic');
  const prepared = await prepareManagedDecision(
    f.r1,
    'review',
    decision,
    await row(request.id)
  );
  assert.ok(prepared);
  const foreignSegment = randomUUID();
  await db().insert(hrLeaveSegment).values({
    id: foreignSegment,
    requestId: request.id,
    companyId: foreign.id,
    date: '2030-01-08',
    startMinute: 540,
    endMinute: 600,
    chargeMinutes: 60,
  });
  await assert.rejects(
    () => atomic((q) => prepared.build(q)),
    /segments are incomplete or inconsistent/i
  );
  await assert.rejects(
    () => leaveCommand(f.r1, 'review', decision),
    /segments are incomplete or inconsistent/i
  );
  assert.equal((await row(request.id)).status, 'pending');
  await db()
    .delete(hrLeaveSegment)
    .where(eq(hrLeaveSegment.id, foreignSegment));
  await leaveCommand(f.r1, 'review', decision);
  assert.equal((await row(request.id)).status, 'approved');
});

test('candidate multi-segment storage audits history and atomically prevents competing requests', async () => {
  const f = await fixture(policy, flow, 10000);
  const foreign = await createCompany('owner', {
    name: `Synthetic foreign ${randomUUID()}`,
  });
  const base = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', undefined, {
      unit: 'hours',
      startTime: '09:00',
      endTime: '13:00',
    })
  );
  const [original] = await db()
    .select()
    .from(hrLeaveSegment)
    .where(eq(hrLeaveSegment.requestId, base.id));
  const [parent] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, base.id));
  const [managed] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(eq(hrLeaveManagedRequest.requestId, base.id));
  const { companyGuard } =
    await import('../src/modules/hr/leave-management/shared');
  const { noOverlappingLeave } =
    await import('../src/modules/hr/leave-management/overlap');
  const { atomic } = await import('../src/core/db/atomic');
  const candidates = [randomUUID(), randomUUID()];
  const badId = randomUUID(),
    secondSegment = randomUUID();
  const audit = async () => {
    const [bad] = await db()
      .all(sql`select count(*) as n from hr_leave_segment s left join hr_leave_request r on r.id=s.request_id
      where r.id is null or r.company_id<>s.company_id or length(s.date)<>10 or date(s.date,'+0 days') is not s.date
      or s.start_minute<0 or s.end_minute>1440 or s.end_minute<=s.start_minute or s.charge_minutes<>s.end_minute-s.start_minute
      or exists(select 1 from hr_leave_segment t where t.request_id=s.request_id and t.date=s.date and t.id<>s.id and t.start_minute<s.end_minute and t.end_minute>s.start_minute)`);
    if (Number((bad as { n: number }).n))
      throw new Error('historical segment audit failed');
  };
  await db()
    .insert(hrLeaveSegment)
    .values({
      ...original,
      id: badId,
      companyId: foreign.id,
      date: '2030-01-08',
    });
  await assert.rejects(audit, /historical segment audit failed/);
  await db().delete(hrLeaveSegment).where(eq(hrLeaveSegment.id, badId));
  await audit();
  const commands = (
    await readFile(
      'tests/fixtures/roster-leave-multi-segment-candidate.sql',
      'utf8'
    )
  )
    .split('--> statement-breakpoint')
    .map((v) => v.trim())
    .filter(Boolean);
  let installed = false;
  try {
    for (const command of commands) await db().run(sql.raw(command));
    installed = true;
    await db()
      .update(hrLeaveSegment)
      .set({ endMinute: 660, chargeMinutes: 120 })
      .where(eq(hrLeaveSegment.id, original.id));
    await db()
      .insert(hrLeaveSegment)
      .values({
        ...original,
        id: secondSegment,
        startMinute: 720,
        endMinute: 840,
        chargeMinutes: 120,
      });
    await assert.rejects(() =>
      db()
        .insert(hrLeaveSegment)
        .values({
          ...original,
          id: randomUUID(),
          startMinute: 600,
          endMinute: 630,
          chargeMinutes: 30,
        })
    );
    await assert.rejects(() =>
      db()
        .update(hrLeaveSegment)
        .set({ startMinute: 650, endMinute: 770, chargeMinutes: 120 })
        .where(eq(hrLeaveSegment.id, secondSegment))
    );
    await assert.rejects(() =>
      db()
        .insert(hrLeaveSegment)
        .values({
          ...original,
          id: randomUUID(),
          companyId: foreign.id,
          date: '2030-01-09',
        })
    );
    await assert.rejects(() =>
      db()
        .insert(hrLeaveSegment)
        .values({
          ...original,
          id: randomUUID(),
          date: '2030-01-09',
          chargeMinutes: 999,
        })
    );
    const permitted = async (
      segments: Array<{
        date: string;
        startMinute: number;
        endMinute: number;
        chargeMinutes: number;
      }>
    ) => {
      const [v] = await db().all(
        sql`select case when ${noOverlappingLeave(f.employee, parent.personId, '2030-01-07', '2030-01-07', segments)} then 1 else 0 end as ok`
      );
      return Boolean((v as { ok: number }).ok);
    };
    assert.equal(
      await permitted([
        {
          date: '2030-01-07',
          startMinute: 660,
          endMinute: 720,
          chargeMinutes: 60,
        },
      ]),
      true
    );
    assert.equal(
      await permitted([
        {
          date: '2030-01-07',
          startMinute: 650,
          endMinute: 670,
          chargeMinutes: 20,
        },
      ]),
      false
    );
    assert.equal(
      await permitted([
        {
          date: '2030-01-07',
          startMinute: 660,
          endMinute: 720,
          chargeMinutes: 60,
        },
        {
          date: '2030-01-07',
          startMinute: 730,
          endMinute: 750,
          chargeMinutes: 20,
        },
      ]),
      false
    );
    const parts = [
      {
        date: '2030-01-10',
        startMinute: 540,
        endMinute: 570,
        chargeMinutes: 30,
      },
      {
        date: '2030-01-10',
        startMinute: 600,
        endMinute: 630,
        chargeMinutes: 30,
      },
    ];
    const write = (id: string) =>
      atomic((q) => [
        companyGuard(
          f.employee,
          noOverlappingLeave(
            f.employee,
            parent.personId,
            '2030-01-10',
            '2030-01-10',
            parts
          ),
          'Leave dates overlap an existing pending or approved request.'
        ),
        q.insert(hrLeaveRequest).values({
          ...parent,
          id,
          startOn: '2030-01-10',
          endOn: '2030-01-10',
          status: 'pending',
        }),
        q.insert(hrLeaveManagedRequest).values({
          ...managed,
          requestId: id,
          durationMinutes: 60,
          snapshotJson: JSON.stringify({
            ...JSON.parse(managed.snapshotJson),
            segmentSnapshot: { version: 1, intervals: parts },
          }),
        }),
        ...parts.map((part) =>
          q.insert(hrLeaveSegment).values({
            id: randomUUID(),
            requestId: id,
            companyId: f.admin.companyId,
            ...part,
          })
        ),
      ]);
    const raced = await Promise.allSettled(candidates.map(write));
    assert.equal(raced.filter((v) => v.status === 'fulfilled').length, 1);
    const saved = await db()
      .select()
      .from(hrLeaveSegment)
      .where(
        sql`${hrLeaveSegment.requestId} in (${candidates[0]}, ${candidates[1]})`
      );
    assert.equal(saved.length, 2);
    assert.equal(
      new Set(saved.map((v: typeof hrLeaveSegment.$inferSelect) => v.requestId))
        .size,
      1
    );
  } finally {
    if (installed) {
      for (const id of candidates) {
        await db()
          .delete(hrLeaveSegment)
          .where(eq(hrLeaveSegment.requestId, id));
        await db()
          .delete(hrLeaveManagedRequest)
          .where(eq(hrLeaveManagedRequest.requestId, id));
        await db().delete(hrLeaveRequest).where(eq(hrLeaveRequest.id, id));
      }
      await db()
        .delete(hrLeaveSegment)
        .where(eq(hrLeaveSegment.id, secondSegment));
      await db()
        .update(hrLeaveSegment)
        .set({
          startMinute: original.startMinute,
          endMinute: original.endMinute,
          chargeMinutes: original.chargeMinutes,
        })
        .where(eq(hrLeaveSegment.id, original.id));
      await db().run(sql.raw('DROP TRIGGER qa_leave_segment_insert'));
      await db().run(sql.raw('DROP TRIGGER qa_leave_segment_update'));
      await db().run(sql.raw('DROP INDEX hr_leave_segment_request_date_start'));
      await db().run(
        sql.raw(
          'CREATE UNIQUE INDEX hr_leave_segment_request_date ON hr_leave_segment(request_id,date)'
        )
      );
    }
  }
});

test('isolated future multi-segment snapshot requires every exact interval at approval', async () => {
  const f = await fixture(policy, flow, 10000);
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', undefined, {
      unit: 'hours',
      startTime: '09:00',
      endTime: '13:00',
    })
  );
  const [original] = await db()
    .select()
    .from(hrLeaveSegment)
    .where(eq(hrLeaveSegment.requestId, request.id));
  const [managed] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(eq(hrLeaveManagedRequest.requestId, request.id));
  // The real fixed-calendar submit persists the closed-mode contract even for
  // old clients, which never send either source field.
  assert.equal(managed.calculationMode, 'fixed');
  assert.equal(original.businessDate, null);
  await assert.rejects(() =>
    db()
      .update(hrLeaveManagedRequest)
      .set({ calculationMode: 'roster' })
      .where(eq(hrLeaveManagedRequest.requestId, request.id))
  );
  await assert.rejects(() =>
    db()
      .update(hrLeaveSegment)
      .set({ businessDate: original.date })
      .where(eq(hrLeaveSegment.id, original.id))
  );
  const otherId = randomUUID();
  await db().run(sql`drop index hr_leave_segment_request_date`);
  try {
    await db()
      .update(hrLeaveSegment)
      .set({ endMinute: 660, chargeMinutes: 120 })
      .where(eq(hrLeaveSegment.id, original.id));
    await db()
      .insert(hrLeaveSegment)
      .values({
        ...original,
        id: otherId,
        startMinute: 720,
        endMinute: 840,
        chargeMinutes: 120,
      });
    const snapshot = JSON.parse(managed.snapshotJson);
    snapshot.segmentSnapshot.intervals = [
      {
        date: original.date,
        startMinute: 540,
        endMinute: 660,
        chargeMinutes: 120,
      },
      {
        date: original.date,
        startMinute: 720,
        endMinute: 840,
        chargeMinutes: 120,
      },
    ];
    await db()
      .update(hrLeaveManagedRequest)
      .set({ snapshotJson: JSON.stringify(snapshot) })
      .where(eq(hrLeaveManagedRequest.requestId, request.id));
    await db()
      .update(hrLeaveSegment)
      .set({ startMinute: 735, endMinute: 855 })
      .where(eq(hrLeaveSegment.id, otherId));
    const reservedBeforeReview = (await balances(f.employee, { year: 2030 }))
      .items[0];
    assert.equal(reservedBeforeReview.reservedMinutes, 240);
    assert.equal(reservedBeforeReview.usedMinutes, 0);
    await assert.rejects(
      () =>
        leaveCommand(f.r1, 'review', {
          id: request.id,
          version: 1,
          decision: 'approved',
          reason: 'Synthetic',
        }),
      /segments are incomplete or inconsistent/i
    );
    const reservedAfterFailure = (await balances(f.employee, { year: 2030 }))
      .items[0];
    assert.equal(reservedAfterFailure.reservedMinutes, 240);
    assert.equal(reservedAfterFailure.usedMinutes, 0);
    await db()
      .update(hrLeaveSegment)
      .set({ startMinute: 720, endMinute: 840 })
      .where(eq(hrLeaveSegment.id, otherId));
    const reviewRace = await Promise.allSettled(
      [1, 2].map(() =>
        leaveCommand(f.r1, 'review', {
          id: request.id,
          version: 1,
          decision: 'approved',
          reason: 'Synthetic',
        })
      )
    );
    assert.equal(reviewRace.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal((await row(request.id)).status, 'approved');
    const approvedBalance = (await balances(f.employee, { year: 2030 }))
      .items[0];
    assert.equal(approvedBalance.reservedMinutes, 0);
    assert.equal(approvedBalance.usedMinutes, 240);
    const requestLedger = await db()
      .select()
      .from(hrLeaveLedger)
      .where(eq(hrLeaveLedger.requestId, request.id));
    assert.equal(
      requestLedger.filter((entry: any) => entry.kind === 'reserve').length,
      1
    );
    assert.equal(
      requestLedger.filter((entry: any) => entry.kind === 'use').length,
      1
    );
  } finally {
    await db().delete(hrLeaveSegment).where(eq(hrLeaveSegment.id, otherId));
    await db()
      .update(hrLeaveSegment)
      .set({
        startMinute: original.startMinute,
        endMinute: original.endMinute,
        chargeMinutes: original.chargeMinutes,
      })
      .where(eq(hrLeaveSegment.id, original.id));
    await db()
      .update(hrLeaveManagedRequest)
      .set({ snapshotJson: managed.snapshotJson })
      .where(eq(hrLeaveManagedRequest.requestId, request.id));
    await db().run(
      sql`create unique index hr_leave_segment_request_date on hr_leave_segment(request_id, date)`
    );
  }
});

test('actual segment outside its parent range still blocks a conflicting request', async () => {
  const f = await fixture(policy, flow, 10000);
  const existing = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', undefined, {
      unit: 'hours',
      startTime: '10:00',
      endTime: '12:00',
    })
  );
  // Synthetic future overnight representation: current public flows cannot
  // create a segment outside the parent business-date range.
  await db()
    .update(hrLeaveSegment)
    .set({ date: '2030-01-08' })
    .where(eq(hrLeaveSegment.requestId, existing.id));
  const other = await fixture(policy, flow, 10000);
  const otherRequest = await leaveCommand(
    other.employee,
    'submit',
    application(other, '2030-01-08', undefined, {
      unit: 'hours',
      startTime: '11:00',
      endTime: '13:00',
    })
  );
  assert.equal((await row(otherRequest.id)).status, 'pending');
  await assert.rejects(
    () =>
      leaveCommand(
        f.employee,
        'submit',
        application(f, '2030-01-08', undefined, {
          unit: 'hours',
          startTime: '11:00',
          endTime: '13:00',
        })
      ),
    /overlap/i
  );
  // Legacy whole-day submission must also see the actual outlying segment.
  await db()
    .update(hrLeavePolicy)
    .set({ isCurrent: false })
    .where(eq(hrLeavePolicy.id, f.policyId));
  await assert.rejects(
    () =>
      leaveCommand(f.employee, 'submit', {
        leaveType: 'annual',
        startOn: '2030-01-08',
        endOn: '2030-01-08',
        reason: 'Synthetic legacy request',
        idempotencyKey: randomUUID(),
      }),
    /overlap/i
  );
  await db()
    .update(hrLeavePolicy)
    .set({ isCurrent: true })
    .where(eq(hrLeavePolicy.id, f.policyId));
  const adjacent = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-08', undefined, {
      unit: 'hours',
      startTime: '12:00',
      endTime: '13:00',
    })
  );
  assert.equal((await row(adjacent.id)).status, 'pending');
});

test('a managed request missing its segments blocks its parent dates conservatively', async () => {
  const f = await fixture(policy, flow, 10000);
  const existing = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07')
  );
  // Simulate a damaged legacy record without weakening the public write path.
  await db()
    .delete(hrLeaveSegment)
    .where(eq(hrLeaveSegment.requestId, existing.id));
  await assert.rejects(
    () => leaveCommand(f.employee, 'submit', application(f, '2030-01-07')),
    /overlap/i
  );
  const next = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-08')
  );
  assert.equal((await row(next.id)).status, 'pending');
});

test('a partially missing managed leave blocks the missing day without reserving twice', async () => {
  const f = await fixture(policy, flow, 10000);
  const existing = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', '2030-01-08')
  );
  await db()
    .delete(hrLeaveSegment)
    .where(
      and(
        eq(hrLeaveSegment.requestId, existing.id),
        eq(hrLeaveSegment.date, '2030-01-08')
      )
    );
  const before = (await balances(f.employee, { year: 2030 })).items[0]
    .reservedMinutes;
  await assert.rejects(
    () => leaveCommand(f.employee, 'submit', application(f, '2030-01-08')),
    /overlap/i
  );
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
    before
  );
  const next = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-09')
  );
  assert.equal((await row(next.id)).status, 'pending');
});

test('calendar refuses incomplete visible leave rather than hiding a missing day', async () => {
  const f = await fixture(policy, flow, 10000);
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', '2030-01-08')
  );
  assert.equal(
    (await calendar(f.employee, { month: '2030-01' })).items.length,
    1
  );
  const [missing] = await db()
    .select()
    .from(hrLeaveSegment)
    .where(
      and(
        eq(hrLeaveSegment.requestId, request.id),
        eq(hrLeaveSegment.date, '2030-01-08')
      )
    );
  await db().delete(hrLeaveSegment).where(eq(hrLeaveSegment.id, missing.id));
  const teamId = randomUUID(),
    emptyTeam = randomUUID(),
    now = Date.now();
  await db()
    .insert(hrScheduleTeam)
    .values(
      [teamId, emptyTeam].map((id, i) => ({
        id,
        companyId: f.admin.companyId,
        code: `IC${i}`,
        name: `Integrity ${i}`,
        status: 'active',
        version: 1,
        createdBy: f.admin.userId,
        createdAt: now,
        updatedAt: now,
      }))
    );
  await db().insert(hrScheduleTeamMember).values({
    id: randomUUID(),
    companyId: f.admin.companyId,
    teamId,
    personId: f.personId,
    startOn: '2030-01-08',
    endOn: '2030-01-08',
    status: 'active',
    version: 1,
    reason: 'Synthetic',
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  await assert.rejects(
    () => calendar(f.admin, { month: '2030-01', teamId }),
    /segments are incomplete or inconsistent/i
  );
  assert.equal(
    (await calendar(f.admin, { month: '2030-01', teamId: emptyTeam })).items
      .length,
    0
  );
  for (const ctx of [f.admin, f.employee])
    await assert.rejects(
      () => calendar(ctx, { month: '2030-01' }),
      /segments are incomplete or inconsistent/i
    );
  const foreign = await fixture();
  assert.equal(
    (await calendar(foreign.admin, { month: '2030-01' })).items.length,
    0
  );
  await db().insert(hrLeaveSegment).values(missing);
  assert.equal(
    (await calendar(f.employee, { month: '2030-01' })).items[0].segments.length,
    2
  );
});

test('concurrent distinct applications cannot spend the same balance and retry cannot reserve twice', async () => {
  const f = await fixture(policy, flow, 480);
  const a = application(f),
    b = application(f, '2030-01-08');
  const race = await Promise.allSettled([
    leaveCommand(f.employee, 'submit', a),
    leaveCommand(f.employee, 'submit', b),
  ]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  const winner = race[0].status === 'fulfilled' ? a : b;
  const replay = await leaveCommand(f.employee, 'submit', winner);
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
    480
  );
  await assert.rejects(
    () => leaveCommand(f.employee, 'submit', { ...winner, reason: 'Changed' }),
    /Idempotency/
  );
  const events = await db()
    .select()
    .from(hrLeaveLedger)
    .where(
      and(
        eq(hrLeaveLedger.requestId, replay.id),
        eq(hrLeaveLedger.kind, 'reserve')
      )
    );
  assert.equal(events.length, 1);
});

test('approval versus withdrawal and repeated rejection release or consume one reservation only', async () => {
  const f = await fixture();
  const request = await leaveCommand(f.employee, 'submit', application(f));
  const race = await Promise.allSettled([
    leaveCommand(f.employee, 'cancel', { id: request.id, version: 1 }),
    leaveCommand(f.r1, 'review', {
      id: request.id,
      version: 1,
      decision: 'approved',
      reason: 'Reviewed',
    }),
  ]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  const b = (await balances(f.employee, { year: 2030 })).items[0];
  assert.equal(b.reservedMinutes, 0);
  assert.equal(
    b.usedMinutes,
    (await row(request.id)).status === 'approved' ? 480 : 0
  );
  const reject = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-08')
  );
  await decide(f.r1, reject.id, 'rejected', 'Needs correction');
  await assert.rejects(() => decide(f.r1, reject.id, 'rejected'), /changed/);
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveLedger)
        .where(
          and(
            eq(hrLeaveLedger.requestId, reject.id),
            eq(hrLeaveLedger.kind, 'release')
          )
        )
    ).length,
    1
  );
  assert.equal(
    (await getLeaveRequests(f.employee, {})).items.find(
      (i: any) => i.id === reject.id
    )!.stages![0].status,
    'stopped'
  );
});

test('keyed withdrawal recovers the same result without crossing identities or releasing twice', async () => {
  const f = await fixture(),
    other = await fixture();
  const request = await leaveCommand(f.employee, 'submit', application(f));
  const input = { id: request.id, version: 1, idempotencyKey: randomUUID() };
  const attempts = await Promise.allSettled([
    leaveCommand(f.employee, 'cancel', input),
    leaveCommand(f.employee, 'cancel', input),
  ]);
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 2);
  assert.deepEqual(await leaveCommand(f.employee, 'cancel', input), {
    id: request.id,
  });
  await assert.rejects(leaveCommand(f.second, 'cancel', input));
  await assert.rejects(leaveCommand(other.employee, 'cancel', input));
  await assert.rejects(
    leaveCommand(f.employee, 'cancel', { ...input, version: 2 })
  );
  const events = await db()
    .select()
    .from(hrLeaveLedger)
    .where(eq(hrLeaveLedger.requestId, request.id));
  assert.equal(
    events.filter((entry: any) => entry.kind === 'release').length,
    1
  );
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
    0
  );
  const replacement = await coreCommand(f.admin, 'person.save', {
    fullName: 'Different synthetic person',
  });
  await db()
    .update(hrMembership)
    .set({ personId: replacement.id })
    .where(eq(hrMembership.id, f.employee.membershipId));
  const rebound = await getContext(f.employee.userId, f.admin.companyId);
  await assert.rejects(leaveCommand(rebound, 'cancel', input));
});

test('self approval, cross-company access, changed binding and revoked stage member are rejected', async () => {
  const f = await fixture(),
    other = await fixture();
  const request = await leaveCommand(f.employee, 'submit', application(f));
  await assert.rejects(() => decide(f.employee, request.id), /review|own/);
  await assert.rejects(() => decide(other.r1, request.id), /not found/);
  await assert.rejects(
    () => balances(f.second, { year: 2030, personId: f.personId }),
    /another employee/
  );
  await assert.rejects(
    () =>
      command(f.employee, 'policy.save', {
        definition: policy,
        idempotencyKey: randomUUID(),
      }),
    /Permission/
  );
  const member = (
    await db()
      .select()
      .from(hrMembership)
      .where(
        and(
          eq(hrMembership.companyId, f.admin.companyId),
          eq(hrMembership.userId, f.r1.userId)
        )
      )
  )[0];
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, member.id));
  await assert.rejects(() => decide(f.r1, request.id), /Membership/);
  await db()
    .update(hrMembership)
    .set({ personId: null })
    .where(eq(hrMembership.id, f.employee.membershipId));
  await assert.rejects(
    () => leaveCommand(f.employee, 'submit', application(f, '2030-01-08')),
    /Membership/
  );
  assert.equal((await row(request.id)).status, 'pending');
});

test('foreman nodes require every requested calendar date again at decision, including non-working gaps', async () => {
  const wf: LeaveWorkflowDefinition = {
    name: 'Supervisor',
    routes: [
      {
        name: 'All',
        leaveTypes: [],
        steps: [
          {
            name: 'Assigned supervisor',
            mode: 'any',
            approvers: { kind: 'foreman' },
          },
        ],
      },
    ],
  };
  const f = await fixture(policy, wf);
  const site = await coreCommand(f.admin, 'site.save', { name: 'Site' });
  const assignment = await coreCommand(f.admin, 'assignment.save', {
    personId: f.personId,
    siteId: site.id,
    foremanUserId: 'foreman',
    startOn: '2030-01-01',
    endOn: '2030-01-31',
  });
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-11', '2030-01-14')
  );
  await db()
    .update(hrAssignment)
    .set({ endOn: '2030-01-12' })
    .where(eq(hrAssignment.id, assignment.id));
  await assert.rejects(() => decide(f.foreman, request.id), /scope/);
  assert.equal(
    (await getLeaveRequests(f.foreman, { scope: 'review' })).items.length,
    0
  );
});

test('foreman scope includes actual segments outside the request business dates', async () => {
  const wf: LeaveWorkflowDefinition = {
    name: 'Supervisor',
    routes: [
      {
        name: 'All',
        leaveTypes: [],
        steps: [
          {
            name: 'Assigned supervisor',
            mode: 'any',
            approvers: { kind: 'foreman' },
          },
        ],
      },
    ],
  };
  const f = await fixture(policy, wf);
  const site = await coreCommand(f.admin, 'site.save', {
    name: 'Synthetic site',
  });
  await coreCommand(f.admin, 'assignment.save', {
    personId: f.personId,
    siteId: site.id,
    foremanUserId: 'foreman',
    startOn: '2030-01-07',
    endOn: '2030-01-07',
  });
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07')
  );
  // Synthetic future overnight segment, not reachable from current clients.
  await db()
    .update(hrLeaveSegment)
    .set({ date: '2030-01-08' })
    .where(eq(hrLeaveSegment.requestId, request.id));
  await assert.rejects(() => decide(f.foreman, request.id), /scope/);
  assert.equal(
    (await getLeaveRequests(f.foreman, { scope: 'review' })).items.length,
    0
  );
});

test('calendar finds a segment in the next month even when its parent date is earlier', async () => {
  const f = await fixture(policy, flow, 10000);
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-31')
  );
  // Synthetic future cross-midnight representation; no current public write
  // route permits creating this shape.
  await db()
    .update(hrLeaveSegment)
    .set({ date: '2030-02-01' })
    .where(eq(hrLeaveSegment.requestId, request.id));
  const result = await calendar(f.employee, { month: '2030-02' });
  const item = result.items.find((v) => v.id === request.id);
  assert.ok(item);
  assert.equal(item.segments[0]?.date, '2030-02-01');
  const teamId = randomUUID(),
    now = Date.now();
  await db().insert(hrScheduleTeam).values({
    id: teamId,
    companyId: f.admin.companyId,
    code: 'CROSS',
    name: 'Cross-month',
    status: 'active',
    version: 1,
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  await db().insert(hrScheduleTeamMember).values({
    id: randomUUID(),
    companyId: f.admin.companyId,
    teamId,
    personId: f.personId,
    startOn: '2030-02-01',
    endOn: '2030-02-01',
    status: 'active',
    version: 1,
    reason: 'Synthetic',
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  const team = await calendar(f.admin, { month: '2030-02', teamId });
  assert.deepEqual(
    team.items.find((v) => v.id === request.id)?.teamVisibleDates,
    ['2030-02-01']
  );
});

test('approved payroll protects an actual segment outside the parent request date', async () => {
  const f = await fixture(policy, flow, 10000);
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-31')
  );
  await db()
    .update(hrLeaveSegment)
    .set({ date: '2030-02-01' })
    .where(eq(hrLeaveSegment.requestId, request.id));
  const id = randomUUID(),
    now = Date.now();
  await db().insert(hrPayroll).values({
    id,
    companyId: f.admin.companyId,
    personId: f.personId,
    period: '2030-02',
    grossCents: 100000,
    paidCents: 0,
    status: 'approved',
    createdAt: now,
    updatedAt: now,
    createdBy: f.admin.userId,
  });
  await assert.rejects(() => decide(f.r1, request.id), /payroll/i);
  assert.equal((await row(request.id)).status, 'pending');
  await db()
    .update(hrPayroll)
    .set({ status: 'draft' })
    .where(eq(hrPayroll.id, id));
  // Moving a frozen segment was only a synthetic out-of-range probe. Payroll
  // becoming clear must not make the changed submitted interval approvable.
  await assert.rejects(
    () => decide(f.r1, request.id),
    /segments are incomplete or inconsistent/i
  );
  await db()
    .update(hrLeaveSegment)
    .set({ date: '2030-01-31' })
    .where(eq(hrLeaveSegment.requestId, request.id));
  await decide(f.r1, request.id);
  assert.equal((await row(request.id)).status, 'approved');
});

test('configuration and calendar obey private projections; inbox follows the current workflow stage', async () => {
  const f = await fixture();
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', '2030-01-09')
  );
  const config = await configuration(f.employee);
  assert.equal(config.people.length, 0);
  assert.equal(config.approvers.length, 0);
  assert.equal(config.workflows.length, 0);
  assert.ok(config.policies.every((p) => p.status === 'published'));
  assert.equal(
    (await calendar(f.second, { month: '2030-01' })).items.length,
    0
  );
  const team = await calendar(f.admin, { month: '2030-01' });
  assert.equal(team.items.length, 1);
  assert.equal('reason' in team.items[0], false);
  assert.equal((await getLeaveInboxCandidates(f.r1)).length, 1);
  assert.equal((await getLeaveInboxCandidates(f.r2)).length, 0);
  await decide(f.r1, request.id);
  assert.equal((await getLeaveInboxCandidates(f.r1)).length, 0);
  assert.equal((await getLeaveInboxCandidates(f.r2)).length, 1);
});

test('team calendar intersects membership on each day without crossing tenant or role scope', async () => {
  const f = await fixture();
  await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', '2030-01-09')
  );
  const teamA = randomUUID(),
    teamB = randomUUID(),
    now = Date.now();
  await db()
    .insert(hrScheduleTeam)
    .values([
      {
        id: teamA,
        companyId: f.admin.companyId,
        code: 'A',
        name: 'Team A',
        status: 'active',
        version: 1,
        createdBy: f.admin.userId,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: teamB,
        companyId: f.admin.companyId,
        code: 'B',
        name: 'Team B',
        status: 'active',
        version: 1,
        createdBy: f.admin.userId,
        createdAt: now,
        updatedAt: now,
      },
    ]);
  const member = (
    teamId: string,
    startOn: string,
    endOn: string,
    status: 'active' | 'cancelled' = 'active'
  ) => ({
    id: randomUUID(),
    companyId: f.admin.companyId,
    teamId,
    personId: f.personId,
    startOn,
    endOn,
    status,
    version: 1,
    reason: 'Synthetic',
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  await db()
    .insert(hrScheduleTeamMember)
    .values([
      member(teamA, '2030-01-07', '2030-01-07'),
      member(teamA, '2030-01-09', '2030-01-09'),
      member(teamB, '2030-01-08', '2030-01-08'),
      member(teamB, '2030-01-09', '2030-01-09', 'cancelled'),
    ]);
  const a = await calendar(f.admin, {
    month: '2030-01',
    teamId: teamA,
    leaveType: 'annual',
  });
  assert.deepEqual(a.items[0].teamVisibleDates, ['2030-01-07', '2030-01-09']);
  assert.equal(a.items[0].startOn, '2030-01-07');
  assert.equal(a.items[0].endOn, '2030-01-09');
  const b = await calendar(f.admin, { month: '2030-01', teamId: teamB });
  assert.deepEqual(b.items[0].teamVisibleDates, ['2030-01-08']);
  assert.equal(b.items[0].startOn, '2030-01-08');
  assert.equal(b.items[0].endOn, '2030-01-08');
  assert.ok(
    b.items[0].segments.every((segment) => segment.date === '2030-01-08')
  );
  assert.equal('unit' in b.items[0], false);
  if (b.items[0].durationMinutes !== undefined)
    assert.equal(
      b.items[0].durationMinutes,
      b.items[0].segments.reduce(
        (sum, segment) => sum + segment.chargeMinutes,
        0
      )
    );
  assert.equal(
    (
      await calendar(f.admin, {
        month: '2030-01',
        teamId: teamA,
        leaveType: 'sick',
      })
    ).items.length,
    0
  );
  assert.equal(
    (await calendar(f.admin, { month: '2030-02', teamId: teamA })).items.length,
    0
  );
  assert.equal(
    (await calendar(f.admin, { month: '2030-01', teamId: 'foreign-id' })).items
      .length,
    0
  );
  assert.equal(
    (await calendar(f.employee, { month: '2030-01' })).teams,
    undefined
  );
  await assert.rejects(
    calendar(f.employee, { month: '2030-01', teamId: teamA }),
    /Permission denied/
  );
  const foreign = await fixture();
  assert.equal(
    (await calendar(foreign.admin, { month: '2030-01', teamId: teamA })).items
      .length,
    0
  );
  assert.ok(
    !(await calendar(foreign.admin, { month: '2030-01' })).teams?.some(
      (team) => team.id === teamA
    )
  );
  const { GET } = await import('../src/routes/api/hr/leave-management');
  const { getAuth } = await import('../src/core/auth');
  const cookieFor = async (userId: string) => {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const name = (await (await getAuth()).$context).authCookies.sessionToken
      .name;
    return `${name}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  };
  const params = new URLSearchParams({
    companyId: f.admin.companyId,
    view: 'calendar',
    month: '2030-01',
    teamId: teamA,
    leaveType: 'annual',
  });
  const url = `http://localhost:3000/api/hr/leave-management?${params}`;
  const response = await GET({
    request: new Request(url, {
      headers: { cookie: await cookieFor(f.admin.userId) },
    }),
  });
  assert.equal(response.status, 200);
  const body: any = await response.json();
  assert.deepEqual(body.data.items[0].teamVisibleDates, [
    '2030-01-07',
    '2030-01-09',
  ]);
  // Force a real write after membership was read, before request rows return.
  // The final membership recheck must reject the entire stale HTTP response.
  const client = db().$client as any;
  let changedDuringRead = false;
  const transition = async () => {
    if (changedDuringRead) return;
    changedDuringRead = true;
    await db()
      .update(hrScheduleTeamMember)
      .set({
        status: 'cancelled',
        version: sql`${hrScheduleTeamMember.version}+1`,
      })
      .where(
        and(
          eq(hrScheduleTeamMember.companyId, f.admin.companyId),
          eq(hrScheduleTeamMember.teamId, teamA),
          eq(hrScheduleTeamMember.startOn, '2030-01-09')
        )
      );
  };
  const match = (query: string) =>
    query.toLowerCase().startsWith('select') &&
    query.includes('hr_leave_request') &&
    query.includes('hr_person');
  const cookie = await cookieFor(f.admin.userId);
  let staleResponse: Response;
  if (useD1) {
    const session = db().session,
      prepare = session.prepareQuery;
    session.prepareQuery = function (query: any, ...args: any[]) {
      const prepared = prepare.call(session, query, ...args);
      if (match(query.sql)) {
        const all = prepared.all.bind(prepared);
        prepared.all = async (...values: any[]) => {
          await transition();
          return all(...values);
        };
      }
      return prepared;
    };
    try {
      staleResponse = await GET({
        request: new Request(url, { headers: { cookie } }),
      });
    } finally {
      session.prepareQuery = prepare;
    }
  } else {
    const execute = client.execute;
    client.execute = async function (q: any) {
      const query = typeof q === 'string' ? q : q.sql;
      if (typeof query === 'string' && match(query)) await transition();
      return execute.call(client, q);
    };
    try {
      staleResponse = await GET({
        request: new Request(url, { headers: { cookie } }),
      });
    } finally {
      client.execute = execute;
    }
  }
  assert.equal(
    changedDuringRead,
    true,
    `interleaving did not run; HTTP ${staleResponse.status}: ${await staleResponse.clone().text()}`
  );
  assert.equal(staleResponse.status, 409);
  changedDuringRead = false;
  const revokeRole = async () => {
    if (changedDuringRead) return;
    changedDuringRead = true;
    await db()
      .update(hrMembership)
      .set({ active: false, version: sql`${hrMembership.version}+1` })
      .where(
        and(
          eq(hrMembership.companyId, f.admin.companyId),
          eq(hrMembership.userId, f.admin.userId)
        )
      );
  };
  if (useD1) {
    const session = db().session,
      prepare = session.prepareQuery;
    session.prepareQuery = function (query: any, ...args: any[]) {
      const prepared = prepare.call(session, query, ...args);
      if (match(query.sql)) {
        const all = prepared.all.bind(prepared);
        prepared.all = async (...values: any[]) => {
          await revokeRole();
          return all(...values);
        };
      }
      return prepared;
    };
    try {
      staleResponse = await GET({
        request: new Request(url, { headers: { cookie } }),
      });
    } finally {
      session.prepareQuery = prepare;
    }
  } else {
    const execute = client.execute;
    client.execute = async function (q: any) {
      const query = typeof q === 'string' ? q : q.sql;
      if (typeof query === 'string' && match(query)) await revokeRole();
      return execute.call(client, q);
    };
    try {
      staleResponse = await GET({
        request: new Request(url, { headers: { cookie } }),
      });
    } finally {
      client.execute = execute;
    }
  }
  assert.equal(changedDuringRead, true);
  assert.ok([403, 409].includes(staleResponse.status));
  await db()
    .update(hrMembership)
    .set({ active: true })
    .where(
      and(
        eq(hrMembership.companyId, f.admin.companyId),
        eq(hrMembership.userId, f.admin.userId)
      )
    );
  assert.equal(
    (
      await GET({
        request: new Request(url, {
          headers: { cookie: await cookieFor(f.employee.userId) },
        }),
      })
    ).status,
    403
  );
  await db().insert(hrTenantRolePolicy).values({
    id: randomUUID(),
    companyId: f.admin.companyId,
    role: 'hr',
    permissionsJson: '[]',
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  const downgraded = await getContext('reviewer1', f.admin.companyId);
  assert.equal(downgraded.permissions.includes('leave.manage'), false);
  assert.equal(
    (await calendar(downgraded, { month: '2030-01' })).teams,
    undefined
  );
  await assert.rejects(
    calendar(downgraded, { month: '2030-01', teamId: teamA }),
    /Permission denied/
  );
  assert.equal(
    (
      await GET({
        request: new Request(url, {
          headers: { cookie: await cookieFor('reviewer1') },
        }),
      })
    ).status,
    403
  );
});

test('assignment-scoped calendar viewers see a neutral on-leave entry without leave type or policy name', async () => {
  const f = await fixture({ ...policy, nameTranslations: { zh: '年假' } });
  const site = await coreCommand(f.admin, 'site.save', { name: 'Site' });
  await coreCommand(f.admin, 'assignment.save', {
    personId: f.personId,
    siteId: site.id,
    foremanUserId: 'foreman',
    startOn: '2030-01-01',
    endOn: '2030-01-31',
  });
  await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', '2030-01-08')
  );
  const [scoped] = (await calendar(f.foreman, { month: '2030-01' })).items;
  assert.ok(scoped);
  assert.equal(scoped.masked, true);
  assert.equal('leaveType' in scoped, false);
  assert.equal('policyName' in scoped, false);
  assert.equal('policyNameTranslations' in scoped, false);
  assert.equal(scoped.segments.length, 2);
  // A masked item must be omitted for every category; otherwise switching
  // filters reveals a teammate's confidential leave classification.
  for (const leaveType of ['annual', 'sick', 'unpaid', 'other'])
    assert.equal(
      (await calendar(f.foreman, { month: '2030-01', leaveType })).items.length,
      0
    );
  for (const ctx of [f.admin, f.employee, f.r1]) {
    const [item] = (await calendar(ctx, { month: '2030-01' })).items;
    assert.equal(item.leaveType, 'annual');
    assert.equal(item.policyName, policy.name);
    assert.deepEqual(item.policyNameTranslations, { zh: '年假' });
    assert.equal(item.masked, undefined);
    assert.equal(
      (await calendar(ctx, { month: '2030-01', leaveType: 'annual' })).items
        .length,
      1
    );
    assert.equal(
      (await calendar(ctx, { month: '2030-01', leaveType: 'sick' })).items
        .length,
      0
    );
  }
  assert.equal(
    (await calendar(f.second, { month: '2030-01', leaveType: 'annual' })).items
      .length,
    0
  );
  const foreign = await fixture();
  assert.equal(
    (await calendar(foreign.admin, { month: '2030-01', leaveType: 'annual' }))
      .items.length,
    0
  );
  await assert.rejects(
    calendar(f.admin, { month: '2030-01', leaveType: 'invalid' })
  );
  const { GET } = await import('../src/routes/api/hr/leave-management');
  const { getAuth } = await import('../src/core/auth');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.foreman.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  const params = new URLSearchParams({
    companyId: f.admin.companyId,
    view: 'calendar',
    month: '2030-01',
    leaveType: 'annual',
  });
  const response = await GET({
    request: new Request(
      `http://localhost:3000/api/hr/leave-management?${params}`,
      { headers: { cookie } }
    ),
  });
  assert.equal(response.status, 200);
  const body: any = await response.json();
  assert.equal(body.data.items.length, 0);
});

test('legacy adjustment retry reuses original key without applying twice and enforces permission', async () => {
  const f = await fixture(policy, flow, 0);
  const data = {
    personId: f.personId,
    policyId: f.policyId,
    year: 2025,
    version: 0,
    mode: 'adjust' as const,
    minutes: 60,
    reason: 'synthetic adjustment',
    idempotencyKey: randomUUID(),
  };
  const first = await command(f.admin, 'entitlement.adjust', data);
  const retry = await command(f.admin, 'entitlement.adjust', data);
  assert.equal(retry.id, first.id);
  const receiptQuery = {
    view: 'adjustmentReceipt',
    requestKey: data.idempotencyKey,
  };
  assert.deepEqual(await getLeaveManagement(f.admin, receiptQuery), first);
  await assert.rejects(() => getLeaveManagement(f.employee, receiptQuery));
  assert.ok(f.r1.permissions.includes('leave.entitlement'));
  await assert.rejects(() => getLeaveManagement(f.r1, receiptQuery));
  const other = await fixture(policy, flow, 0);
  await assert.rejects(() => getLeaveManagement(other.admin, receiptQuery));
  await assert.rejects(() =>
    getLeaveManagement(f.admin, { ...receiptQuery, requestKey: randomUUID() })
  );
  const balance = (await balances(f.employee, { year: 2025 })).items[0];
  assert.equal(balance.adjustedMinutes, 60);
  await assert.rejects(() =>
    command(f.admin, 'entitlement.adjust', { ...data, minutes: 120 })
  );
  await assert.rejects(() => command(f.employee, 'entitlement.adjust', data));
});

test('legacy adjustment HTTP lost response retries unchanged under current authorization', async () => {
  const f = await fixture(policy, flow, 0);
  const { GET, POST } = await import('../src/routes/api/hr/leave-management');
  const { getAuth } = await import('../src/core/auth');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function cookieFor(userId: string) {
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
  const adminCookie = await cookieFor(f.admin.userId);
  const employeeCookie = await cookieFor(f.employee.userId);
  const data = {
    personId: f.personId,
    policyId: f.policyId,
    year: 2025,
    version: 0,
    mode: 'adjust',
    minutes: 60,
    reason: 'synthetic',
    idempotencyKey: randomUUID(),
  };
  const post = (cookie: string, companyId: string, body = data) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/leave-management', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
          origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          companyId,
          action: 'entitlement.adjust',
          data: body,
        }),
      }),
    });
  assert.equal((await post(adminCookie, f.admin.companyId)).status, 200); // Discard response as though the network lost it.
  const getReceipt = (
    cookie: string,
    companyId: string,
    requestKey = data.idempotencyKey
  ) =>
    GET({
      request: new Request(
        'http://localhost:3000/api/hr/leave-management?' +
          new URLSearchParams({
            companyId,
            view: 'adjustmentReceipt',
            requestKey,
          }),
        { headers: { cookie } }
      ),
    });
  const receipt = await getReceipt(adminCookie, f.admin.companyId);
  assert.equal(receipt.status, 200);
  assert.match(receipt.headers.get('cache-control') ?? '', /no-store/);
  assert.deepEqual(Object.keys(((await receipt.json()) as any).data), ['id']);
  assert.equal(
    (await getReceipt(employeeCookie, f.admin.companyId)).status,
    403
  );
  assert.equal(
    (await getReceipt(adminCookie, f.admin.companyId, randomUUID())).status,
    404
  );
  assert.equal((await post(adminCookie, f.admin.companyId)).status, 200);
  assert.equal(
    (await balances(f.employee, { year: 2025 })).items[0].adjustedMinutes,
    60
  );
  assert.equal((await post(employeeCookie, f.admin.companyId)).status, 403);
  const other = await fixture();
  assert.equal((await post(adminCookie, other.admin.companyId)).status, 404);
  assert.equal(
    (await getReceipt(adminCookie, other.admin.companyId)).status,
    404
  );
  const q = db(),
    original = q.batch;
  const oldId = decodeURIComponent(adminCookie.split('=')[1]).split('.')[0];
  let revoked = false;
  q.batch = async function (statements: any[]) {
    if (!revoked) {
      revoked = true;
      await q.delete(session).where(eq(session.id, oldId));
    }
    return original.call(q, statements);
  };
  try {
    const rejected = await getReceipt(adminCookie, f.admin.companyId);
    assert.equal(revoked, true);
    assert.equal(rejected.status, 409);
    assert.equal(((await rejected.json()) as any).data, undefined);
  } finally {
    q.batch = original;
  }
  const freshCookie = await cookieFor(f.admin.userId);
  assert.equal((await getReceipt(freshCookie, f.admin.companyId)).status, 200);
});

test('monthly accrual needs confirmed employment and excludes partial, ended and interrupted months', async () => {
  const def = {
    ...policy,
    entitlementMode: 'monthly' as const,
    monthlyAccrualMinutes: 60,
  };
  const f = await fixture(def, flow, 0);
  assert.equal(
    (await balances(f.employee, { year: 2025 })).items[0].accrualDueMinutes,
    0
  );
  await assert.rejects(
    () =>
      command(f.admin, 'entitlement.adjust', {
        personId: f.personId,
        policyId: f.policyId,
        year: 2025,
        version: 0,
        mode: 'accrue',
        reason: 'Monthly close',
        idempotencyKey: randomUUID(),
      }),
    /employment/
  );
  for (const [startOn, endOn] of [
    ['2025-03-15', '2025-06-30'],
    ['2025-09-01', '2025-10-31'],
  ])
    await coreCommand(f.admin, 'employment.save', {
      personId: f.personId,
      employerName: 'Test employer',
      startOn,
      endOn,
      status: 'ended',
    });
  let b = (await balances(f.employee, { year: 2025 })).items[0];
  assert.equal(b.accrualDueMinutes, 300);
  await command(f.admin, 'entitlement.adjust', {
    personId: f.personId,
    policyId: f.policyId,
    year: 2025,
    version: b.version,
    mode: 'accrue',
    reason: 'Confirmed months',
    idempotencyKey: randomUUID(),
  });
  const revision = await command(f.admin, 'policy.save', {
    id: f.policyId,
    version: 2,
    definition: { ...def, monthlyAccrualMinutes: 120 },
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'policy.publish', {
    id: revision.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  b = (await balances(f.employee, { year: 2025 })).items[0];
  assert.equal(b.accruedMinutes, 300);
  assert.equal(b.accrualDueMinutes, 0);
});

test('annual zero grant is recorded once and policy publication cannot retroactively regrant', async () => {
  const def = {
    ...policy,
    entitlementMode: 'annual' as const,
    annualGrantStrategy: 'legacy_unrestricted' as const,
    annualGrantMinutes: 0,
  };
  const f = await fixture(def, flow, 0);
  await command(f.admin, 'entitlement.adjust', {
    personId: f.personId,
    policyId: f.policyId,
    year: 2025,
    version: 0,
    mode: 'accrue',
    reason: 'Annual close',
    idempotencyKey: randomUUID(),
  });
  const stored = (
    await db()
      .select()
      .from(hrLeaveBalance)
      .where(eq(hrLeaveBalance.personId, f.personId))
  )[0];
  assert.equal(stored.annualGranted, true);
  const revision = await command(f.admin, 'policy.save', {
    id: f.policyId,
    version: 2,
    definition: { ...def, annualGrantMinutes: 4800 },
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'policy.publish', {
    id: revision.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (await balances(f.employee, { year: 2025 })).items[0].accrualDueMinutes,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveLedger)
        .where(
          and(
            eq(hrLeaveLedger.balanceId, stored.id),
            eq(hrLeaveLedger.kind, 'grant')
          )
        )
    ).length,
    1
  );
});

test('pending request survives later policy publication and applies its frozen duration and unit', async () => {
  const f = await fixture();
  const request = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-01-07', undefined, { unit: 'half_day', halfDay: 'pm' })
  );
  const next = await command(f.admin, 'policy.save', {
    id: f.policyId,
    version: 2,
    definition: { ...policy, dailyMinutes: 360 },
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'policy.publish', {
    id: next.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await decide(f.r1, request.id);
  const stored = (
    await db()
      .select()
      .from(hrLeaveManagedRequest)
      .where(eq(hrLeaveManagedRequest.requestId, request.id))
  )[0];
  assert.equal(stored.durationMinutes, 240);
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].usedMinutes,
    240
  );
});

test('negative-balance policy is explicit; ordinary adjustment cannot consume reserved leave', async () => {
  const f = await fixture(policy, flow, 480);
  await leaveCommand(f.employee, 'submit', application(f));
  const b = (await balances(f.employee, { year: 2030 })).items[0];
  await assert.rejects(
    () =>
      command(f.admin, 'entitlement.adjust', {
        personId: f.personId,
        policyId: f.policyId,
        year: 2030,
        version: b.version,
        minutes: -1,
        reason: 'Invalid reduction',
        idempotencyKey: randomUUID(),
      }),
    /below reserved/
  );
  const g = await fixture({ ...policy, allowNegative: true }, flow, 0);
  await leaveCommand(g.employee, 'submit', application(g));
  assert.equal(
    (await balances(g.employee, { year: 2030 })).items[0].availableMinutes,
    -480
  );
});

test('explicit any/all approver lists cannot silently shrink after revocation or include the applicant', async () => {
  for (const mode of ['all', 'any'] as const) {
    const wf: LeaveWorkflowDefinition = {
      name: 'Explicit list',
      routes: [
        {
          name: 'Default',
          leaveTypes: [],
          steps: [
            {
              name: 'All named reviewers',
              mode,
              approvers: { kind: 'users', userIds: ['reviewer1', 'reviewer2'] },
            },
          ],
        },
      ],
    };
    const f = await fixture(policy, wf);
    await db()
      .update(hrMembership)
      .set({ active: false })
      .where(eq(hrMembership.id, f.r2.membershipId));
    const input = application(f);
    const { reason, idempotencyKey, ...data } = input;
    const p = await preview(f.employee, data);
    assert.equal(p.canSubmit, false);
    assert.match(p.blockers.join(' '), /Every explicitly specified/);
    await assert.rejects(
      () => leaveCommand(f.employee, 'submit', input),
      /Every explicitly specified/
    );
    assert.equal(
      (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
      0
    );
  }
  const wf: LeaveWorkflowDefinition = {
    name: 'Self named',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'Self plus HR',
            mode: 'all',
            approvers: { kind: 'users', userIds: ['applicant', 'reviewer1'] },
          },
        ],
      },
    ],
  };
  const f = await fixture(policy, wf);
  await assert.rejects(
    () => leaveCommand(f.employee, 'submit', application(f)),
    /Every explicitly specified/
  );
});

test('old companies accept explicit day units and old requests stay legacy after policy publication', async () => {
  const f = await fixture();
  await db()
    .update(hrLeavePolicy)
    .set({ isCurrent: false })
    .where(eq(hrLeavePolicy.id, f.policyId));
  const raw = application(f);
  delete (raw as any).policyId;
  const legacy = await leaveCommand(f.employee, 'submit', {
    ...raw,
    unit: 'day',
  });
  assert.deepEqual(
    await leaveCommand(f.employee, 'submit', { ...raw, unit: 'day' }),
    legacy
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveManagedRequest)
        .where(eq(hrLeaveManagedRequest.requestId, legacy.id))
    ).length,
    0
  );
  await db()
    .update(hrLeavePolicy)
    .set({ isCurrent: true })
    .where(eq(hrLeavePolicy.id, f.policyId));
  assert.deepEqual(
    await leaveCommand(f.employee, 'submit', { ...raw, unit: 'day' }),
    legacy
  );
  await decide(f.r1, legacy.id);
  assert.equal((await row(legacy.id)).status, 'approved');
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].usedMinutes,
    0
  );
});

test('24:00 ends a same-day interval and a 31-day request stays inside D1 parameter limits', async () => {
  const f = await fixture({
    ...policy,
    dailyMinutes: 60,
    dayStartTime: '23:00',
    workWeek: [1, 2, 3, 4, 5, 6, 7],
  });
  const p = await preview(f.employee, {
    leaveType: 'annual',
    policyId: f.policyId,
    startOn: '2030-03-01',
    endOn: '2030-03-01',
    unit: 'hours',
    startTime: '23:59',
    endTime: '24:00',
  });
  assert.equal(p.canSubmit, true);
  assert.equal(p.durationMinutes, 1);
  const single = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-03-01', undefined, {
      unit: 'hours',
      startTime: '23:59',
      endTime: '24:00',
    })
  );
  await leaveCommand(f.employee, 'cancel', { id: single.id, version: 1 });
  const all = await leaveCommand(
    f.employee,
    'submit',
    application(f, '2030-03-01', '2030-03-31')
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveSegment)
        .where(eq(hrLeaveSegment.requestId, all.id))
    ).length,
    31
  );
  assert.equal(
    (await balances(f.employee, { year: 2030 })).items[0].reservedMinutes,
    1860
  );
});

test('completed reviewer history stays readable and the same reviewer receives a fresh next-stage inbox item', async () => {
  const wf: LeaveWorkflowDefinition = {
    name: 'Repeated reviewer',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'Initial',
            mode: 'any',
            approvers: { kind: 'users', userIds: ['reviewer1'] },
          },
          {
            name: 'Final',
            mode: 'any',
            approvers: { kind: 'users', userIds: ['reviewer1'] },
          },
        ],
      },
    ],
  };
  const f = await fixture(policy, wf);
  const request = await leaveCommand(f.employee, 'submit', application(f));
  const { mobileInbox, markMobileNoticeRead } =
    await import('../src/server/hr/mobile-inbox');
  const { notificationView, notificationSource } =
    await import('../src/server/hr/notifications/inbox');
  const first = (await mobileInbox(f.r1)).items.find(
    (i) => i.sourceId === request.id
  )!;
  await markMobileNoticeRead(f.r1, { id: first.id });
  const firstWeb = (await notificationView(f.r1, { fresh: true })).items.find(
    (i) => i.sourceId === request.id
  )!;
  assert.equal(firstWeb.id, first.id);
  assert.ok(firstWeb.readAt);
  await decide(f.r1, request.id);
  const second = (await mobileInbox(f.r1)).items.find(
    (i) => i.sourceId === request.id
  )!;
  assert.notEqual(second.id, first.id);
  assert.equal(second.readAt, null);
  const secondWeb = (await notificationView(f.r1, { fresh: true })).items.find(
    (i) => i.sourceId === request.id
  )!;
  assert.equal(secondWeb.id, second.id);
  assert.equal(secondWeb.readAt, null);
  await assert.rejects(notificationSource(f.r1, first.id), /sourceUnavailable/);
  await decide(f.r1, request.id);
  const history = await getLeaveRequests(f.r1, {
    scope: 'review',
    status: 'approved',
  });
  assert.equal(history.items.length, 1);
  assert.equal(history.items[0].canReview, false);
});

test('leave HTTP balances, calendar, preview and capabilities withhold results after session revocation', async () => {
  const f = await fixture();
  const { GET } = await import('../src/routes/api/hr/leave-management');
  const { getAuth } = await import('../src/core/auth');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const base = 'http://localhost:3000/api/hr/leave-management';
  const scenarios = [
    { view: 'balances', year: '2030' },
    { view: 'calendar', month: '2030-01' },
    {
      view: 'preview',
      leaveType: 'annual',
      policyId: f.policyId,
      startOn: '2030-01-07',
      endOn: '2030-01-07',
      unit: 'day',
    },
    { view: 'capabilities', formats: 'fixed-v1' },
  ];
  for (const scenario of scenarios) {
    const id = randomUUID();
    await db()
      .insert(session)
      .values({
        id,
        token: id,
        userId: f.employee.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(id)
      .digest('base64');
    const cookie = `${cookieName}=${encodeURIComponent(`${id}.${signature}`)}`;
    const url = `${base}?${new URLSearchParams({ companyId: f.admin.companyId, ...scenario })}`;
    const request = () => new Request(url, { headers: { cookie } });
    assert.equal(
      (await GET({ request: request() })).status,
      200,
      scenario.view
    );
    const q = db(),
      original = q.batch;
    let revoked = false;
    q.batch = async function (statements: any[]) {
      if (!revoked) {
        revoked = true;
        await q.delete(session).where(eq(session.id, id));
      }
      return original.call(q, statements);
    };
    try {
      const response = await GET({ request: request() });
      assert.equal(revoked, true, scenario.view);
      assert.equal(response.status, 409, scenario.view);
      assert.equal(
        ((await response.json()) as any).data,
        undefined,
        scenario.view
      );
    } finally {
      q.batch = original;
    }
  }
});

test('management HTTP enforces session/CSRF/company boundaries and localizes preview blockers', async () => {
  const f = await fixture();
  const { GET, POST } = await import('../src/routes/api/hr/leave-management');
  const { getAuth } = await import('../src/core/auth');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.employee.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  const url = 'http://localhost:3000/api/hr/leave-management';
  const discover = async (
    formats: string,
    withCookie = true,
    companyId = f.admin.companyId
  ) =>
    GET({
      request: new Request(
        `${url}?${new URLSearchParams({ companyId, view: 'capabilities', formats })}`,
        {
          headers: withCookie ? { cookie } : {},
        }
      ),
    });
  assert.equal((await discover('fixed-v1', false)).status, 401);
  const negotiated = await discover('roster-v2,fixed-v1');
  assert.equal(negotiated.status, 200);
  assert.deepEqual((await negotiated.json()).data, {
    supportedFormats: ['fixed-v1'],
    selectedFormat: 'fixed-v1',
    roster: { read: false, submit: false },
  });
  const unsupported = await discover('roster-v2');
  assert.equal((await unsupported.json()).data.selectedFormat, null);
  assert.equal((await discover('fixed-v1,fixed-v1')).status, 400);
  assert.equal(
    (
      await GET({
        request: new Request(url + '?companyId=' + f.admin.companyId),
      })
    ).status,
    401
  );
  const post = (headers: Record<string, string>, data: any) =>
    POST({
      request: new Request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(data),
      }),
    });
  const body = {
    companyId: f.admin.companyId,
    action: 'calendar.save',
    data: {
      version: 0,
      definition: {
        timezone: 'Asia/Singapore',
        holidays: [],
        workingDates: [],
      },
      idempotencyKey: randomUUID(),
    },
  };
  assert.equal(
    (await post({ cookie, origin: 'https://attacker.invalid' }, body)).status,
    403
  );
  assert.equal((await post({ cookie }, body)).status, 403);
  const params = new URLSearchParams({
    companyId: f.admin.companyId,
    view: 'preview',
    leaveType: 'annual',
    policyId: f.policyId,
    startOn: '2030-12-31',
    endOn: '2031-01-01',
  });
  const res = await GET({
    request: new Request(`${url}?${params}`, {
      headers: { cookie, 'x-hr-locale': 'zh' },
    }),
  });
  assert.equal(res.status, 200);
  const result = await res.json();
  assert.equal(result.data.canSubmit, false);
  assert.ok(result.data.blockers.some((s: string) => s.includes('自然年')));
  const foreign = await fixture();
  const inaccessible = await createCompany('reviewer1', {
    name: 'Inaccessible capability tenant',
  });
  assert.equal((await discover('fixed-v1', true, inaccessible.id)).status, 403);
  assert.equal(
    (
      await GET({
        request: new Request(
          `${url}?companyId=${foreign.admin.companyId}&view=balances&year=2030&personId=${f.personId}`,
          { headers: { cookie } }
        ),
      })
    ).status,
    403
  );
});

test('finance cannot bypass private leave balances or reasons through workspace audit and timeline', async () => {
  const f = await fixture();
  await coreCommand(f.admin, 'member.save', {
    email: 'finance@m1.example.test',
    role: 'finance',
  });
  const finance = await getContext('finance', f.admin.companyId);
  const request = await leaveCommand(f.employee, 'submit', application(f));
  await decide(f.r1, request.id, 'approved', 'Private approval reason');
  const { getWorkspace } = await import('../src/modules/hr/core/workspace');
  const financeView = await getWorkspace(finance, {
    audit: true,
    timeline: 'all',
  });
  assert.equal(
    financeView.auditLogs.some((r: any) =>
      ['leave', 'leaveManagement'].includes(r.entityType)
    ),
    false
  );
  assert.equal(
    financeView.timeline.some((r: any) => r.sourceType === 'leave'),
    false
  );
  const adminView = await getWorkspace(f.admin, {
    audit: true,
    timeline: 'all',
  });
  assert.ok(
    adminView.auditLogs.some((r: any) => r.entityType === 'leaveManagement')
  );
  const hrView = await getWorkspace(f.r1, { audit: true, timeline: 'all' });
  assert.ok(
    hrView.auditLogs.some((r: any) => r.entityType === 'leaveManagement')
  );
  assert.ok(hrView.timeline.some((r: any) => r.sourceId === request.id));
});

test('an employment change between monthly planning and atomic application cannot over-accrue', async () => {
  const f = await fixture(
    { ...policy, entitlementMode: 'monthly', monthlyAccrualMinutes: 60 },
    flow,
    0
  );
  const employment = await coreCommand(f.admin, 'employment.save', {
    personId: f.personId,
    employerName: 'Confirmed employer',
    startOn: '2025-01-01',
    status: 'active',
  });
  const { balancePlan, balanceSteps } =
    await import('../src/modules/hr/leave-management/balances');
  const { atomic } = await import('../src/core/db/atomic');
  const storedPolicy = (
    await db()
      .select()
      .from(hrLeavePolicy)
      .where(eq(hrLeavePolicy.id, f.policyId))
  )[0];
  const plan = await balancePlan(f.admin, f.personId, storedPolicy, 2025);
  assert.equal(plan.accrue, 720);
  await db()
    .update(hrEmployment)
    .set({ endOn: '2025-06-30', status: 'ended' })
    .where(eq(hrEmployment.id, employment.id));
  await assert.rejects(
    () => atomic((q) => balanceSteps(f.admin, plan, q)),
    /Employment changed/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveBalance)
        .where(eq(hrLeaveBalance.personId, f.personId))
    ).length,
    0
  );
  const fresh = await balancePlan(f.admin, f.personId, storedPolicy, 2025);
  assert.equal(fresh.accrue, 360);
  await atomic((q) => balanceSteps(f.admin, fresh, q));
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveBalance)
        .where(eq(hrLeaveBalance.personId, f.personId))
    )[0].accruedMinutes,
    360
  );
});

test('annual accrual follows the company year at the UTC year boundary', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 31, 16, 30) });
  try {
    const f = await fixture(
      {
        ...policy,
        entitlementMode: 'annual',
        annualGrantMinutes: 480,
        annualGrantStrategy: 'legacy_unrestricted',
      },
      flow,
      0
    );
    assert.equal(
      (await balances(f.employee, { year: 2027 })).items[0].accrualDueMinutes,
      480
    );
    await command(f.admin, 'entitlement.adjust', {
      personId: f.personId,
      policyId: f.policyId,
      year: 2027,
      version: 0,
      mode: 'accrue',
      reason: 'New company year',
      idempotencyKey: randomUUID(),
    });
    const saved = (
      await db()
        .select()
        .from(hrLeaveBalance)
        .where(eq(hrLeaveBalance.personId, f.personId))
    )[0];
    assert.equal(saved.annualGranted, true);
    assert.equal(saved.grantedMinutes, 480);
    assert.equal(
      (await balances(f.employee, { year: 2027 })).items[0].accrualDueMinutes,
      0
    );
  } finally {
    t.mock.timers.reset();
  }
});

test('employment policy handles inclusive end, future starts and gaps without changing legacy policies', async () => {
  const { evaluateEligibility } =
    await import('../src/modules/hr/leave-management/eligibility');
  const rule = {
    mode: 'all' as const,
    personIds: [],
    departmentIds: [],
    positionIds: [],
    requireEmployment: true,
    waitingDays: 0,
  };
  const facts = { departmentIds: [], positionIds: [] };
  const period = (
    id: string,
    startOn: string,
    endOn: string | null,
    status = 'active'
  ) => ({ id, version: 1, startOn, endOn, status });
  const check = (
    rows: ReturnType<typeof period>[],
    start: string,
    end: string,
    configured = true
  ) =>
    evaluateEligibility(
      configured ? rule : undefined,
      'p',
      facts,
      rows,
      start,
      end
    );
  const scheduled = [period('one', '2030-01-10', '2030-01-31')];
  assert.deepEqual(check(scheduled, '2030-01-31', '2030-01-31'), []);
  assert.deepEqual(check(scheduled, '2030-01-31', '2030-02-01'), [
    'employment_required',
  ]);
  assert.deepEqual(check(scheduled, '2030-01-09', '2030-01-10'), [
    'employment_required',
  ]);
  assert.deepEqual(check([], '2030-01-10', '2030-01-10'), [
    'employment_required',
  ]);
  assert.deepEqual(check([], '2030-01-10', '2030-01-10', false), []);
  assert.deepEqual(check(scheduled, '2030-01-31', '2030-02-01', false), []);
  const contiguous = [...scheduled, period('two', '2030-02-01', null)];
  assert.deepEqual(check(contiguous, '2030-01-31', '2030-02-01'), []);
  const gap = [...scheduled, period('two', '2030-02-02', null)];
  assert.deepEqual(check(gap, '2030-01-31', '2030-02-02'), [
    'employment_required',
  ]);
  assert.deepEqual(check(gap, '2030-02-02', '2030-02-03'), []);
  assert.deepEqual(
    check(
      [period('one', '2030-01-10', null, 'ended')],
      '2030-01-10',
      '2030-01-10'
    ),
    ['employment_required']
  );
});

test('advisory employment end warning preserves legacy and configured submission behavior', async () => {
  const f = await fixture();
  const input = {
    leaveType: 'annual',
    policyId: f.policyId,
    startOn: '2030-01-21',
    endOn: '2030-01-21',
    unit: 'day',
  };
  assert.equal((await preview(f.employee, input)).employmentEndConflict, false);
  const employment = await coreCommand(f.admin, 'employment.save', {
    personId: f.personId,
    employerName: 'Synthetic employer',
    startOn: '2020-01-01',
    endOn: '2030-01-20',
    status: 'active',
  });
  const inside = await preview(f.employee, {
    ...input,
    startOn: '2030-01-20',
    endOn: '2030-01-20',
  });
  assert.equal(inside.employmentEndConflict, false);
  const outside = await preview(f.employee, input);
  assert.equal(outside.employmentEndConflict, true);
  assert.equal(outside.canSubmit, true, JSON.stringify(outside.blockers));
  const applied = await leaveCommand(f.employee, 'submit', {
    ...input,
    reason: 'Synthetic test',
    idempotencyKey: randomUUID(),
    previewFingerprint: outside.previewFingerprint,
  });
  assert.ok(applied.id);
  await coreCommand(f.admin, 'employment.save', {
    personId: f.personId,
    employerName: 'Synthetic rehire',
    startOn: '2030-01-21',
    status: 'active',
  });
  assert.equal((await preview(f.employee, input)).employmentEndConflict, false);
  await db()
    .update(hrLeavePolicy)
    .set({ isCurrent: false })
    .where(eq(hrLeavePolicy.id, f.policyId));
  const legacyInput = {
    leaveType: 'annual',
    startOn: '2030-01-21',
    endOn: '2030-01-21',
    unit: 'day',
  };
  assert.equal(
    (await preview(f.employee, legacyInput)).employmentEndConflict,
    false
  );
  await db()
    .update(hrEmployment)
    .set({ endOn: '2030-01-18', status: 'ended' })
    .where(eq(hrEmployment.id, employment.id));
  const gap = await preview(f.employee, {
    ...legacyInput,
    startOn: '2030-01-18',
    endOn: '2030-01-21',
  });
  assert.equal(gap.employmentEndConflict, true);
  assert.equal(gap.managed, false);
  assert.equal(gap.canSubmit, true);
});

test('test-only roster discovery is tenant, policy, person and review scoped', async () => {
  const { getLeaveManagement } =
    await import('../src/modules/hr/leave-management');
  const { hrPerson } = await import('../src/config/db/hr-core-schema');
  const previous = process.env.HR_ROSTER_LEAVE_TEST_GATE;
  try {
    const f = await fixture();
    const other = await fixture();
    await db()
      .update(hrLeavePolicy)
      .set({
        definitionJson: JSON.stringify({
          ...policy,
          calculation: {
            mode: 'roster',
            publicHolidays: 'exclude',
            breaks: 'exclude',
            restDays: 'exclude',
            halfDay: 'paid_minutes',
          },
        }),
      })
      .where(
        and(
          eq(hrLeavePolicy.companyId, f.admin.companyId),
          eq(hrLeavePolicy.id, f.policyId)
        )
      );
    delete process.env.HR_ROSTER_LEAVE_TEST_GATE;
    const off: any = await getLeaveManagement(f.employee, {
      view: 'capabilities',
      formats: 'fixed-v1,roster-v2',
    });
    assert.equal(off.selectedFormat, 'fixed-v1');
    assert.equal(off.roster.submit, false);
    process.env.HR_ROSTER_LEAVE_TEST_GATE = '1';
    const employee: any = await getLeaveManagement(f.employee, {
      view: 'capabilities',
      formats: 'fixed-v1,roster-v2',
    });
    assert.equal(employee.companyId, f.admin.companyId);
    assert.equal(employee.userId, f.employee.userId);
    assert.equal(employee.selectedFormat, 'roster-v2');
    assert.equal(employee.roster.read, true);
    assert.equal(employee.roster.submit, true);
    assert.deepEqual(employee.rosterPolicyIds, [f.policyId]);
    const reviewer: any = await getLeaveManagement(f.r1, {
      view: 'capabilities',
      formats: 'fixed-v1,roster-v2',
    });
    assert.equal(reviewer.roster.read, true);
    assert.equal(reviewer.roster.review, true);
    assert.equal(reviewer.roster.submit, false);
    assert.deepEqual(reviewer.rosterPolicyIds, []);
    const roleId = randomUUID(),
      timestamp = Date.now();
    await db()
      .insert(hrTenantRolePolicy)
      .values({
        id: roleId,
        companyId: f.admin.companyId,
        role: 'hr',
        permissionsJson: JSON.stringify(['leave.entitlement']),
        version: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    const entitlementHr = await getContext('reviewer1', f.admin.companyId);
    const revocationReviewer: any = await getLeaveManagement(entitlementHr, {
      view: 'capabilities',
      formats: 'fixed-v1,roster-v2',
    });
    assert.equal(revocationReviewer.roster.read, true);
    assert.equal(revocationReviewer.roster.review, false);
    assert.equal(revocationReviewer.roster.revocationReview, true);
    assert.equal(revocationReviewer.roster.submit, false);
    await db()
      .update(hrMembership)
      .set({ role: 'employee' })
      .where(
        and(
          eq(hrMembership.companyId, f.admin.companyId),
          eq(hrMembership.userId, 'reviewer1')
        )
      );
    await assert.rejects(() =>
      getLeaveManagement(entitlementHr, {
        view: 'capabilities',
        formats: 'fixed-v1,roster-v2',
      })
    );
    const revokedHr = await getContext('reviewer1', f.admin.companyId);
    const revoked: any = await getLeaveManagement(revokedHr, {
      view: 'capabilities',
      formats: 'fixed-v1,roster-v2',
    });
    assert.equal(revoked.roster.revocationReview, false);
    assert.equal(revoked.roster.read, false);
    const otherTenant: any = await getLeaveManagement(other.employee, {
      view: 'capabilities',
      formats: 'roster-v2',
    });
    assert.equal(otherTenant.selectedFormat, null);
    assert.equal(otherTenant.roster.read, false);
    await db()
      .update(hrPerson)
      .set({ status: 'inactive' })
      .where(
        and(
          eq(hrPerson.companyId, f.admin.companyId),
          eq(hrPerson.id, f.personId)
        )
      );
    const inactive: any = await getLeaveManagement(f.employee, {
      view: 'capabilities',
      formats: 'roster-v2',
    });
    assert.equal(inactive.roster.submit, false);
    assert.equal(inactive.selectedFormat, null);
    await db()
      .update(hrMembership)
      .set({ active: false })
      .where(
        and(
          eq(hrMembership.companyId, f.admin.companyId),
          eq(hrMembership.userId, f.employee.userId)
        )
      );
    await assert.rejects(() =>
      getLeaveManagement(f.employee, {
        view: 'capabilities',
        formats: 'fixed-v1,roster-v2',
      })
    );
  } finally {
    if (previous === undefined) delete process.env.HR_ROSTER_LEAVE_TEST_GATE;
    else process.env.HR_ROSTER_LEAVE_TEST_GATE = previous;
  }
});
