import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';

import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { quantityFixture } from './helpers/hr-work-quantities-fixture';

const dir = await mkdtemp(join(tmpdir(), 'workpass-pending-payroll-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-pending-payroll-test-only',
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
const d1 = process.env.HR_PENDING_REAL_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { singaporeToday } = await import('../src/modules/hr/core');
const { hrPayroll } = await import('../src/config/db/hr-operations-schema');
const { payrollSettlementCommand } =
  await import('../src/modules/hr/payroll-settlement');
const { leaveCommand } = await import('../src/modules/hr/leave');
const { ClaimService } = await import('../src/modules/hr/claims/service');
const { claimAuthority } = await import('../src/modules/hr/claims/authority');
const { session } = await import('../src/config/db/schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { getAuth } = await import('../src/core/auth');
const { POST } = await import('../src/routes/api/hr/payroll-settlement');
// The local workerd proxy can drop an idle connection during the heavy auth
// imports. Retry only an idempotent preflight, never a business write.
if (d1) {
  try {
    await db().run(sql`select 1`);
  } catch (error) {
    let cause: any = error;
    let reset = false;
    for (let i = 0; cause && i < 8; i++, cause = cause.cause)
      if (cause.code === 'ECONNRESET') reset = true;
    if (!reset) throw error;
    console.log('Local D1 preflight connection reset; retrying read only.');
    await db().run(sql`select 1`);
  }
}
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
});

test('real leave and claim submissions appear in payroll advisory until independently decided', async () => {
  const f = await quantityFixture(),
    today = singaporeToday();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic current employer',
    startOn: '2020-01-01',
    status: 'active',
  });
  const policy = monthlyPayrollPolicy();
  policy.effectiveFrom = '2020-01-01';
  const saved: any = await payrollSettlementCommand(f.admin, 'policy.save', {
    personId: f.person.id,
    definition: policy,
    idempotencyKey: randomUUID(),
  });
  await payrollSettlementCommand(f.admin, 'policy.publish', {
    id: saved.id,
    version: saved.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const actor = { companyId: f.company.id, userId: f.contexts.worker!.userId },
    admin = { companyId: f.company.id, userId: f.admin.userId };
  const workerClaims = new ClaimService(claimAuthority(f.contexts.worker!)),
    adminClaims = new ClaimService(claimAuthority(f.admin));
  await adminClaims.publishPolicy(admin, {
    category: 'synthetic-travel',
    expectedVersion: 0,
    definition: {
      name: 'Synthetic travel',
      currency: 'SGD',
      perClaim: { mode: 'unlimited' },
      monthly: { mode: 'unlimited' },
      yearly: { mode: 'unlimited' },
      prorate: false,
      receiptRequired: false,
      mode: 'receipt',
    },
    operationKey: randomUUID(),
  });
  const draft = await workerClaims.create(actor, {
    personId: f.person.id,
    category: 'synthetic-travel',
    operationKey: randomUUID(),
    draft: {
      purpose: 'Synthetic private purpose',
      receipts: [
        {
          occurredOn: today,
          merchant: 'Synthetic',
          receiptNumber: 'SYNTHETIC-001',
          originalCurrency: 'SGD',
          originalCents: 100,
          entryMode: 'manual',
          confirmedFields: true,
          attachmentIds: [],
        },
      ],
    },
  });
  const submitted = await workerClaims.submit(actor, {
    id: draft.id,
    version: draft.version,
    operationKey: randomUUID(),
  });
  const leave = await leaveCommand(f.contexts.worker!, 'submit', {
    leaveType: 'other',
    startOn: today,
    endOn: today,
    reason: 'Synthetic private reason',
    idempotencyKey: randomUUID(),
  });
  const input = {
    personId: f.person.id,
    period: today.slice(0, 7),
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    absenceDays: [],
    manualLines: [],
    employeeNote: '',
    managementNote: '',
  };
  const preview = async () =>
    payrollSettlementCommand(f.admin, 'preview', {
      intent: input,
    }) as Promise<any>;
  const pending = await preview();
  assert.deepEqual(pending.pendingSources, {
    visiblePendingLeave: 1,
    submittedClaimsInMonths: 1,
  });
  assert.equal(
    JSON.stringify(pending.pendingSources).includes('private'),
    false
  );
  // Use the real-clock fixture for the HTTP guard; the separate frozen-clock
  // window suite encountered local workerd connection resets before authentication.
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const post = () =>
    POST({
      request: new Request('http://localhost:3000/api/hr/payroll-settlement', {
        method: 'POST',
        headers: {
          cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: f.company.id,
          action: 'preview',
          data: { intent: input },
        }),
      }),
    });
  assert.equal((await post()).status, 200);
  const q = db(),
    originalBatch = q.batch;
  let injected = false;
  q.batch = async function (...args: any[]) {
    const target = (args[0] as any[]).some((v) => {
      const query = v.toSQL?.().sql ?? '';
      return (
        query.includes('hr_leave_request') && query.includes('hr_claim_request')
      );
    });
    if (target && !injected) {
      injected = true;
      q.batch = originalBatch;
      await q
        .update(hrLeaveRequest)
        .set({ status: 'approved' })
        .where(eq(hrLeaveRequest.id, leave.id));
    }
    return originalBatch.apply(this, args);
  };
  try {
    const raced = await post();
    assert.ok(injected);
    assert.equal(raced.status, 409);
    assert.match(raced.headers.get('cache-control') || '', /no-store/);
  } finally {
    q.batch = originalBatch;
  }
  // Restore only this synthetic fault-injection row for the original review.
  await q
    .update(hrLeaveRequest)
    .set({ status: 'pending' })
    .where(eq(hrLeaveRequest.id, leave.id));
  await leaveCommand(f.contexts.hr!, 'review', {
    id: leave.id,
    version: 1,
    decision: 'rejected',
    reason: 'Synthetic decision',
  });
  await adminClaims.decide(admin, {
    id: draft.id,
    version: submitted.version,
    decision: 'reject',
    reason: 'Synthetic decision',
    operationKey: randomUUID(),
  });
  assert.deepEqual((await preview()).pendingSources, {
    visiblePendingLeave: 0,
    submittedClaimsInMonths: 0,
  });
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, f.company.id))
    ).length,
    0
  );
});
