import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  PayrollSettlementDetail,
  PayrollSettlementIntent,
  PayrollSettlementLine,
  PayrollSettlementMutationResult,
  PayrollSettlementPage,
  PayrollSettlementPreview,
} from '../src/config/hr/payroll-settlement';
import { measureD1 } from './helpers/d1-metrics';
import { checkerFor } from './helpers/hr-independent-checker';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import {
  adjustmentDefinition,
  allowanceDefinition,
  quantityFixture,
  richQuantityDay,
} from './helpers/hr-work-quantities-fixture';

const directory = await mkdtemp(join(tmpdir(), 'workpass-payroll-settlement-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-payroll-settlement-test',
  CONFIG_ENCRYPTION_KEY: 'synthetic-payroll-bank-test-key-not-production',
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
const d1 = process.env.HR_PAYROLL_SETTLEMENT_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(directory, process.env.DATABASE_URL!)
    : undefined;
const meter = d1 ? measureD1((globalThis as any).__CF_ENV__.DB) : undefined;
if (meter) (globalThis as any).__CF_ENV__.DB = meter.binding;
const { envConfigs } = await import('../src/config');
assert.equal(envConfigs.database_url, process.env.DATABASE_URL);
assert.equal(envConfigs.database_provider, d1 ? 'd1' : 'sqlite');
const { db } = await import('../src/core/db'),
  { hrPayroll, hrAllocation, hrOperationReceipt, hrPayment } =
    await import('../src/config/db/hr-operations-schema'),
  {
    hrPayrollSourceClaim,
    hrPayrollCalculation,
    hrPayrollAcknowledgement,
    hrPayrollPublication,
  } = await import('../src/config/db/hr-payroll-settlement-schema'),
  { getPayrollSettlement: get, payrollSettlementCommand: command } =
    await import('../src/modules/hr/payroll-settlement');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function fixture() {
  const f = await quantityFixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic payroll employer',
    startOn: '2030-03-01',
    endOn: '2030-03-31',
    status: 'ended',
  });
  const policy = (await command(f.admin, 'policy.save', {
    personId: f.person.id,
    definition: monthlyPayrollPolicy(),
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await command(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  return f;
}
async function addCurrentEmployment(f: Fixture) {
  const { singaporeToday } = await import('../src/modules/hr/core');
  const today = singaporeToday();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic current employer',
    startOn: today,
    endOn: today,
    status: 'ended',
  });
}
function intent(f: Fixture): PayrollSettlementIntent {
  return {
    personId: f.person.id,
    period: '2030-03',
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    absenceDays: [],
    manualLines: [],
    employeeNote: 'Synthetic employee note',
    managementNote: 'Synthetic private management note',
  };
}
async function preview(
  f: Fixture,
  v = intent(f),
  payrollId?: string,
  expectedVersion?: number
) {
  return command(f.admin, 'preview', {
    intent: v,
    ...(payrollId ? { payrollId, expectedVersion } : {}),
  }) as Promise<PayrollSettlementPreview>;
}
async function draft(f: Fixture, v = intent(f)) {
  const p = await preview(f, v);
  assert.equal(p.status, 'ready', JSON.stringify(p.issues));
  return command(f.admin, 'draft.create', {
    intent: v,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  }) as Promise<PayrollSettlementMutationResult>;
}
async function detail(
  f: Fixture,
  id: string,
  ctx = f.admin,
  scope = 'management'
) {
  return get(ctx, {
    view: 'payroll',
    id,
    scope,
    ...(scope === 'mine'
      ? { settlementRepresentation: 'published_financial_v4' }
      : {}),
  }) as Promise<PayrollSettlementDetail>;
}
async function approve(f: Fixture, row: PayrollSettlementMutationResult) {
  const d = await detail(f, row.id);
  return command(f.contexts.finance!, 'approve', {
    id: row.id,
    version: d.version,
    calculationId: d.calculationId,
    expectedSourceFingerprint: d.sourceFingerprint,
    reason: 'Synthetic independent review',
    idempotencyKey: randomUUID(),
  }) as Promise<PayrollSettlementMutationResult>;
}
async function publish(
  f: Fixture,
  row: PayrollSettlementMutationResult,
  latest: string | null = null
) {
  const d = await detail(f, row.id);
  return command(f.admin, 'publication.publish', {
    id: d.id,
    version: d.version,
    calculationId: d.calculationId,
    expectedLatestPublicationId: latest,
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  }) as Promise<PayrollSettlementMutationResult>;
}

test('independent modern approval guards post-preview payment evidence', async () => {
  for (const scenario of [
    'valid',
    'cash_changed_after_refresh',
    'cash_changed_inside_batch',
    'future_inside_batch',
  ] as const) {
    const f = await fixture(),
      row = await draft(f);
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
      reason: 'Independent',
      idempotencyKey: randomUUID(),
    });
    await f.operationsCommand(f.admin, 'advance.disburse', {
      id: advance.id,
      version: 2,
      occurredOn: '2020-03-01',
      method: 'cash',
      reference: '',
      idempotencyKey: randomUUID(),
    });
    await f.operationsCommand(f.admin, 'payroll.allocate', {
      payrollId: row.id,
      advanceId: advance.id,
      amountCents: 10000,
      version: 1,
      advanceVersion: 3,
      idempotencyKey: randomUUID(),
    });
    const stale = await detail(f, row.id),
      p = await preview(f, intent(f), row.id, stale.version);
    await command(f.admin, 'draft.refresh', {
      id: row.id,
      version: stale.version,
      intent: intent(f),
      expectedSourceFingerprint: p.sourceFingerprint,
      expectedIntentFingerprint: p.intentFingerprint,
      idempotencyKey: randomUUID(),
    });
    const [payment] = await db()
      .select()
      .from(hrPayment)
      .where(
        and(
          eq(hrPayment.advanceId, advance.id),
          eq(hrPayment.kind, 'advance_disbursement')
        )
      );
    const { hrAdvance } = await import('../src/config/db/hr-operations-schema');
    if (scenario === 'cash_changed_after_refresh')
      await db()
        .update(hrPayment)
        .set({ amountCents: 9999 })
        .where(eq(hrPayment.id, payment.id));
    if (
      scenario === 'cash_changed_inside_batch' ||
      scenario === 'future_inside_batch'
    ) {
      const q = db(),
        original = q.batch;
      let injected = false;
      q.batch = async function (...args: any[]) {
        q.batch = original;
        injected = true;
        if (scenario === 'future_inside_batch') {
          await q
            .update(hrAdvance)
            .set({ disbursedOn: '2099-01-01' })
            .where(eq(hrAdvance.id, advance.id));
          await q
            .update(hrPayment)
            .set({ paidOn: '2099-01-01' })
            .where(eq(hrPayment.id, payment.id));
        } else
          await q
            .update(hrPayment)
            .set({ amountCents: 9999 })
            .where(eq(hrPayment.id, payment.id));
        return original.apply(this, args);
      };
      try {
        await assert.rejects(() => approve(f, row));
      } finally {
        q.batch = original;
      }
      assert.ok(injected);
    } else if (scenario === 'cash_changed_after_refresh')
      await assert.rejects(() => approve(f, row));
    else await approve(f, row);
    const [payroll] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, row.id));
    const [alloc] = await db()
      .select()
      .from(hrAllocation)
      .where(eq(hrAllocation.payrollId, row.id));
    assert.equal(payroll.status, scenario === 'valid' ? 'approved' : 'draft');
    assert.equal(alloc.status, scenario === 'valid' ? 'settled' : 'reserved');
    console.log('PASS modern', scenario);
  }
});
