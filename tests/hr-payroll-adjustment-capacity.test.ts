/** Real payroll service capacity; approved time rows are explicit synthetic SQL seeds, not 1000 HTTP approvals. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  PayrollSettlementDetail,
  PayrollSettlementIntent,
  PayrollSettlementLine,
  PayrollSettlementMutationResult,
  PayrollSettlementPage,
  PayrollSettlementPolicyDefinition,
  PayrollSettlementPreview,
  PayrollSettlementSourceRow,
} from '../src/config/hr/payroll-settlement';
import type { HrContext } from '../src/config/hr/types';
import { measureD1, type D1Metrics } from './helpers/d1-metrics';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(
  join(tmpdir(), 'workpass-adjustment-capacity-')
);
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-payroll-capacity-only',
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
const d1 = process.env.HR_PAYROLL_ADJUSTMENT_CAPACITY_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const meter = d1 ? measureD1((globalThis as any).__CF_ENV__.DB) : undefined;
if (meter) (globalThis as any).__CF_ENV__.DB = meter.binding;
// All runtime imports follow isolated database selection, including the fixture's dynamic imports.
const { envConfigs } = await import('../src/config');
assert.equal(envConfigs.database_url, process.env.DATABASE_URL);
assert.equal(envConfigs.database_provider, d1 ? 'd1' : 'sqlite');
const { db } = await import('../src/core/db');
const { hrTimesheet, hrPayroll, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { hrPayrollSourceClaim, hrPayrollCalculation, hrPayrollCalculationLine } =
  await import('../src/config/db/hr-payroll-settlement-schema');
const {
  getPayrollSettlement: legacyGet,
  payrollSettlementCommand: legacyCommand,
} = await import('../src/modules/hr/payroll-settlement');
const windows = true;
const windowService = windows
  ? await import('../src/modules/hr/payroll-windows')
  : null;
const {
  hrPayrollWindow,
  hrPayrollMonthComponent,
  hrPayrollComponentAllocation,
} = await import('../src/config/db/hr-payroll-window-schema');
const get = windowService?.getPayrollWindows ?? legacyGet;
function command(ctx: HrContext, action: string, raw: Record<string, unknown>) {
  if (!windowService || action.startsWith('policy.'))
    return legacyCommand(ctx, action, raw);
  const payload = raw as { intent?: PayrollSettlementIntent };
  if (!payload.intent)
    return windowService.payrollWindowsCommand(ctx, action, raw);
  const { period, ...rest } = payload.intent;
  const last = new Date(Date.parse(period + '-01T00:00:00Z'));
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return windowService.payrollWindowsCommand(ctx, action, {
    ...payload,
    intent: {
      ...rest,
      window: {
        kind: 'regular',
        startOn: period + '-01',
        endOn: last.toISOString().slice(0, 10),
        postingMonth: period,
        scheduledPayOn: last.toISOString().slice(0, 10),
        fixedAllowancePosting: 'month_end',
      },
    },
  });
}
const { quantityFixture, allowanceDefinition } =
  await import('./helpers/hr-work-quantities-fixture');
after(async () => {
  try {
    // Metrics are evidence output only: written when a caller asks for them,
    // never into a hard-coded ignored folder that a clean checkout lacks.
    const metricsFile = process.env.HR_PAYROLL_ADJUSTMENT_CAPACITY_METRICS;
    if (metricsFile) {
      await mkdir(dirname(resolve(metricsFile)), { recursive: true });
      await writeFile(
        metricsFile,
        JSON.stringify(
          {
            provider: d1 ? 'actual-local-workerd-d1' : 'sqlite',
            metrics: metricRows,
          },
          null,
          2
        )
      );
    }
  } finally {
    await dispose?.();
    await cleanupHrTest(directory, d1 ? undefined : db());
  }
});

type Fixture = Awaited<ReturnType<typeof quantityFixture>>;
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const enabled = true;
const testOptions = { skip: !enabled, timeout: 900_000 };
const metricRows: D1Metrics[] = [];
async function measured<T>(label: string, run: () => Promise<T>) {
  if (!meter) return run();
  const { result, metrics } = await meter.run(label, run, (m) => {
    metricRows.push(m);
    console.log('PAYROLL_SETTLEMENT_CAPACITY', JSON.stringify(m));
  });
  assert.ok(
    metrics.maxBindingsPerStatement <= 100,
    `${label}: maximum binding count ${metrics.maxBindingsPerStatement}`
  );
  assert.ok(
    metrics.maxSqlBytes <= 100_000,
    `${label}: maximum SQL bytes ${metrics.maxSqlBytes}`
  );
  assert.ok(
    metrics.maxBoundValueBytes <= 2_000_000,
    `${label}: maximum bound value ${metrics.maxBoundValueBytes}`
  );
  assert.equal(metrics.failedCalls, 0, `${label}: unexpected database failure`);
  return result;
}
function intent(f: Fixture): PayrollSettlementIntent {
  return {
    personId: f.person.id,
    period: '2030-03',
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    absenceDays: [],
    manualLines: [],
    employeeNote: 'Synthetic capacity statement',
    managementNote: 'Synthetic private capacity basis',
  };
}
async function publishPolicy(
  f: Fixture,
  definition: PayrollSettlementPolicyDefinition,
  prior?: PayrollSettlementMutationResult
) {
  const saved = (await command(f.admin, 'policy.save', {
    personId: f.person.id,
    definition,
    ...(prior ? { id: prior.id, version: prior.version } : {}),
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  return command(f.admin, 'policy.publish', {
    id: saved.id,
    version: saved.version,
    expectedLatestPublishedId: prior?.id ?? null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  }) as Promise<PayrollSettlementMutationResult>;
}
async function seedTimes(f: Fixture, count: number, overtime = false) {
  const rows: Array<typeof hrTimesheet.$inferInsert> = [];
  const baseCount = Math.floor(count / 31),
    extra = count % 31;
  for (let d = 1; d <= 31; d++)
    for (let i = 0; i < baseCount + (d <= extra ? 1 : 0); i++) {
      const minute = 480 + i;
      const hhmm = (m: number) =>
        `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      rows.push({
        id: randomUUID(),
        companyId: f.company.id,
        personId: f.person.id,
        siteId: f.site.id,
        date: `2030-03-${String(d).padStart(2, '0')}`,
        startTime: hhmm(minute),
        endTime: hhmm(minute + 1),
        normalMinutes: overtime ? 0 : 1,
        otMinutes: overtime ? 1 : 0,
        breakMinutes: 0,
        source: 'manual',
        status: 'approved',
        version: 3,
        createdBy: f.admin.userId,
        createdAt: 1,
        updatedAt: 1,
        submittedBy: f.admin.userId,
        submittedAt: 1,
        reviewedBy: f.ids.hr!,
        reviewedAt: 1,
        reviewReason:
          'Synthetic SQL-approved capacity source; not an HTTP approval',
      });
    }
  assert.equal(rows.length, count);
  for (let i = 0; i < rows.length; i += 4)
    await db()
      .insert(hrTimesheet)
      .values(rows.slice(i, i + 4));
  return rows;
}
async function payrollFacts(companyId: string) {
  const tables = [
    hrPayroll,
    hrPayrollCalculation,
    hrPayrollCalculationLine,
    hrPayrollSourceClaim,
    ...(windows
      ? [hrPayrollWindow, hrPayrollMonthComponent, hrPayrollComponentAllocation]
      : []),
  ];
  const result = [];
  for (const table of tables) {
    const [r] = await db()
      .select({ count: sql<number>`count(*)` })
      .from(table)
      .where(eq(table.companyId, companyId));
    result.push(Number(r?.count ?? 0));
  }
  return result;
}
async function allPages<T extends { id?: string; reference?: { key: string } }>(
  ctx: HrContext,
  payrollId: string,
  view: string,
  prefix: string,
  scope = 'management'
) {
  const items: T[] = [];
  let total = -1;
  for (let page = 1; page <= 100; page++) {
    const data = (await measured(`${prefix}-${view}-page-${page}`, () =>
      get(ctx, { view, id: payrollId, scope, page, pageSize: 50 })
    )) as PayrollSettlementPage<T>;
    if (total < 0) total = data.total;
    assert.equal(data.total, total);
    assert.equal(data.page, page);
    assert.equal(data.pageSize, 50);
    assert.equal(
      data.items.length,
      Math.min(50, Math.max(0, total - items.length))
    );
    items.push(...data.items);
    if (items.length >= total) break;
  }
  assert.equal(items.length, total);
  assert.equal(
    new Set(items.map((i) => i.reference?.key ?? i.id)).size,
    total,
    'No duplicates or omitted records across pages'
  );
  const beyond = (await measured(`${prefix}-${view}-after-last-page`, () =>
    get(ctx, {
      view,
      id: payrollId,
      scope,
      page: Math.ceil(total / 50) + 1,
      pageSize: 50,
    })
  )) as PayrollSettlementPage<T>;
  assert.equal(beyond.total, total);
  assert.equal(beyond.items.length, 0);
  return items;
}
async function lifecycle(
  f: Fixture,
  input: PayrollSettlementIntent,
  p: PayrollSettlementPreview,
  prefix: string
) {
  const createInput = {
    intent: input,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  };
  const created = (await measured(`${prefix}-draft-create`, () =>
    command(f.admin, 'draft.create', createInput)
  )) as PayrollSettlementMutationResult;
  assert.deepEqual(
    plain(
      await measured(`${prefix}-draft-replay`, () =>
        command(f.admin, 'draft.create', createInput)
      )
    ),
    plain(created)
  );
  const draft = (await measured(`${prefix}-draft-read`, () =>
    get(f.admin, { view: 'payroll', id: created.id, scope: 'management' })
  )) as PayrollSettlementDetail;
  assert.equal(draft.status, 'draft');
  assert.equal(draft.sourceCurrent, true);
  assert.equal(draft.canApprove, false);
  assert.ok(draft.calculationId);
  assert.ok(draft.sourceFingerprint);
  const approveInput = {
    id: created.id,
    version: draft.version,
    calculationId: draft.calculationId,
    expectedSourceFingerprint: draft.sourceFingerprint,
    reason: 'Synthetic independent finance capacity review',
    idempotencyKey: randomUUID(),
  };
  const approved = (await measured(`${prefix}-independent-approve`, () =>
    command(f.contexts.finance!, 'approve', approveInput)
  )) as PayrollSettlementMutationResult;
  assert.deepEqual(
    plain(
      await measured(`${prefix}-approve-replay`, () =>
        command(f.contexts.finance!, 'approve', approveInput)
      )
    ),
    plain(approved)
  );
  assert.deepEqual(
    plain(
      await measured(`${prefix}-approve-receipt`, () =>
        get(f.contexts.finance!, {
          view: 'receipt',
          requestKey: approveInput.idempotencyKey,
        })
      )
    ),
    plain(approved)
  );
  const d = (await measured(`${prefix}-approved-read`, () =>
    get(f.admin, { view: 'payroll', id: created.id, scope: 'management' })
  )) as PayrollSettlementDetail;
  assert.equal(d.status, 'approved');
  assert.equal(d.sourceCurrent, true);
  assert.deepEqual(plain(d.totals), plain(p.totals));
  if (windows) {
    const heads = await db()
      .select()
      .from(hrPayrollMonthComponent)
      .where(eq(hrPayrollMonthComponent.companyId, f.company.id));
    const allocations = await db()
      .select()
      .from(hrPayrollComponentAllocation)
      .where(eq(hrPayrollComponentAllocation.payrollId, created.id));
    assert.equal(heads.length, p.lines.total - input.manualLines.length);
    assert.equal(allocations.length, heads.length);
    assert.ok(
      allocations.every(
        (a: typeof hrPayrollComponentAllocation.$inferSelect) =>
          a.kind === 'allocation'
      )
    );
    console.log(
      'PAYROLL_WINDOW_CAPACITY_LEDGER',
      JSON.stringify({
        prefix,
        heads: heads.length,
        immutableAllocations: allocations.length,
      })
    );
  }
  const pub = (await measured(`${prefix}-publication`, () =>
    command(f.admin, 'publication.publish', {
      id: d.id,
      version: d.version,
      calculationId: d.calculationId,
      expectedLatestPublicationId: null,
      confirmedRelease: true,
      idempotencyKey: randomUUID(),
    })
  )) as PayrollSettlementMutationResult;
  const own = (await measured(`${prefix}-employee-read`, () =>
    get(f.contexts.worker!, { view: 'payroll', id: d.id, scope: 'mine' })
  )) as PayrollSettlementDetail;
  assert.equal(own.publication?.id, pub.id);
  assert.equal(own.managementNote, null);
  assert.equal(own.intent, null);
  assert.deepEqual(plain(own.totals), plain(p.totals));
  return { created, approveInput, own };
}

const { payrollAdjustmentCommand: adjust, getPayrollAdjustments: adjustGet } =
  await import('../src/modules/hr/payroll-adjustments');
const {
  hrPayrollAdjustment,
  hrPayrollAdjustmentCalculation,
  hrPayrollObligation,
  hrPayrollLineage,
  hrPayrollValuationEvent,
} = await import('../src/config/db/hr-payroll-adjustment-schema');
test(
  'AC01 legal 250 lines and rate changes complete actual revaluation and paging; overflow writes nothing',
  testOptions,
  async () => {
    const f = await quantityFixture(),
      days = Array.from(
        { length: 31 },
        (_, i) => `2030-03-${String(i + 1).padStart(2, '0')}`
      );
    await f.coreCommand(f.admin, 'employment.save', {
      personId: f.person.id,
      employerName: 'Synthetic capacity employer',
      startOn: days[0],
      endOn: days[30],
      status: 'ended',
    });
    await seedTimes(f, 31, true);
    // Valid native M1 policy and actual managed leave request/independent review produce 31 immutable two-minute segments.
    const { leaveManagementCommand, preview: leavePreview } =
      await import('../src/modules/hr/leave-management');
    const { leaveCommand } = await import('../src/modules/hr/leave');
    const w = await leaveManagementCommand(f.admin, 'workflow.save', {
      definition: {
        name: 'Synthetic capacity leave',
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
    await leaveManagementCommand(f.admin, 'workflow.publish', {
      id: w.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    const lp = await leaveManagementCommand(f.admin, 'policy.save', {
      definition: {
        code: 'CAPACITY_UNPAID',
        name: 'Synthetic two minute unpaid',
        leaveType: 'unpaid',
        dailyMinutes: 2,
        dayStartTime: '12:00',
        workWeek: [1, 2, 3, 4, 5, 6, 7],
        entitlementMode: 'manual',
        annualGrantMinutes: 0,
        monthlyAccrualMinutes: 0,
        allowNegative: true,
        allowedUnits: ['day'],
      },
      idempotencyKey: randomUUID(),
    });
    await leaveManagementCommand(f.admin, 'policy.publish', {
      id: lp.id,
      version: 1,
      idempotencyKey: randomUUID(),
    });
    const request = {
      leaveType: 'unpaid',
      startOn: days[0],
      endOn: days[30],
      policyId: lp.id,
      unit: 'day',
    };
    const leave = await leavePreview(f.contexts.worker!, request);
    assert.equal(leave.canSubmit, true, JSON.stringify(leave.blockers));
    assert.equal(leave.durationMinutes, 62);
    const submitted = await leaveCommand(f.contexts.worker!, 'submit', {
      ...request,
      previewFingerprint: leave.previewFingerprint,
      reason: 'Synthetic capacity leave source',
      idempotencyKey: randomUUID(),
    });
    await leaveCommand(f.contexts.hr!, 'review', {
      id: submitted.id,
      version: 1,
      decision: 'approved',
      reason: 'Synthetic independent leave approval',
    });
    let prior: PayrollSettlementMutationResult | undefined;
    for (let i = 0; i < 31; i++) {
      const def = monthlyPayrollPolicy(),
        rate = {
          currency: 'SGD' as const,
          minorUnits: i + 1,
          per: { numerator: 1, denominator: 1 },
          rounding: 'half_up' as const,
        };
      def.effectiveFrom = days[i]!;
      def.base = {
        kind: 'monthly_salary',
        amountCents: 1_000_000 + i * 31,
        proration: 'calendar_days',
        eligibleDays: 'confirmed_employment',
        rounding: 'half_up',
      };
      def.premiumRates = [
        { bucket: 'canonical_overtime', unit: 'minute', rate },
      ];
      def.deductions = {
        kind: 'explicit_coverage',
        unpaidLeave: { enabled: true, rate },
        absence: { enabled: true, rate },
        normalAdjustment: { kind: 'ignore_for_monthly_salary' },
        unit: 'minute',
        overlapPriority: 'unpaid_leave_first',
      };
      prior = await publishPolicy(f, def, prior);
    }
    // V1 uses 77 allowance + 49 manual components; V2 uses 126 allowance chains so all 250 components exercise the monthly ledger.
    const allowanceCount = windows ? 126 : 77,
      manualCount = windows ? 0 : 49;
    for (let i = 0; i < allowanceCount; i++) {
      const a = allowanceDefinition(days[0]);
      Object.assign(a, {
        code: `CAP${i}`,
        name: `Synthetic monthly allowance ${i}`,
        unit: 'fixed_period',
        stackingGroup: `cap${i}`,
        allowStacking: true,
        rate: {
          currency: 'SGD',
          minorUnits: 1,
          per: { numerator: 1, denominator: 1 },
        },
      });
      a.examples[0]!.sources.period = { startOn: days[0]!, endOn: days[30]! };
      a.examples[0]!.expectedQuantity = { numerator: 1, denominator: 1 };
      await f.publish(a);
    }
    const qp = await measured(`PC02-C3B-preview-${allowanceCount}-fixed`, () =>
      f.preview(days[0], days[30])
    );
    assert.equal(qp.status, 'ready', JSON.stringify(qp.blockers));
    assert.equal(qp.allowances.length, allowanceCount);
    const qs = await measured('PC02-C3B-create', () => f.draft(qp));
    await measured('PC02-C3B-confirm', () => f.confirm(qs));
    const input = intent(f);
    input.quantityStatementIds = [qs.id];
    input.absenceDays = days.map((date) => ({
      date,
      intervals: [{ startMinute: 360, endMinute: 361 }],
      employeeExplanation: 'One explicitly reviewed minute',
      managementReason: 'Synthetic separate absence source',
    }));
    input.manualLines = Array.from({ length: manualCount }, (_, i) => ({
      key: `manual-${i}`,
      kind: 'bonus' as const,
      label: `Synthetic bonus ${i}`,
      amountCents: 1,
      employeeExplanation: 'Explicit synthetic bonus',
      managementReason: 'Capacity configuration',
    }));
    const p = (await measured('AC01-original-preview-250-lines', () =>
      command(f.admin, 'preview', { intent: input, pageSize: 50 })
    )) as PayrollSettlementPreview;
    assert.equal(p.status, 'ready', JSON.stringify(p.issues));
    assert.equal(p.lines.total, 250);
    assert.equal(p.sources.total, 282);
    const { created } = await lifecycle(f, input, p, 'AC01-original');
    const baseline = await allPages<PayrollSettlementLine>(
      f.admin,
      created.id,
      'lines',
      'AC01-original'
    );
    const originalLines: any[] = [];
    for (let page = 1; page <= 5; page++) {
      const q: any = await measured(`AC01-originalLines-${page}`, () =>
        adjustGet(f.admin, {
          view: 'originalLines',
          id: created.id,
          page,
          pageSize: 50,
        })
      );
      assert.equal(q.total, 250);
      originalLines.push(...q.items);
    }
    const adjustmentIntent = {
      kind: 'revaluation',
      originalPayrollId: created.id,
      postingMonth: '2030-04',
      scheduledPayOn: '2030-04-20',
      rateChanges: originalLines.map((l) => ({
        originalLineId: l.id,
        effectiveFrom: l.actualDates[0],
        effectiveUntil: l.actualDates.at(-1),
        rate: { ...l.rate, minorUnits: l.rate.minorUnits * 2 },
        employeeExplanation: 'Synthetic capacity rate change',
      })),
      employeeNote: 'Complete capacity adjustment',
      managementReason: 'Explicit capacity validation',
    };
    const facts = async () => {
      const result = [];
      for (const table of [
        hrPayrollAdjustment,
        hrPayrollAdjustmentCalculation,
        hrPayrollObligation,
        hrPayrollLineage,
        hrPayrollValuationEvent,
        hrPayroll,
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
    const before = await facts(),
      overflow = {
        ...adjustmentIntent,
        rateChanges: [
          ...adjustmentIntent.rateChanges,
          { ...adjustmentIntent.rateChanges[0], originalLineId: randomUUID() },
        ],
      };
    await assert.rejects(
      measured('AC01-preview-251-rate-changes-rejected', () =>
        adjust(f.admin, 'preview', { intent: overflow })
      ),
      /250|too_big|Too big/
    );
    await assert.rejects(
      measured('AC01-create-251-rate-changes-rejected', () =>
        adjust(f.admin, 'draft.create', {
          intent: overflow,
          expectedSourceFingerprint: '0'.repeat(64),
          expectedIntentFingerprint: '0'.repeat(64),
          idempotencyKey: randomUUID(),
        })
      ),
      /250|too_big|Too big/
    );
    assert.deepEqual(await facts(), before);
    const preview: any = await measured('AC01-revalue-preview-250-lines', () =>
      adjust(f.admin, 'preview', { intent: adjustmentIntent, pageSize: 50 })
    );
    assert.equal(preview.status, 'ready');
    assert.equal(preview.lines.total, 250);
    assert.equal(preview.sources.total, 282);
    const roundTwice = (line: any) => {
      const n = BigInt(line.exactMinorUnits.numerator) * 2n,
        d = BigInt(line.exactMinorUnits.denominator);
      return Number(n / d + ((n % d) * 2n >= d ? 1n : 0n));
    };
    const target = baseline.reduce(
      (n, l) => n + (l.type === 'earning' ? 1 : -1) * roundTwice(l),
      0
    );
    assert.equal(preview.targetEarnedCents, target);
    const body = {
        intent: adjustmentIntent,
        expectedSourceFingerprint: preview.sourceFingerprint,
        expectedIntentFingerprint: preview.intentFingerprint,
        idempotencyKey: randomUUID(),
      },
      draft: any = await measured('AC01-revalue-save-250-lines', () =>
        adjust(f.admin, 'draft.create', body)
      );
    assert.deepEqual(
      await measured('AC01-save-exact-replay', () =>
        adjust(f.admin, 'draft.create', body)
      ),
      draft
    );
    const detail: any = await measured('AC01-revalue-draft-detail', () =>
      adjustGet(f.admin, { view: 'case', scope: 'management', id: draft.id })
    );
    const approval = {
      id: draft.id,
      version: draft.version,
      calculationId: detail.calculationId,
      expectedSourceFingerprint: detail.sourceFingerprint,
      reason: 'Independent capacity approval',
      idempotencyKey: randomUUID(),
    };
    await measured('AC01-revalue-approve-250-lines', () =>
      adjust(f.contexts.finance!, 'approve', approval)
    );
    const approved: any = await measured('AC01-revalue-approved-detail', () =>
      adjustGet(f.admin, { view: 'case', scope: 'management', id: draft.id })
    );
    assert.equal(approved.currentSettlement.earnedCents, target);
    assert.equal(approved.currentSettlement.payableCents, target);
    for (const [view, total] of [
      ['lines', 250],
      ['sources', 282],
    ] as const) {
      const all: any[] = [];
      for (let page = 1; page <= Math.ceil(total / 50) + 1; page++) {
        const q: any = await measured(`AC01-adjustment-${view}-${page}`, () =>
          adjustGet(f.admin, {
            view,
            scope: 'management',
            id: draft.id,
            calculationId: approved.calculationId,
            page,
            pageSize: 50,
          })
        );
        assert.equal(q.total, total);
        assert.equal(
          q.items.length,
          Math.min(50, Math.max(0, total - all.length))
        );
        all.push(...q.items);
      }
      assert.equal(
        new Set(all.map((v) => v.id ?? v.reference.key)).size,
        total
      );
    }
    console.log(
      'ADJUSTMENT_CAPACITY_FACTS',
      JSON.stringify({
        lines: 250,
        sources: 282,
        rateChanges: 250,
        realPublishedPayrollPolicyRevisions: 31,
        realPublishedAllowanceChains: 126,
        realConfirmedQuantityStatements: 1,
        realApprovedManagedLeaveSegments: 31,
        syntheticApprovedTimeRows: 31,
        expectedTargetEarnedCents: target,
        rateChangeOverflowRejectedWithoutWrites: true,
      })
    );
  }
);

test(
  'AC02 legal 1000-source frozen payroll completes B2 real save/approve/full source paging and rejects source overflow before adoption',
  testOptions,
  async () => {
    const f = await quantityFixture(),
      definition = monthlyPayrollPolicy();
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
    await publishPolicy(f, definition);
    const rows = await seedTimes(f, 1000),
      input = intent(f);
    const p = (await measured('AC02-original-preview-1000', () =>
      command(f.admin, 'preview', { intent: input, pageSize: 50 })
    )) as PayrollSettlementPreview;
    assert.equal(p.status, 'ready');
    assert.equal(p.sources.total, 1000);
    assert.equal(p.totals!.grossCents, 1000);
    const overflowId = randomUUID(),
      before = await payrollFacts(f.company.id);
    await db()
      .insert(hrTimesheet)
      .values({
        ...rows[0]!,
        id: overflowId,
        startTime: '18:00',
        endTime: '18:01',
      });
    await assert.rejects(
      measured('AC02-original-preview-1001-rejected', () =>
        command(f.admin, 'preview', { intent: input })
      ),
      /capacity|supported/
    );
    assert.deepEqual(await payrollFacts(f.company.id), before);
    await db().delete(hrTimesheet).where(eq(hrTimesheet.id, overflowId));
    const { created } = await lifecycle(f, input, p, 'AC02-original'),
      lines: any = await measured('AC02-originalLines', () =>
        adjustGet(f.admin, {
          view: 'originalLines',
          id: created.id,
          pageSize: 50,
        })
      );
    assert.equal(lines.total, 1);
    const line = lines.items[0],
      adjustmentIntent = {
        kind: 'revaluation',
        originalPayrollId: created.id,
        postingMonth: '2030-04',
        scheduledPayOn: '2030-04-20',
        rateChanges: [
          {
            originalLineId: line.id,
            effectiveFrom: '2030-03-01',
            effectiveUntil: '2030-03-31',
            rate: { ...line.rate, minorUnits: 2 },
            employeeExplanation: 'Synthetic 1000-source rate change',
          },
        ],
        employeeNote: 'Explicit source capacity',
        managementReason: 'Immutable 1000-source proof',
      };
    const preview: any = await measured('AC02-revalue-preview-1000', () =>
      adjust(f.admin, 'preview', { intent: adjustmentIntent, pageSize: 50 })
    );
    assert.equal(preview.status, 'ready');
    assert.equal(preview.sources.total, 1000);
    assert.equal(preview.targetEarnedCents, 2000);
    const draft: any = await measured('AC02-revalue-save-1000', () =>
      adjust(f.admin, 'draft.create', {
        intent: adjustmentIntent,
        expectedSourceFingerprint: preview.sourceFingerprint,
        expectedIntentFingerprint: preview.intentFingerprint,
        idempotencyKey: randomUUID(),
      })
    );
    const d: any = await measured('AC02-revalue-draft-detail', () =>
      adjustGet(f.admin, { view: 'case', scope: 'management', id: draft.id })
    );
    await measured('AC02-revalue-approve-1000', () =>
      adjust(f.contexts.finance!, 'approve', {
        id: draft.id,
        version: draft.version,
        calculationId: d.calculationId,
        expectedSourceFingerprint: d.sourceFingerprint,
        reason: 'Independent source capacity review',
        idempotencyKey: randomUUID(),
      })
    );
    const final: any = await measured('AC02-revalue-approved-detail', () =>
      adjustGet(f.admin, { view: 'case', scope: 'management', id: draft.id })
    );
    assert.equal(final.currentSettlement.earnedCents, 2000);
    assert.equal(final.currentSettlement.payableCents, 2000);
    const sources: any[] = [];
    for (let page = 1; page <= 21; page++) {
      const q: any = await measured(`AC02-source-page-${page}`, () =>
        adjustGet(f.admin, {
          view: 'sources',
          scope: 'management',
          id: draft.id,
          calculationId: final.calculationId,
          page,
          pageSize: 50,
        })
      );
      assert.equal(q.total, 1000);
      assert.equal(q.items.length, page <= 20 ? 50 : 0);
      sources.push(...q.items);
    }
    assert.equal(new Set(sources.map((s) => s.reference.key)).size, 1000);
    assert.deepEqual(
      sources.map((s) => s.reference.id).sort(),
      rows.map((r) => r.id).sort()
    );
    console.log(
      'ADJUSTMENT_CAPACITY_FACTS',
      JSON.stringify({
        case: 'AC02',
        lines: 1,
        sources: 1000,
        syntheticApprovedTimeRows: 1000,
        expectedTargetEarnedCents: 2000,
        pages: 20,
        overflow1001RejectedWithoutPayrollFacts: true,
      })
    );
  }
);
