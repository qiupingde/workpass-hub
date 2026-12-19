import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type { PayrollSettlementMutationResult } from '../src/config/hr/payroll-settlement';
import type {
  PayrollWindowsDetail,
  PayrollWindowsIntent,
  PayrollWindowsPreview,
} from '../src/config/hr/payroll-windows';
import type {
  WorkQuantityMutationResult,
  WorkQuantityPreview,
  WorkQuantityStatement,
} from '../src/config/hr/work-quantities';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import {
  adjustmentDefinition,
  allowanceDefinition,
  quantityFixture,
  richQuantityDay,
} from './helpers/hr-work-quantities-fixture';

const directory = await mkdtemp(join(tmpdir(), 'workpass-quantity-payroll-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-quantity-payroll-test',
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
const d1 = process.env.HR_QUANTITY_PAYROLL_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { envConfigs } = await import('../src/config');
assert.equal(envConfigs.database_url, process.env.DATABASE_URL);
assert.equal(envConfigs.database_provider, d1 ? 'd1' : 'sqlite');
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { hrPayroll, hrTimesheet } =
  await import('../src/config/db/hr-operations-schema');
const { hrPayrollSourceClaim } =
  await import('../src/config/db/hr-payroll-settlement-schema');
const { hrWorkQuantityStatement: statements, hrWorkQuantityClaim: claims } =
  await import('../src/config/db/hr-work-quantity-schema');
const { prepareQuantityPayrollProtection } =
  await import('../src/modules/hr/work-quantities/payroll-protection');
const { payrollSettlementCommand: oldCommand } =
  await import('../src/modules/hr/payroll-settlement');
const { payrollWindowsCommand, getPayrollWindows } =
  await import('../src/modules/hr/payroll-windows');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
type Fixture = Awaited<ReturnType<typeof quantityFixture>>;
const asResult = (r: unknown) => r as WorkQuantityMutationResult;
const detail = (f: Fixture, id: string) =>
  f.get(f.admin, { view: 'statement', id }) as Promise<WorkQuantityStatement>;
const preview = (
  f: Fixture,
  startOn: string,
  endOn = startOn,
  mode?: 'all' | 'allowance_only'
) =>
  f.command(f.admin, 'preview', {
    personId: f.person.id,
    startOn,
    endOn,
    ...(mode ? { mode } : {}),
  }) as Promise<WorkQuantityPreview>;
const create = (f: Fixture, p: WorkQuantityPreview) =>
  f
    .command(f.admin, 'statement.create', {
      personId: f.person.id,
      ...p.period,
      ...(p.mode ? { mode: p.mode } : {}),
      expectedFingerprint: p.sourceFingerprint,
      idempotencyKey: randomUUID(),
    })
    .then(asResult);
async function payrollPolicy(
  f: Fixture,
  basis: 'canonical' | 'rich_counted' | 'confirmed_adjusted' = 'canonical'
) {
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic monthly employer',
    startOn: '2026-01-01',
    endOn: '2030-12-31',
    status: 'ended',
  });
  const definition = monthlyPayrollPolicy();
  definition.effectiveFrom = '2026-01-01';
  definition.timeBasis = basis;
  if (basis !== 'canonical') definition.premiumRates[0].bucket = 'late_ot';
  const p = (await oldCommand(f.admin, 'policy.save', {
    personId: f.person.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await oldCommand(f.admin, 'policy.publish', {
    id: p.id,
    version: p.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
}
async function approve(
  f: Fixture,
  startOn: string,
  endOn: string,
  quantityStatementIds: string[] = []
) {
  const intent: PayrollWindowsIntent = {
    personId: f.person.id,
    window: {
      kind: 'regular',
      startOn,
      endOn,
      postingMonth: endOn.slice(0, 7),
      scheduledPayOn: endOn,
      fixedAllowancePosting: 'month_end',
    },
    timeSelection: 'all_approved_in_period',
    quantityStatementIds,
    absenceDays: [],
    manualLines: [],
    employeeNote: '',
    managementNote: '',
  };
  const p = (await payrollWindowsCommand(f.admin, 'preview', {
    intent,
  })) as PayrollWindowsPreview;
  assert.equal(p.status, 'ready', JSON.stringify(p.issues));
  const row = (await payrollWindowsCommand(f.admin, 'draft.create', {
    intent,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  const d = (await getPayrollWindows(f.admin, {
    view: 'payroll',
    id: row.id,
    scope: 'management',
  })) as PayrollWindowsDetail;
  await payrollWindowsCommand(f.contexts.finance!, 'approve', {
    id: d.id,
    version: d.version,
    calculationId: d.calculationId,
    expectedSourceFingerprint: d.sourceFingerprint,
    reason: 'Independent synthetic review',
    idempotencyKey: randomUUID(),
  });
  return row;
}
function fixedDefinition() {
  const d = allowanceDefinition('2026-09-01');
  d.code = 'FIXED';
  d.name = 'Explicit monthly amount';
  d.unit = 'fixed_period';
  d.examples[0].sources.period = { startOn: '2026-09-01', endOn: '2026-09-30' };
  return d;
}
async function rowState(id: string) {
  const [r] = await db().select().from(statements).where(eq(statements.id, id));
  return {
    id: r.id,
    startOn: r.startOn,
    endOn: r.endOn,
    preview: JSON.parse(r.resultJson),
    scopes: JSON.parse(r.scopeJson),
  };
}

test('QP01 chronological first-half approval permits new later work and an allowance-only whole-month statement without releasing adjustment claims', async () => {
  const f = await quantityFixture();
  await payrollPolicy(f, 'rich_counted');
  await f.publish(adjustmentDefinition('2026-09-01'));
  await richQuantityDay(f, '2026-09-05');
  const adjusted = await f.confirm(
    await f.draft(await f.preview('2026-09-01', '2026-09-15'))
  );
  const first = await approve(f, '2026-09-01', '2026-09-15');
  const original = JSON.stringify(
    await db().select().from(hrPayroll).where(eq(hrPayroll.id, first.id))
  );
  // This evidence really is added after first-half payroll approval.
  await richQuantityDay(f, '2026-09-20');
  await f.publish(fixedDefinition());
  const combined = await preview(f, '2026-09-01', '2026-09-30');
  assert.equal(combined.adjustments.length, 2);
  const combinedDraft = await create(f, combined);
  await assert.rejects(
    f.confirm(combinedDraft),
    /already belong|payroll|freezes/
  );
  const only = await preview(f, '2026-09-01', '2026-09-30', 'allowance_only');
  assert.equal(only.status, 'ready', JSON.stringify(only.blockers));
  assert.equal(only.adjustments.length, 0);
  assert.equal(only.allowances.length, 1);
  assert.deepEqual(only.allowances[0].quantity, {
    numerator: 1,
    denominator: 1,
  });
  const d = await create(f, only);
  assert.equal((await detail(f, d.id)).canConfirm, true);
  const confirmed = await f.confirm(d);
  const cs = await db()
    .select()
    .from(claims)
    .where(and(eq(claims.statementId, confirmed.id), eq(claims.active, 1)));
  assert.ok(cs.length > 0);
  assert.ok(
    cs.every((c: { claimKey: string }) => c.claimKey.startsWith('allowance'))
  );
  assert.equal((await detail(f, adjusted.id)).canCancel, false);
  assert.equal((await detail(f, adjusted.id)).canReplace, false);
  const duplicate = await create(f, only);
  await assert.rejects(f.confirm(duplicate), /already belong/);
  const second = await approve(f, '2026-09-16', '2026-09-30', [confirmed.id]);
  assert.ok(second.id !== first.id);
  assert.equal(
    JSON.stringify(
      await db().select().from(hrPayroll).where(eq(hrPayroll.id, first.id))
    ),
    original
  );
  assert.equal((await detail(f, confirmed.id)).canCancel, false);
  assert.equal((await detail(f, confirmed.id)).canReplace, false);
  const adopted = await db()
    .select()
    .from(hrPayrollSourceClaim)
    .where(
      and(
        eq(hrPayrollSourceClaim.payrollId, second.id),
        eq(hrPayrollSourceClaim.sourceKind, 'quantity_statement')
      )
    );
  assert.ok(
    adopted.some((c: { sourceId: string }) => c.sourceId === confirmed.id)
  );
});

test('QP02 missing and explicit all retain the original fingerprint; allowance-only is bound, cannot forge all or change replacement purpose', async () => {
  const f = await quantityFixture();
  await f.time();
  await f.publish();
  const old = await preview(f, '2030-03-01'),
    all = await preview(f, '2030-03-01', '2030-03-01', 'all'),
    only = await preview(f, '2030-03-01', '2030-03-01', 'allowance_only');
  assert.equal(all.sourceFingerprint, old.sourceFingerprint);
  assert.equal(all.mode, undefined);
  assert.notEqual(only.sourceFingerprint, all.sourceFingerprint);
  await assert.rejects(
    f.command(f.admin, 'statement.create', {
      personId: f.person.id,
      ...old.period,
      mode: 'allowance_only',
      expectedFingerprint: old.sourceFingerprint,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  const row = await f.confirm(await create(f, only));
  await assert.rejects(
    f.command(f.admin, 'statement.replace', {
      ...row,
      mode: 'all',
      expectedFingerprint: all.sourceFingerprint,
      idempotencyKey: randomUUID(),
    })
  );
  const replacement = asResult(
    await f.command(f.admin, 'statement.replace', {
      ...row,
      expectedFingerprint: only.sourceFingerprint,
      idempotencyKey: randomUUID(),
    })
  );
  assert.equal(
    (await detail(f, replacement.id)).preview.mode,
    'allowance_only'
  );
  await f.confirm(replacement);
  assert.equal((await detail(f, row.id)).status, 'superseded');
});

test('QP03 active direct allowance adoption is rechecked atomically after preflight and controls read/write capabilities', async () => {
  const f = await quantityFixture();
  await payrollPolicy(f);
  await f.time();
  await f.publish();
  const row = await f.confirm(
    await create(
      f,
      await preview(f, '2030-03-01', '2030-03-01', 'allowance_only')
    )
  );
  const guard = await prepareQuantityPayrollProtection(f.admin, f.person.id, [
    await rowState(row.id),
  ]);
  await approve(f, '2030-03-01', '2030-03-15', [row.id]);
  await assert.rejects(
    atomic((q) => [
      guard,
      q
        .update(statements)
        .set({ status: 'cancelled' })
        .where(eq(statements.id, row.id)),
    ]),
    /payroll|freezes/
  );
  assert.equal((await detail(f, row.id)).status, 'confirmed');
  assert.equal((await detail(f, row.id)).canCancel, false);
  await assert.rejects(
    f.command(f.admin, 'statement.cancel', {
      ...row,
      reason: 'Attempt adopted cancellation',
      idempotencyKey: randomUUID(),
    }),
    /payroll|freezes/
  );
});

test('QP04 confirmed-adjusted time claims protect their statement even without a quantity-statement money claim', async () => {
  const f = await quantityFixture();
  await payrollPolicy(f, 'confirmed_adjusted');
  await f.publish(adjustmentDefinition('2026-09-01'));
  await richQuantityDay(f, '2026-09-05');
  const row = await f.confirm(await f.draft(await f.preview('2026-09-05')));
  const guard = await prepareQuantityPayrollProtection(f.admin, f.person.id, [
    await rowState(row.id),
  ]);
  const paid = await approve(f, '2026-09-01', '2026-09-15', [row.id]);
  const adopted = await db()
    .select()
    .from(hrPayrollSourceClaim)
    .where(eq(hrPayrollSourceClaim.payrollId, paid.id));
  assert.ok(
    adopted.some(
      (c: { sourceKind: string; snapshotJson: string }) =>
        c.sourceKind === 'timesheet' &&
        JSON.parse(c.snapshotJson).quantityStatementId === row.id
    )
  );
  assert.equal(
    adopted.some(
      (c: { sourceKind: string }) => c.sourceKind === 'quantity_statement'
    ),
    false
  );
  await assert.rejects(
    atomic((q) => [
      guard,
      q
        .update(statements)
        .set({ status: 'cancelled' })
        .where(eq(statements.id, row.id)),
    ]),
    /payroll|freezes/
  );
  const d = await detail(f, row.id);
  assert.equal(d.canReplace, false);
  assert.equal(d.canCancel, false);
  await assert.rejects(
    f.command(f.admin, 'statement.replace', {
      ...row,
      expectedFingerprint: d.preview.sourceFingerprint,
      idempotencyKey: randomUUID(),
    }),
    /payroll|freezes/
  );
});

test('QP05 legacy approved payroll keeps whole-month protection for a new allowance-only statement', async () => {
  const f = await quantityFixture();
  await f.time();
  await f.publish();
  const p = await preview(f, '2030-03-01', '2030-03-01', 'allowance_only');
  const row = await create(f, p);
  await db().insert(hrPayroll).values({
    id: randomUUID(),
    companyId: f.company.id,
    personId: f.person.id,
    period: '2030-03',
    grossCents: 100,
    status: 'approved',
    createdBy: f.admin.userId,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  assert.equal((await detail(f, row.id)).canConfirm, false);
  await assert.rejects(f.confirm(row), /payroll|freezes/);
  assert.equal((await detail(f, row.id)).status, 'draft');
});

test('QP06 adjustment protection includes the immutable planned next day even when actual work ends before midnight', async () => {
  const f = await quantityFixture();
  await payrollPolicy(f);
  await f.publish(adjustmentDefinition('2026-09-01'));
  const rich = await richQuantityDay(f, '2026-09-30', {
    night: true,
    end: '23:30',
    actualEndOn: '2026-09-30',
  });
  const row = await f.confirm(await f.draft(await f.preview('2026-09-30')));
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimesheet)
        .where(eq(hrTimesheet.id, rich.timesheetIds[0]))
    )[0].date,
    '2026-09-30'
  );
  // No canonical work on October 1 is needed for the real monthly salary window.
  await approve(f, '2026-10-01', '2026-10-15');
  assert.equal((await detail(f, row.id)).canCancel, false);
  await assert.rejects(
    f.command(f.admin, 'statement.cancel', {
      ...row,
      reason: 'Protected planned dependency',
      idempotencyKey: randomUUID(),
    }),
    /payroll|freezes/
  );
});
