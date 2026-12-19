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

// This suite creates its own database; never read or reuse a runtime/private fixture.
const dir = await mkdtemp(join(tmpdir(), 'workpass-tenant-workflows-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-tenant-workflow-test-secret',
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
const useD1 = process.env.HR_TENANT_WORKFLOWS_D1 === '1';
// Load the application before opening the local D1 bridge so lengthy module
// transformation does not leave its connection idle. db() is lazy.
if (useD1) process.env.DATABASE_PROVIDER = 'd1';
const { envConfigs } = await import('../src/config');
assert.equal(envConfigs.database_url, `file:${dir}/test.db`);
assert.equal(envConfigs.database_provider, useD1 ? 'd1' : 'sqlite');
const { db } = await import('../src/core/db');
const { atomic, AtomicGuardError } = await import('../src/core/db/atomic');
const { user, session } = await import('../src/config/db/schema');
const { hrCompany, hrMembership, hrPerson, hrAuditLog } =
  await import('../src/config/db/hr-core-schema');
const { hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const {
  hrLeaveWorkflow,
  hrLeaveManagedRequest,
  hrLeaveBalance,
  hrLeaveLedger,
} = await import('../src/config/db/hr-leave-management-schema');
const { createCompany, coreCommand, getContext } =
  await import('../src/modules/hr/core');
const {
  leaveManagementCommand: command,
  preview,
  configuration,
} = await import('../src/modules/hr/leave-management');
const { loadApplicantFacts } =
  await import('../src/modules/hr/leave-management/workflow-resolution');
const { leaveCommand, getLeaveRequests } =
  await import('../src/modules/hr/leave');
if (useD1) await import('../src/routes/api/hr/leave-management');
let disposeD1: (() => Promise<void>) | undefined;
if (useD1) {
  const { useLocalD1 } = await import('./helpers/local-d1');
  disposeD1 = await useLocalD1(dir, process.env.DATABASE_URL!);
}
for (const id of [
  'tw-owner',
  'tw-applicant',
  'tw-second',
  'tw-reviewer',
  'tw-reviewer2',
  'tw-extra',
]) {
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@tenant-workflow.example.test` });
}
after(async () => {
  await disposeD1?.();
  await cleanupHrTest(dir, useD1 ? undefined : db());
});

const policy: LeavePolicyDefinition = {
  code: 'ANNUAL',
  name: 'Tenant annual policy',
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
const step = (userId = 'tw-reviewer') => ({
  name: 'Review',
  mode: 'any' as const,
  approvers: { kind: 'users' as const, userIds: [userId] },
});
const roleFlow = (): LeaveWorkflowDefinition => ({
  name: 'Shared flow name',
  routes: [
    {
      name: 'Employee route',
      leaveTypes: [],
      applicant: {
        mode: 'all',
        rules: [{ field: 'role', values: ['employee'] }],
      },
      steps: [step()],
    },
    { name: 'Fallback route', leaveTypes: [], steps: [step('tw-reviewer2')] },
  ],
});
const legacyFlow = (): LeaveWorkflowDefinition => ({
  name: 'Legacy workflow',
  routes: [{ name: 'Legacy fallback', leaveTypes: [], steps: [step()] }],
});
async function fixture(
  build: (personId: string) => LeaveWorkflowDefinition = roleFlow
) {
  const company = await createCompany('tw-owner', {
    name: `Tenant ${randomUUID()}`,
  });
  const admin = await getContext('tw-owner', company.id);
  const applicant = await coreCommand(admin, 'person.save', {
    fullName: 'Same employee name',
    personnelCode: 'EMP001',
  });
  const second = await coreCommand(admin, 'person.save', {
    fullName: 'Second employee',
  });
  const reviewer = await coreCommand(admin, 'person.save', {
    fullName: 'Employee reviewer',
  });
  for (const [id, role, personId] of [
    ['tw-applicant', 'employee', applicant.id],
    ['tw-second', 'employee', second.id],
    ['tw-reviewer', 'hr', null],
    ['tw-reviewer2', 'employee', reviewer.id],
  ] as const) {
    await coreCommand(admin, 'member.save', {
      email: `${id}@tenant-workflow.example.test`,
      role,
      personId,
    });
  }
  const definition = build(applicant.id);
  const workflow = await command(admin, 'workflow.save', {
    definition,
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'workflow.publish', {
    id: workflow.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const savedPolicy = await command(admin, 'policy.save', {
    definition: policy,
    idempotencyKey: randomUUID(),
  });
  await command(admin, 'policy.publish', {
    id: savedPolicy.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  for (const personId of [applicant.id, second.id]) {
    await command(admin, 'entitlement.adjust', {
      personId,
      policyId: savedPolicy.id,
      year: 2030,
      version: 0,
      minutes: 10000,
      reason: 'Isolated fixture allocation',
      idempotencyKey: randomUUID(),
    });
  }
  return {
    admin,
    employee: await getContext('tw-applicant', company.id),
    second: await getContext('tw-second', company.id),
    reviewer: await getContext('tw-reviewer', company.id),
    reviewer2: await getContext('tw-reviewer2', company.id),
    personId: applicant.id,
    reviewerPersonId: reviewer.id,
    policyId: savedPolicy.id,
    workflowId: workflow.id,
    definition,
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const input = (f: Fixture, startOn = '2030-01-07') => ({
  leaveType: 'annual' as const,
  policyId: f.policyId,
  startOn,
  endOn: startOn,
});
const submit = async (
  f: Fixture,
  extra: Record<string, unknown> = {},
  startOn = '2030-01-07'
) => {
  const p = await preview(f.employee, input(f, startOn));
  return leaveCommand(f.employee, 'submit', {
    ...input(f, startOn),
    previewFingerprint: p.previewFingerprint,
    reason: 'Isolated request',
    idempotencyKey: randomUUID(),
    ...extra,
  });
};
const requestRow = async (id: string) =>
  (
    await db().select().from(hrLeaveRequest).where(eq(hrLeaveRequest.id, id))
  )[0];
const managedRow = async (id: string) =>
  (
    await db()
      .select()
      .from(hrLeaveManagedRequest)
      .where(eq(hrLeaveManagedRequest.requestId, id))
  )[0];
const companyRows = async (table: any, companyId: string) =>
  db().select().from(table).where(eq(table.companyId, companyId));
const conflict = (error: unknown) =>
  !!error &&
  typeof error === 'object' &&
  'status' in error &&
  error.status === 409;

async function changeRole(f: Fixture, role: 'finance' | 'employee') {
  await db()
    .update(hrMembership)
    .set({ role, version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.employee.membershipId));
  f.employee = await getContext('tw-applicant', f.admin.companyId);
}

test('same-named tenant workflows select actual employee person and tenant-local role without leaking configuration', async () => {
  const f = await fixture((personId) => ({
    name: 'Shared flow name',
    routes: [
      {
        name: 'Named employee',
        leaveTypes: ['annual'],
        minMinutes: 480,
        maxMinutes: 480,
        applicant: {
          mode: 'all',
          rules: [
            { field: 'personId', values: [personId] },
            { field: 'role', values: ['employee'] },
          ],
        },
        steps: [step()],
      },
      ...roleFlow().routes,
    ],
  }));
  const g = await fixture();
  await changeRole(g, 'finance');
  const named = await preview(f.employee, input(f));
  assert.equal(named.canSubmit, true);
  assert.equal(named.workflowMatch?.routeName, 'Named employee');
  assert.equal(named.workflowMatch?.routeIndex, 1);
  assert.equal(named.workflowMatch?.fallback, false);
  assert.deepEqual(
    named.workflowMatch?.conditions.find((c) => c.field === 'personId')?.actual,
    [f.personId]
  );
  assert.deepEqual(
    named.workflowMatch?.conditions.find((c) => c.field === 'role')?.actual,
    ['employee']
  );
  const second = await preview(f.second, input(f));
  assert.equal(second.workflowMatch?.routeName, 'Employee route');
  const otherTenant = await preview(g.employee, input(g));
  assert.equal(otherTenant.workflowMatch?.routeName, 'Fallback route');
  assert.equal(otherTenant.workflowMatch?.fallback, true);
  assert.notEqual(named.workflowId, otherTenant.workflowId);
  const config = await configuration(f.admin);
  assert.ok(config.people.some((person) => person.id === f.personId));
  assert.ok(config.people.every((person) => person.id !== g.personId));
  assert.ok(config.workflows.every((workflow) => workflow.id !== g.workflowId));
});

test('tenant-specific applicant routes survive publication changes through independent approval and balance settlement', async () => {
  const first = await fixture((personId) => ({
    name: 'Tenant-specific journey',
    routes: [
      {
        name: 'Named worker: two stages',
        leaveTypes: [],
        applicant: {
          mode: 'all',
          rules: [{ field: 'personId', values: [personId] }],
        },
        steps: [step('tw-reviewer'), step('tw-owner')],
      },
      {
        name: 'Other workers: one stage',
        leaveTypes: [],
        steps: [step('tw-owner')],
      },
    ],
  }));
  const otherTenant = await fixture(() => ({
    name: 'Tenant-specific journey',
    routes: [
      {
        name: 'Other tenant: one stage',
        leaveTypes: [],
        steps: [step('tw-reviewer2')],
      },
    ],
  }));
  // A disabled payslip is a separate self-service permission and must not block leave.
  const { setEmployeePayslipAccess } =
    await import('../src/modules/hr/core/employee-login');
  await setEmployeePayslipAccess(first.admin, {
    personId: first.personId,
    membershipId: first.employee.membershipId,
    version: first.employee.authorization.membershipVersion,
    enabled: false,
  });
  first.employee = await getContext(
    first.employee.userId,
    first.admin.companyId
  );
  assert.equal(first.employee.selfPayslipEnabled, false);
  const namedPreview = await preview(first.employee, input(first));
  const secondPreview = await preview(first.second, input(first));
  const otherPreview = await preview(otherTenant.employee, input(otherTenant));
  assert.equal(
    namedPreview.workflowMatch?.routeName,
    'Named worker: two stages'
  );
  assert.equal(
    secondPreview.workflowMatch?.routeName,
    'Other workers: one stage'
  );
  assert.equal(
    otherPreview.workflowMatch?.routeName,
    'Other tenant: one stage'
  );
  assert.notEqual(namedPreview.workflowId, otherPreview.workflowId);
  const named = await submit(first);
  const second = await leaveCommand(first.second, 'submit', {
    ...input(first),
    previewFingerprint: secondPreview.previewFingerprint,
    reason: 'Second synthetic employee',
    idempotencyKey: randomUUID(),
  });
  const other = await submit(otherTenant);
  const snapshot = JSON.parse((await managedRow(named.id)).snapshotJson);
  assert.equal(snapshot.workflowMatch.routeName, 'Named worker: two stages');
  assert.deepEqual(
    snapshot.stages.map((stage: any) =>
      stage.approvers.map((a: any) => a.userId)
    ),
    [['tw-reviewer'], ['tw-owner']]
  );
  const balanceFor = async (f: Fixture, personId: string) =>
    (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (balance: any) => balance.personId === personId
    );
  assert.equal((await balanceFor(first, first.personId)).reservedMinutes, 480);
  await assert.rejects(
    () =>
      leaveCommand(first.employee, 'review', {
        id: named.id,
        version: 1,
        decision: 'approved',
        reason: 'Self approval',
      }),
    /own|review|scope/i
  );
  await assert.rejects(
    () =>
      leaveCommand(first.admin, 'review', {
        id: named.id,
        version: 1,
        decision: 'approved',
        reason: 'Premature second stage',
      }),
    /review|scope/i
  );
  await assert.rejects(() =>
    leaveCommand(otherTenant.reviewer, 'review', {
      id: named.id,
      version: 1,
      decision: 'approved',
      reason: 'Wrong tenant',
    })
  );
  assert.equal((await requestRow(named.id)).status, 'pending');
  await replaceWorkflow(first, {
    name: 'Changed after submission',
    routes: [
      { name: 'New fallback', leaveTypes: [], steps: [step('tw-owner')] },
    ],
  });
  await leaveCommand(first.reviewer, 'review', {
    id: named.id,
    version: (await requestRow(named.id)).version,
    decision: 'approved',
    reason: 'First-stage review',
  });
  assert.equal((await requestRow(named.id)).status, 'pending');
  assert.equal((await balanceFor(first, first.personId)).reservedMinutes, 480);
  assert.equal((await balanceFor(first, first.personId)).usedMinutes, 0);
  await leaveCommand(first.admin, 'review', {
    id: named.id,
    version: (await requestRow(named.id)).version,
    decision: 'approved',
    reason: 'Final review',
  });
  assert.equal((await requestRow(named.id)).status, 'approved');
  assert.equal((await balanceFor(first, first.personId)).reservedMinutes, 0);
  assert.equal((await balanceFor(first, first.personId)).usedMinutes, 480);
  assert.equal(
    JSON.parse((await managedRow(named.id)).snapshotJson).workflowMatch
      .routeName,
    'Named worker: two stages'
  );
  await leaveCommand(first.admin, 'review', {
    id: second.id,
    version: (await requestRow(second.id)).version,
    decision: 'rejected',
    reason: 'Synthetic rejection',
  });
  assert.equal((await requestRow(second.id)).status, 'rejected');
  assert.equal(
    (await balanceFor(first, first.second.personId!)).reservedMinutes,
    0
  );
  assert.equal(
    (await balanceFor(first, first.second.personId!)).usedMinutes,
    0
  );
  await leaveCommand(otherTenant.reviewer2, 'review', {
    id: other.id,
    version: (await requestRow(other.id)).version,
    decision: 'approved',
    reason: 'Other tenant review',
  });
  assert.equal((await requestRow(other.id)).status, 'approved');
  assert.equal(
    (await balanceFor(otherTenant, otherTenant.personId)).reservedMinutes,
    0
  );
  assert.equal(
    (await balanceFor(otherTenant, otherTenant.personId)).usedMinutes,
    480
  );
});

test('applicant facts in request bodies are rejected instead of overriding authoritative routing', async () => {
  const f = await fixture();
  for (const forged of [
    { role: 'admin' },
    { applicant: { role: ['admin'] } },
    { departmentId: 'forged-department' },
    { personId: f.second.personId },
  ]) {
    await assert.rejects(
      () => preview(f.employee, { ...input(f), ...forged }),
      /Unrecognized key/
    );
    await assert.rejects(() => submit(f, forged), /Unrecognized key/);
  }
  assert.equal(
    (await companyRows(hrLeaveRequest, f.admin.companyId)).length,
    0
  );
  const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
    (b: any) => b.personId === f.personId
  );
  assert.equal(balance.reservedMinutes, 0);
});

test('any applicant-conditioned flow requires a preview fingerprint even when fallback matches; old definitions remain compatible', async () => {
  const f = await fixture();
  await changeRole(f, 'finance');
  const p = await preview(f.employee, input(f));
  assert.equal(p.workflowMatch?.fallback, true);
  await assert.rejects(
    () =>
      leaveCommand(f.employee, 'submit', {
        ...input(f),
        reason: 'Missing confirmation',
        idempotencyKey: randomUUID(),
      }),
    conflict
  );
  assert.equal(
    (await companyRows(hrLeaveRequest, f.admin.companyId)).length,
    0
  );
  const old = await fixture(legacyFlow);
  const saved = await leaveCommand(old.employee, 'submit', {
    ...input(old),
    reason: 'Legacy caller without preview',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await requestRow(saved.id)).status, 'pending');
  assert.equal(
    JSON.parse((await managedRow(saved.id)).snapshotJson).routeName,
    'Legacy fallback'
  );
});

test('changing the actual applicant role rejects a stale preview without reserving funds; a fresh preview can submit exactly once', async () => {
  const f = await fixture();
  const old = await preview(f.employee, input(f));
  await changeRole(f, 'finance');
  await assert.rejects(
    () =>
      leaveCommand(f.employee, 'submit', {
        ...input(f),
        previewFingerprint: old.previewFingerprint,
        reason: 'Stale facts',
        idempotencyKey: randomUUID(),
      }),
    conflict
  );
  assert.equal(
    (await companyRows(hrLeaveRequest, f.admin.companyId)).length,
    0
  );
  const fresh = await preview(f.employee, input(f));
  assert.notEqual(fresh.previewFingerprint, old.previewFingerprint);
  assert.equal(fresh.workflowMatch?.routeName, 'Fallback route');
  const data = {
    ...input(f),
    previewFingerprint: fresh.previewFingerprint,
    reason: 'Confirmed facts',
    idempotencyKey: randomUUID(),
  };
  const [one, two] = await Promise.all([
    leaveCommand(f.employee, 'submit', data),
    leaveCommand(f.employee, 'submit', data),
  ]);
  assert.equal(one.id, two.id);
  const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
    (b: any) => b.personId === f.personId
  );
  assert.equal(balance.reservedMinutes, 480);
  const ledger = await companyRows(hrLeaveLedger, f.admin.companyId);
  assert.equal(
    ledger.filter(
      (entry: any) => entry.requestId === one.id && entry.kind === 'reserve'
    ).length,
    1
  );
});

test('approver rename during leave submission rolls back reservation and retry freezes the current name', async () => {
  const f = await fixture();
  const p = await preview(f.employee, input(f));
  const data = {
    ...input(f),
    previewFingerprint: p.previewFingerprint,
    reason: 'Synthetic request',
    idempotencyKey: randomUUID(),
  };
  const q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    const isSubmission = statements.some((statement) =>
      statement.toSQL?.().sql?.includes('insert into "hr_leave_request"')
    );
    if (!injected && isSubmission) {
      injected = true;
      await q
        .update(user)
        .set({ name: 'Updated synthetic approver' })
        .where(eq(user.id, f.reviewer.userId));
    }
    return original.call(q, statements);
  };
  try {
    await assert.rejects(
      () => leaveCommand(f.employee, 'submit', data),
      (error: unknown) =>
        error instanceof AtomicGuardError &&
        /Approval candidates changed/.test(error.message)
    );
    assert.equal(injected, true);
  } catch (error) {
    await q
      .update(user)
      .set({ name: 'tw-reviewer' })
      .where(eq(user.id, f.reviewer.userId));
    throw error;
  } finally {
    q.batch = original;
  }
  assert.equal(
    (await companyRows(hrLeaveRequest, f.admin.companyId)).length,
    0
  );
  assert.equal(
    (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    ).reservedMinutes,
    0
  );
  assert.equal(
    (await companyRows(hrOperationReceipt, f.admin.companyId)).filter(
      (r: any) => r.requestKey === data.idempotencyKey
    ).length,
    0
  );
  const refreshed = await preview(f.employee, input(f));
  const result = await leaveCommand(f.employee, 'submit', {
    ...data,
    previewFingerprint: refreshed.previewFingerprint,
  });
  const frozen = JSON.parse((await managedRow(result.id)).snapshotJson);
  assert.equal(
    frozen.stages[0].approvers[0].name,
    'Updated synthetic approver'
  );
  assert.equal(
    (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    ).reservedMinutes,
    480
  );
  await q
    .update(user)
    .set({ name: 'tw-reviewer' })
    .where(eq(user.id, f.reviewer.userId));
});

test('published revisions do not change frozen route reasons, applicant facts, or approvers on an in-flight request', async () => {
  const f = await fixture();
  const p = await preview(f.employee, input(f));
  const saved = await submit(f);
  const before = JSON.parse((await managedRow(saved.id)).snapshotJson);
  assert.deepEqual(before.workflowMatch, p.workflowMatch);
  assert.deepEqual(
    before.applicantFacts,
    (await loadApplicantFacts(f.admin, f.personId)).facts
  );
  const replacement = await command(f.admin, 'workflow.save', {
    id: f.workflowId,
    version: 2,
    definition: legacyFlow(),
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'workflow.publish', {
    id: replacement.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await changeRole(f, 'finance');
  const historical = (await getLeaveRequests(f.employee, {})).items.find(
    (row: any) => row.id === saved.id
  )!;
  assert.deepEqual(historical.workflowMatch, p.workflowMatch);
  assert.equal(historical.workflowRevision, 1);
  assert.equal(historical.stages?.[0].approvers[0].userId, 'tw-reviewer');
  assert.equal(
    (await preview(f.employee, input(f, '2030-01-08'))).routeName,
    'Legacy fallback'
  );
  assert.deepEqual(
    JSON.parse((await managedRow(saved.id)).snapshotJson),
    before
  );
});

test('inactive linked employee approvers cannot receive new tasks or approve their already frozen task', async () => {
  const f = await fixture(() => ({
    name: 'Explicit employee approval',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  const saved = await submit(f);
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  const p = await preview(f.employee, input(f, '2030-01-08'));
  assert.equal(p.canSubmit, false);
  assert.match(p.blockers.join(' '), /eligible|specified approver/);
  await assert.rejects(
    () =>
      leaveCommand(f.reviewer2, 'review', {
        id: saved.id,
        version: 1,
        decision: 'approved',
        reason: 'Inactive reviewer attempt',
      }),
    /review|scope|inactive/i
  );
  assert.equal((await requestRow(saved.id)).status, 'pending');
  const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
    (b: any) => b.personId === f.personId
  );
  assert.equal(balance.reservedMinutes, 480);
  assert.equal(balance.usedMinutes, 0);

  // Publishing a new route must not silently change the pending request.
  const replacement = await command(f.admin, 'workflow.save', {
    id: f.workflowId,
    version: 2,
    definition: legacyFlow(),
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'workflow.publish', {
    id: replacement.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    () =>
      leaveCommand(f.reviewer, 'review', {
        id: saved.id,
        version: 1,
        decision: 'approved',
        reason: 'Not assigned',
      }),
    /review|scope|assigned/i
  );
  assert.equal((await requestRow(saved.id)).status, 'pending');

  await leaveCommand(f.employee, 'cancel', { id: saved.id, version: 1 });
  assert.equal((await requestRow(saved.id)).status, 'cancelled');
  const afterCancel = (
    await companyRows(hrLeaveBalance, f.admin.companyId)
  ).find((b: any) => b.personId === f.personId);
  assert.equal(afterCancel.reservedMinutes, 0);
  assert.equal(afterCancel.usedMinutes, 0);
  const resubmitted = await submit(f);
  await leaveCommand(f.reviewer, 'review', {
    id: resubmitted.id,
    version: 1,
    decision: 'approved',
    reason: 'Reviewed',
  });
  assert.equal((await requestRow(resubmitted.id)).status, 'approved');
  const afterApproval = (
    await companyRows(hrLeaveBalance, f.admin.companyId)
  ).find((b: any) => b.personId === f.personId);
  assert.equal(afterApproval.reservedMinutes, 0);
  assert.equal(afterApproval.usedMinutes, 480);
});

for (const mode of ['any', 'all'] as const) {
  test(`an unavailable approver in an ${mode} stage does not change its quorum`, async () => {
    const f = await fixture(() => ({
      name: 'Two reviewers',
      routes: [
        {
          name: 'Default',
          leaveTypes: [],
          steps: [
            {
              name: 'Review',
              mode,
              approvers: {
                kind: 'users',
                userIds: ['tw-reviewer', 'tw-reviewer2'],
              },
            },
          ],
        },
      ],
    }));
    const saved = await submit(f);
    const { ownApprovalAvailability } =
      await import('../src/modules/hr/leave-management/approval-availability');
    assert.equal(
      (await ownApprovalAvailability(f.employee, saved.id)).status,
      'not_detected'
    );
    await assert.rejects(
      ownApprovalAvailability(f.reviewer, saved.id),
      /not found/i
    );
    await db()
      .update(hrPerson)
      .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
      .where(eq(hrPerson.id, f.reviewerPersonId));
    assert.equal(
      (await ownApprovalAvailability(f.employee, saved.id)).status,
      mode === 'all' ? 'needs_attention' : 'not_detected'
    );
    await leaveCommand(f.reviewer, 'review', {
      id: saved.id,
      version: 1,
      decision: 'approved',
      reason: 'Active reviewer',
    });
    const result = await requestRow(saved.id);
    assert.equal(result.status, mode === 'any' ? 'approved' : 'pending');
    assert.equal(
      (await ownApprovalAvailability(f.employee, saved.id)).status,
      mode === 'any' ? 'unknown' : 'needs_attention'
    );
    let balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    );
    assert.equal(balance.reservedMinutes, mode === 'any' ? 0 : 480);
    assert.equal(balance.usedMinutes, mode === 'any' ? 480 : 0);
    if (mode === 'all') {
      await leaveCommand(f.employee, 'cancel', {
        id: saved.id,
        version: result.version,
      });
      balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
        (b: any) => b.personId === f.personId
      );
      assert.equal((await requestRow(saved.id)).status, 'cancelled');
      assert.equal(balance.reservedMinutes, 0);
      assert.equal(balance.usedMinutes, 0);
    }
  });
}

test('approval availability ignores a completed countersigner who later becomes unavailable', async () => {
  const { ownApprovalAvailability } =
    await import('../src/modules/hr/leave-management/approval-availability');
  const f = await fixture(() => ({
    name: 'Countersign',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'Both',
            mode: 'all',
            approvers: {
              kind: 'users',
              userIds: ['tw-reviewer', 'tw-reviewer2'],
            },
          },
        ],
      },
    ],
  }));
  const request = await submit(f);
  await leaveCommand(f.reviewer, 'review', {
    id: request.id,
    version: 1,
    decision: 'approved',
    reason: 'Synthetic review',
  });
  await db()
    .update(hrMembership)
    .set({ active: false, version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.reviewer.membershipId));
  assert.equal(
    (await ownApprovalAvailability(f.employee, request.id)).status,
    'not_detected'
  );
  const remaining = await requestRow(request.id);
  assert.equal(remaining.status, 'pending');
  await leaveCommand(f.reviewer2, 'review', {
    id: request.id,
    version: remaining.version,
    decision: 'approved',
    reason: 'Synthetic review',
  });
  assert.equal((await requestRow(request.id)).status, 'approved');
});

test('approval availability HTTP is limited to the employee and current tenant', async () => {
  const { GET } = await import('../src/routes/api/hr/mobile/leave');
  const { getAuth } = await import('../src/core/auth');
  const f = await fixture(() => ({
    name: 'Availability',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  const other = await fixture();
  const saved = await submit(f);
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const cookie = async (userId: string) => {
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
  };
  const owner = await cookie(f.employee.userId);
  const second = await cookie(f.second.userId);
  const get = (companyId: string, signed?: string, version = '1') =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/mobile/leave?${new URLSearchParams({ companyId, view: 'approval-availability', requestId: saved.id, version })}`,
        { headers: signed ? { cookie: signed } : {} }
      ),
    });
  const initial = await get(f.admin.companyId, owner);
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get('cache-control'), 'private, no-store');
  assert.equal((await initial.json()).data.status, 'not_detected');
  await db()
    .update(hrPerson)
    .set({ status: 'inactive' })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  const blocked = await get(f.admin.companyId, owner);
  assert.equal(blocked.status, 200);
  assert.equal((await blocked.json()).data.status, 'needs_attention');
  assert.equal((await get(f.admin.companyId, owner, '999')).status, 409);
  assert.notEqual((await get(f.admin.companyId, second)).status, 200);
  assert.notEqual((await get(other.admin.companyId, owner)).status, 200);
  assert.notEqual((await get(f.admin.companyId)).status, 200);
  await db()
    .update(hrLeaveManagedRequest)
    .set({ snapshotJson: '{}' })
    .where(eq(hrLeaveManagedRequest.requestId, saved.id));
  assert.equal(
    (await (await get(f.admin.companyId, owner)).json()).data.status,
    'unknown'
  );
});

test('a partially approved request can be withdrawn and resubmitted after its next approver leaves', async () => {
  const f = await fixture(() => ({
    name: 'Two-stage approval',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [step(), step('tw-reviewer2')],
      },
    ],
  }));
  const original = await submit(f);
  await leaveCommand(f.reviewer, 'review', {
    id: original.id,
    version: 1,
    decision: 'approved',
    reason: 'First stage approved',
  });
  const old = await requestRow(original.id);
  assert.equal(old.status, 'pending');
  assert.equal((await managedRow(original.id)).currentStep, 1);
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  await assert.rejects(
    () =>
      leaveCommand(f.reviewer2, 'review', {
        id: original.id,
        version: old.version,
        decision: 'approved',
        reason: 'Inactive attempt',
      }),
    /review|scope|inactive/i
  );
  const replacement = await command(f.admin, 'workflow.save', {
    id: f.workflowId,
    version: 2,
    definition: legacyFlow(),
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'workflow.publish', {
    id: replacement.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    () =>
      leaveCommand(f.reviewer, 'review', {
        id: original.id,
        version: old.version,
        decision: 'approved',
        reason: 'Wrong stage',
      }),
    /review|scope|assigned/i
  );
  await leaveCommand(f.employee, 'cancel', {
    id: original.id,
    version: old.version,
  });
  assert.equal((await requestRow(original.id)).status, 'cancelled');
  let balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
    (b: any) => b.personId === f.personId
  );
  assert.equal(balance.reservedMinutes, 0);
  assert.equal(balance.usedMinutes, 0);
  const next = await submit(f);
  assert.notEqual(next.id, original.id);
  assert.equal((await managedRow(next.id)).currentStep, 0);
  assert.equal((await requestRow(next.id)).status, 'pending');
  balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
    (b: any) => b.personId === f.personId
  );
  assert.equal(balance.reservedMinutes, 480);
  assert.equal(balance.usedMinutes, 0);
  await leaveCommand(f.reviewer, 'review', {
    id: next.id,
    version: 1,
    decision: 'approved',
    reason: 'New request reviewed',
  });
  assert.equal((await requestRow(next.id)).status, 'approved');
  balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
    (b: any) => b.personId === f.personId
  );
  assert.equal(balance.reservedMinutes, 0);
  assert.equal(balance.usedMinutes, 480);
});

test('draft preview is manager-only, uses selected actual person, rejects foreign people, and does not persist', async () => {
  const f = await fixture();
  const other = await fixture();
  const tables = [
    hrLeaveWorkflow,
    hrLeaveRequest,
    hrOperationReceipt,
    hrAuditLog,
  ];
  const counts = await Promise.all(
    tables.map((table) =>
      companyRows(table, f.admin.companyId).then((rows) => rows.length)
    )
  );
  const data = {
    definition: f.definition,
    personId: f.personId,
    leaveType: 'annual',
    durationMinutes: 480,
    startOn: '2030-01-07',
    endOn: '2030-01-07',
  };
  const actual = (await command(f.admin, 'workflow.preview', data)) as any;
  assert.equal(actual.match.routeName, 'Employee route');
  assert.deepEqual(
    actual.match.conditions.find((condition: any) => condition.field === 'role')
      .actual,
    ['employee']
  );
  await assert.rejects(
    () => command(f.employee, 'workflow.preview', data),
    /Permission/
  );
  await assert.rejects(
    () =>
      command(f.admin, 'workflow.preview', {
        ...data,
        personId: other.personId,
      }),
    /inactive|company|found/i
  );
  await assert.rejects(
    () => command(f.admin, 'workflow.preview', { ...data, role: 'admin' }),
    /Unrecognized key/
  );
  assert.deepEqual(
    await Promise.all(
      tables.map((table) =>
        companyRows(table, f.admin.companyId).then((rows) => rows.length)
      )
    ),
    counts
  );
});

test('HTTP workflow draft preview rejects revoked sessions and changed applicant or approver facts', async () => {
  const { POST } = await import('../src/routes/api/hr/leave-management');
  const { getAuth } = await import('../src/core/auth');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  for (const change of [
    'session',
    'applicant',
    'approver',
    'approver-name',
  ] as const) {
    const f = await fixture();
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.admin.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    let cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
    const request = () =>
      new Request('http://localhost:3000/api/hr/leave-management', {
        method: 'POST',
        headers: {
          cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: f.admin.companyId,
          action: 'workflow.preview',
          data: {
            definition: f.definition,
            personId: f.personId,
            leaveType: 'annual',
            durationMinutes: 480,
            startOn: '2030-01-07',
            endOn: '2030-01-07',
          },
        }),
      });
    const normal = await POST({ request: request() });
    assert.equal(normal.status, 200, change);
    assert.equal((await normal.json()).data.match.routeName, 'Employee route');
    const guardedTables = [
      hrLeaveWorkflow,
      hrLeaveRequest,
      hrLeaveManagedRequest,
      hrLeaveBalance,
      hrLeaveLedger,
      hrOperationReceipt,
      hrAuditLog,
    ];
    const counts = await Promise.all(
      guardedTables.map((table) =>
        companyRows(table, f.admin.companyId).then((rows) => rows.length)
      )
    );
    const q = db(),
      original = q.batch;
    let injected = false;
    q.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        if (change === 'session')
          await q.delete(session).where(eq(session.id, token));
        if (change === 'applicant')
          await q
            .update(hrMembership)
            .set({ role: 'foreman', version: sql`${hrMembership.version}+1` })
            .where(eq(hrMembership.id, f.employee.membershipId));
        if (change === 'approver')
          await q
            .update(hrMembership)
            .set({ active: false, version: sql`${hrMembership.version}+1` })
            .where(eq(hrMembership.id, f.reviewer.membershipId));
        if (change === 'approver-name')
          await q
            .update(user)
            .set({ name: 'Updated synthetic approver' })
            .where(eq(user.id, f.reviewer.userId));
      }
      return original.call(q, statements);
    };
    try {
      const stale = await POST({ request: request() });
      assert.equal(injected, true, change);
      assert.equal(stale.status, 409, change);
      assert.equal((await stale.json()).data, undefined, change);
    } finally {
      q.batch = original;
    }
    assert.deepEqual(
      await Promise.all(
        guardedTables.map((table) =>
          companyRows(table, f.admin.companyId).then((rows) => rows.length)
        )
      ),
      counts
    );
    if (change === 'session') {
      const fresh = randomUUID();
      await q.insert(session).values({
        id: fresh,
        token: fresh,
        userId: f.admin.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
      const freshSignature = createHmac('sha256', process.env.AUTH_SECRET!)
        .update(fresh)
        .digest('base64');
      cookie = `${cookieName}=${encodeURIComponent(`${fresh}.${freshSignature}`)}`;
    }
    const retry = await POST({ request: request() });
    assert.equal(retry.status, 200, change);
    const refreshed = (await retry.json()).data;
    if (change === 'applicant')
      assert.equal(refreshed.match.routeName, 'Fallback route');
    if (change === 'approver') assert.equal(refreshed.canSubmit, false);
    if (change === 'approver-name')
      assert.equal(
        refreshed.stages[0].approvers[0].name,
        'Updated synthetic approver'
      );
    if (change === 'approver-name')
      await q
        .update(user)
        .set({ name: 'tw-reviewer' })
        .where(eq(user.id, f.reviewer.userId));
    if (change === 'session')
      assert.equal(refreshed.match.routeName, 'Employee route');
  }
});

test('publishing a workflow cannot reference another tenant employee or approver', async () => {
  const f = await fixture();
  const other = await fixture();
  const invalid = roleFlow();
  invalid.routes[0].applicant = {
    mode: 'all',
    rules: [{ field: 'personId', values: [other.personId] }],
  };
  const draft = await command(f.admin, 'workflow.save', {
    definition: invalid,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    () =>
      command(f.admin, 'workflow.publish', {
        id: draft.id,
        version: 1,
        idempotencyKey: randomUUID(),
      }),
    /inactive|company|attribute|found/i
  );
  const stored = (await companyRows(hrLeaveWorkflow, f.admin.companyId)).find(
    (r: any) => r.id === draft.id
  );
  assert.equal(stored.status, 'draft');
  assert.equal(stored.isCurrent, false);
  assert.equal(
    (await companyRows(hrLeaveWorkflow, f.admin.companyId)).find(
      (r: any) => r.isCurrent
    )?.id,
    f.workflowId
  );
  await db().insert(hrMembership).values({
    id: randomUUID(),
    companyId: other.admin.companyId,
    userId: 'tw-extra',
    role: 'hr',
    active: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  const foreignApprover = legacyFlow();
  foreignApprover.routes[0].steps = [step('tw-extra')];
  const badApproverDraft = await command(f.admin, 'workflow.save', {
    definition: foreignApprover,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    () =>
      command(f.admin, 'workflow.publish', {
        id: badApproverDraft.id,
        version: 1,
        idempotencyKey: randomUUID(),
      }),
    /approver|company/i
  );
});

test('applicant fact guards reject changed membership and roll back every write in the batch', async () => {
  const f = await fixture();
  const plan = await loadApplicantFacts(f.admin, f.personId);
  const original = (
    await db()
      .select()
      .from(hrCompany)
      .where(eq(hrCompany.id, f.admin.companyId))
  )[0];
  await changeRole(f, 'finance');
  await assert.rejects(
    () =>
      atomic((q) => [
        q
          .update(hrCompany)
          .set({ name: 'Must roll back' })
          .where(eq(hrCompany.id, f.admin.companyId)),
        ...plan.guards(),
      ]),
    /Applicant details changed/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrCompany)
        .where(eq(hrCompany.id, f.admin.companyId))
    )[0].name,
    original.name
  );
  const fresh = await loadApplicantFacts(f.admin, f.personId);
  assert.deepEqual(fresh.facts.role, ['finance']);
  await atomic(() => fresh.guards());
});

test('an absent applicant membership becoming present invalidates the captured empty-role facts', async () => {
  const f = await fixture();
  const unbound = await coreCommand(f.admin, 'person.save', {
    fullName: 'No initial membership',
  });
  const plan = await loadApplicantFacts(f.admin, unbound.id);
  assert.deepEqual(plan.facts.role, []);
  await coreCommand(f.admin, 'member.save', {
    email: 'tw-extra@tenant-workflow.example.test',
    role: 'employee',
    personId: unbound.id,
  });
  await assert.rejects(
    () => atomic(() => plan.guards()),
    /Applicant details changed/
  );
  assert.deepEqual((await loadApplicantFacts(f.admin, unbound.id)).facts.role, [
    'employee',
  ]);
});

async function organizationUnit(
  f: Fixture,
  kind: 'department' | 'position' | 'group',
  name: string
) {
  const { organizationCommand } =
    await import('../src/modules/hr/organization');
  return (await organizationCommand(f.admin, 'unit.save', {
    version: 0,
    kind,
    name,
    active: true,
  })) as { id: string; version: number };
}
async function organizationProfile(
  f: Fixture,
  personId: string,
  version: number,
  values: {
    departmentId?: string | null;
    positionId?: string | null;
    groupIds?: string[];
  }
) {
  const { organizationCommand } =
    await import('../src/modules/hr/organization');
  return organizationCommand(f.admin, 'person.save', {
    personId,
    version,
    departmentId: null,
    positionId: null,
    groupIds: [],
    ...values,
  });
}
async function replaceWorkflow(
  f: Fixture,
  definition: LeaveWorkflowDefinition
) {
  const saved = await command(f.admin, 'workflow.save', {
    id: f.workflowId,
    version: 2,
    definition,
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'workflow.publish', {
    id: saved.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  return saved;
}

test('department, position and group conditions compose against authoritative organization facts and stale profiles cannot submit', async () => {
  const f = await fixture();
  const department = await organizationUnit(f, 'department', 'Operations');
  const position = await organizationUnit(f, 'position', 'Technician');
  const group = await organizationUnit(f, 'group', 'Project team');
  await organizationProfile(f, f.personId, 0, {
    departmentId: department.id,
    positionId: position.id,
    groupIds: [group.id],
  });
  await replaceWorkflow(f, {
    name: 'Organization route',
    routes: [
      {
        name: 'Operations technician team',
        leaveTypes: [],
        applicant: {
          mode: 'all',
          rules: [
            { field: 'departmentId', values: [department.id] },
            { field: 'positionId', values: [position.id] },
            { field: 'groupId', values: [group.id] },
          ],
        },
        steps: [step()],
      },
      { name: 'Explicit fallback', leaveTypes: [], steps: [step()] },
    ],
  });
  const p = await preview(f.employee, input(f));
  assert.equal(p.workflowMatch?.routeName, 'Operations technician team');
  assert.equal(p.canSubmit, true);
  for (const [field, id] of [
    ['departmentId', department.id],
    ['positionId', position.id],
    ['groupId', group.id],
  ]) {
    assert.deepEqual(
      p.workflowMatch?.conditions.find((condition) => condition.field === field)
        ?.actual,
      [id]
    );
  }
  assert.equal(
    (await preview(f.second, input(f))).workflowMatch?.routeName,
    'Explicit fallback'
  );
  const frozen = await submit(f);
  const snapshot = JSON.parse((await managedRow(frozen.id)).snapshotJson);
  assert.deepEqual(snapshot.applicantFacts.departmentId, [department.id]);
  assert.deepEqual(snapshot.applicantFacts.positionId, [position.id]);
  assert.deepEqual(snapshot.applicantFacts.groupId, [group.id]);
  const nextInput = input(f, '2030-01-08');
  const beforeChange = await preview(f.employee, nextInput);
  await organizationProfile(f, f.personId, 1, {
    departmentId: department.id,
    positionId: position.id,
    groupIds: [],
  });
  await assert.rejects(
    () =>
      leaveCommand(f.employee, 'submit', {
        ...nextInput,
        previewFingerprint: beforeChange.previewFingerprint,
        reason: 'Organization changed',
        idempotencyKey: randomUUID(),
      }),
    conflict
  );
  assert.equal(
    (await preview(f.employee, nextInput)).workflowMatch?.routeName,
    'Explicit fallback'
  );
  assert.deepEqual(
    JSON.parse((await managedRow(frozen.id)).snapshotJson),
    snapshot
  );
});

test('deactivating an organization unit invalidates the captured applicant guard and removes the fact from fresh routing', async () => {
  const f = await fixture();
  const department = await organizationUnit(
    f,
    'department',
    'Active department'
  );
  await organizationProfile(f, f.personId, 0, { departmentId: department.id });
  const facts = await loadApplicantFacts(f.admin, f.personId);
  assert.deepEqual(facts.facts.departmentId, [department.id]);
  const { organizationCommand } =
    await import('../src/modules/hr/organization');
  await organizationCommand(f.admin, 'unit.save', {
    id: department.id,
    version: 1,
    kind: 'department',
    name: 'Active department',
    active: false,
  });
  await assert.rejects(() => atomic(() => facts.guards()), /changed/i);
  assert.deepEqual(
    (await loadApplicantFacts(f.admin, f.personId)).facts.departmentId,
    []
  );
});

test('position reviewers are rechecked at decision and a replacement is never silently added to frozen tasks', async () => {
  const { ownApprovalAvailability } =
    await import('../src/modules/hr/leave-management/approval-availability');
  const f = await fixture();
  const position = await organizationUnit(f, 'position', 'Leave reviewer');
  await organizationProfile(f, f.reviewerPersonId, 0, {
    positionId: position.id,
  });
  await replaceWorkflow(f, {
    name: 'Position approval',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'Position review',
            mode: 'any',
            approvers: { kind: 'positions', positionIds: [position.id] },
          },
        ],
      },
    ],
  });
  const p = await preview(f.employee, input(f));
  assert.deepEqual(
    p.stages[0].approvers.map((a: { userId: string }) => a.userId),
    ['tw-reviewer2']
  );
  const request = await submit(f);
  assert.equal(
    (await ownApprovalAvailability(f.employee, request.id)).status,
    'not_detected'
  );
  await organizationProfile(f, f.reviewerPersonId, 1, { positionId: null });
  await organizationProfile(f, f.second.personId!, 0, {
    positionId: position.id,
  });
  assert.equal(
    (await ownApprovalAvailability(f.employee, request.id)).status,
    'needs_attention'
  );
  await assert.rejects(
    () =>
      leaveCommand(f.reviewer2, 'review', {
        id: request.id,
        version: 1,
        decision: 'approved',
        reason: 'Position removed',
      }),
    /scope|review/i
  );
  await assert.rejects(
    () =>
      leaveCommand(f.second, 'review', {
        id: request.id,
        version: 1,
        decision: 'approved',
        reason: 'New position holder',
      }),
    /scope|review/i
  );
  const stored = (await getLeaveRequests(f.employee, {})).items.find(
    (r: any) => r.id === request.id
  )!;
  assert.deepEqual(
    stored.stages?.[0].approvers.map((a: { userId: string }) => a.userId),
    ['tw-reviewer2']
  );
  assert.equal(stored.status, 'pending');
  assert.deepEqual(
    (await preview(f.employee, input(f, '2030-01-08'))).stages[0].approvers.map(
      (a) => a.userId
    ),
    ['tw-second']
  );
});

test('damaged position workflow is hidden from unverified reviewers without blocking healthy requests or other tenants', async () => {
  const f = await fixture();
  const other = await fixture();
  const position = await organizationUnit(
    f,
    'position',
    'Synthetic approver position'
  );
  await organizationProfile(f, f.reviewerPersonId, 0, {
    positionId: position.id,
  });
  await replaceWorkflow(f, {
    name: 'Position approval',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'Position review',
            mode: 'any',
            approvers: { kind: 'positions', positionIds: [position.id] },
          },
        ],
      },
    ],
  });
  const damaged = await submit(f);
  const healthy = await submit(f, {}, '2030-01-08');
  const otherRequest = await submit(other);
  await db()
    .update(hrLeaveManagedRequest)
    .set({ snapshotJson: '{' })
    .where(eq(hrLeaveManagedRequest.requestId, damaged.id));
  const mine = (await getLeaveRequests(f.employee, { scope: 'mine' })).items;
  assert.equal(
    mine.find((row: any) => row.id === damaged.id)?.snapshotIssue,
    true
  );
  assert.ok(mine.some((row: any) => row.id === healthy.id));
  const reviewer = (await getLeaveRequests(f.reviewer2, { scope: 'review' }))
    .items;
  assert.ok(
    reviewer.some((row: any) => row.id === healthy.id && row.canReview)
  );
  assert.ok(!reviewer.some((row: any) => row.id === damaged.id));
  await assert.rejects(
    () =>
      leaveCommand(f.reviewer2, 'review', {
        id: damaged.id,
        version: 1,
        decision: 'approved',
        reason: 'Unverifiable position',
      }),
    /scope|review|inconsistent/i
  );
  const otherRows = (await getLeaveRequests(other.employee, { scope: 'mine' }))
    .items;
  assert.ok(otherRows.some((row: any) => row.id === otherRequest.id));
  assert.ok(
    !otherRows.some(
      (row: any) => row.id === damaged.id || row.id === healthy.id
    )
  );
  const account = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
    (row: any) => row.personId === f.personId
  );
  assert.equal(account.reservedMinutes, 960);
  assert.equal(account.usedMinutes, 0);
});

test('role selectors reject a revoked role and preserve the original frozen reviewer instead of substituting a new role holder', async () => {
  const f = await fixture();
  await replaceWorkflow(f, {
    name: 'Role approval',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'HR role review',
            mode: 'any',
            approvers: { kind: 'roles', roleIds: ['hr'] },
          },
        ],
      },
    ],
  });
  const request = await submit(f);
  const { ownApprovalAvailability } =
    await import('../src/modules/hr/leave-management/approval-availability');
  assert.equal(
    (await ownApprovalAvailability(f.employee, request.id)).status,
    'not_detected'
  );
  await db()
    .update(hrMembership)
    .set({ role: 'finance', version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.reviewer.membershipId));
  await db()
    .update(hrMembership)
    .set({ role: 'hr', version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.reviewer2.membershipId));
  const original = await getContext('tw-reviewer', f.admin.companyId);
  const replacement = await getContext('tw-reviewer2', f.admin.companyId);
  assert.equal(
    (await ownApprovalAvailability(f.employee, request.id)).status,
    'needs_attention'
  );
  await assert.rejects(
    () =>
      leaveCommand(original, 'review', {
        id: request.id,
        version: 1,
        decision: 'approved',
        reason: 'No longer HR',
      }),
    /scope|review/i
  );
  await assert.rejects(
    () =>
      leaveCommand(replacement, 'review', {
        id: request.id,
        version: 1,
        decision: 'approved',
        reason: 'New HR member',
      }),
    /scope|review/i
  );
  const stored = (await getLeaveRequests(f.employee, {})).items.find(
    (r: any) => r.id === request.id
  )!;
  assert.equal(stored.status, 'pending');
  assert.deepEqual(
    stored.stages?.[0].approvers.map((a: { userId: string }) => a.userId),
    ['tw-reviewer']
  );
  assert.deepEqual(
    (await preview(f.employee, input(f, '2030-01-08'))).stages[0].approvers.map(
      (a) => a.userId
    ),
    ['tw-reviewer2']
  );
});

test('adding or removing a matching reviewer after resolution invalidates the whole frozen eligible set atomically', async () => {
  const f = await fixture();
  const definition: LeaveWorkflowDefinition = {
    name: 'All HR reviewers',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'HR countersign',
            mode: 'all',
            approvers: { kind: 'roles', roleIds: ['hr'] },
          },
        ],
      },
    ],
  };
  const { resolveWorkflow } =
    await import('../src/modules/hr/leave-management/workflow-resolution');
  const plan = await resolveWorkflow(
    f.employee,
    definition,
    f.personId,
    { leaveType: 'annual', durationMinutes: 480 },
    ['2030-01-07']
  );
  assert.deepEqual(
    plan.frozen[0].approvers.map((a: { userId: string }) => a.userId),
    ['tw-reviewer']
  );
  await db()
    .update(hrMembership)
    .set({ role: 'hr', version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.reviewer2.membershipId));
  const original = (
    await db()
      .select()
      .from(hrCompany)
      .where(eq(hrCompany.id, f.admin.companyId))
  )[0];
  await assert.rejects(
    () =>
      atomic((q) => [
        q
          .update(hrCompany)
          .set({ name: 'Cannot commit stale reviewer set' })
          .where(eq(hrCompany.id, f.admin.companyId)),
        ...plan.approverGuards,
      ]),
    /Approval candidates changed/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrCompany)
        .where(eq(hrCompany.id, f.admin.companyId))
    )[0].name,
    original.name
  );
  const expanded = await resolveWorkflow(
    f.employee,
    definition,
    f.personId,
    { leaveType: 'annual', durationMinutes: 480 },
    ['2030-01-07']
  );
  assert.deepEqual(
    expanded.frozen[0].approvers.map((a: { userId: string }) => a.userId),
    ['tw-reviewer', 'tw-reviewer2']
  );
  await db()
    .update(hrMembership)
    .set({ active: false, version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.reviewer.membershipId));
  await assert.rejects(
    () => atomic(() => expanded.approverGuards),
    /Approval candidates changed/
  );
});

test('tenant role policy revocation rejects stale and refreshed workflow managers and their in-flight permission guard', async () => {
  const f = await fixture();
  const { hrTenantRolePolicy } =
    await import('../src/config/db/hr-tenant-templates-schema');
  const { permissionGuard } = await import('../src/modules/hr/core');
  assert.ok(f.reviewer.permissions.includes('leave.manage'));
  const before = (await companyRows(hrLeaveWorkflow, f.admin.companyId)).length;
  await db()
    .insert(hrTenantRolePolicy)
    .values({
      id: randomUUID(),
      companyId: f.admin.companyId,
      role: 'hr',
      permissionsJson: JSON.stringify(
        f.reviewer.permissions.filter(
          (permission) => permission !== 'leave.manage'
        )
      ),
      version: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  const saveDraft = { definition: legacyFlow(), idempotencyKey: randomUUID() };
  await assert.rejects(
    () => command(f.reviewer, 'workflow.save', saveDraft),
    /Permission|changed/i
  );
  const fresh = await getContext('tw-reviewer', f.admin.companyId);
  assert.ok(!fresh.permissions.includes('leave.manage'));
  await assert.rejects(
    () => command(fresh, 'workflow.save', saveDraft),
    /Permission|changed/i
  );
  await assert.rejects(
    () => atomic(() => [permissionGuard(f.reviewer)]),
    /Membership changed/
  );
  assert.equal(
    (await companyRows(hrLeaveWorkflow, f.admin.companyId)).length,
    before
  );
});

test('removing leave approval permission blocks an explicit frozen reviewer and new preview candidates', async () => {
  const { ownApprovalAvailability } =
    await import('../src/modules/hr/leave-management/approval-availability');
  const f = await fixture(() => ({
    name: 'Explicit employee approval',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  assert.ok(f.reviewer2.permissions.includes('leave.approve'));
  const request = await submit(f);
  assert.equal(
    (await ownApprovalAvailability(f.employee, request.id)).status,
    'not_detected'
  );
  const { hrTenantRolePolicy } =
    await import('../src/config/db/hr-tenant-templates-schema');
  await db()
    .insert(hrTenantRolePolicy)
    .values({
      id: randomUUID(),
      companyId: f.admin.companyId,
      role: 'employee',
      permissionsJson: JSON.stringify(
        f.reviewer2.permissions.filter(
          (permission) => permission !== 'leave.approve'
        )
      ),
      version: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  const freshReviewer = await getContext('tw-reviewer2', f.admin.companyId);
  assert.ok(!freshReviewer.permissions.includes('leave.approve'));
  await assert.rejects(
    () =>
      leaveCommand(freshReviewer, 'review', {
        id: request.id,
        version: 1,
        decision: 'approved',
        reason: 'Revoked approval permission',
      }),
    /Permission|review|scope/i
  );
  f.employee = await getContext('tw-applicant', f.admin.companyId);
  assert.equal(
    (await ownApprovalAvailability(f.employee, request.id)).status,
    'needs_attention'
  );
  const p = await preview(f.employee, input(f, '2030-01-08'));
  assert.equal(p.canSubmit, false);
  assert.equal(p.stages[0].approvers.length, 0);
  assert.equal((await requestRow(request.id)).status, 'pending');
});

test('manager draft preview may select the operating manager as approver when the actual applicant is another employee', async () => {
  const f = await fixture();
  const definition: LeaveWorkflowDefinition = {
    name: 'Admin reviewer',
    routes: [{ name: 'Default', leaveTypes: [], steps: [step('tw-owner')] }],
  };
  const actual = (await command(f.admin, 'workflow.preview', {
    definition,
    personId: f.personId,
    leaveType: 'annual',
    durationMinutes: 480,
    startOn: '2030-01-07',
    endOn: '2030-01-07',
  })) as any;
  assert.equal(actual.canSubmit, true);
  assert.deepEqual(
    actual.stages[0].approvers.map((a: { userId: string }) => a.userId),
    ['tw-owner']
  );
  await replaceWorkflow(f, definition);
  const submitted = await submit(f);
  await leaveCommand(f.admin, 'review', {
    id: submitted.id,
    version: 1,
    decision: 'approved',
    reason: 'Actual applicant is another employee',
  });
  assert.equal((await requestRow(submitted.id)).status, 'approved');
});

test('non-array or malformed tenant permission policies fail closed for explicit reviewer selection and frozen review', async () => {
  const f = await fixture(() => ({
    name: 'Explicit employee approval',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  assert.ok(f.reviewer2.permissions.includes('leave.approve'));
  const submitted = await submit(f);
  const { hrTenantRolePolicy } =
    await import('../src/config/db/hr-tenant-templates-schema');
  const { resolveWorkflow } =
    await import('../src/modules/hr/leave-management/workflow-resolution');
  const plan = await resolveWorkflow(
    f.employee,
    f.definition,
    f.personId,
    { leaveType: 'annual', durationMinutes: 480 },
    ['2030-01-08']
  );
  const policyId = randomUUID();
  await db().insert(hrTenantRolePolicy).values({
    id: policyId,
    companyId: f.admin.companyId,
    role: 'employee',
    permissionsJson: '{}',
    version: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await assert.rejects(
    () => atomic(() => plan.approverGuards),
    /Approval candidates changed/
  );
  for (const malformed of [
    '{"permission":"leave.approve"}',
    '"leave.approve"',
    'null',
    'invalid-json',
  ]) {
    await db()
      .update(hrTenantRolePolicy)
      .set({
        permissionsJson: malformed,
        version: sql`${hrTenantRolePolicy.version}+1`,
      })
      .where(eq(hrTenantRolePolicy.id, policyId));
    const reviewer = await getContext('tw-reviewer2', f.admin.companyId);
    assert.ok(!reviewer.permissions.includes('leave.approve'));
    await assert.rejects(
      () =>
        leaveCommand(reviewer, 'review', {
          id: submitted.id,
          version: 1,
          decision: 'approved',
          reason: 'Malformed policy is not a grant',
        }),
      /Permission|review|scope/i
    );
    f.employee = await getContext('tw-applicant', f.admin.companyId);
    const p = await preview(f.employee, input(f, '2030-01-08'));
    assert.equal(p.canSubmit, false);
    assert.deepEqual(p.stages[0].approvers, []);
  }
  assert.equal((await requestRow(submitted.id)).status, 'pending');
});

async function assertPublicationGuardRollback(
  f: Fixture,
  guards: import('../src/core/db/atomic').AtomicStep[],
  expected: RegExp
) {
  const markerId = randomUUID();
  await assert.rejects(
    () =>
      atomic((q) => [
        // Insert before the guards to prove the rejected batch rolls back writes.
        q.insert(hrAuditLog).values({
          id: markerId,
          companyId: f.admin.companyId,
          entityType: 'isolated_test',
          entityId: f.workflowId,
          action: 'workflow.publish.guard-probe',
          actorUserId: f.admin.userId,
          recordedAt: Date.now(),
          sensitivity: 'admin',
        }),
        ...guards,
      ]),
    expected
  );
  assert.equal(
    (await db().select().from(hrAuditLog).where(eq(hrAuditLog.id, markerId)))
      .length,
    0
  );
  const current = (await companyRows(hrLeaveWorkflow, f.admin.companyId)).find(
    (row: any) => row.isCurrent
  );
  assert.equal(current.id, f.workflowId);
}

test('publication guards reject deactivated department, position and group references without committing an audit marker', async () => {
  const f = await fixture();
  const { validateWorkflowReferences } =
    await import('../src/modules/hr/leave-management/workflow-resolution');
  const { organizationCommand } =
    await import('../src/modules/hr/organization');
  for (const [kind, field] of [
    ['department', 'departmentId'],
    ['position', 'positionId'],
    ['group', 'groupId'],
  ] as const) {
    const unit = await organizationUnit(f, kind, `Referenced ${kind}`);
    const definition: LeaveWorkflowDefinition = {
      name: 'Active organization references',
      routes: [
        {
          name: 'Referenced attribute',
          leaveTypes: [],
          applicant: { mode: 'all', rules: [{ field, values: [unit.id] }] },
          steps: [step()],
        },
        { name: 'Default', leaveTypes: [], steps: [step()] },
      ],
    };
    const guards = await validateWorkflowReferences(f.admin, definition);
    await organizationCommand(f.admin, 'unit.save', {
      id: unit.id,
      version: 1,
      kind,
      name: `Referenced ${kind}`,
      active: false,
    });
    await assertPublicationGuardRollback(
      f,
      guards,
      /unavailable company attribute/
    );
  }
  const position = await organizationUnit(
    f,
    'position',
    'Position approver reference'
  );
  await organizationProfile(f, f.reviewerPersonId, 0, {
    positionId: position.id,
  });
  const definition: LeaveWorkflowDefinition = {
    name: 'Position reference',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'Position approver',
            mode: 'any',
            approvers: { kind: 'positions', positionIds: [position.id] },
          },
        ],
      },
    ],
  };
  const guards = await validateWorkflowReferences(f.admin, definition);
  await organizationCommand(f.admin, 'unit.save', {
    id: position.id,
    version: 1,
    kind: 'position',
    name: 'Position approver reference',
    active: false,
  });
  await assertPublicationGuardRollback(
    f,
    guards,
    /unavailable company attribute|eligible company approver/
  );
});

test('publication guards reject an approver deactivated after validation and roll back prior batch writes', async () => {
  const f = await fixture();
  const { validateWorkflowReferences } =
    await import('../src/modules/hr/leave-management/workflow-resolution');
  const guards = await validateWorkflowReferences(f.admin, legacyFlow());
  await db()
    .update(hrMembership)
    .set({ active: false, version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.reviewer.membershipId));
  await assertPublicationGuardRollback(f, guards, /eligible company approver/);
});

test('HTTP draft preview authenticates managers, protects tenant and CSRF boundaries, and localizes blockers in all eight locales without business writes', async () => {
  const f = await fixture();
  const foreign = await createCompany('tw-extra', {
    name: `HTTP isolation ${randomUUID()}`,
  });
  const foreignAdmin = await getContext('tw-extra', foreign.id);
  const foreignPerson = await coreCommand(foreignAdmin, 'person.save', {
    fullName: 'Foreign HTTP applicant',
  });
  const { POST } = await import('../src/routes/api/hr/leave-management');
  const { getAuth } = await import('../src/core/auth');
  const { supportedLocales } = await import('../src/config/locale');
  assert.deepEqual([...supportedLocales].sort(), [
    'bn',
    'en',
    'hi',
    'ms',
    'my',
    'ta',
    'th',
    'zh',
  ]);
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const sessionCookie = async (userId: string) => {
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
  };
  const managerCookie = await sessionCookie(f.reviewer.userId);
  const employeeCookie = await sessionCookie(f.employee.userId);
  const url = 'http://localhost:3000/api/hr/leave-management';
  const data = {
    definition: f.definition,
    personId: f.personId,
    leaveType: 'annual',
    durationMinutes: 480,
    startOn: '2030-01-07',
    endOn: '2030-01-07',
  };
  const body = {
    companyId: f.admin.companyId,
    action: 'workflow.preview',
    data,
  };
  const post = (headers: Record<string, string>, payload: unknown = body) =>
    POST({
      request: new Request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(payload),
      }),
    });
  const managerHeaders = { cookie: managerCookie, origin: new URL(url).origin };
  const tables = [
    hrLeaveWorkflow,
    hrLeaveRequest,
    hrLeaveManagedRequest,
    hrLeaveBalance,
    hrLeaveLedger,
    hrOperationReceipt,
    hrAuditLog,
  ];
  const snapshot = () =>
    Promise.all(
      [f.admin.companyId, foreign.id].map((companyId) =>
        Promise.all(
          tables.map(async (table) =>
            (await companyRows(table, companyId)).sort((a: any, b: any) =>
              String(a.id ?? a.requestId).localeCompare(
                String(b.id ?? b.requestId)
              )
            )
          )
        )
      )
    );
  const before = await snapshot();
  assert.equal((await post({ origin: new URL(url).origin })).status, 401);
  assert.equal(
    (await post({ cookie: managerCookie, origin: 'https://attacker.invalid' }))
      .status,
    403
  );
  assert.equal(
    (await post({ cookie: managerCookie, 'sec-fetch-site': 'same-origin' }))
      .status,
    403
  );
  assert.equal(
    (await post({ ...managerHeaders, cookie: employeeCookie })).status,
    403
  );
  assert.equal(
    (await post(managerHeaders, { ...body, companyId: foreign.id })).status,
    403
  );
  assert.equal(
    (
      await post(managerHeaders, {
        ...body,
        data: { ...data, personId: foreignPerson.id },
      })
    ).status,
    403
  );
  for (const forged of [
    { role: 'admin' },
    { applicantFacts: { personId: f.personId, role: ['admin'] } },
  ]) {
    const response = await post(managerHeaders, {
      ...body,
      data: { ...data, ...forged },
    });
    assert.equal(response.status, 400);
    const rejected = await response.json();
    assert.equal(rejected.code, -1);
    assert.equal(rejected.data, undefined);
  }
  const response = await post(managerHeaders);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const successful = await response.json();
  assert.equal(successful.code, 0);
  assert.equal(successful.data.canSubmit, true);
  assert.equal(successful.data.match.routeName, 'Employee route');
  assert.deepEqual(
    successful.data.match.conditions.find(
      (condition: { field: string }) => condition.field === 'role'
    ).actual,
    ['employee']
  );
  assert.deepEqual(successful.data.blockers, []);
  assert.deepEqual(
    successful.data.stages[0].approvers.map(
      (approver: { userId: string }) => approver.userId
    ),
    [f.reviewer.userId]
  );
  assert.notEqual(f.reviewer.userId, f.employee.userId);
  assert.deepEqual(await snapshot(), before);

  const ineligible = structuredClone(f.definition);
  ineligible.routes[0].steps[0].approvers = {
    kind: 'roles',
    roleIds: ['finance'],
  };
  const blockerKey = 'hr.api.text.a6fbc4e9bdcabd02';
  const englishBlocker = 'An approval stage has no eligible non-self approver.';
  for (const locale of supportedLocales) {
    // Use catalogue content as the oracle, independently of the route's localizer.
    const dictionary = JSON.parse(
      await readFile(
        new URL(`../messages/${locale}.json`, import.meta.url),
        'utf8'
      )
    ) as Record<string, string>;
    assert.ok(
      Object.hasOwn(dictionary, blockerKey),
      `${locale} must supply the blocker`
    );
    const expected = dictionary[blockerKey];
    assert.ok(expected.trim(), `${locale} blocker must not be empty`);
    assert.notEqual(expected, blockerKey);
    if (locale === 'en') assert.equal(expected, englishBlocker);
    else
      assert.notEqual(
        expected,
        englishBlocker,
        `${locale} must not fall back to English`
      );
    const localized = await post(
      { ...managerHeaders, 'x-hr-locale': locale },
      { ...body, data: { ...data, definition: ineligible } }
    );
    assert.equal(localized.status, 200, `${locale} preview status`);
    const blocked = await localized.json();
    assert.equal(blocked.code, 0);
    assert.equal(blocked.data.canSubmit, false);
    assert.equal(blocked.data.match.routeName, 'Employee route');
    assert.deepEqual(blocked.data.stages[0].approvers, []);
    assert.deepEqual(
      blocked.data.blockers,
      [expected],
      `${locale} exact trusted blocker`
    );
  }
  assert.deepEqual(await snapshot(), before);
});

test('candidate reassignment records an unavailable reviewer once without changing the leave reservation', async () => {
  const { ownApprovalAvailability } =
    await import('../src/modules/hr/leave-management/approval-availability');
  const { candidateReassignLeaveTask } =
    await import('../src/modules/hr/leave-management/reassignment-candidate');
  const { hrLeaveApprovalTask, hrLeaveTaskReassignment } =
    await import('../src/config/db/hr-leave-management-schema');
  const f = await fixture(() => ({
    name: 'Explicit reviewer',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  const other = await fixture();
  const saved = await submit(f);
  const old = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id
  );
  const data = {
    id: saved.id,
    version: 1,
    fromTaskId: old.id,
    toUserId: 'tw-reviewer',
    reason: 'Reviewer unavailable',
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    () => candidateReassignLeaveTask(f.employee, data),
    /permission|manage/i
  );
  await assert.rejects(
    () => candidateReassignLeaveTask(other.admin, data),
    /not found/i
  );
  await assert.rejects(
    () => candidateReassignLeaveTask(f.admin, data),
    /still eligible|changed/i
  );
  assert.equal((await requestRow(saved.id)).version, 1);
  assert.equal(
    (await companyRows(hrLeaveTaskReassignment, f.admin.companyId)).length,
    0
  );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  await assert.rejects(
    () =>
      candidateReassignLeaveTask(f.admin, {
        ...data,
        toUserId: f.employee.userId,
        idempotencyKey: randomUUID(),
      }),
    /not eligible/i
  );
  assert.deepEqual(await candidateReassignLeaveTask(f.admin, data), {
    id: saved.id,
  });
  assert.equal(
    (await ownApprovalAvailability(f.employee, saved.id)).status,
    'unknown'
  );
  assert.deepEqual(await candidateReassignLeaveTask(f.admin, data), {
    id: saved.id,
  });
  await assert.rejects(
    () =>
      candidateReassignLeaveTask(f.admin, {
        ...data,
        reason: 'Changed reason',
      }),
    /idempotency/i
  );
  await assert.rejects(
    () =>
      candidateReassignLeaveTask(f.admin, {
        ...data,
        idempotencyKey: randomUUID(),
      }),
    /changed/i
  );
  const audits = (await companyRows(hrAuditLog, f.admin.companyId)).filter(
    (entry: any) =>
      entry.action === 'leave.reassign.candidate' && entry.entityId === saved.id
  );
  assert.equal(audits.length, 1);
  const rows = await companyRows(hrLeaveTaskReassignment, f.admin.companyId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].fromTaskId, old.id);
  assert.equal(rows[0].actorId, f.admin.userId);
  const { resolveLeaveReplacementHistory } =
    await import('../src/modules/hr/leave-management/workflow-reassignment-integrity');
  const managed = await managedRow(saved.id);
  const storedTasks = (
    await companyRows(hrLeaveApprovalTask, f.admin.companyId)
  ).filter((task: any) => task.requestId === saved.id);
  const records = rows.map(
    ({
      companyId,
      requestId,
      stepIndex,
      fromTaskId,
      toTaskId,
      actorId,
      reason,
      requestVersion,
    }: any) => ({
      companyId,
      requestId,
      stepIndex,
      fromTaskId,
      toTaskId,
      actorId,
      reason,
      requestVersion,
    })
  );
  const effective = resolveLeaveReplacementHistory({
    companyId: f.admin.companyId,
    requestId: saved.id,
    stages: JSON.parse(managed.snapshotJson).stages,
    stepCount: managed.stepCount,
    currentStep: managed.currentStep,
    requestVersion: 2,
    tasks: storedTasks,
    replacements: records,
  });
  assert.deepEqual(
    effective?.map((task) => task.userId),
    ['tw-reviewer']
  );
  assert.ok(!effective?.some((task) => task.id === old.id));
  assert.equal((await requestRow(saved.id)).version, 2);
  assert.equal((await requestRow(saved.id)).status, 'pending');
  const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
    (b: any) => b.personId === f.personId
  );
  assert.equal(balance.reservedMinutes, 480);
  assert.equal(balance.usedMinutes, 0);
  // No live review endpoint has been adapted to this candidate chain yet.
  await assert.rejects(
    () =>
      leaveCommand(f.reviewer, 'review', {
        id: saved.id,
        version: 2,
        decision: 'approved',
        reason: 'Must fail closed',
      }),
    /inconsistent|scope|review/i
  );
});

for (const contender of ['reassign', 'withdraw'] as const) {
  test(`candidate reassignment races safely against ${contender}`, async () => {
    const { candidateReassignLeaveTask } =
      await import('../src/modules/hr/leave-management/reassignment-candidate');
    const { hrLeaveApprovalTask, hrLeaveTaskReassignment } =
      await import('../src/config/db/hr-leave-management-schema');
    const f = await fixture(() => ({
      name: 'Concurrent review',
      routes: [
        { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
      ],
    }));
    const saved = await submit(f);
    const old = (
      await companyRows(hrLeaveApprovalTask, f.admin.companyId)
    ).find((t: any) => t.requestId === saved.id);
    await db()
      .update(hrPerson)
      .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
      .where(eq(hrPerson.id, f.reviewerPersonId));
    const data = {
      id: saved.id,
      version: 1,
      fromTaskId: old.id,
      toUserId: 'tw-reviewer',
      reason: 'Reviewer unavailable',
      idempotencyKey: randomUUID(),
    };
    const operations = await Promise.allSettled([
      candidateReassignLeaveTask(f.admin, data),
      contender === 'reassign'
        ? candidateReassignLeaveTask(f.admin, {
            ...data,
            idempotencyKey: randomUUID(),
          })
        : leaveCommand(f.employee, 'cancel', { id: saved.id, version: 1 }),
    ]);
    assert.equal(operations.filter((r) => r.status === 'fulfilled').length, 1);
    const request = await requestRow(saved.id);
    const replacements = await companyRows(
      hrLeaveTaskReassignment,
      f.admin.companyId
    );
    const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    );
    assert.equal(request.version, 2);
    assert.equal(replacements.length, request.status === 'cancelled' ? 0 : 1);
    assert.equal(
      balance.reservedMinutes,
      request.status === 'cancelled' ? 0 : 480
    );
    assert.equal(balance.usedMinutes, 0);
    assert.ok(['cancelled', 'pending'].includes(request.status));
  });
}

for (const change of [
  'target-revoked',
  'original-restored',
  'dates-changed',
] as const) {
  test(`candidate reassignment detects ${change} immediately before commit`, async () => {
    const { candidateReassignLeaveTask } =
      await import('../src/modules/hr/leave-management/reassignment-candidate');
    const { hrLeaveApprovalTask, hrLeaveTaskReassignment } =
      await import('../src/config/db/hr-leave-management-schema');
    const f = await fixture(() => ({
      name: 'Eligibility race',
      routes: [
        { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
      ],
    }));
    const saved = await submit(f);
    const old = (
      await companyRows(hrLeaveApprovalTask, f.admin.companyId)
    ).find((t: any) => t.requestId === saved.id);
    await db()
      .update(hrPerson)
      .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
      .where(eq(hrPerson.id, f.reviewerPersonId));
    const data = {
      id: saved.id,
      version: 1,
      fromTaskId: old.id,
      toUserId: 'tw-reviewer',
      reason: 'Reviewer unavailable',
      idempotencyKey: randomUUID(),
    };
    const q = db() as any;
    const originalBatch = q.batch;
    let injected = false;
    q.batch = async function (...args: any[]) {
      q.batch = originalBatch;
      injected = true;
      if (change === 'target-revoked') {
        await q
          .update(hrMembership)
          .set({ active: false, version: sql`${hrMembership.version}+1` })
          .where(eq(hrMembership.id, f.reviewer.membershipId));
      } else if (change === 'original-restored') {
        await q
          .update(hrPerson)
          .set({ status: 'active', version: sql`${hrPerson.version}+1` })
          .where(eq(hrPerson.id, f.reviewerPersonId));
      } else {
        await q
          .update(hrLeaveRequest)
          .set({ startOn: '2030-01-08', endOn: '2030-01-08' })
          .where(eq(hrLeaveRequest.id, saved.id));
      }
      return originalBatch.apply(this, args);
    };
    try {
      await assert.rejects(
        () => candidateReassignLeaveTask(f.admin, data),
        /changed|eligible/i
      );
      assert.equal(injected, true);
    } finally {
      q.batch = originalBatch;
    }
    assert.equal((await requestRow(saved.id)).version, 1);
    assert.equal(
      (await companyRows(hrLeaveTaskReassignment, f.admin.companyId)).length,
      0
    );
    assert.equal(
      (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).filter(
        (t: any) => t.requestId === saved.id
      ).length,
      1
    );
    assert.equal(
      (await companyRows(hrAuditLog, f.admin.companyId)).filter(
        (a: any) =>
          a.action === 'leave.reassign.candidate' && a.entityId === saved.id
      ).length,
      0
    );
    const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    );
    assert.equal(balance.reservedMinutes, 480);
    assert.equal(balance.usedMinutes, 0);
  });
}

test('candidate reassignment history is visible only to the owning employee and rejects damaged chains', async () => {
  const { candidateReassignLeaveTask } =
    await import('../src/modules/hr/leave-management/reassignment-candidate');
  const { candidateOwnerReassignmentHistory } =
    await import('../src/modules/hr/leave-management/reassignment-owner-history-candidate');
  const { hrLeaveApprovalTask, hrLeaveTaskReassignment } =
    await import('../src/config/db/hr-leave-management-schema');
  const f = await fixture(() => ({
    name: 'History',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  const foreign = await fixture();
  const saved = await submit(f);
  const task = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id
  );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  await candidateReassignLeaveTask(f.admin, {
    id: saved.id,
    version: 1,
    fromTaskId: task.id,
    toUserId: f.reviewer.userId,
    reason: 'Synthetic reassignment reason',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    () => candidateOwnerReassignmentHistory(f.employee, saved.id),
    /not available/i
  );
  process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
  try {
    const result = await candidateOwnerReassignmentHistory(
      f.employee,
      saved.id
    );
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].reason, 'Synthetic reassignment reason');
    assert.equal(result.items[0].step, 1);
    assert.equal(result.items[0].fromName, task.userName);
    assert.ok(result.items[0].toName);
    assert.ok(result.items[0].actorName);
    await assert.rejects(
      () => candidateOwnerReassignmentHistory(f.reviewer, saved.id),
      /not found|permission/i
    );
    await assert.rejects(
      () => candidateOwnerReassignmentHistory(f.second, saved.id),
      /not found/i
    );
    await assert.rejects(
      () => candidateOwnerReassignmentHistory(foreign.employee, saved.id),
      /not found/i
    );
    await leaveCommand(
      f.reviewer,
      'review',
      {
        id: saved.id,
        version: 2,
        decision: 'approved',
        reason: 'Synthetic approval',
      },
      false,
      true
    );
    assert.equal(
      (await candidateOwnerReassignmentHistory(f.employee, saved.id)).items[0]
        .reason,
      'Synthetic reassignment reason'
    );
    await db()
      .update(hrLeaveTaskReassignment)
      .set({ actorId: 'tw-extra' })
      .where(eq(hrLeaveTaskReassignment.requestId, saved.id));
    assert.equal(
      (await candidateOwnerReassignmentHistory(f.employee, saved.id)).items[0]
        .actorName,
      null
    );
    await db()
      .update(hrLeaveTaskReassignment)
      .set({ actorId: f.admin.userId })
      .where(eq(hrLeaveTaskReassignment.requestId, saved.id));
    await db()
      .update(hrLeaveApprovalTask)
      .set({ decision: 'approved', decidedAt: Date.now() })
      .where(eq(hrLeaveApprovalTask.id, task.id));
    await assert.rejects(
      () => candidateOwnerReassignmentHistory(f.employee, saved.id),
      /inconsistent/i
    );
  } finally {
    delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
  }
});

test('isolated reassignment review permits only the current valid replacement', async () => {
  const { candidateReassignLeaveTask } =
    await import('../src/modules/hr/leave-management/reassignment-candidate');
  const { managedDecision } =
    await import('../src/modules/hr/leave-management/requests');
  const { hrLeaveApprovalTask } =
    await import('../src/config/db/hr-leave-management-schema');
  const f = await fixture(() => ({
    name: 'Reassignment review',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  const saved = await submit(f);
  const task = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id
  );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  await candidateReassignLeaveTask(f.admin, {
    id: saved.id,
    version: 1,
    fromTaskId: task.id,
    toUserId: f.reviewer.userId,
    reason: 'Reviewer unavailable',
    idempotencyKey: randomUUID(),
  });
  const input = {
    id: saved.id,
    version: 2,
    decision: 'approved' as const,
    reason: 'Reviewed by replacement',
  };
  const old = await requestRow(saved.id);
  await assert.rejects(
    () => managedDecision(f.reviewer, 'review', input, old, false, true),
    /gate/i
  );
  process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
  try {
    await db()
      .update(hrPerson)
      .set({ status: 'active', version: sql`${hrPerson.version}+1` })
      .where(eq(hrPerson.id, f.reviewerPersonId));
    const priorReviewer = await getContext('tw-reviewer2', f.admin.companyId);
    await assert.rejects(
      () => managedDecision(priorReviewer, 'review', input, old, false, true),
      /scope|review/i
    );
    await assert.rejects(
      () => managedDecision(f.employee, 'review', input, old, false, true),
      /own|scope|review/i
    );
    assert.deepEqual(
      await managedDecision(f.reviewer, 'review', input, old, false, true),
      { id: saved.id }
    );
    assert.equal((await requestRow(saved.id)).status, 'approved');
    const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    );
    assert.equal(balance.reservedMinutes, 0);
    assert.equal(balance.usedMinutes, 480);
    const tasks = (
      await companyRows(hrLeaveApprovalTask, f.admin.companyId)
    ).filter((t: any) => t.requestId === saved.id);
    assert.equal(tasks.find((t: any) => t.id === task.id).decision, 'pending');
    assert.equal(
      tasks.find((t: any) => t.userId === f.reviewer.userId).decision,
      'approved'
    );
  } finally {
    delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
  }
});

test('test-gated owner notice survives stage progress without repeated unread and stays private', async () => {
  const { candidateReassignLeaveTask } =
    await import('../src/modules/hr/leave-management/reassignment-candidate');
  const { managedDecision } =
    await import('../src/modules/hr/leave-management/requests');
  const { mobileInbox, markMobileNoticeRead } =
    await import('../src/server/hr/mobile-inbox');
  const { notificationView, notificationSource, notificationCommand } =
    await import('../src/server/hr/notifications');
  const { hrLeaveApprovalTask } =
    await import('../src/config/db/hr-leave-management-schema');
  const f = await fixture(() => ({
    name: 'Owner notice',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [step('tw-reviewer2'), step('tw-owner')],
      },
    ],
  }));
  const foreign = await fixture();
  const saved = await submit(f);
  const task = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id && t.stepIndex === 0
  );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  await candidateReassignLeaveTask(f.admin, {
    id: saved.id,
    version: 1,
    fromTaskId: task.id,
    toUserId: f.reviewer.userId,
    reason: 'Private reassignment reason',
    idempotencyKey: randomUUID(),
  });
  process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
  try {
    const list = (ctx: typeof f.employee, flag = true) =>
      mobileInbox(ctx, {}, false, false, undefined, flag);
    const ownerItems = async (ctx: typeof f.employee, flag = true) =>
      (await list(ctx, flag)).items.filter(
        (x) =>
          x.sourceType === 'leave_reassignment_owner' && x.sourceId === saved.id
      );
    assert.equal((await ownerItems(f.employee, false)).length, 0);
    assert.equal((await ownerItems(f.second)).length, 0);
    assert.equal((await ownerItems(foreign.employee)).length, 0);
    assert.equal((await ownerItems(f.reviewer)).length, 0);
    const [item] = await ownerItems(f.employee);
    assert.ok(item);
    assert.equal(item.readAt, null);
    assert.ok(
      (
        await notificationView(f.employee, {
          fresh: true,
          reassignmentV1: true,
        })
      ).items.some((x) => x.id === item.id)
    );
    assert.equal(
      (await notificationView(f.employee, { fresh: true })).items.some(
        (x) => x.id === item.id
      ),
      false
    );
    assert.deepEqual(
      await notificationSource(
        f.employee,
        item.id,
        false,
        undefined,
        false,
        true
      ),
      { type: 'leave_reassignment_owner', id: saved.id }
    );
    await assert.rejects(
      () =>
        notificationSource(f.second, item.id, false, undefined, false, true),
      /sourceUnavailable/
    );
    await assert.rejects(
      () => notificationSource(f.employee, item.id),
      /sourceUnavailable/
    );
    await notificationCommand(
      f.employee,
      'read',
      { id: item.id },
      false,
      undefined,
      false,
      true
    );
    // An older client refresh must not deactivate or reset this opted-in notice.
    await notificationCommand(f.employee, 'refresh', {});
    const { hrNotification } =
      await import('../src/config/db/hr-notification-schema');
    const [stored] = await db()
      .select()
      .from(hrNotification)
      .where(eq(hrNotification.id, item.id));
    assert.equal(stored.active, true);
    assert.ok(stored.readAt);
    assert.equal(
      JSON.stringify(item).includes('Private reassignment reason'),
      false
    );
    assert.equal(JSON.stringify(item).includes('Isolated request'), false);
    await assert.rejects(
      () =>
        markMobileNoticeRead(
          f.second,
          { id: item.id },
          false,
          false,
          undefined,
          true
        ),
      /sourceUnavailable/
    );
    await markMobileNoticeRead(
      f.employee,
      { id: item.id },
      false,
      false,
      undefined,
      true
    );
    await db()
      .update(hrMembership)
      .set({ active: false, version: sql`${hrMembership.version}+1` })
      .where(eq(hrMembership.id, f.employee.membershipId));
    await assert.rejects(() => ownerItems(f.employee));
    await assert.rejects(() =>
      markMobileNoticeRead(
        f.employee,
        { id: item.id },
        false,
        false,
        undefined,
        true
      )
    );
    await db()
      .update(hrMembership)
      .set({ active: true, version: sql`${hrMembership.version}+1` })
      .where(eq(hrMembership.id, f.employee.membershipId));
    f.employee = await getContext(f.employee.userId, f.admin.companyId);
    await markMobileNoticeRead(
      f.employee,
      { id: item.id },
      false,
      false,
      undefined,
      true
    );
    await managedDecision(
      f.reviewer,
      'review',
      { id: saved.id, version: 2, decision: 'approved', reason: 'First stage' },
      await requestRow(saved.id),
      false,
      true
    );
    const [unchanged] = await ownerItems(f.employee);
    assert.equal(unchanged.id, item.id);
    assert.ok(unchanged.readAt);
    await managedDecision(
      f.admin,
      'review',
      {
        id: saved.id,
        version: 3,
        decision: 'approved',
        reason: 'Second stage',
      },
      await requestRow(saved.id),
      false,
      true
    );
    assert.equal((await ownerItems(f.employee)).length, 0);
    await assert.rejects(
      () =>
        markMobileNoticeRead(
          f.employee,
          { id: item.id },
          false,
          false,
          undefined,
          true
        ),
      /sourceUnavailable/
    );
  } finally {
    delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
  }
  assert.equal(
    (
      await mobileInbox(f.employee, {}, false, false, undefined, true)
    ).items.some((x) => x.sourceType === 'leave_reassignment_owner'),
    false
  );
});

test('test-gated mobile reassignment notices respect current reviewer and tenant', async () => {
  const { candidateReassignLeaveTask } =
    await import('../src/modules/hr/leave-management/reassignment-candidate');
  const { managedDecision } =
    await import('../src/modules/hr/leave-management/requests');
  const { mobileInbox, markMobileNoticeRead } =
    await import('../src/server/hr/mobile-inbox');
  const { notificationView, notificationSource, notificationCommand } =
    await import('../src/server/hr/notifications');
  const { hrLeaveApprovalTask } =
    await import('../src/config/db/hr-leave-management-schema');
  const f = await fixture(() => ({
    name: 'Notice reassignment',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  const foreign = await fixture();
  const saved = await submit(f);
  const task = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id
  );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  await candidateReassignLeaveTask(f.admin, {
    id: saved.id,
    version: 1,
    fromTaskId: task.id,
    toUserId: f.reviewer.userId,
    reason: 'Private reassignment reason',
    idempotencyKey: randomUUID(),
  });
  process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
  try {
    const list = (ctx: typeof f.reviewer, flag = true) =>
      mobileInbox(ctx, {}, false, false, undefined, flag);
    const has = async (ctx: typeof f.reviewer, flag = true) =>
      (await list(ctx, flag)).items.some(
        (x) => x.sourceType === 'leave_reassignment' && x.sourceId === saved.id
      );
    assert.equal(await has(f.reviewer, false), false);
    assert.equal(await has(f.employee), false);
    assert.equal(await has(foreign.reviewer), false);
    const item = (await list(f.reviewer)).items.find(
      (x) => x.sourceType === 'leave_reassignment' && x.sourceId === saved.id
    );
    assert.ok(item);
    assert.ok(
      (
        await notificationView(f.reviewer, {
          fresh: true,
          reassignmentV1: true,
        })
      ).items.some((x) => x.id === item.id)
    );
    assert.equal(
      (await notificationView(f.reviewer, { fresh: true })).items.some(
        (x) => x.id === item.id
      ),
      false
    );
    assert.deepEqual(
      await notificationSource(
        f.reviewer,
        item.id,
        false,
        undefined,
        false,
        true
      ),
      { type: 'leave_reassignment', id: saved.id }
    );
    await assert.rejects(
      () =>
        notificationSource(
          foreign.reviewer,
          item.id,
          false,
          undefined,
          false,
          true
        ),
      /sourceUnavailable/
    );
    await assert.rejects(
      () => notificationSource(f.reviewer, item.id),
      /sourceUnavailable/
    );
    await notificationCommand(
      f.reviewer,
      'read',
      { id: item.id },
      false,
      undefined,
      false,
      true
    );
    assert.equal(
      JSON.stringify(item).includes('Private reassignment reason'),
      false
    );
    assert.equal(JSON.stringify(item).includes('Isolated request'), false);
    await assert.rejects(
      () =>
        markMobileNoticeRead(
          f.employee,
          { id: item.id },
          false,
          false,
          undefined,
          true
        ),
      /sourceUnavailable/
    );
    await markMobileNoticeRead(
      f.reviewer,
      { id: item.id },
      false,
      false,
      undefined,
      true
    );
    assert.ok(
      (await list(f.reviewer)).items.find((x) => x.id === item.id)?.readAt
    );
    const { hrTenantRolePolicy } =
      await import('../src/config/db/hr-tenant-templates-schema');
    const rolePolicyId = randomUUID();
    await db()
      .insert(hrTenantRolePolicy)
      .values({
        id: rolePolicyId,
        companyId: f.admin.companyId,
        role: 'hr',
        permissionsJson: JSON.stringify(
          f.reviewer.permissions.filter(
            (permission) => permission !== 'leave.approve'
          )
        ),
        version: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    // Inbox refreshes the supplied context from current membership rather than rejecting it.
    assert.equal(await has(f.reviewer), false);
    const withoutApproval = await getContext(
      f.reviewer.userId,
      f.admin.companyId
    );
    assert.equal(await has(withoutApproval), false);
    await assert.rejects(
      () =>
        markMobileNoticeRead(
          withoutApproval,
          { id: item.id },
          false,
          false,
          undefined,
          true
        ),
      /sourceUnavailable/
    );
    await db()
      .delete(hrTenantRolePolicy)
      .where(eq(hrTenantRolePolicy.id, rolePolicyId));
    f.reviewer = await getContext(f.reviewer.userId, f.admin.companyId);
    await managedDecision(
      f.reviewer,
      'review',
      { id: saved.id, version: 2, decision: 'approved', reason: 'Approved' },
      await requestRow(saved.id),
      false,
      true
    );
    assert.equal(await has(f.reviewer), false);
    await assert.rejects(
      () =>
        markMobileNoticeRead(
          f.reviewer,
          { id: item.id },
          false,
          false,
          undefined,
          true
        ),
      /sourceUnavailable/
    );
  } finally {
    delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
  }
  assert.equal(
    (
      await mobileInbox(f.reviewer, {}, false, false, undefined, true)
    ).items.some((x) => x.sourceType === 'leave_reassignment'),
    false
  );
});

test('isolated two-stage reassignment preserves the first approval and settles once', async () => {
  const { candidateReassignLeaveTask } =
    await import('../src/modules/hr/leave-management/reassignment-candidate');
  const { managedDecision } =
    await import('../src/modules/hr/leave-management/requests');
  const { hrLeaveApprovalTask, hrLeaveTaskReassignment } =
    await import('../src/config/db/hr-leave-management-schema');
  const f = await fixture(() => ({
    name: 'Two-stage reassignment',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [step(), step('tw-reviewer2')],
      },
    ],
  }));
  await coreCommand(f.admin, 'member.save', {
    email: 'tw-extra@tenant-workflow.example.test',
    role: 'hr',
    personId: null,
  });
  const replacement = await getContext('tw-extra', f.admin.companyId);
  const saved = await submit(f);
  const task = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id && t.userId === 'tw-reviewer2'
  );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  const reassign = {
    id: saved.id,
    version: 1,
    fromTaskId: task.id,
    toUserId: replacement.userId,
    reason: 'Second reviewer unavailable',
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    () => candidateReassignLeaveTask(f.admin, reassign),
    /not available/i
  );
  assert.equal((await requestRow(saved.id)).version, 1);
  assert.equal(
    (await companyRows(hrLeaveTaskReassignment, f.admin.companyId)).length,
    0
  );
  await leaveCommand(f.reviewer, 'review', {
    id: saved.id,
    version: 1,
    decision: 'approved',
    reason: 'First stage approved',
  });
  assert.equal((await managedRow(saved.id)).currentStep, 1);
  const balanceBefore = (
    await companyRows(hrLeaveBalance, f.admin.companyId)
  ).find((b: any) => b.personId === f.personId);
  assert.equal(balanceBefore.reservedMinutes, 480);
  assert.equal(balanceBefore.usedMinutes, 0);
  await candidateReassignLeaveTask(f.admin, {
    ...reassign,
    version: 2,
    idempotencyKey: randomUUID(),
  });
  process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
  try {
    const decision = {
      id: saved.id,
      version: 3,
      decision: 'approved' as const,
      reason: 'Second stage approved',
    };
    await managedDecision(
      replacement,
      'review',
      decision,
      await requestRow(saved.id),
      false,
      true
    );
    assert.equal((await requestRow(saved.id)).status, 'approved');
    const tasks = (
      await companyRows(hrLeaveApprovalTask, f.admin.companyId)
    ).filter((t: any) => t.requestId === saved.id);
    assert.equal(
      tasks.find((t: any) => t.userId === f.reviewer.userId).decision,
      'approved'
    );
    assert.equal(
      tasks.find((t: any) => t.userId === replacement.userId).decision,
      'approved'
    );
    const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    );
    assert.equal(balance.reservedMinutes, 0);
    assert.equal(balance.usedMinutes, 480);
    const ledgerBeforeRetry = (
      await companyRows(hrLeaveLedger, f.admin.companyId)
    ).filter((entry: any) => entry.requestId === saved.id);
    await assert.rejects(async () =>
      managedDecision(
        replacement,
        'review',
        decision,
        await requestRow(saved.id),
        false,
        true
      )
    );
    const after = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    );
    assert.equal(after.usedMinutes, 480);
    const history = (
      await companyRows(hrLeaveTaskReassignment, f.admin.companyId)
    ).filter((h: any) => h.requestId === saved.id);
    assert.equal(history.length, 1);
    assert.equal(history[0].fromTaskId, task.id);
    const ledgerAfterRetry = (
      await companyRows(hrLeaveLedger, f.admin.companyId)
    ).filter((entry: any) => entry.requestId === saved.id);
    assert.deepEqual(ledgerAfterRetry, ledgerBeforeRetry);
  } finally {
    delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
  }
});

test('isolated reassignment preserves an earlier countersign and requires the replacement', async () => {
  const { candidateReassignLeaveTask } =
    await import('../src/modules/hr/leave-management/reassignment-candidate');
  const { managedDecision } =
    await import('../src/modules/hr/leave-management/requests');
  const { hrLeaveApprovalTask } =
    await import('../src/config/db/hr-leave-management-schema');
  const f = await fixture(() => ({
    name: 'Countersign',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'All review',
            mode: 'all',
            approvers: {
              kind: 'users',
              userIds: ['tw-reviewer', 'tw-reviewer2'],
            },
          },
        ],
      },
    ],
  }));
  await coreCommand(f.admin, 'member.save', {
    email: 'tw-extra@tenant-workflow.example.test',
    role: 'hr',
    personId: null,
  });
  const replacement = await getContext('tw-extra', f.admin.companyId);
  const saved = await submit(f);
  await leaveCommand(f.reviewer, 'review', {
    id: saved.id,
    version: 1,
    decision: 'approved',
    reason: 'First countersign',
  });
  const task = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id && t.userId === 'tw-reviewer2'
  );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  await candidateReassignLeaveTask(f.admin, {
    id: saved.id,
    version: 2,
    fromTaskId: task.id,
    toUserId: replacement.userId,
    reason: 'Reviewer unavailable',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await requestRow(saved.id)).status, 'pending');
  process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
  try {
    const input = {
      id: saved.id,
      version: 3,
      decision: 'approved' as const,
      reason: 'Replacement countersign',
    };
    await managedDecision(
      replacement,
      'review',
      input,
      await requestRow(saved.id),
      false,
      true
    );
    assert.equal((await requestRow(saved.id)).status, 'approved');
    const tasks = (
      await companyRows(hrLeaveApprovalTask, f.admin.companyId)
    ).filter((t: any) => t.requestId === saved.id);
    assert.equal(
      tasks.find((t: any) => t.userId === f.reviewer.userId).decision,
      'approved'
    );
    assert.equal(
      tasks.find((t: any) => t.userId === replacement.userId).decision,
      'approved'
    );
    const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    );
    assert.equal(balance.reservedMinutes, 0);
    assert.equal(balance.usedMinutes, 480);
  } finally {
    delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
  }
});

for (const change of ['history', 'task', 'membership'] as const) {
  test(`isolated reassignment approval rejects ${change} changes at commit`, async () => {
    const { candidateReassignLeaveTask } =
      await import('../src/modules/hr/leave-management/reassignment-candidate');
    const { managedDecision } =
      await import('../src/modules/hr/leave-management/requests');
    const { hrLeaveApprovalTask, hrLeaveTaskReassignment } =
      await import('../src/config/db/hr-leave-management-schema');
    const f = await fixture(() => ({
      name: 'Approval integrity race',
      routes: [
        { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
      ],
    }));
    const other = await fixture();
    const saved = await submit(f);
    const original = (
      await companyRows(hrLeaveApprovalTask, f.admin.companyId)
    ).find((t: any) => t.requestId === saved.id);
    await db()
      .update(hrPerson)
      .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
      .where(eq(hrPerson.id, f.reviewerPersonId));
    await candidateReassignLeaveTask(f.admin, {
      id: saved.id,
      version: 1,
      fromTaskId: original.id,
      toUserId: f.reviewer.userId,
      reason: 'Reviewer unavailable',
      idempotencyKey: randomUUID(),
    });
    const old = await requestRow(saved.id);
    const input = {
      id: saved.id,
      version: 2,
      decision: 'approved' as const,
      reason: 'Review',
    };
    const history = (
      await companyRows(hrLeaveTaskReassignment, f.admin.companyId)
    )[0];
    process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
    const q = db() as any;
    const originalBatch = q.batch;
    let injected = false;
    try {
      assert.equal(
        await managedDecision(
          other.reviewer,
          'review',
          input,
          old,
          false,
          true
        ),
        undefined
      );
      q.batch = async function (...args: any[]) {
        q.batch = originalBatch;
        injected = true;
        if (change === 'history')
          await q
            .update(hrLeaveTaskReassignment)
            .set({ reason: 'Tampered after read' })
            .where(eq(hrLeaveTaskReassignment.id, history.id));
        if (change === 'task')
          await q
            .update(hrLeaveApprovalTask)
            .set({ reason: 'Tampered after read' })
            .where(eq(hrLeaveApprovalTask.id, original.id));
        if (change === 'membership')
          await q
            .update(hrMembership)
            .set({ active: false, version: sql`${hrMembership.version}+1` })
            .where(eq(hrMembership.id, f.reviewer.membershipId));
        return originalBatch.apply(this, args);
      };
      await assert.rejects(
        () => managedDecision(f.reviewer, 'review', input, old, false, true),
        /changed|inconsistent|scope|membership/i
      );
      assert.equal(injected, true);
    } finally {
      q.batch = originalBatch;
      delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
    }
    const request = await requestRow(saved.id);
    assert.equal(request.status, 'pending');
    assert.equal(request.version, 2);
    const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    );
    assert.equal(balance.reservedMinutes, 480);
    assert.equal(balance.usedMinutes, 0);
    const tasks = (
      await companyRows(hrLeaveApprovalTask, f.admin.companyId)
    ).filter((t: any) => t.requestId === saved.id);
    assert.ok(tasks.every((t: any) => t.decision === 'pending'));
  });
}

test('isolated HTTP reassignment and review require the gate and declared client format', async () => {
  const { POST: managePost, GET: manageGet } =
    await import('../src/routes/api/hr/leave-management');
  const { POST: leavePost, GET: leaveGet } =
    await import('../src/routes/api/hr/mobile/leave');
  const { getAuth } = await import('../src/core/auth');
  const { hrLeaveApprovalTask } =
    await import('../src/config/db/hr-leave-management-schema');
  const f = await fixture(() => ({
    name: 'HTTP reassignment',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  const saved = await submit(f);
  const task = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id
  );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const cookie = async (userId: string) => {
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
  };
  const adminCookie = await cookie(f.admin.userId);
  const reviewerCookie = await cookie(f.reviewer.userId);
  const applicantCookie = await cookie(f.employee.userId);
  const origin = 'http://localhost:3000';
  const send = (
    handler: typeof managePost,
    path: string,
    signedCookie: string,
    body: unknown,
    extra: Record<string, string> = {}
  ) =>
    handler({
      request: new Request(`${origin}${path}`, {
        method: 'POST',
        headers: {
          cookie: signedCookie,
          origin,
          'content-type': 'application/json',
          ...extra,
        },
        body: JSON.stringify(body),
      }),
    });
  const getQueue = (signedCookie: string) =>
    manageGet({
      request: new Request(
        `${origin}/api/hr/leave-management?companyId=${f.admin.companyId}&view=reassignmentQueueCandidate`,
        { headers: { cookie: signedCookie } }
      ),
    });
  const getDiscovery = () =>
    manageGet({
      request: new Request(
        `${origin}/api/hr/leave-management?companyId=${f.admin.companyId}&view=reassignmentCandidate`,
        { headers: { cookie: reviewerCookie } }
      ),
    });
  const getOwnerHistory = (signedCookie: string) =>
    manageGet({
      request: new Request(
        `${origin}/api/hr/leave-management?companyId=${f.admin.companyId}&view=reassignmentOwnerHistoryCandidate&requestId=${saved.id}`,
        { headers: { cookie: signedCookie } }
      ),
    });
  assert.equal((await getOwnerHistory(applicantCookie)).status, 404);
  assert.equal((await (await getDiscovery()).json()).data.available, false);
  const getInbox = (signedCookie: string, includeHeader = true) =>
    leaveGet({
      request: new Request(
        `${origin}/api/hr/mobile/leave?companyId=${f.admin.companyId}&view=reassignment-candidate`,
        {
          headers: {
            cookie: signedCookie,
            ...(includeHeader ? { 'X-WorkPass-Leave-Reassignment': 'v1' } : {}),
          },
        }
      ),
    });
  assert.equal((await getInbox(reviewerCookie)).status, 404);
  const reassignment = {
    companyId: f.admin.companyId,
    action: 'leave.reassign.candidate',
    data: {
      id: saved.id,
      version: 1,
      fromTaskId: task.id,
      toUserId: f.reviewer.userId,
      reason: 'Reviewer unavailable',
      idempotencyKey: randomUUID(),
    },
  };
  const review = {
    companyId: f.admin.companyId,
    action: 'review',
    data: {
      id: saved.id,
      version: 2,
      decision: 'approved',
      reason: 'Replacement review',
    },
  };
  assert.equal(
    (
      await send(
        managePost,
        '/api/hr/leave-management',
        adminCookie,
        reassignment
      )
    ).status,
    404
  );
  assert.equal(
    (
      await send(leavePost, '/api/hr/mobile/leave', reviewerCookie, review, {
        'X-WorkPass-Leave-Reassignment': 'v1',
      })
    ).status,
    404
  );
  process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
  try {
    assert.equal((await (await getDiscovery()).json()).data.available, true);
    assert.equal((await getQueue(applicantCookie)).status, 403);
    const beforeQueue = (await (await getQueue(adminCookie)).json()).data;
    assert.equal(beforeQueue.items.length, 1);
    assert.equal(beforeQueue.items[0].id, saved.id);
    assert.deepEqual(
      beforeQueue.items[0].unavailable.map((a: any) => a.id),
      [task.id]
    );
    assert.equal(beforeQueue.items[0].reason, undefined);
    await db()
      .update(hrPerson)
      .set({ status: 'active', version: sql`${hrPerson.version}+1` })
      .where(eq(hrPerson.id, f.reviewerPersonId));
    assert.equal(
      (await (await getQueue(adminCookie)).json()).data.items.length,
      0
    );
    await db()
      .update(hrPerson)
      .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
      .where(eq(hrPerson.id, f.reviewerPersonId));
    await db()
      .update(hrLeaveApprovalTask)
      .set({ userId: 'tw-extra' })
      .where(eq(hrLeaveApprovalTask.id, task.id));
    assert.equal(
      (await (await getQueue(adminCookie)).json()).data.items.length,
      0
    );
    await db()
      .update(hrLeaveApprovalTask)
      .set({ userId: task.userId })
      .where(eq(hrLeaveApprovalTask.id, task.id));
    assert.equal(
      (
        await send(
          managePost,
          '/api/hr/leave-management',
          applicantCookie,
          reassignment
        )
      ).status,
      403
    );
    assert.equal(
      (
        await send(
          managePost,
          '/api/hr/leave-management',
          adminCookie,
          reassignment,
          { origin: 'https://attacker.invalid' }
        )
      ).status,
      403
    );
    const reassign = await send(
      managePost,
      '/api/hr/leave-management',
      adminCookie,
      reassignment
    );
    assert.equal(reassign.status, 200);
    assert.equal((await reassign.json()).code, 0);
    const historyResponse = await getOwnerHistory(applicantCookie);
    assert.equal(historyResponse.status, 200);
    assert.equal(
      (await historyResponse.json()).data.items[0].reason,
      'Reviewer unavailable'
    );
    assert.ok((await getOwnerHistory(reviewerCookie)).status >= 400);
    assert.equal((await getOwnerHistory('')).status, 401);
    assert.equal(
      (await (await getQueue(adminCookie)).json()).data.items.length,
      0
    );
    const legacyReview = await getLeaveRequests(f.reviewer, {
      scope: 'review',
    });
    assert.ok(!legacyReview.items.some((item: any) => item.id === saved.id));
    const ownerView = await getLeaveRequests(f.employee, { scope: 'mine' });
    assert.ok(
      ownerView.items.some(
        (item: any) => item.id === saved.id && item.canCancel
      )
    );
    assert.equal((await getInbox(reviewerCookie, false)).status, 404);
    const reviewerInbox = await getInbox(reviewerCookie);
    assert.equal(reviewerInbox.status, 200);
    const visible = (await reviewerInbox.json()).data;
    assert.deepEqual(
      visible.items.map((item: any) => item.id),
      [saved.id]
    );
    assert.deepEqual(
      visible.items[0].approvers.map((a: any) => a.userId),
      [f.reviewer.userId]
    );
    assert.equal(
      (await (await getInbox(applicantCookie)).json()).data.items.length,
      0
    );
    const managedSnapshot = await managedRow(saved.id);
    const damagedTranslation = JSON.parse(managedSnapshot.snapshotJson);
    damagedTranslation.definition.nameTranslations = { zh: 42 };
    await db()
      .update(hrLeaveManagedRequest)
      .set({ snapshotJson: JSON.stringify(damagedTranslation) })
      .where(eq(hrLeaveManagedRequest.requestId, saved.id));
    const safeTranslation = (await (await getInbox(reviewerCookie)).json()).data
      .items[0];
    assert.equal(safeTranslation.policyNameTranslations, undefined);
    await db()
      .update(hrLeaveManagedRequest)
      .set({ snapshotJson: managedSnapshot.snapshotJson })
      .where(eq(hrLeaveManagedRequest.requestId, saved.id));
    await db()
      .update(hrLeaveApprovalTask)
      .set({ reason: 'Damaged historical task' })
      .where(eq(hrLeaveApprovalTask.id, task.id));
    assert.equal(
      (await (await getInbox(reviewerCookie)).json()).data.items.length,
      0
    );
    await db()
      .update(hrLeaveApprovalTask)
      .set({ reason: '' })
      .where(eq(hrLeaveApprovalTask.id, task.id));
    const legacy = await send(
      leavePost,
      '/api/hr/mobile/leave',
      reviewerCookie,
      review
    );
    assert.ok(legacy.status >= 400);
    assert.equal((await requestRow(saved.id)).status, 'pending');
    const result = await send(
      leavePost,
      '/api/hr/mobile/leave',
      reviewerCookie,
      review,
      { 'X-WorkPass-Leave-Reassignment': 'v1' }
    );
    assert.equal(result.status, 200);
    assert.equal((await result.json()).code, 0);
    assert.equal((await requestRow(saved.id)).status, 'approved');
    assert.equal((await getOwnerHistory(applicantCookie)).status, 200);
    const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    );
    assert.equal(balance.reservedMinutes, 0);
    assert.equal(balance.usedMinutes, 480);
  } finally {
    delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
  }
});

test('candidate inbox paginates without exposing or accepting another user or tenant cursor', async () => {
  const { candidateReassignLeaveTask } =
    await import('../src/modules/hr/leave-management/reassignment-candidate');
  const { candidateReassignmentInbox, decodeReassignmentCursor } =
    await import('../src/modules/hr/leave-management/reassignment-inbox-candidate');
  const { hrLeaveApprovalTask, hrLeaveTaskReassignment } =
    await import('../src/config/db/hr-leave-management-schema');
  const f = await fixture(() => ({
    name: 'Inbox pages',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  const other = await fixture();
  const saved = await submit(f);
  const oldTask = (
    await companyRows(hrLeaveApprovalTask, f.admin.companyId)
  ).find((t: any) => t.requestId === saved.id);
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  await candidateReassignLeaveTask(f.admin, {
    id: saved.id,
    version: 1,
    fromTaskId: oldTask.id,
    toUserId: f.reviewer.userId,
    reason: 'Reviewer unavailable',
    idempotencyKey: randomUUID(),
  });
  const request = await requestRow(saved.id);
  const managed = await managedRow(saved.id);
  const tasks = (
    await companyRows(hrLeaveApprovalTask, f.admin.companyId)
  ).filter((t: any) => t.requestId === saved.id);
  const event = (
    await companyRows(hrLeaveTaskReassignment, f.admin.companyId)
  )[0];
  const q = db() as any;
  const addCopies = async (from: number, to: number) => {
    for (let offset = from; offset < to; offset += 10) {
      const writes = [];
      for (let i = offset; i < offset + 10; i++) {
        const id = randomUUID(),
          taskIds = new Map(tasks.map((t: any) => [t.id, randomUUID()]));
        writes.push(
          q
            .insert(hrLeaveRequest)
            .values({ ...request, id, createdAt: request.createdAt - i - 1 })
        );
        writes.push(
          q.insert(hrLeaveManagedRequest).values({ ...managed, requestId: id })
        );
        for (const task of tasks)
          writes.push(
            q
              .insert(hrLeaveApprovalTask)
              .values({ ...task, id: taskIds.get(task.id), requestId: id })
          );
        writes.push(
          q.insert(hrLeaveTaskReassignment).values({
            ...event,
            id: randomUUID(),
            requestId: id,
            fromTaskId: taskIds.get(event.fromTaskId),
            toTaskId: taskIds.get(event.toTaskId),
            requestKey: randomUUID(),
          })
        );
      }
      await q.batch(writes);
    }
  };
  await addCopies(0, 50);
  process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
  try {
    const first = await candidateReassignmentInbox(f.reviewer, {});
    assert.equal(first.items.length, 50);
    assert.equal(typeof first.nextCursor, 'string');
    assert.ok(!first.nextCursor!.includes(saved.id));
    assert.throws(
      () => decodeReassignmentCursor(f.reviewer, first.nextCursor!, 'manager'),
      /cursor/i
    );
    const second = await candidateReassignmentInbox(f.reviewer, {
      cursor: first.nextCursor,
    });
    assert.equal(second.items.length, 1);
    assert.equal(second.nextCursor, null);
    const target = second.items[0].id;
    const exact = await candidateReassignmentInbox(f.reviewer, { id: target });
    assert.deepEqual(
      exact.items.map((item) => item.id),
      [target]
    );
    assert.equal(exact.nextCursor, null);
    assert.equal(
      (await candidateReassignmentInbox(f.employee, { id: target })).items
        .length,
      0
    );
    assert.equal(
      (await candidateReassignmentInbox(other.reviewer, { id: target })).items
        .length,
      0
    );
    assert.equal(
      (
        await candidateReassignmentInbox(f.reviewer, {
          id: 'missing-synthetic-request',
        })
      ).items.length,
      0
    );
    await assert.rejects(() =>
      candidateReassignmentInbox(f.reviewer, {
        id: target,
        cursor: first.nextCursor,
      })
    );
    assert.equal(
      new Set([...first.items, ...second.items].map((item) => item.id)).size,
      51
    );
    await assert.rejects(
      () =>
        candidateReassignmentInbox(other.reviewer, {
          cursor: first.nextCursor,
        }),
      /cursor/i
    );
    await assert.rejects(
      () =>
        candidateReassignmentInbox(f.employee, { cursor: first.nextCursor }),
      /cursor/i
    );
    await assert.rejects(
      () =>
        candidateReassignmentInbox(f.reviewer, {
          cursor: first.nextCursor + 'x',
        }),
      /cursor/i
    );
    const {
      mobileInbox,
      markMobileNoticeRead,
      mobileNotificationCandidates,
      mobileEventKey,
    } = await import('../src/server/hr/mobile-inbox');
    const { notificationView, refreshNotifications } =
      await import('../src/server/hr/notifications');
    const { hrNotification } =
      await import('../src/config/db/hr-notification-schema');
    const { hash } = await import('../src/server/hr/notifications/shared');
    const before = await mobileInbox(
      f.reviewer,
      {},
      false,
      false,
      undefined,
      true
    );
    assert.equal(before.reassignmentReviewerTruncated, false);
    assert.equal(before.reassignmentOwnerTruncated, false);
    const candidate = (
      await mobileNotificationCandidates(f.reviewer, false, undefined, true)
    ).items.find(
      (item) =>
        item.sourceId === saved.id && item.sourceType === 'leave_reassignment'
    );
    assert.ok(candidate);
    const noticeId = hash(
      f.admin.companyId + f.reviewer.userId + mobileEventKey(candidate)
    );
    await markMobileNoticeRead(
      f.reviewer,
      { id: noticeId },
      false,
      false,
      undefined,
      true
    );
    await addCopies(50, 200);
    // Simulate a previously seen task falling outside the bounded window.
    await db()
      .update(hrLeaveRequest)
      .set({ createdAt: request.createdAt - 10_000 })
      .where(eq(hrLeaveRequest.id, saved.id));
    const reviewer = await mobileInbox(
      f.reviewer,
      {},
      false,
      false,
      undefined,
      true
    );
    assert.equal(reviewer.reassignmentReviewerTruncated, true);
    assert.equal(reviewer.reassignmentOwnerTruncated, false);
    await refreshNotifications(f.reviewer, false, undefined, false, true);
    const [preserved] = await db()
      .select()
      .from(hrNotification)
      .where(eq(hrNotification.id, noticeId));
    assert.equal(preserved.active, true);
    assert.ok(preserved.readAt);
    const owner = await notificationView(f.employee, {
      fresh: true,
      reassignmentV1: true,
    });
    assert.equal(owner.reassignmentOwnerTruncated, true);
    assert.equal(owner.reassignmentReviewerTruncated, false);
    const legacy = await mobileInbox(
      f.reviewer,
      {},
      false,
      false,
      undefined,
      false
    );
    assert.equal(legacy.reassignmentReviewerTruncated, undefined);
  } finally {
    delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
  }
});

test('reassignment foreman eligibility checks all covered leave segment dates', async () => {
  const { ownApprovalAvailability } =
    await import('../src/modules/hr/leave-management/approval-availability');
  const { hrAssignment } = await import('../src/config/db/hr-core-schema');
  const { hrLeaveApprovalTask, hrLeaveSegment } =
    await import('../src/config/db/hr-leave-management-schema');
  const { reassignmentOriginalEligibility } =
    await import('../src/modules/hr/leave-management/reassignment-eligibility');
  const f = await fixture();
  await db()
    .update(hrMembership)
    .set({ role: 'foreman', version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.reviewer.membershipId));
  const assignmentId = randomUUID();
  await db().insert(hrAssignment).values({
    id: assignmentId,
    companyId: f.admin.companyId,
    personId: f.personId,
    siteId: 'synthetic-site',
    foremanUserId: f.reviewer.userId,
    startOn: '2030-01-07',
    endOn: '2030-01-07',
    createdAt: 1,
    updatedAt: 1,
  });
  await replaceWorkflow(f, {
    name: 'Foreman',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          { name: 'Review', mode: 'any', approvers: { kind: 'foreman' } },
        ],
      },
    ],
  });
  const saved = await submit(f);
  const request = await requestRow(saved.id);
  const managed = await managedRow(saved.id);
  const task = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id
  );
  const condition = reassignmentOriginalEligibility(
    f.admin,
    request,
    JSON.parse(managed.snapshotJson),
    task,
    []
  );
  const eligible = async () =>
    (
      await db()
        .select({ id: hrMembership.userId })
        .from(hrMembership)
        .where(and(condition, eq(hrMembership.userId, f.reviewer.userId)))
    ).length;
  assert.equal(await eligible(), 1);
  assert.equal(
    (await ownApprovalAvailability(f.employee, saved.id)).status,
    'not_detected'
  );
  await db().insert(hrLeaveSegment).values({
    id: randomUUID(),
    companyId: f.admin.companyId,
    requestId: saved.id,
    date: '2030-01-08',
    startMinute: 0,
    endMinute: 60,
    chargeMinutes: 60,
  });
  assert.equal(await eligible(), 0);
  assert.equal(
    (await ownApprovalAvailability(f.employee, saved.id)).status,
    'needs_attention'
  );
  await db()
    .update(hrAssignment)
    .set({ endOn: '2030-01-08' })
    .where(eq(hrAssignment.id, assignmentId));
  assert.equal(await eligible(), 1);
  assert.equal(
    (await ownApprovalAvailability(f.employee, saved.id)).status,
    'not_detected'
  );
});

test('role-selected reviewer can be replaced after role loss without restoring the old approval', async () => {
  const { candidateReassignLeaveTask } =
    await import('../src/modules/hr/leave-management/reassignment-candidate');
  const { candidateReassignmentQueue } =
    await import('../src/modules/hr/leave-management/reassignment-queue-candidate');
  const { managedDecision } =
    await import('../src/modules/hr/leave-management/requests');
  const { hrLeaveApprovalTask } =
    await import('../src/config/db/hr-leave-management-schema');
  const f = await fixture();
  await replaceWorkflow(f, {
    name: 'Role route',
    routes: [
      {
        name: 'Default',
        leaveTypes: [],
        steps: [
          {
            name: 'HR review',
            mode: 'any',
            approvers: { kind: 'roles', roleIds: ['hr'] },
          },
        ],
      },
    ],
  });
  const saved = await submit(f);
  const task = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id
  );
  assert.equal(task.userId, f.reviewer.userId);
  await db()
    .update(hrMembership)
    .set({ role: 'finance', version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.reviewer.membershipId));
  process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
  try {
    const queue = await candidateReassignmentQueue(f.admin, {});
    assert.ok(
      queue.items.some(
        (item) =>
          item.id === saved.id && item.unavailable.some((t) => t.id === task.id)
      )
    );
    await candidateReassignLeaveTask(f.admin, {
      id: saved.id,
      version: 1,
      fromTaskId: task.id,
      toUserId: f.reviewer2.userId,
      reason: 'Role changed',
      idempotencyKey: randomUUID(),
    });
    await db()
      .update(hrMembership)
      .set({ role: 'hr', version: sql`${hrMembership.version}+1` })
      .where(eq(hrMembership.id, f.reviewer.membershipId));
    const previous = await getContext(f.reviewer.userId, f.admin.companyId);
    const input = {
      id: saved.id,
      version: 2,
      decision: 'approved' as const,
      reason: 'Replacement review',
    };
    const request = await requestRow(saved.id);
    await assert.rejects(
      () => managedDecision(previous, 'review', input, request, false, true),
      /scope|review/i
    );
    await managedDecision(f.reviewer2, 'review', input, request, false, true);
    assert.equal((await requestRow(saved.id)).status, 'approved');
    const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    );
    assert.equal(balance.reservedMinutes, 0);
    assert.equal(balance.usedMinutes, 480);
  } finally {
    delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
  }
});

test('HTTP reassignment rejects a revoked session before commit and before replay', async () => {
  const { POST } = await import('../src/routes/api/hr/leave-management');
  const { getAuth } = await import('../src/core/auth');
  const { hrLeaveApprovalTask, hrLeaveTaskReassignment } =
    await import('../src/config/db/hr-leave-management-schema');
  const { hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const f = await fixture(() => ({
    name: 'Session race',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  const saved = await submit(f);
  const task = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id
  );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const login = async () => {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.admin.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    return {
      token,
      cookie: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
    };
  };
  const body = {
    companyId: f.admin.companyId,
    action: 'leave.reassign.candidate',
    data: {
      id: saved.id,
      version: 1,
      fromTaskId: task.id,
      toUserId: f.reviewer.userId,
      reason: 'Synthetic reason',
      idempotencyKey: randomUUID(),
    },
  };
  const send = (cookie: string) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/leave-management', {
        method: 'POST',
        headers: {
          cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    });
  const q = db() as any,
    original = q.batch;
  const inject = (token: string) => {
    let happened = false;
    q.batch = async function (...args: any[]) {
      q.batch = original;
      happened = true;
      await q.delete(session).where(eq(session.id, token));
      return original.apply(this, args);
    };
    return () => happened;
  };
  process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
  try {
    const first = await login(),
      injected = inject(first.token);
    const rejected = await send(first.cookie);
    q.batch = original;
    assert.equal(injected(), true);
    assert.equal(rejected.status, 409);
    assert.equal((await requestRow(saved.id)).version, 1);
    assert.equal(
      (await companyRows(hrLeaveTaskReassignment, f.admin.companyId)).length,
      0
    );
    assert.equal(
      (await companyRows(hrOperationReceipt, f.admin.companyId)).filter(
        (r: any) => r.requestKey === body.data.idempotencyKey
      ).length,
      0
    );
    const unchangedTasks = (
      await companyRows(hrLeaveApprovalTask, f.admin.companyId)
    ).filter((t: any) => t.requestId === saved.id);
    assert.equal(unchangedTasks.length, 1);
    assert.equal(unchangedTasks[0].id, task.id);
    const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    );
    assert.equal(balance.reservedMinutes, 480);
    assert.equal(balance.usedMinutes, 0);
    assert.equal(
      (await companyRows(hrAuditLog, f.admin.companyId)).filter(
        (r: any) => r.action === body.action && r.entityId === saved.id
      ).length,
      0
    );
    const second = await login();
    assert.equal((await send(second.cookie)).status, 200);
    const third = await login(),
      replayInjected = inject(third.token);
    const replay = await send(third.cookie);
    q.batch = original;
    assert.equal(replayInjected(), true);
    assert.equal(replay.status, 409);
    assert.equal(
      (await companyRows(hrLeaveTaskReassignment, f.admin.companyId)).length,
      1
    );
    const fourth = await login();
    assert.equal((await send(fourth.cookie)).status, 200);
    assert.equal(
      (await companyRows(hrLeaveTaskReassignment, f.admin.companyId)).length,
      1
    );
  } finally {
    q.batch = original;
    delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
  }
});

test('HTTP reassignment queue and owner history reject session revocation before response', async () => {
  const { GET, POST } = await import('../src/routes/api/hr/leave-management');
  const { getAuth } = await import('../src/core/auth');
  const { hrLeaveApprovalTask } =
    await import('../src/config/db/hr-leave-management-schema');
  const f = await fixture(() => ({
    name: 'Read session race',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  const saved = await submit(f);
  const task = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id
  );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const login = async (userId: string) => {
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
    return {
      token,
      cookie: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
    };
  };
  const get = (cookie: string, view: string) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/leave-management?companyId=${f.admin.companyId}&view=${view}`,
        { headers: { cookie } }
      ),
    });
  const q = db() as any,
    original = q.batch;
  const inject = (token: string) => {
    let happened = false;
    q.batch = async function (...args: any[]) {
      q.batch = original;
      happened = true;
      await q.delete(session).where(eq(session.id, token));
      return original.apply(this, args);
    };
    return () => happened;
  };
  process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
  try {
    const admin = await login(f.admin.userId);
    assert.equal(
      (await get(admin.cookie, 'reassignmentQueueCandidate')).status,
      200
    );
    const raceAdmin = await login(f.admin.userId),
      adminInjected = inject(raceAdmin.token);
    const queue = await get(raceAdmin.cookie, 'reassignmentQueueCandidate');
    q.batch = original;
    assert.equal(adminInjected(), true);
    assert.equal(queue.status, 409);
    const body = {
      companyId: f.admin.companyId,
      action: 'leave.reassign.candidate',
      data: {
        id: saved.id,
        version: 1,
        fromTaskId: task.id,
        toUserId: f.reviewer.userId,
        reason: 'Synthetic history reason',
        idempotencyKey: randomUUID(),
      },
    };
    const posted = await POST({
      request: new Request('http://localhost:3000/api/hr/leave-management', {
        method: 'POST',
        headers: {
          cookie: admin.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    });
    assert.equal(posted.status, 200);
    const owner = await login(f.employee.userId);
    const view = `reassignmentOwnerHistoryCandidate&requestId=${saved.id}`;
    const valid = await get(owner.cookie, view);
    assert.equal(valid.status, 200);
    assert.equal(
      (await valid.json()).data.items[0].reason,
      'Synthetic history reason'
    );
    const raceOwner = await login(f.employee.userId),
      ownerInjected = inject(raceOwner.token);
    const history = await get(raceOwner.cookie, view);
    q.batch = original;
    assert.equal(ownerInjected(), true);
    assert.equal(history.status, 409);
    assert.equal(
      JSON.stringify(await history.json()).includes('Synthetic history reason'),
      false
    );
  } finally {
    q.batch = original;
    delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
  }
});

test('reassigned reviewer HTTP inbox and approval reject session revocation before return or commit', async () => {
  const { POST: managePost } =
    await import('../src/routes/api/hr/leave-management');
  const { GET: mobileGet, POST: mobilePost } =
    await import('../src/routes/api/hr/mobile/leave');
  const { getAuth } = await import('../src/core/auth');
  const { hrLeaveApprovalTask, hrLeaveTaskReassignment } =
    await import('../src/config/db/hr-leave-management-schema');
  const f = await fixture(() => ({
    name: 'Reviewer session race',
    routes: [
      { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
    ],
  }));
  const saved = await submit(f);
  const task = (await companyRows(hrLeaveApprovalTask, f.admin.companyId)).find(
    (t: any) => t.requestId === saved.id
  );
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.reviewerPersonId));
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const login = async (userId: string) => {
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
    return {
      token,
      cookie: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
    };
  };
  const q = db() as any,
    original = q.batch;
  const inject = (token: string) => {
    let happened = false;
    q.batch = async function (...args: any[]) {
      q.batch = original;
      happened = true;
      await q.delete(session).where(eq(session.id, token));
      return original.apply(this, args);
    };
    return () => happened;
  };
  const headers = (cookie: string) => ({
    cookie,
    origin: 'http://localhost:3000',
    'content-type': 'application/json',
    'X-WorkPass-Leave-Reassignment': 'v1',
  });
  const review = {
    companyId: f.admin.companyId,
    action: 'review',
    data: {
      id: saved.id,
      version: 2,
      decision: 'approved',
      reason: 'Synthetic approval',
    },
  };
  const get = (cookie: string) =>
    mobileGet({
      request: new Request(
        `http://localhost:3000/api/hr/mobile/leave?companyId=${f.admin.companyId}&view=reassignment-candidate&id=${saved.id}`,
        { headers: headers(cookie) }
      ),
    });
  const post = (cookie: string) =>
    mobilePost({
      request: new Request('http://localhost:3000/api/hr/mobile/leave', {
        method: 'POST',
        headers: headers(cookie),
        body: JSON.stringify(review),
      }),
    });
  process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
  try {
    const admin = await login(f.admin.userId);
    const reassign = {
      companyId: f.admin.companyId,
      action: 'leave.reassign.candidate',
      data: {
        id: saved.id,
        version: 1,
        fromTaskId: task.id,
        toUserId: f.reviewer.userId,
        reason: 'Synthetic replacement',
        idempotencyKey: randomUUID(),
      },
    };
    assert.equal(
      (
        await managePost({
          request: new Request(
            'http://localhost:3000/api/hr/leave-management',
            {
              method: 'POST',
              headers: headers(admin.cookie),
              body: JSON.stringify(reassign),
            }
          ),
        })
      ).status,
      200
    );
    const reader = await login(f.reviewer.userId);
    const read = await get(reader.cookie);
    assert.equal(read.status, 200);
    assert.equal((await read.json()).data.items[0].id, saved.id);
    const raceRead = await login(f.reviewer.userId),
      readInjected = inject(raceRead.token);
    const refusedRead = await get(raceRead.cookie);
    q.batch = original;
    assert.equal(readInjected(), true);
    assert.equal(refusedRead.status, 401);
    assert.equal(
      JSON.stringify(await refusedRead.json()).includes(saved.id),
      false
    );
    const raceWrite = await login(f.reviewer.userId),
      writeInjected = inject(raceWrite.token);
    const refusedWrite = await post(raceWrite.cookie);
    q.batch = original;
    assert.equal(writeInjected(), true);
    assert.equal(refusedWrite.status, 401);
    const request = await requestRow(saved.id);
    assert.equal(request.status, 'pending');
    assert.equal(request.version, 2);
    const active = (
      await companyRows(hrLeaveApprovalTask, f.admin.companyId)
    ).find(
      (t: any) => t.requestId === saved.id && t.userId === f.reviewer.userId
    );
    assert.equal(active.decision, 'pending');
    const balance = (await companyRows(hrLeaveBalance, f.admin.companyId)).find(
      (b: any) => b.personId === f.personId
    );
    assert.equal(balance.reservedMinutes, 480);
    assert.equal(balance.usedMinutes, 0);
    assert.equal(
      (await companyRows(hrLeaveTaskReassignment, f.admin.companyId)).filter(
        (h: any) => h.requestId === saved.id
      ).length,
      1
    );
    const retry = await login(f.reviewer.userId);
    assert.equal((await post(retry.cookie)).status, 200);
    assert.equal((await requestRow(saved.id)).status, 'approved');
    const finalBalance = (
      await companyRows(hrLeaveBalance, f.admin.companyId)
    ).find((b: any) => b.personId === f.personId);
    assert.equal(finalBalance.reservedMinutes, 0);
    assert.equal(finalBalance.usedMinutes, 480);
  } finally {
    q.batch = original;
    delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
  }
});

for (const change of ['applicant-name', 'reviewer-restored'] as const) {
  test(`reassignment queue rejects ${change} before returning a stale row`, async () => {
    const { GET } = await import('../src/routes/api/hr/leave-management');
    const { getAuth } = await import('../src/core/auth');
    const f = await fixture(() => ({
      name: 'Queue freshness',
      routes: [
        { name: 'Default', leaveTypes: [], steps: [step('tw-reviewer2')] },
      ],
    }));
    const saved = await submit(f);
    await db()
      .update(hrPerson)
      .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
      .where(eq(hrPerson.id, f.reviewerPersonId));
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
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
    const send = () =>
      GET({
        request: new Request(
          `http://localhost:3000/api/hr/leave-management?companyId=${f.admin.companyId}&view=reassignmentQueueCandidate`,
          { headers: { cookie } }
        ),
      });
    process.env.HR_LEAVE_REASSIGN_TEST_GATE = '1';
    const q = db() as any,
      original = q.batch;
    try {
      const before = await send();
      assert.equal(before.status, 200);
      assert.equal((await before.json()).data.items[0].id, saved.id);
      let injected = false;
      q.batch = async function (...args: any[]) {
        q.batch = original;
        injected = true;
        if (change === 'applicant-name')
          await q
            .update(hrPerson)
            .set({ fullName: 'Changed synthetic name' })
            .where(eq(hrPerson.id, f.personId));
        else
          await q
            .update(hrPerson)
            .set({ status: 'active', version: sql`${hrPerson.version}+1` })
            .where(eq(hrPerson.id, f.reviewerPersonId));
        return original.apply(this, args);
      };
      const stale = await send();
      q.batch = original;
      assert.equal(injected, true);
      assert.equal(stale.status, 409);
      assert.equal(
        JSON.stringify(await stale.json()).includes(saved.id),
        false
      );
      const fresh = await send();
      assert.equal(fresh.status, 200);
      const items = (await fresh.json()).data.items;
      if (change === 'applicant-name')
        assert.equal(items[0].personName, 'Changed synthetic name');
      else assert.equal(items.length, 0);
    } finally {
      q.batch = original;
      delete process.env.HR_LEAVE_REASSIGN_TEST_GATE;
    }
  });
}
