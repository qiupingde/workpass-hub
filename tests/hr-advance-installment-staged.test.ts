import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { independentChecker } from './helpers/hr-independent-checker';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-installment-staged-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-isolated-installment-test-secret',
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
const useD1 = process.env.HR_INSTALLMENT_D1 === '1';
const dispose = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrAdvance, hrPayment, hrPayroll, hrAllocation } =
  await import('../src/config/db/hr-operations-schema');
const { hrAuditLog, hrMembership } =
  await import('../src/config/db/hr-core-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { operationsCommand, getOperations } =
  await import('../src/modules/hr/operations');
const {
  stageAdvanceInstallmentDisbursement,
  stageAdvanceInstallmentReversal,
  stageAdvanceInstallmentRefund,
  stageAdvanceInstallmentAllocation,
  stageSourceAdvanceInstallmentAllocation,
  readStagedAdvanceCash,
  readOwnStagedAdvanceCash,
} = await import('../src/modules/hr/operations/advance-installment-staged');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, dispose ? undefined : db());
});
for (const id of ['staged-owner', 'staged-other'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const company = await createCompany('staged-owner', {
  name: 'Synthetic staged company',
});
const companyB = await createCompany('staged-other', {
  name: 'Other synthetic company',
});
const admin = await getContext('staged-owner', company.id),
  other = await getContext('staged-other', companyB.id);
const person = await coreCommand(admin, 'person.save', {
  fullName: 'Synthetic Person',
  status: 'active',
});
const checker = await independentChecker(admin);
async function setup(date = '2035-01-01') {
  const a = await operationsCommand(admin, 'advance.create', {
    personId: person.id,
    amountCents: 10000,
    occurredOn: date,
    reason: 'Synthetic advance',
    idempotencyKey: crypto.randomUUID(),
  });
  await operationsCommand(checker, 'advance.approve', {
    id: a.id,
    version: 1,
    reason: 'Independent review',
    idempotencyKey: crypto.randomUUID(),
  });
  return a.id;
}
test('experimental installment writes reject production and development before touching the ledger', async () => {
  const id = await setup();
  const before = await db()
    .select()
    .from(hrAdvance)
    .where(eq(hrAdvance.id, id));
  const priorEnv = process.env.NODE_ENV;
  try {
    for (const environment of ['production', 'development']) {
      process.env.NODE_ENV = environment;
      for (const invoke of [
        () =>
          stageAdvanceInstallmentDisbursement(admin, {
            id,
            version: 2,
            amountCents: 2500,
            occurredOn: '2035-01-02',
            method: 'bank',
            reference: 'synthetic',
            reason: 'test',
            idempotencyKey: randomUUID(),
          }),
        () => stageAdvanceInstallmentRefund(admin, {}),
        () => stageAdvanceInstallmentReversal(admin, {}),
        () => stageAdvanceInstallmentAllocation(admin, {}),
        () => stageSourceAdvanceInstallmentAllocation(admin, {}),
      ])
        await assert.rejects(invoke, /restricted to isolated tests/);
    }
  } finally {
    process.env.NODE_ENV = priorEnv;
  }
  assert.deepEqual(
    await db().select().from(hrAdvance).where(eq(hrAdvance.id, id)),
    before
  );
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.advanceId, id)))
      .length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAllocation)
        .where(eq(hrAllocation.advanceId, id))
    ).length,
    0
  );
});
async function current(id: string) {
  return (await db().select().from(hrAdvance).where(eq(hrAdvance.id, id)))[0];
}
const input = (
  id: string,
  version: number,
  amountCents: number,
  date: string,
  key = crypto.randomUUID()
) => ({
  id,
  version,
  amountCents,
  occurredOn: date,
  method: 'bank',
  reference: 'synthetic',
  reason: 'test',
  idempotencyKey: key,
});

test('staged payroll reservation uses paid cash and approval rechecks it atomically', async () => {
  const advanceId = await setup('2020-01-01');
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(advanceId, 2, 4000, '2020-01-02')
  );
  const payroll = await operationsCommand(admin, 'payroll.create', {
    personId: person.id,
    period: '2020-01',
    grossCents: 10000,
    otherDeductionsCents: 0,
    idempotencyKey: crypto.randomUUID(),
  });
  const reservation = {
    payrollId: payroll.id,
    advanceId,
    amountCents: 2500,
    version: 1,
    advanceVersion: 3,
    idempotencyKey: crypto.randomUUID(),
  };
  const allocated = await stageAdvanceInstallmentAllocation(admin, reservation);
  assert.deepEqual(
    await stageAdvanceInstallmentAllocation(admin, reservation),
    allocated
  );
  assert.equal((await current(advanceId)).allocatedCents, 2500);
  const initialBalance = await readStagedAdvanceCash(admin, advanceId);
  assert.equal(initialBalance.status, 'verified');
  if (initialBalance.status === 'verified') {
    assert.equal(initialBalance.disbursedCents, 4000);
    assert.equal(initialBalance.reservedCents, 2500);
    assert.equal(initialBalance.availableCents, 1500);
    assert.equal(initialBalance.undisbursedCents, 6000);
  }
  await assert.rejects(readStagedAdvanceCash(other, advanceId), /not found/i);
  const noFinance = await independentChecker(admin, 'foreman');
  await assert.rejects(
    readStagedAdvanceCash(noFinance, advanceId),
    /permission/i
  );
  await assert.rejects(
    stageAdvanceInstallmentRefund(
      admin,
      input(advanceId, 4, 1600, '2020-01-03')
    ),
    /locked|changed/i
  );
  const [cash] = await db()
    .select()
    .from(hrPayment)
    .where(
      and(
        eq(hrPayment.advanceId, advanceId),
        eq(hrPayment.kind, 'advance_disbursement')
      )
    );
  await assert.rejects(
    stageAdvanceInstallmentReversal(admin, {
      id: cash.id,
      version: cash.version,
      occurredOn: '2020-01-03',
      reason: 'Cannot reverse allocated cash',
      idempotencyKey: crypto.randomUUID(),
    }),
    /locked|changed/i
  );
  await db()
    .update(hrPayment)
    .set({ amountCents: 2000 })
    .where(eq(hrPayment.id, cash.id));
  const badBalance = await readStagedAdvanceCash(admin, advanceId);
  assert.deepEqual(badBalance, { id: advanceId, status: 'review_required' });
  await assert.rejects(
    operationsCommand(checker, 'payroll.approve', {
      id: payroll.id,
      version: 2,
      ruleReviewNote: 'Independent review',
      idempotencyKey: crypto.randomUUID(),
    }),
    /payment records|cash history/i
  );
  const [unchanged] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  assert.equal(unchanged.status, 'draft');
  assert.equal(unchanged.snapshotJson, null);
  await db()
    .update(hrPayment)
    .set({ amountCents: 4000 })
    .where(eq(hrPayment.id, cash.id));
  await db()
    .update(hrPayroll)
    .set({ allocatedCents: 2600 })
    .where(eq(hrPayroll.id, payroll.id));
  await assert.rejects(
    operationsCommand(checker, 'payroll.approve', {
      id: payroll.id,
      version: 2,
      ruleReviewNote: 'Independent review',
      idempotencyKey: crypto.randomUUID(),
    }),
    /payment records|cash history/i
  );
  await db()
    .update(hrPayroll)
    .set({ allocatedCents: 2500 })
    .where(eq(hrPayroll.id, payroll.id));
  await operationsCommand(checker, 'payroll.approve', {
    id: payroll.id,
    version: 2,
    ruleReviewNote: 'Independent review',
    idempotencyKey: crypto.randomUUID(),
  });
  const [settled] = await db()
    .select()
    .from(hrAllocation)
    .where(eq(hrAllocation.id, allocated.id));
  assert.equal(settled.status, 'settled');
  assert.equal((await current(advanceId)).allocatedCents, 2500);
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(advanceId, 4, 2000, '2020-01-04')
  );
  const nextPayroll = await operationsCommand(admin, 'payroll.create', {
    personId: person.id,
    period: '2020-02',
    grossCents: 10000,
    otherDeductionsCents: 0,
    idempotencyKey: crypto.randomUUID(),
  });
  await stageAdvanceInstallmentAllocation(admin, {
    payrollId: nextPayroll.id,
    advanceId,
    amountCents: 3500,
    version: 1,
    advanceVersion: 5,
    idempotencyKey: crypto.randomUUID(),
  });
  await operationsCommand(checker, 'payroll.approve', {
    id: nextPayroll.id,
    version: 2,
    ruleReviewNote: 'Second independent review',
    idempotencyKey: crypto.randomUUID(),
  });
  assert.equal((await current(advanceId)).allocatedCents, 6000);
  const finalBalance = await readStagedAdvanceCash(admin, advanceId);
  assert.equal(finalBalance.status, 'verified');
  if (finalBalance.status === 'verified') {
    assert.equal(finalBalance.disbursedCents, 6000);
    assert.equal(finalBalance.settledCents, 6000);
    assert.equal(finalBalance.availableCents, 0);
    assert.equal(finalBalance.undisbursedCents, 4000);
  }
});

test('approval fails atomically when one of two staged advances loses cash evidence', async () => {
  const first = await setup('2020-05-01');
  const second = await setup('2020-05-01');
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(first, 2, 4000, '2020-05-02')
  );
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(second, 2, 3000, '2020-05-02')
  );
  const payroll = await operationsCommand(admin, 'payroll.create', {
    personId: person.id,
    period: '2020-05',
    grossCents: 12000,
    otherDeductionsCents: 0,
    idempotencyKey: crypto.randomUUID(),
  });
  const a = await stageAdvanceInstallmentAllocation(admin, {
    payrollId: payroll.id,
    advanceId: first,
    amountCents: 2500,
    version: 1,
    advanceVersion: 3,
    idempotencyKey: crypto.randomUUID(),
  });
  const b = await stageAdvanceInstallmentAllocation(admin, {
    payrollId: payroll.id,
    advanceId: second,
    amountCents: 2000,
    version: 2,
    advanceVersion: 3,
    idempotencyKey: crypto.randomUUID(),
  });
  const [cash] = await db()
    .select()
    .from(hrPayment)
    .where(
      and(
        eq(hrPayment.advanceId, second),
        eq(hrPayment.kind, 'advance_disbursement')
      )
    );
  await db()
    .update(hrPayment)
    .set({ amountCents: 1000 })
    .where(eq(hrPayment.id, cash.id));
  await assert.rejects(
    operationsCommand(checker, 'payroll.approve', {
      id: payroll.id,
      version: 3,
      ruleReviewNote: 'Independent review',
      idempotencyKey: crypto.randomUUID(),
    }),
    /payment records|cash history/i
  );
  const [unchanged] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  assert.equal(unchanged.status, 'draft');
  const allocations = await db()
    .select()
    .from(hrAllocation)
    .where(eq(hrAllocation.payrollId, payroll.id));
  assert.deepEqual(allocations.map((row: any) => row.status).sort(), [
    'reserved',
    'reserved',
  ]);
  assert.deepEqual(
    allocations.map((row: any) => row.id).sort(),
    [a.id, b.id].sort()
  );
  await db()
    .update(hrPayment)
    .set({ amountCents: 3000 })
    .where(eq(hrPayment.id, cash.id));
  await operationsCommand(checker, 'payroll.approve', {
    id: payroll.id,
    version: 3,
    ruleReviewNote: 'Independent review',
    idempotencyKey: crypto.randomUUID(),
  });
  const settled = await db()
    .select()
    .from(hrAllocation)
    .where(eq(hrAllocation.payrollId, payroll.id));
  assert.deepEqual(settled.map((row: any) => row.status).sort(), [
    'settled',
    'settled',
  ]);
});

test('employee installment projection is scoped to own verified cash', async () => {
  const advanceId = await setup('2020-06-01');
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(advanceId, 2, 4000, '2020-06-02')
  );
  const another = await coreCommand(admin, 'person.save', {
    fullName: 'Another synthetic worker',
    status: 'active',
  });
  const now = Date.now();
  for (const [id, personId] of [
    ['staged-employee', person.id],
    ['staged-peer', another.id],
  ] as const) {
    await db()
      .insert(user)
      .values({ id, name: id, email: `${id}@example.test` });
    await db()
      .insert(hrMembership)
      .values({
        id: `membership-${id}`,
        companyId: company.id,
        userId: id,
        personId,
        role: 'employee',
        active: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
  }
  const employee = await getContext('staged-employee', company.id);
  const peer = await getContext('staged-peer', company.id);
  const projection = await readOwnStagedAdvanceCash(employee, advanceId);
  assert.equal(projection.status, 'verified');
  if (projection.status === 'verified') {
    assert.equal(projection.disbursedCents, 4000);
    assert.equal(projection.undisbursedCents, 6000);
    assert.equal(projection.outstandingCents, 4000);
    assert.equal('personId' in projection, false);
  }
  await assert.rejects(readOwnStagedAdvanceCash(peer, advanceId), /not found/i);
  await assert.rejects(
    readOwnStagedAdvanceCash(other, advanceId),
    /profile|not found/i
  );
  const [cash] = await db()
    .select()
    .from(hrPayment)
    .where(
      and(
        eq(hrPayment.advanceId, advanceId),
        eq(hrPayment.kind, 'advance_disbursement')
      )
    );
  await db()
    .update(hrPayment)
    .set({ amountCents: 20000 })
    .where(eq(hrPayment.id, cash.id));
  assert.deepEqual(await readOwnStagedAdvanceCash(employee, advanceId), {
    id: advanceId,
    status: 'review_required',
  });
  await db()
    .update(hrMembership)
    .set({ active: false, version: 2 })
    .where(eq(hrMembership.userId, 'staged-employee'));
  await assert.rejects(readOwnStagedAdvanceCash(employee, advanceId));
});

test('employee projection rechecks tenant membership after reading the balance', async () => {
  const ownPerson = await coreCommand(admin, 'person.save', {
    fullName: 'Projection race worker',
    status: 'active',
  });
  const advance = await operationsCommand(admin, 'advance.create', {
    personId: ownPerson.id,
    amountCents: 10000,
    occurredOn: '2020-07-01',
    reason: 'Synthetic advance',
    idempotencyKey: crypto.randomUUID(),
  });
  await operationsCommand(checker, 'advance.approve', {
    id: advance.id,
    version: 1,
    reason: 'Independent review',
    idempotencyKey: crypto.randomUUID(),
  });
  const advanceId = advance.id;
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(advanceId, 2, 4000, '2020-07-02')
  );
  const otherPerson = await coreCommand(other, 'person.save', {
    fullName: 'Other tenant worker',
    status: 'active',
  });
  const id = 'staged-projection-race';
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
  const now = Date.now();
  for (const [membershipId, companyId, personId] of [
    ['race-membership-a', company.id, ownPerson.id],
    ['race-membership-b', companyB.id, otherPerson.id],
  ])
    await db().insert(hrMembership).values({
      id: membershipId,
      companyId,
      userId: id,
      personId,
      role: 'employee',
      active: true,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  const employee = await getContext(id, company.id);

  // Interpose only after the actual projection SELECT resolves, before the
  // function performs its final authoritative context check. No production
  // hook is used; both the SELECT and mutation use the real SQLite/D1 driver.
  async function changeAfterProjection(change: () => Promise<unknown>) {
    const database = db();
    const originalOwnSelect = Object.getOwnPropertyDescriptor(
      database,
      'select'
    );
    const select = database.select;
    let intercepted = false;
    database.select = (selection: any) => {
      if (
        !selection ||
        !('postedCents' in selection) ||
        !('verified' in selection)
      )
        return select(selection);
      const query = select(selection);
      return {
        from(table: unknown) {
          const source = query.from(table);
          return {
            async where(condition: unknown) {
              const result = await source.where(condition);
              assert.equal(result.length, 1);
              intercepted = true;
              await change();
              return result;
            },
          };
        },
      };
    };
    try {
      return await readOwnStagedAdvanceCash(employee, advanceId);
    } finally {
      if (originalOwnSelect)
        Object.defineProperty(database, 'select', originalOwnSelect);
      else delete database.select;
      assert.equal(
        intercepted,
        true,
        'the balance query must complete before the membership change'
      );
    }
  }

  const otherTenantChange = await changeAfterProjection(() =>
    db()
      .update(hrMembership)
      .set({ active: false, version: 2 })
      .where(eq(hrMembership.id, 'race-membership-b'))
  );
  assert.equal(otherTenantChange.status, 'verified');
  await assert.rejects(
    changeAfterProjection(() =>
      db()
        .update(hrMembership)
        .set({ active: false, version: 2 })
        .where(eq(hrMembership.id, 'race-membership-a'))
    ),
    /membership|access|company/i
  );
  await db()
    .update(hrMembership)
    .set({ active: true, version: 1 })
    .where(eq(hrMembership.id, 'race-membership-a'));
  await assert.rejects(
    changeAfterProjection(() =>
      db()
        .update(hrMembership)
        .set({ role: 'foreman', version: 2 })
        .where(eq(hrMembership.id, 'race-membership-a'))
    ),
    /membership|role|changed/i
  );
});

test('public generic reversal cannot mutate staged installment refunds', async () => {
  const advanceId = await setup('2020-08-01');
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(advanceId, 2, 4000, '2020-08-02')
  );
  const refund = await stageAdvanceInstallmentRefund(
    admin,
    input(advanceId, 3, 1000, '2020-08-03')
  );
  await assert.rejects(
    operationsCommand(admin, 'payment.reverse', {
      id: refund.id,
      version: 1,
      occurredOn: '2020-08-04',
      reason: 'Attempt via old route',
      idempotencyKey: crypto.randomUUID(),
    })
  );
  const [payment] = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.id, refund.id));
  assert.equal(payment.status, 'posted');
  assert.equal((await current(advanceId)).refundedCents, 1000);
  assert.equal((await current(advanceId)).version, 4);
});

test('concurrent staged reservation and repayment cannot exceed posted cash', async () => {
  const advanceId = await setup('2020-02-01');
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(advanceId, 2, 4000, '2020-02-02')
  );
  const payroll = await operationsCommand(admin, 'payroll.create', {
    personId: person.id,
    period: '2020-04',
    grossCents: 10000,
    otherDeductionsCents: 0,
    idempotencyKey: crypto.randomUUID(),
  });
  const result = await Promise.allSettled([
    stageAdvanceInstallmentAllocation(admin, {
      payrollId: payroll.id,
      advanceId,
      amountCents: 3000,
      version: 1,
      advanceVersion: 3,
      idempotencyKey: crypto.randomUUID(),
    }),
    stageAdvanceInstallmentRefund(
      admin,
      input(advanceId, 3, 3000, '2020-02-03')
    ),
  ]);
  assert.equal(result.filter((x) => x.status === 'fulfilled').length, 1);
  const a = await current(advanceId);
  assert.ok(a.allocatedCents + a.refundedCents <= 4000);
});

test('payroll approval rejects a changed allocation set even with unchanged totals', async () => {
  const advanceId = await setup('2020-03-01');
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(advanceId, 2, 4000, '2020-03-02')
  );
  const payroll = await operationsCommand(admin, 'payroll.create', {
    personId: person.id,
    period: '2020-03',
    grossCents: 10000,
    otherDeductionsCents: 0,
    idempotencyKey: crypto.randomUUID(),
  });
  const allocated = await stageAdvanceInstallmentAllocation(admin, {
    payrollId: payroll.id,
    advanceId,
    amountCents: 2500,
    version: 1,
    advanceVersion: 3,
    idempotencyKey: crypto.randomUUID(),
  });
  const q = db(),
    originalBatch = q.batch;
  let intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = originalBatch;
    intercepted = true;
    await q
      .update(hrAllocation)
      .set({ id: crypto.randomUUID() })
      .where(eq(hrAllocation.id, allocated.id));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(
      operationsCommand(checker, 'payroll.approve', {
        id: payroll.id,
        version: 2,
        ruleReviewNote: 'Independent review',
        idempotencyKey: crypto.randomUUID(),
      }),
      /payment records|cash history/i
    );
  } finally {
    q.batch = originalBatch;
  }
  assert.equal(intercepted, true);
  const [after] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  assert.equal(after.status, 'draft');
  assert.equal(after.snapshotJson, null);
});

test('future-dated cash is not reported as currently available', async () => {
  const advanceId = await setup('2998-01-01');
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(advanceId, 2, 4000, '2998-01-02')
  );
  const result = await readStagedAdvanceCash(admin, advanceId);
  assert.deepEqual(result, { id: advanceId, status: 'review_required' });
});

test('legacy future-dated disbursement cannot fund a payroll before the cash date', async () => {
  const advanceId = await setup('2197-01-01');
  await operationsCommand(
    admin,
    'advance.disburse',
    input(advanceId, 2, 10000, '2197-01-02')
  );
  const payroll = await operationsCommand(admin, 'payroll.create', {
    personId: person.id,
    period: '2197-01',
    grossCents: 20000,
    otherDeductionsCents: 0,
    idempotencyKey: crypto.randomUUID(),
  });
  await assert.rejects(
    operationsCommand(admin, 'payroll.allocate', {
      payrollId: payroll.id,
      advanceId,
      amountCents: 1000,
      version: 1,
      advanceVersion: 3,
      idempotencyKey: crypto.randomUUID(),
    }),
    /not yet available|future|cash history/i
  );
  assert.equal((await current(advanceId)).allocatedCents, 0);
});

test('internal staged installments are real atomic payment facts, capped and idempotent', async () => {
  const id = await setup();
  const first = input(id, 2, 4000, '2035-01-02');
  const result = await stageAdvanceInstallmentDisbursement(admin, first);
  assert.deepEqual(
    await stageAdvanceInstallmentDisbursement(admin, first),
    result
  );
  await assert.rejects(
    stageAdvanceInstallmentDisbursement(admin, { ...first, amountCents: 3000 }),
    /idempotency|used|different/i
  );
  const foreman = await independentChecker(admin, 'foreman');
  await assert.rejects(
    stageAdvanceInstallmentDisbursement(
      foreman,
      input(id, 3, 1000, '2035-01-03')
    ),
    /permission/i
  );
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, company.id),
        eq(hrAuditLog.entityId, result.id)
      )
    );
  assert.ok(
    audit.some(
      (row: typeof hrAuditLog.$inferSelect) =>
        row.action === 'advance.disburse' && row.actorUserId === admin.userId
    )
  );
  let a = await current(id);
  assert.equal(a.status, 'installment_pending');
  assert.equal(a.version, 3);
  assert.equal(a.disbursedOn, '2035-01-02');
  await assert.rejects(getOperations(admin), /newer client/i);
  assert.deepEqual((await getOperations(other)).advances, []);
  await assert.rejects(
    stageAdvanceInstallmentDisbursement(
      other,
      input(id, 3, 1000, '2035-01-03')
    ),
    /not found/i
  );
  await assert.rejects(
    stageAdvanceInstallmentDisbursement(
      admin,
      input(id, 3, 7000, '2035-01-03')
    ),
    /locked|changed/i
  );
  await assert.rejects(
    stageAdvanceInstallmentDisbursement(
      admin,
      input(id, 3, 1000, '2035-01-01')
    ),
    /changed|locked/i
  );
  const second = input(id, 3, 6000, '2035-01-03');
  await stageAdvanceInstallmentDisbursement(admin, second);
  a = await current(id);
  assert.equal(a.status, 'installment_complete');
  assert.equal(a.version, 4);
  assert.equal(a.disbursedOn, '2035-01-02');
  const payments: Array<typeof hrPayment.$inferSelect> = await db()
    .select()
    .from(hrPayment)
    .where(
      and(eq(hrPayment.companyId, company.id), eq(hrPayment.advanceId, id))
    );
  assert.deepEqual(
    payments.map((p) => p.amountCents).sort((a, b) => a - b),
    [4000, 6000]
  );
  await assert.rejects(
    stageAdvanceInstallmentDisbursement(admin, input(id, 4, 1, '2035-01-04')),
    /changed|locked/i
  );
  // The existing public command remains unable to use the internal status.
  await assert.rejects(
    operationsCommand(admin, 'advance.refund', {
      id,
      version: 4,
      amountCents: 100,
      occurredOn: '2035-01-04',
      method: 'cash',
      reason: 'test',
      idempotencyKey: crypto.randomUUID(),
    }),
    /changed|locked/i
  );
});

test('concurrent staged disbursements cannot overspend one approved version', async () => {
  const id = await setup();
  const attempts = await Promise.allSettled([
    stageAdvanceInstallmentDisbursement(
      admin,
      input(id, 2, 7000, '2035-01-02')
    ),
    stageAdvanceInstallmentDisbursement(
      admin,
      input(id, 2, 7000, '2035-01-02')
    ),
  ]);
  assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1);
  const a = await current(id);
  assert.equal(a.status, 'installment_pending');
  const payments = await db()
    .select()
    .from(hrPayment)
    .where(
      and(eq(hrPayment.companyId, company.id), eq(hrPayment.advanceId, id))
    );
  assert.equal(payments.length, 1);
  assert.equal(payments[0].amountCents, 7000);
});

test('staged reversal preserves a traceable cash pair and allows only a guarded replacement', async () => {
  const id = await setup();
  const first = await stageAdvanceInstallmentDisbursement(
    admin,
    input(id, 2, 4000, '2035-01-02')
  );
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(id, 3, 6000, '2035-01-03')
  );
  const attempt = {
    id: first.id,
    version: 1,
    occurredOn: '2035-01-04',
    reason: 'Synthetic correction',
    idempotencyKey: crypto.randomUUID(),
  };
  await assert.rejects(
    stageAdvanceInstallmentReversal(other, attempt),
    /not found/i
  );
  await assert.rejects(
    stageAdvanceInstallmentReversal(admin, {
      ...attempt,
      occurredOn: '2035-01-01',
    }),
    /before/i
  );
  const reversal = await stageAdvanceInstallmentReversal(admin, attempt);
  assert.deepEqual(
    await stageAdvanceInstallmentReversal(admin, attempt),
    reversal
  );
  let a = await current(id);
  assert.equal(a.status, 'installment_pending');
  assert.equal(a.disbursedOn, '2035-01-03');
  assert.equal(a.version, 5);
  const history: Array<typeof hrPayment.$inferSelect> = await db()
    .select()
    .from(hrPayment)
    .where(
      and(eq(hrPayment.companyId, company.id), eq(hrPayment.advanceId, id))
    );
  assert.equal(history.find((p) => p.id === first.id)?.status, 'reversed');
  assert.equal(
    history.find((p) => p.id === reversal.id)?.reversesPaymentId,
    first.id
  );
  await assert.rejects(
    stageAdvanceInstallmentDisbursement(
      admin,
      input(id, 5, 4000, '2035-01-03')
    ),
    /changed|locked/i
  );
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(id, 5, 4000, '2035-01-05')
  );
  a = await current(id);
  assert.equal(a.status, 'installment_complete');
  assert.equal(a.version, 6);
  await assert.rejects(getOperations(admin), /newer client/i);
});

test('concurrent staged reversal cannot reverse one payment twice', async () => {
  const id = await setup();
  const payment = await stageAdvanceInstallmentDisbursement(
    admin,
    input(id, 2, 4000, '2035-01-02')
  );
  const payload = {
    id: payment.id,
    version: 1,
    occurredOn: '2035-01-03',
    reason: 'Synthetic reversal',
  };
  const attempts = await Promise.allSettled([
    stageAdvanceInstallmentReversal(admin, {
      ...payload,
      idempotencyKey: crypto.randomUUID(),
    }),
    stageAdvanceInstallmentReversal(admin, {
      ...payload,
      idempotencyKey: crypto.randomUUID(),
    }),
  ]);
  assert.equal(
    attempts.filter((result) => result.status === 'fulfilled').length,
    1
  );
  let advance = await current(id);
  assert.equal(advance.status, 'installment_reversed');
  assert.equal(advance.disbursedOn, null);
  assert.equal(advance.version, 4);
  await assert.rejects(getOperations(admin), /newer client/i);
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(id, 4, 5000, '2035-01-04')
  );
  advance = await current(id);
  assert.equal(advance.status, 'installment_pending');
  assert.equal(advance.disbursedOn, '2035-01-04');
  const history: Array<typeof hrPayment.$inferSelect> = await db()
    .select()
    .from(hrPayment)
    .where(
      and(eq(hrPayment.companyId, company.id), eq(hrPayment.advanceId, id))
    );
  assert.equal(
    history.filter((p) => p.kind === 'advance_disbursement_reversal').length,
    1
  );
  assert.equal(
    history
      .filter((p) => p.kind === 'advance_disbursement' && p.status === 'posted')
      .reduce((sum, p) => sum + p.amountCents, 0),
    5000
  );
});

test('staged repayment is bounded by cash, does not restore the ceiling, and preserves reversals', async () => {
  const id = await setup();
  const first = await stageAdvanceInstallmentDisbursement(
    admin,
    input(id, 2, 4000, '2035-01-02')
  );
  const key = crypto.randomUUID();
  await assert.rejects(
    stageAdvanceInstallmentRefund(admin, input(id, 3, 4001, '2035-01-03', key)),
    /changed|locked/i
  );
  const request = input(id, 3, 1000, '2035-01-03', key);
  const refund = await stageAdvanceInstallmentRefund(admin, request);
  assert.deepEqual(await stageAdvanceInstallmentRefund(admin, request), refund);
  let a = await current(id);
  assert.equal(a.refundedCents, 1000);
  assert.equal(a.version, 4);
  await assert.rejects(
    stageAdvanceInstallmentReversal(admin, {
      id: first.id,
      version: 1,
      occurredOn: '2035-01-04',
      reason: 'Synthetic reversal',
      idempotencyKey: crypto.randomUUID(),
    }),
    /changed|locked/i
  );
  await stageAdvanceInstallmentDisbursement(
    admin,
    input(id, 4, 6000, '2035-01-04')
  );
  a = await current(id);
  assert.equal(a.status, 'installment_complete');
  assert.equal(a.refundedCents, 1000);
  assert.equal(a.version, 5);
  await assert.rejects(
    stageAdvanceInstallmentDisbursement(admin, input(id, 5, 1, '2035-01-05')),
    /changed|locked/i
  );
  await stageAdvanceInstallmentReversal(admin, {
    id: refund.id,
    version: 1,
    occurredOn: '2035-01-05',
    reason: 'Synthetic refund reversal',
    idempotencyKey: crypto.randomUUID(),
  });
  a = await current(id);
  assert.equal(a.refundedCents, 0);
  assert.equal(a.version, 6);
  await stageAdvanceInstallmentReversal(admin, {
    id: first.id,
    version: 1,
    occurredOn: '2035-01-06',
    reason: 'Synthetic disbursement reversal',
    idempotencyKey: crypto.randomUUID(),
  });
  a = await current(id);
  assert.equal(a.status, 'installment_pending');
  assert.equal(a.disbursedOn, '2035-01-04');
  await assert.rejects(getOperations(admin), /newer client/i);
});

test('concurrent staged refunds and disbursement reversal cannot overdraw cash', async () => {
  const id = await setup();
  const payment = await stageAdvanceInstallmentDisbursement(
    admin,
    input(id, 2, 4000, '2035-01-02')
  );
  const attempts = await Promise.allSettled([
    stageAdvanceInstallmentRefund(admin, input(id, 3, 3000, '2035-01-03')),
    stageAdvanceInstallmentReversal(admin, {
      id: payment.id,
      version: 1,
      occurredOn: '2035-01-03',
      reason: 'Synthetic reversal',
      idempotencyKey: crypto.randomUUID(),
    }),
  ]);
  assert.equal(
    attempts.filter((result) => result.status === 'fulfilled').length,
    1
  );
  const a = await current(id);
  const history: Array<typeof hrPayment.$inferSelect> = await db()
    .select()
    .from(hrPayment)
    .where(
      and(eq(hrPayment.companyId, company.id), eq(hrPayment.advanceId, id))
    );
  const paid = history
    .filter((p) => p.kind === 'advance_disbursement' && p.status === 'posted')
    .reduce((sum, p) => sum + p.amountCents, 0);
  const returned = history
    .filter((p) => p.kind === 'advance_refund' && p.status === 'posted')
    .reduce((sum, p) => sum + p.amountCents, 0);
  assert.equal(a.refundedCents, returned);
  assert.ok(returned <= paid);
});
