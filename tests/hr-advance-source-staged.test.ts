import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import type {
  PayrollSettlementMutationResult,
  PayrollSettlementPreview,
} from '../src/config/hr/payroll-settlement';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { quantityFixture } from './helpers/hr-work-quantities-fixture';

const dir = await mkdtemp(join(tmpdir(), 'workpass-source-advance-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-source-advance-test',
  CONFIG_ENCRYPTION_KEY: 'synthetic-staged-bank-test-only-123456789',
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
const d1 = process.env.HR_SOURCE_ADVANCE_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { hrAdvance, hrAllocation, hrPayroll, hrPayment } =
  await import('../src/config/db/hr-operations-schema');
const { hrPayrollCalculation } =
  await import('../src/config/db/hr-payroll-settlement-schema');
const { hrPayrollPublication } =
  await import('../src/config/db/hr-payroll-settlement-schema');
const { payrollSettlementCommand } =
  await import('../src/modules/hr/payroll-settlement');
const { previewPayrollWithStagedCash, refreshPayrollWithStagedCash } =
  await import('../src/modules/hr/payroll-settlement/drafts');
const { approvePayrollWithStagedCash } =
  await import('../src/modules/hr/payroll-settlement/approval');
const { receipt: readPublicReceipt } =
  await import('../src/modules/hr/payroll-settlement/persistence');
const { hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { bankExportCommand } = await import('../src/modules/hr/bank-export');
const { hrPayrollPaymentBatch } =
  await import('../src/config/db/hr-bank-export-schema');
const { singaporeToday } = await import('../src/modules/hr/core');
const { hrCompany } = await import('../src/config/db/hr-core-schema');
const { noInternalStagedPayroll } =
  await import('../src/modules/hr/payroll-settlement/staged-public-guard');
const { loadOriginal } =
  await import('../src/modules/hr/payroll-adjustments/original');
const {
  stageAdvanceInstallmentDisbursement,
  stageAdvanceInstallmentRefund,
  stageSourceAdvanceInstallmentAllocation,
} = await import('../src/modules/hr/operations/advance-installment-staged');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, dispose ? undefined : db());
});

test('internal staged-cash payroll approval verifies cash atomically and keeps public replay closed', async () => {
  const f = await quantityFixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic employer',
    startOn: '2030-03-01',
    endOn: '2030-03-31',
    status: 'ended',
  });
  const policy = (await payrollSettlementCommand(f.admin, 'policy.save', {
    personId: f.person.id,
    definition: monthlyPayrollPolicy(),
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await payrollSettlementCommand(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const intent = {
    personId: f.person.id,
    period: '2030-03',
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    absenceDays: [],
    manualLines: [],
    employeeNote: '',
    managementNote: '',
  };
  const initial = (await payrollSettlementCommand(f.admin, 'preview', {
    intent,
  })) as PayrollSettlementPreview;
  const payroll = (await payrollSettlementCommand(f.admin, 'draft.create', {
    intent,
    expectedSourceFingerprint: initial.sourceFingerprint,
    expectedIntentFingerprint: initial.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  const advance = await f.operationsCommand(f.admin, 'advance.create', {
    personId: f.person.id,
    amountCents: 10000,
    occurredOn: '2020-03-01',
    reason: 'Synthetic advance',
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(f.contexts.finance!, 'advance.approve', {
    id: advance.id,
    version: 1,
    reason: 'Independent review',
    idempotencyKey: randomUUID(),
  });
  await stageAdvanceInstallmentDisbursement(f.admin, {
    id: advance.id,
    version: 2,
    amountCents: 4000,
    occurredOn: '2020-03-02',
    method: 'cash',
    reason: 'First synthetic installment',
    idempotencyKey: randomUUID(),
  });
  await stageAdvanceInstallmentDisbursement(f.admin, {
    id: advance.id,
    version: 3,
    amountCents: 1000,
    occurredOn: '2020-03-03',
    method: 'cash',
    reason: 'Second synthetic installment',
    idempotencyKey: randomUUID(),
  });
  const allocation = await stageSourceAdvanceInstallmentAllocation(f.admin, {
    payrollId: payroll.id,
    advanceId: advance.id,
    amountCents: 2500,
    version: 1,
    advanceVersion: 4,
    idempotencyKey: randomUUID(),
  });
  const staged = await previewPayrollWithStagedCash(f.admin, {
    intent,
    payrollId: payroll.id,
    expectedVersion: 2,
  });
  await refreshPayrollWithStagedCash(f.admin, {
    id: payroll.id,
    version: 2,
    intent,
    expectedSourceFingerprint: staged.sourceFingerprint,
    expectedIntentFingerprint: staged.intentFingerprint,
    idempotencyKey: randomUUID(),
  });
  const [current] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  const [calculation] = await db()
    .select()
    .from(hrPayrollCalculation)
    .where(eq(hrPayrollCalculation.id, current.currentCalculationId));
  const input = {
    id: payroll.id,
    version: 3,
    calculationId: calculation.id,
    expectedSourceFingerprint: calculation.sourceFingerprint,
    reason: 'Synthetic independent payroll approval',
    idempotencyKey: randomUUID(),
  };
  const environment = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(
      approvePayrollWithStagedCash(f.contexts.finance!, input),
      /restricted to isolated tests/i
    );
  } finally {
    process.env.NODE_ENV = environment;
  }
  await assert.rejects(
    approvePayrollWithStagedCash(f.admin, input),
    /creator|author|beneficiary/i
  );
  await assert.rejects(
    approvePayrollWithStagedCash(f.contexts.worker!, input),
    /permission/i
  );
  const foreign = await quantityFixture();
  await assert.rejects(approvePayrollWithStagedCash(foreign.admin, input));
  await assert.rejects(
    payrollSettlementCommand(f.contexts.finance!, 'approve', input),
    /payment records/i
  );
  const payments = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.advanceId, advance.id));
  assert.equal(payments.length, 2);
  const q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    injected = true;
    await q
      .update(hrPayment)
      .set({ amountCents: payments[0].amountCents - 1 })
      .where(eq(hrPayment.id, payments[0].id));
    await q
      .update(hrPayment)
      .set({ amountCents: payments[1].amountCents + 1 })
      .where(eq(hrPayment.id, payments[1].id));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(
      approvePayrollWithStagedCash(f.contexts.finance!, input)
    );
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  const [after] = await q
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  const [reserved] = await q
    .select()
    .from(hrAllocation)
    .where(eq(hrAllocation.id, allocation.id));
  assert.equal(after.status, 'draft');
  assert.equal(reserved.status, 'reserved');
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, input.idempotencyKey))
    ).length,
    0
  );
  for (const payment of payments)
    await q
      .update(hrPayment)
      .set({ amountCents: payment.amountCents })
      .where(eq(hrPayment.id, payment.id));
  const approved = await approvePayrollWithStagedCash(
    f.contexts.finance!,
    input
  );
  assert.deepEqual(
    await approvePayrollWithStagedCash(f.contexts.finance!, input),
    approved
  );
  await assert.rejects(
    payrollSettlementCommand(f.contexts.finance!, 'approve', input),
    /Idempotency key/i
  );
  await assert.rejects(
    readPublicReceipt(f.contexts.finance!, input.idempotencyKey),
    /not found/i
  );
  const [finalPayroll] = await q
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  const [settled] = await q
    .select()
    .from(hrAllocation)
    .where(eq(hrAllocation.id, allocation.id));
  assert.equal(finalPayroll.status, 'approved');
  assert.equal(finalPayroll.paidCents, 0);
  assert.equal(settled.status, 'settled');
  const snapshot = JSON.parse(finalPayroll.snapshotJson!);
  assert.equal(snapshot.allocations[0].amountCents, 2500);
  await assert.rejects(
    payrollSettlementCommand(f.admin, 'void', {
      id: payroll.id,
      version: finalPayroll.version,
      reason: 'Synthetic void must not bypass staged cash safeguards',
      idempotencyKey: randomUUID(),
    }),
    /staged|experimental|review/i
  );
  await assert.rejects(
    payrollSettlementCommand(f.admin, 'voidAndReopen', {
      id: payroll.id,
      version: finalPayroll.version,
      reason: 'Synthetic staged payroll must not be reopened',
      idempotencyKey: randomUUID(),
    }),
    /staged|experimental|review/i
  );
  await assert.rejects(
    loadOriginal(f.admin, payroll.id),
    /staged|experimental|review/i
  );
  await assert.rejects(
    f.operationsCommand(f.admin, 'payroll.void', {
      id: payroll.id,
      version: finalPayroll.version,
      reason: 'Synthetic legacy path must be closed',
      idempotencyKey: randomUUID(),
    }),
    /source payroll workflow/i
  );
  const [retainedAllocation] = await q
    .select()
    .from(hrAllocation)
    .where(eq(hrAllocation.id, allocation.id));
  const [retainedAdvance] = await q
    .select()
    .from(hrAdvance)
    .where(eq(hrAdvance.id, advance.id));
  assert.equal(retainedAllocation.status, 'settled');
  assert.equal(retainedAdvance.allocatedCents, 2500);
  await assert.rejects(
    payrollSettlementCommand(f.admin, 'publication.publish', {
      id: payroll.id,
      version: finalPayroll.version,
      calculationId: calculation.id,
      expectedLatestPublicationId: null,
      confirmedRelease: true,
      idempotencyKey: randomUUID(),
    }),
    /staged|experimental|review/i
  );
  await assert.rejects(
    f.operationsCommand(f.admin, 'payment.create', {
      payrollId: payroll.id,
      version: finalPayroll.version,
      amountCents: 100,
      paidOn: '2020-03-04',
      method: 'cash',
      reference: 'Synthetic only',
      idempotencyKey: randomUUID(),
    }),
    /changed|locked/i
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, payroll.id))
    ).length,
    0
  );
  const profile = await bankExportCommand(f.admin, 'profile.save', {
    bankId: 'DBS',
    label: 'Synthetic account',
    debitAccount: '001234567890',
    debitAccountName: 'Synthetic employer',
    debitBankBic: 'DBSSSGSGXXX',
    organisationId: 'TESTCO',
    formatProfile: {
      templateId: 'synthetic-qa-only',
      specVersion: 'TEST-1',
      bankId: 'DBS',
      companyApproved: true,
      approval: {
        approvedBy: 'Synthetic finance',
        approvedAt: '2026-10-26T00:00:00.000Z',
        source: 'Synthetic test only',
      },
      format: {
        kind: 'csv',
        encoding: 'ascii',
        lineEnding: 'CRLF',
        bom: false,
        finalNewline: true,
        fileNamePattern: 'QA_{batchId}.csv',
        delimiter: ',',
        quote: 'rfc4180',
        itemFields: [
          { source: 'item.instructionId' },
          { source: 'item.bankBic' },
          { source: 'item.bankAccount' },
          { source: 'item.amountCents', format: 'amount-decimal' },
          { source: 'item.employeeName' },
        ],
      },
    },
    companyConfirmed: true,
    confirmationReference: 'Synthetic test only',
    enabled: true,
    idempotencyKey: randomUUID(),
  });
  const beneficiary = await bankExportCommand(f.admin, 'beneficiary.save', {
    personId: f.person.id,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '009876543210',
    accountName: 'Synthetic worker',
    idempotencyKey: randomUUID(),
  });
  await bankExportCommand(f.contexts.finance!, 'beneficiary.confirm', {
    id: beneficiary.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    bankExportCommand(f.admin, 'batch.create', {
      profileId: profile.id,
      payrollIds: [payroll.id],
      paymentDate: singaporeToday(),
      reference: 'Synthetic only',
      idempotencyKey: randomUUID(),
    }),
    /changed|locked/i
  );
  assert.equal((await q.select().from(hrPayrollPaymentBatch)).length, 0);
  const [afterBlocked] = await q
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  assert.equal(afterBlocked.bankReservedCents, 0);
  const [internalReceipt] = await q
    .select()
    .from(hrOperationReceipt)
    .where(eq(hrOperationReceipt.requestKey, input.idempotencyKey));
  await q
    .update(hrAdvance)
    .set({ status: 'disbursed' })
    .where(eq(hrAdvance.id, advance.id));
  const [protectedByReceipt] = await q
    .select({ allowed: noInternalStagedPayroll(f.admin, payroll.id) })
    .from(hrCompany)
    .where(eq(hrCompany.id, f.company.id));
  assert.equal(Number(protectedByReceipt.allowed), 0);
  await q
    .update(hrAdvance)
    .set({ status: 'installment_pending' })
    .where(eq(hrAdvance.id, advance.id));
  for (const corrupted of ['{}', 'not-json']) {
    await q
      .update(hrOperationReceipt)
      .set({ resultJson: corrupted })
      .where(eq(hrOperationReceipt.id, internalReceipt.id));
    const [unknown] = await q
      .select({
        allowed: noInternalStagedPayroll(f.admin, 'unrelated-payroll'),
      })
      .from(hrCompany)
      .where(eq(hrCompany.id, f.company.id));
    const [unaffectedTenant] = await q
      .select({
        allowed: noInternalStagedPayroll(foreign.admin, 'unrelated-payroll'),
      })
      .from(hrCompany)
      .where(eq(hrCompany.id, foreign.company.id));
    assert.equal(Number(unknown.allowed), 0);
    assert.equal(Number(unaffectedTenant.allowed), 1);
  }
  await q
    .update(hrOperationReceipt)
    .set({
      resultJson: internalReceipt.resultJson,
      action: 'synthetic-hidden-marker',
    })
    .where(eq(hrOperationReceipt.id, internalReceipt.id));
  await q
    .update(hrAdvance)
    .set({ status: 'disbursed' })
    .where(eq(hrAdvance.id, advance.id));
  let markerRace = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    markerRace = true;
    await q
      .update(hrOperationReceipt)
      .set({ action: internalReceipt.action })
      .where(eq(hrOperationReceipt.id, internalReceipt.id));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(
      payrollSettlementCommand(f.admin, 'publication.publish', {
        id: payroll.id,
        version: finalPayroll.version,
        calculationId: calculation.id,
        expectedLatestPublicationId: null,
        confirmedRelease: true,
        idempotencyKey: randomUUID(),
      }),
      /staged|experimental|review/i
    );
  } finally {
    q.batch = original;
  }
  assert.equal(markerRace, true);
  assert.equal(
    (
      await q
        .select()
        .from(hrPayrollPublication)
        .where(eq(hrPayrollPublication.payrollId, payroll.id))
    ).length,
    0
  );
  for (const action of ['cash', 'bank', 'void'] as const) {
    await q
      .update(hrOperationReceipt)
      .set({ action: 'synthetic-hidden-marker' })
      .where(eq(hrOperationReceipt.id, internalReceipt.id));
    let raced = false;
    q.batch = async function (...args: any[]) {
      q.batch = original;
      raced = true;
      await q
        .update(hrOperationReceipt)
        .set({ action: internalReceipt.action })
        .where(eq(hrOperationReceipt.id, internalReceipt.id));
      return original.apply(this, args);
    };
    try {
      if (action === 'cash')
        await assert.rejects(
          f.operationsCommand(f.admin, 'payment.create', {
            payrollId: payroll.id,
            version: finalPayroll.version,
            amountCents: 100,
            paidOn: '2020-03-04',
            method: 'cash',
            reference: 'Synthetic race',
            idempotencyKey: randomUUID(),
          }),
          /changed|locked/i
        );
      else if (action === 'bank')
        await assert.rejects(
          bankExportCommand(f.admin, 'batch.create', {
            profileId: profile.id,
            payrollIds: [payroll.id],
            paymentDate: singaporeToday(),
            reference: 'Synthetic race',
            idempotencyKey: randomUUID(),
          }),
          /changed|locked/i
        );
      else
        await assert.rejects(
          payrollSettlementCommand(f.admin, 'void', {
            id: payroll.id,
            version: finalPayroll.version,
            reason: 'Synthetic marker changed before void',
            idempotencyKey: randomUUID(),
          }),
          /staged|experimental|review/i
        );
    } finally {
      q.batch = original;
    }
    assert.equal(raced, true);
  }
  assert.equal((await q.select().from(hrPayrollPaymentBatch)).length, 0);
  const [afterRacePayroll] = await q
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  const [afterRaceAllocation] = await q
    .select()
    .from(hrAllocation)
    .where(eq(hrAllocation.id, allocation.id));
  assert.equal(afterRacePayroll.status, 'approved');
  assert.equal(afterRaceAllocation.status, 'settled');
  assert.equal(
    (
      await q
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, payroll.id))
    ).length,
    0
  );
});

test('internal source payroll reservation uses real cash and public approval stays closed', async () => {
  const f = await quantityFixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic employer',
    startOn: '2030-03-01',
    endOn: '2030-03-31',
    status: 'ended',
  });
  const policy = (await payrollSettlementCommand(f.admin, 'policy.save', {
    personId: f.person.id,
    definition: monthlyPayrollPolicy(),
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await payrollSettlementCommand(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const intent = {
    personId: f.person.id,
    period: '2030-03',
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    absenceDays: [],
    manualLines: [],
    employeeNote: '',
    managementNote: '',
  };
  const preview = (await payrollSettlementCommand(f.admin, 'preview', {
    intent,
  })) as PayrollSettlementPreview;
  const payroll = (await payrollSettlementCommand(f.admin, 'draft.create', {
    intent,
    expectedSourceFingerprint: preview.sourceFingerprint,
    expectedIntentFingerprint: preview.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  const advance = await f.operationsCommand(f.admin, 'advance.create', {
    personId: f.person.id,
    amountCents: 10000,
    occurredOn: '2020-03-01',
    reason: 'Synthetic advance',
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(f.contexts.finance!, 'advance.approve', {
    id: advance.id,
    version: 1,
    reason: 'Independent review',
    idempotencyKey: randomUUID(),
  });
  await stageAdvanceInstallmentDisbursement(f.admin, {
    id: advance.id,
    version: 2,
    amountCents: 4000,
    occurredOn: '2020-03-02',
    method: 'cash',
    reason: 'Part of approved advance',
    idempotencyKey: randomUUID(),
  });
  const reservation = {
    payrollId: payroll.id,
    advanceId: advance.id,
    amountCents: 2500,
    version: 1,
    advanceVersion: 3,
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    stageSourceAdvanceInstallmentAllocation(f.contexts.worker!, reservation),
    /permission/i
  );
  const allocated = await stageSourceAdvanceInstallmentAllocation(
    f.admin,
    reservation
  );
  assert.deepEqual(
    await stageSourceAdvanceInstallmentAllocation(f.admin, reservation),
    allocated
  );
  const [p] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  const [a] = await db()
    .select()
    .from(hrAdvance)
    .where(eq(hrAdvance.id, advance.id));
  const [al] = await db()
    .select()
    .from(hrAllocation)
    .where(eq(hrAllocation.id, allocated.id));
  assert.equal(p.mode, 'source');
  assert.equal(p.version, 2);
  assert.equal(p.allocatedCents, 2500);
  assert.equal(a.allocatedCents, 2500);
  assert.equal(al.status, 'reserved');
  await assert.rejects(
    stageAdvanceInstallmentRefund(f.admin, {
      id: advance.id,
      version: 4,
      amountCents: 1501,
      occurredOn: '2020-03-03',
      method: 'cash',
      reason: 'Too much',
      idempotencyKey: randomUUID(),
    })
  );
  await assert.rejects(
    payrollSettlementCommand(f.admin, 'preview', {
      intent,
      payrollId: payroll.id,
      expectedVersion: 2,
    }),
    /payment records/i
  );
  const [calculation] = await db()
    .select()
    .from(hrPayrollCalculation)
    .where(eq(hrPayrollCalculation.id, p.currentCalculationId));
  await assert.rejects(
    payrollSettlementCommand(f.contexts.finance!, 'approve', {
      id: payroll.id,
      version: 2,
      calculationId: calculation.id,
      expectedSourceFingerprint: calculation.sourceFingerprint,
      reason: 'Independent review',
      idempotencyKey: randomUUID(),
    }),
    /payment records/i
  );
  const [stillDraft] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  const [stillReserved] = await db()
    .select()
    .from(hrAllocation)
    .where(eq(hrAllocation.id, allocated.id));
  assert.equal(stillDraft.status, 'draft');
  assert.equal(stillReserved.status, 'reserved');

  const internalPreview = await previewPayrollWithStagedCash(f.admin, {
    intent,
    payrollId: payroll.id,
    expectedVersion: 2,
  });
  assert.equal(internalPreview.totals?.allocatedCents, 2500);
  // Change cash after the first proof SELECT, before the later evidence reads.
  const [firstCash] = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.advanceId, advance.id));
  const connection = db(),
    originalSelect = connection.select;
  const selectDescriptor = Object.getOwnPropertyDescriptor(
    connection,
    'select'
  );
  let changedAfterProof = false;
  connection.select = (selection: any) => {
    if (!selection || !('stagedProven' in selection))
      return originalSelect(selection);
    const selected = originalSelect(selection);
    return {
      from(table: unknown) {
        const from = selected.from(table);
        return {
          async where(condition: unknown) {
            const result = await from.where(condition);
            await connection
              .update(hrPayment)
              .set({ amountCents: 1 })
              .where(eq(hrPayment.id, firstCash.id));
            changedAfterProof = true;
            return result;
          },
        };
      },
    };
  };
  try {
    await assert.rejects(
      previewPayrollWithStagedCash(f.admin, {
        intent,
        payrollId: payroll.id,
        expectedVersion: 2,
      }),
      /changed|payment records/i
    );
  } finally {
    if (selectDescriptor)
      Object.defineProperty(connection, 'select', selectDescriptor);
    else delete connection.select;
    await db()
      .update(hrPayment)
      .set({ amountCents: firstCash.amountCents })
      .where(eq(hrPayment.id, firstCash.id));
  }
  assert.equal(changedAfterProof, true);
  await stageAdvanceInstallmentDisbursement(f.admin, {
    id: advance.id,
    version: 4,
    amountCents: 1000,
    occurredOn: '2020-03-04',
    method: 'cash',
    reason: 'More cash',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    refreshPayrollWithStagedCash(f.admin, {
      id: payroll.id,
      version: 2,
      intent,
      expectedSourceFingerprint: internalPreview.sourceFingerprint,
      expectedIntentFingerprint: internalPreview.intentFingerprint,
      idempotencyKey: randomUUID(),
    }),
    /changed/i
  );
  const updatedPreview = await previewPayrollWithStagedCash(f.admin, {
    intent,
    payrollId: payroll.id,
    expectedVersion: 2,
  });
  assert.notEqual(
    updatedPreview.sourceFingerprint,
    internalPreview.sourceFingerprint
  );
  const [cashRow, otherCashRow] = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.advanceId, advance.id));
  const q = db(),
    originalBatch = q.batch;
  let injected = false;
  q.batch = async function (...args: any[]) {
    q.batch = originalBatch;
    injected = true;
    await q
      .update(hrPayment)
      .set({ amountCents: cashRow.amountCents - 1 })
      .where(eq(hrPayment.id, cashRow.id));
    await q
      .update(hrPayment)
      .set({ amountCents: otherCashRow.amountCents + 1 })
      .where(eq(hrPayment.id, otherCashRow.id));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(
      refreshPayrollWithStagedCash(f.admin, {
        id: payroll.id,
        version: 2,
        intent,
        expectedSourceFingerprint: updatedPreview.sourceFingerprint,
        expectedIntentFingerprint: updatedPreview.intentFingerprint,
        idempotencyKey: randomUUID(),
      })
    );
  } finally {
    q.batch = originalBatch;
  }
  assert.equal(injected, true);
  const [unchangedPayroll] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  assert.equal(unchangedPayroll.version, 2);
  assert.equal(unchangedPayroll.currentCalculationId, p.currentCalculationId);
  await db()
    .update(hrPayment)
    .set({ amountCents: cashRow.amountCents })
    .where(eq(hrPayment.id, cashRow.id));
  await db()
    .update(hrPayment)
    .set({ amountCents: otherCashRow.amountCents })
    .where(eq(hrPayment.id, otherCashRow.id));
  const refresh = await refreshPayrollWithStagedCash(f.admin, {
    id: payroll.id,
    version: 2,
    intent,
    expectedSourceFingerprint: updatedPreview.sourceFingerprint,
    expectedIntentFingerprint: updatedPreview.intentFingerprint,
    idempotencyKey: randomUUID(),
  });
  assert.equal(refresh.version, 3);
  const [refreshed] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  assert.equal(refreshed.allocatedCents, 2500);
  assert.equal(
    refreshed.grossCents -
      refreshed.otherDeductionsCents -
      refreshed.allocatedCents,
    updatedPreview.totals?.netCents
  );
  const [savedCalculation] = await db()
    .select()
    .from(hrPayrollCalculation)
    .where(eq(hrPayrollCalculation.id, refreshed.currentCalculationId));
  const savedSource = JSON.parse(savedCalculation.sourceJson);
  assert.equal(savedSource.state.installmentFunding[0].payments.length, 2);
  await assert.rejects(
    payrollSettlementCommand(f.admin, 'preview', {
      intent,
      payrollId: payroll.id,
      expectedVersion: 3,
    }),
    /payment records/i
  );
  await assert.rejects(
    payrollSettlementCommand(f.contexts.finance!, 'approve', {
      id: payroll.id,
      version: 3,
      calculationId: savedCalculation.id,
      expectedSourceFingerprint: savedCalculation.sourceFingerprint,
      reason: 'Independent review',
      idempotencyKey: randomUUID(),
    }),
    /payment records/i
  );

  const next = await f.operationsCommand(f.admin, 'advance.create', {
    personId: f.person.id,
    amountCents: 10000,
    occurredOn: '2020-04-01',
    reason: 'Concurrent advance',
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(f.contexts.finance!, 'advance.approve', {
    id: next.id,
    version: 1,
    reason: 'Independent review',
    idempotencyKey: randomUUID(),
  });
  await stageAdvanceInstallmentDisbursement(f.admin, {
    id: next.id,
    version: 2,
    amountCents: 4000,
    occurredOn: '2020-04-02',
    method: 'cash',
    reason: 'Partial cash',
    idempotencyKey: randomUUID(),
  });
  const race = await Promise.allSettled([
    stageSourceAdvanceInstallmentAllocation(f.admin, {
      payrollId: payroll.id,
      advanceId: next.id,
      amountCents: 2500,
      version: 3,
      advanceVersion: 3,
      idempotencyKey: randomUUID(),
    }),
    stageAdvanceInstallmentRefund(f.admin, {
      id: next.id,
      version: 3,
      amountCents: 2000,
      occurredOn: '2020-04-03',
      method: 'cash',
      reason: 'Return',
      idempotencyKey: randomUUID(),
    }),
  ]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  const [afterRace] = await db()
    .select()
    .from(hrAdvance)
    .where(eq(hrAdvance.id, next.id));
  assert.ok(afterRace.allocatedCents + afterRace.refundedCents <= 4000);
});
