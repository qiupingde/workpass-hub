import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createClient } from '@libsql/client';
import { eq, sql } from 'drizzle-orm';

import {
  applyD1Migrations,
  d1MigrationStatements,
} from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-roster-year-candidate-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  HR_ROSTER_YEAR_CANDIDATE: '1',
  HR_ROSTER_LEAVE_TEST_GATE: '1',
  AUTH_SECRET: 'synthetic-test-only',
});
if (process.env.HR_YEAR_MIGRATION_CHAIN !== '1') {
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
}
const client = createClient({ url: process.env.DATABASE_URL! });
if (process.env.HR_YEAR_MIGRATION_CHAIN === '1') {
  await applyD1Migrations(client);
  await client.batch(
    d1MigrationStatements(
      await readFile(
        'migrations/candidates/0075_roster_storage_review.sql',
        'utf8'
      )
    ),
    'write'
  );
}
for (const statement of (
  await readFile('migrations/candidates/0076_leave_year_allocation.sql', 'utf8')
).split('--> statement-breakpoint'))
  if (statement.trim()) await client.execute(statement.trim());
client.close();
const d1 = process.env.HR_YEAR_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const { hrLeaveBalance } =
  await import('../src/config/db/hr-leave-management-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { candidateReserveSteps, candidateTransitionSteps } =
  await import('../src/modules/hr/leave-entitlements/roster-year-lifecycle-candidate');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
});
const id = () => randomUUID();
async function fixture() {
  const owner = id();
  await db()
    .insert(user)
    .values({ id: owner, name: 'Synthetic', email: `${owner}@test.example` });
  const company = await createCompany(owner, { name: 'Synthetic' }),
    ctx = await getContext(owner, company.id);
  const person = await coreCommand(ctx, 'person.save', {
    fullName: 'Synthetic',
    status: 'active',
  });
  const requestId = id(),
    key = id(),
    first = id(),
    second = id();
  await db().insert(hrLeaveRequest).values({
    id: requestId,
    companyId: company.id,
    personId: person.id,
    userId: owner,
    leaveType: 'annual',
    startOn: '2030-12-31',
    endOn: '2031-01-01',
    reason: 'Synthetic',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  for (const [balanceId, year] of [
    [first, 2030],
    [second, 2031],
  ] as const)
    await db().insert(hrLeaveBalance).values({
      id: balanceId,
      companyId: company.id,
      personId: person.id,
      policyKey: key,
      year,
      grantedMinutes: 500,
      updatedAt: Date.now(),
    });
  const proof = {
    version: 1 as const,
    attribution: 'natural_date' as const,
    segments: [
      {
        date: '2030-12-31',
        businessDate: '2030-12-31',
        startMinute: 1320,
        endMinute: 1440,
        chargeMinutes: 120,
      },
      {
        date: '2031-01-01',
        businessDate: '2030-12-31',
        startMinute: 0,
        endMinute: 360,
        chargeMinutes: 360,
      },
    ],
    allocations: [
      { year: 2030, balanceId: first, minutes: 120 },
      { year: 2031, balanceId: second, minutes: 360 },
    ],
  };
  return {
    ctx,
    personId: person.id,
    requestId,
    policyKey: key,
    proof,
    first,
    second,
  };
}
async function values(f: Awaited<ReturnType<typeof fixture>>) {
  return Promise.all(
    [f.first, f.second].map(async (id) => {
      const [b] = await db()
        .select()
        .from(hrLeaveBalance)
        .where(eq(hrLeaveBalance.id, id));
      return [b.reservedMinutes, b.usedMinutes];
    })
  );
}
const sourceGuard = sql`1`,
  payrollGuard = sql`1`;
test('isolated multi-year reservation, approval, payroll lock and refund are atomic', async () => {
  const f = await fixture();
  await atomic((q) => candidateReserveSteps(f.ctx, q, { ...f, sourceGuard }));
  assert.deepEqual(await values(f), [
    [120, 0],
    [360, 0],
  ]);
  const input = { ...f, sourceGuard, payrollGuard };
  await assert.rejects(() =>
    atomic((q) =>
      candidateTransitionSteps(f.ctx, q, {
        ...input,
        payrollGuard: sql`0`,
        action: 'approve',
      })
    )
  );
  assert.deepEqual(await values(f), [
    [120, 0],
    [360, 0],
  ]);
  const results = await Promise.allSettled([
    atomic((q) =>
      candidateTransitionSteps(f.ctx, q, { ...input, action: 'approve' })
    ),
    atomic((q) =>
      candidateTransitionSteps(f.ctx, q, { ...input, action: 'approve' })
    ),
  ]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.deepEqual(await values(f), [
    [0, 120],
    [0, 360],
  ]);
  await atomic((q) =>
    candidateTransitionSteps(f.ctx, q, { ...input, action: 'revoke' })
  );
  assert.deepEqual(await values(f), [
    [0, 0],
    [0, 0],
  ]);
  await assert.rejects(() =>
    atomic((q) =>
      candidateTransitionSteps(f.ctx, q, { ...input, action: 'revoke' })
    )
  );
});
test('insufficient later-year balance rolls back earlier-year reservation and pending release is one-time', async () => {
  const f = await fixture();
  await db()
    .update(hrLeaveBalance)
    .set({ grantedMinutes: 100 })
    .where(eq(hrLeaveBalance.id, f.second));
  await assert.rejects(() =>
    atomic((q) => candidateReserveSteps(f.ctx, q, { ...f, sourceGuard }))
  );
  assert.deepEqual(await values(f), [
    [0, 0],
    [0, 0],
  ]);
  await db()
    .update(hrLeaveBalance)
    .set({ grantedMinutes: 500 })
    .where(eq(hrLeaveBalance.id, f.second));
  await atomic((q) => candidateReserveSteps(f.ctx, q, { ...f, sourceGuard }));
  await atomic((q) =>
    candidateTransitionSteps(f.ctx, q, {
      ...f,
      sourceGuard,
      payrollGuard,
      action: 'release',
    })
  );
  assert.deepEqual(await values(f), [
    [0, 0],
    [0, 0],
  ]);
  await assert.rejects(() =>
    atomic((q) =>
      candidateTransitionSteps(f.ctx, q, {
        ...f,
        sourceGuard,
        payrollGuard,
        action: 'release',
      })
    )
  );
});
test('candidate rejects changed source, wrong tenant, corrupted proof and immutable rows', async () => {
  const f = await fixture(),
    foreign = await fixture();
  await assert.rejects(() =>
    atomic((q) =>
      candidateReserveSteps(f.ctx, q, { ...f, sourceGuard: sql`0` })
    )
  );
  await assert.rejects(() =>
    atomic((q) => candidateReserveSteps(foreign.ctx, q, { ...f, sourceGuard }))
  );
  const altered = {
    ...f.proof,
    allocations: f.proof.allocations.map((a, i) =>
      i ? { ...a, minutes: a.minutes - 1 } : a
    ),
  };
  assert.throws(() =>
    candidateReserveSteps(f.ctx, db(), { ...f, proof: altered, sourceGuard })
  );
  await atomic((q) => candidateReserveSteps(f.ctx, q, { ...f, sourceGuard }));
  await assert.rejects(() =>
    db().run(
      sql`update hr_leave_year_candidate_allocation set minutes=1 where request_id=${f.requestId}`
    )
  );
  await assert.rejects(() =>
    db().run(
      sql`delete from hr_leave_year_candidate_allocation where request_id=${f.requestId}`
    )
  );
  await assert.rejects(() =>
    db().run(
      sql`update hr_leave_year_candidate set proof_json='{}' where request_id=${f.requestId}`
    )
  );
  await assert.rejects(() =>
    db().run(
      sql`insert or replace into hr_leave_year_candidate(request_id,company_id,person_id,policy_key,proof_json,state) values(${f.requestId},${f.ctx.companyId},${f.personId},${f.policyKey},'{}','pending')`
    )
  );
  assert.deepEqual(await values(f), [
    [120, 0],
    [360, 0],
  ]);
});
