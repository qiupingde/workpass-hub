import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type {
  PayrollAdjustmentDetail,
  PayrollAdjustmentIntent,
  PayrollAdjustmentLine,
  PayrollAdjustmentMutationResult,
  PayrollAdjustmentPreview,
} from '../src/config/hr/payroll-adjustments';
import type {
  PayrollSettlementIntent,
  PayrollSettlementMutationResult,
  PayrollSettlementPage,
  PayrollSettlementPolicyDefinition,
  PayrollSettlementPreview,
} from '../src/config/hr/payroll-settlement';
import type {
  PayrollWindowsIntent,
  PayrollWindowsPreview,
} from '../src/config/hr/payroll-windows';
import { measureD1, type D1Metrics } from './helpers/d1-metrics';
import { adjustmentRootFixture } from './helpers/hr-payroll-adjustment-root-fixture';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import {
  adjustmentDefinition,
  allowanceDefinition,
  quantityFixture,
  richQuantityDay,
} from './helpers/hr-work-quantities-fixture';

const directory = await mkdtemp(join(tmpdir(), 'workpass-adjustment-sources-'));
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
const d1 = process.env.HR_PAYROLL_ADJUSTMENT_SOURCES_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const meter = d1 ? measureD1((globalThis as any).__CF_ENV__.DB) : undefined;
if (meter) (globalThis as any).__CF_ENV__.DB = meter.binding;
const metrics: D1Metrics[] = [];
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { loadOriginal } =
  await import('../src/modules/hr/payroll-adjustments/original');
const { payrollSettlementCommand: settlement } =
  await import('../src/modules/hr/payroll-settlement');
const { payrollWindowsCommand: windows, getPayrollWindows: windowsGet } =
  await import('../src/modules/hr/payroll-windows');
const { payrollAdjustmentCommand: adjust, getPayrollAdjustments: get } =
  await import('../src/modules/hr/payroll-adjustments');
const {
  hrPayrollAdjustmentCalculation,
  hrPayrollObligationEvent,
  hrPayrollLineage,
  hrPayrollObligation,
} = await import('../src/config/db/hr-payroll-adjustment-schema');
const { hrPayroll, hrPayment, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
after(async () => {
  if (process.env.HR_PAYROLL_ADJUSTMENT_SOURCES_METRICS)
    await writeFile(
      process.env.HR_PAYROLL_ADJUSTMENT_SOURCES_METRICS,
      JSON.stringify(
        { provider: d1 ? 'actual-local-workerd-d1' : 'sqlite', metrics },
        null,
        2
      )
    );
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
type Fixture = Awaited<ReturnType<typeof quantityFixture>>;
const rate = (minorUnits = 1) => ({
  currency: 'SGD' as const,
  minorUnits,
  per: { numerator: 1, denominator: 1 },
  rounding: 'half_up' as const,
});
async function base(definition: PayrollSettlementPolicyDefinition) {
  const f = await quantityFixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic complete-source employer',
    startOn: '2026-01-01',
    endOn: '2030-12-31',
    status: 'ended',
  });
  await policy(f, definition);
  return f;
}
async function policy(
  f: Fixture,
  definition: PayrollSettlementPolicyDefinition
) {
  const p = (await settlement(f.admin, 'policy.save', {
    personId: f.person.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await settlement(f.admin, 'policy.publish', {
    id: p.id,
    version: p.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
}
const monthIntent = (
  f: Fixture,
  period = '2030-04'
): PayrollSettlementIntent => ({
  personId: f.person.id,
  period,
  timeSelection: 'all_approved_in_period',
  quantityStatementIds: [],
  manualLines: [],
  absenceDays: [],
  employeeNote: 'Frozen employee explanation',
  managementNote: 'Private source review',
});
async function original(
  f: Fixture,
  input: PayrollSettlementIntent | PayrollWindowsIntent
) {
  const cmd = 'window' in input ? windows : settlement;
  const preview = (await cmd(f.admin, 'preview', { intent: input })) as
    | PayrollSettlementPreview
    | PayrollWindowsPreview;
  assert.equal(preview.status, 'ready', JSON.stringify(preview.issues));
  const d = (await cmd(f.admin, 'draft.create', {
    intent: input,
    expectedSourceFingerprint: preview.sourceFingerprint,
    expectedIntentFingerprint: preview.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  const detail = (await windowsGet(f.admin, {
    view: 'payroll',
    scope: 'management',
    id: d.id,
    settlementRepresentation: 'adjustments_v3',
  })) as any;
  await cmd(f.contexts.finance!, 'approve', {
    id: d.id,
    version: d.version,
    calculationId: detail.calculationId,
    expectedSourceFingerprint: detail.sourceFingerprint,
    reason: 'Independent synthetic review',
    idempotencyKey: randomUUID(),
  });
  return d.id;
}
async function revalueAll(
  f: Fixture,
  originalPayrollId: string,
  multiplier = 2
) {
  const lines = (await get(f.admin, {
    view: 'originalLines',
    id: originalPayrollId,
    pageSize: 50,
  })) as PayrollSettlementPage<PayrollAdjustmentLine>;
  assert.ok(lines.items.length);
  const intent: PayrollAdjustmentIntent = {
    kind: 'revaluation',
    originalPayrollId,
    postingMonth: '2030-10',
    scheduledPayOn: '2030-10-20',
    rateChanges: lines.items.map((l) => ({
      originalLineId: l.id,
      effectiveFrom: l.actualDates[0]!,
      effectiveUntil: l.actualDates.at(-1)!,
      rate: { ...l.rate!, minorUnits: l.rate!.minorUnits * multiplier },
      employeeExplanation: 'Explicit synthetic rate revision',
    })),
    employeeNote: 'Revaluation explanation',
    managementReason: 'Independent frozen source research',
  };
  const preview = (await adjust(f.admin, 'preview', {
    intent,
  })) as PayrollAdjustmentPreview;
  const d = (await adjust(f.admin, 'draft.create', {
    intent,
    expectedSourceFingerprint: preview.sourceFingerprint,
    expectedIntentFingerprint: preview.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollAdjustmentMutationResult;
  const detail = (await get(f.admin, {
    view: 'case',
    scope: 'management',
    id: d.id,
  })) as PayrollAdjustmentDetail;
  await adjust(f.contexts.finance!, 'approve', {
    id: d.id,
    version: d.version,
    calculationId: detail.calculationId,
    expectedSourceFingerprint: detail.sourceFingerprint,
    reason: 'Independent synthetic approval',
    idempotencyKey: randomUUID(),
  });
  return {
    lines: lines.items,
    preview,
    detail: (await get(f.admin, {
      view: 'case',
      scope: 'management',
      id: d.id,
    })) as PayrollAdjustmentDetail,
  };
}

test('regular window canonical time sources are separately bounded', async () => {
  const definition = monthlyPayrollPolicy();
  definition.base = {
    kind: 'normal_time',
    unit: 'hour',
    rate: {
      currency: 'SGD',
      minorUnits: 1,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
  };
  definition.deductions = { kind: 'not_applicable_to_normal_time' };
  definition.premiumRates = [
    {
      bucket: 'canonical_overtime',
      unit: 'hour',
      rate: {
        currency: 'SGD',
        minorUnits: 1,
        per: { numerator: 1, denominator: 1 },
        rounding: 'half_up',
      },
    },
  ];
  const f = await base(definition);
  const timeA = await f.time('2030-03-03', {
    normalMinutes: 30,
    otMinutes: 30,
    endTime: '10:00',
  });
  const timeB = await f.time('2030-03-20', {
    normalMinutes: 30,
    otMinutes: 30,
    endTime: '10:00',
  });
  const windowInput = (startOn: string, endOn: string) => ({
    personId: f.person.id,
    window: {
      kind: 'regular' as const,
      startOn,
      endOn,
      postingMonth: '2030-04',
      scheduledPayOn: '2030-04-20',
      fixedAllowancePosting: 'month_end' as const,
    },
    timeSelection: 'all_approved_in_period' as const,
    quantityStatementIds: [],
    manualLines: [],
    absenceDays: [],
    employeeNote: 'Synthetic',
    managementNote: 'Synthetic',
  });
  const a = await original(f, windowInput('2030-03-01', '2030-03-15'));
  const b = await original(f, windowInput('2030-03-16', '2030-03-31'));
  const { hrPayrollCalculation } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  for (const [payrollId, expected] of [
    [a, timeA.id],
    [b, timeB.id],
  ]) {
    const [calculation] = await db()
      .select()
      .from(hrPayrollCalculation)
      .where(eq(hrPayrollCalculation.payrollId, payrollId));
    const source = JSON.parse(calculation.sourceJson);
    assert.equal(
      source.claims.some((claim: any) => claim.sourceId === expected),
      true
    );
  }
  const { readCanonicalTimeReadiness } =
    await import('../src/modules/hr/project-cost/canonical-time-readiness');
  await assert.rejects(
    readCanonicalTimeReadiness(f.admin, { payrollId: a }),
    /standalone/i
  );
  const first = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: a },
    undefined,
    'first',
    true
  );
  const second = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: b },
    undefined,
    'first',
    true
  );
  assert.equal(first.representation, 'normal_wage_windows_v2');
  assert.equal(second.representation, 'normal_wage_windows_v2');
  assert.deepEqual(first.lines[0]!.sourceDates, ['2030-03-03']);
  assert.deepEqual(second.lines[0]!.sourceDates, ['2030-03-20']);
  assert.deepEqual(first.lines[0]!.windowRounding, {
    standaloneCents: 1,
    adjustmentCents: 0,
  });
  assert.deepEqual(second.lines[0]!.windowRounding, {
    standaloneCents: 1,
    adjustmentCents: -1,
  });
  assert.equal(
    first.lines[0]!.wage?.available && first.lines[0]!.wage.unallocatedCents,
    1
  );
  assert.equal(
    second.lines[0]!.wage?.available && second.lines[0]!.wage.unallocatedCents,
    0
  );
  assert.equal(
    second.lines[0]!.wage?.available &&
      second.lines[0]!.wage.unallocatedMinutes,
    30
  );
  const firstOvertime = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: a },
    undefined,
    'first',
    true,
    'overtime'
  );
  const secondOvertime = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: b },
    undefined,
    'first',
    true,
    'overtime'
  );
  assert.equal(firstOvertime.representation, 'overtime_wage_windows_v1');
  assert.equal(
    firstOvertime.lines[0]!.wage?.available &&
      firstOvertime.lines[0]!.wage.unallocatedCents,
    1
  );
  assert.equal(
    secondOvertime.lines[0]!.wage?.available &&
      secondOvertime.lines[0]!.wage.unallocatedCents,
    0
  );
  const { readProjectTimeWageSummary } =
    await import('../src/modules/hr/project-cost/time-wage-summary');
  const windowSummary = await readProjectTimeWageSummary(f.admin, {
    period: '2030-04',
  });
  assert.equal(windowSummary.payrollCount, 2);
  assert.equal(windowSummary.normalCents, 1);
  assert.equal(windowSummary.overtimeCents, 1);
  assert.equal(windowSummary.normalUnallocatedCents, 1);
  assert.equal(windowSummary.overtimeUnallocatedCents, 1);
  const { saveProjectCostCatalog } =
    await import('../src/modules/hr/project-cost/catalog');
  const { saveProjectTimeAllocation } =
    await import('../src/modules/hr/project-cost/time-allocation');
  const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
  const [approvedTime] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, timeA.id));
  const create = (data: Record<string, unknown>) =>
    saveProjectCostCatalog(f.admin, {
      version: 0,
      status: 'active',
      idempotencyKey: randomUUID(),
      ...data,
    });
  const group = await create({
    kind: 'group',
    code: 'G',
    name: 'Synthetic group',
  });
  const jobs = [];
  for (const code of ['B', 'A']) {
    const project = await create({
      kind: 'project',
      code,
      name: 'Synthetic project ' + code,
    });
    const link = await create({
      kind: 'link',
      projectId: project.id,
      groupId: group.id,
    });
    jobs.push(
      await create({
        kind: 'job',
        projectGroupId: link.id,
        code: 'J',
        name: 'Synthetic work',
      })
    );
  }
  await saveProjectTimeAllocation(f.admin, {
    timesheetId: timeA.id,
    timesheetVersion: approvedTime.version,
    expectedRevision: 0,
    allocations: jobs.map((job, index) => ({
      jobId: job.id,
      normalMinutes: 15,
      overtimeMinutes: index === 0 ? 20 : 10,
    })),
    idempotencyKey: randomUUID(),
  });
  const split = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: a },
    undefined,
    'first',
    true
  );
  assert.deepEqual(
    split.lines[0]!.wage?.available &&
      split.lines[0]!.wage.projects.map((p) => [p.projectCode, p.amountCents]),
    [
      ['A', 1],
      ['B', 0],
    ]
  );
  const overtimeSplit = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: a },
    undefined,
    'first',
    true,
    'overtime'
  );
  assert.deepEqual(
    overtimeSplit.lines[0]!.wage?.available &&
      overtimeSplit.lines[0]!.wage.projects.map((p) => [
        p.projectCode,
        p.amountCents,
      ]),
    [
      ['A', 0],
      ['B', 1],
    ]
  );
  const detailed = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: a },
    undefined,
    'first',
    true,
    'normal',
    true
  );
  const overtimeDetailed = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: a },
    undefined,
    'first',
    true,
    'overtime',
    true
  );
  assert.deepEqual(
    detailed.lines[0]!.hierarchy?.map((p) => [
      p.projectCode,
      p.groups[0]?.jobs[0]?.dates[0]?.amountCents,
    ]),
    [
      ['A', 1],
      ['B', 0],
    ]
  );
  assert.deepEqual(
    overtimeDetailed.lines[0]!.hierarchy?.map((p) => [
      p.projectCode,
      p.groups[0]?.jobs[0]?.dates[0]?.amountCents,
    ]),
    [
      ['A', 0],
      ['B', 1],
    ]
  );
  const { hrPayrollComponentAllocation, hrPayrollWindow } =
    await import('../src/config/db/hr-payroll-window-schema');
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const [originalPayroll] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, a));
  const [normalLine] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(
          hrPayrollCalculationLine.calculationId,
          originalPayroll.currentCalculationId!
        ),
        eq(hrPayrollCalculationLine.category, 'normal_time')
      )
    );
  const [rounding] = await db()
    .select()
    .from(hrPayrollComponentAllocation)
    .where(
      and(
        eq(hrPayrollComponentAllocation.payrollId, a),
        eq(hrPayrollComponentAllocation.lineId, normalLine.id)
      )
    );
  await db()
    .update(hrPayrollComponentAllocation)
    .set({ allocationJson: '{}' })
    .where(eq(hrPayrollComponentAllocation.id, rounding.id));
  await assert.rejects(
    readCanonicalTimeReadiness(
      f.admin,
      { payrollId: a },
      undefined,
      'first',
      true
    ),
    /rounding|invalid|unavailable/i
  );
  await db()
    .update(hrPayrollComponentAllocation)
    .set({ allocationJson: rounding.allocationJson })
    .where(eq(hrPayrollComponentAllocation.id, rounding.id));
  const q = db(),
    batch = q.batch;
  let calls = 0;
  q.batch = async function (...args: any[]) {
    if (++calls === 2) {
      q.batch = batch;
      await q
        .update(hrPayrollWindow)
        .set({ scheduledPayOn: '2030-04-21' })
        .where(eq(hrPayrollWindow.id, rounding.windowId));
    }
    return batch.apply(this, args);
  };
  try {
    await assert.rejects(
      readCanonicalTimeReadiness(
        f.admin,
        { payrollId: a },
        undefined,
        'first',
        true
      ),
      /changed/i
    );
    assert.equal(calls, 2);
  } finally {
    q.batch = batch;
    await q
      .update(hrPayrollWindow)
      .set({ scheduledPayOn: '2030-04-20' })
      .where(eq(hrPayrollWindow.id, rounding.windowId));
  }
  calls = 0;
  let corrected = false;
  q.batch = async function (...args: any[]) {
    if (++calls === 2) {
      q.batch = batch;
      await revalueAll(f, b);
      corrected = true;
    }
    return batch.apply(this, args);
  };
  try {
    await assert.rejects(
      readCanonicalTimeReadiness(
        f.admin,
        { payrollId: b },
        undefined,
        'first',
        true
      ),
      /changed/i
    );
    assert.equal(corrected, true);
  } finally {
    q.batch = batch;
  }
  await assert.rejects(
    readCanonicalTimeReadiness(
      f.admin,
      { payrollId: b },
      undefined,
      'first',
      true
    ),
    /unavailable/i
  );
  await assert.rejects(
    readCanonicalTimeReadiness(
      f.admin,
      { payrollId: b },
      undefined,
      'first',
      true,
      'overtime'
    ),
    /unavailable/i
  );
});

test('regular window without overtime remains complete in project wage summary', async () => {
  const definition = monthlyPayrollPolicy();
  definition.base = {
    kind: 'normal_time',
    unit: 'hour',
    rate: {
      currency: 'SGD',
      minorUnits: 2000,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
  };
  definition.deductions = { kind: 'not_applicable_to_normal_time' };
  const f = await base(definition);
  await f.time('2030-03-03');
  await original(f, {
    personId: f.person.id,
    window: {
      kind: 'regular',
      startOn: '2030-03-01',
      endOn: '2030-03-15',
      postingMonth: '2030-04',
      scheduledPayOn: '2030-04-20',
      fixedAllowancePosting: 'month_end',
    },
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    manualLines: [],
    absenceDays: [],
    employeeNote: 'Synthetic',
    managementNote: 'Synthetic',
  });
  const { readProjectTimeWageSummary } =
    await import('../src/modules/hr/project-cost/time-wage-summary');
  const result = await readProjectTimeWageSummary(f.admin, {
    period: '2030-04',
  });
  assert.equal(result.payrollCount, 1);
  assert.equal(result.normalCents, 2000);
  assert.equal(result.overtimeCents, 0);
  assert.equal(result.normalUnallocatedCents, 2000);
});

test('approved normal-time payroll correction prevents a stale candidate wage allocation', async () => {
  const definition = monthlyPayrollPolicy();
  definition.base = {
    kind: 'normal_time',
    unit: 'hour',
    rate: {
      currency: 'SGD',
      minorUnits: 2000,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
  };
  definition.deductions = { kind: 'not_applicable_to_normal_time' };
  const f = await base(definition);
  await f.time('2030-04-01', { otMinutes: 30, endTime: '10:30' });
  const payrollId = await original(f, monthIntent(f));
  const { readCanonicalTimeReadiness } =
    await import('../src/modules/hr/project-cost/canonical-time-readiness');
  const candidate = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId },
    undefined,
    'first'
  );
  assert.equal(candidate.lines[0]!.wage?.available, true);
  const overtimeCandidate = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId },
    undefined,
    'first',
    false,
    'overtime'
  );
  assert.equal(overtimeCandidate.lines[0]!.wage?.available, true);
  const q = db(),
    batch = q.batch;
  let corrected = false;
  q.batch = async function (...args: any[]) {
    q.batch = batch;
    await revalueAll(f, payrollId);
    corrected = true;
    return batch.apply(this, args);
  };
  try {
    await assert.rejects(
      readCanonicalTimeReadiness(
        f.admin,
        { payrollId },
        undefined,
        'first',
        false,
        'overtime'
      ),
      /changed/i
    );
  } finally {
    q.batch = batch;
  }
  assert.equal(corrected, true);
  await assert.rejects(
    readCanonicalTimeReadiness(f.admin, { payrollId }, undefined, 'first'),
    /changed/i
  );
  await assert.rejects(
    readCanonicalTimeReadiness(
      f.admin,
      { payrollId },
      undefined,
      'first',
      false,
      'overtime'
    ),
    /changed/i
  );
});

for (const kind of ['standalone', 'window'] as const) {
  test(`corrected ${kind} fixed salary is excluded from the current project summary without deleting its history`, async () => {
    const {
      listProjectSalaryLines,
      listCorrectedSalaryAllocationHistory,
      listProjectSalaryPayrolls,
      saveProjectSalaryAllocation,
    } = await import('../src/modules/hr/project-cost/salary-allocation');
    const { readProjectFixedSalarySummary } =
      await import('../src/modules/hr/project-cost/salary-summary');
    const { saveProjectCostCatalog } =
      await import('../src/modules/hr/project-cost/catalog');
    const { hrProjectSalaryAllocation } =
      await import('../src/config/db/hr-project-cost-schema');
    const f = await base(monthlyPayrollPolicy());
    const input =
      kind === 'standalone'
        ? monthIntent(f)
        : {
            ...monthIntent(f),
            window: {
              kind: 'regular' as const,
              startOn: '2030-04-01',
              endOn: '2030-04-30',
              postingMonth: '2030-04',
              scheduledPayOn: '2030-04-20',
              fixedAllowancePosting: 'month_end' as const,
            },
          };
    if ('window' in input) delete (input as any).period;
    const payrollId = await original(f, input);
    const lines = await listProjectSalaryLines(f.admin, { payrollId });
    assert.equal(lines.items.length, 1);
    const item = lines.items[0]!;
    const project = await saveProjectCostCatalog(f.admin, {
      kind: 'project',
      version: 0,
      status: 'active',
      code: 'P',
      name: 'Synthetic project',
      idempotencyKey: randomUUID(),
    });
    await saveProjectSalaryAllocation(f.admin, {
      payrollId,
      lineId: item.source.lineId,
      expectedPayrollVersion: item.payrollVersion,
      expectedRevision: 0,
      allocations: [{ projectId: project.id, amountCents: 1000 }],
      idempotencyKey: randomUUID(),
    });
    await saveProjectSalaryAllocation(f.admin, {
      payrollId,
      lineId: item.source.lineId,
      expectedPayrollVersion: item.payrollVersion,
      expectedRevision: 1,
      allocations: [{ projectId: project.id, amountCents: 500 }],
      idempotencyKey: randomUUID(),
    });
    const beforeCorrection = await db()
      .select()
      .from(hrProjectSalaryAllocation)
      .where(eq(hrProjectSalaryAllocation.payrollId, payrollId));
    assert.equal(beforeCorrection.length, 2);
    assert.equal(
      beforeCorrection.filter(
        (row: typeof hrProjectSalaryAllocation.$inferSelect) =>
          row.status === 'active'
      ).length,
      1
    );
    assert.equal(
      (
        await listCorrectedSalaryAllocationHistory(f.admin, {
          period: '2030-04',
        })
      ).items.length,
      0
    );
    assert.equal(
      (
        await readProjectFixedSalarySummary(f.admin, {
          period: '2030-04',
          includeWindows: true,
        })
      ).assignedCents,
      500
    );
    const q = db(),
      originalBatch = q.batch;
    let correctedStatus = '';
    q.batch = async function (...args: any[]) {
      q.batch = originalBatch;
      correctedStatus = (await revalueAll(f, payrollId)).detail.status;
      return originalBatch.apply(this, args);
    };
    try {
      await assert.rejects(
        readProjectFixedSalarySummary(f.admin, {
          period: '2030-04',
          includeWindows: true,
        }),
        /changed/i
      );
    } finally {
      q.batch = originalBatch;
    }
    assert.equal(correctedStatus, 'approved');
    const summary = await readProjectFixedSalarySummary(f.admin, {
      period: '2030-04',
      includeWindows: true,
    });
    assert.equal(summary.fixedCents, 0);
    assert.equal(summary.assignedCents, 0);
    assert.equal(summary.outsideScopePayrollCount, 1);
    assert.equal(
      (
        await listProjectSalaryPayrolls(f.admin, {
          period: '2030-04',
          includeWindows: true,
        })
      ).items.length,
      0
    );
    await assert.rejects(
      listProjectSalaryLines(f.admin, { payrollId }),
      /unavailable|corrected/i
    );
    const historical = await db()
      .select()
      .from(hrProjectSalaryAllocation)
      .where(eq(hrProjectSalaryAllocation.payrollId, payrollId));
    assert.deepEqual(historical, beforeCorrection);
    const history = await listCorrectedSalaryAllocationHistory(f.admin, {
      period: '2030-04',
    });
    assert.equal(history.historical, true);
    assert.equal(history.items.length, 1);
    assert.equal(history.items[0]!.source.payrollId, payrollId);
    assert.equal(history.items[0]!.allocations[0]!.amountCents, 500);
    assert.equal(history.items[0]!.revision, 2);
    assert.equal(
      history.items[0]!.source.window?.id != null,
      kind === 'window'
    );
    const stranger = await quantityFixture();
    assert.equal(
      (
        await listCorrectedSalaryAllocationHistory(stranger.admin, {
          period: '2030-04',
        })
      ).items.length,
      0
    );
    const { hrPerson } = await import('../src/config/db/hr-core-schema');
    const historyDb = db(),
      historyBatch = historyDb.batch;
    historyDb.batch = async function (...args: any[]) {
      historyDb.batch = historyBatch;
      await db()
        .update(hrPerson)
        .set({ fullName: 'Synthetic renamed worker' })
        .where(eq(hrPerson.id, f.person.id));
      return historyBatch.apply(this, args);
    };
    try {
      await assert.rejects(
        listCorrectedSalaryAllocationHistory(f.admin, { period: '2030-04' }),
        /changed/i
      );
    } finally {
      historyDb.batch = historyBatch;
    }
    await assert.rejects(
      listCorrectedSalaryAllocationHistory(f.contexts.worker!, {
        period: '2030-04',
      }),
      /permission|forbidden|access/i
    );
    await assert.rejects(
      saveProjectSalaryAllocation(f.admin, {
        payrollId,
        lineId: item.source.lineId,
        expectedPayrollVersion: item.payrollVersion,
        expectedRevision: 2,
        allocations: [{ projectId: project.id, amountCents: 700 }],
        idempotencyKey: randomUUID(),
      }),
      /unavailable|corrected/i
    );
    await assert.rejects(
      listProjectSalaryLines(f.contexts.worker!, { payrollId }),
      /permission|forbidden|access/i
    );
    assert.deepEqual(
      await db()
        .select()
        .from(hrProjectSalaryAllocation)
        .where(eq(hrProjectSalaryAllocation.payrollId, payrollId)),
      beforeCorrection
    );
  });
}

for (const kind of ['standalone', 'window'] as const) {
  test(`real correction prevents a concurrently saving ${kind} fixed salary allocation`, async () => {
    const { listProjectSalaryLines, saveProjectSalaryAllocation } =
      await import('../src/modules/hr/project-cost/salary-allocation');
    const { saveProjectCostCatalog } =
      await import('../src/modules/hr/project-cost/catalog');
    const { hrProjectSalaryAllocation } =
      await import('../src/config/db/hr-project-cost-schema');
    const f = await base(monthlyPayrollPolicy());
    const input =
      kind === 'standalone'
        ? monthIntent(f)
        : {
            ...monthIntent(f),
            window: {
              kind: 'regular' as const,
              startOn: '2030-04-01',
              endOn: '2030-04-30',
              postingMonth: '2030-04',
              scheduledPayOn: '2030-04-20',
              fixedAllowancePosting: 'month_end' as const,
            },
          };
    if ('window' in input) delete (input as any).period;
    const payrollId = await original(f, input);
    const first = (await listProjectSalaryLines(f.admin, { payrollId }))
      .items[0]!;
    const project = await saveProjectCostCatalog(f.admin, {
      kind: 'project',
      version: 0,
      status: 'active',
      code: 'P',
      name: 'Synthetic project',
      idempotencyKey: randomUUID(),
    });
    const request = {
      payrollId,
      lineId: first.source.lineId,
      expectedPayrollVersion: first.payrollVersion,
      expectedRevision: 0,
      allocations: [{ projectId: project.id, amountCents: 1000 }],
      idempotencyKey: randomUUID(),
    };
    const q = db(),
      originalBatch = q.batch;
    let corrected = false;
    q.batch = async function (...args: any[]) {
      q.batch = originalBatch;
      await revalueAll(f, payrollId);
      corrected = true;
      return originalBatch.apply(this, args);
    };
    try {
      await assert.rejects(
        saveProjectSalaryAllocation(f.admin, request),
        /changed/i
      );
    } finally {
      q.batch = originalBatch;
    }
    assert.equal(corrected, true);
    assert.equal(
      (
        await db()
          .select()
          .from(hrProjectSalaryAllocation)
          .where(eq(hrProjectSalaryAllocation.payrollId, payrollId))
      ).length,
      0
    );
    await assert.rejects(
      saveProjectSalaryAllocation(f.admin, request),
      /unavailable|corrected/i
    );
  });
}

test('adjustment original rejects a staged marker at read and at the final atomic guard', async () => {
  const f = await base(monthlyPayrollPolicy());
  const payrollId = await original(f, monthIntent(f));
  const captured = await loadOriginal(f.admin, payrollId);
  await db()
    .insert(hrOperationReceipt)
    .values({
      id: randomUUID(),
      companyId: f.company.id,
      actorId: f.admin.userId,
      requestKey: randomUUID(),
      action: 'payroll-settlement.approve.internalStaged',
      fingerprint: 'synthetic',
      resultJson: JSON.stringify({ payrollId }),
      createdAt: Date.now(),
    });
  await assert.rejects(atomic(() => captured.guards()));
  await assert.rejects(
    loadOriginal(f.admin, payrollId),
    /staged|experimental|review/i
  );
  const [payroll] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payrollId));
  assert.equal(payroll.status, 'approved');
});

for (const unit of ['minute', 'hour'] as const)
  test(`AS01 ${unit} canonical normal/premium, quantity allowance and manual component source_month are verifiable and revalue independently`, async () => {
    const definition = monthlyPayrollPolicy();
    definition.base = {
      kind: 'normal_time',
      unit,
      rate: rate(unit === 'minute' ? 2 : 120),
    };
    definition.premiumRates = [
      {
        bucket: 'canonical_overtime',
        unit,
        rate: rate(unit === 'minute' ? 3 : 180),
      },
    ];
    definition.deductions = { kind: 'not_applicable_to_normal_time' };
    const f = await base(definition);
    await f.time('2030-04-01', {
      normalMinutes: 60,
      otMinutes: 30,
      endTime: '10:30',
    });
    await f.publish(allowanceDefinition('2030-04-01'));
    const statement = await f.draft(await f.preview('2030-04-01'));
    await f.confirm(statement);
    const input = monthIntent(f);
    input.quantityStatementIds = [statement.id];
    input.manualLines = [
      {
        key: 'manual-bonus',
        kind: 'bonus',
        label: 'Explicit bonus',
        amountCents: 50,
        employeeExplanation: 'Synthetic bonus',
        managementReason: 'Private manual reason',
      },
    ];
    const id = await original(f, input),
      result = await revalueAll(f, id);
    assert.deepEqual(
      new Set(result.lines.map((l) => l.category)),
      new Set(['normal_time', 'premium_time', 'allowance', 'bonus'])
    );
    assert.equal(result.preview.beforeEarnedCents, 410);
    assert.equal(result.preview.targetEarnedCents, 820);
    assert.equal(result.detail.currentSettlement.payableCents, 820);
  });

test('AS02 source_month monthly salary, approved unpaid leave and explicit absence all preserve frozen coverage', async () => {
  const definition = monthlyPayrollPolicy();
  definition.deductions = {
    kind: 'explicit_coverage',
    unpaidLeave: { enabled: true, rate: rate() },
    absence: { enabled: true, rate: rate() },
    normalAdjustment: { kind: 'ignore_for_monthly_salary' },
    unit: 'minute',
    overlapPriority: 'unpaid_leave_first',
  };
  const f = await base(definition);
  const { leaveManagementCommand: config, preview } =
      await import('../src/modules/hr/leave-management'),
    { leaveCommand } = await import('../src/modules/hr/leave');
  const w = await config(f.admin, 'workflow.save', {
    definition: {
      name: 'Synthetic unpaid route',
      routes: [
        {
          name: 'All',
          leaveTypes: [],
          steps: [
            {
              name: 'HR',
              mode: 'any',
              approvers: { kind: 'users', userIds: [f.ids.hr!] },
            },
          ],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await config(f.admin, 'workflow.publish', {
    id: w.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const p = await config(f.admin, 'policy.save', {
    definition: {
      code: 'UNPAID',
      name: 'Synthetic unpaid coverage',
      leaveType: 'unpaid',
      dailyMinutes: 480,
      dayStartTime: '09:00',
      workWeek: [1, 2, 3, 4, 5],
      entitlementMode: 'manual',
      annualGrantMinutes: 0,
      monthlyAccrualMinutes: 0,
      allowNegative: true,
      allowedUnits: ['day'],
    },
    idempotencyKey: randomUUID(),
  });
  await config(f.admin, 'policy.publish', {
    id: p.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const request = {
      leaveType: 'unpaid',
      startOn: '2030-04-01',
      endOn: '2030-04-01',
      policyId: p.id,
      unit: 'day',
    },
    pv = await preview(f.contexts.worker!, request);
  const leave = await leaveCommand(f.contexts.worker!, 'submit', {
    ...request,
    previewFingerprint: pv.previewFingerprint,
    reason: 'Private leave reason',
    idempotencyKey: randomUUID(),
  });
  await leaveCommand(f.contexts.hr!, 'review', {
    id: leave.id,
    version: 1,
    decision: 'approved',
    reason: 'Synthetic approved leave',
  });
  const input = monthIntent(f);
  input.absenceDays = [
    {
      date: '2030-04-01',
      intervals: [{ startMinute: 960, endMinute: 1080 }],
      employeeExplanation: 'Explicit absence',
      managementReason: 'Private overlap evidence',
    },
  ];
  const id = await original(f, input),
    result = await revalueAll(f, id);
  assert.deepEqual(
    new Set(result.lines.map((l) => l.category)),
    new Set(['monthly_salary', 'unpaid_leave', 'absence'])
  );
  assert.equal(result.preview.beforeEarnedCents, 300000 - 540);
  assert.equal(result.preview.targetEarnedCents, 2 * (300000 - 540));
});

test('AS03 confirmed rich adjustment monthly deduction and late premium reconstruct actual source minutes', async () => {
  const f = await quantityFixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic rich employer',
    startOn: '2026-01-01',
    endOn: '2026-12-31',
    status: 'ended',
  });
  await richQuantityDay(f, '2026-09-01');
  const ad = adjustmentDefinition('2026-09-01');
  ad.steps[0]!.targetOrder = ['normal'];
  ad.examples[0]!.expectedRemaining.normal = 465;
  ad.examples[0]!.expectedRemaining.late_ot = 30;
  await f.publish(ad);
  const allowance = allowanceDefinition('2026-09-01');
  allowance.rate.minorUnits = 0;
  await f.publish(allowance);
  const statement = await f.draft(await f.preview('2026-09-01'));
  await f.confirm(statement);
  const definition = monthlyPayrollPolicy();
  definition.effectiveFrom = '2026-01-01';
  definition.timeBasis = 'confirmed_adjusted';
  definition.premiumRates = [
    { bucket: 'late_ot', unit: 'minute', rate: rate(2) },
  ];
  definition.deductions = {
    kind: 'explicit_coverage',
    unpaidLeave: { enabled: false, rate: null },
    absence: { enabled: false, rate: null },
    normalAdjustment: { kind: 'deduct_with_rate', rate: rate() },
    unit: 'minute',
    overlapPriority: 'unpaid_leave_first',
  };
  await policy(f, definition);
  const input = monthIntent(f, '2026-09');
  input.quantityStatementIds = [statement.id];
  const id = await original(f, input),
    result = await revalueAll(f, id);
  assert.ok(result.lines.some((l) => l.category === 'normal_adjustment'));
  assert.ok(result.lines.some((l) => l.category === 'premium_time'));
  assert.equal(result.preview.beforeEarnedCents, 300000 + 60 - 15);
  assert.equal(result.preview.targetEarnedCents, 2 * (300000 + 60 - 15));
});

test('AS04 ordinary same-month approval and tail void share revalued B1 head without duplicate rounding', async () => {
  const definition = monthlyPayrollPolicy();
  if (definition.base.kind === 'monthly_salary')
    definition.base.amountCents = 1;
  const f = await base(definition);
  const input: PayrollWindowsIntent = {
    ...monthIntent(f),
    window: {
      kind: 'regular',
      startOn: '2030-04-01',
      endOn: '2030-04-15',
      postingMonth: '2030-05',
      scheduledPayOn: '2030-05-20',
      fixedAllowancePosting: 'month_end',
    },
  };
  delete (input as any).period;
  const id = await original(f, input),
    r = await revalueAll(f, id);
  assert.equal(r.preview.beforeEarnedCents, 1);
  assert.equal(r.preview.targetEarnedCents, 1);
  const next = await original(f, {
    ...input,
    window: { ...input.window, startOn: '2030-04-16', endOn: '2030-04-30' },
  });
  const detail = (await windowsGet(f.admin, {
    view: 'payroll',
    scope: 'management',
    id: next,
    settlementRepresentation: 'adjustments_v3',
  })) as any;
  assert.equal(detail.totals.netCents, 1);
  await windows(f.admin, 'void', {
    id: next,
    version: detail.version,
    reason: 'Synthetic tail cancellation',
    idempotencyKey: randomUUID(),
  });
  const after = (await get(f.admin, {
    view: 'case',
    scope: 'management',
    id: r.detail.id,
  })) as PayrollAdjustmentDetail;
  assert.equal(after.currentSettlement.targetNetCents, 1);
  assert.equal(after.currentSettlement.payableCents, 1);
});

test('AS05 stale calculation paging and tampered saved financial projection fail closed', async () => {
  const f = await adjustmentRootFixture();
  const first = await f.draft(120000);
  const d = await f.adjustmentDetail(first.row.id);
  await assert.rejects(
    f.adjustmentGet(f.admin, {
      view: 'lines',
      scope: 'management',
      id: d.id,
      calculationId: randomUUID(),
    }),
    /changed/
  );
  const [calc] = await db()
    .select()
    .from(hrPayrollAdjustmentCalculation)
    .where(eq(hrPayrollAdjustmentCalculation.id, d.calculationId));
  const saved = JSON.parse(calc!.resultJson);
  saved.effect.amountCents++;
  await db()
    .update(hrPayrollAdjustmentCalculation)
    .set({ resultJson: JSON.stringify(saved) })
    .where(eq(hrPayrollAdjustmentCalculation.id, d.calculationId));
  await assert.rejects(
    f.adjustmentGet(f.admin, { view: 'case', scope: 'management', id: d.id }),
    /cannot be verified/
  );
});

test('AS06 corrupt immutable financial journal prevents further cash or disclosure', async () => {
  const f = await adjustmentRootFixture();
  const r = await f.revalue(80000);
  const [lineage] = await db()
    .select()
    .from(hrPayrollLineage)
    .where(eq(hrPayrollLineage.originalPayrollId, f.original.id));
  const [event] = await db()
    .select()
    .from(hrPayrollObligationEvent)
    .where(eq(hrPayrollObligationEvent.lineageId, lineage!.id));
  const after = JSON.parse(event!.afterJson);
  after.netCashCents++;
  await db()
    .update(hrPayrollObligationEvent)
    .set({ afterJson: JSON.stringify(after) })
    .where(eq(hrPayrollObligationEvent.id, event!.id));
  await assert.rejects(f.adjustmentDetail(r.row.id), /cannot be verified/);
  await assert.rejects(f.pay(1, f.original.id), /cannot be verified/);
});

test('AS07 partial-date rates expose disjoint segments; repeated target is zero and publication acknowledgement remains independent', async () => {
  const f = await adjustmentRootFixture();
  const intent = await f.newIntent(140000);
  for (const c of intent.rateChanges) c.effectiveFrom = '2030-09-16';
  const create = async () => {
    const p = (await f.adjustment(f.admin, 'preview', {
      intent,
    })) as PayrollAdjustmentPreview;
    const d = (await f.adjustment(f.admin, 'draft.create', {
      intent,
      expectedSourceFingerprint: p.sourceFingerprint,
      expectedIntentFingerprint: p.intentFingerprint,
      idempotencyKey: randomUUID(),
    })) as PayrollAdjustmentMutationResult;
    await f.approve(d.id);
    return { d, p };
  };
  const first = await create();
  assert.equal(first.p.effect.amountCents, 20000);
  assert.equal(first.p.lines.items[0]!.rate, null);
  assert.equal(first.p.lines.items[0]!.rateSegments.length, 2);
  assert.deepEqual(
    first.p.lines.items[0]!.rateSegments.map((s) => s.actualDates.length),
    [15, 15]
  );
  const second = await create();
  assert.deepEqual(second.p.effect, {
    direction: 'none',
    amountCents: 0,
    currency: 'SGD',
  });
  const d = await f.adjustmentDetail(first.d.id);
  const pub = (await f.adjustment(f.admin, 'publication.publish', {
    id: d.id,
    version: d.version,
    calculationId: d.calculationId,
    idempotencyKey: randomUUID(),
  })) as PayrollAdjustmentMutationResult;
  const mine = (await f.adjustmentGet(f.contexts.worker!, {
    view: 'case',
    scope: 'mine',
    id: d.id,
  })) as PayrollAdjustmentDetail;
  assert.equal(mine.timezone, 'Asia/Singapore');
  assert.equal(mine.currentSettlement.availability, 'unavailable');
  assert.equal(mine.currentSettlement.targetNetCents, null);
  assert.equal(mine.intent, null);
  assert.equal(mine.managementReason, null);
  assert.equal(mine.payablePayroll, null);
  const lines = (await f.adjustmentGet(f.contexts.worker!, {
    view: 'lines',
    scope: 'mine',
    id: d.id,
    calculationId: d.calculationId,
  })) as PayrollSettlementPage<PayrollAdjustmentLine>;
  assert.ok(
    lines.items.every((l) => l.beforeCents === null && l.targetCents === null)
  );
  const ackData = {
      id: pub.id,
      version: pub.version,
      caseId: d.id,
      contentVersion: mine.publication!.contentVersion,
      idempotencyKey: randomUUID(),
    },
    ack = await f.adjustment(f.contexts.worker!, 'acknowledge', ackData);
  await f.adjustment(f.admin, 'publication.withdraw', {
    id: pub.id,
    version: pub.version,
    reason: 'Synthetic withdrawal',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    f.adjustmentGet(f.contexts.worker!, {
      view: 'case',
      scope: 'mine',
      id: d.id,
    }),
    /not found/
  );
  assert.deepEqual(
    await f.adjustment(f.contexts.worker!, 'acknowledge', ackData),
    ack
  );
});

test('AS08 shared rounding can yield a signed component attribution while total earned stays nonnegative', async () => {
  const f = await quantityFixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic fractional employer',
    startOn: '2030-04-01',
    endOn: '2030-04-12',
    status: 'ended',
  });
  const first = monthlyPayrollPolicy();
  if (first.base.kind === 'monthly_salary') first.base.amountCents = 1;
  const p = (await settlement(f.admin, 'policy.save', {
    personId: f.person.id,
    definition: first,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await settlement(f.admin, 'policy.publish', {
    id: p.id,
    version: p.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const second = structuredClone(first);
  second.effectiveFrom = '2030-04-07';
  if (second.base.kind === 'monthly_salary') second.base.amountCents = 2;
  const p2 = (await settlement(f.admin, 'policy.save', {
    id: p.id,
    version: 2,
    personId: f.person.id,
    definition: second,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await settlement(f.admin, 'policy.publish', {
    id: p2.id,
    version: p2.version,
    expectedLatestPublishedId: p.id,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const input: PayrollWindowsIntent = {
    ...monthIntent(f),
    window: {
      kind: 'regular',
      startOn: '2030-04-01',
      endOn: '2030-04-12',
      postingMonth: '2030-05',
      scheduledPayOn: '2030-05-20',
      fixedAllowancePosting: 'month_end',
    },
  };
  delete (input as any).period;
  const payrollId = await original(f, input);
  const initial = (await get(f.admin, {
    view: 'originalLines',
    id: payrollId,
    pageSize: 50,
  })) as PayrollSettlementPage<PayrollAdjustmentLine>;
  assert.equal(initial.items.length, 2);
  const a = initial.items.find((l) => l.rate!.minorUnits === 1)!,
    b = initial.items.find((l) => l.rate!.minorUnits === 2)!;
  const run = async (line: PayrollAdjustmentLine, minorUnits: number) => {
    const intent: PayrollAdjustmentIntent = {
      kind: 'revaluation',
      originalPayrollId: payrollId,
      postingMonth: '2030-05',
      scheduledPayOn: '2030-05-20',
      rateChanges: [
        {
          originalLineId: line.id,
          effectiveFrom: line.actualDates[0]!,
          effectiveUntil: line.actualDates.at(-1)!,
          rate: { ...line.rate!, minorUnits },
          employeeExplanation: 'Explicit fractional revaluation',
        },
      ],
      employeeNote: 'Fractional components',
      managementReason: 'Synthetic shared rounding proof',
    };
    const p = (await adjust(f.admin, 'preview', {
      intent,
    })) as PayrollAdjustmentPreview;
    const d = (await adjust(f.admin, 'draft.create', {
      intent,
      expectedSourceFingerprint: p.sourceFingerprint,
      expectedIntentFingerprint: p.intentFingerprint,
      idempotencyKey: randomUUID(),
    })) as PayrollAdjustmentMutationResult;
    const detail = (await get(f.admin, {
      view: 'case',
      scope: 'management',
      id: d.id,
    })) as PayrollAdjustmentDetail;
    await adjust(f.contexts.finance!, 'approve', {
      id: d.id,
      version: d.version,
      calculationId: detail.calculationId,
      expectedSourceFingerprint: detail.sourceFingerprint,
      reason: 'Explicit review',
      idempotencyKey: randomUUID(),
    });
    return p;
  };
  const firstResult = await run(a, 2);
  assert.equal(firstResult.targetEarnedCents, 1);
  const secondResult = await run(b, 0);
  assert.equal(secondResult.targetEarnedCents, 0);
  assert.equal(
    secondResult.lines.items.find((l) => l.id === b.id)!.targetCents,
    -1
  );
  assert.equal(
    secondResult.lines.items.find((l) => l.id === a.id)!.targetCents,
    1
  );
});

test('AS09 a missing obligation cannot make a correction payable use the legacy cash path', async () => {
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const r = await f.revalue(120000);
  const payable = r.detail.payablePayroll!;
  assert.ok(payable);
  await db()
    .delete(hrPayrollObligation)
    .where(eq(hrPayrollObligation.payrollId, payable.id));
  const state = async () => {
    const rows = [];
    for (const table of [
      hrPayroll,
      hrPayment,
      hrOperationReceipt,
      hrPayrollLineage,
      hrPayrollObligationEvent,
    ])
      rows.push(
        await db()
          .select()
          .from(table)
          .where(eq(table.companyId, f.company.id))
          .orderBy(table.id)
      );
    return rows;
  };
  const before = await state();
  await assert.rejects(f.pay(1, payable.id), /cannot be verified|changed/);
  assert.deepEqual(
    await state(),
    before,
    'A failed orphan mutation leaves no payment, receipt, cache or journal changes'
  );
});

for (const transition of [
  'republish_original',
  'withdraw_correction',
  'revoke_membership',
] as const) {
  test(`source-month V4 direct HTTP rejects ${transition} at final authorization`, async () => {
    const { createHmac } = await import('node:crypto');
    const { session } = await import('../src/config/db/schema');
    const { hrMembership } = await import('../src/config/db/hr-core-schema');
    const { getAuth } = await import('../src/core/auth');
    const { GET } = await import('../src/routes/api/hr/payroll-settlement');
    const { publishFinancialSnapshot } =
      await import('../src/modules/hr/payroll-adjustments/public-financial');
    const f = await base(monthlyPayrollPolicy());
    const payrollId = await original(f, monthIntent(f));
    const d = (await windowsGet(f.admin, {
      view: 'payroll',
      scope: 'management',
      id: payrollId,
      settlementRepresentation: 'adjustments_v3',
    })) as any;
    const originalPub = (await settlement(f.admin, 'publication.publish', {
      id: payrollId,
      version: d.version,
      calculationId: d.calculationId,
      expectedLatestPublicationId: null,
      confirmedRelease: true,
      idempotencyKey: randomUUID(),
    })) as PayrollSettlementMutationResult;
    const corrected = await revalueAll(f, payrollId);
    const correctionPub = (await adjust(f.admin, 'publication.publish', {
      id: corrected.detail.id,
      version: corrected.detail.version,
      calculationId: corrected.detail.calculationId,
      idempotencyKey: randomUUID(),
    })) as PayrollAdjustmentMutationResult;
    await publishFinancialSnapshot(f.admin, {
      id: payrollId,
      publicationId: originalPub.id,
      reason: 'Synthetic disclosed source month',
      confirmedRelease: true,
      idempotencyKey: randomUUID(),
    });
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.contexts.worker!.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const name = (await (await getAuth()).$context).authCookies.sessionToken
      .name;
    const cookie = `${name}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
    const url = `http://localhost:3000/api/hr/payroll-settlement?${new URLSearchParams({ companyId: f.admin.companyId, view: 'payroll', scope: 'mine', id: payrollId, settlementRepresentation: 'published_financial_v4' })}`;
    const req = () => new Request(url, { headers: { cookie } });
    const initial = await GET({ request: req() });
    assert.equal(initial.status, 200);
    assert.ok((await initial.json()).data.publishedFinancialSnapshot);
    let changed = false;
    const transitionNow = async () => {
      if (changed) return;
      changed = true;
      if (transition === 'withdraw_correction')
        await adjust(f.admin, 'publication.withdraw', {
          id: correctionPub.id,
          version: correctionPub.version,
          reason: 'Synthetic concurrent withdrawal',
          idempotencyKey: randomUUID(),
        });
      else if (transition === 'revoke_membership') {
        const [member] = await db()
          .select()
          .from(hrMembership)
          .where(eq(hrMembership.id, f.contexts.worker!.membershipId));
        await f.coreCommand(f.admin, 'member.save', {
          email: `${f.ids.worker}@quantity-test.example`,
          role: 'employee',
          personId: f.person.id,
          active: false,
          version: member.version,
        });
      } else {
        await settlement(f.admin, 'publication.withdraw', {
          publicationId: originalPub.id,
          version: originalPub.version,
          reason: 'Synthetic concurrent withdrawal',
          idempotencyKey: randomUUID(),
        });
        const current = (await windowsGet(f.admin, {
          view: 'payroll',
          scope: 'management',
          id: payrollId,
          settlementRepresentation: 'adjustments_v3',
        })) as any;
        await settlement(f.admin, 'publication.publish', {
          id: payrollId,
          version: current.version,
          calculationId: current.calculationId,
          expectedLatestPublicationId: originalPub.id,
          confirmedRelease: true,
          idempotencyKey: randomUUID(),
        });
      }
    };
    const match = (sql: string) =>
      sql.toLowerCase().startsWith('select') &&
      sql.includes('json_each') &&
      sql.includes('hr_payroll_publication') &&
      sql.includes('hr_payroll_adjustment_publication');
    const client = db().$client as any;
    let response: Response;
    if (d1) {
      const prepare = client.prepare;
      client.prepare = function (sql: string) {
        const statement = prepare.call(client, sql);
        if (!match(sql)) return statement;
        const wrap = (target: any): any =>
          new Proxy(target, {
            get(o, p) {
              if (p === 'bind')
                return (...args: any[]) => wrap(o.bind(...args));
              if (p === 'raw' || p === 'all')
                return async (...args: any[]) => {
                  await transitionNow();
                  return o[p](...args);
                };
              const v = o[p];
              return typeof v === 'function' ? v.bind(o) : v;
            },
          });
        return wrap(statement);
      };
      try {
        response = await GET({ request: req() });
      } finally {
        client.prepare = prepare;
      }
    } else {
      const execute = client.execute;
      client.execute = async function (query: any) {
        const sql = typeof query === 'string' ? query : query.sql;
        if (typeof sql === 'string' && match(sql)) await transitionNow();
        return execute.call(client, query);
      };
      try {
        response = await GET({ request: req() });
      } finally {
        client.execute = execute;
      }
    }
    assert.equal(changed, true, 'actual interleaved state change must execute');
    assert.equal(response!.status, 409);
    const body = await response!.json();
    assert.equal(body.data, undefined);
  });
}
