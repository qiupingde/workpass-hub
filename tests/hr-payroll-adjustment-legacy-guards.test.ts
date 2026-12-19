import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import './helpers/hr-2031-test-clock';

import { eq } from 'drizzle-orm';

import type {
  PayrollAdjustmentLine,
  PayrollAdjustmentMutationResult,
  PayrollAdjustmentPreview,
} from '../src/config/hr/payroll-adjustments';
import type {
  PayrollSettlementMutationResult,
  PayrollSettlementPage,
} from '../src/config/hr/payroll-settlement';
import type {
  PayrollWindowsDetail,
  PayrollWindowsPreview,
} from '../src/config/hr/payroll-windows';
import { measureD1, type D1Metrics } from './helpers/d1-metrics';
import { checkerFor } from './helpers/hr-independent-checker';
import {
  adjustmentRootFixture,
  assertSettlement,
} from './helpers/hr-payroll-adjustment-root-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-adjustment-legacy-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-adjustment-root-only',
  CONFIG_ENCRYPTION_KEY: 'synthetic-adjustment-bank-root-only',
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
  { env: process.env, stdio: 'pipe' }
);
const d1 = process.env.HR_PAYROLL_ADJUSTMENT_LEGACY_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const meter = d1 ? measureD1((globalThis as any).__CF_ENV__.DB) : undefined;
if (meter) (globalThis as any).__CF_ENV__.DB = meter.binding;
const metrics: D1Metrics[] = [];
const { db } = await import('../src/core/db');
const { hrPayroll, hrPayment, hrAllocation, hrOperationReceipt, hrAdvance } =
  await import('../src/config/db/hr-operations-schema');
const { hrPayrollMonthComponent } =
  await import('../src/config/db/hr-payroll-window-schema');
const { hrPayrollSourceClaim, hrPayrollCalculation, hrPayrollPublication } =
  await import('../src/config/db/hr-payroll-settlement-schema');
const {
  hrPayrollLineage,
  hrPayrollObligation,
  hrPayrollObligationEvent,
  hrPayrollAdjustment,
  hrPayrollAdjustmentCalculation,
  hrPayrollCashReturn,
  hrPayrollValuationEvent,
} = await import('../src/config/db/hr-payroll-adjustment-schema');
const { hrPayrollPaymentBatch, hrPayrollPaymentItem, hrBankExportArtifact } =
  await import('../src/config/db/hr-bank-export-schema');
const { bankExportCommand: bank, getBankExports } =
  await import('../src/modules/hr/bank-export');
const { singaporeToday } = await import('../src/modules/hr/core');
const { getOperations } = await import('../src/modules/hr/operations');
after(async () => {
  if (process.env.HR_PAYROLL_ADJUSTMENT_LEGACY_METRICS)
    await writeFile(
      process.env.HR_PAYROLL_ADJUSTMENT_LEGACY_METRICS,
      JSON.stringify(
        {
          provider: d1 ? 'actual-local-workerd-d1' : 'sqlite',
          scope:
            'Real service calls on synthetic isolated state; not HTTP or bank production acceptance',
          metrics,
        },
        null,
        2
      )
    );
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
async function measured<T>(name: string, fn: () => Promise<T>) {
  if (!meter) return fn();
  const result = await meter.run(name, fn);
  metrics.push(result.metrics);
  assert.ok(result.metrics.maxBindingsPerStatement <= 100, name);
  return result.result;
}
type Fixture = Awaited<ReturnType<typeof adjustmentRootFixture>>;
const fullState = async (f: Fixture) => {
  const tables = [
    hrPayroll,
    hrAdvance,
    hrPayment,
    hrAllocation,
    hrOperationReceipt,
    hrPayrollSourceClaim,
    hrPayrollCalculation,
    hrPayrollPublication,
    hrPayrollLineage,
    hrPayrollObligation,
    hrPayrollObligationEvent,
    hrPayrollAdjustment,
    hrPayrollAdjustmentCalculation,
    hrPayrollCashReturn,
    hrPayrollValuationEvent,
    hrPayrollMonthComponent,
    hrPayrollPaymentBatch,
    hrPayrollPaymentItem,
    hrBankExportArtifact,
  ];
  const rows = [];
  for (const table of tables) {
    const list = await db()
      .select()
      .from(table)
      .where(eq(table.companyId, f.admin.companyId));
    rows.push(
      list.sort((a: { id: string }, b: { id: string }) =>
        a.id.localeCompare(b.id)
      )
    );
  }
  return JSON.stringify(rows);
};
const freezeOriginal = async (f: Fixture) => {
  const r = await f.payrollRow();
  const rows = [];
  for (const table of [
    hrPayrollSourceClaim,
    hrPayrollCalculation,
    hrPayrollPublication,
  ])
    rows.push(
      await db()
        .select()
        .from(table)
        .where(eq(table.payrollId, r.id))
        .orderBy(table.id)
    );
  return JSON.stringify({
    snapshot: r.snapshotJson,
    calculation: r.currentCalculationId,
    gross: r.grossCents,
    deductions: r.otherDeductionsCents,
    advance: r.allocatedCents,
    rows,
  });
};
async function rejectedWithoutFacts(
  f: Fixture,
  action: () => Promise<unknown>
) {
  const before = await fullState(f);
  await assert.rejects(action);
  assert.equal(
    await fullState(f),
    before,
    'Rejected command must not change any economic/cash/receipt facts'
  );
}
const state = async (f: Fixture) => (await f.originalState()).currentSettlement;

test('AL01 unpaid reduction constrains old payment.create, frozen original and exact old receipt remain intact', async () => {
  const f = await adjustmentRootFixture();
  const frozen = await freezeOriginal(f);
  await measured('AL01.revalue-unpaid', () => f.revalue(90000));
  assertSettlement(await state(f), { E: 90000, N: 0, P: 90000, R: 0 });
  await rejectedWithoutFacts(f, () => f.pay(90001));
  const paid = await measured('AL01.old-payment', () => f.pay(90000));
  assertSettlement(await state(f), { E: 90000, N: 90000, P: 0, R: 0 });
  assert.deepEqual(
    await f.operationsCommand(f.admin, 'payment.create', paid.body),
    paid.result
  );
  await rejectedWithoutFacts(f, () =>
    f.operationsCommand(f.admin, 'payment.create', {
      ...paid.body,
      amountCents: 89999,
    })
  );
  assert.equal(await freezeOriginal(f), frozen);
});

test('AL02 partial pay then downward revaluation releases unpaid first; old payment reversal renormalizes recovery', async () => {
  const f = await adjustmentRootFixture();
  const pay = await f.pay(60000);
  await f.revalue(50000);
  assertSettlement(await state(f), { E: 50000, N: 60000, P: 0, R: 10000 });
  await rejectedWithoutFacts(f, () => f.pay(1));
  const reversed = await measured('AL02.old-payment-reverse', () =>
    f.reverse(pay.result.id)
  );
  assertSettlement(await state(f), { E: 50000, N: 0, P: 50000, R: 0 });
  assert.deepEqual(
    await f.operationsCommand(f.admin, 'payment.reverse', reversed.body),
    reversed.result
  );
  await rejectedWithoutFacts(f, () =>
    f.operationsCommand(f.admin, 'payment.reverse', {
      ...reversed.body,
      idempotencyKey: randomUUID(),
    })
  );
  await f.pay(50000);
  assertSettlement(await state(f), { E: 50000, N: 50000, P: 0, R: 0 });
});

test('AL03 repeated fully-paid revaluation cancels unpaid supplement, never pays original target twice', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const first = await f.revalue(120000);
  assert.ok(first.detail.payablePayroll);
  const payableId = first.detail.payablePayroll.id;
  await f.revalue(110000);
  assertSettlement(await state(f), { E: 110000, N: 100000, P: 10000, R: 0 });
  assert.equal(
    (await f.adjustmentDetail(first.detail.id)).effect.amountCents,
    20000,
    'First published economic effect is immutable'
  );
  await rejectedWithoutFacts(f, () => f.pay(10001, payableId));
  await measured('AL03.pay-reduced-supplement', () => f.pay(10000, payableId));
  assertSettlement(await state(f), { E: 110000, N: 110000, P: 0, R: 0 });
  const again = await f.revalue(110000);
  assert.deepEqual(again.detail.effect, {
    direction: 'none',
    amountCents: 0,
    currency: 'SGD',
  });
  assert.equal(again.detail.payablePayroll, null);
  assertSettlement(await state(f), { E: 110000, N: 110000, P: 0, R: 0 });
});

test('AL04 actual cash return and exact reversal are distinct from old payment reversal and settle opposite obligations', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const lower = await f.revalue(90000);
  const refund = await measured('AL04.cash-return', () =>
    f.refund(lower.detail.id, 6000)
  );
  assertSettlement(await state(f), { E: 90000, N: 94000, P: 0, R: 4000 });
  assert.deepEqual(
    await f.adjustment(f.admin, 'cashReturn.create', refund.body),
    refund.result
  );
  await rejectedWithoutFacts(f, () => f.refund(lower.detail.id, 4001));
  const restored = await f.revalue(100000);
  assertSettlement(await state(f), { E: 100000, N: 94000, P: 6000, R: 0 });
  assert.ok(restored.detail.payablePayroll);
  const returned = await db()
    .select()
    .from(hrPayrollCashReturn)
    .where(eq(hrPayrollCashReturn.id, refund.result.id));
  const body = {
    id: refund.result.id,
    version: returned[0]!.version,
    lineageVersion: (await state(f)).version!,
    occurredOn: singaporeToday(),
    reason: 'Independent exact return reversal',
    idempotencyKey: randomUUID(),
  };
  const result = await measured('AL04.return-reverse', () =>
    f.adjustment(f.admin, 'cashReturn.reverse', body)
  );
  assertSettlement(await state(f), { E: 100000, N: 100000, P: 0, R: 0 });
  assert.deepEqual(
    await f.adjustment(f.admin, 'cashReturn.reverse', body),
    result
  );
  await rejectedWithoutFacts(f, () =>
    f.pay(1, restored.detail.payablePayroll!.id)
  );
  const payments = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.companyId, f.admin.companyId));
  assert.equal(
    payments.length,
    1,
    'Cash return does not fabricate payroll payment or reversal'
  );
});

test('AL05 fixed advance can exceed new entitlement; payment.reverse then old void cannot release adopted allocation', async () => {
  const f = await adjustmentRootFixture({ advance: 80000 });
  const frozen = await freezeOriginal(f);
  const paid = await f.pay(20000);
  const lower = await f.revalue(70000);
  assertSettlement(await state(f), {
    E: 70000,
    A: 80000,
    N: 20000,
    P: 0,
    R: 30000,
  });
  await f.reverse(paid.result.id);
  assertSettlement(await state(f), {
    E: 70000,
    A: 80000,
    N: 0,
    P: 0,
    R: 10000,
  });
  for (const action of ['void', 'voidAndReopen'])
    await rejectedWithoutFacts(f, async () =>
      f.windows(f.admin, action, {
        id: f.original.id,
        version: (await f.payrollRow()).version,
        reason: 'Attempt original adopted-advance release',
        idempotencyKey: randomUUID(),
      })
    );
  await rejectedWithoutFacts(f, async () =>
    f.operationsCommand(f.admin, 'payroll.void', {
      id: f.original.id,
      version: (await f.payrollRow()).version,
      reason: 'Old route attempt',
      idempotencyKey: randomUUID(),
    })
  );
  await f.refund(lower.detail.id, 10000);
  assertSettlement(await state(f), {
    E: 70000,
    A: 80000,
    N: -10000,
    P: 0,
    R: 0,
  });
  assert.equal((await f.advanceRow()).allocatedCents, 80000);
  assert.equal(await freezeOriginal(f), frozen);
});

test('AL06 new correction payable refuses all regular editing and advance allocation paths', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const a = await f.revalue(120000);
  assert.ok(a.detail.payablePayroll);
  const id = a.detail.payablePayroll.id;
  const advance = await f.operationsCommand(f.admin, 'advance.create', {
    personId: f.person.id,
    amountCents: 100,
    occurredOn: '2030-10-01',
    reason: 'Unrelated later advance',
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(f.contexts.finance!, 'advance.approve', {
    id: advance.id,
    version: 1,
    reason: 'Independent synthetic review',
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(f.admin, 'advance.disburse', {
    id: advance.id,
    version: 2,
    occurredOn: '2030-10-01',
    method: 'cash',
    reference: 'Synthetic',
    idempotencyKey: randomUUID(),
  });
  for (const [action, extra] of [
    [
      'payroll.save',
      { grossCents: 1, otherDeductionsCents: 0, notes: 'Old path' },
    ],
    ['payroll.approve', { ruleReviewNote: 'Cannot independently reapprove' }],
    ['payroll.void', { reason: 'Cannot void correction payable' }],
    [
      'payroll.allocate',
      {
        payrollId: id,
        advanceId: advance.id,
        advanceVersion: 3,
        amountCents: 1,
      },
    ],
  ] as const)
    await rejectedWithoutFacts(f, async () =>
      f.operationsCommand(f.admin, action, {
        id,
        version: (await f.payrollRow(id)).version,
        ...extra,
        idempotencyKey: randomUUID(),
      })
    );
  assertSettlement(await state(f), { E: 120000, N: 100000, P: 20000, R: 0 });
});

test('AL07 employee historical reads hide current money and unpublished corrections without leaking other employees', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const lower = await f.revalue(90000);
  const own = await f.windowsGet(f.contexts.worker!, {
    view: 'payroll',
    scope: 'mine',
    id: f.original.id,
    settlementRepresentation: 'published_financial_v4',
  });
  const encoded = JSON.stringify(own);
  assert.ok(
    !encoded.includes(lower.detail.id),
    'Unpublished case identity hidden'
  );
  const projected = own as unknown as {
    currentPayment: {
      status: string;
      paidCents: number | null;
      outstandingCents: number | null;
      availableToPayCents: number | null;
      bankReservedCents: number | null;
    };
    adjustmentSettlement?: {
      availability: string;
      recoverableCents: number | null;
    };
  };
  assert.equal(projected.currentPayment.status, 'unavailable');
  assert.equal(projected.currentPayment.paidCents, null);
  assert.equal(projected.currentPayment.outstandingCents, null);
  assert.equal(projected.currentPayment.availableToPayCents, null);
  assert.equal(projected.currentPayment.bankReservedCents, null);
  await assert.rejects(
    () =>
      f.windowsGet(f.contexts.worker!, {
        view: 'payroll',
        scope: 'mine',
        id: f.original.id,
      }),
    (error: any) =>
      error.status === 409 && error.reasonCode === 'payroll_upgrade_required'
  );
  await assert.rejects(() =>
    getOperations(f.admin, {
      finance: true,
      payrollRepresentation: 'windows_v2',
    })
  );
  const other = await f.adjustmentGet(f.contexts.other!, {
    view: 'cases',
    scope: 'mine',
  });
  assert.deepEqual((other as { items: unknown[] }).items, []);
  await assert.rejects(() =>
    f.adjustmentGet(f.contexts.other!, {
      view: 'case',
      scope: 'mine',
      id: lower.detail.id,
    })
  );
  const { setEmployeePayslipAccess } =
    await import('../src/modules/hr/core/employee-login');
  const { getContext } = await import('../src/modules/hr/core');
  const { hrMembership } = await import('../src/config/db/hr-core-schema');
  const worker = f.contexts.worker!;
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, worker.membershipId));
  const changed = await setEmployeePayslipAccess(f.admin, {
    personId: f.person.id,
    membershipId: member.id,
    version: member.version,
    enabled: false,
  });
  const disabled = await getContext(worker.userId, f.company.id);
  await assert.rejects(
    f.windowsGet(disabled, {
      view: 'payroll',
      scope: 'mine',
      id: f.original.id,
      settlementRepresentation: 'published_financial_v4',
    }),
    /permission denied/i
  );
  await assert.rejects(
    f.adjustmentGet(disabled, { view: 'cases', scope: 'mine' }),
    /permission denied/i
  );
  assert.ok(
    await f.adjustmentGet(f.admin, {
      view: 'case',
      scope: 'management',
      id: lower.detail.id,
    })
  );
  await setEmployeePayslipAccess(f.admin, {
    personId: f.person.id,
    membershipId: member.id,
    version: changed.version,
    enabled: true,
  });
  const restored = await getContext(worker.userId, f.company.id);
  assert.ok(
    await f.windowsGet(restored, {
      view: 'payroll',
      scope: 'mine',
      id: f.original.id,
      settlementRepresentation: 'published_financial_v4',
    })
  );
});

async function bankSetup(f: Fixture) {
  const profile = await bank(f.admin, 'profile.save', {
    bankId: 'DBS',
    label: 'Independent synthetic bank',
    debitAccount: '001234567890',
    debitAccountName: 'Synthetic Employer',
    debitBankBic: 'DBSSSGSGXXX',
    organisationId: 'SYNTHETIC',
    formatProfile: {
      templateId: 'root-adjustment-synthetic-only',
      specVersion: 'TEST-1',
      bankId: 'DBS',
      companyApproved: true,
      approval: {
        approvedBy: 'Synthetic test finance',
        approvedAt: '2026-10-26T00:00:00.000Z',
        source: 'Synthetic fixture, not a bank-approved format',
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
        ],
      },
    },
    companyConfirmed: true,
    confirmationReference: 'Synthetic test only',
    enabled: true,
    idempotencyKey: randomUUID(),
  });
  const beneficiary = await bank(f.admin, 'beneficiary.save', {
    personId: f.person.id,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '009876543210',
    accountName: 'Synthetic Worker',
    idempotencyKey: randomUUID(),
  });
  // Maker-checker: another user confirms the account before it can be paid.
  await bank(await checkerFor(f.admin), 'beneficiary.confirm', {
    id: beneficiary.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const reserve = async (payrollId = f.original.id) =>
    bank(f.admin, 'batch.create', {
      profileId: profile.id,
      payrollIds: [payrollId],
      paymentDate: singaporeToday(),
      reference: 'SYNTHETIC-ADJUSTMENT',
      idempotencyKey: randomUUID(),
    });
  return { profile, reserve };
}

test('AL08 bank reserve uses reduced obligation, rejects revaluation and manual overpayment, release restores only real outstanding', async () => {
  const f = await adjustmentRootFixture();
  await f.revalue(90000);
  const b = await bankSetup(f);
  const batch = await measured('AL08.bank-reserve', () => b.reserve());
  const [item] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  assert.ok(item);
  assert.equal(item.amountCents, 90000);
  assertSettlement(await state(f), {
    E: 90000,
    N: 0,
    P: 90000,
    R: 0,
    B: 90000,
  });
  await rejectedWithoutFacts(f, () => f.pay(1));
  const intent = await f.newIntent(80000);
  const preview = (await f.adjustment(f.admin, 'preview', { intent })) as {
    status: string;
    canCreate: boolean;
  };
  assert.equal(preview.status, 'blocked');
  assert.equal(preview.canCreate, false);
  await bank(f.admin, 'batch.cancel', {
    id: batch.id,
    version: 1,
    reason: 'Synthetic prepared reservation release',
    idempotencyKey: randomUUID(),
  });
  assertSettlement(await state(f), { E: 90000, N: 0, P: 90000, R: 0 });
  await f.revalue(80000);
  await rejectedWithoutFacts(f, () => f.pay(80001));
});

test('AL09 bank-linked payment after revaluation cannot reopen an oversized frozen instruction or use generic reversal', async () => {
  const f = await adjustmentRootFixture();
  const b = await bankSetup(f);
  const batch = await b.reserve();
  await bank(f.admin, 'batch.export', {
    id: batch.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await bank(f.admin, 'batch.recordSubmission', {
    id: batch.id,
    version: 2,
    bankReference: 'SYNTHETIC-SUBMISSION',
    evidenceReference: 'Synthetic bank acceptance record',
    idempotencyKey: randomUUID(),
  });
  const [item] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  assert.ok(item);
  await bank(f.admin, 'batch.reconcileItem', {
    id: batch.id,
    version: 3,
    itemId: item.id,
    itemVersion: 1,
    paidOn: singaporeToday(),
    bankReference: 'SYNTHETIC-SETTLED',
    evidenceReference: 'Synthetic item reconciliation',
    idempotencyKey: randomUUID(),
  });
  const artifactBefore = await db()
    .select()
    .from(hrBankExportArtifact)
    .where(eq(hrBankExportArtifact.batchId, batch.id));
  await f.revalue(90000);
  assertSettlement(await state(f), { E: 90000, N: 100000, P: 0, R: 10000 });
  const [posted] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.id, item.id));
  assert.ok(posted?.paymentId);
  await rejectedWithoutFacts(f, () => f.reverse(posted.paymentId!));
  await rejectedWithoutFacts(f, () =>
    bank(f.admin, 'batch.reopenReconciliation', {
      id: batch.id,
      version: 4,
      itemId: item.id,
      itemVersion: 2,
      occurredOn: singaporeToday(),
      reason: 'Original instruction now exceeds available obligation',
      evidenceReference: 'Synthetic review',
      idempotencyKey: randomUUID(),
    })
  );
  assert.deepEqual(
    await db()
      .select()
      .from(hrBankExportArtifact)
      .where(eq(hrBankExportArtifact.batchId, batch.id)),
    artifactBefore
  );
});

test('AL10 first adoption and old payment race serialize with no cash/liability drift', async () => {
  const f = await adjustmentRootFixture();
  const draft = await f.draft(50000);
  const results = await Promise.allSettled([
    f.approve(draft.row.id),
    f.pay(60000),
  ]);
  assert.ok(results.some((r) => r.status === 'fulfilled'));
  const raw = await f.payrollRow();
  const s = await state(f);
  if (results[0].status === 'fulfilled') {
    assertSettlement(s, {
      E: 50000,
      N: raw.paidCents,
      P: Math.max(50000 - raw.paidCents, 0),
      R: Math.max(raw.paidCents - 50000, 0),
    });
  } else {
    assert.equal(raw.paidCents, 60000);
    assert.equal((await f.adjustmentDetail(draft.row.id)).status, 'draft');
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayrollLineage)
          .where(eq(hrPayrollLineage.originalPayrollId, f.original.id))
      ).length,
      0
    );
  }
});

test('AL11 adjusted bank settlement and permitted exact instruction reopen maintain the whole-lineage equation', async () => {
  const f = await adjustmentRootFixture();
  await f.revalue(90000);
  const setup = await bankSetup(f);
  const batch = await setup.reserve();
  await bank(f.admin, 'batch.export', {
    id: batch.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await bank(f.admin, 'batch.recordSubmission', {
    id: batch.id,
    version: 2,
    bankReference: 'SYNTHETIC',
    evidenceReference: 'Synthetic submission',
    idempotencyKey: randomUUID(),
  });
  const [item] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  assert.ok(item);
  const reconcile = {
    id: batch.id,
    version: 3,
    itemId: item.id,
    itemVersion: 1,
    paidOn: singaporeToday(),
    bankReference: 'SYNTHETIC',
    evidenceReference: 'Synthetic reconciliation',
    idempotencyKey: randomUUID(),
  };
  await measured('AL11.adjusted-bank-settle', () =>
    bank(f.admin, 'batch.reconcileItem', reconcile)
  );
  assertSettlement(await state(f), { E: 90000, N: 90000, P: 0, R: 0 });
  await f.revalue(100000);
  await measured('AL11.permitted-bank-reopen', () =>
    bank(f.admin, 'batch.reopenReconciliation', {
      id: batch.id,
      version: 4,
      itemId: item.id,
      itemVersion: 2,
      occurredOn: singaporeToday(),
      reason: 'Synthetic erroneous bank entry',
      evidenceReference: 'Synthetic correction review',
      idempotencyKey: randomUUID(),
    })
  );
  assertSettlement(await state(f), {
    E: 100000,
    N: 0,
    P: 100000,
    R: 0,
    B: 90000,
  });
  await bank(f.admin, 'batch.reconcileItem', {
    ...reconcile,
    version: 5,
    itemVersion: 3,
    idempotencyKey: randomUUID(),
  });
  assertSettlement(await state(f), { E: 100000, N: 90000, P: 10000, R: 0 });
});

test('AL12 bank candidates and one batch with sibling adjustment payables use each real obligation and one lineage transition', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const a = await f.revalue(120000),
    b = await f.revalue(130000);
  assert.ok(a.detail.payablePayroll && b.detail.payablePayroll);
  const setup = await bankSetup(f);
  const candidates = await getBankExports(f.admin);
  assert.equal(
    candidates.eligiblePayrolls.find((p) => p.id === f.original.id)
      ?.payableCents,
    0
  );
  assert.equal(
    candidates.eligiblePayrolls.find(
      (p) => p.id === a.detail.payablePayroll!.id
    )?.payableCents,
    20000
  );
  assert.equal(
    candidates.eligiblePayrolls.find(
      (p) => p.id === b.detail.payablePayroll!.id
    )?.payableCents,
    10000
  );
  const batch = await bank(f.admin, 'batch.create', {
    profileId: setup.profile.id,
    payrollIds: [a.detail.payablePayroll.id, b.detail.payablePayroll.id],
    paymentDate: singaporeToday(),
    reference: 'SYNTHETIC-SIBLINGS',
    idempotencyKey: randomUUID(),
  });
  const items: Array<typeof hrPayrollPaymentItem.$inferSelect> = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  assert.deepEqual(
    items.map((i) => i.amountCents).sort((a, b) => a - b),
    [10000, 20000]
  );
  assertSettlement(await state(f), {
    E: 130000,
    N: 100000,
    P: 30000,
    R: 0,
    B: 30000,
  });
  await bank(f.admin, 'batch.cancel', {
    id: batch.id,
    version: 1,
    reason: 'Synthetic sibling release',
    idempotencyKey: randomUUID(),
  });
  assertSettlement(await state(f), { E: 130000, N: 100000, P: 30000, R: 0 });
});

test('AL13 actual return reversal cannot invalidate an existing bank instruction; normal release permits the smaller payable', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const lower = await f.revalue(90000),
    refund = await f.refund(lower.detail.id, 10000),
    upper = await f.revalue(120000);
  assert.ok(upper.detail.payablePayroll);
  const setup = await bankSetup(f),
    batch = await setup.reserve(upper.detail.payablePayroll.id);
  assertSettlement(await state(f), {
    E: 120000,
    N: 90000,
    P: 30000,
    R: 0,
    B: 30000,
  });
  const body = {
    id: refund.result.id,
    version: 1,
    lineageVersion: (await state(f)).version!,
    occurredOn: singaporeToday(),
    reason: 'Synthetic return reversal',
    idempotencyKey: randomUUID(),
  };
  await rejectedWithoutFacts(f, () =>
    f.adjustment(f.admin, 'cashReturn.reverse', body)
  );
  await bank(f.admin, 'batch.cancel', {
    id: batch.id,
    version: 1,
    reason: 'Synthetic bank release before correction',
    idempotencyKey: randomUUID(),
  });
  await f.adjustment(f.admin, 'cashReturn.reverse', {
    ...body,
    lineageVersion: (await state(f)).version!,
    idempotencyKey: randomUUID(),
  });
  assertSettlement(await state(f), { E: 120000, N: 100000, P: 20000, R: 0 });
  const next = await setup.reserve(upper.detail.payablePayroll.id);
  const [item] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, next.id));
  assert.equal(item!.amountCents, 20000);
});

test('AL14 a final event insert failure rolls back adoption, valuation heads, payable, receipt and original cash facts', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const draft = await f.draft(120000);
  const execute = (statement: string) =>
    d1
      ? (globalThis as any).__CF_ENV__.DB.prepare(statement).run()
      : db().$client.execute(statement);
  await execute(
    "CREATE TRIGGER root_m3b2_fail_tail BEFORE INSERT ON hr_payroll_obligation_event BEGIN SELECT RAISE(ABORT,'synthetic root tail failure'); END"
  );
  try {
    await rejectedWithoutFacts(f, () => f.approve(draft.row.id));
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayrollLineage)
          .where(eq(hrPayrollLineage.originalPayrollId, f.original.id))
      ).length,
      0
    );
  } finally {
    await execute('DROP TRIGGER root_m3b2_fail_tail');
  }
  await f.approve(draft.row.id);
  assertSettlement(await state(f), { E: 120000, N: 100000, P: 20000, R: 0 });
});

test('AL15 first adoption rejects a payroll counter that has no matching actual payment evidence', async () => {
  const f = await adjustmentRootFixture();
  const draft = await f.draft(90000);
  // Simulate an imported/corrupt legacy counter, never manufacture a cash fact.
  await db()
    .update(hrPayroll)
    .set({ paidCents: 10000 })
    .where(eq(hrPayroll.id, f.original.id));
  await rejectedWithoutFacts(f, () => f.approve(draft.row.id));
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollLineage)
        .where(eq(hrPayrollLineage.originalPayrollId, f.original.id))
    ).length,
    0
  );
});

test('AL16 two originals for the same employee retain separate recovery and payable obligations', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const recovery = await f.revalue(90000);
  const nextIntent = {
    ...f.intent,
    window: {
      ...f.intent.window,
      startOn: '2030-10-01',
      endOn: '2030-10-31',
      postingMonth: '2030-11',
      scheduledPayOn: '2030-11-20',
    },
  };
  const preview = (await f.windows(f.admin, 'preview', {
    intent: nextIntent,
  })) as PayrollWindowsPreview;
  assert.equal(preview.status, 'ready');
  const next = (await f.windows(f.admin, 'draft.create', {
    intent: nextIntent,
    expectedSourceFingerprint: preview.sourceFingerprint,
    expectedIntentFingerprint: preview.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  const detail = (await f.windowsGet(f.admin, {
    view: 'payroll',
    scope: 'management',
    id: next.id,
    settlementRepresentation: 'adjustments_v3',
  })) as PayrollWindowsDetail;
  await f.windows(f.contexts.finance!, 'approve', {
    id: next.id,
    version: detail.version,
    calculationId: detail.calculationId,
    expectedSourceFingerprint: detail.sourceFingerprint,
    reason: 'Independent second original approval',
    idempotencyKey: randomUUID(),
  });
  const lines = (await f.adjustmentGet(f.admin, {
    view: 'originalLines',
    id: next.id,
    page: 1,
    pageSize: 50,
  })) as PayrollSettlementPage<PayrollAdjustmentLine>;
  assert.equal(lines.total, 1);
  const line = lines.items[0]!;
  assert.ok(line.rate);
  const intent = {
    kind: 'revaluation' as const,
    originalPayrollId: next.id,
    postingMonth: '2030-11',
    scheduledPayOn: '2030-11-21',
    rateChanges: [
      {
        originalLineId: line.originalLineId,
        effectiveFrom: '2030-10-01',
        effectiveUntil: '2030-10-31',
        rate: { ...line.rate, minorUnits: 110000 },
        employeeExplanation: 'Second independent original rate',
      },
    ],
    employeeNote: 'Second original only',
    managementReason: 'No cross-original netting',
  };
  const revaluation = (await f.adjustment(f.admin, 'preview', {
    intent,
  })) as PayrollAdjustmentPreview;
  assert.equal(revaluation.status, 'ready');
  const draft = (await f.adjustment(f.admin, 'draft.create', {
    intent,
    expectedSourceFingerprint: revaluation.sourceFingerprint,
    expectedIntentFingerprint: revaluation.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollAdjustmentMutationResult;
  const approved = await f.approve(draft.id);
  assert.ok(approved.detail.payablePayroll);
  assertSettlement(await state(f), { E: 90000, N: 100000, P: 0, R: 10000 });
  assertSettlement(approved.detail.currentSettlement, {
    E: 110000,
    N: 0,
    P: 110000,
    R: 0,
  });
  await f.pay(100000, next.id);
  await f.pay(10000, approved.detail.payablePayroll.id);
  assertSettlement((await f.adjustmentDetail(draft.id)).currentSettlement, {
    E: 110000,
    N: 110000,
    P: 0,
    R: 0,
  });
  assertSettlement(await state(f), { E: 90000, N: 100000, P: 0, R: 10000 });
  await f.refund(recovery.detail.id, 10000);
  assertSettlement(await state(f), { E: 90000, N: 90000, P: 0, R: 0 });
  assertSettlement((await f.adjustmentDetail(draft.id)).currentSettlement, {
    E: 110000,
    N: 110000,
    P: 0,
    R: 0,
  });
});
