import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { seedPendingPayrollSources } from './helpers/hr-pending-payroll-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { quantityFixture } from './helpers/hr-work-quantities-fixture';

const dir = await mkdtemp(join(tmpdir(), 'workpass-payroll-pending-race-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-payroll-pending-test-only',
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
const d1 = process.env.HR_PENDING_RACE_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { claimRequest } = await import('../src/config/db/hr-claim-schema');
const { pendingPayrollSources } =
  await import('../src/modules/hr/payroll-settlement/pending-sources');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
});

test('pending source changes before response fail closed and can be refreshed', async () => {
  const f = await quantityFixture(),
    foreign = await quantityFixture();
  const seeded = await seedPendingPayrollSources(f, foreign);
  const read = () =>
    pendingPayrollSources(f.admin, f.person.id, '2030-03-01', '2030-03-31');
  assert.deepEqual(await read(), {
    visiblePendingLeave: 1,
    submittedClaimsInMonths: 1,
  });
  const q = db(),
    original = q.batch;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    await q
      .update(hrLeaveRequest)
      .set({ status: 'approved' })
      .where(eq(hrLeaveRequest.id, seeded.leave));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(read(), /changed/i);
  } finally {
    q.batch = original;
  }
  assert.deepEqual(await read(), {
    visiblePendingLeave: 0,
    submittedClaimsInMonths: 1,
  });
  q.batch = async function (...args: any[]) {
    q.batch = original;
    await q
      .update(claimRequest)
      .set({ status: 'approved' })
      .where(eq(claimRequest.id, seeded.claim));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(read(), /changed/i);
  } finally {
    q.batch = original;
  }
  assert.deepEqual(await read(), {
    visiblePendingLeave: 0,
    submittedClaimsInMonths: 0,
  });
});

test('same-count source replacement and version changes invalidate the advisory', async () => {
  const f = await quantityFixture(),
    foreign = await quantityFixture();
  const seeded = await seedPendingPayrollSources(f, foreign);
  const read = () =>
    pendingPayrollSources(f.admin, f.person.id, '2030-03-01', '2030-03-31');
  const q = db(),
    original = q.batch;
  const replace = async (table: any, id: string, status: string) => {
    const [row] = await q.select().from(table).where(eq(table.id, id));
    await q.update(table).set({ status }).where(eq(table.id, id));
    await q.insert(table).values({ ...row, id: randomUUID() });
  };
  for (const [table, id] of [
    [hrLeaveRequest, seeded.leave],
    [claimRequest, seeded.claim],
  ] as const) {
    q.batch = async function (...args: any[]) {
      q.batch = original;
      await replace(table, id, 'approved');
      return original.apply(this, args);
    };
    try {
      await assert.rejects(read(), /changed/i);
    } finally {
      q.batch = original;
    }
    assert.deepEqual(await read(), {
      visiblePendingLeave: 1,
      submittedClaimsInMonths: 1,
    });
  }
  const [claim] = await q
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, seeded.claim));
  // The original is now approved; change the currently submitted replacement.
  const submitted = await q
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.status, 'submitted'));
  const current = submitted.find(
    (r: any) =>
      r.companyId === f.company.id &&
      r.personId === f.person.id &&
      r.bucketMonth === '2030-03'
  );
  assert.ok(claim && current);
  q.batch = async function (...args: any[]) {
    q.batch = original;
    await q
      .update(claimRequest)
      .set({ version: current.version + 1 })
      .where(eq(claimRequest.id, current.id));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(read(), /changed/i);
  } finally {
    q.batch = original;
  }
  assert.deepEqual(await read(), {
    visiblePendingLeave: 1,
    submittedClaimsInMonths: 1,
  });
  const pending = await q
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.status, 'pending'));
  const currentLeave = pending.find(
    (r: any) =>
      r.companyId === f.company.id &&
      r.personId === f.person.id &&
      r.startOn === '2030-03-14'
  );
  assert.ok(currentLeave);
  q.batch = async function (...args: any[]) {
    q.batch = original;
    await q
      .update(hrLeaveRequest)
      .set({ version: currentLeave.version + 1 })
      .where(eq(hrLeaveRequest.id, currentLeave.id));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(read(), /changed/i);
  } finally {
    q.batch = original;
  }
  assert.deepEqual(await read(), {
    visiblePendingLeave: 1,
    submittedClaimsInMonths: 1,
  });
});
