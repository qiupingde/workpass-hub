import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import './helpers/hr-2031-test-clock';

import type {
  PayrollSettlementDetail,
  PayrollSettlementIntent,
  PayrollSettlementLine,
  PayrollSettlementMutationResult,
  PayrollSettlementPage,
  PayrollSettlementPreview,
  PayrollSettlementTimeSlice,
} from '../src/config/hr/payroll-settlement';
import { projectCandidateTime } from '../src/modules/hr/project-cost/candidate-time-attribution';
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
  { hrAdvance, hrPayroll, hrAllocation, hrOperationReceipt, hrPayment } =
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
async function enableClaimSetting(f: Fixture) {
  const { savePayrollClaimSetting } =
    await import('../src/modules/hr/payroll-settlement/claim-tenant-setting');
  await savePayrollClaimSetting(f.admin, {
    enabled: true,
    version: 0,
    reason: 'Synthetic test enable',
    idempotencyKey: randomUUID(),
  });
}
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

test('payroll preview shows only authorized pending leave and month-scoped submitted claims as advisory', async () => {
  const { seedPendingPayrollSources } =
    await import('./helpers/hr-pending-payroll-fixture');
  const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
  const { claimRequest } = await import('../src/config/db/hr-claim-schema');
  const { pendingPayrollSources } =
    await import('../src/modules/hr/payroll-settlement/pending-sources');
  const f = await fixture(),
    foreign = await fixture();
  const baseline = await preview(f),
    seeded = await seedPendingPayrollSources(f, foreign),
    result = await preview(f);
  assert.deepEqual(result.pendingSources, {
    visiblePendingLeave: 1,
    submittedClaimsInMonths: 1,
  });
  assert.equal(result.sourceFingerprint, baseline.sourceFingerprint);
  assert.deepEqual(result.totals, baseline.totals);
  assert.deepEqual(
    await pendingPayrollSources(
      f.contexts.finance!,
      f.person.id,
      '2030-03-01',
      '2030-03-31'
    ),
    { visiblePendingLeave: 0, submittedClaimsInMonths: 1 }
  );
  assert.deepEqual(
    await pendingPayrollSources(
      f.admin,
      foreign.person.id,
      '2030-03-01',
      '2030-03-31'
    ),
    { visiblePendingLeave: 0, submittedClaimsInMonths: 0 }
  );
  await assert.rejects(() =>
    pendingPayrollSources(
      f.contexts.worker!,
      f.person.id,
      '2030-03-01',
      '2030-03-31'
    )
  );
  await db()
    .update(hrLeaveRequest)
    .set({ status: 'cancelled' })
    .where(eq(hrLeaveRequest.id, seeded.leave));
  await db()
    .update(claimRequest)
    .set({ status: 'rejected' })
    .where(eq(claimRequest.id, seeded.claim));
  assert.deepEqual((await preview(f)).pendingSources, {
    visiblePendingLeave: 0,
    submittedClaimsInMonths: 0,
  });
});

test('pending-source advisory is not returned after membership revocation during read', async () => {
  const { pendingPayrollSources } =
    await import('../src/modules/hr/payroll-settlement/pending-sources');
  const { hrMembership } = await import('../src/config/db/hr-core-schema');
  const f = await fixture(),
    database = db(),
    original = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = original;
    injected = true;
    await database
      .update(hrMembership)
      .set({ active: false })
      .where(eq(hrMembership.id, f.admin.membershipId));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() =>
      pendingPayrollSources(f.admin, f.person.id, '2030-03-01', '2030-03-31')
    );
  } finally {
    database.batch = original;
  }
  assert.ok(injected);
});

test('imported gross added as a manual earning doubles an existing monthly salary', async () => {
  const f = await fixture();
  const base = await preview(f);
  assert.equal(base.status, 'ready');
  assert.equal(base.totals?.grossCents, 300000);
  const imported = intent(f);
  imported.manualLines = [
    {
      key: 'synthetic-import-gross',
      kind: 'other_earning',
      label: 'Synthetic imported gross',
      amountCents: 300000,
      employeeExplanation: 'Synthetic example',
      managementReason: 'Synthetic example',
    },
  ];
  const naive = await preview(f, imported);
  assert.equal(naive.status, 'ready');
  assert.equal(naive.totals?.grossCents, 600000);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, f.company.id))
    ).length,
    0
  );
});

test('PA01 real policy/monthly source draft/independent approval/publication/acknowledgement and immutable posted snapshot', async () => {
  const f = await fixture(),
    t = await f.time(),
    p = await preview(f);
  assert.equal(p.totals?.grossCents, 300000);
  const row = await draft(f),
    d = await detail(f, row.id);
  assert.equal(d.sourceCurrent, true);
  assert.equal(d.canApprove, false);
  await assert.rejects(
    () =>
      command(f.admin, 'approve', {
        id: d.id,
        version: d.version,
        calculationId: d.calculationId,
        expectedSourceFingerprint: d.sourceFingerprint,
        reason: 'Self review refused',
        idempotencyKey: randomUUID(),
      }),
    /creator/
  );
  await approve(f, row);
  await assert.rejects(
    () => detail(f, row.id, f.contexts.worker!, 'mine'),
    /not found/
  );
  const pub = await publish(f, row),
    own = await detail(f, row.id, f.contexts.worker!, 'mine');
  assert.equal(own.totals.netCents, 300000);
  assert.equal(own.managementNote, null);
  assert.equal(own.intent, null);
  assert.equal(own.leaveSnapshot?.basis, 'posted_ledger_at_approval');
  assert.equal(own.publication?.canAcknowledge, true);
  const payload = {
    publicationId: pub.id,
    publicationVersion: own.publication!.contentVersion,
    acknowledgedRead: true,
    idempotencyKey: randomUUID(),
  };
  const a = await command(f.contexts.worker!, 'acknowledge', payload);
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(await command(f.contexts.worker!, 'acknowledge', payload))
    ),
    JSON.parse(JSON.stringify(a))
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollAcknowledgement)
        .where(eq(hrPayrollAcknowledgement.publicationId, pub.id))
    ).length,
    1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollSourceClaim)
        .where(
          and(
            eq(hrPayrollSourceClaim.payrollId, row.id),
            eq(hrPayrollSourceClaim.sourceId, t.id)
          )
        )
    ).length,
    1
  );
  assert.equal((await detail(f, row.id)).sourceCurrent, true);
});
test('canonical approved payroll does not invent project time slices for aggregate-only source', async () => {
  const f = await fixture();
  const time = await f.time();
  const payroll = await draft(f);
  await approve(f, payroll);
  const salary = await detail(f, payroll.id);
  assert.equal(salary.totals.grossCents, 300000);
  const rows = await db()
    .select()
    .from(hrPayrollSourceClaim)
    .where(
      and(
        eq(hrPayrollSourceClaim.payrollId, payroll.id),
        eq(hrPayrollSourceClaim.sourceId, time.id)
      )
    );
  assert.equal(rows.length, 1);
  const page = (await get(f.contexts.finance!, {
    view: 'timeSlices',
    id: payroll.id,
    scope: 'management',
    page: 1,
    pageSize: 50,
  })) as PayrollSettlementPage<PayrollSettlementTimeSlice>;
  assert.equal(page.total, 0);
  const candidate = projectCandidateTime({
    periodStart: '2030-03-01',
    periodEnd: '2030-03-31',
    slices: page.items,
    assignments: [],
  });
  assert.equal(candidate.noTimeSlices, true);
  assert.equal(candidate.allProvidedSlicesAssigned, false);
  assert.deepEqual(candidate.jobs, []);
  const { readCanonicalTimeReadiness } =
    await import('../src/modules/hr/project-cost/canonical-time-readiness');
  assert.deepEqual(
    (await readCanonicalTimeReadiness(f.admin, { payrollId: payroll.id }))
      .lines,
    []
  );
});

test('canonical payroll claim and project time evidence reconcile without inventing pay', async () => {
  const { assessCanonicalTimeEvidence } =
    await import('../src/modules/hr/project-cost/canonical-time-evidence');
  const { validateCanonicalNormalLine } =
    await import('../src/modules/hr/project-cost/canonical-normal-line');
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const { hrProjectTimeAllocation } =
    await import('../src/config/db/hr-project-cost-schema');
  const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
  const { saveProjectCostCatalog } =
    await import('../src/modules/hr/project-cost/catalog');
  const { saveProjectTimeAllocation } =
    await import('../src/modules/hr/project-cost/time-allocation');
  const { readCanonicalTimeReadiness } =
    await import('../src/modules/hr/project-cost/canonical-time-readiness');
  const f = await quantityFixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic employer',
    startOn: '2030-03-01',
    endOn: '2030-03-31',
    status: 'ended',
  });
  const policy = monthlyPayrollPolicy();
  policy.base = {
    kind: 'normal_time',
    unit: 'hour',
    rate: {
      currency: 'SGD',
      minorUnits: 2000,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
  };
  policy.deductions = { kind: 'not_applicable_to_normal_time' };
  const saved = (await command(f.admin, 'policy.save', {
    personId: f.person.id,
    definition: policy,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await command(f.admin, 'policy.publish', {
    id: saved.id,
    version: saved.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const time = await f.time('2030-03-01', {
    endTime: '10:30',
    otMinutes: 30,
  });
  const payroll = await draft(f);
  await approve(f, payroll);
  const d = await detail(f, payroll.id);
  const [calculation] = await db()
    .select()
    .from(hrPayrollCalculation)
    .where(eq(hrPayrollCalculation.id, d.calculationId!));
  const [line] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(hrPayrollCalculationLine.calculationId, calculation.id),
        eq(hrPayrollCalculationLine.category, 'normal_time')
      )
    );
  assert.ok(line);
  const frozen = JSON.parse(calculation.sourceJson),
    keys = JSON.parse(line.sourceKeysJson);
  assert.deepEqual(keys, frozen.lineSources[line.componentKey]);
  const frozenLine = JSON.parse(line.lineJson);
  assert.deepEqual(
    JSON.parse(calculation.resultJson).lines.find(
      (v: any) => v.key === line.componentKey
    ),
    frozenLine
  );
  const [claim] = await db()
    .select()
    .from(hrPayrollSourceClaim)
    .where(
      and(
        eq(hrPayrollSourceClaim.calculationId, calculation.id),
        eq(hrPayrollSourceClaim.sourceId, time.id)
      )
    );
  const frozenClaim = frozen.claims.find(
    (v: any) => v.componentKey === `time:${time.id}`
  );
  assert.deepEqual(JSON.parse(claim.snapshotJson), frozenClaim.snapshot);
  for (const key of [
    'componentKey',
    'sourceKind',
    'sourceId',
    'sourceVersion',
    'actualDate',
    'groupKey',
    'wholeAllocationFingerprint',
  ] as const)
    assert.equal(claim[key], frozenClaim[key], key);
  const [current] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, time.id));
  const source = {
    id: current.id,
    companyId: current.companyId,
    personId: current.personId,
    version: current.version,
    status: current.status,
    siteId: current.siteId,
    date: current.date,
    startTime: current.startTime,
    endTime: current.endTime,
    breakMinutes: current.breakMinutes,
    source: current.source,
    normalMinutes: current.normalMinutes,
    overtimeMinutes: current.otMinutes,
  };
  const input = {
    companyId: f.company.id,
    personId: f.person.id,
    sourceKeys: keys,
    claims: frozen.claims,
    timesheets: [source],
    allocations: [],
  };
  const before = assessCanonicalTimeEvidence(input);
  assert.equal(before.rows[0]!.state, 'unallocated');
  assert.deepEqual(
    validateCanonicalNormalLine({
      line: frozenLine,
      sourceKeys: keys,
      evidence: before,
    }),
    { verified: true, normalMinutes: 60, normalMinutesComplete: false }
  );
  const readinessBefore = await readCanonicalTimeReadiness(f.admin, {
    payrollId: payroll.id,
  });
  assert.equal(readinessBefore.lines.length, 1);
  assert.equal(readinessBefore.lines[0].verification.verified, true);
  assert.equal(readinessBefore.lines[0].evidence.rows[0].state, 'unallocated');
  assert.deepEqual(readinessBefore.lines[0].sourceDates, ['2030-03-01']);
  const wageBefore = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: payroll.id },
    undefined,
    'first'
  );
  assert.deepEqual(wageBefore.lines[0]!.wage, {
    available: true,
    frozenCents: 2000,
    unallocatedCents: 2000,
    unallocatedMinutes: 60,
    projects: [],
  });
  const overtimeBefore = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: payroll.id },
    undefined,
    'first',
    false,
    'overtime'
  );
  assert.deepEqual(overtimeBefore.lines[0]!.wage, {
    available: true,
    frozenCents: 1000,
    unallocatedCents: 1000,
    unallocatedMinutes: 30,
    projects: [],
  });
  const extraLines = Array.from({ length: 20 }, (_, i) => ({
    ...line,
    id: randomUUID(),
    ordinal: 100 + i,
    componentKey: `synthetic-extra-${i}`,
  }));
  for (let i = 0; i < extraLines.length; i += 5)
    await db()
      .insert(hrPayrollCalculationLine)
      .values(extraLines.slice(i, i + 5));
  await assert.rejects(
    readCanonicalTimeReadiness(f.admin, { payrollId: payroll.id }),
    /Too many normal-time lines/
  );
  await db()
    .delete(hrPayrollCalculationLine)
    .where(
      sql`${hrPayrollCalculationLine.id} in (select value from json_each(${JSON.stringify(extraLines.map((v) => v.id))}))`
    );
  assert.equal(
    ((await get(f.admin, { view: 'configuration' })) as any)
      .canViewProjectTimeReadiness,
    true
  );
  assert.equal(
    ((await get(f.contexts.finance!, { view: 'configuration' })) as any)
      .canViewProjectTimeReadiness,
    false
  );
  await assert.rejects(
    readCanonicalTimeReadiness(f.contexts.hr!, { payrollId: payroll.id }),
    /Permission denied/
  );
  await assert.rejects(
    readCanonicalTimeReadiness(f.contexts.finance!, { payrollId: payroll.id }),
    /Permission denied/
  );
  await assert.rejects(
    readCanonicalTimeReadiness(f.contexts.worker!, { payrollId: payroll.id }),
    /Permission denied/
  );
  const foreign = await quantityFixture();
  await assert.rejects(
    readCanonicalTimeReadiness(foreign.admin, { payrollId: payroll.id }),
    /not found/i
  );
  assert.throws(
    () =>
      validateCanonicalNormalLine({
        line: { ...frozenLine, amountCents: 2001 },
        sourceKeys: keys,
        evidence: before,
      }),
    /cost_payroll_snapshot_mismatch/
  );
  const base = { version: 0, status: 'active', idempotencyKey: randomUUID() };
  const project = await saveProjectCostCatalog(f.admin, {
    ...base,
    kind: 'project',
    code: 'P',
    name: 'Synthetic project',
    nameTranslations: { zh: '合成项目' },
  });
  const group = await saveProjectCostCatalog(f.admin, {
    ...base,
    idempotencyKey: randomUUID(),
    kind: 'group',
    code: 'G',
    name: 'Synthetic group',
  });
  const link = await saveProjectCostCatalog(f.admin, {
    ...base,
    idempotencyKey: randomUUID(),
    kind: 'link',
    projectId: project.id,
    groupId: group.id,
  });
  const job = await saveProjectCostCatalog(f.admin, {
    ...base,
    idempotencyKey: randomUUID(),
    kind: 'job',
    projectGroupId: link.id,
    code: 'J',
    name: 'Synthetic work',
  });
  await saveProjectTimeAllocation(f.admin, {
    timesheetId: time.id,
    timesheetVersion: current.version,
    expectedRevision: 0,
    allocations: [],
    idempotencyKey: randomUUID(),
  });
  const readinessEmpty = await readCanonicalTimeReadiness(f.admin, {
    payrollId: payroll.id,
  });
  assert.equal(readinessEmpty.lines[0].evidence.rows[0].state, 'unallocated');
  assert.equal(readinessEmpty.lines[0].evidence.normalMinutesComplete, false);
  assert.equal(
    (readinessEmpty.lines[0].evidence.rows[0] as any).unassignedNormalMinutes,
    60
  );
  await saveProjectTimeAllocation(f.admin, {
    timesheetId: time.id,
    timesheetVersion: current.version,
    expectedRevision: 1,
    allocations: [{ jobId: job.id, normalMinutes: 0, overtimeMinutes: 30 }],
    idempotencyKey: randomUUID(),
  });
  const readinessOvertimeOnly = await readCanonicalTimeReadiness(f.admin, {
    payrollId: payroll.id,
  });
  assert.equal(
    readinessOvertimeOnly.lines[0].evidence.rows[0].state,
    'unallocated'
  );
  assert.equal(
    (readinessOvertimeOnly.lines[0].evidence.rows[0] as any)
      .unassignedNormalMinutes,
    60
  );
  await saveProjectTimeAllocation(f.admin, {
    timesheetId: time.id,
    timesheetVersion: current.version,
    expectedRevision: 2,
    allocations: [{ jobId: job.id, normalMinutes: 60, overtimeMinutes: 0 }],
    idempotencyKey: randomUUID(),
  });
  const projectQ = await saveProjectCostCatalog(f.admin, {
    ...base,
    idempotencyKey: randomUUID(),
    kind: 'project',
    code: 'Q',
    name: 'Synthetic second project',
  });
  const linkQ = await saveProjectCostCatalog(f.admin, {
    ...base,
    idempotencyKey: randomUUID(),
    kind: 'link',
    projectId: projectQ.id,
    groupId: group.id,
  });
  const jobQ = await saveProjectCostCatalog(f.admin, {
    ...base,
    idempotencyKey: randomUUID(),
    kind: 'job',
    projectGroupId: linkQ.id,
    code: 'J',
    name: 'Synthetic second work',
  });
  await saveProjectTimeAllocation(f.admin, {
    timesheetId: time.id,
    timesheetVersion: current.version,
    expectedRevision: 3,
    allocations: [
      { jobId: job.id, normalMinutes: 20, overtimeMinutes: 0 },
      { jobId: jobQ.id, normalMinutes: 40, overtimeMinutes: 30 },
    ],
    idempotencyKey: randomUUID(),
  });
  const splitWage = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: payroll.id },
    undefined,
    'first'
  );
  assert.deepEqual(
    splitWage.lines[0]!.wage?.available &&
      splitWage.lines[0]!.wage.projects.map((v) => [
        v.projectCode,
        v.amountCents,
      ]),
    [
      ['P', 667],
      ['Q', 1333],
    ]
  );
  const hierarchical = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: payroll.id },
    undefined,
    'first',
    false,
    'normal',
    true
  );
  assert.equal(hierarchical.detailVersion, 'hierarchy_v1');
  assert.deepEqual(
    hierarchical.lines[0]!.hierarchy?.map((p) => [
      p.projectCode,
      p.amountCents,
      p.groups[0]?.code,
      p.groups[0]?.jobs[0]?.dates[0]?.amountCents,
    ]),
    [
      ['P', 667, 'G', 667],
      ['Q', 1333, 'G', 1333],
    ]
  );
  const overtimeSplit = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: payroll.id },
    undefined,
    'first',
    false,
    'overtime'
  );
  const overtimeHierarchy = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: payroll.id },
    undefined,
    'first',
    false,
    'overtime',
    true
  );
  assert.deepEqual(
    overtimeHierarchy.lines[0]!.hierarchy?.map((p) => [
      p.projectCode,
      p.groups[0]?.jobs[0]?.dates[0]?.amountCents,
    ]),
    [['Q', 1000]]
  );
  assert.deepEqual(
    overtimeSplit.lines[0]!.wage?.available &&
      overtimeSplit.lines[0]!.wage.projects.map((p) => [
        p.projectCode,
        p.amountCents,
      ]),
    [['Q', 1000]]
  );
  const { readProjectTimeWageSummary } =
    await import('../src/modules/hr/project-cost/time-wage-summary');
  const timeProbe = meter
    ? await meter.run('time-wage-1', () =>
        readProjectTimeWageSummary(f.admin, { period: '2030-03' })
      )
    : {
        result: await readProjectTimeWageSummary(f.admin, {
          period: '2030-03',
        }),
        metrics: undefined,
      };
  const summary = timeProbe.result;
  if (timeProbe.metrics)
    console.log('D1 time-wage-1 metrics:', JSON.stringify(timeProbe.metrics));
  assert.equal(summary.partial, true);
  assert.equal(summary.payrollCount, 1);
  assert.equal(summary.normalCents, 2000);
  assert.equal(summary.overtimeCents, 1000);
  assert.equal(summary.labels, undefined);
  assert.ok(summary.projects.every((p) => !('labels' in p)));
  const namedTime = await readProjectTimeWageSummary(f.admin, {
    period: '2030-03',
    labels: 'snapshot_v1',
  });
  assert.equal(namedTime.labels, 'snapshot_v1');
  assert.deepEqual(
    namedTime.projects.map((p) => [
      p.projectCode,
      'labels' in p ? p.labels?.[0]?.name : null,
    ]),
    [
      ['P', 'Synthetic project'],
      ['Q', 'Synthetic second project'],
    ]
  );
  assert.equal(
    'labels' in namedTime.projects[0]!
      ? namedTime.projects[0]!.labels?.[0]?.nameTranslations.zh
      : undefined,
    '合成项目'
  );
  assert.deepEqual(
    summary.projects.map((p) => [
      p.projectCode,
      p.normalCents,
      p.overtimeCents,
    ]),
    [
      ['P', 667, 0],
      ['Q', 1333, 1000],
    ]
  );
  await assert.rejects(
    readProjectTimeWageSummary(f.contexts.worker!, { period: '2030-03' })
  );
  assert.equal(
    (await readProjectTimeWageSummary(foreign.admin, { period: '2030-03' }))
      .payrollCount,
    0
  );
  const batchDb = db();
  const previousBatch = batchDb.batch;
  let reportInterleaved = false;
  batchDb.batch = async function (statements: any[]) {
    if (!reportInterleaved && statements.length >= 7) {
      reportInterleaved = true;
      await batchDb
        .update(hrProjectTimeAllocation)
        .set({ status: 'superseded' })
        .where(
          and(
            eq(hrProjectTimeAllocation.timesheetId, time.id),
            eq(hrProjectTimeAllocation.status, 'active')
          )
        );
    }
    return previousBatch.call(batchDb, statements);
  };
  try {
    await assert.rejects(
      readProjectTimeWageSummary(f.admin, { period: '2030-03' }),
      /changed/i
    );
    assert.equal(reportInterleaved, true);
  } finally {
    batchDb.batch = previousBatch;
    await batchDb
      .update(hrProjectTimeAllocation)
      .set({ status: 'active' })
      .where(
        and(
          eq(hrProjectTimeAllocation.timesheetId, time.id),
          eq(hrProjectTimeAllocation.revision, 4)
        )
      );
  }
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.other.id,
    employerName: 'Second synthetic employer',
    startOn: '2030-03-01',
    endOn: '2030-03-31',
    status: 'ended',
  });
  await f.coreCommand(f.admin, 'assignment.save', {
    personId: f.other.id,
    siteId: f.site.id,
    startOn: '2030-03-01',
    endOn: '2030-03-31',
    foremanUserId: f.ids.foreman,
  });
  const secondPolicy = (await command(f.admin, 'policy.save', {
    personId: f.other.id,
    definition: policy,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await command(f.admin, 'policy.publish', {
    id: secondPolicy.id,
    version: secondPolicy.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  await f.time('2030-03-02', { personId: f.other.id });
  const secondFixture = { ...f, person: f.other };
  const secondPayroll = await draft(secondFixture);
  await approve(secondFixture, secondPayroll);
  const combined = await readProjectTimeWageSummary(f.admin, {
    period: '2030-03',
  });
  assert.equal(combined.payrollCount, 2);
  assert.equal(combined.normalCents, 4000);
  assert.equal(combined.normalUnallocatedCents, 2000);
  assert.equal(combined.overtimeCents, 1000);
  assert.deepEqual(
    combined.projects.map((p) => [
      p.projectCode,
      p.normalCents,
      p.overtimeCents,
    ]),
    [
      ['P', 667, 0],
      ['Q', 1333, 1000],
    ]
  );
  {
    // Exercise a real, two-payroll chain with a non-zero overtime line. These
    // triggers and the chain are review-only and installed in this isolated DB.
    const { d1MigrationStatements } = await import('./helpers/d1-migrations');
    const candidateSql = await readFile(
      'migrations/candidates/project_wage_revision_review.sql',
      'utf8'
    );
    const oldGate = process.env.HR_PROJECT_WAGE_SNAPSHOT_TEST_GATE;
    const oldChainSecret = process.env.HR_PROJECT_WAGE_CHAIN_TEST_SECRET;
    const { session } = await import('../src/config/db/schema');
    const token = randomUUID();
    await batchDb.insert(session).values({
      id: token,
      token,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    try {
      for (const statement of d1MigrationStatements(candidateSql))
        await batchDb.run(sql.raw(statement));
      process.env.HR_PROJECT_WAGE_SNAPSHOT_TEST_GATE = '1';
      process.env.HR_PROJECT_WAGE_CHAIN_TEST_SECRET =
        randomUUID() + randomUUID();
      const { openCandidateWageChain, advanceCandidateWageChain } =
        await import('../src/modules/hr/project-cost/report-chain-candidate');
      async function completeChain(start: string) {
        const first = await advanceCandidateWageChain(f.admin, token, start);
        assert.equal(first.complete, false);
        if (first.complete) throw Error('Expected a second payroll page');
        const done = await advanceCandidateWageChain(
          f.admin,
          token,
          first.token
        );
        assert.equal(done.complete, true);
        if (!done.complete) throw Error('Expected a completed chain');
        return { first, done };
      }
      const allAssigned = await completeChain(
        await openCandidateWageChain(f.admin, '2030-03', token)
      );
      assert.equal(allAssigned.done.count, 2);
      assert.equal(allAssigned.done.normal, 4000);
      assert.equal(allAssigned.done.normalAssigned, 2000);
      assert.equal(allAssigned.done.normalUnallocated, 2000);
      assert.equal(allAssigned.done.overtime, 1000);
      assert.equal(allAssigned.done.overtimeAssigned, 1000);
      assert.equal(allAssigned.done.overtimeUnallocated, 0);
      assert.equal(
        allAssigned.done.projects.find((p) => p.id === projectQ.id)?.overtime,
        1000
      );
      // Actual allocation service leaves half of the overtime unassigned.
      await saveProjectTimeAllocation(f.admin, {
        timesheetId: time.id,
        timesheetVersion: current.version,
        expectedRevision: 4,
        allocations: [
          { jobId: job.id, normalMinutes: 20, overtimeMinutes: 0 },
          { jobId: jobQ.id, normalMinutes: 40, overtimeMinutes: 15 },
        ],
        idempotencyKey: randomUUID(),
      });
      await assert.rejects(
        advanceCandidateWageChain(f.admin, token, allAssigned.first.token),
        /changed/i
      );
      const halfAssigned = await completeChain(
        await openCandidateWageChain(f.admin, '2030-03', token)
      );
      assert.equal(halfAssigned.done.overtime, 1000);
      assert.equal(halfAssigned.done.overtimeAssigned, 500);
      assert.equal(halfAssigned.done.overtimeUnallocated, 500);
      assert.equal(
        halfAssigned.done.projects.find((p) => p.id === projectQ.id)?.overtime,
        500
      );
      assert.equal(halfAssigned.done.normal, 4000);
      assert.equal(halfAssigned.done.normalUnallocated, 2000);
      // Restore the original business allocation via the same normal API.
      await saveProjectTimeAllocation(f.admin, {
        timesheetId: time.id,
        timesheetVersion: current.version,
        expectedRevision: 5,
        allocations: [
          { jobId: job.id, normalMinutes: 20, overtimeMinutes: 0 },
          { jobId: jobQ.id, normalMinutes: 40, overtimeMinutes: 30 },
        ],
        idempotencyKey: randomUUID(),
      });
      // Combine real fixed, normal and overtime payroll sources in one
      // three-page chain; previous tests exercised those categories separately.
      const monthlyPerson = await f.coreCommand(f.admin, 'person.save', {
        fullName: 'Synthetic monthly project worker',
      });
      await f.coreCommand(f.admin, 'employment.save', {
        personId: monthlyPerson.id,
        employerName: 'Synthetic monthly employer',
        startOn: '2030-03-01',
        endOn: '2030-03-31',
        status: 'ended',
      });
      const monthlyPolicy = (await command(f.admin, 'policy.save', {
        personId: monthlyPerson.id,
        definition: monthlyPayrollPolicy(),
        idempotencyKey: randomUUID(),
      })) as PayrollSettlementMutationResult;
      await command(f.admin, 'policy.publish', {
        id: monthlyPolicy.id,
        version: monthlyPolicy.version,
        expectedLatestPublishedId: null,
        confirmedApplicable: true,
        idempotencyKey: randomUUID(),
      });
      const monthlyFixture = { ...f, person: monthlyPerson };
      const mixedIntent = intent(monthlyFixture);
      mixedIntent.manualLines = [
        {
          key: 'reimbursement',
          kind: 'reimbursement',
          label: 'Synthetic reimbursement',
          amountCents: 5000,
          employeeExplanation: 'Synthetic',
          managementReason: 'Synthetic',
        },
      ];
      const monthlyPayroll = await draft(monthlyFixture, mixedIntent);
      await approve(monthlyFixture, monthlyPayroll);
      const monthlyDetail = await detail(monthlyFixture, monthlyPayroll.id);
      const [monthlyLine] = await batchDb
        .select()
        .from(hrPayrollCalculationLine)
        .where(
          and(
            eq(
              hrPayrollCalculationLine.calculationId,
              monthlyDetail.calculationId!
            ),
            eq(hrPayrollCalculationLine.category, 'monthly_salary')
          )
        );
      const { saveProjectSalaryAllocation } =
        await import('../src/modules/hr/project-cost/salary-allocation');
      await saveProjectSalaryAllocation(f.admin, {
        payrollId: monthlyPayroll.id,
        lineId: monthlyLine.id,
        expectedPayrollVersion: monthlyDetail.version,
        expectedRevision: 0,
        allocations: [{ projectId: projectQ.id, amountCents: 120000 }],
        idempotencyKey: randomUUID(),
      });
      const readMixedChain = async () => {
        let continuation = await openCandidateWageChain(
          f.admin,
          '2030-03',
          token
        );
        let result:
          | Awaited<ReturnType<typeof advanceCandidateWageChain>>
          | undefined;
        for (let i = 0; i < 3; i++) {
          result = await advanceCandidateWageChain(
            f.admin,
            token,
            continuation
          );
          if (!result.complete) continuation = result.token;
        }
        return result;
      };
      const measured = meter
        ? await meter.run('mixed-chain-3', readMixedChain)
        : { result: await readMixedChain(), metrics: undefined };
      if (measured.metrics)
        console.log(
          'D1 mixed-chain-3 metrics:',
          JSON.stringify(measured.metrics)
        );
      if (measured.metrics) {
        const { candidateWageTriggers } =
          await import('../src/modules/hr/project-cost/report-trigger-manifest');
        const watched = new Set(
          candidateWageTriggers
            .map((trigger) =>
              /\bON\s+(\w+)\s+BEGIN/i.exec(trigger.sql)?.[1]?.toLowerCase()
            )
            .filter(Boolean)
        );
        const observed = measured.metrics.readTables.filter(
          (name) =>
            name.startsWith('hr_') && name !== 'hr_project_wage_revision'
        );
        for (const required of [
          'hr_payroll',
          'hr_payroll_calculation',
          'hr_timesheet',
          'hr_project_time_allocation',
          'hr_project_salary_allocation',
        ])
          assert.ok(
            observed.includes(required),
            `expected observed table ${required}`
          );
        assert.deepEqual(
          observed.filter((name) => !watched.has(name)),
          [],
          'observed source table lacks candidate revision trigger'
        );
      }
      const final = measured.result;
      assert.ok(final?.complete);
      assert.equal(final.count, 3);
      assert.equal(final.fixed, 300000);
      assert.equal(final.fixedAssigned, 120000);
      assert.equal(final.fixedUnallocated, 180000);
      assert.equal(final.normal, 4000);
      assert.equal(final.normalAssigned, 2000);
      assert.equal(final.normalUnallocated, 2000);
      assert.equal(final.overtime, 1000);
      assert.equal(final.overtimeAssigned, 1000);
      assert.equal(final.overtimeUnallocated, 0);
      assert.equal(final.total, 305000);
      assert.equal(final.approvedGross, 310000);
      assert.equal(final.excludedGrossEarnings, 5000);
      assert.equal(final.assigned, 123000);
      assert.equal(final.unallocated, 182000);
      const qProject = final.projects.find((p) => p.id === projectQ.id);
      assert.equal(qProject?.fixed, 120000);
      assert.equal(qProject?.normal, 1333);
      assert.equal(qProject?.overtime, 1000);
      assert.equal(qProject?.timeProjectCode, 'Q');
      assert.equal(qProject?.fixedLabels[0]?.code, 'Q');
      assert.equal(qProject?.timeLabels[0]?.name, 'Synthetic second project');
      const pProject = final.projects.find((p) => p.id === project.id);
      assert.equal(pProject?.timeLabels[0]?.nameTranslations.zh, '合成项目');
    } finally {
      if (oldGate === undefined)
        delete process.env.HR_PROJECT_WAGE_SNAPSHOT_TEST_GATE;
      else process.env.HR_PROJECT_WAGE_SNAPSHOT_TEST_GATE = oldGate;
      if (oldChainSecret === undefined)
        delete process.env.HR_PROJECT_WAGE_CHAIN_TEST_SECRET;
      else process.env.HR_PROJECT_WAGE_CHAIN_TEST_SECRET = oldChainSecret;
      for (let i = 0; i < 22; i++)
        for (const action of ['insert', 'update', 'delete'])
          await batchDb.run(
            sql.raw(
              `DROP TRIGGER IF EXISTS hr_wage_rev_${String(i).padStart(2, '0')}_${action}`
            )
          );
      for (let i = 0; i < 22; i++)
        await batchDb.run(
          sql.raw(
            `DROP TRIGGER IF EXISTS hr_wage_cross_tenant_${String(i).padStart(2, '0')}`
          )
        );
      await batchDb.run(
        sql.raw('DROP TRIGGER IF EXISTS hr_wage_rev_company_update')
      );
      await batchDb.run(
        sql.raw('DROP TABLE IF EXISTS hr_project_wage_revision')
      );
      await batchDb.delete(session).where(eq(session.id, token));
    }
  }
  reportInterleaved = false;
  batchDb.batch = async function (statements: any[]) {
    if (!reportInterleaved && statements.length >= 7) {
      reportInterleaved = true;
      await batchDb
        .update(hrPayroll)
        .set({ status: 'draft' })
        .where(eq(hrPayroll.id, secondPayroll.id));
    }
    return previousBatch.call(batchDb, statements);
  };
  try {
    await assert.rejects(
      readProjectTimeWageSummary(f.admin, { period: '2030-03' }),
      /changed/i
    );
    assert.equal(reportInterleaved, true);
  } finally {
    batchDb.batch = previousBatch;
    await batchDb
      .update(hrPayroll)
      .set({ status: 'approved' })
      .where(eq(hrPayroll.id, secondPayroll.id));
  }
  await saveProjectTimeAllocation(f.admin, {
    timesheetId: time.id,
    timesheetVersion: current.version,
    expectedRevision: 6,
    allocations: [{ jobId: job.id, normalMinutes: 60, overtimeMinutes: 0 }],
    idempotencyKey: randomUUID(),
  });
  const [allocation] = await db()
    .select()
    .from(hrProjectTimeAllocation)
    .where(
      and(
        eq(hrProjectTimeAllocation.timesheetId, time.id),
        eq(hrProjectTimeAllocation.status, 'active')
      )
    );
  const after = assessCanonicalTimeEvidence({
    ...input,
    allocations: [allocation],
  });
  assert.equal(after.normalMinutesComplete, true);
  assert.deepEqual(
    validateCanonicalNormalLine({
      line: frozenLine,
      sourceKeys: keys,
      evidence: after,
    }),
    { verified: true, normalMinutes: 60, normalMinutesComplete: true }
  );
  assert.equal((after.rows[0] as any).allocations[0].projectId, project.id);
  const readinessAfter = await readCanonicalTimeReadiness(f.admin, {
    payrollId: payroll.id,
  });
  assert.equal(readinessAfter.lines[0].evidence.normalMinutesComplete, true);
  const wageAfter = await readCanonicalTimeReadiness(
    f.admin,
    { payrollId: payroll.id },
    undefined,
    'first'
  );
  assert.deepEqual(wageAfter.lines[0]!.wage, {
    available: true,
    frozenCents: 2000,
    unallocatedCents: 0,
    unallocatedMinutes: 0,
    projects: [
      {
        projectId: project.id,
        projectCode: 'P',
        minutes: 60,
        amountCents: 2000,
      },
    ],
  });
  const { hrPayrollLineage } =
    await import('../src/config/db/hr-payroll-adjustment-schema');
  const lineageId = randomUUID(),
    now = Date.now();
  await db()
    .insert(hrPayrollLineage)
    .values({
      id: lineageId,
      companyId: f.company.id,
      personId: f.person.id,
      originalPayrollId: payroll.id,
      originalFingerprint: 'a'.repeat(64),
      earnedCents: 2000,
      settledAdvanceCents: 0,
      returnedCents: 0,
      recoverableCents: 0,
      valuationsJson: '[]',
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: f.admin.userId,
    });
  await assert.rejects(
    readCanonicalTimeReadiness(
      f.admin,
      { payrollId: payroll.id },
      undefined,
      'first'
    ),
    /changed/i
  );
  await assert.rejects(
    readProjectTimeWageSummary(f.admin, { period: '2030-03' }),
    /changed/i
  );
  await db().delete(hrPayrollLineage).where(eq(hrPayrollLineage.id, lineageId));
  assert.equal(
    (readinessAfter.lines[0].evidence.rows[0] as any).allocations[0].projectId,
    project.id
  );
  const q = db(),
    batch = q.batch;
  const outOfPeriodSource = structuredClone(frozen);
  const outOfPeriodClaim = outOfPeriodSource.claims.find(
    (v: any) => v.componentKey === `time:${time.id}`
  );
  outOfPeriodClaim.actualDate = '2030-02-28';
  outOfPeriodClaim.snapshot.date = '2030-02-28';
  await q
    .update(hrPayrollCalculation)
    .set({ sourceJson: JSON.stringify(outOfPeriodSource) })
    .where(eq(hrPayrollCalculation.id, calculation.id));
  await q
    .update(hrPayrollSourceClaim)
    .set({
      actualDate: '2030-02-28',
      snapshotJson: JSON.stringify(outOfPeriodClaim.snapshot),
    })
    .where(eq(hrPayrollSourceClaim.id, claim.id));
  await assert.rejects(
    readCanonicalTimeReadiness(f.admin, { payrollId: payroll.id }),
    /outside the payroll period/
  );
  await q
    .update(hrPayrollCalculation)
    .set({ sourceJson: calculation.sourceJson })
    .where(eq(hrPayrollCalculation.id, calculation.id));
  await q
    .update(hrPayrollSourceClaim)
    .set({ actualDate: claim.actualDate, snapshotJson: claim.snapshotJson })
    .where(eq(hrPayrollSourceClaim.id, claim.id));
  await q
    .update(hrPayrollCalculationLine)
    .set({ category: 'allowance' })
    .where(eq(hrPayrollCalculationLine.id, line.id));
  await assert.rejects(
    readCanonicalTimeReadiness(f.admin, { payrollId: payroll.id }),
    /line set is inconsistent/
  );
  await q
    .update(hrPayrollCalculationLine)
    .set({ category: 'normal_time' })
    .where(eq(hrPayrollCalculationLine.id, line.id));
  await q
    .update(hrPayrollSourceClaim)
    .set({
      snapshotJson: JSON.stringify({ ...frozenClaim.snapshot, normal: 59 }),
    })
    .where(eq(hrPayrollSourceClaim.id, claim.id));
  await assert.rejects(
    readCanonicalTimeReadiness(f.admin, { payrollId: payroll.id }),
    /claims are inconsistent/
  );
  await q
    .update(hrPayrollSourceClaim)
    .set({ snapshotJson: claim.snapshotJson })
    .where(eq(hrPayrollSourceClaim.id, claim.id));
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET: readinessGet } =
    await import('../src/routes/api/hr/project-normal-time-readiness');
  const token = randomUUID();
  await q.insert(session).values({
    id: token,
    token,
    userId: f.admin.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const request = (
    wage: false | 'normal' | 'overtime' = false,
    detail = false
  ) =>
    new Request(
      `http://localhost:3000/api/hr/project-normal-time-readiness?companyId=${f.company.id}&payrollId=${payroll.id}${wage ? '&representation=' + (wage === 'normal' ? 'normal_wage_v1' : 'overtime_wage_v1') : ''}${detail ? '&detail=hierarchy_v1' : ''}`,
      {
        headers: {
          cookie: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
        },
      }
    );
  const baseline = await readinessGet({ request: request() });
  assert.equal(baseline.status, 200);
  assert.match(baseline.headers.get('cache-control') || '', /no-store/);
  const wageResponse = await readinessGet({ request: request('normal') });
  assert.equal(wageResponse.status, 200);
  const wageBody: any = await wageResponse.json();
  assert.equal(wageBody.data.representation, 'normal_wage_v1');
  assert.equal(wageBody.data.lines[0].wage.projects[0].amountCents, 2000);
  const overtimeResponse = await readinessGet({ request: request('overtime') });
  assert.equal(overtimeResponse.status, 200);
  const overtimeBody: any = await overtimeResponse.json();
  assert.equal(overtimeBody.data.representation, 'overtime_wage_v1');
  assert.equal(overtimeBody.data.lines[0].wage.unallocatedCents, 1000);
  assert.equal(overtimeBody.data.lines[0].evidence, undefined);
  assert.equal(overtimeBody.data.lines[0].verification, undefined);
  const hierarchyResponse = await readinessGet({
    request: request('normal', true),
  });
  assert.equal(hierarchyResponse.status, 200);
  const hierarchyBody: any = await hierarchyResponse.json();
  assert.equal(hierarchyBody.data.detailVersion, 'hierarchy_v1');
  assert.equal(
    hierarchyBody.data.lines[0].hierarchy[0].groups[0].jobs[0].dates[0]
      .amountCents,
    2000
  );
  assert.equal(
    (await readinessGet({ request: request(false, true) })).status,
    400
  );
  const { GET: salaryGet } =
    await import('../src/routes/api/hr/project-salary-allocation');
  const summaryUrl = `http://localhost:3000/api/hr/project-salary-allocation?companyId=${f.company.id}&view=time-wage-summary&period=2030-03`;
  assert.equal(
    (await salaryGet({ request: new Request(summaryUrl) })).status,
    401
  );
  const summaryRequest = () =>
    new Request(summaryUrl, {
      headers: {
        cookie: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
      },
    });
  const summaryHttp = await salaryGet({ request: summaryRequest() });
  assert.equal(summaryHttp.status, 200);
  assert.match(summaryHttp.headers.get('cache-control') || '', /no-store/);
  const summaryHttpBody: any = await summaryHttp.json();
  assert.equal(summaryHttpBody.data.payrollCount, 3);
  assert.equal(summaryHttpBody.data.normalCents, 4000);
  assert.equal(summaryHttpBody.data.overtimeCents, 1000);
  const workerToken = randomUUID();
  await q.insert(session).values({
    id: workerToken,
    token: workerToken,
    userId: f.contexts.worker!.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const workerSignature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(workerToken)
    .digest('base64');
  const workerResponse = await salaryGet({
    request: new Request(summaryUrl, {
      headers: {
        cookie: `${cookieName}=${encodeURIComponent(`${workerToken}.${workerSignature}`)}`,
      },
    }),
  });
  assert.equal(workerResponse.status, 403);
  const crossTenant = summaryUrl.replace(f.company.id, foreign.company.id);
  assert.equal(
    (
      await salaryGet({
        request: new Request(crossTenant, {
          headers: {
            cookie: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
          },
        }),
      })
    ).status,
    403
  );
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q.delete(session).where(eq(session.id, token));
    }
    return batch.call(q, statements);
  };
  try {
    const denied = await readinessGet({ request: request() });
    assert.equal(injected, true);
    assert.equal(denied.status, 401);
    assert.doesNotMatch(await denied.text(), /normalMinutes/);
  } finally {
    q.batch = batch;
  }
  injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      // Simulate an out-of-band period change without bumping the version.
      await q
        .update(hrPayroll)
        .set({ period: '2030-02' })
        .where(eq(hrPayroll.id, payroll.id));
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      readCanonicalTimeReadiness(
        f.admin,
        { payrollId: payroll.id },
        undefined,
        'first',
        false,
        'normal',
        true
      ),
      /changed/i
    );
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
    await q
      .update(hrPayroll)
      .set({ period: '2030-03' })
      .where(eq(hrPayroll.id, payroll.id));
  }
  injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q
        .update(hrProjectTimeAllocation)
        .set({ status: 'superseded' })
        .where(eq(hrProjectTimeAllocation.id, allocation.id));
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      readCanonicalTimeReadiness(
        f.admin,
        { payrollId: payroll.id },
        undefined,
        'first',
        false,
        'normal',
        true
      ),
      /changed/i
    );
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
  await q
    .update(hrProjectTimeAllocation)
    .set({ status: 'active' })
    .where(eq(hrProjectTimeAllocation.id, allocation.id));
  injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q
        .update(hrTimesheet)
        .set({ version: current.version + 1 })
        .where(eq(hrTimesheet.id, time.id));
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      readCanonicalTimeReadiness(f.admin, { payrollId: payroll.id }),
      /changed/i
    );
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
  const stale = await readCanonicalTimeReadiness(f.admin, {
    payrollId: payroll.id,
  });
  assert.equal(stale.lines[0].evidence.rows[0].state, 'stale_time');
  assert.deepEqual(stale.lines[0].verification, {
    verified: false,
    reason: 'time_evidence_unavailable',
  });
  assert.equal(
    assessCanonicalTimeEvidence({
      ...input,
      allocations: [allocation],
      timesheets: [{ ...source, version: source.version + 1 }],
    }).rows[0]!.state,
    'stale_time'
  );
  assert.equal((await detail(f, payroll.id)).totals.grossCents, 3000);
});

test('time wage capacity error is withheld after the caller session is revoked', async () => {
  const { readProjectTimeWageSummary } =
    await import('../src/modules/hr/project-cost/time-wage-summary');
  const { readProjectCombinedWageSummary } =
    await import('../src/modules/hr/project-cost/combined-wage-summary');
  const { session } = await import('../src/config/db/schema');
  const f = await quantityFixture();
  const now = Date.now();
  const syntheticPayrolls = Array.from({ length: 21 }, () => ({
    id: randomUUID(),
    companyId: f.company.id,
    personId: f.person.id,
    period: '2030-03',
    grossCents: 100,
    status: 'approved',
    createdAt: now,
    updatedAt: now,
    createdBy: f.admin.userId,
  }));
  for (let i = 0; i < syntheticPayrolls.length; i += 5)
    await db()
      .insert(hrPayroll)
      .values(syntheticPayrolls.slice(i, i + 5));
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.admin.userId,
      expiresAt: new Date(now + 3600000),
    });
  await assert.rejects(
    readProjectTimeWageSummary(f.admin, { period: '2030-03' }, token),
    /Too many approved payrolls/
  );
  const q = db(),
    previousBatch = q.batch;
  let revokedDuringRead = false;
  q.batch = async function (statements: any[]) {
    if (!revokedDuringRead) {
      revokedDuringRead = true;
      await q.delete(session).where(eq(session.id, token));
    }
    return previousBatch.call(q, statements);
  };
  try {
    await assert.rejects(
      readProjectTimeWageSummary(f.admin, { period: '2030-03' }, token),
      /sign in/i
    );
    assert.equal(revokedDuringRead, true);
  } finally {
    q.batch = previousBatch;
  }
  await assert.rejects(
    readProjectTimeWageSummary(f.admin, { period: '2030-03' }, token),
    /sign in/i
  );
  await assert.rejects(
    readProjectCombinedWageSummary(f.admin, { period: '2030-03' }, token),
    /sign in/i
  );
  await assert.rejects(
    readProjectCombinedWageSummary(f.contexts.worker!, { period: '2030-03' }),
    /permission/i
  );
  const { saveTenantRole } =
    await import('../src/modules/hr/tenant-templates/service');
  const { permissionsForRole } = await import('../src/config/hr/permissions');
  const { getContext } = await import('../src/modules/hr/core');
  const { readProjectFixedSalarySummary } =
    await import('../src/modules/hr/project-cost/salary-summary');
  await saveTenantRole(f.admin, {
    role: 'hr',
    version: 0,
    permissions: [...permissionsForRole('hr'), 'project_salary.manage'],
  });
  const scopedHr = await getContext(f.contexts.hr!.userId, f.company.id);
  assert.equal(
    (await readProjectFixedSalarySummary(scopedHr, { period: '2030-03' }))
      .outsideScopePayrollCount,
    21
  );
  await assert.rejects(
    readProjectCombinedWageSummary(scopedHr, { period: '2030-03' }),
    /permission/i
  );
  const { getAuth } = await import('../src/core/auth');
  const { GET } =
    await import('../src/routes/api/hr/project-salary-allocation');
  const httpToken = randomUUID();
  await q.insert(session).values({
    id: httpToken,
    token: httpToken,
    userId: f.admin.userId,
    expiresAt: new Date(now + 3600000),
  });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(httpToken)
    .digest('base64');
  const request = new Request(
    `http://localhost:3000/api/hr/project-salary-allocation?companyId=${f.company.id}&view=time-wage-summary&period=2030-03`,
    {
      headers: {
        cookie: `${cookieName}=${encodeURIComponent(`${httpToken}.${signature}`)}`,
      },
    }
  );
  let revokedHttp = false;
  q.batch = async function (statements: any[]) {
    if (!revokedHttp) {
      revokedHttp = true;
      await q.delete(session).where(eq(session.id, httpToken));
    }
    return previousBatch.call(q, statements);
  };
  try {
    const response = await GET({ request });
    assert.equal(revokedHttp, true);
    assert.equal(response.status, 401);
    assert.doesNotMatch(await response.text(), /Too many approved payrolls/);
  } finally {
    q.batch = previousBatch;
  }
});

test('fixed salary source errors are withheld after the caller session is revoked', async () => {
  const { readProjectFixedSalarySummary } =
    await import('../src/modules/hr/project-cost/salary-summary');
  const { session } = await import('../src/config/db/schema');
  const f = await fixture();
  const payroll = await draft(f);
  await approve(f, payroll);
  const data = await detail(f, payroll.id);
  await db()
    .update(hrPayrollCalculation)
    .set({ resultJson: '{}' })
    .where(eq(hrPayrollCalculation.id, data.calculationId!));
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  await assert.rejects(
    readProjectFixedSalarySummary(f.admin, { period: '2030-03' }, token),
    /inconsistent/i
  );
  const q = db(),
    previousBatch = q.batch;
  let revokedDuringRead = false;
  q.batch = async function (statements: any[]) {
    if (!revokedDuringRead) {
      revokedDuringRead = true;
      await q.delete(session).where(eq(session.id, token));
    }
    return previousBatch.call(q, statements);
  };
  try {
    await assert.rejects(
      readProjectFixedSalarySummary(f.admin, { period: '2030-03' }, token),
      /sign in/i
    );
    assert.equal(revokedDuringRead, true);
  } finally {
    q.batch = previousBatch;
  }
  await assert.rejects(
    readProjectFixedSalarySummary(f.admin, { period: '2030-03' }, token),
    /sign in/i
  );
});

test('project time wage summary verifies the twenty payroll boundary without silently truncating', async () => {
  const { readProjectTimeWageSummary } =
    await import('../src/modules/hr/project-cost/time-wage-summary');
  const { readProjectCombinedWageSummary } =
    await import('../src/modules/hr/project-cost/combined-wage-summary');
  const f = await quantityFixture();
  const policy = monthlyPayrollPolicy();
  policy.base = {
    kind: 'normal_time',
    unit: 'hour',
    rate: {
      currency: 'SGD',
      minorUnits: 2000,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
  };
  policy.deductions = { kind: 'not_applicable_to_normal_time' };
  async function addPayroll(index: number) {
    const person =
      index === 0
        ? f.person
        : index === 1
          ? f.other
          : await f.coreCommand(f.admin, 'person.save', {
              fullName: `Synthetic capacity employee ${index}`,
              status: 'active',
            });
    await f.coreCommand(f.admin, 'employment.save', {
      personId: person.id,
      employerName: 'Synthetic capacity employer',
      startOn: '2030-03-01',
      endOn: '2030-03-31',
      status: 'ended',
    });
    if (index !== 0)
      await f.coreCommand(f.admin, 'assignment.save', {
        personId: person.id,
        siteId: f.site.id,
        startOn: '2030-03-01',
        endOn: '2030-03-31',
        foremanUserId: f.ids.foreman,
      });
    const saved = (await command(f.admin, 'policy.save', {
      personId: person.id,
      definition: policy,
      idempotencyKey: randomUUID(),
    })) as PayrollSettlementMutationResult;
    await command(f.admin, 'policy.publish', {
      id: saved.id,
      version: saved.version,
      expectedLatestPublishedId: null,
      confirmedApplicable: true,
      idempotencyKey: randomUUID(),
    });
    await f.time('2030-03-01', { personId: person.id });
    const employee = { ...f, person };
    const row = await draft(employee);
    await approve(employee, row);
  }
  for (let i = 0; i < 20; i++) await addPayroll(i);
  const started = performance.now();
  const time20 = meter
    ? await meter.run('time-wage-20', () =>
        readProjectTimeWageSummary(f.admin, { period: '2030-03' })
      )
    : {
        result: await readProjectTimeWageSummary(f.admin, {
          period: '2030-03',
        }),
        metrics: undefined,
      };
  const summary = time20.result;
  if (time20.metrics)
    console.log('D1 time-wage-20 metrics:', JSON.stringify(time20.metrics));
  console.log(
    `Synthetic 20-payroll summary elapsed: ${Math.round(performance.now() - started)} ms`
  );
  assert.equal(summary.payrollCount, 20);
  assert.equal(summary.lineCount, 20);
  assert.equal(summary.normalCents, 40000);
  assert.equal(summary.normalUnallocatedCents, 40000);
  assert.equal(summary.overtimeCents, 0);
  assert.deepEqual(summary.projects, []);
  const combinedStart = performance.now();
  const combinedProbe = meter
    ? await meter.run('combined-wage-20', () =>
        readProjectCombinedWageSummary(f.admin, { period: '2030-03' })
      )
    : {
        result: await readProjectCombinedWageSummary(f.admin, {
          period: '2030-03',
        }),
        metrics: undefined,
      };
  const combined = combinedProbe.result;
  if (combinedProbe.metrics)
    console.log(
      'D1 combined-wage-20 metrics:',
      JSON.stringify(combinedProbe.metrics)
    );
  console.log(
    `Synthetic 20-payroll combined summary elapsed: ${Math.round(performance.now() - combinedStart)} ms`
  );
  assert.equal(combined.payrollCount, 20);
  assert.equal(combined.totalCents, 40000);
  assert.equal(combined.unallocatedCents, 40000);
  await addPayroll(20);
  await assert.rejects(
    readProjectTimeWageSummary(f.admin, { period: '2030-03' }),
    /Too many approved payrolls/
  );
  await assert.rejects(
    readProjectCombinedWageSummary(f.admin, { period: '2030-03' }),
    /Too many approved payrolls/
  );
  const firstProbe = meter
    ? await meter.run('combined-page-1', () =>
        readProjectCombinedWageSummary(f.admin, {
          period: '2030-03',
          page: { after: null, limit: 1 },
        })
      )
    : {
        result: await readProjectCombinedWageSummary(f.admin, {
          period: '2030-03',
          page: { after: null, limit: 1 },
        }),
        metrics: undefined,
      };
  if (firstProbe.metrics)
    console.log(
      'D1 combined-page-1 metrics:',
      JSON.stringify(firstProbe.metrics)
    );
  assert.equal(firstProbe.result.payrollCount, 1);
  assert.equal(firstProbe.result.totalCents, 2000);
  assert.ok(firstProbe.result.page?.nextCursor);
  const seen = new Set<string>();
  let after: string | null = null;
  let total = 0;
  for (let index = 0; index < 3; index++) {
    const result = await readProjectCombinedWageSummary(f.admin, {
      period: '2030-03',
      page: { after, limit: 10 },
    });
    assert.deepEqual(result.payrollCount, index === 2 ? 1 : 10);
    assert.ok(result.page);
    for (const id of result.page.payrollIds) {
      assert.equal(seen.has(id), false);
      seen.add(id);
    }
    total += result.totalCents;
    after = result.page.nextCursor;
    if (index < 2) assert.ok(after);
  }
  assert.equal(after, null);
  assert.equal(seen.size, 21);
  assert.equal(total, 42000);
  const q = db(),
    batch = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected && statements.length >= 8) {
      injected = true;
      await q
        .update(hrPayroll)
        .set({ status: 'draft' })
        .where(eq(hrPayroll.id, firstProbe.result.page!.payrollIds[0]));
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      readProjectCombinedWageSummary(f.admin, {
        period: '2030-03',
        page: { after: null, limit: 1 },
      }),
      /changed/i
    );
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
    await q
      .update(hrPayroll)
      .set({ status: 'approved' })
      .where(eq(hrPayroll.id, firstProbe.result.page!.payrollIds[0]));
  }
  const second = await readProjectCombinedWageSummary(f.admin, {
    period: '2030-03',
    page: { after: firstProbe.result.page!.nextCursor, limit: 1 },
  });
  const lookaheadId = second.page!.payrollIds[0];
  assert.ok(lookaheadId);
  injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected && statements.length >= 8) {
      injected = true;
      await q
        .update(hrPayroll)
        .set({ status: 'draft' })
        .where(eq(hrPayroll.id, lookaheadId));
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      readProjectCombinedWageSummary(f.admin, {
        period: '2030-03',
        page: { after: null, limit: 1 },
      }),
      /changed/i
    );
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
    await q
      .update(hrPayroll)
      .set({ status: 'approved' })
      .where(eq(hrPayroll.id, lookaheadId));
  }
  const [clone] = await q
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, firstProbe.result.page!.payrollIds[0]));
  const injectedPayrollId = `!${randomUUID()}`;
  injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected && statements.length >= 8) {
      injected = true;
      // Fault injection: a new approved row sorts ahead of the captured page.
      await q.insert(hrPayroll).values({ ...clone, id: injectedPayrollId });
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      readProjectCombinedWageSummary(f.admin, {
        period: '2030-03',
        page: { after: null, limit: 1 },
      }),
      /changed/i
    );
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
    await q.delete(hrPayroll).where(eq(hrPayroll.id, injectedPayrollId));
  }
});

test('combined project wage preview reconciles fixed and time wages and rejects cross-summary changes', async () => {
  const { readProjectCombinedWageSummary } =
    await import('../src/modules/hr/project-cost/combined-wage-summary');
  const { saveProjectCostCatalog } =
    await import('../src/modules/hr/project-cost/catalog');
  const { saveProjectSalaryAllocation } =
    await import('../src/modules/hr/project-cost/salary-allocation');
  const { saveProjectTimeAllocation } =
    await import('../src/modules/hr/project-cost/time-allocation');
  const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const { hrProjectSalaryAllocation, hrProjectTimeAllocation } =
    await import('../src/config/db/hr-project-cost-schema');
  const f = await quantityFixture();
  const normalPolicy = monthlyPayrollPolicy();
  normalPolicy.base = {
    kind: 'normal_time',
    unit: 'hour',
    rate: {
      currency: 'SGD',
      minorUnits: 2000,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
  };
  normalPolicy.deductions = { kind: 'not_applicable_to_normal_time' };
  async function employeePayroll(
    person: typeof f.person,
    definition: ReturnType<typeof monthlyPayrollPolicy>,
    withTime: boolean
  ) {
    await f.coreCommand(f.admin, 'employment.save', {
      personId: person.id,
      employerName: 'Synthetic combined employer',
      startOn: '2030-03-01',
      endOn: '2030-03-31',
      status: 'ended',
    });
    if (person.id !== f.person.id)
      await f.coreCommand(f.admin, 'assignment.save', {
        personId: person.id,
        siteId: f.site.id,
        startOn: '2030-03-01',
        endOn: '2030-03-31',
        foremanUserId: f.ids.foreman,
      });
    const saved = (await command(f.admin, 'policy.save', {
      personId: person.id,
      definition,
      idempotencyKey: randomUUID(),
    })) as PayrollSettlementMutationResult;
    await command(f.admin, 'policy.publish', {
      id: saved.id,
      version: saved.version,
      expectedLatestPublishedId: null,
      confirmedApplicable: true,
      idempotencyKey: randomUUID(),
    });
    if (withTime) await f.time('2030-03-01', { personId: person.id });
    const employee = { ...f, person };
    const draftIntent = intent(employee);
    if (!withTime)
      draftIntent.manualLines = [
        {
          key: 'reimbursement',
          kind: 'reimbursement',
          label: 'Synthetic reimbursement',
          amountCents: 5000,
          employeeExplanation: 'Synthetic',
          managementReason: 'Synthetic',
        },
      ];
    const row = await draft(employee, draftIntent);
    await approve(employee, row);
    return row;
  }
  await employeePayroll(f.person, normalPolicy, true);
  const salary = await employeePayroll(f.other, monthlyPayrollPolicy(), false);
  const salaryDetail = await detail(f, salary.id);
  const [line] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(hrPayrollCalculationLine.calculationId, salaryDetail.calculationId!),
        eq(hrPayrollCalculationLine.category, 'monthly_salary')
      )
    );
  const project = await saveProjectCostCatalog(f.admin, {
    kind: 'project',
    version: 0,
    status: 'active',
    code: 'P',
    name: 'Synthetic combined project',
    idempotencyKey: randomUUID(),
  });
  const base = { version: 0, status: 'active', idempotencyKey: randomUUID() };
  const group = await saveProjectCostCatalog(f.admin, {
    ...base,
    kind: 'group',
    code: 'G',
    name: 'Synthetic group',
  });
  const link = await saveProjectCostCatalog(f.admin, {
    ...base,
    idempotencyKey: randomUUID(),
    kind: 'link',
    projectId: project.id,
    groupId: group.id,
  });
  const job = await saveProjectCostCatalog(f.admin, {
    ...base,
    idempotencyKey: randomUUID(),
    kind: 'job',
    projectGroupId: link.id,
    code: 'J',
    name: 'Synthetic job',
  });
  const [time] = await db()
    .select()
    .from(hrTimesheet)
    .where(
      and(
        eq(hrTimesheet.companyId, f.company.id),
        eq(hrTimesheet.personId, f.person.id)
      )
    );
  await saveProjectTimeAllocation(f.admin, {
    timesheetId: time.id,
    timesheetVersion: time.version,
    expectedRevision: 0,
    allocations: [{ jobId: job.id, normalMinutes: 40, overtimeMinutes: 0 }],
    idempotencyKey: randomUUID(),
  });
  await saveProjectSalaryAllocation(f.admin, {
    payrollId: salary.id,
    lineId: line.id,
    expectedPayrollVersion: salaryDetail.version,
    expectedRevision: 0,
    allocations: [{ projectId: project.id, amountCents: 120000 }],
    idempotencyKey: randomUUID(),
  });
  const params = { period: '2030-03' };
  const combined2 = meter
    ? await meter.run('combined-wage-2', () =>
        readProjectCombinedWageSummary(f.admin, params)
      )
    : {
        result: await readProjectCombinedWageSummary(f.admin, params),
        metrics: undefined,
      };
  const result = combined2.result;
  if (combined2.metrics)
    console.log(
      'D1 combined-wage-2 metrics:',
      JSON.stringify(combined2.metrics)
    );
  assert.equal(result.partial, true);
  assert.equal(result.payrollCount, 2);
  assert.equal(result.fixedCents, 300000);
  assert.equal(result.normalCents, 2000);
  assert.equal(result.totalCents, 302000);
  assert.equal(result.assignedCents, 121333);
  assert.equal(result.unallocatedCents, 180667);
  assert.equal(result.projects[0]?.projectId, project.id);
  assert.equal(result.projects[0]?.fixedCents, 120000);
  assert.equal(result.projects[0]?.normalCents, 1333);
  assert.equal(result.coverage, undefined);
  assert.equal(result.labels, undefined);
  await saveProjectCostCatalog(f.admin, {
    kind: 'project',
    id: project.id,
    version: project.version,
    status: 'active',
    code: 'P',
    name: 'Renamed current project',
    idempotencyKey: randomUUID(),
  });
  const named = await readProjectCombinedWageSummary(f.admin, {
    ...params,
    coverage: 'gross_v1',
    labels: 'snapshot_v1',
  });
  assert.equal(named.labels, 'snapshot_v1');
  assert.ok(named.projects[0] && 'timeLabels' in named.projects[0]);
  assert.equal(
    named.projects[0]?.timeLabels?.[0]?.name,
    'Synthetic combined project'
  );
  assert.equal(
    named.projects[0]?.fixedLabels[0]?.name,
    'Synthetic combined project'
  );
  const covered = await readProjectCombinedWageSummary(f.admin, {
    ...params,
    coverage: 'gross_v1',
  });
  assert.equal(covered.approvedGrossCents, 307000);
  assert.equal(covered.excludedGrossEarningsCents, 5000);
  assert.equal(covered.assignedCents, result.assignedCents);
  const otherCoverage = await readProjectCombinedWageSummary(
    (await quantityFixture()).admin,
    { ...params, coverage: 'gross_v1' }
  );
  assert.equal(otherCoverage.approvedGrossCents, 0);
  assert.equal(otherCoverage.excludedGrossEarningsCents, 0);
  await assert.rejects(
    readProjectCombinedWageSummary(f.contexts.worker!, params)
  );
  const foreign = await quantityFixture();
  assert.equal(
    (await readProjectCombinedWageSummary(foreign.admin, params)).payrollCount,
    0
  );
  const q = db(),
    batch = q.batch;
  const [grossSource] = await q
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, salary.id));
  let grossChanged = false;
  q.batch = async function (statements: any[]) {
    if (!grossChanged && statements.length >= 12) {
      grossChanged = true;
      await q
        .update(hrPayroll)
        .set({ grossCents: grossSource.grossCents + 1 })
        .where(eq(hrPayroll.id, salary.id));
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      readProjectCombinedWageSummary(f.admin, {
        ...params,
        coverage: 'gross_v1',
      }),
      /changed/i
    );
    assert.equal(grossChanged, true);
  } finally {
    q.batch = batch;
    await q
      .update(hrPayroll)
      .set({ grossCents: grossSource.grossCents })
      .where(eq(hrPayroll.id, salary.id));
  }
  const [allocation] = await q
    .select()
    .from(hrProjectSalaryAllocation)
    .where(eq(hrProjectSalaryAllocation.lineId, line.id));
  let interleaved = false;
  q.batch = async function (statements: any[]) {
    if (!interleaved && statements.length >= 12) {
      interleaved = true;
      await q
        .update(hrProjectSalaryAllocation)
        .set({ allocationsJson: '[]' })
        .where(eq(hrProjectSalaryAllocation.id, allocation.id));
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      readProjectCombinedWageSummary(f.admin, params),
      /changed/i
    );
    assert.equal(interleaved, true);
  } finally {
    q.batch = batch;
    await q
      .update(hrProjectSalaryAllocation)
      .set({ allocationsJson: allocation.allocationsJson })
      .where(eq(hrProjectSalaryAllocation.id, allocation.id));
  }
  const [timeAllocation] = await q
    .select()
    .from(hrProjectTimeAllocation)
    .where(
      and(
        eq(hrProjectTimeAllocation.timesheetId, time.id),
        eq(hrProjectTimeAllocation.status, 'active')
      )
    );
  interleaved = false;
  q.batch = async function (statements: any[]) {
    if (!interleaved && statements.length >= 12) {
      interleaved = true;
      await q
        .update(hrProjectTimeAllocation)
        .set({ status: 'superseded' })
        .where(eq(hrProjectTimeAllocation.id, timeAllocation.id));
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      readProjectCombinedWageSummary(f.admin, params),
      /changed/i
    );
    assert.equal(interleaved, true);
  } finally {
    q.batch = batch;
    await q
      .update(hrProjectTimeAllocation)
      .set({ status: 'active' })
      .where(eq(hrProjectTimeAllocation.id, timeAllocation.id));
  }
  const [normalPayroll] = await q
    .select()
    .from(hrPayroll)
    .where(
      and(
        eq(hrPayroll.companyId, f.company.id),
        eq(hrPayroll.personId, f.person.id),
        eq(hrPayroll.status, 'approved')
      )
    );
  const [normalLine] = await q
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(
          hrPayrollCalculationLine.calculationId,
          normalPayroll.currentCalculationId!
        ),
        eq(hrPayrollCalculationLine.category, 'normal_time')
      )
    );
  const injectedLineId = randomUUID();
  interleaved = false;
  q.batch = async function (statements: any[]) {
    if (!interleaved && statements.length >= 12) {
      interleaved = true;
      // Out-of-band fault injection tests the absent-overtime guard; the normal API cannot create this row.
      await q.insert(hrPayrollCalculationLine).values({
        ...normalLine,
        id: injectedLineId,
        ordinal: 999999,
        category: 'premium_time',
        componentKey: `synthetic-extra-${injectedLineId}`,
      });
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      readProjectCombinedWageSummary(f.admin, params),
      /changed/i
    );
    assert.equal(interleaved, true);
  } finally {
    q.batch = batch;
    await q
      .delete(hrPayrollCalculationLine)
      .where(eq(hrPayrollCalculationLine.id, injectedLineId));
  }
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET: salaryGet } =
    await import('../src/routes/api/hr/project-salary-allocation');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function syntheticCookie(userId: string) {
    const token = randomUUID();
    await q.insert(session).values({
      id: token,
      token,
      userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    return {
      token,
      value: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
    };
  }
  const adminCookie = await syntheticCookie(f.admin.userId);
  const workerCookie = await syntheticCookie(f.contexts.worker!.userId);
  const url = `http://localhost:3000/api/hr/project-salary-allocation?companyId=${f.company.id}&view=combined-wage-summary&period=2030-03`;
  const request = (cookie?: string, target = url) =>
    new Request(target, { headers: cookie ? { cookie } : {} });
  assert.equal((await salaryGet({ request: request() })).status, 401);
  assert.equal(
    (await salaryGet({ request: request(workerCookie.value) })).status,
    403
  );
  assert.equal(
    (
      await salaryGet({
        request: request(
          adminCookie.value,
          url.replace(f.company.id, foreign.company.id)
        ),
      })
    ).status,
    403
  );
  const httpProbe = meter
    ? await meter.run('combined-http-2', () =>
        salaryGet({ request: request(adminCookie.value) })
      )
    : {
        result: await salaryGet({ request: request(adminCookie.value) }),
        metrics: undefined,
      };
  const response = httpProbe.result;
  if (httpProbe.metrics)
    console.log(
      'D1 combined-http-2 metrics:',
      JSON.stringify(httpProbe.metrics)
    );
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') || '', /no-store/);
  const json: any = await response.json();
  assert.equal(json.data.totalCents, 302000);
  assert.equal(json.data.fixedUnallocatedCents, 180000);
  assert.equal(json.data.normalUnallocatedCents, 667);
  assert.equal(json.data.coverage, undefined);
  assert.equal(json.data.labels, undefined);
  assert.equal(json.data.projects[0].timeLabels, undefined);
  const labelledHttp = await salaryGet({
    request: request(
      adminCookie.value,
      url + '&coverage=gross_v1&labels=snapshot_v1'
    ),
  });
  assert.equal(labelledHttp.status, 200);
  const labelledBody: any = await labelledHttp.json();
  assert.equal(labelledBody.data.labels, 'snapshot_v1');
  assert.equal(
    labelledBody.data.projects[0].timeLabels[0].name,
    'Synthetic combined project'
  );
  assert.equal(
    (
      await salaryGet({
        request: request(workerCookie.value, url + '&labels=snapshot_v1'),
      })
    ).status,
    403
  );
  const timeUrl =
    url.replace('combined-wage-summary', 'time-wage-summary') +
    '&labels=snapshot_v1';
  const timeHttp = await salaryGet({
    request: request(adminCookie.value, timeUrl),
  });
  assert.equal(timeHttp.status, 200);
  const timeBody: any = await timeHttp.json();
  assert.equal(timeBody.data.labels, 'snapshot_v1');
  assert.equal(
    timeBody.data.projects[0].labels[0].name,
    'Synthetic combined project'
  );
  const coveredHttp = await salaryGet({
    request: request(adminCookie.value, url + '&coverage=gross_v1'),
  });
  assert.equal(coveredHttp.status, 200);
  const coveredBody: any = await coveredHttp.json();
  assert.equal(coveredBody.data.approvedGrossCents, 307000);
  assert.equal(coveredBody.data.excludedGrossEarningsCents, 5000);
  const pageUrl = `http://localhost:3000/api/hr/project-salary-allocation?companyId=${f.company.id}&view=combined-wage-summary-page&period=2030-03&limit=1`;
  const labelledPage = await salaryGet({
    request: request(
      adminCookie.value,
      pageUrl + '&coverage=gross_v1&labels=snapshot_v1'
    ),
  });
  assert.equal(labelledPage.status, 200);
  assert.equal(((await labelledPage.json()) as any).data.labels, 'snapshot_v1');
  assert.equal(
    (await salaryGet({ request: request(undefined, pageUrl) })).status,
    401
  );
  assert.equal(
    (await salaryGet({ request: request(workerCookie.value, pageUrl) })).status,
    403
  );
  const pageHttpProbe = meter
    ? await meter.run('combined-page-http-1', () =>
        salaryGet({ request: request(adminCookie.value, pageUrl) })
      )
    : {
        result: await salaryGet({
          request: request(adminCookie.value, pageUrl),
        }),
        metrics: undefined,
      };
  const pageResponse = pageHttpProbe.result;
  if (pageHttpProbe.metrics)
    console.log(
      'D1 combined-page-http-1 metrics:',
      JSON.stringify(pageHttpProbe.metrics)
    );
  assert.equal(pageResponse.status, 200);
  assert.match(pageResponse.headers.get('cache-control') || '', /no-store/);
  const pageBody: any = await pageResponse.json();
  assert.equal(pageBody.data.page.fullMonth, false);
  assert.equal(pageBody.data.page.consistency, 'independent_query');
  assert.equal(pageBody.data.payrollCount, 1);
  const coveredPageResponse = await salaryGet({
    request: request(adminCookie.value, pageUrl + '&coverage=gross_v1'),
  });
  assert.equal(coveredPageResponse.status, 200);
  const coveredPage: any = await coveredPageResponse.json();
  assert.equal(
    coveredPage.data.approvedGrossCents,
    coveredPage.data.totalCents + coveredPage.data.excludedGrossEarningsCents
  );
  const next = new URL(pageUrl);
  next.searchParams.set('after', pageBody.data.page.nextCursor);
  const nextResponse = await salaryGet({
    request: request(adminCookie.value, next.href),
  });
  assert.equal(nextResponse.status, 200);
  const nextBody: any = await nextResponse.json();
  assert.equal(nextBody.data.page.nextCursor, null);
  assert.notEqual(
    nextBody.data.page.payrollIds[0],
    pageBody.data.page.payrollIds[0]
  );
  assert.equal(pageBody.data.totalCents + nextBody.data.totalCents, 302000);
  const pageRaceCookie = await syntheticCookie(f.admin.userId);
  interleaved = false;
  q.batch = async function (statements: any[]) {
    if (!interleaved && statements.length >= 11) {
      interleaved = true;
      await q.delete(session).where(eq(session.id, pageRaceCookie.token));
    }
    return batch.call(q, statements);
  };
  try {
    const deniedPage = await salaryGet({
      request: request(pageRaceCookie.value, pageUrl),
    });
    assert.equal(interleaved, true);
    assert.equal(deniedPage.status, 401);
    assert.doesNotMatch(await deniedPage.text(), /302000|121333/);
  } finally {
    q.batch = batch;
  }
  interleaved = false;
  q.batch = async function (statements: any[]) {
    if (!interleaved && statements.length >= 16) {
      interleaved = true;
      await q.delete(session).where(eq(session.id, adminCookie.token));
    }
    return batch.call(q, statements);
  };
  try {
    const denied = await salaryGet({ request: request(adminCookie.value) });
    assert.equal(interleaved, true);
    assert.equal(denied.status, 401);
    assert.doesNotMatch(await denied.text(), /302000|121333/);
  } finally {
    q.batch = batch;
  }
  // Install the review-only revision prototype solely in this isolated test DB.
  const { d1MigrationStatements } = await import('./helpers/d1-migrations');
  const candidateSql = await readFile(
    'migrations/candidates/project_wage_revision_review.sql',
    'utf8'
  );
  const statements = d1MigrationStatements(candidateSql);
  const oldGate = process.env.HR_PROJECT_WAGE_SNAPSHOT_TEST_GATE;
  const oldChainSecret = process.env.HR_PROJECT_WAGE_CHAIN_TEST_SECRET;
  try {
    for (const statement of statements) await q.run(sql.raw(statement));
    process.env.HR_PROJECT_WAGE_SNAPSHOT_TEST_GATE = '1';
    const { openCandidateWageMarker, readCandidateWagePage } =
      await import('../src/modules/hr/project-cost/report-revision-candidate');
    const marker = await openCandidateWageMarker(f.admin);
    const page = { period: '2030-03', page: { after: null, limit: 1 }, marker };
    const first = await readCandidateWagePage(f.admin, page);
    assert.ok(first.result.page?.nextCursor);
    const firstPayrollId = first.result.page!.payrollIds[0]!;
    const { hrPayrollCalculationLine } =
      await import('../src/config/db/hr-payroll-settlement-schema');
    const [firstLine] = await q
      .select({ id: hrPayrollCalculationLine.id })
      .from(hrPayrollCalculationLine)
      .innerJoin(
        hrPayrollCalculation,
        eq(hrPayrollCalculation.id, hrPayrollCalculationLine.calculationId)
      )
      .where(
        and(
          eq(hrPayrollCalculation.payrollId, firstPayrollId),
          eq(hrPayrollCalculationLine.companyId, f.company.id)
        )
      )
      .limit(1);
    assert.ok(firstLine);
    await assert.rejects(
      q.run(sql`insert or replace into hr_payroll_calculation_line
      (id,company_id,calculation_id,ordinal,component_key,type,category,amount_cents,line_json,source_keys_json)
      select ${randomUUID()},${foreign.company.id},calculation_id,ordinal,component_key,type,category,amount_cents,line_json,source_keys_json
      from hr_payroll_calculation_line where id=${firstLine.id}`),
      (error: any) => {
        let current = error;
        for (let i = 0; i < 5 && current; i++, current = current.cause)
          if (
            /cross-company replacement/i.test(
              String(current.message ?? current)
            )
          )
            return true;
        return false;
      }
    );
    assert.equal(
      (
        await q
          .select({ id: hrPayrollCalculationLine.id })
          .from(hrPayrollCalculationLine)
          .where(eq(hrPayrollCalculationLine.id, firstLine.id))
      ).length,
      1
    );
    // A lost revision trigger makes a multi-page snapshot untrustworthy even
    // if the marker still has the old value.
    const trigger = statements.find((v) =>
      v.includes('CREATE TRIGGER hr_wage_rev_08_update ')
    );
    assert.ok(trigger);
    await q.run(sql.raw('DROP TRIGGER hr_wage_rev_08_update'));
    try {
      await assert.rejects(
        readCandidateWagePage(f.admin, page),
        /changed|unavailable/i
      );
      await assert.rejects(
        openCandidateWageMarker(f.admin),
        /changed|unavailable/i
      );
      await q.run(
        sql.raw(
          'CREATE TRIGGER hr_wage_rev_08_update AFTER UPDATE ON hr_project_time_allocation BEGIN SELECT 1; END'
        )
      );
      await assert.rejects(
        readCandidateWagePage(f.admin, page),
        /changed|unavailable/i
      );
    } finally {
      await q.run(sql.raw('DROP TRIGGER IF EXISTS hr_wage_rev_08_update'));
      await q.run(sql.raw(trigger));
    }
    const second = await readCandidateWagePage(f.admin, {
      ...page,
      page: { after: first.result.page!.nextCursor, limit: 1 },
    });
    assert.equal(first.result.totalCents + second.result.totalCents, 302000);
    await assert.rejects(readCandidateWagePage(f.contexts.worker!, page));
    await openCandidateWageMarker(foreign.admin);
    await assert.rejects(readCandidateWagePage(foreign.admin, page));
    await q
      .update(hrProjectTimeAllocation)
      .set({ status: 'superseded' })
      .where(eq(hrProjectTimeAllocation.id, timeAllocation.id));
    await assert.rejects(readCandidateWagePage(f.admin, page), /changed/i);
    await q
      .update(hrProjectTimeAllocation)
      .set({ status: 'active' })
      .where(eq(hrProjectTimeAllocation.id, timeAllocation.id));
    const raceMarker = await openCandidateWageMarker(f.admin);
    let revisionRace = false;
    q.batch = async function (items: any[]) {
      if (
        !revisionRace &&
        items.some((item) =>
          item.toSQL?.().sql.includes('hr_project_wage_revision')
        )
      ) {
        revisionRace = true;
        await q
          .update(hrProjectTimeAllocation)
          .set({ status: 'superseded' })
          .where(eq(hrProjectTimeAllocation.id, timeAllocation.id));
      }
      return batch.call(q, items);
    };
    try {
      await assert.rejects(
        readCandidateWagePage(f.admin, { ...page, marker: raceMarker }),
        /changed/i
      );
      assert.equal(revisionRace, true);
    } finally {
      q.batch = batch;
      await q
        .update(hrProjectTimeAllocation)
        .set({ status: 'active' })
        .where(eq(hrProjectTimeAllocation.id, timeAllocation.id));
    }
    const beforeReset = await openCandidateWageMarker(f.admin);
    await q.run(
      sql`delete from hr_project_wage_revision where company_id = ${f.company.id}`
    );
    const afterReset = await openCandidateWageMarker(f.admin);
    assert.notEqual(beforeReset.epoch, afterReset.epoch);
    await assert.rejects(
      readCandidateWagePage(f.admin, { ...page, marker: beforeReset }),
      /changed/i
    );
    process.env.HR_PROJECT_WAGE_CHAIN_TEST_SECRET = randomUUID() + randomUUID();
    const { openCandidateWageChain, advanceCandidateWageChain } =
      await import('../src/modules/hr/project-cost/report-chain-candidate');
    const emptySession = await syntheticCookie(foreign.admin.userId);
    const emptyToken = await openCandidateWageChain(
      foreign.admin,
      '2030-03',
      emptySession.token
    );
    const emptyChain = await advanceCandidateWageChain(
      foreign.admin,
      emptySession.token,
      emptyToken
    );
    assert.ok(emptyChain.complete);
    assert.equal(emptyChain.count, 0);
    assert.equal(emptyChain.approvedGross, 0);
    assert.equal(emptyChain.excludedGrossEarnings, 0);
    const chainSession = await syntheticCookie(f.admin.userId);
    const start = await openCandidateWageChain(
      f.admin,
      '2030-03',
      chainSession.token
    );
    assert.equal(
      Buffer.from(start.split('.')[0]!, 'base64url')
        .toString()
        .includes(chainSession.token),
      false
    );
    const firstChain = await advanceCandidateWageChain(
      f.admin,
      chainSession.token,
      start
    );
    assert.equal(firstChain.complete, false);
    if (firstChain.complete) throw Error('Expected another page');
    const repeated = await advanceCandidateWageChain(
      f.admin,
      chainSession.token,
      start
    );
    assert.equal(repeated.complete, false);
    if (repeated.complete) throw Error('Expected another page');
    assert.notEqual(repeated.token, firstChain.token);
    const completed = await advanceCandidateWageChain(
      f.admin,
      chainSession.token,
      firstChain.token
    );
    assert.equal(completed.complete, true);
    if (!completed.complete) throw Error('Expected complete chain');
    assert.equal(completed.count, 2);
    assert.equal(completed.total, 302000);
    assert.equal(completed.approvedGross, 307000);
    assert.equal(completed.excludedGrossEarnings, 5000);
    assert.equal(completed.assigned, 121333);
    assert.equal(completed.unallocated, 180667);
    assert.equal(completed.fixedUnallocated, 180000);
    assert.equal(completed.normalUnallocated, 667);
    assert.equal(completed.overtimeUnallocated, 0);
    assert.equal(completed.fixedAssigned, 120000);
    assert.equal(completed.normalAssigned, 1333);
    assert.equal(completed.overtimeAssigned, 0);
    assert.equal(completed.currency, 'SGD');
    assert.equal(completed.unallocatedTie, 'first');
    assert.equal(completed.projects[0]?.id, project.id);
    assert.equal(completed.projects[0]?.timeProjectCode, 'P');
    assert.deepEqual(completed.projects[0]?.fixedLabels, [
      { code: 'P', name: 'Synthetic combined project', nameTranslations: {} },
    ]);
    assert.deepEqual(completed.projects[0]?.timeLabels, [
      { code: 'P', name: 'Synthetic combined project', nameTranslations: {} },
    ]);
    assert.deepEqual(
      await advanceCandidateWageChain(
        f.admin,
        chainSession.token,
        repeated.token
      ),
      completed
    );
    assert.deepEqual(
      await advanceCandidateWageChain(
        f.admin,
        chainSession.token,
        firstChain.token
      ),
      completed
    );
    // The token must not expose accumulated amounts, IDs, or a raw session.
    const parts = firstChain.token.split('.');
    assert.equal(parts.length, 4);
    assert.equal(parts[0], 'wage-candidate-v6');
    await assert.rejects(
      advanceCandidateWageChain(
        f.admin,
        chainSession.token,
        ['wage-candidate-v5', ...parts.slice(1)].join('.')
      ),
      /invalid or expired/i
    );
    const decoded = Buffer.from(parts[2]!, 'base64url').toString('utf8');
    for (const value of [
      f.company.id,
      f.admin.userId,
      chainSession.token,
      '"projects"',
      '"unallocated"',
    ])
      assert.equal(decoded.includes(value), false);
    for (const index of [1, 2, 3]) {
      const tampered = [...parts];
      const bytes = Buffer.from(tampered[index]!, 'base64url');
      bytes[0] = bytes[0]! ^ 1;
      tampered[index] = bytes.toString('base64url');
      await assert.rejects(
        advanceCandidateWageChain(
          f.admin,
          chainSession.token,
          tampered.join('.')
        ),
        /invalid or expired/i
      );
    }
    const beforeRotation = process.env.HR_PROJECT_WAGE_CHAIN_TEST_SECRET;
    process.env.HR_PROJECT_WAGE_CHAIN_TEST_SECRET = randomUUID() + randomUUID();
    await assert.rejects(
      advanceCandidateWageChain(f.admin, chainSession.token, firstChain.token),
      /invalid or expired/i
    );
    process.env.HR_PROJECT_WAGE_CHAIN_TEST_SECRET = beforeRotation;
    await assert.rejects(
      advanceCandidateWageChain(
        foreign.admin,
        chainSession.token,
        firstChain.token
      ),
      /invalid or expired/i
    );
    await assert.rejects(
      advanceCandidateWageChain(f.admin, workerCookie.token, firstChain.token),
      /invalid or expired/i
    );
    const now = Date.now;
    try {
      Date.now = () => now() + 16 * 60_000;
      await assert.rejects(
        advanceCandidateWageChain(
          f.admin,
          chainSession.token,
          firstChain.token
        ),
        /invalid or expired/i
      );
    } finally {
      Date.now = now;
    }
    await q
      .update(hrProjectTimeAllocation)
      .set({ status: 'superseded' })
      .where(eq(hrProjectTimeAllocation.id, timeAllocation.id));
    await assert.rejects(
      advanceCandidateWageChain(f.admin, chainSession.token, firstChain.token),
      /changed/i
    );
    await q
      .update(hrProjectTimeAllocation)
      .set({ status: 'active' })
      .where(eq(hrProjectTimeAllocation.id, timeAllocation.id));
    const revoked = await openCandidateWageChain(
      f.admin,
      '2030-03',
      chainSession.token
    );
    await q.delete(session).where(eq(session.id, chainSession.token));
    await assert.rejects(
      advanceCandidateWageChain(f.admin, chainSession.token, revoked),
      /sign in/i
    );
    await q.run(
      sql.raw('ALTER TABLE hr_project_wage_revision ADD COLUMN unexpected TEXT')
    );
    await assert.rejects(
      openCandidateWageMarker(f.admin),
      /changed|unavailable/i
    );
    process.env.HR_PROJECT_WAGE_SNAPSHOT_TEST_GATE = '0';
    await assert.rejects(openCandidateWageMarker(f.admin), /unavailable/i);
  } finally {
    if (oldGate === undefined)
      delete process.env.HR_PROJECT_WAGE_SNAPSHOT_TEST_GATE;
    else process.env.HR_PROJECT_WAGE_SNAPSHOT_TEST_GATE = oldGate;
    if (oldChainSecret === undefined)
      delete process.env.HR_PROJECT_WAGE_CHAIN_TEST_SECRET;
    else process.env.HR_PROJECT_WAGE_CHAIN_TEST_SECRET = oldChainSecret;
    for (let i = 0; i < 22; i++)
      for (const action of ['insert', 'update', 'delete'])
        await q.run(
          sql.raw(
            `DROP TRIGGER IF EXISTS hr_wage_rev_${String(i).padStart(2, '0')}_${action}`
          )
        );
    for (let i = 0; i < 22; i++)
      await q.run(
        sql.raw(
          `DROP TRIGGER IF EXISTS hr_wage_cross_tenant_${String(i).padStart(2, '0')}`
        )
      );
    await q.run(sql.raw('DROP TRIGGER IF EXISTS hr_wage_rev_company_update'));
    await q.run(sql.raw('DROP TABLE IF EXISTS hr_project_wage_revision'));
  }
});

test('approved fixed salary stays unallocated until HR with payroll authority assigns projects', async () => {
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const { hrProjectSalaryAllocation } =
    await import('../src/config/db/hr-project-cost-schema');
  const { saveProjectCostCatalog } =
    await import('../src/modules/hr/project-cost/catalog');
  const {
    readProjectSalaryAllocation,
    saveProjectSalaryAllocation,
    checkProjectSalaryReceipt,
  } = await import('../src/modules/hr/project-cost/salary-allocation');
  const f = await fixture(),
    foreign = await fixture();
  const v = intent(f);
  v.manualLines = [
    {
      key: 'synthetic-reimbursement',
      kind: 'reimbursement',
      label: 'Synthetic reimbursement',
      amountCents: 1200,
      employeeExplanation: 'Synthetic',
      managementReason: 'Synthetic',
    },
  ];
  const payroll = await draft(f, v);
  const draftDetail = await detail(f, payroll.id);
  const [line] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(hrPayrollCalculationLine.calculationId, draftDetail.calculationId!),
        eq(hrPayrollCalculationLine.category, 'monthly_salary')
      )
    );
  assert.ok(line);
  const [reimbursement] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(hrPayrollCalculationLine.calculationId, draftDetail.calculationId!),
        eq(hrPayrollCalculationLine.category, 'reimbursement')
      )
    );
  assert.ok(reimbursement);
  await assert.rejects(
    readProjectSalaryAllocation(f.admin, {
      payrollId: payroll.id,
      lineId: line.id,
    }),
    /approved standalone/
  );
  await approve(f, payroll);
  await assert.rejects(
    readProjectSalaryAllocation(f.admin, {
      payrollId: payroll.id,
      lineId: reimbursement.id,
    }),
    /invalid|inconsistent/
  );
  const before = await readProjectSalaryAllocation(f.admin, {
    payrollId: payroll.id,
    lineId: line.id,
  });
  assert.equal(before.source.amountCents, 300000);
  assert.equal(before.unallocatedCents, 300000);
  assert.equal(before.revision, 0);
  assert.deepEqual(before.allocations, []);
  await assert.rejects(
    readProjectSalaryAllocation(f.contexts.worker!, {
      payrollId: payroll.id,
      lineId: line.id,
    }),
    /Permission denied/
  );
  await assert.rejects(
    readProjectSalaryAllocation(foreign.admin, {
      payrollId: payroll.id,
      lineId: line.id,
    })
  );
  const mkProject = (ctx: typeof f.admin, code: string) =>
    saveProjectCostCatalog(ctx, {
      kind: 'project',
      version: 0,
      status: 'active',
      code,
      name: 'Synthetic project ' + code,
      idempotencyKey: randomUUID(),
    });
  const projectA = await mkProject(f.admin, 'A'),
    projectB = await mkProject(f.admin, 'B'),
    foreignProject = await mkProject(foreign.admin, 'Z');
  const base = {
    payrollId: payroll.id,
    lineId: line.id,
    expectedPayrollVersion: before.payrollVersion,
    expectedRevision: 0,
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    saveProjectSalaryAllocation(f.admin, {
      ...base,
      allocations: [{ projectId: projectA.id, amountCents: 300001 }],
    }),
    /exceeds/
  );
  await assert.rejects(
    saveProjectSalaryAllocation(f.admin, {
      ...base,
      idempotencyKey: randomUUID(),
      allocations: [{ projectId: foreignProject.id, amountCents: 1 }],
    }),
    /active projects/
  );
  const data = {
    ...base,
    allocations: [
      { projectId: projectA.id, amountCents: 120000 },
      { projectId: projectB.id, amountCents: 50000 },
    ],
  };
  assert.deepEqual(
    await checkProjectSalaryReceipt(f.admin, {
      requestKey: data.idempotencyKey,
    }),
    { outcome: 'unresolved' }
  );
  const first = await saveProjectSalaryAllocation(f.admin, data);
  assert.deepEqual(
    await checkProjectSalaryReceipt(f.admin, {
      requestKey: data.idempotencyKey,
    }),
    { outcome: 'confirmed' }
  );
  assert.deepEqual(
    await checkProjectSalaryReceipt(foreign.admin, {
      requestKey: data.idempotencyKey,
    }),
    { outcome: 'unresolved' }
  );
  assert.deepEqual(
    await checkProjectSalaryReceipt(f.contexts.finance!, {
      requestKey: data.idempotencyKey,
    }),
    { outcome: 'unresolved' }
  );
  await assert.rejects(
    checkProjectSalaryReceipt(f.contexts.worker!, {
      requestKey: data.idempotencyKey,
    }),
    /Permission denied/
  );
  assert.deepEqual(await saveProjectSalaryAllocation(f.admin, data), first);
  const after = await readProjectSalaryAllocation(f.admin, {
    payrollId: payroll.id,
    lineId: line.id,
  });
  assert.equal(after.revision, 1);
  assert.equal(after.unallocatedCents, 130000);
  assert.deepEqual(
    after.allocations.map((x) => x.amountCents),
    [120000, 50000]
  );
  await assert.rejects(
    saveProjectSalaryAllocation(f.admin, {
      ...data,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  await saveProjectSalaryAllocation(f.admin, {
    ...data,
    expectedRevision: 1,
    idempotencyKey: randomUUID(),
    allocations: [],
  });
  assert.deepEqual(
    await checkProjectSalaryReceipt(f.admin, {
      requestKey: data.idempotencyKey,
    }),
    { outcome: 'confirmed' }
  );
  const reverted = await readProjectSalaryAllocation(f.admin, {
    payrollId: payroll.id,
    lineId: line.id,
  });
  assert.equal(reverted.unallocatedCents, 300000);
  const history = await db()
    .select()
    .from(hrProjectSalaryAllocation)
    .where(eq(hrProjectSalaryAllocation.lineId, line.id));
  assert.equal(history.length, 2);
  assert.equal(history.filter((x: any) => x.status === 'active').length, 1);
  assert.equal((await detail(f, payroll.id)).totals.grossCents, 301200);
  // Simulate an inconsistent database line; a missing or changed source is never zero.
  await db()
    .update(hrPayrollCalculationLine)
    .set({ amountCents: 299999 })
    .where(eq(hrPayrollCalculationLine.id, line.id));
  await assert.rejects(
    readProjectSalaryAllocation(f.admin, {
      payrollId: payroll.id,
      lineId: line.id,
    }),
    /inconsistent/
  );
});

test('HR fixed salary project authority is opt-in, tenant-scoped and does not grant payroll management', async () => {
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const { hrTenantRolePolicy } =
    await import('../src/config/db/hr-tenant-templates-schema');
  const { saveTenantRole } =
    await import('../src/modules/hr/tenant-templates/service');
  const { permissionsForRole } = await import('../src/config/hr/permissions');
  const { getContext } = await import('../src/modules/hr/core');
  const { saveProjectCostCatalog } =
    await import('../src/modules/hr/project-cost/catalog');
  const {
    readProjectSalaryAllocation,
    saveProjectSalaryAllocation,
    checkProjectSalaryReceipt,
  } = await import('../src/modules/hr/project-cost/salary-allocation');
  const f = await fixture(),
    foreign = await fixture(),
    payroll = await draft(f);
  await approve(f, payroll);
  const d = await detail(f, payroll.id);
  const [line] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(hrPayrollCalculationLine.calculationId, d.calculationId!),
        eq(hrPayrollCalculationLine.category, 'monthly_salary')
      )
    );
  const input = { payrollId: payroll.id, lineId: line.id };
  await assert.rejects(
    readProjectSalaryAllocation(f.contexts.hr!, input),
    /Permission denied/
  );
  await saveTenantRole(f.admin, {
    role: 'hr',
    version: 0,
    permissions: [...permissionsForRole('hr'), 'project_salary.manage'],
  });
  const hr = await getContext(f.contexts.hr!.userId, f.company.id);
  assert.equal(hr.permissions.includes('project_salary.manage'), true);
  assert.equal(hr.permissions.includes('finance.read'), false);
  assert.equal(hr.permissions.includes('payroll.write'), false);
  await assert.rejects(detail(f, payroll.id, hr), /Permission denied/);
  await assert.rejects(
    readProjectSalaryAllocation(foreign.contexts.hr!, input),
    /Permission denied/
  );
  await saveTenantRole(foreign.admin, {
    role: 'hr',
    version: 0,
    permissions: [...permissionsForRole('hr'), 'project_salary.manage'],
  });
  const foreignHr = await getContext(
    foreign.contexts.hr!.userId,
    foreign.company.id
  );
  await assert.rejects(
    readProjectSalaryAllocation(foreignHr, input),
    /not found/i
  );
  const before = await readProjectSalaryAllocation(hr, input);
  const project = await saveProjectCostCatalog(f.admin, {
    kind: 'project',
    version: 0,
    status: 'active',
    code: 'HR',
    name: 'Synthetic HR project',
    idempotencyKey: randomUUID(),
  });
  const data = {
    ...input,
    expectedPayrollVersion: before.payrollVersion,
    expectedRevision: 0,
    allocations: [{ projectId: project.id, amountCents: 12345 }],
    idempotencyKey: randomUUID(),
  };
  await saveProjectSalaryAllocation(hr, data);
  assert.equal(
    (await readProjectSalaryAllocation(hr, input)).unallocatedCents,
    287655
  );
  assert.deepEqual(
    await checkProjectSalaryReceipt(hr, { requestKey: data.idempotencyKey }),
    { outcome: 'confirmed' }
  );
  const q = db(),
    batch = q.batch;
  const revokedRequest = {
    ...data,
    expectedRevision: 1,
    idempotencyKey: randomUUID(),
    allocations: [],
  };
  let revoked = false;
  q.batch = async function (statements: any[]) {
    if (!revoked) {
      revoked = true;
      await q
        .update(hrTenantRolePolicy)
        .set({
          permissionsJson: JSON.stringify(permissionsForRole('hr')),
          version: 2,
        })
        .where(
          and(
            eq(hrTenantRolePolicy.companyId, f.company.id),
            eq(hrTenantRolePolicy.role, 'hr')
          )
        );
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      saveProjectSalaryAllocation(hr, revokedRequest),
      /changed/i
    );
    assert.equal(revoked, true);
  } finally {
    q.batch = batch;
  }
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, revokedRequest.idempotencyKey))
    ).length,
    0
  );
  await assert.rejects(
    readProjectSalaryAllocation(hr, input),
    /Permission denied|changed/
  );
  await assert.rejects(
    checkProjectSalaryReceipt(hr, { requestKey: data.idempotencyKey }),
    /Permission denied|changed/
  );
  await assert.rejects(
    saveProjectSalaryAllocation(hr, data),
    /Permission denied|changed/
  );
});

test('HR payroll picker restricts discovery to eligible payrolls and rejects stale employee labels', async () => {
  const { hrPerson, hrEmployeeLogin } =
    await import('../src/config/db/hr-core-schema');
  const { saveTenantRole } =
    await import('../src/modules/hr/tenant-templates/service');
  const { permissionsForRole } = await import('../src/config/hr/permissions');
  const { getContext } = await import('../src/modules/hr/core');
  const { listProjectSalaryPayrolls } =
    await import('../src/modules/hr/project-cost/salary-allocation');
  const f = await fixture(),
    foreign = await fixture(),
    payroll = await draft(f),
    other = await draft(foreign);
  await approve(f, payroll);
  await approve(foreign, other);
  const params = { period: '2030-03', search: '', limit: 1 };
  await assert.rejects(
    listProjectSalaryPayrolls(f.contexts.hr!, params),
    /Permission denied/
  );
  await saveTenantRole(f.admin, {
    role: 'hr',
    version: 0,
    permissions: [...permissionsForRole('hr'), 'project_salary.manage'],
  });
  const hr = await getContext(f.contexts.hr!.userId, f.company.id);
  const result = await listProjectSalaryPayrolls(hr, params);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].id, payroll.id);
  assert.equal(result.items[0].name, 'Synthetic worker');
  assert.equal(result.nextCursor, null);
  assert.equal(JSON.stringify(result).includes('300000'), false);
  assert.equal(
    (await listProjectSalaryPayrolls(hr, { ...params, search: 'SYNTHETIC' }))
      .items.length,
    1
  );
  assert.equal(
    (await listProjectSalaryPayrolls(hr, { ...params, search: 'no-such-name' }))
      .items.length,
    0
  );
  assert.equal(
    (await listProjectSalaryPayrolls(hr, { ...params, period: '2030-04' }))
      .items.length,
    0
  );
  await db().insert(hrEmployeeLogin).values({
    id: randomUUID(),
    companyId: f.company.id,
    personId: f.person.id,
    userId: f.ids.worker!,
    employeeNumber: 'SYN-101',
    createdAt: Date.now(),
    createdBy: f.admin.userId,
  });
  const byNumber = await listProjectSalaryPayrolls(hr, {
    ...params,
    search: 'SYN-101',
  });
  assert.equal(byNumber.items[0].employeeNumber, 'SYN-101');
  // Synthetic cloned records exercise cursor boundaries only, not calculation validity.
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const [originalPayroll] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  const [originalCalc] = await db()
    .select()
    .from(hrPayrollCalculation)
    .where(eq(hrPayrollCalculation.id, originalPayroll.currentCalculationId!));
  const [originalLine] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(hrPayrollCalculationLine.calculationId, originalCalc.id),
        eq(hrPayrollCalculationLine.category, 'monthly_salary')
      )
    );
  const cloneId = randomUUID(),
    cloneCalc = randomUUID();
  await db()
    .insert(hrPayroll)
    .values({
      ...originalPayroll,
      id: cloneId,
      currentCalculationId: null,
      currency: 'USD',
    });
  await db()
    .insert(hrPayrollCalculation)
    .values({ ...originalCalc, id: cloneCalc, payrollId: cloneId });
  await db()
    .insert(hrPayrollCalculationLine)
    .values({ ...originalLine, id: randomUUID(), calculationId: cloneCalc });
  await db()
    .update(hrPayroll)
    .set({ currentCalculationId: cloneCalc })
    .where(eq(hrPayroll.id, cloneId));
  assert.equal((await listProjectSalaryPayrolls(hr, params)).items.length, 1);
  await db()
    .update(hrPayroll)
    .set({ currency: 'SGD' })
    .where(eq(hrPayroll.id, cloneId));
  const firstPage = await listProjectSalaryPayrolls(hr, params);
  assert.ok(firstPage.nextCursor);
  const secondPage = await listProjectSalaryPayrolls(hr, {
    ...params,
    after: firstPage.nextCursor!,
  });
  assert.deepEqual(
    new Set([...firstPage.items, ...secondPage.items].map((x) => x.id)),
    new Set([payroll.id, cloneId])
  );
  assert.equal(secondPage.nextCursor, null);
  const q = db(),
    batch = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q
        .update(hrPerson)
        .set({ fullName: 'Changed synthetic name' })
        .where(eq(hrPerson.id, f.person.id));
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(listProjectSalaryPayrolls(hr, params), /changed/i);
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
  assert.equal(
    (await listProjectSalaryPayrolls(hr, params)).items[0].name,
    'Changed synthetic name'
  );
});

test('fixed salary summary conserves assigned and unassigned amounts and rejects stale allocations', async () => {
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const { hrProjectSalaryAllocation } =
    await import('../src/config/db/hr-project-cost-schema');
  const { saveProjectCostCatalog } =
    await import('../src/modules/hr/project-cost/catalog');
  const { saveProjectSalaryAllocation } =
    await import('../src/modules/hr/project-cost/salary-allocation');
  const { readProjectFixedSalarySummary } =
    await import('../src/modules/hr/project-cost/salary-summary');
  const f = await fixture(),
    foreign = await fixture(),
    v = intent(f);
  v.manualLines = [
    {
      key: 'synthetic-reimbursement',
      kind: 'reimbursement',
      label: 'Synthetic reimbursement',
      amountCents: 1200,
      employeeExplanation: 'Synthetic',
      managementReason: 'Synthetic',
    },
  ];
  const payroll = await draft(f, v);
  await approve(f, payroll);
  const d = await detail(f, payroll.id);
  const [line] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(hrPayrollCalculationLine.calculationId, d.calculationId!),
        eq(hrPayrollCalculationLine.category, 'monthly_salary')
      )
    );
  const params = { period: '2030-03' };
  const empty = await readProjectFixedSalarySummary(f.admin, params);
  assert.equal(empty.partial, true);
  assert.equal(empty.fixedCents, 300000);
  assert.equal(empty.unallocatedCents, 300000);
  assert.equal(empty.assignedCents, 0);
  assert.equal(empty.includedPayrollCount, 1);
  assert.equal(empty.fixedLineCount, 1);
  const [original] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payroll.id));
  await db()
    .insert(hrPayroll)
    .values({
      ...original,
      id: randomUUID(),
      currentCalculationId: null,
      currency: 'USD',
    });
  await db()
    .insert(hrPayroll)
    .values({
      ...original,
      id: randomUUID(),
      currentCalculationId: null,
      status: 'draft',
    });
  const partial = await readProjectFixedSalarySummary(f.admin, params);
  assert.equal(partial.approvedPayrollCount, 2);
  assert.equal(partial.outsideScopePayrollCount, 1);
  assert.equal(partial.fixedCents, 300000);
  assert.equal(
    (await readProjectFixedSalarySummary(foreign.admin, params))
      .approvedPayrollCount,
    0
  );
  await assert.rejects(
    readProjectFixedSalarySummary(f.contexts.worker!, params),
    /Permission denied/
  );
  await assert.rejects(
    readProjectFixedSalarySummary(f.contexts.hr!, params),
    /Permission denied/
  );
  const { saveTenantRole } =
    await import('../src/modules/hr/tenant-templates/service');
  const { getContext } = await import('../src/modules/hr/core');
  const { permissionsForRole } = await import('../src/config/hr/permissions');
  await saveTenantRole(f.admin, {
    role: 'hr',
    version: 0,
    permissions: [...permissionsForRole('hr'), 'project_salary.manage'],
  });
  const hr = await getContext(f.contexts.hr!.userId, f.company.id);
  assert.equal(
    (await readProjectFixedSalarySummary(hr, params)).fixedCents,
    300000
  );
  const mk = (code: string) =>
    saveProjectCostCatalog(f.admin, {
      kind: 'project',
      version: 0,
      status: 'active',
      code,
      name: 'Synthetic ' + code,
      idempotencyKey: randomUUID(),
    });
  const a = await mk('A'),
    b = await mk('B');
  await saveProjectSalaryAllocation(f.admin, {
    payrollId: payroll.id,
    lineId: line.id,
    expectedPayrollVersion: d.version,
    expectedRevision: 0,
    allocations: [
      { projectId: a.id, amountCents: 120000 },
      { projectId: b.id, amountCents: 50000 },
    ],
    idempotencyKey: randomUUID(),
  });
  const result = await readProjectFixedSalarySummary(f.admin, params);
  assert.equal(result.fixedCents, 300000);
  assert.equal(result.assignedCents, 170000);
  assert.equal(result.unallocatedCents, 130000);
  assert.deepEqual(
    new Map(result.projects.map((p) => [p.projectId, p.amountCents])),
    new Map([
      [a.id, 120000],
      [b.id, 50000],
    ])
  );
  assert.equal((await detail(f, payroll.id)).totals.grossCents, 301200);
  const q = db(),
    batch = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q
        .update(hrProjectSalaryAllocation)
        .set({ allocationsJson: '[]' })
        .where(eq(hrProjectSalaryAllocation.lineId, line.id));
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      readProjectFixedSalarySummary(f.admin, params),
      /changed/i
    );
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
});

test('fixed salary summary rejects an oversized month rather than truncating it', async () => {
  const { readProjectFixedSalarySummary } =
    await import('../src/modules/hr/project-cost/salary-summary');
  const f = await fixture(),
    q = db(),
    ids = Array.from({ length: 200 }, () => randomUUID()),
    now = Date.now();
  const insert = (values: string[]) =>
    q.run(sql`insert into hr_payroll (id,company_id,person_id,period,gross_cents,status,created_at,updated_at,created_by)
    select value,${f.company.id},${f.person.id},'2030-03',0,'approved',${now},${now},${f.admin.userId} from json_each(${JSON.stringify(values)})`);
  await insert(ids);
  const bounded = await readProjectFixedSalarySummary(f.admin, {
    period: '2030-03',
  });
  assert.equal(bounded.approvedPayrollCount, 200);
  assert.equal(bounded.outsideScopePayrollCount, 200);
  assert.equal(bounded.partial, true);
  await insert([randomUUID()]);
  await assert.rejects(
    readProjectFixedSalarySummary(f.admin, { period: '2030-03' }),
    /Too many approved payrolls/
  );
});

test('fixed salary HTTP rechecks login before writing or returning private amounts', async () => {
  const { session } = await import('../src/config/db/schema');
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const { hrProjectSalaryAllocation } =
    await import('../src/config/db/hr-project-cost-schema');
  const { saveProjectCostCatalog } =
    await import('../src/modules/hr/project-cost/catalog');
  const { getAuth } = await import('../src/core/auth');
  const { GET, POST } =
    await import('../src/routes/api/hr/project-salary-allocation');
  const { POST: receiptPost } =
    await import('../src/routes/api/hr/project-salary-receipt');
  const f = await fixture(),
    payroll = await draft(f);
  await approve(f, payroll);
  const current = await detail(f, payroll.id);
  const [line] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(hrPayrollCalculationLine.calculationId, current.calculationId!),
        eq(hrPayrollCalculationLine.category, 'monthly_salary')
      )
    );
  const project = await saveProjectCostCatalog(f.admin, {
    kind: 'project',
    version: 0,
    status: 'active',
    code: 'P',
    name: 'Synthetic project',
    idempotencyKey: randomUUID(),
  });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const q = db();
  const signIn = async (userId = f.admin.userId) => {
    const token = randomUUID();
    await q.insert(session).values({
      id: token,
      token,
      userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    return {
      token,
      cookie: `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
    };
  };
  const query = `companyId=${f.company.id}&payrollId=${payroll.id}`;
  const get = (cookie: string) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/project-salary-allocation?${query}`,
        { headers: { cookie } }
      ),
    });
  const data = {
    payrollId: payroll.id,
    lineId: line.id,
    expectedPayrollVersion: current.version,
    expectedRevision: 0,
    allocations: [{ projectId: project.id, amountCents: 100000 }],
    idempotencyKey: randomUUID(),
  };
  const post = (cookie: string) =>
    POST({
      request: new Request(
        'http://localhost:3000/api/hr/project-salary-allocation',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ companyId: f.company.id, data }),
        }
      ),
    });
  const receipt = (cookie: string) =>
    receiptPost({
      request: new Request(
        'http://localhost:3000/api/hr/project-salary-receipt',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            companyId: f.company.id,
            requestKey: data.idempotencyKey,
          }),
        }
      ),
    });
  const signed = await signIn();
  const projects = await GET({
    request: new Request(
      `http://localhost:3000/api/hr/project-salary-allocation?companyId=${f.company.id}&view=projects&limit=100`,
      { headers: { cookie: signed.cookie } }
    ),
  });
  assert.equal(projects.status, 200);
  assert.equal((await projects.json()).data.items[0].id, project.id);
  const finance = await signIn(f.contexts.finance!.userId);
  const worker = await signIn(f.contexts.worker!.userId);
  const getProjects = (cookie: string) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/project-salary-allocation?companyId=${f.company.id}&view=projects&limit=100`,
        { headers: { cookie } }
      ),
    });
  assert.equal((await getProjects(finance.cookie)).status, 200);
  assert.equal((await getProjects(worker.cookie)).status, 403);
  const baseline = await get(signed.cookie);
  assert.equal(baseline.status, 200);
  assert.match(baseline.headers.get('cache-control') || '', /no-store/);
  const items = (await baseline.json()).data.items;
  assert.equal(items.length, 1);
  assert.equal(items[0].source.lineId, line.id);
  assert.equal(items[0].unallocatedCents, 300000);
  const original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q.delete(session).where(eq(session.id, signed.token));
    }
    return original.call(q, statements);
  };
  try {
    const result = await post(signed.cookie);
    assert.equal(injected, true);
    assert.equal(result.status, 401);
    assert.equal(
      (
        await q
          .select()
          .from(hrProjectSalaryAllocation)
          .where(eq(hrProjectSalaryAllocation.lineId, line.id))
      ).length,
      0
    );
    assert.equal(
      (
        await q
          .select()
          .from(hrOperationReceipt)
          .where(eq(hrOperationReceipt.requestKey, data.idempotencyKey))
      ).length,
      0
    );
  } finally {
    q.batch = original;
  }
  const retry = await signIn();
  const saved = await post(retry.cookie);
  assert.equal(saved.status, 200);
  const confirmed = await receipt(retry.cookie);
  assert.equal(confirmed.status, 200);
  assert.match(confirmed.headers.get('cache-control') || '', /no-store/);
  assert.deepEqual((await confirmed.json()).data, { outcome: 'confirmed' });
  assert.equal((await receipt(worker.cookie)).status, 403);
  const replay = await post(retry.cookie);
  assert.deepEqual((await replay.json()).data, (await saved.json()).data);
  assert.equal(
    (
      await q
        .select()
        .from(hrProjectSalaryAllocation)
        .where(eq(hrProjectSalaryAllocation.lineId, line.id))
    ).length,
    1
  );
  const currentSession = await signIn();
  injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q.delete(session).where(eq(session.id, currentSession.token));
    }
    return original.call(q, statements);
  };
  try {
    const result = await get(currentSession.cookie);
    assert.equal(injected, true);
    assert.equal(result.status, 401);
    assert.equal((await result.text()).includes('300000'), false);
  } finally {
    q.batch = original;
  }
  const receiptSession = await signIn();
  injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q.delete(session).where(eq(session.id, receiptSession.token));
    }
    return original.call(q, statements);
  };
  try {
    const result = await receipt(receiptSession.cookie);
    assert.equal(injected, true);
    assert.equal(result.status, 401);
    assert.doesNotMatch(await result.text(), /confirmed/);
  } finally {
    q.batch = original;
  }
  const summarySession = await signIn();
  injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q.delete(session).where(eq(session.id, summarySession.token));
    }
    return original.call(q, statements);
  };
  try {
    const result = await GET({
      request: new Request(
        `http://localhost:3000/api/hr/project-salary-allocation?companyId=${f.company.id}&view=fixed-summary&period=2030-03`,
        { headers: { cookie: summarySession.cookie } }
      ),
    });
    assert.equal(injected, true);
    assert.equal(result.status, 401);
    assert.doesNotMatch(await result.text(), /300000|100000/);
  } finally {
    q.batch = original;
  }
  const guardSession = await signIn();
  injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q
        .delete(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, data.idempotencyKey));
    }
    return original.call(q, statements);
  };
  try {
    const result = await receipt(guardSession.cookie);
    assert.equal(injected, true);
    assert.notEqual(result.status, 200);
    assert.doesNotMatch(await result.text(), /confirmed/);
  } finally {
    q.batch = original;
  }
});

test('fixed salary allocation rejects a changed payroll or archived project before committing', async () => {
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const { hrProjectSalaryAllocation, hrProjectCostProject } =
    await import('../src/config/db/hr-project-cost-schema');
  const { saveProjectCostCatalog } =
    await import('../src/modules/hr/project-cost/catalog');
  const { readProjectSalaryAllocation, saveProjectSalaryAllocation } =
    await import('../src/modules/hr/project-cost/salary-allocation');
  for (const change of ['payroll', 'project'] as const) {
    const f = await fixture(),
      payroll = await draft(f);
    await approve(f, payroll);
    const d = await detail(f, payroll.id);
    const [line] = await db()
      .select()
      .from(hrPayrollCalculationLine)
      .where(
        and(
          eq(hrPayrollCalculationLine.calculationId, d.calculationId!),
          eq(hrPayrollCalculationLine.category, 'monthly_salary')
        )
      );
    const project = await saveProjectCostCatalog(f.admin, {
      kind: 'project',
      version: 0,
      status: 'active',
      code: 'P',
      name: 'Synthetic project',
      idempotencyKey: randomUUID(),
    });
    const before = await readProjectSalaryAllocation(f.admin, {
      payrollId: payroll.id,
      lineId: line.id,
    });
    const input = {
      payrollId: payroll.id,
      lineId: line.id,
      expectedPayrollVersion: before.payrollVersion,
      expectedRevision: 0,
      allocations: [{ projectId: project.id, amountCents: 100 }],
      idempotencyKey: randomUUID(),
    };
    const q = db(),
      original = q.batch;
    let injected = false;
    q.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        if (change === 'payroll')
          await q
            .update(hrPayroll)
            .set({ version: sql`${hrPayroll.version}+1` })
            .where(eq(hrPayroll.id, payroll.id));
        else
          await q
            .update(hrProjectCostProject)
            .set({
              status: 'archived',
              version: sql`${hrProjectCostProject.version}+1`,
            })
            .where(eq(hrProjectCostProject.id, project.id));
      }
      return original.call(q, statements);
    };
    try {
      await assert.rejects(
        saveProjectSalaryAllocation(f.admin, input),
        /changed/i
      );
      assert.equal(injected, true);
      assert.equal(
        (
          await q
            .select()
            .from(hrProjectSalaryAllocation)
            .where(eq(hrProjectSalaryAllocation.lineId, line.id))
        ).length,
        0
      );
      assert.equal(
        (
          await q
            .select()
            .from(hrOperationReceipt)
            .where(eq(hrOperationReceipt.requestKey, input.idempotencyKey))
        ).length,
        0
      );
    } finally {
      q.batch = original;
    }
  }
});

test('salary project picker pages active projects for authorized payroll staff and rejects stale pages', async () => {
  const { hrProjectCostProject } =
    await import('../src/config/db/hr-project-cost-schema');
  const { listProjectSalaryProjects } =
    await import('../src/modules/hr/project-cost/salary-allocation');
  const f = await fixture(),
    foreign = await fixture();
  const prefix = randomUUID(),
    now = Date.now();
  for (let start = 0; start < 105; start += 10) {
    const values = Array.from({ length: Math.min(10, 105 - start) }, (_, n) => {
      const i = start + n;
      return {
        id: `${prefix}-${String(i).padStart(3, '0')}`,
        companyId: f.company.id,
        code: `P${i}`,
        name: `Synthetic project ${i}`,
        status: 'active',
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
    });
    await db().insert(hrProjectCostProject).values(values);
  }
  await db().insert(hrProjectCostProject).values({
    id: randomUUID(),
    companyId: foreign.company.id,
    code: 'OTHER',
    name: 'Other company',
    status: 'active',
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  const first = await listProjectSalaryProjects(f.contexts.finance!, {
    limit: 100,
  });
  assert.equal(first.items.length, 100);
  assert.ok(first.nextCursor);
  const second = await listProjectSalaryProjects(f.contexts.finance!, {
    after: first.nextCursor,
    limit: 100,
  });
  assert.equal(second.items.length, 5);
  assert.equal(second.nextCursor, null);
  assert.equal(
    new Set([...first.items, ...second.items].map((x) => x.id)).size,
    105
  );
  await assert.rejects(
    listProjectSalaryProjects(f.contexts.worker!, { limit: 100 }),
    /Permission denied/
  );
  const q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      await q
        .update(hrProjectCostProject)
        .set({
          name: 'Changed synthetic project',
          version: sql`${hrProjectCostProject.version}+1`,
        })
        .where(eq(hrProjectCostProject.id, first.items[0]!.id));
    }
    return original.call(q, statements);
  };
  try {
    await assert.rejects(
      listProjectSalaryProjects(f.contexts.finance!, { limit: 100 }),
      /changed/i
    );
    assert.equal(injected, true);
  } finally {
    q.batch = original;
  }
});

test('payroll approval and historical reads hide short bank account masks', async () => {
  const f = await fixture();
  const { bankExportCommand: bank } =
    await import('../src/modules/hr/bank-export');
  const { hrBankBeneficiary } =
    await import('../src/config/db/hr-bank-export-schema');
  const { getOperations } =
    await import('../src/modules/hr/operations/queries');
  const beneficiary = await bank(f.admin, 'beneficiary.save', {
    personId: f.person.id,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '1234',
    accountName: 'Synthetic',
    idempotencyKey: randomUUID(),
  });
  // Simulate the mask saved by an older version, retaining the encrypted account.
  await db()
    .update(hrBankBeneficiary)
    .set({ accountMasked: '****1234' })
    .where(eq(hrBankBeneficiary.id, beneficiary.id));
  await f.time();
  const draftRow = await draft(f);
  const approved = await approve(f, draftRow);
  let [stored] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, draftRow.id));
  const saved = JSON.parse(stored.snapshotJson!);
  assert.equal(saved.frozenIdentity.beneficiary.accountMasked, '****234');
  await publish(f, approved);
  saved.frozenIdentity.beneficiary.accountMasked = '****1234';
  const historical = JSON.stringify(saved);
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: historical })
    .where(eq(hrPayroll.id, draftRow.id));
  const management = await detail(f, draftRow.id);
  const employee = await detail(f, draftRow.id, f.contexts.worker!, 'mine');
  assert.equal(
    management.frozenIdentity?.beneficiary?.accountMasked,
    '****234'
  );
  assert.equal(employee.frozenIdentity?.beneficiary?.accountMasked, '****234');
  const foreign = await quantityFixture();
  await assert.rejects(() => detail(f, draftRow.id, foreign.admin));
  const operations = await getOperations(f.admin, {
    personId: f.person.id,
    payrollRepresentation: 'windows_v2',
    settlementRepresentation: 'adjustments_v3',
  });
  const legacyProjection = operations.payrolls.find(
    (p: { id: string }) => p.id === draftRow.id
  )!;
  assert.equal(
    JSON.parse(legacyProjection.snapshotJson!).frozenIdentity.beneficiary
      .accountMasked,
    '****234'
  );
  [stored] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, draftRow.id));
  assert.equal(stored.snapshotJson, historical);
});

test('payroll approval freezes the primary account even when secondary was created first', async () => {
  const f = await fixture();
  const { bankExportCommand: bank } =
    await import('../src/modules/hr/bank-export');
  const secondary = await bank(f.admin, 'beneficiary.save', {
    personId: f.person.id,
    slot: 2,
    bankBic: 'DBSSSGSGXXX',
    bankAccount: '000123456782',
    accountName: 'Synthetic',
    idempotencyKey: randomUUID(),
  });
  const primary = await bank(f.admin, 'beneficiary.save', {
    personId: f.person.id,
    slot: 1,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '000123456781',
    accountName: 'Synthetic',
    idempotencyKey: randomUUID(),
  });
  await f.time();
  const row = await draft(f);
  await approve(f, row);
  const stored = (
    await db().select().from(hrPayroll).where(eq(hrPayroll.id, row.id))
  )[0];
  const snapshot = JSON.parse(stored.snapshotJson!);
  assert.equal(snapshot.frozenIdentity.beneficiary.id, primary.id);
  assert.notEqual(snapshot.frozenIdentity.beneficiary.id, secondary.id);
  await bank(f.admin, 'beneficiary.save', {
    id: secondary.id,
    version: 1,
    personId: f.person.id,
    slot: 2,
    bankBic: 'DBSSSGSGXXX',
    accountName: 'Synthetic updated',
    idempotencyKey: randomUUID(),
  });
  const after = (
    await db().select().from(hrPayroll).where(eq(hrPayroll.id, row.id))
  )[0];
  assert.equal(
    JSON.parse(after.snapshotJson!).frozenIdentity.beneficiary.id,
    primary.id
  );
});

test('PA02 stale same-month source/intent fingerprints reject without partial calculation or receipt', async () => {
  const f = await fixture(),
    v = intent(f),
    p = await preview(f, v);
  await f.time('2030-03-04');
  const requestKey = randomUUID();
  await assert.rejects(
    () =>
      command(f.admin, 'draft.create', {
        intent: v,
        expectedSourceFingerprint: p.sourceFingerprint,
        expectedIntentFingerprint: p.intentFingerprint,
        idempotencyKey: requestKey,
      }),
    /changed/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, requestKey))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollCalculation)
        .where(eq(hrPayrollCalculation.companyId, f.company.id))
    ).length,
    0
  );
});
test('batch candidate inspection is advisory, paginated and tenant scoped', async () => {
  const f = await fixture(),
    foreign = await fixture();
  await f.operationsCommand(f.admin, 'time.save', {
    personId: f.person.id,
    siteId: f.site.id,
    date: '2030-03-05',
    normalMinutes: 60,
    otMinutes: 0,
    breakMinutes: 0,
    startTime: '09:00',
    endTime: '10:00',
    idempotencyKey: randomUUID(),
  });
  const q = {
    view: 'batchCandidates',
    startOn: '2030-03-01',
    endOn: '2030-03-31',
    pageSize: '1',
  };
  const one = (await get(f.contexts.finance!, { ...q, page: '1' })) as any;
  const two = (await get(f.contexts.finance!, { ...q, page: '2' })) as any;
  assert.equal(one.advisoryOnly, true);
  assert.equal(one.total, 2);
  assert.equal(two.total, 2);
  const entries = [...one.items, ...two.items];
  assert.deepEqual(
    new Set(entries.map((row) => row.id)),
    new Set([f.person.id, f.other.id])
  );
  const worker = entries.find((row) => row.id === f.person.id);
  const other = entries.find((row) => row.id === f.other.id);
  assert.equal(worker.overlappingEmploymentCount, 1);
  assert.equal(worker.unapprovedTimesheetCount, 1);
  assert.equal(worker.overlappingPayrollCount, 0);
  assert.equal(other.overlappingEmploymentCount, 0);
  assert.equal(other.unapprovedTimesheetCount, 0);
  const employment = await f.coreCommand(f.admin, 'employment.save', {
    personId: f.other.id,
    employerName: 'Synthetic employer',
    startOn: '2030-01-01',
    status: 'active',
  });
  const { hrEmployment } = await import('../src/config/db/hr-core-schema');
  // Simulate a historical ended employment whose end date was never recorded.
  await db()
    .update(hrEmployment)
    .set({ status: 'ended', endOn: null })
    .where(eq(hrEmployment.id, employment.id));
  const afterUnknown = (await get(f.admin, {
    ...q,
    page: '1',
    pageSize: '20',
  })) as any;
  assert.equal(
    afterUnknown.items.find((row: any) => row.id === f.other.id)
      .unknownEndedEmploymentCount,
    1
  );
  await draft(f);
  const all = (await get(f.admin, { ...q, page: '1', pageSize: '20' })) as any;
  assert.equal(
    all.items.find((row: any) => row.id === f.person.id)
      .overlappingPayrollCount,
    1
  );
  const isolated = (await get(foreign.admin, { ...q, pageSize: '20' })) as any;
  assert.ok(
    isolated.items.every(
      (row: any) => row.id !== f.person.id && row.id !== f.other.id
    )
  );
  await assert.rejects(get(f.contexts.worker!, q), /permission/i);
  await assert.rejects(
    get(f.admin, { ...q, endOn: '2030-04-02' }),
    /date range/i
  );
  await assert.rejects(get(f.admin, { ...q, startOn: '2030-02-30' }));
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET } = await import('../src/routes/api/hr/payroll-settlement');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const cookie = async (userId: string) => {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
    return `${cookieName}=${encodeURIComponent(signed)}`;
  };
  const financeCookie = await cookie(f.ids.finance!),
    workerCookie = await cookie(f.ids.worker!);
  const http = (companyId: string, token?: string) =>
    GET({
      request: new Request(
        `http://localhost:3000/api/hr/payroll-settlement?${new URLSearchParams({ companyId, ...q })}`,
        { headers: token ? { cookie: token } : {} }
      ),
    });
  const response = await http(f.company.id, financeCookie);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  const body = (await response.json()) as any;
  assert.equal(body.data.advisoryOnly, true);
  assert.equal((await http(f.company.id)).status, 401);
  assert.equal((await http(f.company.id, workerCookie)).status, 403);
  assert.equal((await http(foreign.company.id, financeCookie)).status, 403);
});
test('management payroll list carries employee identity and freezes approved code', async () => {
  const f = await fixture();
  const { hrPerson } = await import('../src/config/db/hr-core-schema');
  const { getPayrollWindows } =
    await import('../src/modules/hr/payroll-windows');
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, f.person.id));
  const updated = await f.coreCommand(f.admin, 'person.save', {
    id: person.id,
    version: person.version,
    fullName: 'Synthetic Lee',
    personnelCode: 'QA001',
  });
  const other = await f.coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic Lee',
    personnelCode: 'QA002',
  });
  const row = await draft(f);
  assert.equal((await detail(f, row.id)).personCode, 'QA001');
  const windowDetail = (await getPayrollWindows(f.admin, {
    view: 'payroll',
    id: row.id,
    scope: 'management',
  })) as any;
  assert.equal(windowDetail.personCode, 'QA001');
  const query = { view: 'payrolls', scope: 'management', pageSize: '20' };
  let listed = (await get(f.admin, query)) as any;
  assert.equal(
    listed.items.find((item: any) => item.id === row.id).personId,
    updated.id
  );
  assert.equal(
    listed.items.find((item: any) => item.id === row.id).personCode,
    'QA001'
  );
  assert.notEqual(updated.id, other.id);
  await approve(f, row);
  await f.coreCommand(f.admin, 'person.save', {
    id: updated.id,
    version: updated.version,
    personnelCode: 'QA003',
  });
  listed = (await getPayrollWindows(f.admin, query)) as any;
  assert.equal(
    listed.items.find((item: any) => item.id === row.id).personCode,
    'QA001'
  );
  assert.equal((await detail(f, row.id)).personCode, 'QA001');
  await publish(f, row);
  const mine = (await get(f.contexts.worker!, {
    view: 'payrolls',
    scope: 'mine',
    settlementRepresentation: 'published_financial_v4',
  })) as any;
  assert.ok(mine.items.some((item: any) => item.id === row.id));
  assert.ok(
    mine.items.every((item: any) => !Object.hasOwn(item, 'personCode'))
  );
  const ownDetail = await detail(f, row.id, f.contexts.worker!, 'mine');
  assert.equal(Object.hasOwn(ownDetail, 'personCode'), false);
  await assert.rejects(
    detail(f, row.id, f.contexts.other!, 'mine'),
    (error: any) => error.status === 404
  );
  await assert.rejects(
    detail(f, row.id, f.contexts.other!, 'management'),
    (error: any) => error.status === 403
  );
  const foreign = await fixture();
  const outside = (await get(foreign.admin, query)) as any;
  assert.ok(outside.items.every((item: any) => item.id !== row.id));
  await assert.rejects(
    getPayrollWindows(foreign.admin, {
      view: 'payroll',
      id: row.id,
      scope: 'management',
    }),
    (error: any) => error.status === 404
  );
});
test('batch candidates preserve same-name employee IDs and codes across pages', async () => {
  const f = await fixture();
  const a = await f.coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic Lee',
    personnelCode: 'QA001',
  });
  const b = await f.coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic Lee',
    personnelCode: 'QA002',
  });
  const c = await f.coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic Lee',
  });
  const q = {
    view: 'batchCandidates',
    startOn: '2030-03-01',
    endOn: '2030-03-31',
    pageSize: '2',
  };
  const rows: any[] = [];
  for (let page = 1; page <= 3; page++) {
    const result = (await get(f.contexts.finance!, {
      ...q,
      page: String(page),
    })) as any;
    rows.push(...result.items);
  }
  const matches = rows.filter((row) => row.name === 'Synthetic Lee');
  assert.equal(matches.length, 3);
  assert.equal(matches.find((row) => row.id === a.id)?.personCode, 'QA001');
  assert.equal(matches.find((row) => row.id === b.id)?.personCode, 'QA002');
  assert.equal(matches.find((row) => row.id === c.id)?.personCode, '');
});
for (const route of ['payroll-settlement', 'payroll-windows'] as const)
  test(`${route} batch candidate HTTP does not return employee data after session revocation during read`, async () => {
    const f = await fixture();
    const { hrPerson } = await import('../src/config/db/hr-core-schema');
    const { session } = await import('../src/config/db/schema');
    const { getAuth } = await import('../src/core/auth');
    const { GET } =
      route === 'payroll-settlement'
        ? await import('../src/routes/api/hr/payroll-settlement')
        : await import('../src/routes/api/hr/payroll-windows');
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.admin.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
    const request = () =>
      new Request(
        `http://localhost:3000/api/hr/${route}?${new URLSearchParams({ companyId: f.company.id, view: 'batchCandidates', startOn: '2030-03-01', endOn: '2030-03-31' })}`,
        { headers: { cookie: `${cookieName}=${encodeURIComponent(signed)}` } }
      );
    const normal = await GET({ request: request() });
    assert.equal(normal.status, 200);
    assert.ok(
      ((await normal.json()) as any).data.items.some(
        (p: any) => p.id === f.person.id
      )
    );
    const database = db(),
      originalSelect = database.select;
    let injected = false;
    database.select = function (...args: any[]) {
      const builder = originalSelect.apply(database, args),
        originalFrom = builder.from;
      builder.from = function (table: unknown) {
        const query = originalFrom.call(builder, table);
        if (table === hrPerson && args[0]?.unapprovedTimesheetCount) {
          const originalThen = query.then;
          query.then = function (resolve: any, reject: any) {
            return originalThen
              .call(
                query,
                async (rows: any[]) => {
                  if (!injected) {
                    injected = true;
                    await database.delete(session).where(eq(session.id, token));
                  }
                  return rows;
                },
                reject
              )
              .then(resolve, reject);
          };
        }
        return query;
      };
      return builder;
    };
    try {
      const response = await GET({ request: request() });
      assert.equal(injected, true);
      assert.equal(response.status, 409);
      assert.equal(((await response.json()) as any).data, undefined);
    } finally {
      database.select = originalSelect;
    }
  });
test('pending timesheet is excluded from payroll and approval invalidates the earlier preview', async () => {
  const f = await fixture();
  const initial = await preview(f);
  const pending = await f.operationsCommand(f.admin, 'time.save', {
    personId: f.person.id,
    siteId: f.site.id,
    date: '2030-03-04',
    normalMinutes: 60,
    otMinutes: 0,
    breakMinutes: 0,
    startTime: '09:00',
    endTime: '10:00',
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(f.admin, 'time.submit', {
    id: pending.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const saveTime = (date: string) =>
    f.operationsCommand(f.admin, 'time.save', {
      personId: f.person.id,
      siteId: f.site.id,
      date,
      normalMinutes: 60,
      otMinutes: 0,
      breakMinutes: 0,
      startTime: '09:00',
      endTime: '10:00',
      idempotencyKey: randomUUID(),
    });
  await saveTime('2030-03-05');
  await saveTime('2030-04-01');
  const rejected = await saveTime('2030-03-06');
  await f.operationsCommand(f.admin, 'time.submit', {
    id: rejected.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(f.admin, 'time.reject', {
    id: rejected.id,
    version: 2,
    reason: 'Synthetic correction required',
    idempotencyKey: randomUUID(),
  });
  const v = intent(f),
    before = await preview(f, v);
  assert.equal(before.status, 'ready');
  assert.equal(before.sourceFingerprint, initial.sourceFingerprint);
  assert.equal(before.intentFingerprint, initial.intentFingerprint);
  assert.deepEqual(before.unapprovedTime, {
    draft: 1,
    submitted: 1,
    rejected: 1,
    other: 0,
  });
  const { unapprovedTimeSummary } =
    await import('../src/modules/hr/payroll-settlement/unapproved-time');
  const restricted = {
    ...f.admin,
    permissions: f.admin.permissions.filter((p) => p !== 'time.read'),
  };
  assert.equal(
    await unapprovedTimeSummary(
      restricted,
      f.person.id,
      '2030-03-01',
      '2030-03-31'
    ),
    null
  );
  assert.equal(
    await unapprovedTimeSummary(
      f.contexts.foreman!,
      f.person.id,
      '2030-03-01',
      '2030-03-31'
    ),
    null
  );
  assert.ok(
    !before.sources.items.some((item) => item.reference.id === pending.id)
  );
  await f.operationsCommand(f.admin, 'time.approve', {
    id: pending.id,
    version: 2,
    idempotencyKey: randomUUID(),
  });
  const requestKey = randomUUID();
  await assert.rejects(
    command(f.admin, 'draft.create', {
      intent: v,
      expectedSourceFingerprint: before.sourceFingerprint,
      expectedIntentFingerprint: before.intentFingerprint,
      idempotencyKey: requestKey,
    }),
    /changed/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, requestKey))
    ).length,
    0
  );
  const after = await preview(f, v);
  assert.deepEqual(after.unapprovedTime, {
    draft: 1,
    submitted: 0,
    rejected: 1,
    other: 0,
  });
  assert.notEqual(after.sourceFingerprint, before.sourceFingerprint);
  assert.ok(
    after.sources.items.some((item) => item.reference.id === pending.id)
  );
});
test('PA03 one person-month first insert race and old legacy command cannot create or approve parallel source salary', async () => {
  const f = await fixture(),
    v = intent(f),
    p = await preview(f),
    data = {
      intent: v,
      expectedSourceFingerprint: p.sourceFingerprint,
      expectedIntentFingerprint: p.intentFingerprint,
    };
  const results = await Promise.allSettled([
    command(f.admin, 'draft.create', { ...data, idempotencyKey: randomUUID() }),
    command(f.admin, 'draft.create', { ...data, idempotencyKey: randomUUID() }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rows = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.companyId, f.company.id));
  assert.equal(rows.length, 1);
  await assert.rejects(
    () =>
      f.operationsCommand(f.admin, 'payroll.create', {
        personId: f.person.id,
        period: '2030-03',
        grossCents: 1,
        idempotencyKey: randomUUID(),
      }),
    /regular payroll/
  );
  await assert.rejects(
    () =>
      f.operationsCommand(f.admin, 'payroll.approve', {
        id: rows[0]!.id,
        version: 1,
        ruleReviewNote: 'Cannot bypass source adoption',
      }),
    /source payroll/
  );
});
test('payroll receipt replay rejects malformed or action-incompatible objects', async () => {
  const f = await fixture();
  const i = intent(f);
  const p = await preview(f, i);
  const data = {
    intent: i,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  };
  const original = (await command(
    f.admin,
    'draft.create',
    data
  )) as PayrollSettlementMutationResult;
  const [row] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(eq(hrOperationReceipt.requestKey, data.idempotencyKey));
  assert.deepEqual(await command(f.admin, 'draft.create', data), original);
  for (const value of [
    {},
    { ...original, entity: 'policy', payrollId: null },
    { ...original, version: 0 },
    { ...original, unexpected: 'synthetic extra data' },
    { ...original, payrollId: null },
    { ...original, payrollId: 'synthetic-other-payroll' },
    { ...original, id: '' },
    { ...original, version: '1' },
    { ...original, reopenedPayrollId: original.id },
  ]) {
    await db()
      .update(hrOperationReceipt)
      .set({ resultJson: JSON.stringify(value) })
      .where(eq(hrOperationReceipt.id, row.id));
    await assert.rejects(
      command(f.admin, 'draft.create', data),
      /receipt requires review/i
    );
    await assert.rejects(
      get(f.admin, { view: 'receipt', requestKey: data.idempotencyKey }),
      /receipt requires review/i
    );
  }
  await db()
    .update(hrOperationReceipt)
    .set({ resultJson: row.resultJson })
    .where(eq(hrOperationReceipt.id, row.id));
  assert.deepEqual(await command(f.admin, 'draft.create', data), original);
  assert.deepEqual(
    await get(f.admin, { view: 'receipt', requestKey: data.idempotencyKey }),
    original
  );
});
test('disabling self payslip blocks published payroll and acknowledgement replay without disabling clock', async () => {
  const { setEmployeePayslipAccess } =
    await import('../src/modules/hr/core/employee-login');
  const { getContext } = await import('../src/modules/hr/core');
  const { hrMembership } = await import('../src/config/db/hr-core-schema');
  const f = await fixture(),
    row = await draft(f);
  await approve(f, row);
  const pub = await publish(f, row);
  const employee = f.contexts.worker!;
  const ackData = {
    publicationId: pub.id,
    publicationVersion: 1,
    acknowledgedRead: true,
    idempotencyKey: randomUUID(),
  };
  const ack = await command(employee, 'acknowledge', ackData);
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, employee.membershipId));
  const disabled = await setEmployeePayslipAccess(f.admin, {
    personId: f.person.id,
    membershipId: member.id,
    version: member.version,
    enabled: false,
  });
  await assert.rejects(command(employee, 'acknowledge', ackData), /changed/i);
  const current = await getContext(employee.userId, f.company.id);
  assert.equal(current.permissions.includes('self.clock'), true);
  await assert.rejects(
    detail(f, row.id, current, 'mine'),
    /permission denied/i
  );
  await assert.rejects(
    command(current, 'acknowledge', ackData),
    /permission denied/i
  );
  await assert.rejects(
    get(current, { view: 'receipt', requestKey: ackData.idempotencyKey }),
    /permission denied/i
  );
  assert.equal((await detail(f, row.id)).status, 'approved');
  await setEmployeePayslipAccess(f.admin, {
    personId: f.person.id,
    membershipId: member.id,
    version: disabled.version,
    enabled: true,
  });
  const enabled = await getContext(employee.userId, f.company.id);
  assert.deepEqual(await command(enabled, 'acknowledge', ackData), ack);
  assert.equal((await detail(f, row.id, enabled, 'mine')).id, row.id);
});
test('PA04 withdrawn publication hides content, old acknowledgement receipt survives, republish needs fresh acknowledgement', async () => {
  const f = await fixture(),
    row = await draft(f);
  await approve(f, row);
  const pub = await publish(f, row);
  const payload = {
      publicationId: pub.id,
      publicationVersion: 1,
      acknowledgedRead: true,
      idempotencyKey: randomUUID(),
    },
    ack = await command(f.contexts.worker!, 'acknowledge', payload);
  const [ackReceipt] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(eq(hrOperationReceipt.requestKey, payload.idempotencyKey));
  await db()
    .update(hrOperationReceipt)
    .set({ resultJson: '{}' })
    .where(eq(hrOperationReceipt.id, ackReceipt.id));
  await assert.rejects(
    command(f.contexts.worker!, 'acknowledge', payload),
    /receipt requires review/i
  );
  await assert.rejects(
    get(f.contexts.worker!, {
      view: 'receipt',
      requestKey: payload.idempotencyKey,
    }),
    /receipt requires review/i
  );
  await db()
    .update(hrOperationReceipt)
    .set({ resultJson: ackReceipt.resultJson })
    .where(eq(hrOperationReceipt.id, ackReceipt.id));
  await command(f.admin, 'publication.withdraw', {
    publicationId: pub.id,
    version: 1,
    reason: 'Synthetic withdraw',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    () => detail(f, row.id, f.contexts.worker!, 'mine'),
    /not found/
  );
  assert.deepEqual(
    await get(f.contexts.worker!, {
      view: 'receipt',
      requestKey: payload.idempotencyKey,
    }),
    ack
  );
  const next = await publish(f, row, pub.id),
    d = await detail(f, row.id, f.contexts.worker!, 'mine');
  assert.equal(d.publication!.id, next.id);
  assert.equal(d.publication!.acknowledgement, null);
  assert.equal(d.publication!.canAcknowledge, true);
});
test('PA05 published void remains readonly original amount, cannot acknowledge/new publish; reopen is separate draft', async () => {
  const f = await fixture();
  await f.time();
  const row = await draft(f);
  await approve(f, row);
  await publish(f, row);
  const d = await detail(f, row.id);
  const reopen = {
    id: row.id,
    version: d.version,
    reason: 'Synthetic reopen',
    idempotencyKey: randomUUID(),
  };
  const v = (await command(
    f.contexts.finance!,
    'voidAndReopen',
    reopen
  )) as PayrollSettlementMutationResult;
  assert.deepEqual(
    await command(f.contexts.finance!, 'voidAndReopen', reopen),
    v
  );
  assert.deepEqual(
    await get(f.contexts.finance!, {
      view: 'receipt',
      requestKey: reopen.idempotencyKey,
    }),
    v
  );
  const own = await detail(f, row.id, f.contexts.worker!, 'mine');
  assert.equal(own.status, 'void');
  assert.equal(own.totals.netCents, 300000);
  // V4 employee reads deliberately hide live settlement; the authorized
  // management view still proves the voided payroll cannot be paid.
  assert.equal(own.currentPayment.status, 'unavailable');
  assert.equal(own.currentPayment.outstandingCents, null);
  const managedVoid = await detail(f, row.id);
  assert.equal(managedVoid.currentPayment.status, 'not_payable');
  assert.equal(managedVoid.currentPayment.outstandingCents, 0);
  assert.equal(own.publication!.canAcknowledge, false);
  const next = await detail(f, v.reopenedPayrollId!);
  assert.equal(next.status, 'draft');
  assert.equal(next.replacesPayrollId, row.id);
  assert.equal(next.sourceCurrent, true);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollSourceClaim)
        .where(
          and(
            eq(hrPayrollSourceClaim.payrollId, row.id),
            eq(hrPayrollSourceClaim.status, 'active')
          )
        )
    ).length,
    0
  );
});
test('PA06 policy rate revisions and confirmed employment days prorate once; deduction outside employment is blocked', async () => {
  const f = await fixture();
  const definition = monthlyPayrollPolicy();
  definition.effectiveFrom = '2030-03-16';
  definition.base = {
    kind: 'monthly_salary',
    amountCents: 600000,
    proration: 'calendar_days',
    eligibleDays: 'confirmed_employment',
    rounding: 'half_up',
  };
  const policies = (await get(f.admin, {
    view: 'policies',
    personId: f.person.id,
  })) as { items: Array<{ id: string; version: number }> };
  const row = (await command(f.admin, 'policy.save', {
    id: policies.items[0]!.id,
    version: policies.items[0]!.version,
    personId: f.person.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await command(f.admin, 'policy.publish', {
    id: row.id,
    version: row.version,
    expectedLatestPublishedId: policies.items[0]!.id,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const p = await preview(f);
  assert.equal(
    p.totals!.grossCents,
    Math.round((300000 * 15) / 31) + Math.round((600000 * 16) / 31)
  );
  const invalid = {
    ...intent(f),
    period: '2030-04',
    absenceDays: [
      {
        date: '2030-04-01',
        intervals: [{ startMinute: 0, endMinute: 60 }],
        employeeExplanation: 'Explicit synthetic absence',
        managementReason: 'Outside ended employment',
      },
    ],
  };
  definition.effectiveFrom = '2030-04-01';
  if (definition.deductions.kind === 'explicit_coverage')
    definition.deductions.absence = {
      enabled: true,
      rate: {
        currency: 'SGD',
        minorUnits: 1,
        per: { numerator: 1, denominator: 1 },
        rounding: 'half_up',
      },
    };
  const newer = (await command(f.admin, 'policy.save', {
    id: row.id,
    version: row.version + 1,
    personId: f.person.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await command(f.admin, 'policy.publish', {
    id: newer.id,
    version: newer.version,
    expectedLatestPublishedId: row.id,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const blocked = await preview(f, invalid);
  assert.equal(blocked.status, 'blocked');
  assert.ok(
    blocked.issues.some(
      (i) => i.code === 'payroll_deduction_outside_employment'
    )
  );
});
test('PA07 ended employment with unknown end date is not treated as continuous monthly salary coverage', async () => {
  const f = await fixture();
  const { hrEmployment } = await import('../src/config/db/hr-core-schema');
  const [employment] = await db()
    .select()
    .from(hrEmployment)
    .where(
      and(
        eq(hrEmployment.companyId, f.company.id),
        eq(hrEmployment.personId, f.person.id)
      )
    );
  // New saves require the end date; legacy rows without one must still fail closed.
  await assert.rejects(
    f.coreCommand(f.admin, 'employment.save', {
      id: employment!.id,
      version: employment!.version,
      personId: f.person.id,
      employerName: employment!.employerName,
      startOn: '2029-01-01',
      endOn: null,
      status: 'ended',
    }),
    /requires its end date/
  );
  await db()
    .update(hrEmployment)
    .set({ startOn: '2029-01-01', endOn: null, status: 'ended' })
    .where(eq(hrEmployment.id, employment!.id));
  const p = await preview(f);
  assert.equal(p.status, 'blocked');
  assert.equal(p.totals, null);
  assert.ok(p.issues.some((i) => i.code === 'payroll_employment_unresolved'));
});
test('advance candidates fail closed when internal staged installments exist', async () => {
  const f = await fixture(),
    payroll = await draft(f);
  const advance = await f.operationsCommand(f.admin, 'advance.create', {
    personId: f.person.id,
    amountCents: 10000,
    occurredOn: '2030-03-01',
    reason: 'Synthetic advance',
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(f.contexts.finance!, 'advance.approve', {
    id: advance.id,
    version: 1,
    reason: 'Independent review',
    idempotencyKey: randomUUID(),
  });
  const { stageAdvanceInstallmentDisbursement } =
    await import('../src/modules/hr/operations/advance-installment-staged');
  await stageAdvanceInstallmentDisbursement(f.admin, {
    id: advance.id,
    version: 2,
    amountCents: 4000,
    occurredOn: '2030-03-02',
    method: 'cash',
    idempotencyKey: randomUUID(),
  });
  for (const representation of [undefined, 'verified_v1'])
    await assert.rejects(
      get(f.admin, {
        view: 'advanceCandidates',
        personId: f.person.id,
        payrollId: payroll.id,
        page: '1',
        pageSize: '20',
        advanceCashRepresentation: representation,
      }),
      /newer client/i
    );
});

test('advance candidates show missing cash evidence as unknown and cannot select it', async () => {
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
    reason: 'Independent review',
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
  const read = async (modern = false) =>
    (await get(f.admin, {
      view: 'advanceCandidates',
      personId: f.person.id,
      payrollId: row.id,
      page: '1',
      pageSize: '20',
      ...(modern ? { advanceCashRepresentation: 'verified_v1' } : {}),
    })) as any;
  let candidate = (await read()).items.find((x: any) => x.id === advance.id);
  assert.equal('cashEvidenceStatus' in candidate, false);
  assert.equal(candidate.availableCents, 10000);
  assert.equal(candidate.canSelect, true);
  const modernCandidate = (await read(true)).items.find(
    (x: any) => x.id === advance.id
  );
  assert.equal(modernCandidate.cashEvidenceStatus, 'verified');
  await db()
    .delete(hrPayment)
    .where(
      and(
        eq(hrPayment.companyId, f.admin.companyId),
        eq(hrPayment.advanceId, advance.id),
        eq(hrPayment.kind, 'advance_disbursement')
      )
    );
  await assert.rejects(read(), /requires a newer client/i);
  candidate = (await read(true)).items.find((x: any) => x.id === advance.id);
  assert.equal(candidate.cashEvidenceStatus, 'review_required');
  assert.equal(candidate.availableCents, null);
  assert.equal(candidate.canSelect, false);
});

test('source payroll preview rejects future cash before calculating a deduction', async () => {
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
    reason: 'Independent review',
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(f.admin, 'advance.disburse', {
    id: advance.id,
    version: 2,
    occurredOn: '2020-03-01',
    method: 'cash',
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
  const stale = await detail(f, row.id);
  await db()
    .update(hrAdvance)
    .set({ disbursedOn: '2197-01-02' })
    .where(eq(hrAdvance.id, advance.id));
  await db()
    .update(hrPayment)
    .set({ paidOn: '2197-01-02' })
    .where(
      and(
        eq(hrPayment.companyId, f.admin.companyId),
        eq(hrPayment.advanceId, advance.id)
      )
    );
  await assert.rejects(preview(f, intent(f), row.id, stale.version), /future/i);
  const [payroll] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, row.id));
  assert.equal(payroll.status, 'draft');
});

test('PA08 advance reservation requires refresh, approval adopts once, payments remain current and prevent void until reversal', async () => {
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
    reason: 'Independent synthetic review',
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
  const allocation = await f.operationsCommand(f.admin, 'payroll.allocate', {
    payrollId: row.id,
    advanceId: advance.id,
    amountCents: 10000,
    version: 1,
    advanceVersion: 3,
    idempotencyKey: randomUUID(),
  });
  const stale = await detail(f, row.id);
  assert.equal(stale.sourceCurrent, false);
  assert.equal(stale.canApprove, false);
  const p = await preview(f, intent(f), row.id, stale.version);
  assert.equal(p.totals!.netCents, 290000);
  await command(f.admin, 'draft.refresh', {
    id: row.id,
    version: stale.version,
    intent: intent(f),
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  });
  await approve(f, row);
  assert.equal((await detail(f, row.id)).sourceCurrent, true);
  const d = await detail(f, row.id),
    payment = await f.operationsCommand(f.admin, 'payment.create', {
      payrollId: row.id,
      version: d.version,
      amountCents: 5000,
      paidOn: '2030-03-31',
      method: 'cash',
      reference: 'PRIVATE financial reference',
      idempotencyKey: randomUUID(),
    });
  const paid = await detail(f, row.id);
  assert.equal(paid.currentPayment.paidCents, 5000);
  assert.equal(paid.totals.netCents, 290000);
  assert.equal(paid.canVoid, false);
  await assert.rejects(
    () =>
      command(f.contexts.finance!, 'void', {
        id: row.id,
        version: paid.version,
        reason: 'Cannot erase paid duty',
        idempotencyKey: randomUUID(),
      }),
    /unpaid/
  );
  await f.operationsCommand(f.admin, 'payment.reverse', {
    id: payment.id,
    version: 1,
    occurredOn: '2030-03-31',
    reason: 'Synthetic payment reversal',
    idempotencyKey: randomUUID(),
  });
  const unpaid = await detail(f, row.id);
  await command(f.contexts.finance!, 'void', {
    id: row.id,
    version: unpaid.version,
    reason: 'Synthetic allocation return',
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (
      await db()
        .select()
        .from(hrAllocation)
        .where(eq(hrAllocation.id, allocation.id))
    )[0]!.status,
    'reversed'
  );
});
test('PA09 confirmed fixed-month allowance rename and equivalent rate fractions still aggregate once', async () => {
  const f = await fixture();
  await f.time('2030-04-01');
  await f.time('2030-04-16');
  const a = allowanceDefinition('2030-04-01');
  Object.assign(a, {
    code: 'MEAL',
    name: 'Name before',
    nameTranslations: { zh: '旧津贴', en: 'Old allowance' },
    unit: 'fixed_period',
    minimumMinutes: 0,
    proration: 'calendar_days',
    rate: {
      currency: 'SGD',
      minorUnits: 1,
      per: { numerator: 1, denominator: 2 },
    },
  });
  a.examples[0]!.sources.period = {
    startOn: '2030-04-01',
    endOn: '2030-04-30',
  };
  a.examples[0]!.expectedQuantity = { numerator: 1, denominator: 1 };
  const first = await f.publish(a);
  const b = structuredClone(a);
  b.effectiveFrom = '2030-04-16';
  b.name = 'Name after';
  b.nameTranslations = { zh: '新津贴', en: 'New allowance' };
  b.rate.per = { numerator: 2, denominator: 4 };
  await f.publish(b, first);
  const qp = await f.preview('2030-04-01', '2030-04-30');
  assert.equal(qp.allowances.length, 2);
  assert.equal(qp.allowances[0]!.nameTranslations?.zh, '旧津贴');
  assert.equal(qp.allowances[1]!.nameTranslations?.zh, '新津贴');
  assert.equal(
    qp.allowances[0]!.quantity.numerator /
      qp.allowances[0]!.quantity.denominator,
    0.5
  );
  const statement = await f.draft(qp);
  await f.confirm(statement);
  const input = {
      ...intent(f),
      period: '2030-04',
      quantityStatementIds: [statement.id],
    },
    p = await preview(f, input);
  assert.equal(p.status, 'ready', JSON.stringify(p.issues));
  assert.equal(p.totals!.grossCents, 2);
  assert.equal(
    p.lines.items.filter((l) => l.category === 'allowance').length,
    1
  );
  const allowanceLine = p.lines.items.find((l) => l.category === 'allowance');
  assert.ok(allowanceLine && allowanceLine.kind === 'calculated');
  assert.equal(allowanceLine.labelTranslations, undefined);
  const row = await draft(f, input);
  await approve(f, row);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollSourceClaim)
        .where(
          and(
            eq(hrPayrollSourceClaim.payrollId, row.id),
            eq(hrPayrollSourceClaim.sourceKind, 'quantity_statement')
          )
        )
    ).length,
    1
  );
});
test('merged allowance translations are retained per language only when every policy version agrees', async () => {
  let baselineCents: number | undefined;
  for (const scenario of ['same', 'conflict', 'missing'] as const) {
    const f = await fixture();
    await f.time('2030-04-01');
    await f.time('2030-04-16');
    const first = allowanceDefinition('2030-04-01');
    first.name = 'Meal';
    first.nameTranslations = { zh: '餐饮津贴', en: 'Meal', bn: 'খাবার ভাতা' };
    const published = await f.publish(first);
    const second = structuredClone(first);
    second.effectiveFrom = '2030-04-16';
    if (scenario === 'conflict')
      second.nameTranslations = { zh: '餐费', en: 'Meal', bn: 'খাবার ভাতা' };
    if (scenario === 'missing')
      second.nameTranslations = { zh: '餐饮津贴', en: 'Meal' };
    await f.publish(second, published);
    const quantity = await f.preview('2030-04-01', '2030-04-30');
    const statement = await f.draft(quantity);
    await f.confirm(statement);
    const result = await preview(f, {
      ...intent(f),
      period: '2030-04',
      quantityStatementIds: [statement.id],
    });
    assert.equal(result.status, 'ready', JSON.stringify(result.issues));
    const lines = result.lines.items.filter((l) => l.category === 'allowance');
    assert.equal(lines.length, 1);
    const line = lines[0]!;
    assert.equal(line.kind, 'calculated');
    if (line.kind !== 'calculated')
      throw new Error('Expected calculated allowance');
    assert.deepEqual(
      line.labelTranslations,
      scenario === 'conflict'
        ? { en: 'Meal', bn: 'খাবার ভাতা' }
        : scenario === 'missing'
          ? { en: 'Meal', zh: '餐饮津贴' }
          : first.nameTranslations
    );
    assert.ok(line.amountCents > 0);
    if (baselineCents === undefined) baselineCents = line.amountCents;
    else assert.equal(line.amountCents, baselineCents);
  }
});
test('allowance translations survive quantity confirmation and payroll without changing money', async () => {
  const f = await fixture();
  await f.time('2030-03-01');
  const def = allowanceDefinition('2030-03-01');
  def.nameTranslations = { en: 'Meal allowance', zh: '餐饮津贴' };
  await f.publish(def);
  const qp = await f.preview('2030-03-01', '2030-03-31');
  assert.equal(qp.allowances[0]?.nameTranslations?.zh, '餐饮津贴');
  const statement = await f.draft(qp);
  await f.confirm(statement);
  const input = { ...intent(f), quantityStatementIds: [statement.id] };
  const result = await preview(f, input);
  assert.equal(result.status, 'ready', JSON.stringify(result.issues));
  const line = result.lines.items.find((l) => l.category === 'allowance');
  assert.ok(line && line.kind === 'calculated');
  assert.deepEqual(line.labelTranslations, def.nameTranslations);
  assert.ok(line.amountCents > 0);
});
test('PA10 real cross-month unpaid leave charges only the frozen segment month and union removes absence overlap', async () => {
  const f = await fixture(),
    { leaveManagementCommand: leaveConfig, preview: leavePreview } =
      await import('../src/modules/hr/leave-management'),
    { leaveCommand } = await import('../src/modules/hr/leave');
  await addCurrentEmployment(f);
  // Enabling the server gate must not change old fixed-policy fingerprints.
  const oldGate = process.env.HR_PAYROLL_ROSTER_ENABLED;
  delete process.env.HR_PAYROLL_ROSTER_ENABLED;
  const oldFixedPreview = await preview(f);
  try {
    process.env.HR_PAYROLL_ROSTER_ENABLED = 'true';
    const gatedFixedPreview = await preview(f);
    assert.equal(
      gatedFixedPreview.sourceFingerprint,
      oldFixedPreview.sourceFingerprint
    );
    assert.deepEqual(gatedFixedPreview.totals, oldFixedPreview.totals);
  } finally {
    if (oldGate === undefined) delete process.env.HR_PAYROLL_ROSTER_ENABLED;
    else process.env.HR_PAYROLL_ROSTER_ENABLED = oldGate;
  }
  const w = await leaveConfig(f.admin, 'workflow.save', {
    definition: {
      name: 'Synthetic unpaid approval',
      routes: [
        {
          name: 'All',
          leaveTypes: [],
          steps: [
            {
              name: 'HR',
              mode: 'any',
              approvers: { kind: 'users', userIds: [f.ids.hr] },
            },
          ],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await leaveConfig(f.admin, 'workflow.publish', {
    id: w.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const lp = await leaveConfig(f.admin, 'policy.save', {
    definition: {
      code: 'UNPAID',
      name: 'Synthetic unpaid policy',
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
  await leaveConfig(f.admin, 'policy.publish', {
    id: lp.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const request = {
      leaveType: 'unpaid',
      startOn: '2030-03-31',
      endOn: '2030-04-01',
      policyId: lp.id,
      unit: 'day',
    },
    pv = await leavePreview(f.contexts.worker!, request);
  assert.equal(pv.durationMinutes, 480);
  const leave = await leaveCommand(f.contexts.worker!, 'submit', {
    ...request,
    previewFingerprint: pv.previewFingerprint,
    reason: 'Synthetic private medical context for unpaid leave',
    idempotencyKey: randomUUID(),
  });
  await leaveCommand(f.contexts.hr!, 'review', {
    id: leave.id,
    version: 1,
    decision: 'approved',
    reason: 'Synthetic approval',
  });
  const policies = (await get(f.admin, {
      view: 'policies',
      personId: f.person.id,
    })) as { items: Array<{ id: string; version: number }> },
    definition = monthlyPayrollPolicy();
  definition.rosterUnpaid = {
    attribution: 'business_date',
    rateDate: 'business_date',
    roundingScope: 'per_request_business_date',
  };
  definition.deductions = {
    kind: 'explicit_coverage',
    unpaidLeave: {
      enabled: true,
      rate: {
        currency: 'SGD',
        minorUnits: 1,
        per: { numerator: 1, denominator: 1 },
        rounding: 'half_up',
      },
    },
    absence: {
      enabled: true,
      rate: {
        currency: 'SGD',
        minorUnits: 1,
        per: { numerator: 1, denominator: 1 },
        rounding: 'half_up',
      },
    },
    normalAdjustment: { kind: 'ignore_for_monthly_salary' },
    unit: 'minute',
    overlapPriority: 'unpaid_leave_first',
  };
  const copy = (await command(f.admin, 'policy.save', {
    id: policies.items[0]!.id,
    version: policies.items[0]!.version,
    personId: f.person.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await command(f.admin, 'policy.publish', {
    id: copy.id,
    version: copy.version,
    expectedLatestPublishedId: policies.items[0]!.id,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const march = await preview(f);
  assert.equal(march.status, 'ready', JSON.stringify(march.issues));
  assert.equal(march.totals!.otherDeductionsCents, 0);
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic April employment',
    startOn: '2030-04-01',
    endOn: '2030-04-30',
    status: 'ended',
  });
  const aprilIntent: PayrollSettlementIntent = {
    ...intent(f),
    period: '2030-04',
    absenceDays: [
      {
        date: '2030-04-01',
        intervals: [{ startMinute: 960, endMinute: 1080 }],
        employeeExplanation: 'Explicit coverage',
        managementReason: 'Synthetic overlap',
      },
    ],
  };
  // Synthetic outlying segment emulates a future overnight representation.
  // Current clients do not write this shape; payroll must fail closed until
  // overnight attribution and its funding/approval rules are implemented.
  const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
  await db()
    .update(hrLeaveRequest)
    .set({ endOn: '2030-03-31' })
    .where(eq(hrLeaveRequest.id, leave.id));
  const unsupported = await preview(f, aprilIntent);
  assert.ok(
    unsupported.issues.some(
      (issue) => issue.code === 'payroll_unpaid_coverage_invalid'
    ),
    JSON.stringify(unsupported.issues)
  );
  await db()
    .update(hrLeaveRequest)
    .set({ endOn: '2030-04-01' })
    .where(eq(hrLeaveRequest.id, leave.id));
  // Isolated migration rehearsal only: production keeps the unique index until
  // every writer, reader and old client has been upgraded and verified.
  const { hrLeaveSegment, hrLeaveManagedRequest } =
    await import('../src/config/db/hr-leave-management-schema');
  const [originalSegment] = await db()
    .select()
    .from(hrLeaveSegment)
    .where(eq(hrLeaveSegment.requestId, leave.id));
  const secondId = randomUUID();
  await db().run(sql`drop index hr_leave_segment_request_date`);
  try {
    await db()
      .update(hrLeaveSegment)
      .set({ endMinute: 720, chargeMinutes: 180 })
      .where(eq(hrLeaveSegment.id, originalSegment.id));
    await db()
      .insert(hrLeaveSegment)
      .values({
        ...originalSegment,
        id: secondId,
        startMinute: 780,
        endMinute: 1020,
        chargeMinutes: 240,
      });
    await db()
      .update(hrLeaveManagedRequest)
      .set({ durationMinutes: 420 })
      .where(eq(hrLeaveManagedRequest.requestId, leave.id));
    const split = await preview(f, aprilIntent);
    assert.equal(split.status, 'ready', JSON.stringify(split.issues));
    assert.equal(
      split.deductionCoverage.find((v) => v.date === '2030-04-01')
        ?.unpaidMinutes,
      420
    );
    assert.equal(split.totals!.otherDeductionsCents, 480);
    // Isolated fault injection exercises the production fail-closed gate after
    // 0050; the real schema rejects these values before they reach payroll.
    await db().run(sql.raw('PRAGMA ignore_check_constraints = ON'));
    try {
      await db()
        .update(hrLeaveManagedRequest)
        .set({ calculationMode: 'roster' })
        .where(eq(hrLeaveManagedRequest.requestId, leave.id));
      const futureMode = await preview(f, aprilIntent);
      assert.ok(
        futureMode.issues.some(
          (v) => v.code === 'payroll_unpaid_coverage_invalid'
        )
      );
      await db()
        .update(hrLeaveManagedRequest)
        .set({ calculationMode: 'fixed' })
        .where(eq(hrLeaveManagedRequest.requestId, leave.id));
      await db()
        .update(hrLeaveSegment)
        .set({ businessDate: '2030-03-31' })
        .where(eq(hrLeaveSegment.id, secondId));
      const futureSegment = await preview(f, aprilIntent);
      assert.ok(
        futureSegment.issues.some(
          (v) => v.code === 'payroll_unpaid_coverage_invalid'
        )
      );
      const [originalManaged] = await db()
        .select()
        .from(hrLeaveManagedRequest)
        .where(eq(hrLeaveManagedRequest.requestId, leave.id));
      const frozen = JSON.stringify({
        ...JSON.parse(originalManaged.snapshotJson),
        segmentSnapshot: {
          version: 2,
          source: 'roster',
          sourceFingerprint: 'a'.repeat(64),
          intervals: [
            {
              date: '2030-03-31',
              businessDate: '2030-03-31',
              startMinute: 1320,
              endMinute: 1440,
              chargeMinutes: 120,
            },
            {
              date: '2030-04-01',
              businessDate: '2030-03-31',
              startMinute: 0,
              endMinute: 120,
              chargeMinutes: 120,
            },
          ],
        },
      });
      // Schema push does not install triggers: use the actual 0051 trigger DDL in this isolated database.
      const proofMigration = await readFile(
        'migrations/d1/0051_leave_roster_source_proof.sql',
        'utf8'
      );
      for (const trigger of proofMigration
        .split('--> statement-breakpoint')
        .slice(1))
        await db().run(sql.raw(trigger));
      const previousRosterGate = process.env.HR_PAYROLL_ROSTER_ENABLED;
      try {
        await db()
          .update(hrLeaveSegment)
          .set({
            date: '2030-03-31',
            businessDate: '2030-03-31',
            startMinute: 1320,
            endMinute: 1440,
            chargeMinutes: 120,
          })
          .where(eq(hrLeaveSegment.id, originalSegment.id));
        await db()
          .update(hrLeaveSegment)
          .set({
            date: '2030-04-01',
            businessDate: '2030-03-31',
            startMinute: 0,
            endMinute: 120,
            chargeMinutes: 120,
          })
          .where(eq(hrLeaveSegment.id, secondId));
        await db()
          .update(hrLeaveManagedRequest)
          .set({
            calculationMode: 'roster',
            snapshotJson: frozen,
            durationMinutes: 240,
          })
          .where(eq(hrLeaveManagedRequest.requestId, leave.id));
        await db().run(
          sql`insert into hr_leave_roster_source_proof(request_id,company_id,snapshot_json) values(${leave.id},${f.admin.companyId},${frozen})`
        );
        await assert.rejects(
          db().run(
            sql`update hr_leave_roster_source_proof set snapshot_json='{}' where request_id=${leave.id}`
          )
        );
        const { prepareFrozenRosterPayrollCandidate } =
          await import('../src/modules/hr/payroll-settlement/roster-payroll-source-candidate');
        const candidate = await prepareFrozenRosterPayrollCandidate({
          gate: 'internal_roster_payroll_v2',
          companyId: f.admin.companyId,
          personId: f.person.id,
          requestId: leave.id,
          window: { startOn: '2030-03-01', endOn: '2030-03-31' },
          rates: {
            '2030-03-31': {
              currency: 'SGD',
              minorUnits: 1,
              per: { numerator: 1, denominator: 1 },
              rounding: 'half_up',
            },
          },
          absenceDates: [],
        });
        assert.equal(candidate.lines[0]?.amountCents, 240);
        assert.deepEqual(candidate.lines[0]?.actualDates, [
          '2030-03-31',
          '2030-04-01',
        ]);
        const aprilCandidate = await prepareFrozenRosterPayrollCandidate({
          gate: 'internal_roster_payroll_v2',
          companyId: f.admin.companyId,
          personId: f.person.id,
          requestId: leave.id,
          window: { startOn: '2030-04-01', endOn: '2030-04-30' },
          rates: {},
          absenceDates: [],
        });
        assert.deepEqual(aprilCandidate.lines, []);
        // Exercise the real payroll calculation, draft persistence and independent
        // approval behind an internal-only explicit experimental policy.
        const { previewPayrollRosterExperiment, savePayrollRosterExperiment } =
          await import('../src/modules/hr/payroll-settlement/drafts');
        const { approvePayrollRosterExperiment } =
          await import('../src/modules/hr/payroll-settlement/approval');
        const marchIntent = { ...intent(f), absenceDays: [] };
        delete process.env.HR_PAYROLL_ROSTER_ENABLED;
        const publicPreview = await preview(f, marchIntent);
        assert.equal(publicPreview.status, 'blocked');
        process.env.HR_PAYROLL_ROSTER_ENABLED = 'true';
        const { hrPayrollPolicy } =
          await import('../src/config/db/hr-payroll-settlement-schema');
        const [savedPolicy] = await db()
          .select()
          .from(hrPayrollPolicy)
          .where(eq(hrPayrollPolicy.id, copy.id));
        const noRosterPolicy = JSON.parse(savedPolicy.definitionJson);
        delete noRosterPolicy.rosterUnpaid;
        await db()
          .update(hrPayrollPolicy)
          .set({ definitionJson: JSON.stringify(noRosterPolicy) })
          .where(eq(hrPayrollPolicy.id, copy.id));
        try {
          await assert.rejects(
            preview(f, marchIntent),
            /not explicitly configured/
          );
        } finally {
          await db()
            .update(hrPayrollPolicy)
            .set({ definitionJson: savedPolicy.definitionJson })
            .where(eq(hrPayrollPolicy.id, copy.id));
        }
        const realPreview = (await command(f.admin, 'preview', {
          intent: marchIntent,
          pageSize: 50,
        })) as PayrollSettlementPreview;
        assert.equal(
          realPreview.status,
          'ready',
          JSON.stringify(realPreview.issues)
        );
        assert.equal(realPreview.totals!.otherDeductionsCents, 240);
        const rosterLine = realPreview.lines.items.find(
          (line) => line.category === 'unpaid_leave'
        );
        assert.deepEqual(rosterLine?.policyReferences[0]?.rosterUnpaid, {
          attribution: 'business_date',
          rateDate: 'business_date',
          roundingScope: 'per_request_business_date',
        });
        assert.deepEqual(rosterLine?.actualDates, ['2030-03-31', '2030-04-01']);
        const rosterSource = realPreview.sources.items.find(
          (x) =>
            x.reference.id === leave.id &&
            x.reference.businessDate === '2030-03-31'
        );
        assert.deepEqual(rosterSource?.reference.actualDates, [
          '2030-03-31',
          '2030-04-01',
        ]);
        // A different leave on the spillover actual date must invalidate a
        // prepared March payroll even though its parent date is in April.
        const { preparePayrollSources } =
          await import('../src/modules/hr/payroll-settlement/sources');
        const { atomic: atomicLeave } = await import('../src/core/db/atomic');
        const preparedForLeave = await preparePayrollSources(
          f.admin,
          marchIntent,
          undefined,
          { internalRoster: 'business_date_per_request' }
        );
        const [leaveRow] = await db()
          .select()
          .from(hrLeaveRequest)
          .where(eq(hrLeaveRequest.id, leave.id));
        const spillLeaveId = randomUUID();
        try {
          await db()
            .insert(hrLeaveRequest)
            .values({
              ...leaveRow,
              id: spillLeaveId,
              startOn: '2030-04-01',
              endOn: '2030-04-01',
              status: 'pending',
            });
          await atomicLeave(() => preparedForLeave.guards());
          await db()
            .update(hrLeaveRequest)
            .set({ status: 'approved' })
            .where(eq(hrLeaveRequest.id, spillLeaveId));
          await assert.rejects(atomicLeave(() => preparedForLeave.guards()));
          const spillConflict = await previewPayrollRosterExperiment(f.admin, {
            intent: marchIntent,
          });
          assert.ok(
            spillConflict.issues.some(
              (i) => i.code === 'payroll_roster_leave_conflict'
            )
          );
        } finally {
          await db()
            .delete(hrLeaveRequest)
            .where(eq(hrLeaveRequest.id, spillLeaveId));
        }
        const saved = (await command(f.admin, 'draft.create', {
          intent: marchIntent,
          expectedSourceFingerprint: realPreview.sourceFingerprint,
          expectedIntentFingerprint: realPreview.intentFingerprint,
          idempotencyKey: randomUUID(),
        })) as PayrollSettlementMutationResult;
        const draftDetail = await detail(f, saved.id);
        const absence = (startMinute: number, endMinute: number) => ({
          ...marchIntent,
          period: '2030-04',
          absenceDays: [
            {
              date: '2030-04-01',
              intervals: [{ startMinute, endMinute }],
              employeeExplanation: 'Synthetic',
              managementReason: 'Synthetic',
            },
          ],
        });
        const aprilRacePreview = (await command(f.admin, 'preview', {
          intent: absence(30, 60),
        })) as PayrollSettlementPreview;
        assert.equal(
          aprilRacePreview.status,
          'ready',
          JSON.stringify(aprilRacePreview.issues)
        );
        const aprilRace = (await command(f.admin, 'draft.create', {
          intent: absence(30, 60),
          expectedSourceFingerprint: aprilRacePreview.sourceFingerprint,
          expectedIntentFingerprint: aprilRacePreview.intentFingerprint,
          idempotencyKey: randomUUID(),
        })) as PayrollSettlementMutationResult;
        const aprilRaceDetail = await detail(f, aprilRace.id);
        await db()
          .update(hrLeaveSegment)
          .set({ startMinute: 1, chargeMinutes: 119 })
          .where(eq(hrLeaveSegment.id, secondId));
        await assert.rejects(
          command(f.contexts.finance!, 'approve', {
            id: saved.id,
            version: draftDetail.version,
            calculationId: draftDetail.calculationId,
            expectedSourceFingerprint: draftDetail.sourceFingerprint,
            reason: 'Synthetic stale review',
            idempotencyKey: randomUUID(),
          })
        );
        await db()
          .update(hrLeaveSegment)
          .set({ startMinute: 0, chargeMinutes: 120 })
          .where(eq(hrLeaveSegment.id, secondId));
        const race = await Promise.allSettled([
          command(f.contexts.finance!, 'approve', {
            id: saved.id,
            version: draftDetail.version,
            calculationId: draftDetail.calculationId,
            expectedSourceFingerprint: draftDetail.sourceFingerprint,
            reason: 'Synthetic independent roster review',
            idempotencyKey: randomUUID(),
          }),
          command(f.contexts.finance!, 'approve', {
            id: aprilRace.id,
            version: aprilRaceDetail.version,
            calculationId: aprilRaceDetail.calculationId,
            expectedSourceFingerprint: aprilRaceDetail.sourceFingerprint,
            reason: 'Synthetic independent absence review',
            idempotencyKey: randomUUID(),
          }),
        ]);
        assert.equal(
          race.filter((r) => r.status === 'fulfilled').length,
          1,
          JSON.stringify(race)
        );
        const aprilAfterRace = await detail(f, aprilRace.id);
        await command(f.contexts.finance!, 'void', {
          id: aprilRace.id,
          version: aprilAfterRace.version,
          reason: 'Synthetic race cleanup',
          idempotencyKey: randomUUID(),
        });
        if (race[0].status === 'rejected')
          await command(f.contexts.finance!, 'approve', {
            id: saved.id,
            version: draftDetail.version,
            calculationId: draftDetail.calculationId,
            expectedSourceFingerprint: draftDetail.sourceFingerprint,
            reason: 'Synthetic independent roster review',
            idempotencyKey: randomUUID(),
          });
        const approvedDetail = await detail(f, saved.id);
        assert.equal(approvedDetail.status, 'approved');
        assert.equal(approvedDetail.sourceCurrent, true);
        assert.equal(approvedDetail.totals.otherDeductionsCents, 240);
        const afterPayrollLeave = randomUUID();
        try {
          await db()
            .insert(hrLeaveRequest)
            .values({
              ...leaveRow,
              id: afterPayrollLeave,
              startOn: '2030-04-01',
              endOn: '2030-04-01',
              status: 'pending',
            });
          const { prepareLeavePayrollAdoption } =
            await import('../src/modules/hr/payroll-settlement/leave-adoption');
          await assert.rejects(
            prepareLeavePayrollAdoption(f.admin, afterPayrollLeave),
            /Approved payroll/
          );
        } finally {
          await db()
            .delete(hrLeaveRequest)
            .where(eq(hrLeaveRequest.id, afterPayrollLeave));
        }
        await f.operationsCommand(f.admin, 'payment.create', {
          payrollId: saved.id,
          version: approvedDetail.version,
          amountCents: 5000,
          paidOn: '2030-03-31',
          method: 'cash',
          reference: 'Synthetic roster payment',
          idempotencyKey: randomUUID(),
        });
        delete process.env.HR_PAYROLL_ROSTER_ENABLED;
        const paidWithGateOff = await detail(f, saved.id);
        assert.equal(paidWithGateOff.totals.otherDeductionsCents, 240);
        assert.equal(paidWithGateOff.currentPayment.paidCents, 5000);
        process.env.HR_PAYROLL_ROSTER_ENABLED = 'true';
        const aprilReal = await previewPayrollRosterExperiment(f.admin, {
          intent: { ...marchIntent, period: '2030-04' },
        });
        assert.equal(
          aprilReal.status,
          'ready',
          JSON.stringify(aprilReal.issues)
        );
        assert.equal(aprilReal.totals!.otherDeductionsCents, 0);
        const overlapPayroll = await preview(f, absence(30, 60));
        assert.ok(
          overlapPayroll.issues.some(
            (i) => i.code === 'payroll_roster_absence_conflict'
          )
        );
        const { hrPayrollSourceClaim: claimTable } =
          await import('../src/config/db/hr-payroll-settlement-schema');
        const [savedRosterClaim] = await db()
          .select()
          .from(claimTable)
          .where(
            and(
              eq(claimTable.payrollId, saved.id),
              eq(claimTable.sourceKind, 'leave')
            )
          );
        await db()
          .update(claimTable)
          .set({ groupKey: null, wholeAllocationFingerprint: null })
          .where(eq(claimTable.id, savedRosterClaim.id));
        try {
          const partiallyDamaged = await preview(f, absence(30, 60));
          assert.ok(
            partiallyDamaged.issues.some(
              (i) => i.code === 'payroll_roster_absence_conflict'
            )
          );
        } finally {
          await db()
            .update(claimTable)
            .set({
              groupKey: savedRosterClaim.groupKey,
              wholeAllocationFingerprint:
                savedRosterClaim.wholeAllocationFingerprint,
            })
            .where(eq(claimTable.id, savedRosterClaim.id));
        }
        const adjacentPayroll = await preview(f, absence(120, 180));
        assert.ok(
          !adjacentPayroll.issues.some(
            (i) => i.code === 'payroll_roster_absence_conflict'
          )
        );
        // The opposite direction and write-time race: emulate an independently
        // adopted absence claim on the same isolated database, then verify the
        // captured set rejects a concurrent insertion and subsequent preview.
        const { prepareRosterCoverageAdoption } =
          await import('../src/modules/hr/payroll-settlement/roster-coverage-adoption');
        const { hrPayrollSourceClaim } =
          await import('../src/config/db/hr-payroll-settlement-schema');
        const { atomic: atomicCoverage } =
          await import('../src/core/db/atomic');
        const before = await prepareRosterCoverageAdoption(
          f.admin,
          marchIntent,
          undefined,
          [candidate]
        );
        await atomicCoverage(() => before.guards());
        const insertedClaim = randomUUID();
        try {
          await db()
            .insert(hrPayrollSourceClaim)
            .values({
              id: insertedClaim,
              companyId: f.admin.companyId,
              personId: f.person.id,
              payrollId: saved.id,
              calculationId: draftDetail.calculationId!,
              componentKey: `test-absence:${insertedClaim}`,
              sourceKind: 'manual_coverage',
              sourceId: `${f.person.id}:2030-04-01`,
              sourceVersion: null,
              actualDate: '2030-04-01',
              groupKey: null,
              wholeAllocationFingerprint: null,
              snapshotJson: JSON.stringify({
                kind: 'absence',
                startMinute: 30,
                endMinute: 60,
              }),
              status: 'active',
              createdAt: Date.now(),
            });
          await assert.rejects(atomicCoverage(() => before.guards()));
          const now = await prepareRosterCoverageAdoption(
            f.admin,
            marchIntent,
            undefined,
            [candidate]
          );
          assert.ok(
            now.issues.some((i) => i.code === 'payroll_roster_absence_conflict')
          );
          await db()
            .update(hrPayrollSourceClaim)
            .set({ snapshotJson: '{}' })
            .where(eq(hrPayrollSourceClaim.id, insertedClaim));
          const corrupt = await prepareRosterCoverageAdoption(
            f.admin,
            marchIntent,
            undefined,
            [candidate]
          );
          assert.ok(
            corrupt.issues.some(
              (i) => i.code === 'payroll_roster_coverage_unverifiable'
            )
          );
        } finally {
          await db()
            .delete(hrPayrollSourceClaim)
            .where(eq(hrPayrollSourceClaim.id, insertedClaim));
        }
        await assert.rejects(
          prepareFrozenRosterPayrollCandidate({
            gate: 'internal_roster_payroll_v2',
            companyId: randomUUID(),
            personId: f.person.id,
            requestId: leave.id,
            window: { startOn: '2030-03-01', endOn: '2030-03-31' },
            rates: {},
            absenceDates: [],
          })
        );
        await assert.rejects(
          prepareFrozenRosterPayrollCandidate({
            gate: 'internal_roster_payroll_v2',
            companyId: f.admin.companyId,
            personId: randomUUID(),
            requestId: leave.id,
            window: { startOn: '2030-03-01', endOn: '2030-03-31' },
            rates: {},
            absenceDates: [],
          })
        );
        const { atomic } = await import('../src/core/db/atomic');
        await atomic(() => [candidate.sourceGuard()]);
        await db()
          .update(hrLeaveSegment)
          .set({ startMinute: 1, chargeMinutes: 119 })
          .where(eq(hrLeaveSegment.id, secondId));
        const unchangedApproved = await detail(f, saved.id);
        assert.equal(unchangedApproved.status, 'approved');
        assert.equal(unchangedApproved.totals.otherDeductionsCents, 240);
        assert.equal(unchangedApproved.currentPayment.paidCents, 5000);
        await assert.rejects(
          atomic(() => [candidate.sourceGuard()]),
          /Roster leave evidence changed/
        );
        await assert.rejects(
          prepareFrozenRosterPayrollCandidate({
            gate: 'internal_roster_payroll_v2',
            companyId: f.admin.companyId,
            personId: f.person.id,
            requestId: leave.id,
            window: { startOn: '2030-03-01', endOn: '2030-03-31' },
            rates: {
              '2030-03-31': {
                currency: 'SGD',
                minorUnits: 1,
                per: { numerator: 1, denominator: 1 },
                rounding: 'half_up',
              },
            },
            absenceDates: [],
          })
        );
      } finally {
        if (previousRosterGate === undefined)
          delete process.env.HR_PAYROLL_ROSTER_ENABLED;
        else process.env.HR_PAYROLL_ROSTER_ENABLED = previousRosterGate;
        await db().run(
          sql.raw('drop trigger hr_leave_roster_source_bound_request_delete')
        );
        await db().run(
          sql.raw('drop trigger hr_leave_roster_source_bound_request_insert')
        );
        await db().run(
          sql.raw('drop trigger hr_leave_roster_source_bound_request')
        );
        await db().run(
          sql.raw('drop trigger hr_leave_roster_source_proof_delete')
        );
        await db().run(
          sql.raw('drop trigger hr_leave_roster_source_proof_update')
        );
        await db().run(
          sql.raw('drop trigger hr_leave_roster_source_proof_insert')
        );
        await db().run(
          sql`delete from hr_leave_roster_source_proof where request_id=${leave.id}`
        );
        await db()
          .update(hrLeaveSegment)
          .set({
            date: '2030-04-01',
            startMinute: 780,
            endMinute: 1020,
            chargeMinutes: 240,
            businessDate: null,
          })
          .where(eq(hrLeaveSegment.id, secondId));
        await db()
          .update(hrLeaveSegment)
          .set({
            date: '2030-04-01',
            startMinute: 540,
            endMinute: 720,
            chargeMinutes: 180,
            businessDate: null,
          })
          .where(eq(hrLeaveSegment.id, originalSegment.id));
        await db()
          .update(hrLeaveManagedRequest)
          .set({
            calculationMode: 'fixed',
            snapshotJson: originalManaged.snapshotJson,
            durationMinutes: 420,
          })
          .where(eq(hrLeaveManagedRequest.requestId, leave.id));
      }
    } finally {
      await db()
        .update(hrLeaveManagedRequest)
        .set({ calculationMode: 'fixed' })
        .where(eq(hrLeaveManagedRequest.requestId, leave.id));
      await db()
        .update(hrLeaveSegment)
        .set({ businessDate: null })
        .where(eq(hrLeaveSegment.id, secondId));
      await db().run(sql.raw('PRAGMA ignore_check_constraints = OFF'));
    }
    // Fault injection only: independent approved requests must never overlap,
    // including a long interval that encloses another request's interval.
    const [firstRequest] = await db()
      .select()
      .from(hrLeaveRequest)
      .where(eq(hrLeaveRequest.id, leave.id));
    const [firstManaged] = await db()
      .select()
      .from(hrLeaveManagedRequest)
      .where(eq(hrLeaveManagedRequest.requestId, leave.id));
    const otherLeaveId = randomUUID(),
      otherSegmentId = randomUUID();
    try {
      await db()
        .insert(hrLeaveRequest)
        .values({ ...firstRequest, id: otherLeaveId });
      await db()
        .insert(hrLeaveManagedRequest)
        .values({
          ...firstManaged,
          requestId: otherLeaveId,
          durationMinutes: 30,
        });
      await db()
        .insert(hrLeaveSegment)
        .values({
          ...originalSegment,
          id: otherSegmentId,
          requestId: otherLeaveId,
          startMinute: 570,
          endMinute: 600,
          chargeMinutes: 30,
        });
      const conflicting = await preview(f, aprilIntent);
      assert.equal(conflicting.status, 'blocked');
      assert.ok(
        conflicting.issues.some(
          (v) => v.code === 'payroll_overlapping_unpaid_sources'
        )
      );
      await db()
        .update(hrLeaveSegment)
        .set({ startMinute: 720, endMinute: 750 })
        .where(eq(hrLeaveSegment.id, otherSegmentId));
      const adjacent = await preview(f, aprilIntent);
      assert.equal(adjacent.status, 'ready', JSON.stringify(adjacent.issues));
      assert.equal(
        adjacent.deductionCoverage.find((v) => v.date === '2030-04-01')
          ?.unpaidMinutes,
        450
      );
    } finally {
      await db()
        .delete(hrLeaveSegment)
        .where(eq(hrLeaveSegment.id, otherSegmentId));
      await db()
        .delete(hrLeaveManagedRequest)
        .where(eq(hrLeaveManagedRequest.requestId, otherLeaveId));
      await db()
        .delete(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, otherLeaveId));
    }
    await db()
      .update(hrLeaveSegment)
      .set({ startMinute: 700, chargeMinutes: 320 })
      .where(eq(hrLeaveSegment.id, secondId));
    await db()
      .update(hrLeaveManagedRequest)
      .set({ durationMinutes: 500 })
      .where(eq(hrLeaveManagedRequest.requestId, leave.id));
    const overlapping = await preview(f, aprilIntent);
    assert.ok(
      overlapping.issues.some(
        (v) => v.code === 'payroll_unpaid_coverage_invalid'
      )
    );
    assert.equal(overlapping.status, 'blocked');
  } finally {
    await db().delete(hrLeaveSegment).where(eq(hrLeaveSegment.id, secondId));
    await db()
      .update(hrLeaveSegment)
      .set({
        startMinute: originalSegment.startMinute,
        endMinute: originalSegment.endMinute,
        chargeMinutes: originalSegment.chargeMinutes,
      })
      .where(eq(hrLeaveSegment.id, originalSegment.id));
    await db()
      .update(hrLeaveManagedRequest)
      .set({ durationMinutes: 480 })
      .where(eq(hrLeaveManagedRequest.requestId, leave.id));
    await db().run(
      sql`create unique index hr_leave_segment_request_date on hr_leave_segment(request_id, date)`
    );
  }
  const april = await preview(f, aprilIntent);
  assert.equal(april.status, 'ready', JSON.stringify(april.issues));
  assert.equal(april.totals!.otherDeductionsCents, 540);
  const coverage = april.deductionCoverage.find(
    (d) => d.date === '2030-04-01'
  )!;
  assert.equal(coverage.unpaidMinutes, 480);
  assert.equal(coverage.absenceMinutes, 60);
  assert.equal(coverage.overlapRemovedMinutes, 60);
  const unpaidLine = april.lines.items.find(
      (line) => line.kind === 'calculated' && line.category === 'unpaid_leave'
    )!,
    absenceLine = april.lines.items.find(
      (line) => line.kind === 'calculated' && line.category === 'absence'
    )!;
  assert.equal(unpaidLine.label, 'unpaid_leave');
  assert.equal(unpaidLine.employeeExplanation, 'unpaid_leave');
  assert.equal(unpaidLine.managementReason, null);
  assert.equal(absenceLine.label, 'absence');
  assert.equal(absenceLine.employeeExplanation, 'Explicit coverage');
  assert.equal(absenceLine.managementReason, 'Synthetic overlap');
  assert.equal(JSON.stringify(april.lines).includes('private medical'), false);
  const sharedReasonIntent: PayrollSettlementIntent = {
    ...aprilIntent,
    absenceDays: [
      ...aprilIntent.absenceDays,
      {
        date: '2030-04-02',
        intervals: [{ startMinute: 540, endMinute: 570 }],
        employeeExplanation: 'Explicit coverage',
        managementReason: 'Synthetic overlap',
      },
    ],
  };
  const sharedReason = await preview(f, sharedReasonIntent),
    sharedAbsence = sharedReason.lines.items.find(
      (line) => line.kind === 'calculated' && line.category === 'absence'
    )!;
  assert.equal(sharedAbsence.employeeExplanation, 'Explicit coverage');
  assert.equal(sharedAbsence.managementReason, 'Synthetic overlap');
  const distinctReasonIntent: PayrollSettlementIntent = {
    ...sharedReasonIntent,
    absenceDays: [
      {
        date: '2030-04-03',
        intervals: [{ startMinute: 540, endMinute: 570 }],
        employeeExplanation: 'Third-day explicit coverage',
        managementReason: 'Third-day private review',
      },
      ...sharedReasonIntent.absenceDays,
    ],
  };
  const multipleReasons = await preview(f, distinctReasonIntent),
    datedExplanation =
      '2030-04-01: Explicit coverage\n2030-04-02: Explicit coverage\n2030-04-03: Third-day explicit coverage',
    datedReason =
      '2030-04-01: Synthetic overlap\n2030-04-02: Synthetic overlap\n2030-04-03: Third-day private review',
    distinctAbsences = multipleReasons.lines.items.filter(
      (line) => line.kind === 'calculated' && line.category === 'absence'
    );
  assert.equal(multipleReasons.status, 'ready');
  assert.equal(multipleReasons.totals!.otherDeductionsCents, 600);
  assert.equal(distinctAbsences.length, 1);
  assert.equal(distinctAbsences[0]!.employeeExplanation, datedExplanation);
  assert.equal(distinctAbsences[0]!.managementReason, datedReason);
  const aprilDraft = await draft(f, distinctReasonIntent);
  await approve(f, aprilDraft);
  await publish(f, aprilDraft);
  const own = await detail(f, aprilDraft.id, f.contexts.worker!, 'mine');
  const ownLines = (await get(f.contexts.worker!, {
    view: 'lines',
    id: aprilDraft.id,
    scope: 'mine',
    settlementRepresentation: 'published_financial_v4',
  })) as PayrollSettlementPage<PayrollSettlementLine>;
  assert.equal(own.totals.otherDeductionsCents, 600);
  assert.equal(
    ownLines.items.find(
      (line) => line.kind === 'calculated' && line.category === 'unpaid_leave'
    )?.employeeExplanation,
    'unpaid_leave'
  );
  assert.equal(
    ownLines.items.find(
      (line) => line.kind === 'calculated' && line.category === 'absence'
    )?.employeeExplanation,
    datedExplanation
  );
  assert.equal(
    ownLines.items.every((line) => line.managementReason === null),
    true
  );
  assert.equal(JSON.stringify(own).includes('private medical'), false);
  assert.equal(JSON.stringify(ownLines).includes('private medical'), false);
  assert.equal(
    JSON.stringify(ownLines).includes('Third-day private review'),
    false
  );
});
test('PA11 complete rich business day is paid across two months once, with external-month adopted-date protection', async () => {
  const f = await quantityFixture();
  await richQuantityDay(f, '2026-09-30', { night: true });
  const definition = monthlyPayrollPolicy();
  definition.effectiveFrom = '2026-01-01';
  definition.timeBasis = 'rich_counted';
  definition.base = {
    kind: 'normal_time',
    unit: 'minute',
    rate: {
      currency: 'SGD',
      minorUnits: 1,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
  };
  definition.premiumRates = [];
  definition.deductions = { kind: 'not_applicable_to_normal_time' };
  const policy = (await command(f.admin, 'policy.save', {
    personId: f.person.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await command(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const sepInput = { ...intent(f), period: '2026-09' },
    octInput = { ...intent(f), period: '2026-10' };
  const p = await preview(f, sepInput);
  assert.equal(p.status, 'ready', JSON.stringify(p.issues));
  assert.equal(p.totals!.grossCents, 120);
  const sep = await draft(f, sepInput);
  await approve(f, sep);
  await assert.rejects(() => f.time('2026-10-01'), /payroll/);
  const october = await preview(f, octInput);
  assert.equal(october.status, 'ready', JSON.stringify(october.issues));
  assert.equal(october.totals!.grossCents, 360);
  const oct = await draft(f, octInput);
  await approve(f, oct);
  const claims = await db()
    .select()
    .from(hrPayrollSourceClaim)
    .where(
      and(
        eq(hrPayrollSourceClaim.companyId, f.company.id),
        eq(hrPayrollSourceClaim.sourceKind, 'timesheet')
      )
    );
  assert.equal(claims.length, 2);
  assert.equal(
    new Set(
      claims.map(
        (c: typeof hrPayrollSourceClaim.$inferSelect) =>
          c.wholeAllocationFingerprint
      )
    ).size,
    1
  );
  assert.equal((await detail(f, sep.id)).sourceCurrent, true);
  assert.equal((await detail(f, oct.id)).sourceCurrent, true);
});
test('PA12 actual final-batch source insertion rolls back payroll, claims and receipt after successful preflight', async () => {
  const f = await fixture(),
    row = await draft(f),
    d = await detail(f, row.id),
    q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (steps: unknown[]) {
    if (!injected) {
      injected = true;
      await f.time('2030-03-22');
    }
    return original.call(q, steps);
  };
  const requestKey = randomUUID();
  try {
    await assert.rejects(
      () =>
        command(f.contexts.finance!, 'approve', {
          id: row.id,
          version: d.version,
          calculationId: d.calculationId,
          expectedSourceFingerprint: d.sourceFingerprint,
          reason: 'Synthetic source race',
          idempotencyKey: requestKey,
        }),
      /changed|guard|constraint/i
    );
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(
    (await db().select().from(hrPayroll).where(eq(hrPayroll.id, row.id)))[0]!
      .status,
    'draft'
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollSourceClaim)
        .where(eq(hrPayrollSourceClaim.payrollId, row.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, requestKey))
    ).length,
    0
  );
});
test('PA13 exact acknowledgement rejects foreign employee and a publication withdrawn at the atomic boundary', async () => {
  const f = await fixture(),
    row = await draft(f);
  await approve(f, row);
  const pub = await publish(f, row),
    payload = {
      publicationId: pub.id,
      publicationVersion: 1,
      acknowledgedRead: true,
      idempotencyKey: randomUUID(),
    };
  await assert.rejects(
    () => command(f.contexts.other!, 'acknowledge', payload),
    /not found/
  );
  const q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (steps: unknown[]) {
    if (!injected) {
      injected = true;
      await command(f.admin, 'publication.withdraw', {
        publicationId: pub.id,
        version: 1,
        reason: 'Synthetic visibility race',
        idempotencyKey: randomUUID(),
      });
    }
    return original.call(q, steps);
  };
  try {
    await assert.rejects(
      () => command(f.contexts.worker!, 'acknowledge', payload),
      /changed|guard|constraint/i
    );
  } finally {
    q.batch = original;
  }
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollAcknowledgement)
        .where(eq(hrPayrollAcknowledgement.publicationId, pub.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, payload.idempotencyKey))
    ).length,
    0
  );
});

test('PA14 new source snapshots fail closed for missing, malformed, mismatched identity and inconsistent amounts', async () => {
  const f = await fixture(),
    row = await draft(f);
  await approve(f, row);
  await publish(f, row);
  const [stored] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, row.id));
  const original = stored!.snapshotJson!;
  const invalid = [
    null,
    '{',
    JSON.stringify({
      ...JSON.parse(original),
      person: { ...JSON.parse(original).person, id: randomUUID() },
    }),
    JSON.stringify({ ...JSON.parse(original), netCents: 1 }),
  ];
  for (const snapshotJson of invalid) {
    await db()
      .update(hrPayroll)
      .set({ snapshotJson })
      .where(eq(hrPayroll.id, row.id));
    await assert.rejects(
      () => detail(f, row.id, f.contexts.worker!, 'mine'),
      /snapshot/
    );
    await assert.rejects(
      () =>
        get(f.contexts.worker!, {
          view: 'payrolls',
          scope: 'mine',
          settlementRepresentation: 'published_financial_v4',
        }),
      /snapshot/
    );
    for (const view of ['lines', 'sources', 'timeProvenances', 'timeSlices'])
      await assert.rejects(
        () =>
          get(f.contexts.worker!, {
            view,
            scope: 'mine',
            id: row.id,
            settlementRepresentation: 'published_financial_v4',
          }),
        /snapshot/
      );
  }
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: original })
    .where(eq(hrPayroll.id, row.id));
  assert.equal(
    (await detail(f, row.id, f.contexts.worker!, 'mine')).totals.netCents,
    300000
  );
});

test('PA15 original legacy finance receipts recover before changed person preconditions, but never after actor revocation', async () => {
  const f = await fixture(),
    input = {
      personId: f.person.id,
      period: '2030-05',
      grossCents: 1000,
      idempotencyKey: randomUUID(),
    },
    created = await f.operationsCommand(f.admin, 'payroll.create', input);
  const approveInput = {
      id: created.id,
      version: 1,
      ruleReviewNote: 'Synthetic legacy approval',
      idempotencyKey: randomUUID(),
    },
    checker = await checkerFor(f.admin),
    approved = await f.operationsCommand(
      checker,
      'payroll.approve',
      approveInput
    );
  const { hrPerson, hrMembership } =
    await import('../src/config/db/hr-core-schema');
  await db()
    .update(hrPerson)
    .set({ status: 'inactive', version: sql`${hrPerson.version}+1` })
    .where(eq(hrPerson.id, f.person.id));
  assert.equal(
    (await f.operationsCommand(f.admin, 'payroll.create', input)).id,
    created.id
  );
  assert.equal(
    (await f.operationsCommand(checker, 'payroll.approve', approveInput)).id,
    approved.id
  );
  await assert.rejects(
    () =>
      f.operationsCommand(f.admin, 'payroll.create', {
        ...input,
        grossCents: 1001,
      }),
    /Idempotency/
  );
  await db()
    .update(hrMembership)
    .set({ active: false, version: sql`${hrMembership.version}+1` })
    .where(eq(hrMembership.id, f.admin.membershipId));
  await assert.rejects(
    () => f.operationsCommand(f.admin, 'payroll.create', input),
    /Membership|access|Permission/i
  );
});

async function pendingUnpaid(f: Fixture, startOn: string, endOn: string) {
  await addCurrentEmployment(f);
  const { leaveManagementCommand: configure, preview: previewLeave } =
      await import('../src/modules/hr/leave-management'),
    { leaveCommand } = await import('../src/modules/hr/leave');
  const workflow = await configure(f.admin, 'workflow.save', {
    definition: {
      name: 'Synthetic payroll guard review',
      routes: [
        {
          name: 'All',
          leaveTypes: [],
          steps: [
            {
              name: 'HR',
              mode: 'any',
              approvers: { kind: 'users', userIds: [f.ids.hr] },
            },
          ],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await configure(f.admin, 'workflow.publish', {
    id: workflow.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const policy = await configure(f.admin, 'policy.save', {
    definition: {
      code: 'PAYGUARD',
      name: 'Synthetic payroll guard leave',
      leaveType: 'unpaid',
      dailyMinutes: 60,
      dayStartTime: '00:00',
      workWeek: [1, 2, 3, 4, 5, 6, 7],
      entitlementMode: 'manual',
      annualGrantMinutes: 0,
      monthlyAccrualMinutes: 0,
      allowNegative: true,
      allowedUnits: ['day'],
    },
    idempotencyKey: randomUUID(),
  });
  await configure(f.admin, 'policy.publish', {
    id: policy.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const input = {
      leaveType: 'unpaid',
      policyId: policy.id,
      startOn,
      endOn,
      unit: 'day',
    },
    p = await previewLeave(f.contexts.worker!, input);
  const leave = await leaveCommand(f.contexts.worker!, 'submit', {
    ...input,
    previewFingerprint: p.previewFingerprint,
    reason: 'Synthetic payroll adoption guard',
    idempotencyKey: randomUUID(),
  });
  return { leave, leaveCommand };
}
test('PA16 final unpaid leave approval is blocked by adopted payroll, while rejection remains possible', async () => {
  const f = await fixture(),
    { leave, leaveCommand } = await pendingUnpaid(
      f,
      '2030-03-10',
      '2030-03-10'
    ),
    row = await draft(f);
  await approve(f, row);
  await assert.rejects(
    () =>
      leaveCommand(f.contexts.hr!, 'review', {
        id: leave.id,
        version: 1,
        decision: 'approved',
        reason: 'Must not change adopted payroll coverage',
      }),
    /Approved payroll/
  );
  const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, leave.id))
    )[0]!.status,
    'pending'
  );
  await leaveCommand(f.contexts.hr!, 'review', {
    id: leave.id,
    version: 1,
    decision: 'rejected',
    reason: 'Payroll must be resolved first',
  });
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, leave.id))
    )[0]!.status,
    'rejected'
  );
});
test('PA17 a rich external-business-day claim blocks approved leave revocation outside the payroll month', async () => {
  const f = await quantityFixture(),
    { leave, leaveCommand } = await pendingUnpaid(
      f,
      '2026-09-30',
      '2026-09-30'
    );
  await leaveCommand(f.contexts.hr!, 'review', {
    id: leave.id,
    version: 1,
    decision: 'approved',
    reason: 'Synthetic early hour leave before night shift',
  });
  await richQuantityDay(f, '2026-09-30', { night: true });
  const definition = monthlyPayrollPolicy();
  definition.effectiveFrom = '2026-01-01';
  definition.timeBasis = 'rich_counted';
  definition.base = {
    kind: 'normal_time',
    unit: 'minute',
    rate: {
      currency: 'SGD',
      minorUnits: 1,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
  };
  definition.premiumRates = [];
  definition.deductions = { kind: 'not_applicable_to_normal_time' };
  const policy = (await command(f.admin, 'policy.save', {
    personId: f.person.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await command(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const row = await draft(f, { ...intent(f), period: '2026-10' });
  await approve(f, row);
  const { getLeaveEntitlements, leaveEntitlementCommand } =
    await import('../src/modules/hr/leave-entitlements');
  const revocation = (await leaveEntitlementCommand(
    f.contexts.worker!,
    'revocation.request',
    {
      requestId: leave.id,
      version: 2,
      reason: 'Synthetic request remains allowed',
      idempotencyKey: randomUUID(),
    }
  )) as { id: string };
  const detail = (await getLeaveEntitlements(f.admin, {
    view: 'revocation',
    id: revocation.id,
  })) as unknown as { canReview: boolean; blockers: string[] };
  assert.equal(detail.canReview, true);
  assert.ok(detail.blockers.length);
  const list = (await getLeaveEntitlements(f.admin, {
    view: 'revocations',
    scope: 'review',
  })) as unknown as { items: Array<{ id: string; blockers: string[] }> };
  assert.ok(list.items.find((x) => x.id === revocation.id)!.blockers.length);
  await assert.rejects(
    () =>
      leaveEntitlementCommand(f.admin, 'revocation.review', {
        id: revocation.id,
        version: 1,
        decision: 'approved',
        reason: 'Cannot change other month adopted rich dependency',
        idempotencyKey: randomUUID(),
      }),
    /Approved payroll/
  );
});

test('PA18 confirmed adjustment consumes the whole rich day once before cross-month allocation, and an unchanged no-adjustment statement remains valid', async () => {
  const otherTenant = await quantityFixture();
  for (const adjusted of [false, true]) {
    const f = await quantityFixture();
    await richQuantityDay(f, '2026-09-30', { night: true });
    const allowance = allowanceDefinition('2026-09-30');
    allowance.rate.minorUnits = 0;
    await f.publish(allowance);
    if (adjusted) {
      const definition = adjustmentDefinition('2026-09-30');
      Object.assign(definition.steps[0]!, {
        sourceMetric: 'work',
        segmentMinutes: 480,
        segmentMode: 'completed',
        deductMinutesPerSegment: 180,
        targetOrder: ['normal'],
      });
      definition.examples = [
        {
          name: 'Explicit whole day reduction',
          input: {
            buckets: {
              normal: 480,
              early_ot: 0,
              late_ot: 0,
              rest_day: 0,
              public_holiday: 0,
            },
            lateArrivalMinutes: 0,
            earlyDepartureMinutes: 0,
          },
          expectedRemaining: {
            normal: 300,
            early_ot: 0,
            late_ot: 0,
            rest_day: 0,
            public_holiday: 0,
          },
          expectedDeductedMinutes: 180,
          expectedUnappliedMinutes: 0,
        },
      ];
      await f.publish(definition);
    }
    const qp = await f.preview('2026-09-30', '2026-09-30'),
      statement = await f.draft(qp);
    assert.equal(qp.status, 'ready');
    await f.confirm(statement);
    const definition = monthlyPayrollPolicy();
    definition.effectiveFrom = '2026-01-01';
    definition.timeBasis = 'confirmed_adjusted';
    definition.base = {
      kind: 'normal_time',
      unit: 'minute',
      rate: {
        currency: 'SGD',
        minorUnits: 1,
        per: { numerator: 1, denominator: 1 },
        rounding: 'half_up',
      },
    };
    definition.premiumRates = [];
    definition.deductions = { kind: 'not_applicable_to_normal_time' };
    definition.actualDateAllocation = 'earliest_first';
    const policy = (await command(f.admin, 'policy.save', {
      personId: f.person.id,
      definition,
      idempotencyKey: randomUUID(),
    })) as PayrollSettlementMutationResult;
    await command(f.admin, 'policy.publish', {
      id: policy.id,
      version: 1,
      expectedLatestPublishedId: null,
      confirmedApplicable: true,
      idempotencyKey: randomUUID(),
    });
    const sep = {
        ...intent(f),
        period: '2026-09',
        quantityStatementIds: [statement.id],
      },
      oct = { ...sep, period: '2026-10' };
    const first = await preview(f, sep),
      second = await preview(f, oct);
    assert.equal(first.status, 'ready', JSON.stringify(first.issues));
    assert.equal(second.status, 'ready', JSON.stringify(second.issues));
    assert.equal(
      first.totals!.grossCents + second.totals!.grossCents,
      adjusted ? 300 : 480
    );
    const row = await draft(f, sep);
    await approve(f, row);
    const row2 = await draft(f, oct);
    await approve(f, row2);
    const provenance = (await get(f.admin, {
      view: 'timeProvenances',
      id: row.id,
      scope: 'management',
    })) as {
      items: Array<{
        quantityStatementId: string | null;
        adjustmentPolicyId: string | null;
        fullDay: { deduction: { normal: number } };
      }>;
    };
    assert.equal(provenance.items[0]!.quantityStatementId, statement.id);
    assert.equal(
      provenance.items[0]!.fullDay.deduction.normal,
      adjusted ? 180 : 0
    );
    assert.equal(provenance.items[0]!.adjustmentPolicyId === null, !adjusted);
    // This is a review candidate over real saved payroll data, not a project
    // report: project assignments below are synthetic and never persisted.
    for (const [payrollId, periodStart, periodEnd, expected] of [
      [row.id, '2026-09-01', '2026-09-30', first.totals!.grossCents],
      [row2.id, '2026-10-01', '2026-10-31', second.totals!.grossCents],
    ] as const) {
      const slices: PayrollSettlementTimeSlice[] = [];
      const read = async (page: number) =>
        (await get(f.contexts.finance!, {
          view: 'timeSlices',
          id: payrollId,
          scope: 'management',
          page,
          pageSize: 1,
        })) as PayrollSettlementPage<PayrollSettlementTimeSlice>;
      const firstPage = await read(1);
      assert.ok(firstPage.total > 0);
      slices.push(...firstPage.items);
      for (let page = 2; page <= firstPage.total; page++) {
        const next = await read(page);
        assert.equal(next.total, firstPage.total);
        slices.push(...next.items);
      }
      assert.equal(slices.length, firstPage.total);
      const { readCanonicalTimeReadiness } =
        await import('../src/modules/hr/project-cost/canonical-time-readiness');
      const readiness = await readCanonicalTimeReadiness(f.admin, {
        payrollId,
      });
      assert.ok(
        readiness.lines.some((line) =>
          line.evidence.rows.some(
            (entry) => entry.state === 'unsupported_rich_time'
          )
        )
      );
      assert.ok(readiness.lines.some((line) => !line.verification.verified));
      const missing = projectCandidateTime({
        periodStart,
        periodEnd,
        slices,
        assignments: [],
      });
      assert.equal(missing.allProvidedSlicesAssigned, false);
      const assigned = projectCandidateTime({
        periodStart,
        periodEnd,
        slices,
        assignments: slices
          .filter((s) => s.includedInPeriod)
          .map((s) => ({
            sliceId: s.id,
            projectId: 'synthetic-project',
            groupId: 'synthetic-group',
            jobId: 'synthetic-job',
          })),
      });
      assert.equal(assigned.allProvidedSlicesAssigned, true);
      // The synthetic policy explicitly pays one cent per normal minute.
      assert.equal(
        assigned.jobs.reduce((sum, job) => sum + job.minutes.normal, 0),
        expected
      );
      await assert.rejects(
        () =>
          get(f.contexts.worker!, {
            view: 'timeSlices',
            id: payrollId,
            scope: 'management',
          }),
        /permission/i
      );
      await assert.rejects(
        () =>
          get(otherTenant.admin, {
            view: 'timeSlices',
            id: payrollId,
            scope: 'management',
          }),
        /not found/i
      );
    }
  }
});

test('PA19 union loading preserves each saved statement window and ignores policy versions outside that window', async () => {
  const f = await fixture();
  await f.time('2030-02-28');
  const firstDefinition = allowanceDefinition('2030-02-28'),
    firstPolicy = await f.publish(firstDefinition),
    first = await f.draft(await f.preview('2030-02-28', '2030-02-28'));
  await f.confirm(first);
  await f.time('2030-03-15');
  const secondDefinition = structuredClone(firstDefinition);
  secondDefinition.effectiveFrom = '2030-03-15';
  secondDefinition.rate.minorUnits = 200;
  const secondPolicy = await f.publish(secondDefinition, firstPolicy),
    second = await f.draft(await f.preview('2030-03-15', '2030-03-15'));
  await f.confirm(second);
  const input = { ...intent(f), quantityStatementIds: [first.id, second.id] };
  const run = () => preview(f, input);
  const initial = meter
    ? await meter.run('PA19_union_preview', run, (m) =>
        console.log('PAYROLL_UNION_METRIC', JSON.stringify(m))
      )
    : { result: await run(), metrics: null };
  if (initial.metrics) assert.ok(initial.metrics.calls <= 40);
  assert.equal(
    initial.result.status,
    'ready',
    JSON.stringify(initial.result.issues)
  );
  assert.equal(initial.result.totals!.grossCents, 300200);
  const later = structuredClone(secondDefinition);
  later.effectiveFrom = '2030-04-01';
  later.rate.minorUnits = 999;
  await f.publish(later, secondPolicy);
  const next = await preview(f, input);
  assert.equal(next.sourceFingerprint, initial.result.sourceFingerprint);
  const row = await draft(f, input),
    read = await detail(f, row.id);
  const approveRun = () =>
    command(f.contexts.finance!, 'approve', {
      id: row.id,
      version: read.version,
      calculationId: read.calculationId,
      expectedSourceFingerprint: read.sourceFingerprint,
      reason: 'Synthetic measured approval',
      idempotencyKey: randomUUID(),
    });
  if (meter) {
    const approved = await meter.run('PA19_union_approve', approveRun, (m) =>
      console.log('PAYROLL_UNION_METRIC', JSON.stringify(m))
    );
    assert.ok(approved.metrics.calls <= 40);
  } else await approveRun();
  assert.equal((await detail(f, row.id)).sourceCurrent, true);
});

test('PA20 complete rich source dates freeze a next-month dependency without a work slice; precise day claims and released claims do not overlock', async () => {
  for (const night of [true, false]) {
    const f = await quantityFixture();
    const source = await richQuantityDay(f, '2026-09-30', {
      night,
      start: night ? '22:00' : '09:00',
      end: night ? '23:00' : '18:00',
      actualEndOn: '2026-09-30',
    });
    const definition = monthlyPayrollPolicy();
    definition.effectiveFrom = '2026-01-01';
    definition.timeBasis = 'rich_counted';
    definition.base = {
      kind: 'normal_time',
      unit: 'minute',
      rate: {
        currency: 'SGD',
        minorUnits: 1,
        per: { numerator: 1, denominator: 1 },
        rounding: 'half_up',
      },
    };
    definition.premiumRates = [];
    definition.deductions = { kind: 'not_applicable_to_normal_time' };
    const policy = (await command(f.admin, 'policy.save', {
      personId: f.person.id,
      definition,
      idempotencyKey: randomUUID(),
    })) as PayrollSettlementMutationResult;
    await command(f.admin, 'policy.publish', {
      id: policy.id,
      version: 1,
      expectedLatestPublishedId: null,
      confirmedApplicable: true,
      idempotencyKey: randomUUID(),
    });
    const row = await draft(f, { ...intent(f), period: '2026-09' });
    await approve(f, row);
    const before = await detail(f, row.id);
    assert.equal(before.sourceCurrent, true);
    assert.equal(before.totals.grossCents, night ? 60 : 480);
    assert.equal(source.timesheetIds.length, 1);
    const [claim] = await db()
      .select()
      .from(hrPayrollSourceClaim)
      .where(eq(hrPayrollSourceClaim.payrollId, row.id));
    assert.ok(claim);
    const frozen = JSON.parse(claim.snapshotJson);
    assert.deepEqual(frozen.wholeActualDates, ['2026-09-30']);
    assert.deepEqual(
      frozen.wholeSourceDates,
      night ? ['2026-09-30', '2026-10-01'] : ['2026-09-30']
    );
    const { leave, leaveCommand } = await pendingUnpaid(
      f,
      '2026-10-01',
      '2026-10-01'
    );
    const approveLeave = () =>
      leaveCommand(f.contexts.hr!, 'review', {
        id: leave.id,
        version: 1,
        decision: 'approved',
        reason: 'Synthetic dependency boundary review',
      });
    if (night) {
      await assert.rejects(approveLeave, /Approved payroll/);
      await assert.rejects(() => f.time('2026-10-01'), /Approved payroll/);
      const { hrLeaveRequest } =
        await import('../src/config/db/hr-leave-schema');
      assert.equal(
        (
          await db()
            .select()
            .from(hrLeaveRequest)
            .where(eq(hrLeaveRequest.id, leave.id))
        )[0]!.status,
        'pending'
      );
      assert.equal((await detail(f, row.id)).sourceCurrent, true);
      // Pre-release C1 claims had no explicit dependency dates. Preserve their bytes except
      // in this isolated compatibility fixture and prove the conservative fallback.
      const legacySnapshot = { ...frozen };
      delete legacySnapshot.wholeSourceDates;
      await db()
        .update(hrPayrollSourceClaim)
        .set({ snapshotJson: JSON.stringify(legacySnapshot) })
        .where(eq(hrPayrollSourceClaim.id, claim.id));
      await assert.rejects(approveLeave, /Approved payroll/);
      await assert.rejects(() => f.time('2026-10-01'), /Approved payroll/);
      await db()
        .update(hrPayrollSourceClaim)
        .set({ snapshotJson: claim.snapshotJson })
        .where(eq(hrPayrollSourceClaim.id, claim.id));
      await command(f.admin, 'void', {
        id: row.id,
        version: before.version,
        reason: 'Release adopted whole source before correcting it',
        idempotencyKey: randomUUID(),
      });
    }
    await approveLeave();
    await f.time('2026-10-01');
    if (!night) assert.equal((await detail(f, row.id)).sourceCurrent, true);
  }
});

test('PA25 a manual absence over approved worked minutes blocks instead of paying and deducting the same time', async () => {
  const f = await fixture();
  const definition = monthlyPayrollPolicy();
  if (definition.deductions.kind === 'explicit_coverage')
    definition.deductions.absence = {
      enabled: true,
      rate: {
        currency: 'SGD',
        minorUnits: 10,
        per: { numerator: 1, denominator: 1 },
        rounding: 'half_up',
      },
    };
  const policies = (await get(f.admin, {
    view: 'policies',
    personId: f.person.id,
  })) as { items: Array<{ id: string; version: number }> };
  const row = (await command(f.admin, 'policy.save', {
    id: policies.items[0]!.id,
    version: policies.items[0]!.version,
    personId: f.person.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await command(f.admin, 'policy.publish', {
    id: row.id,
    version: row.version,
    expectedLatestPublishedId: policies.items[0]!.id,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  // Approved work 09:00-10:00 on 2030-03-04.
  const work = await f.time('2030-03-04');
  const absent = (startMinute: number, endMinute: number) => ({
    ...intent(f),
    absenceDays: [
      {
        date: '2030-03-04',
        intervals: [{ startMinute, endMinute }],
        employeeExplanation: 'Synthetic absence',
        managementReason: 'Synthetic manual entry',
      },
    ],
  });
  const overlapping = await preview(f, absent(9 * 60, 9 * 60 + 30));
  assert.equal(overlapping.status, 'blocked');
  const issue = overlapping.issues.find(
    (i) => i.code === 'payroll_absence_overlaps_work'
  );
  assert.ok(issue, JSON.stringify(overlapping.issues));
  assert.equal(issue.date, '2030-03-04');
  assert.equal(issue.sourceId, work.id);
  const separate = await preview(f, absent(10 * 60, 11 * 60));
  assert.ok(
    !separate.issues.some((i) => i.code === 'payroll_absence_overlaps_work'),
    JSON.stringify(separate.issues)
  );
  assert.equal(separate.status, 'ready', JSON.stringify(separate.issues));
  assert.equal(separate.totals!.otherDeductionsCents, 600);
});

test('payroll claim tenant setting foundation isolates tenants, audits and guards stale writes', async () => {
  const first = await fixture(),
    second = await fixture();
  const { capturePayrollClaimSetting, savePayrollClaimSetting } =
    await import('../src/modules/hr/payroll-settlement/claim-tenant-setting');
  const { hrAuditLog, hrCompany } =
    await import('../src/config/db/hr-core-schema');
  const { atomic } = await import('../src/core/db/atomic');
  const initial = await capturePayrollClaimSetting(first.company.id);
  assert.equal(initial.enabled, false);
  assert.equal(initial.version, 0);
  assert.equal(
    ((await get(first.admin, { view: 'claimSetting' })) as any).enabled,
    false
  );
  await assert.rejects(
    get(first.contexts.worker!, { view: 'claimSetting' }),
    /Administrator access|Permission denied/
  );
  await assert.rejects(
    get(first.contexts.finance!, { view: 'claimSetting' }),
    /Administrator access|Permission denied/
  );
  const input = {
    enabled: true,
    version: 0,
    reason: 'Synthetic configuration',
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    savePayrollClaimSetting(first.contexts.worker!, input),
    /Administrator access|Permission denied/
  );
  await command(first.admin, 'claimSetting.save', input);
  await savePayrollClaimSetting(first.admin, input);
  const enabled = await capturePayrollClaimSetting(first.company.id);
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.version, 1);
  assert.equal(
    (await capturePayrollClaimSetting(second.company.id)).enabled,
    false
  );
  await assert.rejects(
    savePayrollClaimSetting(first.admin, {
      ...input,
      reason: 'Different request',
    }),
    /Idempotency key/
  );
  await savePayrollClaimSetting(second.admin, input);
  await assert.rejects(
    savePayrollClaimSetting(first.admin, {
      ...input,
      idempotencyKey: randomUUID(),
    }),
    /changed/
  );
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, first.company.id),
        eq(hrAuditLog.action, 'payrollClaim.settings')
      )
    );
  assert.equal(audits.length, 1);
  assert.equal(audits[0].reason, input.reason);
  await savePayrollClaimSetting(first.admin, {
    enabled: false,
    version: 1,
    reason: 'Synthetic disable',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    atomic((q) => [
      q
        .update(hrCompany)
        .set({ name: 'must roll back' })
        .where(eq(hrCompany.id, first.company.id)),
      enabled.guard,
    ]),
    /settings changed/
  );
  const [company] = await db()
    .select()
    .from(hrCompany)
    .where(eq(hrCompany.id, first.company.id));
  assert.notEqual(company.name, 'must roll back');
  const disabled = await capturePayrollClaimSetting(first.company.id);
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.version, 2);
  assert.equal(
    (await capturePayrollClaimSetting(second.company.id)).enabled,
    true
  );
});

test('reimbursement capability is independently enabled by tenant under the platform gate', async () => {
  const first = await fixture(),
    second = await fixture();
  const { claimRequest } = await import('../src/config/db/hr-claim-schema');
  const claimIds = [randomUUID(), randomUUID()];
  for (const [index, tenant] of [first, second].entries())
    await db().insert(claimRequest).values({
      id: claimIds[index],
      companyId: tenant.company.id,
      personId: tenant.person.id,
      applicantUserId: tenant.contexts.worker!.userId,
      createdBy: tenant.contexts.worker!.userId,
      policyId: 'synthetic-policy',
      category: 'synthetic-expense',
      version: 1,
      status: 'approved',
      draftJson: '{}',
      amountCents: 1200,
      currency: 'SGD',
      bucketMonth: '2030-03',
      reservationJson: '[]',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  const before = process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
  try {
    delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
    const disabledA: any = await get(first.contexts.finance!, {
      view: 'configuration',
    });
    const disabledB: any = await get(second.contexts.finance!, {
      view: 'configuration',
    });
    assert.equal(disabledA.canSelectExpenseClaims, false);
    assert.equal(disabledB.canSelectExpenseClaims, false);
    await assert.rejects(
      command(first.contexts.finance!, 'preview', {
        intent: { ...intent(first), claimRequestIds: [claimIds[0]] },
      }),
      /not enabled/
    );
    process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = 'true';
    await enableClaimSetting(first);
    const enabledA: any = await get(first.contexts.finance!, {
      view: 'configuration',
    });
    const enabledB: any = await get(second.contexts.finance!, {
      view: 'configuration',
    });
    assert.equal(enabledA.canSelectExpenseClaims, true);
    assert.equal(enabledB.canSelectExpenseClaims, false);
    await assert.rejects(
      command(second.contexts.finance!, 'preview', {
        intent: { ...intent(second), claimRequestIds: [claimIds[1]] },
      }),
      /not enabled/
    );
    const firstIntent = { ...intent(first), claimRequestIds: [claimIds[0]] };
    const preflight = (await command(first.contexts.finance!, 'preview', {
      intent: firstIntent,
    })) as PayrollSettlementPreview;
    const { savePayrollClaimSetting } =
      await import('../src/modules/hr/payroll-settlement/claim-tenant-setting');
    await savePayrollClaimSetting(first.admin, {
      enabled: false,
      version: 1,
      reason: 'Synthetic disable after preview',
      idempotencyKey: randomUUID(),
    });
    await assert.rejects(
      command(first.contexts.finance!, 'draft.create', {
        intent: firstIntent,
        expectedSourceFingerprint: preflight.sourceFingerprint,
        expectedIntentFingerprint: preflight.intentFingerprint,
        idempotencyKey: randomUUID(),
      }),
      /not enabled/
    );
    await savePayrollClaimSetting(first.admin, {
      enabled: true,
      version: 2,
      reason: 'Synthetic reenable',
      idempotencyKey: randomUUID(),
    });
    await enableClaimSetting(second);
    for (const [index, tenant] of [first, second].entries()) {
      const preview = (await command(tenant.contexts.finance!, 'preview', {
        intent: { ...intent(tenant), claimRequestIds: [claimIds[index]] },
      })) as PayrollSettlementPreview;
      assert.equal(preview.status, 'ready');
      assert.ok(
        preview.lines.items.some(
          (line) =>
            line.category === 'reimbursement' && line.amountCents === 1200
        )
      );
    }
    await assert.rejects(
      command(first.contexts.finance!, 'preview', {
        intent: { ...intent(first), claimRequestIds: [claimIds[1]] },
      }),
      /unavailable/
    );
    const ordinary: any = await get(second.contexts.worker!, {
      view: 'configuration',
    });
    assert.equal(ordinary.canSelectExpenseClaims, false);
  } finally {
    if (before === undefined)
      delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
    else process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = before;
  }
});

test('experimental reimbursement freezes approved claim, blocks payments and releases on unpaid void', async () => {
  const { claimRequest, claimPaymentAllocation, claimPayrollCashEvent } =
    await import('../src/config/db/hr-claim-schema');
  const { independentChecker } =
    await import('./helpers/hr-independent-checker');
  const f = await fixture(),
    maker = f.contexts.finance!,
    checker = await independentChecker(f.admin, 'finance');
  await enableClaimSetting(f);
  const claimId = randomUUID();
  await db().insert(claimRequest).values({
    id: claimId,
    companyId: f.company.id,
    personId: f.person.id,
    applicantUserId: f.contexts.worker!.userId,
    createdBy: f.contexts.worker!.userId,
    policyId: 'synthetic-policy',
    category: 'synthetic-expense',
    version: 1,
    status: 'approved',
    draftJson: '{}',
    amountCents: 1200,
    currency: 'SGD',
    bucketMonth: '2030-03',
    reservationJson: '[]',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  const v = { ...intent(f), claimRequestIds: [claimId] };
  delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
  await assert.rejects(command(maker, 'preview', { intent: v }), /not enabled/);
  process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = 'true';
  try {
    await assert.rejects(
      command(maker, 'preview', {
        intent: {
          ...v,
          manualLines: [
            {
              key: 'manual-1',
              kind: 'reimbursement',
              label: 'Duplicate',
              amountCents: 1200,
              employeeExplanation: 'Synthetic',
              managementReason: 'Synthetic',
            },
          ],
        },
      }),
      /cannot be mixed/
    );
    const p = (await command(maker, 'preview', {
      intent: v,
    })) as PayrollSettlementPreview;
    assert.equal(p.status, 'ready');
    assert.ok(
      p.lines.items.some(
        (line) => line.category === 'reimbursement' && line.amountCents === 1200
      )
    );
    const row = (await command(maker, 'draft.create', {
      intent: v,
      expectedSourceFingerprint: p.sourceFingerprint,
      expectedIntentFingerprint: p.intentFingerprint,
      idempotencyKey: randomUUID(),
    })) as PayrollSettlementMutationResult;
    const draftDetail = await detail(f, row.id, maker);
    const { savePayrollClaimSetting } =
      await import('../src/modules/hr/payroll-settlement/claim-tenant-setting');
    await savePayrollClaimSetting(f.admin, {
      enabled: false,
      version: 1,
      reason: 'Synthetic disable before review',
      idempotencyKey: randomUUID(),
    });
    const disabledDetail = (await get(checker, {
      view: 'payroll',
      id: row.id,
      scope: 'management',
    })) as PayrollSettlementDetail;
    assert.equal(disabledDetail.sourceCurrent, false);
    assert.deepEqual(disabledDetail.issueCodes, ['payroll_claim_disabled']);
    await assert.rejects(
      command(checker, 'approve', {
        id: row.id,
        version: draftDetail.version,
        calculationId: draftDetail.calculationId,
        expectedSourceFingerprint: draftDetail.sourceFingerprint,
        reason: 'Synthetic review',
        idempotencyKey: randomUUID(),
      }),
      /not enabled/
    );
    await savePayrollClaimSetting(f.admin, {
      enabled: true,
      version: 2,
      reason: 'Synthetic enable before review',
      idempotencyKey: randomUUID(),
    });
    const approved = (await command(checker, 'approve', {
      id: row.id,
      version: draftDetail.version,
      calculationId: draftDetail.calculationId,
      expectedSourceFingerprint: draftDetail.sourceFingerprint,
      reason: 'Synthetic independent approval',
      idempotencyKey: randomUUID(),
    })) as PayrollSettlementMutationResult;
    assert.equal((await detail(f, row.id, maker)).sourceCurrent, true);
    assert.equal((await detail(f, row.id, f.admin)).sourceCurrent, true);
    delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
    assert.equal((await detail(f, row.id, maker)).sourceCurrent, true);
    process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = 'true';
    const [reserved] = await db()
      .select()
      .from(claimRequest)
      .where(eq(claimRequest.id, claimId));
    assert.equal(reserved.allocatedCents, 1200);
    assert.equal(reserved.paidCents, 0);
    const [allocation] = await db()
      .select()
      .from(claimPaymentAllocation)
      .where(eq(claimPaymentAllocation.requestId, claimId));
    assert.equal(allocation.sourceKind, 'payroll');
    assert.equal(allocation.state, 'reserved');
    await assert.rejects(
      f.operationsCommand(maker, 'payment.create', {
        payrollId: row.id,
        version: approved.version,
        amountCents: 1200,
        paidOn: '2030-03-31',
        method: 'cash',
        reference: 'SYNTHETIC',
        idempotencyKey: randomUUID(),
      })
    );
    const [beforeVoid] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, row.id));
    assert.equal(beforeVoid.paidCents, 0);
    const payInput = {
      payrollId: row.id,
      version: approved.version,
      amountCents: p.totals!.netCents,
      paidOn: '2030-03-31',
      method: 'cash',
      reference: 'SYNTHETIC-FULL',
      idempotencyKey: randomUUID(),
    };
    await assert.rejects(
      f.operationsCommand(f.admin, 'payment.create', payInput)
    );
    const payment = await f.operationsCommand(
      maker,
      'payment.create',
      payInput
    );
    assert.deepEqual(
      await f.operationsCommand(maker, 'payment.create', payInput),
      payment
    );
    const [paidClaim] = await db()
      .select()
      .from(claimRequest)
      .where(eq(claimRequest.id, claimId));
    const [paidAllocation] = await db()
      .select()
      .from(claimPaymentAllocation)
      .where(eq(claimPaymentAllocation.id, allocation.id));
    assert.equal(paidClaim.paidCents, 1200);
    assert.equal(paidClaim.allocatedCents, 0);
    assert.equal(paidClaim.status, 'paid');
    assert.equal((await detail(f, row.id, maker)).sourceCurrent, true);
    const { hrPayment } = await import('../src/config/db/hr-operations-schema');
    await db()
      .update(hrPayment)
      .set({ status: 'reversed' })
      .where(eq(hrPayment.id, payment.id));
    assert.equal((await detail(f, row.id, maker)).sourceCurrent, false);
    await db()
      .update(hrPayment)
      .set({ status: 'posted' })
      .where(eq(hrPayment.id, payment.id));
    assert.equal(paidAllocation.state, 'paid');
    assert.equal(paidAllocation.evidenceId, payment.id);
    const reversal = {
      id: payment.id,
      version: 1,
      occurredOn: '2030-03-31',
      reason: 'Synthetic correction',
      idempotencyKey: randomUUID(),
    };
    await assert.rejects(
      f.operationsCommand(f.admin, 'payment.reverse', reversal)
    );
    const reversed = await f.operationsCommand(
      maker,
      'payment.reverse',
      reversal
    );
    assert.deepEqual(
      await f.operationsCommand(maker, 'payment.reverse', reversal),
      reversed
    );
    const [reopenedClaim] = await db()
      .select()
      .from(claimRequest)
      .where(eq(claimRequest.id, claimId));
    assert.equal(reopenedClaim.paidCents, 0);
    assert.equal(reopenedClaim.allocatedCents, 1200);
    assert.equal((await detail(f, row.id, maker)).sourceCurrent, true);
    await db()
      .update(claimRequest)
      .set({ category: 'tampered' })
      .where(eq(claimRequest.id, claimId));
    assert.equal((await detail(f, row.id, maker)).sourceCurrent, false);
    await db()
      .update(claimRequest)
      .set({ category: 'synthetic-expense' })
      .where(eq(claimRequest.id, claimId));
    const [afterReversal] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, row.id));
    assert.equal(afterReversal.paidCents, 0);
    const cashEvents = await db()
      .select()
      .from(claimPayrollCashEvent)
      .where(eq(claimPayrollCashEvent.requestId, claimId));
    assert.equal(cashEvents.length, 2);
    assert.equal(
      cashEvents.find((e: any) => e.kind === 'pay').paymentId,
      payment.id
    );
    assert.equal(
      cashEvents.find((e: any) => e.kind === 'reverse').paymentId,
      payment.id
    );
    assert.equal(
      cashEvents.find((e: any) => e.kind === 'reverse').cashEntryId,
      reversed.id
    );
    await assert.rejects(
      command(checker, 'voidAndReopen', {
        id: row.id,
        version: afterReversal.version,
        reason: 'Synthetic reopen',
        idempotencyKey: randomUUID(),
      })
    );
    await command(checker, 'void', {
      id: row.id,
      version: afterReversal.version,
      reason: 'Synthetic cancellation',
      idempotencyKey: randomUUID(),
    });
    const [released] = await db()
      .select()
      .from(claimRequest)
      .where(eq(claimRequest.id, claimId));
    assert.equal(released.allocatedCents, 0);
    assert.equal(released.paidCents, 0);
    assert.equal(
      (
        await db()
          .select()
          .from(claimPaymentAllocation)
          .where(eq(claimPaymentAllocation.id, allocation.id))
      )[0].state,
      'released'
    );
  } finally {
    delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
  }
});

test('experimental claim approval and external payment compete atomically', async () => {
  const { claimRequest, claimPaymentAllocation } =
    await import('../src/config/db/hr-claim-schema');
  const { ClaimService } = await import('../src/modules/hr/claims/service');
  const { claimAuthority } = await import('../src/modules/hr/claims/authority');
  const { independentChecker } =
    await import('./helpers/hr-independent-checker');
  const f = await fixture(),
    maker = f.contexts.finance!,
    checker = await independentChecker(f.admin, 'finance'),
    claimId = randomUUID();
  await enableClaimSetting(f);
  await db().insert(claimRequest).values({
    id: claimId,
    companyId: f.company.id,
    personId: f.person.id,
    applicantUserId: f.contexts.worker!.userId,
    createdBy: f.contexts.worker!.userId,
    policyId: 'synthetic-policy',
    category: 'synthetic-expense',
    version: 1,
    status: 'approved',
    draftJson: '{}',
    amountCents: 1200,
    currency: 'SGD',
    bucketMonth: '2030-03',
    reservationJson: '[]',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = 'true';
  try {
    const v = { ...intent(f), claimRequestIds: [claimId] },
      p = (await command(maker, 'preview', {
        intent: v,
      })) as PayrollSettlementPreview;
    const row = (await command(maker, 'draft.create', {
      intent: v,
      expectedSourceFingerprint: p.sourceFingerprint,
      expectedIntentFingerprint: p.intentFingerprint,
      idempotencyKey: randomUUID(),
    })) as PayrollSettlementMutationResult;
    const d = await detail(f, row.id, maker);
    const finance = new ClaimService(claimAuthority(checker)),
      actor = { companyId: f.company.id, userId: checker.userId };
    const results = await Promise.allSettled([
      command(checker, 'approve', {
        id: row.id,
        version: d.version,
        calculationId: d.calculationId,
        expectedSourceFingerprint: d.sourceFingerprint,
        reason: 'Synthetic independent review',
        idempotencyKey: randomUUID(),
      }),
      finance.recordExpensePayment(actor, {
        id: claimId,
        version: 1,
        amountCents: 1200,
        paidOn: '2020-01-01',
        method: 'cash',
        reference: randomUUID(),
        evidence: 'Synthetic only',
        reason: 'Synthetic registration',
        confirmedExternalPayment: true,
        operationKey: randomUUID(),
      }),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const [claim] = await db()
      .select()
      .from(claimRequest)
      .where(eq(claimRequest.id, claimId));
    assert.equal(claim.paidCents + claim.allocatedCents, 1200);
    const allocations = await db()
      .select()
      .from(claimPaymentAllocation)
      .where(eq(claimPaymentAllocation.requestId, claimId));
    assert.equal(
      allocations.filter(
        (a: any) => a.state === 'paid' || a.state === 'reserved'
      ).length,
      1
    );
  } finally {
    delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
  }
});

test('experimental full cash payment allocates several approved claims and reverses all atomically', async () => {
  const { claimRequest, claimPaymentAllocation, claimPayrollCashEvent } =
    await import('../src/config/db/hr-claim-schema');
  const { independentChecker } =
    await import('./helpers/hr-independent-checker');
  const f = await fixture(),
    maker = f.contexts.finance!,
    checker = await independentChecker(f.admin, 'finance');
  await enableClaimSetting(f);
  const ids = Array.from({ length: 5 }, () => randomUUID()),
    amounts = [1200, 800, 400, 300, 200];
  for (let i = 0; i < ids.length; i++)
    await db().insert(claimRequest).values({
      id: ids[i],
      companyId: f.company.id,
      personId: f.person.id,
      applicantUserId: f.contexts.worker!.userId,
      createdBy: f.contexts.worker!.userId,
      policyId: 'synthetic-policy',
      category: 'synthetic-expense',
      version: 1,
      status: 'approved',
      draftJson: '{}',
      amountCents: amounts[i],
      currency: 'SGD',
      bucketMonth: '2030-03',
      reservationJson: '[]',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = 'true';
  try {
    const v = { ...intent(f), claimRequestIds: ids },
      p = (await command(maker, 'preview', {
        intent: v,
      })) as PayrollSettlementPreview;
    assert.equal(p.status, 'ready');
    assert.equal(
      p.lines.items.filter((line) => line.category === 'reimbursement').length,
      5
    );
    await assert.rejects(
      command(maker, 'preview', {
        intent: { ...v, claimRequestIds: [...ids, randomUUID()] },
      })
    );
    const row = (await command(maker, 'draft.create', {
      intent: v,
      expectedSourceFingerprint: p.sourceFingerprint,
      expectedIntentFingerprint: p.intentFingerprint,
      idempotencyKey: randomUUID(),
    })) as PayrollSettlementMutationResult;
    const d = await detail(f, row.id, maker);
    const approved = (await command(checker, 'approve', {
      id: row.id,
      version: d.version,
      calculationId: d.calculationId,
      expectedSourceFingerprint: d.sourceFingerprint,
      reason: 'Synthetic independent review',
      idempotencyKey: randomUUID(),
    })) as PayrollSettlementMutationResult;
    await assert.rejects(
      f.operationsCommand(maker, 'payment.create', {
        payrollId: row.id,
        version: approved.version,
        amountCents: p.totals!.netCents - 1,
        paidOn: '2030-03-31',
        method: 'cash',
        reference: 'SYNTHETIC-PARTIAL',
        idempotencyKey: randomUUID(),
      })
    );
    await assert.rejects(
      f.operationsCommand(maker, 'payment.create', {
        payrollId: row.id,
        version: approved.version,
        amountCents: p.totals!.netCents + 1,
        paidOn: '2030-03-31',
        method: 'cash',
        reference: 'SYNTHETIC-EXCESS',
        idempotencyKey: randomUUID(),
      })
    );
    const { prepareClaimPayrollCash } =
      await import('../src/modules/hr/payroll-settlement/claim-payroll-cash');
    const { atomic } = await import('../src/core/db/atomic');
    const [payroll] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, row.id));
    const stalePlan = await prepareClaimPayrollCash(
      maker,
      payroll,
      p.totals!.netCents,
      randomUUID(),
      'pay'
    );
    await db()
      .update(claimRequest)
      .set({ version: sql`${claimRequest.version}+1` })
      .where(eq(claimRequest.id, ids[1]));
    await assert.rejects(
      atomic((q) => [...stalePlan!.guards(), ...stalePlan!.steps(q)])
    );
    const [stillUnpaid] = await db()
      .select()
      .from(claimRequest)
      .where(eq(claimRequest.id, ids[0]));
    assert.equal(stillUnpaid.paidCents, 0);
    assert.equal(stillUnpaid.allocatedCents, amounts[0]);
    const pay = await f.operationsCommand(maker, 'payment.create', {
      payrollId: row.id,
      version: approved.version,
      amountCents: p.totals!.netCents,
      paidOn: '2030-03-31',
      method: 'cash',
      reference: 'SYNTHETIC-MULTI',
      idempotencyKey: randomUUID(),
    });
    for (let i = 0; i < ids.length; i++) {
      const [claim] = await db()
        .select()
        .from(claimRequest)
        .where(eq(claimRequest.id, ids[i]));
      assert.equal(claim.paidCents, amounts[i]);
      assert.equal(claim.allocatedCents, 0);
    }
    await f.operationsCommand(maker, 'payment.reverse', {
      id: pay.id,
      version: 1,
      occurredOn: '2030-03-31',
      reason: 'Synthetic correction',
      idempotencyKey: randomUUID(),
    });
    for (let i = 0; i < ids.length; i++) {
      const [claim] = await db()
        .select()
        .from(claimRequest)
        .where(eq(claimRequest.id, ids[i]));
      assert.equal(claim.paidCents, 0);
      assert.equal(claim.allocatedCents, amounts[i]);
      const rows = await db()
        .select()
        .from(claimPayrollCashEvent)
        .where(eq(claimPayrollCashEvent.requestId, ids[i]));
      assert.equal(rows.length, 2);
      assert.ok(rows.every((event: any) => event.paymentId === pay.id));
      const [allocation] = await db()
        .select()
        .from(claimPaymentAllocation)
        .where(eq(claimPaymentAllocation.requestId, ids[i]));
      assert.equal(allocation.state, 'reserved');
    }
  } finally {
    delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
  }
});

test('experimental bank reconciliation and return keep multiple claims in step with full payroll', async () => {
  const { claimRequest, claimPaymentAllocation, claimPayrollCashEvent } =
    await import('../src/config/db/hr-claim-schema');
  const { hrPayrollPaymentItem } =
    await import('../src/config/db/hr-bank-export-schema');
  const { hrPayment } = await import('../src/config/db/hr-operations-schema');
  const { bankExportCommand: bank } =
    await import('../src/modules/hr/bank-export');
  const { singaporeToday } = await import('../src/modules/hr/core');
  const { independentChecker } =
    await import('./helpers/hr-independent-checker');
  const f = await fixture(),
    maker = f.contexts.finance!,
    checker = await independentChecker(f.admin, 'finance');
  await enableClaimSetting(f);
  const ids = [randomUUID(), randomUUID()],
    amounts = [1200, 800];
  for (let i = 0; i < ids.length; i++)
    await db().insert(claimRequest).values({
      id: ids[i],
      companyId: f.company.id,
      personId: f.person.id,
      applicantUserId: f.contexts.worker!.userId,
      createdBy: f.contexts.worker!.userId,
      policyId: 'synthetic-policy',
      category: 'synthetic-expense',
      version: 1,
      status: 'approved',
      draftJson: '{}',
      amountCents: amounts[i],
      currency: 'SGD',
      bucketMonth: '2030-03',
      reservationJson: '[]',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = 'true';
  try {
    const v = { ...intent(f), claimRequestIds: ids },
      p = (await command(maker, 'preview', {
        intent: v,
      })) as PayrollSettlementPreview;
    const row = (await command(maker, 'draft.create', {
      intent: v,
      expectedSourceFingerprint: p.sourceFingerprint,
      expectedIntentFingerprint: p.intentFingerprint,
      idempotencyKey: randomUUID(),
    })) as PayrollSettlementMutationResult;
    const d = await detail(f, row.id, maker);
    await command(checker, 'approve', {
      id: row.id,
      version: d.version,
      calculationId: d.calculationId,
      expectedSourceFingerprint: d.sourceFingerprint,
      reason: 'Synthetic independent review',
      idempotencyKey: randomUUID(),
    });
    const formatProfile = {
      templateId: 'synthetic-qa-only',
      specVersion: 'TEST-1',
      bankId: 'DBS',
      companyApproved: true,
      approval: {
        approvedBy: 'Fictional QA Finance',
        approvedAt: '2026-10-26T00:00:00.000Z',
        source: 'Synthetic integration fixture; not bank compatible',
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
    };
    const profile = await bank(maker, 'profile.save', {
      bankId: 'DBS',
      label: 'Fictional payroll account',
      debitAccount: '001234567890',
      debitAccountName: 'Fictional Employer',
      debitBankBic: 'DBSSSGSGXXX',
      organisationId: 'TESTCO',
      formatProfile,
      companyConfirmed: true,
      confirmationReference: 'Synthetic only',
      enabled: true,
      idempotencyKey: randomUUID(),
    });
    const beneficiary = await bank(maker, 'beneficiary.save', {
      personId: f.person.id,
      bankBic: 'OCBCSGSGXXX',
      bankAccount: '009876543210',
      accountName: 'Fictional Worker',
      idempotencyKey: randomUUID(),
    });
    await bank(checker, 'beneficiary.confirm', {
      id: beneficiary.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    const otherPerson = await f.coreCommand(f.admin, 'person.save', {
      fullName: 'Synthetic second beneficiary',
      status: 'active',
    });
    const otherPayroll = await f.operationsCommand(maker, 'payroll.create', {
      personId: otherPerson.id,
      period: '2030-03',
      grossCents: 50000,
      idempotencyKey: randomUUID(),
    });
    await f.operationsCommand(checker, 'payroll.approve', {
      id: otherPayroll.id,
      version: 1,
      ruleReviewNote: 'Synthetic independent review',
    });
    const otherBeneficiary = await bank(maker, 'beneficiary.save', {
      personId: otherPerson.id,
      bankBic: 'OCBCSGSGXXX',
      bankAccount: '009876543211',
      accountName: 'Fictional Other',
      idempotencyKey: randomUUID(),
    });
    await bank(checker, 'beneficiary.confirm', {
      id: otherBeneficiary.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    const batchInput = {
      profileId: profile.id,
      payrollIds: [row.id, otherPayroll.id],
      paymentDate: singaporeToday(),
      reference: 'SYNTHETIC ONLY',
      idempotencyKey: randomUUID(),
    };
    await assert.rejects(bank(f.admin, 'batch.create', batchInput));
    const [payrollBeforeRace] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, row.id));
    const races = await Promise.allSettled([
      bank(maker, 'batch.create', batchInput),
      f.operationsCommand(maker, 'payment.create', {
        payrollId: row.id,
        version: payrollBeforeRace.version,
        amountCents: p.totals!.netCents,
        paidOn: singaporeToday(),
        method: 'cash',
        reference: 'SYNTHETIC-RACE',
        idempotencyKey: randomUUID(),
      }),
    ]);
    assert.equal(
      races.filter((result) => result.status === 'fulfilled').length,
      1
    );
    const manualWon = races[1].status === 'fulfilled';
    let batch: any;
    if (manualWon) {
      const manual = (races[1] as PromiseFulfilledResult<any>).value;
      await f.operationsCommand(maker, 'payment.reverse', {
        id: manual.id,
        version: 1,
        occurredOn: singaporeToday(),
        reason: 'Synthetic race reversal',
        idempotencyKey: randomUUID(),
      });
      batchInput.idempotencyKey = randomUUID();
      batch = await bank(maker, 'batch.create', batchInput);
    } else batch = (races[0] as PromiseFulfilledResult<any>).value;
    assert.deepEqual(await bank(maker, 'batch.create', batchInput), batch);
    for (const id of ids) {
      const [c] = await db()
        .select()
        .from(claimRequest)
        .where(eq(claimRequest.id, id));
      assert.equal(c.paidCents, 0);
      assert.equal(c.status, 'approved');
    }
    const [reservedPayroll] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, row.id));
    assert.equal(reservedPayroll.bankReservedCents, p.totals!.netCents);
    await assert.rejects(
      f.operationsCommand(maker, 'payment.create', {
        payrollId: row.id,
        version: reservedPayroll.version,
        amountCents: p.totals!.netCents,
        paidOn: singaporeToday(),
        method: 'cash',
        reference: 'SYNTHETIC-RACE',
        idempotencyKey: randomUUID(),
      })
    );
    const { savePayrollClaimSetting } =
      await import('../src/modules/hr/payroll-settlement/claim-tenant-setting');
    await savePayrollClaimSetting(f.admin, {
      enabled: false,
      version: 1,
      reason: 'Synthetic stop before export',
      idempotencyKey: randomUUID(),
    });
    await assert.rejects(
      bank(maker, 'batch.export', {
        id: batch.id,
        version: 1,
        idempotencyKey: randomUUID(),
      }),
      /disabled/
    );
    await savePayrollClaimSetting(f.admin, {
      enabled: true,
      version: 2,
      reason: 'Synthetic allow export',
      idempotencyKey: randomUUID(),
    });
    await bank(maker, 'batch.export', {
      id: batch.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    await bank(maker, 'batch.recordSubmission', {
      id: batch.id,
      version: 2,
      bankReference: 'SYNTHETIC-UPLOAD',
      evidenceReference: 'Synthetic upload only',
      idempotencyKey: randomUUID(),
    });
    // Disabling new work must not prevent recording the result of an already submitted bank instruction.
    await savePayrollClaimSetting(f.admin, {
      enabled: false,
      version: 3,
      reason: 'Synthetic stop after submission',
      idempotencyKey: randomUUID(),
    });
    await assert.rejects(
      bank(maker, 'batch.create', {
        ...batchInput,
        idempotencyKey: randomUUID(),
      })
    );
    for (const id of ids) {
      const [c] = await db()
        .select()
        .from(claimRequest)
        .where(eq(claimRequest.id, id));
      assert.equal(c.paidCents, 0);
    }
    const items = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.batchId, batch.id));
    const item = items.find((entry: any) => entry.payrollId === row.id)!;
    const otherItem = items.find(
      (entry: any) => entry.payrollId === otherPayroll.id
    )!;
    const input = {
      id: batch.id,
      version: 3,
      itemId: item.id,
      itemVersion: 1,
      paidOn: singaporeToday(),
      bankReference: 'SYNTHETIC-CLEARED',
      evidenceReference: 'Synthetic statement',
      idempotencyKey: randomUUID(),
    };
    await assert.rejects(
      bank(maker, 'batch.reconcileItem', { ...input, evidenceReference: '' })
    );
    const attempts = await Promise.allSettled([
      bank(maker, 'batch.reconcileItem', input),
      bank(maker, 'batch.reconcileItem', input),
    ]);
    assert.ok(attempts.every((x) => x.status === 'fulfilled'));
    const settled = (attempts[0] as PromiseFulfilledResult<any>).value;
    for (let i = 0; i < ids.length; i++) {
      const [c] = await db()
        .select()
        .from(claimRequest)
        .where(eq(claimRequest.id, ids[i]));
      assert.equal(c.paidCents, amounts[i]);
      assert.equal(c.allocatedCents, 0);
    }
    const correction = {
      id: batch.id,
      version: 4,
      itemId: item.id,
      itemVersion: 2,
      occurredOn: singaporeToday(),
      reason: 'Synthetic incorrect entry',
      evidenceReference: 'Synthetic correction',
      idempotencyKey: randomUUID(),
    };
    const corrected = await bank(
      maker,
      'batch.reopenReconciliation',
      correction
    );
    assert.deepEqual(
      await bank(maker, 'batch.reopenReconciliation', correction),
      corrected
    );
    for (let i = 0; i < ids.length; i++) {
      const [c] = await db()
        .select()
        .from(claimRequest)
        .where(eq(claimRequest.id, ids[i]));
      assert.equal(c.paidCents, 0);
      assert.equal(c.allocatedCents, amounts[i]);
    }
    const [reopened] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, row.id));
    assert.equal(reopened.bankReservedCents, p.totals!.netCents);
    const settledAgain = await bank(maker, 'batch.reconcileItem', {
      ...input,
      version: 5,
      itemVersion: 3,
      bankReference: 'SYNTHETIC-CLEARED-2',
      idempotencyKey: randomUUID(),
    });
    await bank(maker, 'batch.releaseItem', {
      id: batch.id,
      version: 6,
      itemId: item.id,
      itemVersion: 4,
      outcome: 'bank_returned',
      occurredOn: singaporeToday(),
      reason: 'Synthetic returned funds',
      evidenceReference: 'Synthetic return record',
      idempotencyKey: randomUUID(),
    });
    const [finalPayroll] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, row.id));
    assert.equal(finalPayroll.paidCents, 0);
    assert.equal(finalPayroll.bankReservedCents, 0);
    for (let i = 0; i < ids.length; i++) {
      const [c] = await db()
        .select()
        .from(claimRequest)
        .where(eq(claimRequest.id, ids[i]));
      assert.equal(c.paidCents, 0);
      assert.equal(c.allocatedCents, amounts[i]);
      const events = await db()
        .select()
        .from(claimPayrollCashEvent)
        .where(eq(claimPayrollCashEvent.requestId, ids[i]));
      assert.equal(events.length, manualWon ? 6 : 4);
      assert.equal(
        events.filter((event: any) => event.paymentId === settled.paymentId)
          .length,
        2
      );
      assert.equal(
        events.filter(
          (event: any) => event.paymentId === settledAgain.paymentId
        ).length,
        2
      );
    }
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayment)
          .where(eq(hrPayment.id, settled.paymentId))
      )[0].status,
      'reversed'
    );
    const allocations = await db()
      .select()
      .from(claimPaymentAllocation)
      .where(eq(claimPaymentAllocation.sourceId, row.id));
    assert.ok(allocations.every((a: any) => a.state === 'reserved'));
    const [unaffectedItem] = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.id, otherItem.id));
    assert.equal(unaffectedItem.status, 'reserved');
    const [unaffectedPayroll] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, otherPayroll.id));
    assert.equal(unaffectedPayroll.paidCents, 0);
    assert.equal(unaffectedPayroll.bankReservedCents, 50000);
    await bank(maker, 'batch.cancel', {
      id: batch.id,
      version: 7,
      reason: 'Synthetic cancel remaining item',
      bankDisposition: 'bank_cancelled',
      evidenceReference: 'Synthetic bank cancellation',
      idempotencyKey: randomUUID(),
    });
    await assert.rejects(
      bank(maker, 'batch.create', {
        ...batchInput,
        payrollIds: [row.id],
        idempotencyKey: randomUUID(),
      }),
      /disabled/
    );
    await assert.rejects(
      f.operationsCommand(maker, 'payment.create', {
        payrollId: row.id,
        version: finalPayroll.version,
        amountCents: p.totals!.netCents,
        paidOn: singaporeToday(),
        method: 'cash',
        reference: 'SYNTHETIC-OFF',
        idempotencyKey: randomUUID(),
      }),
      /disabled/
    );
    process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = 'true';
    await savePayrollClaimSetting(f.admin, {
      enabled: true,
      version: 4,
      reason: 'Synthetic resume',
      idempotencyKey: randomUUID(),
    });
    const secondBatch = await bank(maker, 'batch.create', {
      ...batchInput,
      payrollIds: [row.id],
      idempotencyKey: randomUUID(),
    });
    await bank(maker, 'batch.export', {
      id: secondBatch.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    await bank(maker, 'batch.recordSubmission', {
      id: secondBatch.id,
      version: 2,
      bankReference: 'SYNTHETIC-UPLOAD-2',
      evidenceReference: 'Synthetic upload only',
      idempotencyKey: randomUUID(),
    });
    const [rejectedItem] = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.batchId, secondBatch.id));
    delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
    await bank(maker, 'batch.releaseItem', {
      id: secondBatch.id,
      version: 3,
      itemId: rejectedItem.id,
      itemVersion: 1,
      outcome: 'bank_rejected',
      occurredOn: singaporeToday(),
      reason: 'Synthetic rejection',
      evidenceReference: 'Synthetic bank result',
      idempotencyKey: randomUUID(),
    });
    const [afterRejection] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, row.id));
    assert.equal(afterRejection.bankReservedCents, 0);
    assert.equal(afterRejection.paidCents, 0);
    process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = 'true';
    const thirdBatch = await bank(maker, 'batch.create', {
      ...batchInput,
      payrollIds: [row.id],
      idempotencyKey: randomUUID(),
    });
    delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
    await bank(maker, 'batch.cancel', {
      id: thirdBatch.id,
      version: 1,
      reason: 'Synthetic prepared batch cancellation',
      idempotencyKey: randomUUID(),
    });
    const [afterCancel] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, row.id));
    assert.equal(afterCancel.bankReservedCents, 0);
    await command(checker, 'void', {
      id: row.id,
      version: afterCancel.version,
      reason: 'Synthetic void after return',
      idempotencyKey: randomUUID(),
    });
    for (const id of ids) {
      const [c] = await db()
        .select()
        .from(claimRequest)
        .where(eq(claimRequest.id, id));
      assert.equal(c.allocatedCents, 0);
    }
  } finally {
    delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
  }
});

test('a legacy overnight time source cannot reuse one unknown break to hide two days of absence overlap', async () => {
  const f = await fixture();
  const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
  const definition = monthlyPayrollPolicy();
  if (definition.deductions.kind !== 'explicit_coverage')
    throw new Error('fixture policy');
  definition.deductions.absence = {
    enabled: true,
    rate: {
      currency: 'SGD',
      minorUnits: 1,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
  };
  const policies = (await get(f.admin, {
    view: 'policies',
    personId: f.person.id,
  })) as { items: Array<{ id: string; version: number }> };
  const policy = (await command(f.admin, 'policy.save', {
    id: policies.items[0]!.id,
    version: policies.items[0]!.version,
    personId: f.person.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await command(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
    expectedLatestPublishedId: policies.items[0]!.id,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const work = await f.time('2030-03-04');
  // Synthetic legacy/corrupt overnight source; the current manual time API only supports split days.
  await db()
    .update(hrTimesheet)
    .set({
      startTime: '22:00',
      endTime: '06:00',
      breakMinutes: 60,
      normalMinutes: 420,
      otMinutes: 0,
    })
    .where(eq(hrTimesheet.id, work.id));
  const absence = (day1Start: number, day2End: number) => ({
    ...intent(f),
    absenceDays: [
      {
        date: '2030-03-04',
        intervals: [{ startMinute: day1Start, endMinute: 1440 }],
        employeeExplanation: 'Synthetic',
        managementReason: 'Synthetic',
      },
      {
        date: '2030-03-05',
        intervals: [{ startMinute: 0, endMinute: day2End }],
        employeeExplanation: 'Synthetic',
        managementReason: 'Synthetic',
      },
    ],
  });
  const blocked = await preview(f, absence(1380, 60));
  const issues = blocked.issues.filter(
    (x) => x.code === 'payroll_absence_overlaps_work' && x.sourceId === work.id
  );
  assert.deepEqual(issues.map((x) => x.date).sort(), [
    '2030-03-04',
    '2030-03-05',
  ]);
  assert.equal(blocked.status, 'blocked');
  const oneBreak = await preview(f, absence(1410, 30));
  assert.equal(oneBreak.status, 'blocked');
  assert.equal(
    oneBreak.issues.filter(
      (x) => x.code === 'payroll_absence_break_position_unknown'
    ).length,
    2
  );
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic April employment',
    startOn: '2030-04-01',
    endOn: '2030-04-30',
    status: 'ended',
  });
  const monthEnd = await f.time('2030-03-31');
  await db()
    .update(hrTimesheet)
    .set({
      startTime: '22:00',
      endTime: '06:00',
      breakMinutes: 60,
      normalMinutes: 420,
      otMinutes: 0,
    })
    .where(eq(hrTimesheet.id, monthEnd.id));
  const nextMonth = (startMinute: number, endMinute: number) => ({
    ...intent(f),
    period: '2030-04',
    absenceDays: [
      {
        date: '2030-04-01',
        intervals: [{ startMinute, endMinute }],
        employeeExplanation: 'Synthetic',
        managementReason: 'Synthetic',
      },
    ],
  });
  const nextBlocked = await preview(f, nextMonth(0, 30));
  assert.equal(nextBlocked.status, 'blocked');
  assert.ok(
    nextBlocked.issues.some(
      (x) =>
        x.code === 'payroll_absence_break_position_unknown' &&
        x.sourceId === monthEnd.id
    )
  );
  const nextClear = await preview(f, nextMonth(7 * 60, 8 * 60));
  assert.ok(!nextClear.issues.some((x) => x.sourceId === monthEnd.id));
  assert.ok(
    !nextClear.sources.items.some((x) => x.reference.id === monthEnd.id),
    'previous period is evidence only and must not be paid again'
  );
  assert.equal(nextClear.status, 'ready', JSON.stringify(nextClear.issues));
  await db()
    .update(hrTimesheet)
    .set({ version: sql`${hrTimesheet.version} + 1` })
    .where(eq(hrTimesheet.id, monthEnd.id));
  const changed = await preview(f, nextMonth(7 * 60, 8 * 60));
  assert.notEqual(
    changed.sourceFingerprint,
    nextClear.sourceFingerprint,
    'cross-window evidence changes invalidate the preview'
  );
  await db()
    .update(hrTimesheet)
    .set({ startTime: null, version: sql`${hrTimesheet.version} + 1` })
    .where(eq(hrTimesheet.id, monthEnd.id));
  const unknownClock = await preview(f, nextMonth(7 * 60, 8 * 60));
  assert.equal(unknownClock.status, 'blocked');
  assert.ok(
    unknownClock.issues.some(
      (x) =>
        x.code === 'payroll_absence_break_position_unknown' &&
        x.sourceId === monthEnd.id
    )
  );
});

test('fixed salary v2 cancellation prevents delayed saves and isolates actors', async () => {
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const { hrProjectSalaryAllocation } =
    await import('../src/config/db/hr-project-cost-schema');
  const { saveProjectCostCatalog } =
    await import('../src/modules/hr/project-cost/catalog');
  const {
    saveProjectSalaryAllocation,
    checkProjectSalaryReceipt,
    cancelProjectSalaryRequest,
  } = await import('../src/modules/hr/project-cost/salary-allocation');
  const f = await fixture(),
    foreign = await fixture(),
    payroll = await draft(f);
  await approve(f, payroll);
  const current = await detail(f, payroll.id);
  const [line] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(hrPayrollCalculationLine.calculationId, current.calculationId!),
        eq(hrPayrollCalculationLine.category, 'monthly_salary')
      )
    );
  const catalogKey = randomUUID();
  const project = await saveProjectCostCatalog(f.admin, {
    kind: 'project',
    version: 0,
    status: 'active',
    code: 'P',
    name: 'Synthetic project',
    idempotencyKey: catalogKey,
  });
  assert.equal(
    (await checkProjectSalaryReceipt(f.admin, { requestKey: catalogKey }))
      .outcome,
    'unresolved'
  );
  const key = randomUUID();
  const input = {
    payrollId: payroll.id,
    lineId: line.id,
    expectedPayrollVersion: current.version,
    expectedRevision: 0,
    allocations: [{ projectId: project.id, amountCents: 10000 }],
    idempotencyKey: key,
    recoveryVersion: 2 as const,
  };
  const query = { requestKey: key, recoveryVersion: 2 as const };
  assert.equal(
    (await checkProjectSalaryReceipt(f.admin, query)).outcome,
    'unresolved'
  );
  assert.equal(
    (await cancelProjectSalaryRequest(foreign.admin, query)).outcome,
    'cancelled'
  );
  assert.equal(
    (await checkProjectSalaryReceipt(f.admin, query)).outcome,
    'unresolved'
  );
  assert.equal(
    (await cancelProjectSalaryRequest(f.contexts.finance!, query)).outcome,
    'cancelled'
  );
  assert.equal(
    (await checkProjectSalaryReceipt(f.admin, query)).outcome,
    'unresolved'
  );
  assert.equal(
    (await cancelProjectSalaryRequest(f.admin, query)).outcome,
    'cancelled'
  );
  await assert.rejects(
    saveProjectSalaryAllocation(f.admin, input),
    /cancelled/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrProjectSalaryAllocation)
        .where(eq(hrProjectSalaryAllocation.lineId, line.id))
    ).length,
    0
  );
  const q = db(),
    batch = q.batch;
  let injected = false;
  const race = { ...input, idempotencyKey: randomUUID() };
  q.batch = async function (statements: any[]) {
    if (!injected) {
      injected = true;
      assert.equal(
        (
          await cancelProjectSalaryRequest(f.admin, {
            requestKey: race.idempotencyKey,
            recoveryVersion: 2,
          })
        ).outcome,
        'cancelled'
      );
    }
    return batch.call(q, statements);
  };
  try {
    await assert.rejects(
      saveProjectSalaryAllocation(f.admin, race),
      /cancelled/
    );
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
  assert.equal(
    (
      await q
        .select()
        .from(hrProjectSalaryAllocation)
        .where(eq(hrProjectSalaryAllocation.lineId, line.id))
    ).length,
    0
  );
  const success = { ...input, idempotencyKey: randomUUID() };
  injected = false;
  let batchCount = 0;
  let saved: { id: string; revision: number } | undefined;
  q.batch = async function (statements: any[]) {
    if (!injected && ++batchCount === 2) {
      injected = true;
      saved = await saveProjectSalaryAllocation(f.admin, success);
    }
    return batch.call(q, statements);
  };
  try {
    assert.equal(
      (
        await cancelProjectSalaryRequest(f.admin, {
          requestKey: success.idempotencyKey,
          recoveryVersion: 2,
        })
      ).outcome,
      'confirmed'
    );
    assert.equal(injected, true);
  } finally {
    q.batch = batch;
  }
  assert.ok(saved);
  assert.equal(
    (
      await checkProjectSalaryReceipt(f.admin, {
        requestKey: success.idempotencyKey,
        recoveryVersion: 2,
      })
    ).outcome,
    'confirmed'
  );
  assert.equal(
    (
      await cancelProjectSalaryRequest(f.admin, {
        requestKey: success.idempotencyKey,
        recoveryVersion: 2,
      })
    ).outcome,
    'confirmed'
  );
  assert.deepEqual(await saveProjectSalaryAllocation(f.admin, success), saved);
  await assert.rejects(
    saveProjectSalaryAllocation(f.admin, {
      ...success,
      allocations: [{ projectId: project.id, amountCents: 20000 }],
    }),
    /different request/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrProjectSalaryAllocation)
        .where(eq(hrProjectSalaryAllocation.lineId, line.id))
    ).length,
    1
  );
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { POST: receiptPost } =
    await import('../src/routes/api/hr/project-salary-receipt');
  const { POST: savePost } =
    await import('../src/routes/api/hr/project-salary-allocation');
  const token = randomUUID();
  await q.insert(session).values({
    id: token,
    token,
    userId: f.admin.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  const http = (fn: any, body: unknown) =>
    fn({
      request: new Request(
        'http://localhost:3000/api/hr/project-salary-receipt',
        {
          method: 'POST',
          headers: { cookie, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }
      ),
    });
  const httpKey = randomUUID();
  const cancelBody = {
    companyId: f.company.id,
    requestKey: httpKey,
    recoveryVersion: 2,
    action: 'cancel',
  };
  assert.equal((await http(receiptPost, cancelBody)).status, 401);
  assert.equal(
    (
      await http(receiptPost, {
        ...cancelBody,
        expectedSessionId: randomUUID(),
      })
    ).status,
    401
  );
  const cancelled = await http(receiptPost, {
    ...cancelBody,
    expectedSessionId: token,
  });
  assert.equal(cancelled.status, 200);
  assert.equal((await cancelled.json()).data.outcome, 'cancelled');
  const saveBody = {
    companyId: f.company.id,
    data: { ...input, idempotencyKey: httpKey },
  };
  assert.equal((await http(savePost, saveBody)).status, 401);
  assert.equal(
    (await http(savePost, { ...saveBody, expectedSessionId: token })).status,
    409
  );
  const revokedToken = randomUUID();
  await q.insert(session).values({
    id: revokedToken,
    token: revokedToken,
    userId: f.admin.userId,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const revokedSignature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(revokedToken)
    .digest('base64');
  const revokedCookie = `${cookieName}=${encodeURIComponent(`${revokedToken}.${revokedSignature}`)}`;
  const revokedKey = randomUUID();
  let guardCount = 0,
    revoked = false;
  q.batch = async function (statements: any[]) {
    if (!revoked && ++guardCount === 2) {
      revoked = true;
      await q.delete(session).where(eq(session.id, revokedToken));
    }
    return batch.call(q, statements);
  };
  try {
    const result = await receiptPost({
      request: new Request(
        'http://localhost:3000/api/hr/project-salary-receipt',
        {
          method: 'POST',
          headers: {
            cookie: revokedCookie,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            companyId: f.company.id,
            requestKey: revokedKey,
            recoveryVersion: 2,
            action: 'cancel',
            expectedSessionId: revokedToken,
          }),
        }
      ),
    });
    assert.equal(result.status, 401);
    assert.equal(revoked, true);
  } finally {
    q.batch = batch;
  }
  assert.equal(
    (
      await checkProjectSalaryReceipt(f.admin, {
        requestKey: revokedKey,
        recoveryVersion: 2,
      })
    ).outcome,
    'unresolved'
  );
  await assert.rejects(
    cancelProjectSalaryRequest(f.admin, { requestKey: randomUUID() })
  );
});
