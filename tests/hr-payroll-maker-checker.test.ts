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
  PayrollAdjustmentPreview,
} from '../src/config/hr/payroll-adjustments';
import type {
  PayrollSettlementDetail,
  PayrollSettlementIntent,
  PayrollSettlementMutationResult,
  PayrollSettlementPreview,
} from '../src/config/hr/payroll-settlement';
import { adjustmentRootFixture } from './helpers/hr-payroll-adjustment-root-fixture';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { quantityFixture } from './helpers/hr-work-quantities-fixture';

const directory = await mkdtemp(join(tmpdir(), 'workpass-maker-checker-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-payroll-maker-checker-test',
  CONFIG_ENCRYPTION_KEY: 'synthetic-payroll-maker-checker-bank-key',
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
const { db } = await import('../src/core/db'),
  { user } = await import('../src/config/db/schema'),
  { hrPayroll } = await import('../src/config/db/hr-operations-schema'),
  { hrPayrollAdjustment } =
    await import('../src/config/db/hr-payroll-adjustment-schema'),
  { getContext } = await import('../src/modules/hr/core'),
  { getPayrollSettlement: get, payrollSettlementCommand: command } =
    await import('../src/modules/hr/payroll-settlement');
after(async () => {
  await cleanupHrTest(directory, db());
});

/** A second, independent finance reviewer in the fixture company. */
async function secondFinance(
  f: Pick<
    Awaited<ReturnType<typeof quantityFixture>>,
    'admin' | 'company' | 'coreCommand'
  >
) {
  const id = randomUUID();
  await db()
    .insert(user)
    .values({
      id,
      name: 'Synthetic second finance user',
      email: `${id}@quantity-test.example`,
    });
  await f.coreCommand(f.admin, 'member.save', {
    email: `${id}@quantity-test.example`,
    role: 'finance',
    personId: null,
  });
  return getContext(id, f.company.id);
}

test('MC01 a finance user who refreshes another maker draft cannot approve their own payroll calculation', async () => {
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
  const base: PayrollSettlementIntent = {
    personId: f.person.id,
    period: '2030-03',
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    absenceDays: [],
    manualLines: [],
    employeeNote: 'Synthetic employee note',
    managementNote: 'Synthetic private management note',
  };
  const p = (await command(f.admin, 'preview', {
    intent: base,
  })) as PayrollSettlementPreview;
  assert.equal(p.status, 'ready', JSON.stringify(p.issues));
  const row = (await command(f.admin, 'draft.create', {
    intent: base,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;

  // Finance (payroll.write + payroll.approve) rewrites the figures.
  const finance = f.contexts.finance!;
  const changed: PayrollSettlementIntent = {
    ...base,
    manualLines: [
      {
        key: 'finance-bonus',
        kind: 'bonus',
        label: 'Finance-entered bonus',
        amountCents: 5_000_000,
        employeeExplanation: 'Synthetic bonus',
        managementReason: 'Entered by the refreshing finance user',
      },
    ],
  };
  const before = (await get(finance, {
    view: 'payroll',
    id: row.id,
    scope: 'management',
  })) as PayrollSettlementDetail;
  const rp = (await command(finance, 'preview', {
    intent: changed,
    payrollId: row.id,
    expectedVersion: before.version,
  })) as PayrollSettlementPreview;
  assert.equal(rp.status, 'ready', JSON.stringify(rp.issues));
  await command(finance, 'draft.refresh', {
    id: row.id,
    version: before.version,
    intent: changed,
    expectedSourceFingerprint: rp.sourceFingerprint,
    expectedIntentFingerprint: rp.intentFingerprint,
    idempotencyKey: randomUUID(),
  });
  const d = (await get(finance, {
    view: 'payroll',
    id: row.id,
    scope: 'management',
  })) as PayrollSettlementDetail;
  assert.equal(d.canApprove, false, 'Calculation author must not see Approve');
  await assert.rejects(
    () =>
      command(finance, 'approve', {
        id: d.id,
        version: d.version,
        calculationId: d.calculationId,
        expectedSourceFingerprint: d.sourceFingerprint,
        reason: 'Self review of own calculation',
        idempotencyKey: randomUUID(),
      }),
    /calculation cannot approve/
  );
  const [stored] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, row.id));
  assert.equal(stored!.status, 'draft');
  assert.equal(stored!.reviewedBy, null);

  // An independent reviewer (neither draft creator nor calculation author) can.
  const reviewer = await secondFinance(f);
  const r = (await get(reviewer, {
    view: 'payroll',
    id: row.id,
    scope: 'management',
  })) as PayrollSettlementDetail;
  assert.equal(r.canApprove, true);
  await command(reviewer, 'approve', {
    id: r.id,
    version: r.version,
    calculationId: r.calculationId,
    expectedSourceFingerprint: r.sourceFingerprint,
    reason: 'Independent review',
    idempotencyKey: randomUUID(),
  });
  const [approved] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, row.id));
  assert.equal(approved!.status, 'approved');
});

test('MC02 a finance user who refreshes another maker adjustment cannot approve their own adjustment calculation', async () => {
  const f = await adjustmentRootFixture();
  const { row } = await f.draft(90_000);
  const finance = f.contexts.finance!;
  const intent = await f.newIntent(120_000);
  const before = await f.adjustmentDetail(row.id);
  const preview = (await f.adjustment(finance, 'preview', {
    intent,
  })) as PayrollAdjustmentPreview;
  assert.equal(preview.status, 'ready', JSON.stringify(preview.blockerCodes));
  await f.adjustment(finance, 'draft.refresh', {
    id: row.id,
    version: before.version,
    intent,
    expectedSourceFingerprint: preview.sourceFingerprint,
    expectedIntentFingerprint: preview.intentFingerprint,
    idempotencyKey: randomUUID(),
  });
  const d = (await f.adjustmentGet(finance, {
    view: 'case',
    scope: 'management',
    id: row.id,
  })) as PayrollAdjustmentDetail;
  assert.equal(d.canApprove, false, 'Calculation author must not see Approve');
  await assert.rejects(
    () =>
      f.adjustment(finance, 'approve', {
        id: row.id,
        version: d.version,
        calculationId: d.calculationId,
        expectedSourceFingerprint: d.sourceFingerprint,
        reason: 'Self review of own calculation',
        idempotencyKey: randomUUID(),
      }),
    /calculation cannot approve/
  );
  const [stored] = await db()
    .select()
    .from(hrPayrollAdjustment)
    .where(eq(hrPayrollAdjustment.id, row.id));
  assert.equal(stored!.status, 'draft');

  const reviewer = await secondFinance(f);
  const r = (await f.adjustmentGet(reviewer, {
    view: 'case',
    scope: 'management',
    id: row.id,
  })) as PayrollAdjustmentDetail;
  assert.equal(r.canApprove, true);
  await f.adjustment(reviewer, 'approve', {
    id: row.id,
    version: r.version,
    calculationId: r.calculationId,
    expectedSourceFingerprint: r.sourceFingerprint,
    reason: 'Independent review',
    idempotencyKey: randomUUID(),
  });
  const [approved] = await db()
    .select()
    .from(hrPayrollAdjustment)
    .where(eq(hrPayrollAdjustment.id, row.id));
  assert.equal(approved!.status, 'approved');
});
