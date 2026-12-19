import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import type {
  PayrollAdjustmentDetail,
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
import { adjustmentRootFixture } from './helpers/hr-payroll-adjustment-root-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

// Independent reviewer-owned database: never opens the candidate service database.
const directory = await mkdtemp(
  join(tmpdir(), 'workpass-adjustment-read-review-')
);
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-adjustment-read-review-only',
  CONFIG_ENCRYPTION_KEY: 'synthetic-adjustment-read-review-bank-key',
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
const d1 = process.env.HR_PAYROLL_ADJUSTMENT_READ_REVIEW_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
console.log('AR provider', d1 ? 'actual-local-workerd-d1' : 'sqlite');
const { db } = await import('../src/core/db');
const {
  hrPayrollObligation,
  hrPayrollCashReturn,
  hrPayrollLineage,
  hrPayrollObligationEvent,
} = await import('../src/config/db/hr-payroll-adjustment-schema');
const { hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { HrError, singaporeToday } = await import('../src/modules/hr/core');
const { getOperations } = await import('../src/modules/hr/operations');
const { getBankExports } = await import('../src/modules/hr/bank-export');
const { readPayroll } =
  await import('../src/modules/hr/payroll-settlement/read-payrolls');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});

test('AR01 original payroll with missing obligation cannot resurrect frozen-net money in operations or bank candidates', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(60000);
  await f.revalue(50000);
  const before = (await f.originalState()).currentSettlement;
  assert.equal(before.payableCents, 0);
  assert.equal(before.recoverableCents, 10000);
  await db()
    .delete(hrPayrollObligation)
    .where(eq(hrPayrollObligation.payrollId, f.original.id));
  const observed: Array<{ path: string; rejected: boolean; amount?: number }> =
    [];
  try {
    const operations = await getOperations(f.admin, {
      finance: true,
      payrollRepresentation: 'windows_v2',
      settlementRepresentation: 'adjustments_v3',
    });
    observed.push({
      path: 'operations',
      rejected: false,
      amount:
        operations.payrolls.find((p: { id: string }) => p.id === f.original.id)
          ?.unpaidCents ?? undefined,
    });
  } catch (error) {
    assert.ok(
      error instanceof HrError &&
        error.status === 409 &&
        /cannot be verified/.test(error.message),
      'Only frozen-valuation 409 counts as fail-closed'
    );
    observed.push({ path: 'operations', rejected: true });
  }
  try {
    const bank = await getBankExports(f.admin);
    observed.push({
      path: 'bank',
      rejected: false,
      amount: bank.eligiblePayrolls.find(
        (p: { id: string }) => p.id === f.original.id
      )?.payableCents,
    });
  } catch (error) {
    assert.ok(
      error instanceof HrError &&
        error.status === 409 &&
        /cannot be verified/.test(error.message),
      'Only frozen-valuation 409 counts as fail-closed'
    );
    observed.push({ path: 'bank', rejected: true });
  }
  console.log('AR01 observed', JSON.stringify(observed));
  await assert.rejects(() => f.originalDetail(), /cannot be verified|changed/);
  await assert.rejects(() => f.pay(1), /cannot be verified|changed/);
  assert.deepEqual(observed, [
    { path: 'operations', rejected: true },
    { path: 'bank', rejected: true },
  ]);
});

test('AR03 cash-return reversal rejects a same-person cross-lineage case link without changing either chain', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const a = await f.revalue(90000);
  const returnA = await f.refund(a.detail.id, 5000);
  const secondIntent = {
    ...f.intent,
    window: { ...f.intent.window, startOn: '2030-08-01', endOn: '2030-08-31' },
  };
  const wp = (await f.windows(f.admin, 'preview', {
    intent: secondIntent,
  })) as PayrollWindowsPreview;
  const wd = (await f.windows(f.admin, 'draft.create', {
    intent: secondIntent,
    expectedSourceFingerprint: wp.sourceFingerprint,
    expectedIntentFingerprint: wp.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  const payroll = (await f.windowsGet(f.admin, {
    view: 'payroll',
    scope: 'management',
    id: wd.id,
    settlementRepresentation: 'adjustments_v3',
  })) as PayrollWindowsDetail;
  await f.windows(f.contexts.finance!, 'approve', {
    id: payroll.id,
    version: payroll.version,
    calculationId: payroll.calculationId!,
    expectedSourceFingerprint: payroll.sourceFingerprint!,
    reason: 'Independent second original',
    idempotencyKey: randomUUID(),
  });
  await f.pay(100000, payroll.id);
  const lines = (await f.adjustmentGet(f.admin, {
    view: 'originalLines',
    id: payroll.id,
    pageSize: 50,
  })) as PayrollSettlementPage<PayrollAdjustmentLine>;
  const intent = {
    ...(await f.newIntent(80000)),
    originalPayrollId: payroll.id,
    rateChanges: lines.items
      .filter((l) => l.category === 'monthly_salary')
      .map((l) => ({
        originalLineId: l.originalLineId,
        effectiveFrom: '2030-08-01',
        effectiveUntil: '2030-08-31',
        rate: { ...l.rate!, minorUnits: 80000 },
        employeeExplanation: 'Independent second original',
      })),
  };
  const preview = (await f.adjustment(f.admin, 'preview', {
    intent,
  })) as PayrollAdjustmentPreview;
  const b = (await f.adjustment(f.admin, 'draft.create', {
    intent,
    expectedSourceFingerprint: preview.sourceFingerprint,
    expectedIntentFingerprint: preview.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollAdjustmentMutationResult;
  await f.approve(b.id);
  await f.refund(b.id, 10000);
  // Both FKs remain valid and refer to the same company/person, but the original
  // cash row's lineage and referenced case no longer agree. No candidate is used.
  await db()
    .update(hrPayrollCashReturn)
    .set({ caseId: b.id })
    .where(eq(hrPayrollCashReturn.id, returnA.result.id));
  const snapshot = async () => {
    const result = [];
    for (const table of [
      hrPayrollCashReturn,
      hrPayrollLineage,
      hrPayrollObligation,
      hrPayrollObligationEvent,
      hrOperationReceipt,
    ])
      result.push(
        await db()
          .select()
          .from(table)
          .where(eq(table.companyId, f.company.id))
          .orderBy(table.id)
      );
    return result;
  };
  const before = await snapshot();
  const currentB = await f.adjustmentDetail(b.id);
  let rejected = false;
  try {
    await f.adjustment(f.admin, 'cashReturn.reverse', {
      id: returnA.result.id,
      version: 1,
      lineageVersion: currentB.currentSettlement.version!,
      occurredOn: singaporeToday(),
      reason: 'Cross-lineage association must fail',
      idempotencyKey: randomUUID(),
    });
  } catch (error) {
    assert.ok(
      error instanceof HrError && error.status === 409,
      'Only domain rejection counts'
    );
    rejected = true;
  }
  const after = await snapshot();
  console.log(
    'AR03 observed',
    JSON.stringify({
      rejected,
      businessFactsChanged: JSON.stringify(before) !== JSON.stringify(after),
    })
  );
  assert.equal(
    rejected,
    true,
    'A return must belong to the selected approved case lineage'
  );
  assert.deepEqual(after, before);
});

test('AR02 employee as-of financial read rejects concurrent withdrawal of a referenced publication', async () => {
  const { publishFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const lower = await f.revalue(90000);
  await f.adjustment(f.admin, 'publication.publish', {
    id: lower.detail.id,
    version: lower.detail.version,
    calculationId: lower.detail.calculationId,
    idempotencyKey: randomUUID(),
  });
  const published = await f.adjustmentDetail(lower.detail.id);
  const original = (await f.windowsGet(f.contexts.worker!, {
    view: 'payroll',
    scope: 'mine',
    id: f.original.id,
    settlementRepresentation: 'published_financial_v4',
  })) as PayrollWindowsDetail;
  await publishFinancialSnapshot(f.admin, {
    id: f.original.id,
    publicationId: original.publication!.id,
    reason: 'Synthetic disclosure',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  });
  const client = db().$client,
    originalExecute = client.execute;
  let withdrawn = false;
  client.execute = async function (statement: unknown) {
    const result = await originalExecute.call(this, statement);
    const sql =
      typeof statement === 'string'
        ? statement
        : ((statement as { sql?: string }).sql ?? '');
    if (
      !withdrawn &&
      sql.includes('hr_payroll_adjustment_publication') &&
      sql.toLowerCase().startsWith('select')
    ) {
      withdrawn = true;
      await f.adjustment(f.admin, 'publication.withdraw', {
        id: published.publication!.id,
        version: published.publication!.version,
        reason: 'Controlled concurrent withdrawal',
        idempotencyKey: randomUUID(),
      });
    }
    return result;
  };
  try {
    await assert.rejects(() =>
      f.windowsGet(f.contexts.worker!, {
        view: 'payroll',
        scope: 'mine',
        id: f.original.id,
        settlementRepresentation: 'published_financial_v4',
      })
    );
  } finally {
    client.execute = originalExecute;
  }
  assert.equal(withdrawn, true);
  const after = (await f.windowsGet(f.contexts.worker!, {
    view: 'payroll',
    scope: 'mine',
    id: f.original.id,
    settlementRepresentation: 'published_financial_v4',
  })) as PayrollWindowsDetail;
  assert.equal(after.publishedFinancialSnapshot, null);
  assert.equal(after.currentPayment.status, 'unavailable');
});

test('AR04 original settlement read does not retain money after withdrawal at its final authorization read', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const lower = await f.revalue(90000);
  await f.adjustment(f.admin, 'publication.publish', {
    id: lower.detail.id,
    version: lower.detail.version,
    calculationId: lower.detail.calculationId,
    idempotencyKey: randomUUID(),
  });
  const published = await f.adjustmentDetail(lower.detail.id);
  assert.ok(published.publication);
  const client = db().$client,
    originalExecute = client.execute;
  let visiblePayrollReads = 0,
    withdrawn = false;
  client.execute = async function (statement: unknown) {
    const result = await originalExecute.call(this, statement);
    const sql =
      typeof statement === 'string'
        ? statement
        : ((statement as { sql?: string }).sql ?? '');
    // Match requirePayrollRead's own visible-record SELECT, not the compound
    // count used by canDiscloseSettlement. The second match is the final read.
    if (
      !withdrawn &&
      !/count\(/i.test(sql) &&
      sql.includes('hr_payroll_publication') &&
      sql.includes('adjustment_case_id')
    ) {
      visiblePayrollReads++;
      if (visiblePayrollReads === 2) {
        withdrawn = true;
        await f.adjustment(f.admin, 'publication.withdraw', {
          id: published.publication!.id,
          version: published.publication!.version,
          reason: 'Controlled final-auth withdrawal in isolated review',
          idempotencyKey: randomUUID(),
        });
      }
    }
    return result;
  };
  let value;
  try {
    value = await readPayroll(
      f.contexts.worker!,
      {
        view: 'payroll',
        scope: 'mine',
        id: f.original.id,
        settlementRepresentation: 'published_financial_v4',
      },
      true
    );
  } finally {
    client.execute = originalExecute;
  }
  assert.equal(
    withdrawn,
    true,
    `Final authorization interleaving must fire; count=${visiblePayrollReads}`
  );
  assert.equal(
    (await f.adjustmentDetail(lower.detail.id)).publication?.status,
    'withdrawn'
  );
  console.log(
    'AR04 observed',
    JSON.stringify({
      withdrawn,
      currentPayment: value.currentPayment.status,
      outstandingCents: value.currentPayment.outstandingCents,
    })
  );
  assert.equal(value.currentPayment.status, 'unavailable');
  for (const key of [
    'paidCents',
    'outstandingCents',
    'availableToPayCents',
    'bankReservedCents',
  ] as const)
    assert.equal(value.currentPayment[key], null);
});
