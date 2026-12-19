import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { independentChecker } from './helpers/hr-independent-checker';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-full-cash-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-full-cash-evidence-test',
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
const useD1 = process.env.HR_FULL_CASH_D1 === '1';
const dispose = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrAdvance, hrAllocation, hrPayment } =
  await import('../src/config/db/hr-operations-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { operationsCommand, getOperations } =
  await import('../src/modules/hr/operations');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, dispose ? undefined : db());
});

test('full advance requires real refund and allocation evidence for balances and writes', async () => {
  const userId = 'full-cash-owner';
  await db()
    .insert(user)
    .values({ id: userId, name: userId, email: `${userId}@example.test` });
  const company = await createCompany(userId, {
    name: 'Full cash evidence test',
  });
  const admin = await getContext(userId, company.id);
  const checker = await independentChecker(admin);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic worker',
    status: 'active',
  });
  const request = await operationsCommand(admin, 'advance.create', {
    personId: person.id,
    amountCents: 10000,
    occurredOn: '2020-09-01',
    reason: 'Synthetic advance',
    idempotencyKey: crypto.randomUUID(),
  });
  await operationsCommand(checker, 'advance.approve', {
    id: request.id,
    version: 1,
    reason: 'Independent review',
    idempotencyKey: crypto.randomUUID(),
  });
  await operationsCommand(admin, 'advance.disburse', {
    id: request.id,
    version: 2,
    occurredOn: '2020-09-02',
    method: 'bank',
    idempotencyKey: crypto.randomUUID(),
  });
  const refund = await operationsCommand(admin, 'advance.refund', {
    id: request.id,
    version: 3,
    occurredOn: '2020-09-03',
    amountCents: 2000,
    method: 'cash',
    reason: 'Return',
    idempotencyKey: crypto.randomUUID(),
  });
  const read = async () =>
    (await getOperations(admin, { personId: person.id })).advances.find(
      (a: any) => a.id === request.id
    )!;
  assert.equal((await read()).availableCents, 8000);
  await db()
    .update(hrPayment)
    .set({ amountCents: 1000 })
    .where(eq(hrPayment.id, refund.id));
  assert.equal((await read()).cashEvidenceStatus, 'review_required');
  assert.equal((await read()).availableCents, null);
  await assert.rejects(
    operationsCommand(admin, 'advance.refund', {
      id: request.id,
      version: 4,
      occurredOn: '2020-09-04',
      amountCents: 1000,
      method: 'cash',
      reason: 'Return',
      idempotencyKey: crypto.randomUUID(),
    }),
    /payment records/i
  );
  await assert.rejects(
    operationsCommand(admin, 'payment.reverse', {
      id: refund.id,
      version: 1,
      occurredOn: '2020-09-04',
      reason: 'Correction',
      idempotencyKey: crypto.randomUUID(),
    }),
    /payment records/i
  );
  await db()
    .update(hrPayment)
    .set({ amountCents: 2000 })
    .where(eq(hrPayment.id, refund.id));
  await operationsCommand(admin, 'payment.reverse', {
    id: refund.id,
    version: 1,
    occurredOn: '2020-09-04',
    reason: 'Correction',
    idempotencyKey: crypto.randomUUID(),
  });
  assert.equal((await read()).availableCents, 10000);
  const payroll = await operationsCommand(admin, 'payroll.create', {
    personId: person.id,
    period: '2020-09',
    grossCents: 20000,
    otherDeductionsCents: 0,
    idempotencyKey: crypto.randomUUID(),
  });
  const allocation = await operationsCommand(admin, 'payroll.allocate', {
    payrollId: payroll.id,
    advanceId: request.id,
    amountCents: 3000,
    version: 1,
    advanceVersion: 5,
    idempotencyKey: crypto.randomUUID(),
  });
  assert.equal((await read()).availableCents, 7000);
  await db()
    .update(hrAllocation)
    .set({ amountCents: 2000 })
    .where(eq(hrAllocation.id, allocation.id));
  assert.equal((await read()).cashEvidenceStatus, 'review_required');
  assert.equal((await read()).outstandingCents, null);
  await assert.rejects(
    operationsCommand(admin, 'advance.refund', {
      id: request.id,
      version: 6,
      occurredOn: '2020-09-05',
      amountCents: 1000,
      method: 'cash',
      reason: 'Return',
      idempotencyKey: crypto.randomUUID(),
    }),
    /payment records/i
  );
  const [unchanged] = await db()
    .select()
    .from(hrAdvance)
    .where(
      and(eq(hrAdvance.id, request.id), eq(hrAdvance.companyId, company.id))
    );
  assert.equal(unchanged.refundedCents, 0);
  assert.equal(unchanged.allocatedCents, 3000);

  // A historical record may contain two same-day cash rows that sum to the
  // full approved amount. Reversing just one cannot reset the entire advance.
  const split = await operationsCommand(admin, 'advance.create', {
    personId: person.id,
    amountCents: 10000,
    occurredOn: '2020-10-01',
    reason: 'Imported history',
    idempotencyKey: crypto.randomUUID(),
  });
  await operationsCommand(checker, 'advance.approve', {
    id: split.id,
    version: 1,
    reason: 'Independent review',
    idempotencyKey: crypto.randomUUID(),
  });
  const paid = await operationsCommand(admin, 'advance.disburse', {
    id: split.id,
    version: 2,
    occurredOn: '2020-10-02',
    method: 'bank',
    idempotencyKey: crypto.randomUUID(),
  });
  const [original] = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.id, paid.id));
  await db()
    .update(hrPayment)
    .set({ amountCents: 4000 })
    .where(eq(hrPayment.id, paid.id));
  const secondId = crypto.randomUUID();
  await db()
    .insert(hrPayment)
    .values({ ...original, id: secondId, amountCents: 6000 });
  await assert.rejects(
    operationsCommand(admin, 'payment.reverse', {
      id: paid.id,
      version: 1,
      occurredOn: '2020-10-03',
      reason: 'Attempt partial reversal',
      idempotencyKey: crypto.randomUUID(),
    }),
    /payment records/i
  );
  const [intactAdvance] = await db()
    .select()
    .from(hrAdvance)
    .where(eq(hrAdvance.id, split.id));
  const [intactPayment] = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.id, secondId));
  assert.equal(intactAdvance.status, 'disbursed');
  assert.equal(intactPayment.status, 'posted');

  const oldId = crypto.randomUUID(),
    reverseId = crypto.randomUUID();
  await db()
    .insert(hrPayment)
    .values({
      ...original,
      id: oldId,
      amountCents: 1000,
      status: 'reversed',
      paidOn: '2020-10-01',
    });
  const readSplit = async () =>
    (await getOperations(admin, { personId: person.id })).advances.find(
      (a: any) => a.id === split.id
    )!;
  assert.equal((await readSplit()).cashEvidenceStatus, 'review_required');
  await assert.rejects(
    operationsCommand(admin, 'advance.refund', {
      id: split.id,
      version: 3,
      occurredOn: '2020-10-03',
      amountCents: 1000,
      method: 'cash',
      reason: 'Return',
      idempotencyKey: crypto.randomUUID(),
    }),
    /payment records/i
  );
  await db()
    .insert(hrPayment)
    .values({
      ...original,
      id: reverseId,
      kind: 'advance_disbursement_reversal',
      amountCents: 900,
      status: 'posted',
      paidOn: '2020-10-02',
      reversesPaymentId: oldId,
    });
  assert.equal((await readSplit()).cashEvidenceStatus, 'review_required');
  await db()
    .update(hrPayment)
    .set({ amountCents: 1000 })
    .where(eq(hrPayment.id, reverseId));
  assert.equal((await readSplit()).cashEvidenceStatus, 'verified');
  assert.equal((await readSplit()).availableCents, 10000);
  await assert.rejects(
    db()
      .insert(hrPayment)
      .values({
        ...original,
        id: crypto.randomUUID(),
        kind: 'advance_disbursement_reversal',
        amountCents: 1000,
        status: 'posted',
        paidOn: '2020-10-02',
        reversesPaymentId: oldId,
      })
  );
  const orphanReverseId = crypto.randomUUID();
  await db()
    .insert(hrPayment)
    .values({
      ...original,
      id: orphanReverseId,
      kind: 'advance_disbursement_reversal',
      amountCents: 1000,
      status: 'posted',
      paidOn: '2020-10-02',
      reversesPaymentId: crypto.randomUUID(),
    });
  assert.equal((await readSplit()).cashEvidenceStatus, 'review_required');
  await db().delete(hrPayment).where(eq(hrPayment.id, orphanReverseId));
  assert.equal((await readSplit()).cashEvidenceStatus, 'verified');

  const reissued = await operationsCommand(admin, 'advance.create', {
    personId: person.id,
    amountCents: 10000,
    occurredOn: '2020-11-01',
    reason: 'Reissued cash',
    idempotencyKey: crypto.randomUUID(),
  });
  await operationsCommand(checker, 'advance.approve', {
    id: reissued.id,
    version: 1,
    reason: 'Independent review',
    idempotencyKey: crypto.randomUUID(),
  });
  const firstPayment = await operationsCommand(admin, 'advance.disburse', {
    id: reissued.id,
    version: 2,
    occurredOn: '2020-11-02',
    method: 'bank',
    idempotencyKey: crypto.randomUUID(),
  });
  const firstRefund = await operationsCommand(admin, 'advance.refund', {
    id: reissued.id,
    version: 3,
    occurredOn: '2020-11-03',
    amountCents: 1000,
    method: 'cash',
    reason: 'Return',
    idempotencyKey: crypto.randomUUID(),
  });
  await operationsCommand(admin, 'payment.reverse', {
    id: firstRefund.id,
    version: 1,
    occurredOn: '2020-11-04',
    reason: 'Correct refund',
    idempotencyKey: crypto.randomUUID(),
  });
  await operationsCommand(admin, 'payment.reverse', {
    id: firstPayment.id,
    version: 1,
    occurredOn: '2020-11-05',
    reason: 'Correct payment',
    idempotencyKey: crypto.randomUUID(),
  });
  await operationsCommand(admin, 'advance.disburse', {
    id: reissued.id,
    version: 6,
    occurredOn: '2020-11-06',
    method: 'bank',
    idempotencyKey: crypto.randomUUID(),
  });
  const reissuedRow = (
    await getOperations(admin, { personId: person.id })
  ).advances.find((a: any) => a.id === reissued.id)!;
  assert.equal(reissuedRow.cashEvidenceStatus, 'verified');
  assert.equal(reissuedRow.availableCents, 10000);
  await operationsCommand(admin, 'advance.refund', {
    id: reissued.id,
    version: 7,
    occurredOn: '2020-11-07',
    amountCents: 1000,
    method: 'cash',
    reason: 'New return',
    idempotencyKey: crypto.randomUUID(),
  });
});
