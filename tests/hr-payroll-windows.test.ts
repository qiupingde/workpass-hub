import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { after, mock, test } from 'node:test';

import './helpers/hr-2031-test-clock';

import { and, eq, sql } from 'drizzle-orm';

import type {
  PayrollSettlementMutationResult,
  PayrollSettlementPage,
} from '../src/config/hr/payroll-settlement';
import type {
  PayrollWindowsDetail,
  PayrollWindowsIntent,
  PayrollWindowsLine,
  PayrollWindowsPreview,
} from '../src/config/hr/payroll-windows';
import { measureD1, type D1Metrics } from './helpers/d1-metrics';
import { checkerFor } from './helpers/hr-independent-checker';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';
import {
  allowanceDefinition,
  quantityFixture,
} from './helpers/hr-work-quantities-fixture';

const parent = resolve('work/m3b1/isolated');
await mkdir(parent, { recursive: true });
const directory = await mkdtemp(join(parent, 'service-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-payroll-window-test-only',
  CONFIG_ENCRYPTION_KEY: 'synthetic-window-bank-test-key-not-production',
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
const d1 = process.env.HR_PAYROLL_WINDOWS_D1 === '1';
// Load the relatively large application modules before opening the local D1
// bridge. They are lazy with respect to db(); the provider must nevertheless
// be selected before config is evaluated. This avoids an idle bridge expiring
// while tsx loads and transforms the application graph.
if (d1) process.env.DATABASE_PROVIDER = 'd1';
const records: D1Metrics[] = [];
const { envConfigs } = await import('../src/config');
assert.equal(envConfigs.database_url, `file:${directory}/test.db`);
assert.equal(envConfigs.database_provider, d1 ? 'd1' : 'sqlite');
const { db } = await import('../src/core/db');
const { payrollWindowsCommand: command, getPayrollWindows: get } =
  await import('../src/modules/hr/payroll-windows');
const { payrollSettlementCommand: oldCommand, getPayrollSettlement: oldGet } =
  await import('../src/modules/hr/payroll-settlement');
const { hrPayroll, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const {
  hrPayrollMonthComponent,
  hrPayrollComponentAllocation,
  hrPayrollWindow,
} = await import('../src/config/db/hr-payroll-window-schema');
const { hrPayrollCalculation, hrPayrollSourceClaim } =
  await import('../src/config/db/hr-payroll-settlement-schema');
const { hrPayrollValuationEvent } =
  await import('../src/config/db/hr-payroll-adjustment-schema');
if (d1) {
  await import('../src/server/hr/employee-payslip');
  await import('../src/modules/hr/payroll-adjustments/public-financial');
  await import('../src/blocks/hr/payroll-settlement/public-financial');
}
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const meter = d1 ? measureD1((globalThis as any).__CF_ENV__.DB) : undefined;
if (meter) (globalThis as any).__CF_ENV__.DB = meter.binding;
after(async () => {
  if (process.env.HR_PAYROLL_WINDOWS_METRICS)
    await writeFile(
      process.env.HR_PAYROLL_WINDOWS_METRICS,
      JSON.stringify(
        {
          provider: d1 ? 'actual-local-workerd-d1' : 'sqlite',
          scope:
            'Service calls only; seed/auth excluded; not production CPU evidence.',
          records,
        },
        null,
        2
      )
    );
  await dispose?.();
  if (!d1) await db().$client.close();
});
async function measured<T>(label: string, run: () => Promise<T>) {
  if (!meter) return run();
  const { result, metrics } = await meter.run(label, run, (m) =>
    records.push(m)
  );
  assert.ok(metrics.maxBindingsPerStatement <= 100);
  assert.ok(metrics.maxSqlBytes <= 100000);
  assert.ok(metrics.maxBoundValueBytes <= 2000000);
  return result;
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function fixture(
  amount = 300000,
  personFields: Record<string, unknown> = {}
) {
  const f = await quantityFixture(personFields);
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic window employer',
    startOn: '2030-01-01',
    endOn: '2030-12-31',
    status: 'ended',
  });
  const definition = monthlyPayrollPolicy();
  if (definition.base.kind === 'monthly_salary')
    definition.base.amountCents = amount;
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
  return f;
}
function intent(
  f: Fixture,
  startOn = '2030-03-01',
  endOn = '2030-03-15',
  postingMonth = '2030-04'
): PayrollWindowsIntent {
  return {
    personId: f.person.id,
    window: {
      kind: 'regular',
      startOn,
      endOn,
      postingMonth,
      scheduledPayOn: '2030-04-20',
      fixedAllowancePosting: 'month_end',
    },
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    manualLines: [],
    absenceDays: [],
    employeeNote: 'Synthetic visible note',
    managementNote: 'Synthetic private note',
  };
}
const preview = (f: Fixture, value = intent(f), extra = {}) =>
  command(f.admin, 'preview', {
    intent: value,
    ...extra,
  }) as Promise<PayrollWindowsPreview>;
test('window preview reports only unapproved time in the selected person, company and dates', async () => {
  const f = await fixture(),
    otherCompany = await fixture();
  const save = (target: Fixture, date: string) =>
    target.operationsCommand(target.admin, 'time.save', {
      personId: target.person.id,
      siteId: target.site.id,
      date,
      normalMinutes: 60,
      otMinutes: 0,
      breakMinutes: 0,
      startTime: '09:00',
      endTime: '10:00',
      idempotencyKey: randomUUID(),
    });
  await save(f, '2030-03-15');
  await save(f, '2030-03-16');
  await save(otherCompany, '2030-03-15');
  const result = await preview(f);
  assert.deepEqual(result.unapprovedTime, {
    draft: 1,
    submitted: 0,
    rejected: 0,
    other: 0,
  });
  await assert.rejects(
    command(f.contexts.worker!, 'preview', { intent: intent(f) }),
    /permission/i
  );
  await assert.rejects(
    command(otherCompany.admin, 'preview', { intent: intent(f) })
  );
});
test('window preview reports scoped pending leave and claims by overlapping calendar months', async () => {
  const { seedPendingPayrollSources } =
    await import('./helpers/hr-pending-payroll-fixture');
  const f = await fixture(),
    foreign = await fixture();
  const before = await preview(f);
  const seeded = await seedPendingPayrollSources(f, foreign);
  const result = await preview(f);
  assert.deepEqual(result.pendingSources, {
    visiblePendingLeave: 1,
    submittedClaimsInMonths: 1,
  });
  assert.equal(result.sourceFingerprint, before.sourceFingerprint);
  assert.deepEqual(result.totals, before.totals);
  await assert.rejects(() =>
    command(f.contexts.worker!, 'preview', { intent: intent(f) })
  );
  await assert.rejects(() =>
    command(foreign.admin, 'preview', { intent: intent(f) })
  );
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { POST } = await import('../src/routes/api/hr/payroll-windows');
  // Keep the workerd reconnect out of fixture writes after slow auth imports.
  if (d1) {
    try {
      await db().run(sql`select 1`);
    } catch (error) {
      let cause: any = error;
      let reset = false;
      for (let i = 0; cause && i < 8; i++, cause = cause.cause)
        if (cause.code === 'ECONNRESET') reset = true;
      if (!reset) throw error;
      console.log('Local D1 preflight connection reset; retrying read only.');
      await db().run(sql`select 1`);
    }
  }
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function cookie(userId: string) {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    return `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  }
  async function post(sessionCookie: string) {
    return POST({
      request: new Request('http://localhost:3000/api/hr/payroll-windows', {
        method: 'POST',
        headers: {
          cookie: sessionCookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: f.company.id,
          action: 'preview',
          data: { intent: intent(f) },
        }),
      }),
    });
  }
  const response = await post(await cookie(f.admin.userId));
  assert.equal(response.status, 200);
  assert.deepEqual(((await response.json()) as any).data.pendingSources, {
    visiblePendingLeave: 1,
    submittedClaimsInMonths: 1,
  });
  assert.equal(
    (await post(await cookie(f.contexts.worker!.userId))).status,
    403
  );
  assert.equal((await post(await cookie(foreign.admin.userId))).status, 403);
  assert.equal((await post('')).status, 401);
  const adminCookie = await cookie(f.admin.userId);
  const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    const statements = args[0] as any[];
    const target = statements.some((v) => {
      const query = v.toSQL?.().sql ?? '';
      return (
        query.includes('hr_leave_request') && query.includes('hr_claim_request')
      );
    });
    if (target && !injected) {
      injected = true;
      database.batch = originalBatch;
      await database
        .update(hrLeaveRequest)
        .set({ status: 'approved' })
        .where(eq(hrLeaveRequest.id, seeded.leave));
    }
    return originalBatch.apply(this, args);
  };
  try {
    const raced = await post(adminCookie);
    assert.ok(injected, 'Injected the source change before the advisory guard');
    assert.equal(raced.status, 409);
    assert.match(raced.headers.get('cache-control') || '', /no-store/);
  } finally {
    database.batch = originalBatch;
  }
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
const detail = (f: Fixture, id: string, ctx = f.admin, scope = 'management') =>
  get(ctx, {
    view: 'payroll',
    id,
    scope,
    ...(scope === 'mine'
      ? { settlementRepresentation: 'published_financial_v4' }
      : {}),
  }) as Promise<PayrollWindowsDetail>;
async function draft(f: Fixture, value = intent(f)) {
  const p = await preview(f, value);
  assert.equal(p.status, 'ready', JSON.stringify(p.issues));
  return command(f.admin, 'draft.create', {
    intent: value,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  }) as Promise<PayrollSettlementMutationResult>;
}
test('project salary window candidate binds the approved current window and rejects corrections or changed facts', async () => {
  const { prepareSalaryWindowSource } =
    await import('../src/modules/hr/project-cost/salary-window-source');
  const { hrPayrollWindow } =
    await import('../src/config/db/hr-payroll-window-schema');
  const { hrPayrollLineage } =
    await import('../src/config/db/hr-payroll-adjustment-schema');
  const { hrCompany } = await import('../src/config/db/hr-core-schema');
  const f = await fixture(),
    foreign = await fixture();
  const row = await draft(f);
  const readPayroll = async () =>
    (await db().select().from(hrPayroll).where(eq(hrPayroll.id, row.id)))[0]!;
  await assert.rejects(
    prepareSalaryWindowSource(f.admin, await readPayroll()),
    /unavailable/
  );
  await approve(f, row.id);
  const payroll = await readPayroll();
  const candidate = await prepareSalaryWindowSource(f.admin, payroll);
  assert.equal(candidate.window.startOn, '2030-03-01');
  assert.equal(candidate.window.endOn, '2030-03-15');
  assert.equal(candidate.window.postingMonth, '2030-04');
  const allowed = async () =>
    Number(
      (
        await db()
          .select({ ok: candidate.guard })
          .from(hrCompany)
          .where(eq(hrCompany.id, f.company.id))
      )[0]!.ok
    );
  assert.equal(await allowed(), 1);
  await assert.rejects(
    prepareSalaryWindowSource(foreign.admin, payroll),
    /unavailable/
  );
  await db()
    .update(hrPayrollWindow)
    .set({ currentPayrollId: null })
    .where(eq(hrPayrollWindow.id, candidate.window.id));
  assert.equal(await allowed(), 0);
  await assert.rejects(
    prepareSalaryWindowSource(f.admin, payroll),
    /unavailable/
  );
  await db()
    .update(hrPayrollWindow)
    .set({ currentPayrollId: payroll.id })
    .where(eq(hrPayrollWindow.id, candidate.window.id));
  assert.equal(await allowed(), 1);
  await db()
    .update(hrPayrollWindow)
    .set({ scheduledPayOn: '2030-04-21' })
    .where(eq(hrPayrollWindow.id, candidate.window.id));
  assert.equal(await allowed(), 0);
  await db()
    .update(hrPayrollWindow)
    .set({ scheduledPayOn: candidate.window.scheduledPayOn })
    .where(eq(hrPayrollWindow.id, candidate.window.id));
  assert.equal(await allowed(), 1);
  await db()
    .update(hrPayroll)
    .set({ version: payroll.version + 1 })
    .where(eq(hrPayroll.id, payroll.id));
  assert.equal(await allowed(), 0);
  await db()
    .update(hrPayroll)
    .set({ version: payroll.version })
    .where(eq(hrPayroll.id, payroll.id));
  assert.equal(await allowed(), 1);
  await db()
    .insert(hrPayrollLineage)
    .values({
      id: randomUUID(),
      companyId: f.company.id,
      personId: f.person.id,
      originalPayrollId: payroll.id,
      originalFingerprint: 'a'.repeat(64),
      earnedCents: 0,
      settledAdvanceCents: 0,
      returnedCents: 0,
      recoverableCents: 0,
      valuationsJson: '[]',
      version: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      createdBy: f.admin.userId,
    });
  assert.equal(await allowed(), 0);
  await assert.rejects(
    prepareSalaryWindowSource(f.admin, payroll),
    /unavailable/
  );
});
test('regular window fixed salary can be allocated without mutating payroll, guarded against window changes', async () => {
  const {
    listProjectSalaryLines,
    listProjectSalaryPayrolls,
    readProjectSalaryAllocation,
    saveProjectSalaryAllocation,
  } = await import('../src/modules/hr/project-cost/salary-allocation');
  const { readProjectFixedSalarySummary } =
    await import('../src/modules/hr/project-cost/salary-summary');
  const { saveProjectCostCatalog } =
    await import('../src/modules/hr/project-cost/catalog');
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const { hrProjectSalaryAllocation } =
    await import('../src/config/db/hr-project-cost-schema');
  const { hrPayrollWindow } =
    await import('../src/config/db/hr-payroll-window-schema');
  const { saveTenantRole } =
    await import('../src/modules/hr/tenant-templates/service');
  const { permissionsForRole } = await import('../src/config/hr/permissions');
  const { getContext } = await import('../src/modules/hr/core');
  const f = await fixture(),
    foreign = await fixture();
  const payroll = await draft(f);
  await approve(f, payroll.id);
  const second = await draft(
    f,
    intent(f, '2030-03-16', '2030-03-31', '2030-04')
  );
  await approve(f, second.id);
  const original = await detail(f, payroll.id);
  const [line] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(hrPayrollCalculationLine.calculationId, original.calculationId!),
        eq(hrPayrollCalculationLine.category, 'monthly_salary')
      )
    );
  assert.ok(line);
  const result = await listProjectSalaryLines(f.admin, {
    payrollId: payroll.id,
  });
  assert.equal(result.items.length, 1);
  const first = result.items[0]!;
  assert.equal(first.unallocatedCents, first.source.amountCents);
  assert.equal(first.source.window?.startOn, '2030-03-01');
  assert.equal(first.source.window?.endOn, '2030-03-15');
  assert.equal(first.source.window?.postingMonth, '2030-04');
  await assert.rejects(
    readProjectSalaryAllocation(f.contexts.worker!, {
      payrollId: payroll.id,
      lineId: line.id,
    }),
    /permission/i
  );
  await assert.rejects(
    readProjectSalaryAllocation(f.contexts.hr!, {
      payrollId: payroll.id,
      lineId: line.id,
    }),
    /permission/i
  );
  await assert.rejects(
    readProjectSalaryAllocation(foreign.admin, {
      payrollId: payroll.id,
      lineId: line.id,
    })
  );
  await saveTenantRole(f.admin, {
    role: 'hr',
    version: 0,
    permissions: [...permissionsForRole('hr'), 'project_salary.manage'],
  });
  const hr = await getContext(f.contexts.hr!.userId, f.company.id);
  assert.equal(hr.permissions.includes('finance.read'), false);
  const legacyList = await listProjectSalaryPayrolls(hr, { period: '2030-04' });
  assert.equal(legacyList.items.length, 0);
  const windowList = await listProjectSalaryPayrolls(hr, {
    period: '2030-04',
    includeWindows: true,
  });
  assert.deepEqual(
    windowList.items
      .map((item: { window?: { startOn: string } }) => item.window?.startOn)
      .sort(),
    ['2030-03-01', '2030-03-16']
  );
  assert.deepEqual(
    windowList.items
      .map((item: { window?: { endOn: string } }) => item.window?.endOn)
      .sort(),
    ['2030-03-15', '2030-03-31']
  );
  const hrLine = await readProjectSalaryAllocation(hr, {
    payrollId: payroll.id,
    lineId: line.id,
  });
  assert.equal(hrLine.unallocatedCents, first.source.amountCents);
  const project = await saveProjectCostCatalog(f.admin, {
    kind: 'project',
    version: 0,
    status: 'active',
    code: 'SYN',
    name: 'Synthetic project',
    idempotencyKey: randomUUID(),
  });
  const request = {
    payrollId: payroll.id,
    lineId: line.id,
    expectedPayrollVersion: first.payrollVersion,
    expectedRevision: 0,
    allocations: [{ projectId: project.id, amountCents: 1000 }],
    idempotencyKey: randomUUID(),
  };
  const saved = await saveProjectSalaryAllocation(hr, request);
  assert.deepEqual(await saveProjectSalaryAllocation(hr, request), saved);
  const after = await readProjectSalaryAllocation(hr, {
    payrollId: payroll.id,
    lineId: line.id,
  });
  assert.equal(after.unallocatedCents, first.source.amountCents - 1000);
  assert.equal(after.allocations[0]!.amountCents, 1000);
  const summary = await readProjectFixedSalarySummary(f.admin, {
    period: '2030-04',
  });
  assert.equal(summary.outsideScopePayrollCount, 2);
  assert.equal(summary.fixedCents, 0);
  const secondLines = await listProjectSalaryLines(hr, {
    payrollId: second.id,
  });
  const modernSummary = await readProjectFixedSalarySummary(hr, {
    period: '2030-04',
    includeWindows: true,
  });
  assert.equal(modernSummary.representation, 'regular_windows_v1');
  assert.equal(modernSummary.includedPayrollCount, 2);
  assert.equal(modernSummary.outsideScopePayrollCount, 0);
  assert.equal(
    modernSummary.fixedCents,
    first.source.amountCents + secondLines.items[0]!.source.amountCents
  );
  assert.equal(modernSummary.assignedCents, 1000);
  assert.equal(modernSummary.unallocatedCents, modernSummary.fixedCents - 1000);
  assert.equal(modernSummary.projects[0]!.amountCents, 1000);
  const financeSummary = await readProjectFixedSalarySummary(
    f.contexts.finance!,
    { period: '2030-04', includeWindows: true }
  );
  assert.equal(financeSummary.fixedCents, modernSummary.fixedCents);
  assert.equal(financeSummary.assignedCents, 1000);
  assert.equal(
    (
      await readProjectFixedSalarySummary(foreign.admin, {
        period: '2030-04',
        includeWindows: true,
      })
    ).fixedCents,
    0
  );
  await assert.rejects(
    readProjectFixedSalarySummary(f.contexts.worker!, {
      period: '2030-04',
      includeWindows: true,
    }),
    /permission/i
  );
  const q = db(),
    originalBatch = q.batch;
  let summaryChanged = false;
  q.batch = async function (...args: any[]) {
    if (!summaryChanged) {
      summaryChanged = true;
      await q
        .update(hrPayrollWindow)
        .set({ scheduledPayOn: '2030-04-21' })
        .where(eq(hrPayrollWindow.id, first.source.window!.id));
    }
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(
      readProjectFixedSalarySummary(hr, {
        period: '2030-04',
        includeWindows: true,
      }),
      /changed/i
    );
    assert.equal(summaryChanged, true);
  } finally {
    q.batch = originalBatch;
  }
  await db()
    .update(hrPayrollWindow)
    .set({ scheduledPayOn: '2030-04-20' })
    .where(eq(hrPayrollWindow.id, first.source.window!.id));
  let changed = false;
  q.batch = async function (...args: any[]) {
    if (!changed) {
      changed = true;
      await q
        .update(hrPayrollWindow)
        .set({ scheduledPayOn: '2030-04-21' })
        .where(eq(hrPayrollWindow.id, first.source.window!.id));
    }
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(
      saveProjectSalaryAllocation(hr, {
        ...request,
        expectedRevision: 1,
        idempotencyKey: randomUUID(),
      }),
      /changed/i
    );
    assert.equal(changed, true);
  } finally {
    q.batch = originalBatch;
  }
  const allocations = await db()
    .select()
    .from(hrProjectSalaryAllocation)
    .where(eq(hrProjectSalaryAllocation.payrollId, payroll.id));
  assert.equal(allocations.length, 1);
  assert.equal(
    (await detail(f, payroll.id)).totals.grossCents,
    original.totals.grossCents
  );
  await assert.rejects(
    readProjectSalaryAllocation(hr, { payrollId: payroll.id, lineId: line.id }),
    /unavailable/i
  );
  await db()
    .update(hrPayrollWindow)
    .set({ scheduledPayOn: '2030-04-20' })
    .where(eq(hrPayrollWindow.id, first.source.window!.id));
  assert.equal(
    (
      await readProjectSalaryAllocation(hr, {
        payrollId: payroll.id,
        lineId: line.id,
      })
    ).revision,
    1
  );
  await saveTenantRole(f.admin, {
    role: 'hr',
    version: 1,
    permissions: permissionsForRole('hr'),
  });
  await assert.rejects(
    readProjectSalaryAllocation(hr, { payrollId: payroll.id, lineId: line.id }),
    /permission/i
  );
  await assert.rejects(
    readProjectFixedSalarySummary(hr, {
      period: '2030-04',
      includeWindows: true,
    }),
    /permission/i
  );
  const { hrPayrollLineage } =
    await import('../src/config/db/hr-payroll-adjustment-schema');
  let lineageChanged = false;
  q.batch = async function (...args: any[]) {
    if (!lineageChanged) {
      lineageChanged = true;
      await q.insert(hrPayrollLineage).values({
        id: randomUUID(),
        companyId: f.company.id,
        personId: f.person.id,
        originalPayrollId: payroll.id,
        originalFingerprint: 'a'.repeat(64),
        earnedCents: 0,
        settledAdvanceCents: 0,
        returnedCents: 0,
        recoverableCents: 0,
        valuationsJson: '[]',
        version: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        createdBy: f.admin.userId,
      });
    }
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
    assert.equal(lineageChanged, true);
  } finally {
    q.batch = originalBatch;
  }
  await assert.rejects(
    readProjectSalaryAllocation(f.admin, {
      payrollId: payroll.id,
      lineId: line.id,
    }),
    /unavailable/i
  );
  const afterCorrection = await listProjectSalaryPayrolls(f.admin, {
    period: '2030-04',
    includeWindows: true,
  });
  assert.deepEqual(
    afterCorrection.items.map((item: { id: string }) => item.id),
    [second.id]
  );
  const correctedSummary = await readProjectFixedSalarySummary(f.admin, {
    period: '2030-04',
    includeWindows: true,
  });
  assert.equal(correctedSummary.includedPayrollCount, 1);
  assert.equal(correctedSummary.outsideScopePayrollCount, 1);
  assert.equal(
    correctedSummary.fixedCents,
    secondLines.items[0]!.source.amountCents
  );
  assert.equal(correctedSummary.assignedCents, 0);
});

test('batch precheck finds overlapping window payroll but not adjacent coverage', async () => {
  const f = await fixture();
  const before = (await oldGet(f.admin, {
    view: 'batchCandidates',
    startOn: '2030-03-01',
    endOn: '2030-03-15',
    pageSize: '20',
  })) as any;
  assert.equal(
    before.items.find((row: any) => row.id === f.person.id)
      .overlappingPayrollCount,
    0
  );
  await draft(f);
  // A precheck is not an authorization: another user's later draft is detected by the real preview.
  await assert.rejects(preview(f), /covers these actual dates/i);
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { POST } = await import('../src/routes/api/hr/payroll-windows');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
  const response = await POST({
    request: new Request('http://localhost:3000/api/hr/payroll-windows', {
      method: 'POST',
      headers: {
        cookie: `${cookieName}=${encodeURIComponent(signed)}`,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        'x-hr-locale': 'zh',
      },
      body: JSON.stringify({
        companyId: f.company.id,
        action: 'preview',
        data: { intent: intent(f) },
      }),
    }),
  });
  assert.equal(response.status, 409);
  assert.equal(response.headers.get('content-language'), 'zh');
  assert.equal(
    ((await response.json()) as { message: string }).message,
    '这些实际日期已被另一份常规工资覆盖，请先处理已有工资。'
  );
  const read = async (startOn: string, endOn: string) => {
    const result = (await oldGet(f.admin, {
      view: 'batchCandidates',
      startOn,
      endOn,
      pageSize: '20',
    })) as any;
    return result.items.find((row: any) => row.id === f.person.id);
  };
  assert.equal(
    (await read('2030-03-15', '2030-03-16')).overlappingPayrollCount,
    1
  );
  assert.equal(
    (await read('2030-03-16', '2030-03-31')).overlappingPayrollCount,
    0
  );
});
test('internal batch draft guard rolls back payroll and receipt, while a committed receipt remains recoverable', async () => {
  const f = await fixture(),
    i = intent(f),
    p = await preview(f, i);
  const { hrCompany } = await import('../src/config/db/hr-core-schema');
  const { hrPayrollWindow } =
    await import('../src/config/db/hr-payroll-window-schema');
  const { savePayrollWindowBatchDraft } =
    await import('../src/modules/hr/payroll-windows/drafts');
  const { payrollGuard } =
    await import('../src/modules/hr/payroll-settlement/shared');
  const [originalCompany] = await db()
    .select()
    .from(hrCompany)
    .where(eq(hrCompany.id, f.company.id));
  const originalName = originalCompany.name;
  const guardFor = (name: string) =>
    payrollGuard(
      f.admin,
      sql`exists(select 1 from ${hrCompany} where ${hrCompany.id}=${f.company.id} and ${hrCompany.name}=${name})`,
      'Synthetic batch state changed'
    );
  const stale = guardFor(originalName);
  await db()
    .update(hrCompany)
    .set({ name: 'Synthetic changed company' })
    .where(eq(hrCompany.id, f.company.id));
  const data = {
    intent: i,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    savePayrollWindowBatchDraft(f.admin, data, stale),
    /Synthetic batch state changed/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, f.company.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollWindow)
        .where(eq(hrPayrollWindow.companyId, f.company.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, data.idempotencyKey))
    ).length,
    0
  );
  const fresh = await preview(f, i);
  const retry = {
    ...data,
    expectedSourceFingerprint: fresh.sourceFingerprint,
    expectedIntentFingerprint: fresh.intentFingerprint,
  };
  const saved = await savePayrollWindowBatchDraft(
    f.admin,
    retry,
    guardFor('Synthetic changed company')
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, f.company.id))
    ).length,
    1
  );
  // The caller must authorize a batch before invoking this helper, including on replay.
  assert.deepEqual(
    await savePayrollWindowBatchDraft(f.admin, retry, stale),
    saved
  );
  await assert.rejects(
    savePayrollWindowBatchDraft(f.contexts.worker!, retry, stale),
    /permission/i
  );
});
// Documents a known business gap, not an acceptance criterion. Replace this
// expectation when the tenant's pending-source policy is implemented.
test('pending leave and claims appearing after preview remain advisory for staged batch', async () => {
  const f = await fixture(),
    foreign = await fixture();
  const input = { ...intent(f), employeeNote: '', managementNote: '' };
  const before = await preview(f, input);
  assert.deepEqual(before.pendingSources, {
    visiblePendingLeave: 0,
    submittedClaimsInMonths: 0,
  });
  const { seedPendingPayrollSources } =
    await import('./helpers/hr-pending-payroll-fixture');
  const seeded = await seedPendingPayrollSources(f, foreign);
  const after = await preview(f, input);
  assert.deepEqual(after.pendingSources, {
    visiblePendingLeave: 1,
    submittedClaimsInMonths: 1,
  });
  assert.equal(after.sourceFingerprint, before.sourceFingerprint);
  assert.equal(after.intentFingerprint, before.intentFingerprint);
  assert.deepEqual(after.totals, before.totals);
  const {
    createStagedPayrollBatch,
    getStagedPayrollBatch,
    previewStagedPayrollBatchItem,
    saveStagedPayrollBatchItem,
  } = await import('../src/modules/hr/payroll-windows/batch-staged');
  const batch = await createStagedPayrollBatch(f.admin, {
    window: input.window,
    confirmedMonthEnd: true,
    items: [
      {
        personId: f.person.id,
        sourceFingerprint: before.sourceFingerprint,
        intentFingerprint: before.intentFingerprint,
        acknowledgePending: false,
      },
    ],
    idempotencyKey: randomUUID(),
  });
  const item = (await getStagedPayrollBatch(f.admin, batch.id)).items[0];
  const refreshed = await previewStagedPayrollBatchItem(f.admin, {
    batchId: batch.id,
    itemId: item.id,
  });
  assert.deepEqual(refreshed.pendingSources, {
    visiblePendingLeave: 1,
    submittedClaimsInMonths: 1,
  });
  const saved = await saveStagedPayrollBatchItem(f.admin, batch.id, item.id);
  assert.equal(saved.entity, 'payroll');
  const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
  const { claimRequest } = await import('../src/config/db/hr-claim-schema');
  const [leave] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, seeded.leave));
  const [claim] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, seeded.claim));
  const [payroll] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, saved.id));
  assert.equal(leave.status, 'pending');
  assert.equal(claim.status, 'submitted');
  assert.equal(payroll.status, 'draft');
});
test('staged payroll batch preserves per-person idempotency and tenant authorization', async () => {
  const f = await fixture(),
    foreign = await fixture(),
    input = { ...intent(f), employeeNote: '', managementNote: '' },
    p = await preview(f, input);
  const {
    createStagedPayrollBatch,
    saveStagedPayrollBatchItem,
    cancelStagedPayrollBatch,
    getStagedPayrollBatch,
    listStagedPayrollBatches,
  } = await import('../src/modules/hr/payroll-windows/batch-staged');
  const { hrPayrollBatch, hrPayrollBatchItem } =
    await import('../src/config/db/hr-payroll-batch-schema');
  const data = {
    window: input.window,
    confirmedMonthEnd: true,
    items: [
      {
        personId: f.person.id,
        sourceFingerprint: p.sourceFingerprint,
        intentFingerprint: p.intentFingerprint,
        acknowledgePending: false,
      },
    ],
    idempotencyKey: randomUUID(),
  };
  const batch = await createStagedPayrollBatch(f.admin, data);
  assert.deepEqual(await createStagedPayrollBatch(f.admin, data), batch);
  await assert.rejects(
    createStagedPayrollBatch(f.admin, {
      ...data,
      items: [{ ...data.items[0], acknowledgePending: true }],
    }),
    /Idempotency key/i
  );
  await assert.rejects(
    createStagedPayrollBatch(f.contexts.finance!, data),
    /Idempotency key/i
  );
  const [item] = await db()
    .select()
    .from(hrPayrollBatchItem)
    .where(eq(hrPayrollBatchItem.batchId, batch.id));
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollBatch)
        .where(eq(hrPayrollBatch.companyId, f.company.id))
    ).length,
    1
  );
  const otherBatch = await createStagedPayrollBatch(f.admin, {
    ...data,
    idempotencyKey: randomUUID(),
  });
  const firstPage = await listStagedPayrollBatches(f.admin, { limit: 1 });
  assert.equal(firstPage.items.length, 1);
  assert.ok(firstPage.nextCursor);
  const secondPage = await listStagedPayrollBatches(f.admin, {
    limit: 1,
    cursor: firstPage.nextCursor,
  });
  assert.deepEqual(
    new Set([...firstPage.items, ...secondPage.items].map((row) => row.id)),
    new Set([batch.id, otherBatch.id])
  );
  assert.equal(secondPage.nextCursor, null);
  assert.equal(
    (await listStagedPayrollBatches(foreign.admin, {})).items.length,
    0
  );
  assert.equal(
    (await listStagedPayrollBatches(f.contexts.finance!, {})).items.length,
    0
  );
  await cancelStagedPayrollBatch(f.admin, {
    id: otherBatch.id,
    version: 1,
    reason: 'Not needed',
    idempotencyKey: randomUUID(),
  });
  const cancelledUnwritten = await getStagedPayrollBatch(
    f.admin,
    otherBatch.id
  );
  assert.equal(cancelledUnwritten.items[0].state, 'cancelled');
  await assert.rejects(
    saveStagedPayrollBatchItem(
      f.admin,
      otherBatch.id,
      cancelledUnwritten.items[0].id
    ),
    /cancelled/i
  );
  await assert.rejects(
    saveStagedPayrollBatchItem(foreign.admin, batch.id, item.id)
  );
  await assert.rejects(
    saveStagedPayrollBatchItem(f.contexts.worker!, batch.id, item.id)
  );
  assert.equal(
    (await getStagedPayrollBatch(f.admin, batch.id)).items[0].state,
    'pending'
  );
  await assert.rejects(getStagedPayrollBatch(foreign.admin, batch.id));
  await assert.rejects(getStagedPayrollBatch(f.contexts.finance!, batch.id));
  const results = await Promise.all([
    saveStagedPayrollBatchItem(f.admin, batch.id, item.id),
    saveStagedPayrollBatchItem(f.admin, batch.id, item.id),
  ]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, f.company.id))
    ).length,
    1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, item.saveKey))
    ).length,
    1
  );
  const [originalReceipt] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(eq(hrOperationReceipt.requestKey, item.saveKey));
  try {
    await db()
      .update(hrOperationReceipt)
      .set({ resultJson: JSON.stringify({ ...results[0], payrollId: null }) })
      .where(eq(hrOperationReceipt.id, originalReceipt.id));
    await assert.rejects(
      getStagedPayrollBatch(f.admin, batch.id),
      /receipt requires review/i
    );
    await assert.rejects(
      saveStagedPayrollBatchItem(f.admin, batch.id, item.id),
      /receipt requires review/i
    );
  } finally {
    await db()
      .update(hrOperationReceipt)
      .set({ resultJson: originalReceipt.resultJson })
      .where(eq(hrOperationReceipt.id, originalReceipt.id));
  }
  try {
    await db()
      .update(hrPayroll)
      .set({ personId: f.other.id })
      .where(eq(hrPayroll.id, results[0].id));
    await assert.rejects(
      getStagedPayrollBatch(f.admin, batch.id),
      /receipt requires review/i
    );
    await assert.rejects(
      saveStagedPayrollBatchItem(f.admin, batch.id, item.id),
      /receipt requires review/i
    );
  } finally {
    await db()
      .update(hrPayroll)
      .set({ personId: f.person.id })
      .where(eq(hrPayroll.id, results[0].id));
  }
  const [savedPayroll] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, results[0].id));
  const [savedWindow] = await db()
    .select()
    .from(hrPayrollWindow)
    .where(eq(hrPayrollWindow.id, savedPayroll.windowId!));
  try {
    await db()
      .update(hrPayrollWindow)
      .set({ scheduledPayOn: '2030-04-21' })
      .where(eq(hrPayrollWindow.id, savedWindow.id));
    await assert.rejects(
      getStagedPayrollBatch(f.admin, batch.id),
      /receipt requires review/i
    );
    await assert.rejects(
      saveStagedPayrollBatchItem(f.admin, batch.id, item.id),
      /receipt requires review/i
    );
  } finally {
    await db()
      .update(hrPayrollWindow)
      .set({ scheduledPayOn: savedWindow.scheduledPayOn })
      .where(eq(hrPayrollWindow.id, savedWindow.id));
  }
  const [originalCalculation] = await db()
    .select()
    .from(hrPayrollCalculation)
    .where(
      and(
        eq(hrPayrollCalculation.payrollId, results[0].id),
        eq(hrPayrollCalculation.revision, 1)
      )
    );
  try {
    const otherFingerprint =
      originalCalculation.sourceFingerprint === 'f'.repeat(64)
        ? 'e'.repeat(64)
        : 'f'.repeat(64);
    await db()
      .update(hrPayrollCalculation)
      .set({ sourceFingerprint: otherFingerprint })
      .where(eq(hrPayrollCalculation.id, originalCalculation.id));
    await assert.rejects(
      getStagedPayrollBatch(f.admin, batch.id),
      /receipt requires review/i
    );
    await assert.rejects(
      saveStagedPayrollBatchItem(f.admin, batch.id, item.id),
      /receipt requires review/i
    );
  } finally {
    await db()
      .update(hrPayrollCalculation)
      .set({ sourceFingerprint: originalCalculation.sourceFingerprint })
      .where(eq(hrPayrollCalculation.id, originalCalculation.id));
  }
  try {
    const otherFingerprint =
      originalCalculation.intentFingerprint === 'f'.repeat(64)
        ? 'e'.repeat(64)
        : 'f'.repeat(64);
    await db()
      .update(hrPayrollCalculation)
      .set({ intentFingerprint: otherFingerprint })
      .where(eq(hrPayrollCalculation.id, originalCalculation.id));
    await assert.rejects(
      getStagedPayrollBatch(f.admin, batch.id),
      /receipt requires review/i
    );
    await assert.rejects(
      saveStagedPayrollBatchItem(f.admin, batch.id, item.id),
      /receipt requires review/i
    );
  } finally {
    await db()
      .update(hrPayrollCalculation)
      .set({ intentFingerprint: originalCalculation.intentFingerprint })
      .where(eq(hrPayrollCalculation.id, originalCalculation.id));
  }
  const cancellation = {
    id: batch.id,
    version: 1,
    reason: 'Cancelled for testing',
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(cancelStagedPayrollBatch(foreign.admin, cancellation));
  await assert.rejects(
    cancelStagedPayrollBatch(f.contexts.finance!, cancellation)
  );
  const cancelledResult = await cancelStagedPayrollBatch(f.admin, cancellation);
  assert.deepEqual(
    await cancelStagedPayrollBatch(f.admin, cancellation),
    cancelledResult
  );
  await assert.rejects(
    cancelStagedPayrollBatch(f.admin, {
      ...cancellation,
      reason: 'Different reason',
    }),
    /Idempotency key/i
  );

  const recovered = await getStagedPayrollBatch(f.admin, batch.id);
  assert.equal(recovered.status, 'cancelled');
  assert.equal(recovered.items[0].state, 'created');
  assert.equal(recovered.items[0].payrollId, results[0].id);
  assert.deepEqual(
    await saveStagedPayrollBatchItem(f.admin, batch.id, item.id),
    results[0]
  );
  await assert.rejects(
    saveStagedPayrollBatchItem(f.contexts.finance!, batch.id, item.id)
  );
  const { hrMembership } = await import('../src/config/db/hr-core-schema');
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, f.admin.membershipId));
  await assert.rejects(getStagedPayrollBatch(f.admin, batch.id));
  await assert.rejects(listStagedPayrollBatches(f.admin, {}));
  await assert.rejects(saveStagedPayrollBatchItem(f.admin, batch.id, item.id));
});
for (const action of ['create', 'cancel'] as const)
  test(`payroll batch ${action} HTTP rejects session revoked before commit`, async () => {
    const f = await fixture();
    const input = { ...intent(f), employeeNote: '', managementNote: '' };
    const p = await preview(f, input);
    const { createStagedPayrollBatch } =
      await import('../src/modules/hr/payroll-windows/batch-staged');
    const { hrPayrollBatch } =
      await import('../src/config/db/hr-payroll-batch-schema');
    const { session } = await import('../src/config/db/schema');
    const { getAuth } = await import('../src/core/auth');
    const { POST } = await import('../src/routes/api/hr/payroll-batches');
    const create = {
      window: input.window,
      confirmedMonthEnd: true,
      items: [
        {
          personId: f.person.id,
          sourceFingerprint: p.sourceFingerprint,
          intentFingerprint: p.intentFingerprint,
          acknowledgePending: false,
        },
      ],
      idempotencyKey: randomUUID(),
    };
    const prior =
      action === 'cancel'
        ? await createStagedPayrollBatch(f.admin, create)
        : null;
    const data = prior
      ? {
          id: prior.id,
          version: 1,
          reason: 'Synthetic cancellation',
          idempotencyKey: randomUUID(),
        }
      : create;
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.admin.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const name = (await (await getAuth()).$context).authCookies.sessionToken
      .name;
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    const request = new Request(
      'http://localhost:3000/api/hr/payroll-batches',
      {
        method: 'POST',
        headers: {
          cookie: `${name}=${encodeURIComponent(`${token}.${signature}`)}`,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ companyId: f.company.id, action, data }),
      }
    );
    const database = db(),
      original = database.batch;
    let injected = false;
    database.batch = async function (statements: any[]) {
      const target = statements.some((statement) => {
        const sql = statement.toSQL?.().sql ?? '';
        return action === 'create'
          ? /insert\s+into\s+["`]?hr_payroll_batch["`]?\s*\(/i.test(sql)
          : /update\s+["`]?hr_payroll_batch["`]?\s+set/i.test(sql);
      });
      if (target && !injected) {
        injected = true;
        await database.delete(session).where(eq(session.id, token));
      }
      return original.call(database, statements);
    };
    try {
      const response = await POST({ request });
      assert.equal(injected, true);
      assert.notEqual(response.status, 200);
      const batches = await database
        .select()
        .from(hrPayrollBatch)
        .where(eq(hrPayrollBatch.companyId, f.company.id));
      assert.equal(batches.length, prior ? 1 : 0);
      if (prior) assert.equal(batches[0].status, 'active');
    } finally {
      database.batch = original;
    }
  });
for (const action of ['create', 'cancel'] as const)
  test(`payroll batch ${action} HTTP rechecks session before replay`, async () => {
    const f = await fixture();
    const input = { ...intent(f), employeeNote: '', managementNote: '' };
    const p = await preview(f, input);
    const { createStagedPayrollBatch, cancelStagedPayrollBatch } =
      await import('../src/modules/hr/payroll-windows/batch-staged');
    const { hrPayrollBatch } =
      await import('../src/config/db/hr-payroll-batch-schema');
    const { session } = await import('../src/config/db/schema');
    const { getAuth } = await import('../src/core/auth');
    const { POST } = await import('../src/routes/api/hr/payroll-batches');
    const create = {
      window: input.window,
      confirmedMonthEnd: true,
      items: [
        {
          personId: f.person.id,
          sourceFingerprint: p.sourceFingerprint,
          intentFingerprint: p.intentFingerprint,
          acknowledgePending: false,
        },
      ],
      idempotencyKey: randomUUID(),
    };
    const batch = await createStagedPayrollBatch(f.admin, create);
    const cancel = {
      id: batch.id,
      version: 1,
      reason: 'Synthetic cancellation',
      idempotencyKey: randomUUID(),
    };
    const expected =
      action === 'cancel'
        ? await cancelStagedPayrollBatch(f.admin, cancel)
        : batch;
    const data = action === 'cancel' ? cancel : create;
    const name = (await (await getAuth()).$context).authCookies.sessionToken
      .name;
    const sessionToken = async () => {
      const token = randomUUID();
      await db()
        .insert(session)
        .values({
          id: token,
          token,
          userId: f.admin.userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
      return token;
    };
    const request = (token: string) => {
      const signature = createHmac('sha256', process.env.AUTH_SECRET!)
        .update(token)
        .digest('base64');
      return new Request('http://localhost:3000/api/hr/payroll-batches', {
        method: 'POST',
        headers: {
          cookie: `${name}=${encodeURIComponent(`${token}.${signature}`)}`,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ companyId: f.company.id, action, data }),
      });
    };
    const token = await sessionToken(),
      database = db(),
      original = database.batch;
    let injected = false;
    database.batch = async function (statements: any[]) {
      if (
        !injected &&
        statements.some((statement) =>
          /\bsession\b/i.test(statement.toSQL?.().sql ?? '')
        )
      ) {
        injected = true;
        await database.delete(session).where(eq(session.id, token));
      }
      return original.call(database, statements);
    };
    try {
      const response = await POST({ request: request(token) });
      assert.equal(injected, true);
      assert.notEqual(response.status, 200);
      assert.equal(((await response.json()) as any).data, undefined);
    } finally {
      database.batch = original;
    }
    const retry = await POST({ request: request(await sessionToken()) });
    assert.equal(retry.status, 200);
    assert.deepEqual(((await retry.json()) as any).data, expected);
    const rows = await db()
      .select()
      .from(hrPayrollBatch)
      .where(eq(hrPayrollBatch.companyId, f.company.id));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, action === 'cancel' ? 'cancelled' : 'active');
  });
for (const operation of [
  'list',
  'detail',
  'preview-item',
  'save-item',
  'save-replay',
] as const)
  test(`payroll batch ${operation} HTTP rechecks revoked session`, async () => {
    const f = await fixture();
    const input = { ...intent(f), employeeNote: '', managementNote: '' };
    const p = await preview(f, input);
    const {
      createStagedPayrollBatch,
      getStagedPayrollBatch,
      saveStagedPayrollBatchItem,
    } = await import('../src/modules/hr/payroll-windows/batch-staged');
    const { session } = await import('../src/config/db/schema');
    const { getAuth } = await import('../src/core/auth');
    const { GET, POST } = await import('../src/routes/api/hr/payroll-batches');
    const batch = await createStagedPayrollBatch(f.admin, {
      window: input.window,
      confirmedMonthEnd: true,
      items: [
        {
          personId: f.person.id,
          sourceFingerprint: p.sourceFingerprint,
          intentFingerprint: p.intentFingerprint,
          acknowledgePending: false,
        },
      ],
      idempotencyKey: randomUUID(),
    });
    const item = (await getStagedPayrollBatch(f.admin, batch.id)).items[0];
    if (operation === 'save-replay')
      await saveStagedPayrollBatchItem(f.admin, batch.id, item.id);
    const name = (await (await getAuth()).$context).authCookies.sessionToken
      .name;
    const sessionToken = async () => {
      const token = randomUUID();
      await db()
        .insert(session)
        .values({
          id: token,
          token,
          userId: f.admin.userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
      return token;
    };
    const request = (token: string) => {
      const signature = createHmac('sha256', process.env.AUTH_SECRET!)
        .update(token)
        .digest('base64');
      const cookie = `${name}=${encodeURIComponent(`${token}.${signature}`)}`;
      if (operation === 'list' || operation === 'detail')
        return GET({
          request: new Request(
            `http://localhost:3000/api/hr/payroll-batches?${new URLSearchParams({ companyId: f.company.id, ...(operation === 'detail' ? { id: batch.id } : {}) })}`,
            { headers: { cookie } }
          ),
        });
      const action =
        operation === 'preview-item' ? 'preview-item' : 'save-item';
      const data = {
        batchId: batch.id,
        itemId: item.id,
        ...(action === 'save-item' ? { confirmedReviewed: true } : {}),
      };
      return POST({
        request: new Request('http://localhost:3000/api/hr/payroll-batches', {
          method: 'POST',
          headers: {
            cookie,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ companyId: f.company.id, action, data }),
        }),
      });
    };
    const token = await sessionToken(),
      database = db(),
      original = database.batch;
    let injected = false;
    database.batch = async function (statements: any[]) {
      const target = statements.some((statement) => {
        const sql = statement.toSQL?.().sql ?? '';
        return operation === 'save-item'
          ? /insert\s+into\s+["`]?hr_payroll["`]?\s*\(/i.test(sql)
          : /\bsession\b/i.test(sql);
      });
      if (!injected && target) {
        injected = true;
        await database.delete(session).where(eq(session.id, token));
      }
      return original.call(database, statements);
    };
    try {
      const response = await request(token);
      assert.equal(injected, true);
      assert.notEqual(response.status, 200);
      assert.equal(((await response.json()) as any).data, undefined);
      const rows = await database
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, f.company.id));
      assert.equal(rows.length, operation === 'save-replay' ? 1 : 0);
    } finally {
      database.batch = original;
    }
    const retry = await request(await sessionToken());
    assert.equal(retry.status, 200);
    const rows = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.companyId, f.company.id));
    assert.equal(
      rows.length,
      operation === 'save-item' || operation === 'save-replay' ? 1 : 0
    );
  });
test('payroll batch HTTP supports recovery and enforces session, origin and tenant boundaries', async () => {
  const f = await fixture(),
    foreign = await fixture();
  const input = { ...intent(f), employeeNote: '', managementNote: '' };
  const p = await preview(f, input);
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET, POST } = await import('../src/routes/api/hr/payroll-batches');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function cookie(userId: string) {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    return `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  }
  const admin = await cookie(f.admin.userId),
    worker = await cookie(f.contexts.worker!.userId),
    outsider = await cookie(foreign.admin.userId);
  const endpoint = 'http://localhost:3000/api/hr/payroll-batches';
  const post = (
    who: string,
    action: string,
    data: unknown,
    origin = 'http://localhost:3000'
  ) =>
    POST({
      request: new Request(endpoint, {
        method: 'POST',
        headers: { cookie: who, origin, 'content-type': 'application/json' },
        body: JSON.stringify({ companyId: f.company.id, action, data }),
      }),
    });
  const get = (who: string, q: Record<string, string> = {}, review = false) =>
    GET({
      request: new Request(
        `${endpoint}?${new URLSearchParams({ companyId: f.company.id, ...q })}`,
        {
          headers: {
            cookie: who,
            ...(review ? { 'X-WorkPass-Batch-Review': 'v1' } : {}),
          },
        }
      ),
    });
  const create = {
    window: input.window,
    confirmedMonthEnd: true,
    items: [
      {
        personId: f.person.id,
        sourceFingerprint: p.sourceFingerprint,
        intentFingerprint: p.intentFingerprint,
        acknowledgePending: false,
      },
    ],
    idempotencyKey: randomUUID(),
  };
  assert.equal((await post('', 'create', create)).status, 401);
  assert.equal(
    (await post(admin, 'create', create, 'https://attacker.invalid')).ok,
    false
  );
  assert.equal((await post(worker, 'create', create)).ok, false);
  assert.equal((await post(outsider, 'create', create)).ok, false);
  const createdResponse = await post(admin, 'create', create);
  assert.equal(createdResponse.status, 200);
  assert.match(createdResponse.headers.get('cache-control') ?? '', /no-store/);
  const created = ((await createdResponse.json()) as any).data;
  const retryCreate = await post(admin, 'create', create);
  assert.deepEqual(((await retryCreate.json()) as any).data, created);
  const changedCreate = await post(admin, 'create', {
    ...create,
    items: [{ ...create.items[0], acknowledgePending: true }],
  });
  assert.equal(changedCreate.status, 409);

  const listed = ((await (await get(admin)).json()) as any).data;
  assert.ok(listed.items.some((row: any) => row.id === created.id));
  assert.equal((await get(worker, { id: created.id })).ok, false);
  assert.equal((await get(outsider, { id: created.id })).ok, false);
  assert.equal((await get(admin, { cursorId: randomUUID() })).ok, false);
  const before = ((await (await get(admin, { id: created.id })).json()) as any)
    .data;
  assert.equal(before.items[0].state, 'pending');
  assert.equal(before.items[0].personName, 'Synthetic worker');
  const reviewed = await post(admin, 'preview-item', {
    batchId: created.id,
    itemId: before.items[0].id,
  });
  assert.equal(reviewed.status, 200);
  const previewed = ((await reviewed.json()) as any).data;
  assert.equal(previewed.personId, f.person.id);
  assert.equal(previewed.sourceFingerprint, p.sourceFingerprint);
  const { previewPayrollBatchItem } =
    await import('../src/lib/hr-payroll-batches-client');
  const oldFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (_input, init) =>
      POST({
        request: new Request('http://localhost:3000/api/hr/payroll-batches', {
          ...init,
          headers: {
            ...Object.fromEntries(new Headers(init?.headers)),
            cookie: admin,
            origin: 'http://localhost:3000',
          },
        }),
      });
    const decoded = await previewPayrollBatchItem(
      f.company.id,
      before,
      before.items[0],
      { linePage: 1, sourcePage: 1, deferredPage: 1 }
    );
    assert.deepEqual(
      decoded.period.naturalMonths,
      previewed.period.naturalMonths
    );
    assert.equal(decoded.period.kind, previewed.period.kind);
  } finally {
    globalThis.fetch = oldFetch;
  }

  assert.equal(
    (
      await post(worker, 'preview-item', {
        batchId: created.id,
        itemId: before.items[0].id,
      })
    ).ok,
    false
  );

  assert.equal(
    (
      await post(admin, 'save-item', {
        batchId: created.id,
        itemId: before.items[0].id,
      })
    ).ok,
    false
  );
  const saved = await post(admin, 'save-item', {
    batchId: created.id,
    itemId: before.items[0].id,
    confirmedReviewed: true,
  });
  assert.equal(saved.status, 200);
  const savedBody = ((await saved.json()) as any).data;
  const { hrPayrollBatchItem } =
    await import('../src/config/db/hr-payroll-batch-schema');
  const [storedItem] = await db()
    .select()
    .from(hrPayrollBatchItem)
    .where(eq(hrPayrollBatchItem.id, before.items[0].id));
  const [storedReceipt] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(eq(hrOperationReceipt.requestKey, storedItem.saveKey));
  await db()
    .update(hrOperationReceipt)
    .set({ resultJson: 'false' })
    .where(eq(hrOperationReceipt.id, storedReceipt.id));
  assert.equal((await get(admin, { id: created.id })).status, 409);
  const isolatedResponse = await get(admin, { id: created.id }, true);
  assert.equal(isolatedResponse.status, 200);
  assert.match(isolatedResponse.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(
    ((await isolatedResponse.json()) as any).data.items[0].state,
    'needs_review'
  );
  assert.equal((await get(worker, { id: created.id }, true)).ok, false);
  assert.equal((await get(outsider, { id: created.id }, true)).ok, false);
  await db()
    .update(hrOperationReceipt)
    .set({ resultJson: storedReceipt.resultJson })
    .where(eq(hrOperationReceipt.id, storedReceipt.id));
  const replay = await post(admin, 'save-item', {
    batchId: created.id,
    itemId: before.items[0].id,
    confirmedReviewed: true,
  });
  assert.deepEqual(((await replay.json()) as any).data, savedBody);
  const cancelData = {
    id: created.id,
    version: 1,
    reason: 'End test batch',
    idempotencyKey: randomUUID(),
  };
  assert.equal((await post(outsider, 'cancel', cancelData)).ok, false);
  assert.equal((await post(worker, 'cancel', cancelData)).ok, false);
  const cancellation = await post(admin, 'cancel', cancelData);
  assert.equal(cancellation.status, 200);
  const cancellationResult = ((await cancellation.json()) as any).data;
  const cancellationRetry = await post(admin, 'cancel', cancelData);
  assert.deepEqual(
    ((await cancellationRetry.json()) as any).data,
    cancellationResult
  );
  assert.equal(
    (await post(admin, 'cancel', { ...cancelData, reason: 'Other reason' }))
      .status,
    409
  );
  const after = ((await (await get(admin, { id: created.id })).json()) as any)
    .data;
  assert.equal(after.status, 'cancelled');
  assert.equal(after.items[0].state, 'created');
  assert.equal(after.items[0].payrollId, savedBody.id);
});
test('staged batch requires acknowledgement of pending time and detects it changing during capture', async () => {
  const f = await fixture(),
    i = { ...intent(f), employeeNote: '', managementNote: '' };
  const { createStagedPayrollBatch } =
    await import('../src/modules/hr/payroll-windows/batch-staged');
  const { hrPayrollBatch, hrPayrollBatchItem } =
    await import('../src/config/db/hr-payroll-batch-schema');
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
  await saveTime('2030-03-03');
  const p = await preview(f, i);
  const data = {
    window: i.window,
    confirmedMonthEnd: true,
    items: [
      {
        personId: f.person.id,
        sourceFingerprint: p.sourceFingerprint,
        intentFingerprint: p.intentFingerprint,
        acknowledgePending: false,
      },
    ],
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    createStagedPayrollBatch(f.admin, data),
    /Unapproved time requires review/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollBatch)
        .where(eq(hrPayrollBatch.companyId, f.company.id))
    ).length,
    0
  );
  const accepted = {
    ...data,
    items: [{ ...data.items[0], acknowledgePending: true }],
  };
  const batch = await createStagedPayrollBatch(f.admin, accepted);
  const [item] = await db()
    .select()
    .from(hrPayrollBatchItem)
    .where(eq(hrPayrollBatchItem.batchId, batch.id));
  assert.equal(item.pendingAcknowledged, true);
  assert.equal(JSON.parse(item.pendingTimeJson).length, 1);
  const f2 = await fixture(),
    i2 = { ...intent(f2), employeeNote: '', managementNote: '' },
    p2 = await preview(f2, i2);
  const other = {
    window: i2.window,
    confirmedMonthEnd: true,
    items: [
      {
        personId: f2.person.id,
        sourceFingerprint: p2.sourceFingerprint,
        intentFingerprint: p2.intentFingerprint,
        acknowledgePending: false,
      },
    ],
    idempotencyKey: randomUUID(),
  };
  const database = db(),
    originalBatch = database.batch;
  let changed = false;
  database.batch = async function (statements: any[]) {
    if (
      !changed &&
      statements.some((statement) =>
        statement.toSQL?.().sql.includes('insert into "hr_payroll_batch"')
      )
    ) {
      changed = true;
      await f2.operationsCommand(f2.admin, 'time.save', {
        personId: f2.person.id,
        siteId: f2.site.id,
        date: '2030-03-04',
        normalMinutes: 60,
        otMinutes: 0,
        breakMinutes: 0,
        startTime: '09:00',
        endTime: '10:00',
        idempotencyKey: randomUUID(),
      });
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(
      createStagedPayrollBatch(f2.admin, other),
      /Unapproved time changed/i
    );
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(changed, true);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollBatch)
        .where(eq(hrPayrollBatch.companyId, f2.company.id))
    ).length,
    0
  );
});
test('staged batch item refuses changed pending time and cancellation at the transaction boundary', async () => {
  const {
    createStagedPayrollBatch,
    saveStagedPayrollBatchItem,
    cancelStagedPayrollBatch,
  } = await import('../src/modules/hr/payroll-windows/batch-staged');
  const { hrPayrollBatch, hrPayrollBatchItem } =
    await import('../src/config/db/hr-payroll-batch-schema');
  const setup = async () => {
    const f = await fixture(),
      input = { ...intent(f), employeeNote: '', managementNote: '' },
      p = await preview(f, input);
    const data = {
      window: input.window,
      confirmedMonthEnd: true,
      items: [
        {
          personId: f.person.id,
          sourceFingerprint: p.sourceFingerprint,
          intentFingerprint: p.intentFingerprint,
          acknowledgePending: false,
        },
      ],
      idempotencyKey: randomUUID(),
    };
    const batch = await createStagedPayrollBatch(f.admin, data);
    const [item] = await db()
      .select()
      .from(hrPayrollBatchItem)
      .where(eq(hrPayrollBatchItem.batchId, batch.id));
    return { f, batch, item };
  };
  const a = await setup();
  await a.f.operationsCommand(a.f.admin, 'time.save', {
    personId: a.f.person.id,
    siteId: a.f.site.id,
    date: '2030-03-03',
    normalMinutes: 60,
    otMinutes: 0,
    breakMinutes: 0,
    startTime: '09:00',
    endTime: '10:00',
    idempotencyKey: randomUUID(),
  });
  const { previewStagedPayrollBatchItem } =
    await import('../src/modules/hr/payroll-windows/batch-staged');
  await assert.rejects(
    previewStagedPayrollBatchItem(a.f.admin, {
      batchId: a.batch.id,
      itemId: a.item.id,
    }),
    /changed/i
  );
  await assert.rejects(
    saveStagedPayrollBatchItem(a.f.admin, a.batch.id, a.item.id),
    /Batch or unapproved time changed/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, a.f.company.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, a.item.saveKey))
    ).length,
    0
  );
  const b = await setup(),
    database = db(),
    originalBatch = database.batch;
  let cancelled = false;
  database.batch = async function (statements: any[]) {
    if (
      !cancelled &&
      statements.some((statement) =>
        statement.toSQL?.().sql.includes('insert into "hr_payroll"')
      )
    ) {
      cancelled = true;
      await cancelStagedPayrollBatch(b.f.admin, {
        id: b.batch.id,
        version: 1,
        reason: 'Concurrent cancellation',
        idempotencyKey: randomUUID(),
      });
    }
    return originalBatch.call(this, statements);
  };
  try {
    await assert.rejects(
      saveStagedPayrollBatchItem(b.f.admin, b.batch.id, b.item.id)
    );
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(cancelled, true);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, b.f.company.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, b.item.saveKey))
    ).length,
    0
  );
});
test('corrupt batch receipt is isolated while a different item can be saved', async () => {
  const f = await fixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.other.id,
    employerName: 'Synthetic employer',
    startOn: '2030-01-01',
    endOn: '2030-12-31',
    status: 'ended',
  });
  await f.coreCommand(f.admin, 'assignment.save', {
    personId: f.other.id,
    siteId: f.site.id,
    startOn: '2030-01-01',
    endOn: '2030-12-31',
  });
  const policy = (await oldCommand(f.admin, 'policy.save', {
    personId: f.other.id,
    definition: monthlyPayrollPolicy(),
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await oldCommand(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const firstIntent = { ...intent(f), employeeNote: '', managementNote: '' };
  const secondIntent = { ...firstIntent, personId: f.other.id };
  const first = await preview(f, firstIntent),
    second = await preview(f, secondIntent);
  assert.equal(first.status, 'ready');
  assert.equal(second.status, 'ready');
  const {
    createStagedPayrollBatch,
    saveStagedPayrollBatchItem,
    previewStagedPayrollBatchItem,
    getStagedPayrollBatch,
    cancelStagedPayrollBatch,
  } = await import('../src/modules/hr/payroll-windows/batch-staged');
  const batch = await createStagedPayrollBatch(f.admin, {
    window: firstIntent.window,
    confirmedMonthEnd: true,
    items: [first, second].map((value) => ({
      personId: value.personId,
      sourceFingerprint: value.sourceFingerprint,
      intentFingerprint: value.intentFingerprint,
      acknowledgePending: false,
    })),
    idempotencyKey: randomUUID(),
  });
  const initial = await getStagedPayrollBatch(f.admin, batch.id);
  assert.equal(initial.items.length, 2);
  const firstItem = initial.items.find(
    (item) => item.personId === f.person.id
  )!;
  const secondItem = initial.items.find(
    (item) => item.personId === f.other.id
  )!;
  assert.ok(firstItem && secondItem);
  const saved = await saveStagedPayrollBatchItem(
    f.admin,
    batch.id,
    firstItem.id
  );
  const { hrPayrollBatchItem } = await import('../src/config/db/schema');
  const [storedItem] = await db()
    .select()
    .from(hrPayrollBatchItem)
    .where(eq(hrPayrollBatchItem.id, firstItem.id));
  const [originalReceipt] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(eq(hrOperationReceipt.requestKey, storedItem.saveKey));
  for (const corrupt of [
    JSON.stringify({ ...saved, payrollId: null }),
    'false',
    'null',
    '[]',
    '{',
  ]) {
    await db()
      .update(hrOperationReceipt)
      .set({ resultJson: corrupt })
      .where(eq(hrOperationReceipt.id, originalReceipt.id));
    await assert.rejects(getStagedPayrollBatch(f.admin, batch.id));
    const isolated = await getStagedPayrollBatch(f.admin, batch.id, {
      isolateReceiptIssues: true,
    });
    assert.equal(
      isolated.items.find((item) => item.id === firstItem.id)?.state,
      'needs_review'
    );
    assert.equal(
      isolated.items.find((item) => item.id === firstItem.id)?.payrollId,
      null
    );
    assert.equal(
      isolated.items.find((item) => item.id === secondItem.id)?.state,
      'pending'
    );
    await assert.rejects(
      previewStagedPayrollBatchItem(f.admin, {
        batchId: batch.id,
        itemId: firstItem.id,
      })
    );
    await assert.rejects(
      saveStagedPayrollBatchItem(f.admin, batch.id, firstItem.id)
    );
    await assert.rejects(
      getStagedPayrollBatch(f.contexts.worker!, batch.id, {
        isolateReceiptIssues: true,
      })
    );
  }
  const previewResult = await previewStagedPayrollBatchItem(f.admin, {
    batchId: batch.id,
    itemId: secondItem.id,
  });
  assert.equal(previewResult.status, 'ready');
  const secondSaved = await saveStagedPayrollBatchItem(
    f.admin,
    batch.id,
    secondItem.id
  );
  assert.notEqual(secondSaved.id, saved.id);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, f.company.id))
    ).length,
    2
  );
  const isolated = await getStagedPayrollBatch(f.admin, batch.id, {
    isolateReceiptIssues: true,
  });
  assert.equal(
    isolated.items.find((item) => item.id === secondItem.id)?.state,
    'created'
  );
  await db()
    .update(hrOperationReceipt)
    .set({ resultJson: originalReceipt.resultJson })
    .where(eq(hrOperationReceipt.id, originalReceipt.id));
  assert.ok(
    (await getStagedPayrollBatch(f.admin, batch.id)).items.every(
      (item) => item.state === 'created'
    )
  );
});
test('multi-person staged batch preserves a saved draft when another item changes and the batch is cancelled', async () => {
  const f = await fixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.other.id,
    employerName: 'Synthetic employer',
    startOn: '2030-01-01',
    endOn: '2030-12-31',
    status: 'ended',
  });
  await f.coreCommand(f.admin, 'assignment.save', {
    personId: f.other.id,
    siteId: f.site.id,
    startOn: '2030-01-01',
    endOn: '2030-12-31',
  });
  const policy = (await oldCommand(f.admin, 'policy.save', {
    personId: f.other.id,
    definition: monthlyPayrollPolicy(),
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await oldCommand(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const firstIntent = { ...intent(f), employeeNote: '', managementNote: '' };
  const secondIntent = { ...firstIntent, personId: f.other.id };
  const first = await preview(f, firstIntent),
    second = await preview(f, secondIntent);
  assert.equal(first.status, 'ready');
  assert.equal(second.status, 'ready');
  const {
    createStagedPayrollBatch,
    saveStagedPayrollBatchItem,
    previewStagedPayrollBatchItem,
    getStagedPayrollBatch,
    cancelStagedPayrollBatch,
  } = await import('../src/modules/hr/payroll-windows/batch-staged');
  const batch = await createStagedPayrollBatch(f.admin, {
    window: firstIntent.window,
    confirmedMonthEnd: true,
    items: [first, second].map((value) => ({
      personId: value.personId,
      sourceFingerprint: value.sourceFingerprint,
      intentFingerprint: value.intentFingerprint,
      acknowledgePending: false,
    })),
    idempotencyKey: randomUUID(),
  });
  const initial = await getStagedPayrollBatch(f.admin, batch.id);
  assert.equal(initial.items.length, 2);
  const firstItem = initial.items.find(
    (item) => item.personId === f.person.id
  )!;
  const secondItem = initial.items.find(
    (item) => item.personId === f.other.id
  )!;
  assert.ok(firstItem && secondItem);
  const saved = await saveStagedPayrollBatchItem(
    f.admin,
    batch.id,
    firstItem.id
  );
  await f.operationsCommand(f.admin, 'time.save', {
    personId: f.other.id,
    siteId: f.site.id,
    date: '2030-03-03',
    normalMinutes: 60,
    otMinutes: 0,
    breakMinutes: 0,
    startTime: '09:00',
    endTime: '10:00',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    previewStagedPayrollBatchItem(f.admin, {
      batchId: batch.id,
      itemId: secondItem.id,
    }),
    /changed/i
  );
  await assert.rejects(
    saveStagedPayrollBatchItem(f.admin, batch.id, secondItem.id),
    /changed/i
  );
  const partial = await getStagedPayrollBatch(f.admin, batch.id);
  assert.equal(
    partial.items.find((item) => item.id === firstItem.id)?.state,
    'created'
  );
  assert.equal(
    partial.items.find((item) => item.id === secondItem.id)?.state,
    'pending'
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, f.company.id))
    ).length,
    1
  );
  await cancelStagedPayrollBatch(f.admin, {
    id: batch.id,
    version: 1,
    reason: 'Second item needs review',
    idempotencyKey: randomUUID(),
  });
  const cancelled = await getStagedPayrollBatch(f.admin, batch.id);
  assert.equal(
    cancelled.items.find((item) => item.id === firstItem.id)?.state,
    'created'
  );
  assert.equal(
    cancelled.items.find((item) => item.id === secondItem.id)?.state,
    'cancelled'
  );
  assert.deepEqual(
    await saveStagedPayrollBatchItem(f.admin, batch.id, firstItem.id),
    saved
  );
  await assert.rejects(
    saveStagedPayrollBatchItem(f.admin, batch.id, secondItem.id),
    /cancelled/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, f.company.id))
    ).length,
    1
  );
});
test('multi-person read-only previews use the real route and preserve independent conflicts', async () => {
  const f = await fixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.other.id,
    employerName: 'Synthetic employer',
    startOn: '2030-01-01',
    endOn: '2030-12-31',
    status: 'ended',
  });
  const policy = (await oldCommand(f.admin, 'policy.save', {
    personId: f.other.id,
    definition: monthlyPayrollPolicy(),
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await oldCommand(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  await f.coreCommand(f.admin, 'assignment.save', {
    personId: f.other.id,
    siteId: f.site.id,
    startOn: '2030-01-01',
    endOn: '2030-12-31',
  });
  await f.operationsCommand(f.admin, 'time.save', {
    personId: f.other.id,
    siteId: f.site.id,
    date: '2030-03-03',
    normalMinutes: 60,
    otMinutes: 0,
    breakMinutes: 0,
    startTime: '09:00',
    endTime: '10:00',
    idempotencyKey: randomUUID(),
  });
  await draft(f);
  const { session } = await import('../src/config/db/schema');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const { getAuth } = await import('../src/core/auth');
  const { GET, POST } = await import('../src/routes/api/hr/payroll-windows');
  const { ApiError } = await import('../src/lib/api-client');
  const { runBatchPreviews } =
    await import('../src/blocks/hr/payroll-settlement/batch-preview');
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
  const cookie = `${name}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const rows: any[] = [];
  await runBatchPreviews(
    [
      { personId: f.person.id, name: 'First' },
      { personId: f.other.id, name: 'Second' },
    ],
    intent(f).window,
    async (input) => {
      const response = await POST({
        request: new Request('http://localhost:3000/api/hr/payroll-windows', {
          method: 'POST',
          headers: {
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
            cookie,
          },
          body: JSON.stringify({
            companyId: f.company.id,
            action: 'preview',
            data: { intent: input },
          }),
        }),
      });
      const body = (await response.json()) as any;
      if (!response.ok || body.code !== 0)
        throw new ApiError(
          body.code,
          body.message,
          undefined,
          response.status,
          undefined,
          true
        );
      return body.data as PayrollWindowsPreview;
    },
    async () => {
      const query = new URLSearchParams({
        companyId: f.company.id,
        view: 'configuration',
      });
      const response = await GET({
        request: new Request(
          `http://localhost:3000/api/hr/payroll-windows?${query}`,
          { headers: { cookie } }
        ),
      });
      const body = (await response.json()) as any;
      return response.ok && body.data.canCreate && body.data.canReadManagement;
    },
    new AbortController().signal,
    (row) => rows.push(row)
  );
  assert.deepEqual(
    rows.map((row) => row.state),
    ['needs_review', 'checked']
  );
  assert.equal(rows[1].value.personId, f.other.id);
  assert.equal(rows[1].value.unapprovedTime.draft, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayroll)
        .where(eq(hrPayroll.companyId, f.company.id))
    ).length,
    1
  );
});
async function approve(f: Fixture, id: string, ctx = f.contexts.finance!) {
  const d = await detail(f, id);
  assert.equal(d.sourceCurrent, true);
  return command(ctx, 'approve', {
    id,
    version: d.version,
    calculationId: d.calculationId,
    expectedSourceFingerprint: d.sourceFingerprint,
    reason: 'Independent synthetic review',
    idempotencyKey: randomUUID(),
  }) as Promise<PayrollSettlementMutationResult>;
}
async function publish(f: Fixture, id: string) {
  const d = await detail(f, id);
  return command(f.admin, 'publication.publish', {
    id,
    version: d.version,
    calculationId: d.calculationId,
    expectedLatestPublicationId: d.publication?.id ?? null,
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  }) as Promise<PayrollSettlementMutationResult>;
}

/** Interleave after an actual read; unwrap instrumented statements for D1 batch. */
async function afterWindowRead<T>(
  run: () => Promise<T>,
  change: () => Promise<void>,
  pattern = /\bfrom\s+"?hr_payroll_window"?(?:\s|$)/i,
  before = false
) {
  const client = db().$client as any;
  let triggered = false;
  const fire = async () => {
    if (!triggered) {
      triggered = true;
      await change();
    }
  };
  const matches = (sql: string) => pattern.test(sql);
  if (d1) {
    const prepare = client.prepare,
      batch = client.batch,
      meta = new WeakMap<object, { raw: any; sql: string }>();
    const wrap = (raw: any, sql: string): any => {
      const proxy = new Proxy(raw, {
        get(target, property) {
          if (property === 'bind')
            return (...args: any[]) => wrap(target.bind(...args), sql);
          if (property === 'all' || property === 'raw')
            return async (...args: any[]) => {
              if (before && matches(sql)) await fire();
              const result = await target[property](...args);
              if (!before && matches(sql)) await fire();
              return result;
            };
          const v = target[property];
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
      meta.set(proxy, { raw, sql });
      return proxy;
    };
    client.prepare = function (sql: string) {
      return wrap(prepare.call(client, sql), sql);
    };
    client.batch = async function (statements: any[]) {
      const entries = statements.map((s) => meta.get(s));
      if (before && entries.some((e) => e && matches(e.sql))) await fire();
      const result = await batch.call(
        client,
        statements.map((s, i) => entries[i]?.raw ?? s)
      );
      if (!before && entries.some((e) => e && matches(e.sql))) await fire();
      return result;
    };
    try {
      return await run();
    } finally {
      client.prepare = prepare;
      client.batch = batch;
    }
  }
  const execute = client.execute,
    batch = client.batch;
  client.execute = async function (query: any) {
    const sql = typeof query === 'string' ? query : query.sql;
    if (before && typeof sql === 'string' && matches(sql)) await fire();
    const result = await execute.call(client, query);
    if (!before && typeof sql === 'string' && matches(sql)) await fire();
    return result;
  };
  client.batch = async function (queries: any[], ...args: any[]) {
    if (
      before &&
      queries.some((q) => matches(typeof q === 'string' ? q : (q.sql ?? '')))
    )
      await fire();
    const result = await batch.call(client, queries, ...args);
    if (
      !before &&
      queries.some((q) => matches(typeof q === 'string' ? q : (q.sql ?? '')))
    )
      await fire();
    return result;
  };
  try {
    return await run();
  } finally {
    client.execute = execute;
    client.batch = batch;
  }
}
async function beforeFinalPublicationRead<T>(
  run: () => Promise<T>,
  change: () => Promise<void>
) {
  const client = db().$client as any;
  let triggered = false,
    reads = 0;
  const match = (sql: string) =>
    sql.toLowerCase().startsWith('select') &&
    sql.includes('json_each') &&
    sql.includes('hr_payroll_publication') &&
    sql.includes('hr_payroll_adjustment_publication');
  const fire = async () => {
    reads++;
    if (!triggered && reads === 2) {
      triggered = true;
      await change();
    }
  };
  if (d1) {
    const prepare = client.prepare;
    client.prepare = function (sql: string) {
      const statement = prepare.call(client, sql);
      if (!match(sql)) return statement;
      const wrap = (target: any): any =>
        new Proxy(target, {
          get(o, p) {
            if (p === 'bind') return (...args: any[]) => wrap(o.bind(...args));
            if (p === 'all' || p === 'raw')
              return async (...args: any[]) => {
                await fire();
                return o[p](...args);
              };
            const v = o[p];
            return typeof v === 'function' ? v.bind(o) : v;
          },
        });
      return wrap(statement);
    };
    try {
      return await run();
    } finally {
      client.prepare = prepare;
      assert.equal(triggered, true, 'final publication race must execute');
    }
  }
  const execute = client.execute;
  client.execute = async function (query: any) {
    const sql = typeof query === 'string' ? query : query.sql;
    if (typeof sql === 'string' && match(sql)) await fire();
    return execute.call(client, query);
  };
  try {
    return await run();
  } finally {
    client.execute = execute;
    assert.equal(triggered, true, 'final publication race must execute');
  }
}

test('leave policy, employee request and independent approval flow into frozen payslip balance', async () => {
  const {
    leaveManagementCommand: configure,
    balances,
    preview: leavePreview,
  } = await import('../src/modules/hr/leave-management');
  const { leaveCommand } = await import('../src/modules/hr/leave');
  const { readEmployeePrintablePayslip, renderEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const f = await fixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic current employer',
    startOn: '2031-01-01',
    status: 'active',
  });
  const workflow = await configure(f.admin, 'workflow.save', {
    definition: {
      name: 'Synthetic one-stage approval',
      routes: [
        {
          name: 'Default',
          leaveTypes: [],
          steps: [
            {
              name: 'HR review',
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
    ...workflow,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const policyDefinition = {
    code: 'ANNUAL',
    name: 'Synthetic annual leave',
    nameTranslations: { zh: '合成年假', bn: 'পরীক্ষামূলক বার্ষিক ছুটি' },
    leaveType: 'annual',
    dailyMinutes: 480,
    dayStartTime: '09:00',
    workWeek: [1, 2, 3, 4, 5],
    entitlementMode: 'manual',
    annualGrantMinutes: 0,
    monthlyAccrualMinutes: 0,
    allowNegative: false,
    allowedUnits: ['day', 'half_day', 'hours'],
  };
  const policy = await configure(f.admin, 'policy.save', {
    definition: policyDefinition,
    idempotencyKey: randomUUID(),
  });
  await configure(f.admin, 'policy.publish', {
    ...policy,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await configure(f.admin, 'entitlement.adjust', {
    personId: f.person.id,
    policyId: policy.id,
    year: 2030,
    version: 0,
    minutes: 1440,
    reason: 'Synthetic grant',
    idempotencyKey: randomUUID(),
  });
  const leaveInput = {
    leaveType: 'annual',
    policyId: policy.id,
    startOn: '2030-03-04',
    endOn: '2030-03-04',
    unit: 'day',
  };
  const p = await leavePreview(f.contexts.worker!, leaveInput);
  assert.equal(p.canSubmit, true, JSON.stringify(p.blockers));
  const request = await leaveCommand(f.contexts.worker!, 'submit', {
    ...leaveInput,
    reason: 'Synthetic request',
    idempotencyKey: randomUUID(),
  });
  const pending = (
    await balances(f.contexts.worker!, { year: 2030 })
  ).items.find((x) => x.policyId === policy.id)!;
  assert.equal(pending.reservedMinutes, 480);
  await assert.rejects(
    leaveCommand(f.contexts.worker!, 'review', {
      id: request.id,
      version: 1,
      decision: 'approved',
      reason: 'Self approval',
    })
  );
  await leaveCommand(f.contexts.hr!, 'review', {
    id: request.id,
    version: 1,
    decision: 'approved',
    reason: 'Independent synthetic approval',
  });
  const approved = (
    await balances(f.contexts.worker!, { year: 2030 })
  ).items.find((x) => x.policyId === policy.id)!;
  assert.equal(approved.reservedMinutes, 0);
  assert.equal(approved.usedMinutes, 480);
  assert.equal(approved.availableMinutes, 960);
  const salary = await draft(f);
  await approve(f, salary.id);
  await publish(f, salary.id);
  const print = await readEmployeePrintablePayslip(
    f.contexts.worker!,
    salary.id
  );
  const frozen = print.detail.leaveSnapshot.balances.find(
    (x) => x.policyName === 'Synthetic annual leave'
  );
  assert.equal(frozen?.availableTicks, approved.availableMinutes);
  assert.deepEqual(
    frozen?.policyNameTranslations,
    policyDefinition.nameTranslations
  );
  assert.match(
    renderEmployeePrintablePayslip(print, 'zh', ''),
    /Synthetic annual leave \/ 合成年假/
  );
  assert.match(
    renderEmployeePrintablePayslip(print, 'bn', ''),
    /Synthetic annual leave \/ পরীক্ষামূলক বার্ষিক ছুটি/
  );
  assert.match(
    renderEmployeePrintablePayslip(print, 'zh', ''),
    /960 Minutes \/ 分钟/
  );
  await configure(f.admin, 'entitlement.adjust', {
    personId: f.person.id,
    policyId: policy.id,
    year: 2030,
    version: approved.version,
    minutes: 240,
    reason: 'Synthetic later adjustment',
    idempotencyKey: randomUUID(),
  });
  const current = (
    await balances(f.contexts.worker!, { year: 2030 })
  ).items.find((x) => x.policyId === policy.id)!;
  assert.equal(current.availableMinutes, 1200);
  const revision = await configure(f.admin, 'policy.save', {
    id: policy.id,
    version: 2,
    definition: {
      ...policyDefinition,
      nameTranslations: { zh: '新的年假名称' },
    },
    idempotencyKey: randomUUID(),
  });
  await configure(f.admin, 'policy.publish', {
    id: revision.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const after = await readEmployeePrintablePayslip(
    f.contexts.worker!,
    salary.id
  );
  assert.deepEqual(after.detail.leaveSnapshot, print.detail.leaveSnapshot);
  assert.doesNotMatch(
    renderEmployeePrintablePayslip(after, 'zh', ''),
    /新的年假名称/
  );
  const foreign = await fixture();
  await assert.rejects(
    readEmployeePrintablePayslip(foreign.contexts.worker!, salary.id)
  );
});

test('published payslip shows only frozen posted leave balance, even after ledger changes', async () => {
  const { hrLeaveBalance } =
    await import('../src/config/db/hr-leave-management-schema');
  const { readEmployeePrintablePayslip, renderEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const f = await fixture();
  const balanceId = randomUUID();
  await db().insert(hrLeaveBalance).values({
    id: balanceId,
    companyId: f.company.id,
    personId: f.person.id,
    policyKey: 'Synthetic annual leave',
    year: 2030,
    grantedMinutes: 480,
    accruedMinutes: 120,
    adjustedMinutes: -30,
    reservedMinutes: 20,
    usedMinutes: 50,
    updatedAt: Date.now(),
  });
  const row = await draft(f);
  await approve(f, row.id);
  await publish(f, row.id);
  const employee = await readEmployeePrintablePayslip(
    f.contexts.worker!,
    row.id
  );
  const ownDetail = await detail(f, row.id, f.contexts.worker!, 'mine');
  const frozen = employee.detail.leaveSnapshot.balances.find(
    (b) => b.policyKey === 'Synthetic annual leave'
  );
  assert.ok(frozen);
  assert.equal(frozen.availableTicks, 500);
  assert.equal(
    ownDetail.leaveSnapshot?.balances.find(
      (b) => b.policyKey === frozen.policyKey
    )?.availableTicks,
    frozen.availableTicks
  );
  const html = renderEmployeePrintablePayslip(employee, 'zh', '');
  assert.match(html, /Leave balance at payroll approval \/ 工资批准时假额/);
  assert.match(html, /Available posted balance \/ 已入账可用额度/);
  assert.match(html, /Synthetic annual leave/);
  assert.match(html, /500 Minutes \/ 分钟/);
  await db()
    .update(hrLeaveBalance)
    .set({ grantedMinutes: 960, version: 2 })
    .where(eq(hrLeaveBalance.id, balanceId));
  const after = await readEmployeePrintablePayslip(f.contexts.worker!, row.id);
  assert.deepEqual(after.detail.leaveSnapshot, employee.detail.leaveSnapshot);
  assert.match(
    renderEmployeePrintablePayslip(after, 'zh', ''),
    /500 Minutes \/ 分钟/
  );
  const withClosed = {
    ...employee,
    detail: {
      ...employee.detail,
      leaveSnapshot: {
        ...employee.detail.leaveSnapshot,
        balances: [
          ...employee.detail.leaveSnapshot.balances,
          {
            ...frozen,
            policyName: 'Closed historical balance',
            includedInAvailable: false,
          },
        ],
      },
    },
  };
  assert.doesNotMatch(
    renderEmployeePrintablePayslip(withClosed, 'zh', ''),
    /Closed historical balance/
  );
  const unsafe = {
    ...employee,
    detail: {
      ...employee.detail,
      leaveSnapshot: {
        ...employee.detail.leaveSnapshot,
        balances: [{ ...frozen, policyName: '<script>bad</script>' }],
      },
    },
  };
  const safeHtml = renderEmployeePrintablePayslip(unsafe, 'zh', '');
  assert.doesNotMatch(safeHtml, /<script>bad/);
  assert.match(safeHtml, /&lt;script&gt;bad/);
  const noYear = {
    ...employee,
    detail: {
      ...employee.detail,
      leaveSnapshot: {
        ...employee.detail.leaveSnapshot,
        balances: [{ ...frozen, year: undefined }],
      },
    },
  };
  const oldHtml = renderEmployeePrintablePayslip(noYear, 'en', '');
  assert.match(oldHtml, /Synthetic annual leave/);
  assert.doesNotMatch(oldHtml, /Year undefined/);
  const [stored] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, row.id));
  const oldSnapshot = JSON.parse(stored.snapshotJson!);
  delete oldSnapshot.leaveSnapshot.balances[0].year;
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: JSON.stringify(oldSnapshot) })
    .where(eq(hrPayroll.id, row.id));
  const oldPrintable = await readEmployeePrintablePayslip(
    f.contexts.worker!,
    row.id
  );
  assert.equal(oldPrintable.detail.leaveSnapshot.balances[0]?.year, undefined);
  assert.match(
    renderEmployeePrintablePayslip(oldPrintable, 'en', ''),
    /Synthetic annual leave/
  );
  const { hrDictionary } = await import('../src/server/hr/localized-text');
  for (const locale of [
    'en',
    'zh',
    'bn',
    'ms',
    'th',
    'hi',
    'my',
    'ta',
  ] as const) {
    const localized = renderEmployeePrintablePayslip(employee, locale, '');
    assert.ok(
      localized.includes(
        hrDictionary(locale)['hr.payrollSettlement.leaveSnapshot']
      )
    );
    assert.ok(
      localized.includes(hrDictionary(locale)['hr.payrollSettlement.available'])
    );
  }
});

test('new employee registration determines bilingual published payslip with an individual override', async () => {
  const f = await fixture(300000, {
    nationality: 'இந்தியா',
    homeRegion: 'தமிழ்நாடு',
  });
  const { hrPerson } = await import('../src/config/db/hr-core-schema');
  const [registered] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, f.person.id));
  assert.equal(registered.nationality, 'இந்தியா');
  assert.equal(registered.homeRegion, 'தமிழ்நாடு');
  assert.equal(registered.payslipLocale, 'auto');
  const row = await draft(f);
  await approve(f, row.id);
  await publish(f, row.id);
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { handlePayslipGet } = await import('../src/server/hr/payslip-http');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.contexts.worker!.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const url = `http://localhost:3000/api/hr/payslip?${new URLSearchParams({ companyId: f.company.id, id: row.id, scope: 'mine' })}`;
  const print = () =>
    handlePayslipGet(new Request(url, { headers: { cookie } }), '');
  const regional = await print();
  assert.equal(regional.status, 200);
  assert.equal(regional.headers.get('content-language'), 'en, ta');
  assert.match(await regional.text(), /Payslip \/ ஊதிய விவரம்/);
  await f.coreCommand(f.admin, 'person.save', {
    id: registered.id,
    version: registered.version,
    payslipLocale: 'hi',
  });
  const override = await print();
  assert.equal(override.status, 200);
  assert.equal(override.headers.get('content-language'), 'en, hi');
  assert.match(await override.text(), /Payslip/);
});

for (const printScope of ['mine', 'published-management'] as const) {
  test(`${printScope} payslip HTTP rejects a session revoked before the final snapshot check`, async () => {
    const f = await fixture();
    const row = await draft(f);
    await approve(f, row.id);
    await publish(f, row.id);
    const actor =
      printScope === 'mine' ? f.contexts.worker! : f.contexts.finance!;
    const { session } = await import('../src/config/db/schema');
    const { getAuth } = await import('../src/core/auth');
    const { handlePayslipGet } = await import('../src/server/hr/payslip-http');
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: actor.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
    const url = `http://localhost:3000/api/hr/payslip?${new URLSearchParams({ companyId: f.company.id, id: row.id, scope: printScope })}`;
    const client = db().$client as any;
    let triggered = false;
    const revoke = async () => {
      if (triggered) return;
      triggered = true;
      await db().delete(session).where(eq(session.id, token));
    };
    const match = (query: string) =>
      query.includes('p.payslip_locale') &&
      query.includes('hr_payroll_publication');
    let response: Response;
    if (d1) {
      const original = client.prepare;
      client.prepare = function (query: string) {
        const statement = original.call(client, query);
        if (!match(query)) return statement;
        const wrap = (target: any): any =>
          new Proxy(target, {
            get(object, property) {
              if (property === 'bind')
                return (...args: any[]) => wrap(object.bind(...args));
              if (property === 'all' || property === 'raw')
                return async (...args: any[]) => {
                  await revoke();
                  return object[property](...args);
                };
              const value = object[property];
              return typeof value === 'function' ? value.bind(object) : value;
            },
          });
        return wrap(statement);
      };
      try {
        response = await handlePayslipGet(
          new Request(url, { headers: { cookie } }),
          ''
        );
      } finally {
        client.prepare = original;
      }
    } else {
      const original = client.execute;
      client.execute = async function (query: any) {
        const text = typeof query === 'string' ? query : query.sql;
        if (typeof text === 'string' && match(text)) await revoke();
        return original.call(client, query);
      };
      try {
        response = await handlePayslipGet(
          new Request(url, { headers: { cookie } }),
          ''
        );
      } finally {
        client.execute = original;
      }
    }
    assert.equal(triggered, true);
    assert.notEqual(response.status, 200);
    assert.doesNotMatch(await response.text(), /Payslip|工资条|சம்பள/);
  });
}

test('employee printable payslip requires current publication and excludes management data', async () => {
  const { readEmployeePrintablePayslip, renderEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const f = await fixture(),
    other = await fixture();
  const row = await draft(f);
  assert.notEqual(
    (await detail(f, row.id)).canPrintPublishedPayslipAsManager,
    true
  );
  await assert.rejects(() =>
    readEmployeePrintablePayslip(f.contexts.worker!, row.id)
  );
  await approve(f, row.id);
  await assert.rejects(() =>
    readEmployeePrintablePayslip(f.contexts.worker!, row.id)
  );
  await publish(f, row.id);
  // The management statement reader is legacy-only. A published window must
  // not be silently passed through the legacy financial projection.
  const { readPayrollStatementInput } =
    await import('../src/server/hr/payslip-read');
  await assert.rejects(
    readPayrollStatementInput(f.admin, row.id),
    (error: any) => error.reasonCode === 'payroll_upgrade_required'
  );
  let configuredPerson = await f.coreCommand(f.admin, 'person.save', {
    id: f.person.id,
    version: f.person.version,
    nationality: 'Bangladesh',
    payslipLocale: 'zh',
  });
  await assert.rejects(
    f.coreCommand(f.contexts.worker!, 'person.save', {
      id: f.person.id,
      version: configuredPerson.version,
      payslipLocale: 'ta',
    })
  );
  await assert.rejects(
    f.coreCommand(other.admin, 'person.save', {
      id: f.person.id,
      version: configuredPerson.version,
      payslipLocale: 'ta',
    })
  );
  await assert.rejects(
    f.coreCommand(f.admin, 'person.save', {
      id: f.person.id,
      version: configuredPerson.version,
      payslipLocale: 'invalid',
    })
  );
  await assert.rejects(() =>
    readEmployeePrintablePayslip(other.contexts.worker!, row.id)
  );
  await assert.rejects(() =>
    readEmployeePrintablePayslip(f.contexts.other!, row.id)
  );
  const result = await readEmployeePrintablePayslip(f.contexts.worker!, row.id);
  assert.equal(
    (await detail(f, row.id)).canPrintPublishedPayslipAsManager,
    true
  );
  assert.equal(result.payslipLocale, 'zh');
  assert.ok(result.lines.length > 0);
  assert.ok(result.lines.every((line) => !('managementReason' in line)));
  const html = renderEmployeePrintablePayslip(result, 'zh', '');
  assert.match(html, /工资条/);
  assert.match(html, /Payslip \/ 工资条/);
  assert.match(html, /Gross earnings \/ 收入合计/);
  assert.match(html, /Monthly salary \/ 固定月薪/);
  assert.doesNotMatch(html, /Synthetic private note/);
  assert.match(html, /历史版本/);
  assert.match(html, /数量:/);
  assert.match(html, /费率:/);
  const calculated = result.lines.find((line) => line.kind === 'calculated');
  assert.ok(calculated && calculated.kind === 'calculated');
  const fractionHtml = renderEmployeePrintablePayslip(
    {
      ...result,
      lines: [
        {
          ...calculated,
          quantity: { numerator: '1', denominator: '3' },
          rate: { ...calculated.rate, per: { numerator: 2, denominator: 1 } },
        },
      ],
    },
    'zh',
    ''
  );
  assert.match(fractionHtml, /数量: 1\/3/);
  assert.match(fractionHtml, /\/ 2 /);
  const { handlePayslipGet } = await import('../src/server/hr/payslip-http');
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  if (d1) {
    try {
      await db().run(sql`select 1`);
    } catch (error) {
      let cause: any = error,
        reset = false;
      for (let i = 0; cause && i < 8; i++, cause = cause.cause)
        if (cause.code === 'ECONNRESET') reset = true;
      if (!reset) throw error;
      console.log('Local D1 preflight connection reset; retrying read only.');
      await db().run(sql`select 1`);
    }
  }
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.contexts.worker!.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const url = `http://localhost:3000/api/hr/payslip?${new URLSearchParams({ companyId: f.admin.companyId, id: row.id, scope: 'mine' })}`;
  const http = await handlePayslipGet(
    new Request(url, { headers: { cookie, 'x-hr-locale': 'zh' } }),
    ''
  );
  assert.equal(http.status, 200);
  assert.equal(http.headers.get('cache-control'), 'private, no-store');
  assert.equal(http.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(await http.text(), html);
  async function signedCookie(userId: string) {
    const value = randomUUID();
    await db()
      .insert(session)
      .values({
        id: value,
        token: value,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    return `${cookieName}=${encodeURIComponent(`${value}.${createHmac('sha256', process.env.AUTH_SECRET!).update(value).digest('base64')}`)}`;
  }
  const managerCookie = await signedCookie(f.admin.userId);
  const financeCookie = await signedCookie(f.contexts.finance!.userId);
  const foreignCookie = await signedCookie(other.admin.userId);
  const managerUrl = `http://localhost:3000/api/hr/payslip?${new URLSearchParams({ companyId: f.company.id, id: row.id, scope: 'published-management' })}`;
  const managed = await handlePayslipGet(
    new Request(managerUrl, { headers: { cookie: managerCookie } }),
    ''
  );
  assert.equal(managed.status, 200);
  assert.equal(managed.headers.get('content-language'), 'en, zh');
  assert.equal(await managed.text(), html);
  const financialManager = await handlePayslipGet(
    new Request(managerUrl, { headers: { cookie: financeCookie } }),
    ''
  );
  assert.equal(financialManager.status, 200);
  assert.equal(await financialManager.text(), html);
  assert.equal(
    (
      await handlePayslipGet(
        new Request(managerUrl, { headers: { cookie } }),
        ''
      )
    ).status,
    403
  );
  assert.notEqual(
    (
      await handlePayslipGet(
        new Request(managerUrl, { headers: { cookie: foreignCookie } }),
        ''
      )
    ).status,
    200
  );
  configuredPerson = await f.coreCommand(f.admin, 'person.save', {
    id: f.person.id,
    version: configuredPerson.version,
    payslipLocale: 'auto',
  });
  const auto = await handlePayslipGet(
    new Request(url, { headers: { cookie, 'x-hr-locale': 'zh' } }),
    ''
  );
  assert.equal(auto.headers.get('content-language'), 'en, bn');
  assert.match(await auto.text(), /Payslip \/ বেতন বিবরণী/);
  for (const [nationality, language] of [
    ['বাংলাদেশ', 'bn'],
    ['မြန်မာနိုင်ငံ', 'my'],
  ]) {
    configuredPerson = await f.coreCommand(f.admin, 'person.save', {
      id: f.person.id,
      version: configuredPerson.version,
      nationality,
      payslipLocale: 'auto',
    });
    const native = await handlePayslipGet(
      new Request(url, { headers: { cookie } }),
      ''
    );
    assert.equal(native.status, 200);
    assert.equal(native.headers.get('content-language'), `en, ${language}`);
    assert.match(await native.text(), /Payslip/);
  }
  configuredPerson = await f.coreCommand(f.admin, 'person.save', {
    id: f.person.id,
    version: configuredPerson.version,
    nationality: 'India',
    homeRegion: 'Tamil Nadu',
    payslipLocale: 'auto',
  });
  const regional = await handlePayslipGet(
    new Request(url, { headers: { cookie } }),
    ''
  );
  assert.equal(regional.headers.get('content-language'), 'en, ta');
  assert.match(await regional.text(), /Payslip \/ ஊதிய விவரம்/);
  const regionalManager = await handlePayslipGet(
    new Request(managerUrl, { headers: { cookie: managerCookie } }),
    ''
  );
  assert.equal(regionalManager.headers.get('content-language'), 'en, ta');
  for (const nationality of ['constructor', '__proto__']) {
    configuredPerson = await f.coreCommand(f.admin, 'person.save', {
      id: f.person.id,
      version: configuredPerson.version,
      nationality,
      payslipLocale: 'auto',
    });
    const unknown = await handlePayslipGet(
      new Request(url, { headers: { cookie } }),
      ''
    );
    assert.equal(unknown.status, 200);
    assert.equal(unknown.headers.get('content-language'), 'en');
    assert.match(await unknown.text(), /Payslip/);
  }
  configuredPerson = await f.coreCommand(f.admin, 'person.save', {
    id: f.person.id,
    version: configuredPerson.version,
    nationality: 'India',
    payslipLocale: 'ta',
  });
  const override = await handlePayslipGet(
    new Request(url, { headers: { cookie } }),
    ''
  );
  assert.equal(override.headers.get('content-language'), 'en, ta');
  assert.match(await override.text(), /Payslip \/ ஊதிய விவரம்/);
  configuredPerson = await f.coreCommand(f.admin, 'person.save', {
    id: f.person.id,
    version: configuredPerson.version,
    payslipLocale: 'en',
  });
  const english = await handlePayslipGet(
    new Request(url, { headers: { cookie, 'x-hr-locale': 'zh' } }),
    ''
  );
  assert.equal(english.headers.get('content-language'), 'en');
  const englishHtml = await english.text();
  assert.match(englishHtml, /<h1>Payslip<\/h1>/);
  assert.doesNotMatch(englishHtml, /工资条/);
  assert.notEqual((await handlePayslipGet(new Request(url), '')).status, 200);
  const malicious = {
    ...result,
    lines: result.lines.map((line) => ({
      ...line,
      label: '<script>alert(1)</script>',
    })),
  };
  assert.doesNotMatch(
    renderEmployeePrintablePayslip(malicious, 'en', ''),
    /<script>alert/
  );
  const approved = await detail(f, row.id);
  const payment = await f.operationsCommand(f.admin, 'payment.create', {
    payrollId: row.id,
    version: approved.version,
    amountCents: 500,
    paidOn: '2030-04-20',
    method: 'cash',
    reference: 'PRIVATE payment reference',
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    renderEmployeePrintablePayslip(
      await readEmployeePrintablePayslip(f.contexts.worker!, row.id),
      'zh',
      ''
    ),
    html
  );
  await f.operationsCommand(f.admin, 'payment.reverse', {
    id: payment.id,
    version: 1,
    occurredOn: '2030-04-21',
    reason: 'Private reversal reason',
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    renderEmployeePrintablePayslip(
      await readEmployeePrintablePayslip(f.contexts.worker!, row.id),
      'zh',
      ''
    ),
    html
  );
  const own = await detail(f, row.id, f.contexts.worker!, 'mine');
  await command(f.admin, 'publication.withdraw', {
    publicationId: own.publication!.id,
    version: own.publication!.version,
    reason: 'Synthetic withdrawal',
    idempotencyKey: randomUUID(),
  });
  assert.notEqual(
    (
      await handlePayslipGet(
        new Request(managerUrl, { headers: { cookie: managerCookie } }),
        ''
      )
    ).status,
    200
  );
  await assert.rejects(() =>
    readEmployeePrintablePayslip(f.contexts.worker!, row.id)
  );
  assert.notEqual(
    (await handlePayslipGet(new Request(url, { headers: { cookie } }), ''))
      .status,
    200
  );
});

test('employee printable does not translate custom labels as system payroll items', async () => {
  const { readEmployeePrintablePayslip, renderEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const f = await fixture();
  const value = intent(f);
  value.manualLines = [
    {
      key: 'collision-bonus',
      kind: 'bonus',
      label: 'Monthly salary',
      amountCents: 1234,
      employeeExplanation: 'Synthetic bonus',
      managementReason: 'Synthetic reason',
    },
    {
      key: 'collision-reimbursement',
      kind: 'reimbursement',
      label: 'Approved reimbursement',
      amountCents: 567,
      employeeExplanation: 'Synthetic reimbursement',
      managementReason: 'Synthetic reason',
    },
  ];
  const row = await draft(f, value);
  await approve(f, row.id);
  await publish(f, row.id);
  const result = await readEmployeePrintablePayslip(f.contexts.worker!, row.id);
  const html = renderEmployeePrintablePayslip(result, 'zh', '');
  assert.equal((html.match(/Monthly salary \/ 固定月薪/g) ?? []).length, 1);
  assert.match(html, /Monthly salary<br><small>.*?\$12\.34/s);
  assert.match(html, /Approved reimbursement<br><small>.*?\$5\.67/s);
  assert.doesNotMatch(html, /Approved reimbursement \/ 已批准报销/);
  const legacyLines = result.lines.map(
    ({ category, systemLabel, ...line }) => line
  );
  const legacyHtml = renderEmployeePrintablePayslip(
    { ...result, lines: legacyLines },
    'zh',
    ''
  );
  assert.doesNotMatch(legacyHtml, /Monthly salary \/ 固定月薪/);
});

test('manual payroll translations are frozen and appear in employee and manager print', async () => {
  const { readEmployeePrintablePayslip, renderEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const f = await fixture();
  assert.equal(
    ((await get(f.admin, { view: 'configuration' })) as any)
      .canTranslateManualLabels,
    true
  );
  assert.equal(
    ((await oldGet(f.admin, { view: 'configuration' })) as any)
      .canTranslateManualLabels,
    false
  );
  const value = intent(f);
  value.manualLines = [
    {
      key: 'translated-bonus',
      kind: 'bonus',
      label: 'Performance bonus',
      amountCents: 1234,
      labelTranslations: { zh: '绩效奖金', bn: 'কর্মদক্ষতা বোনাস' },
      employeeExplanation: 'Synthetic bonus',
      managementReason: 'Synthetic reason',
    },
    {
      key: 'translated-allowance-original-zh',
      kind: 'other_earning',
      label: '交通补贴',
      amountCents: 567,
      labelTranslations: { en: 'Transport allowance', bn: 'যাতায়াত ভাতা' },
      employeeExplanation: 'Synthetic allowance',
      managementReason: 'Synthetic reason',
    },
    {
      key: 'prototype-named-bonus',
      kind: 'bonus',
      label: 'constructor',
      amountCents: 100,
      labelTranslations: { zh: '特殊奖金' },
      employeeExplanation: 'Synthetic bonus',
      managementReason: 'Synthetic reason',
    },
  ];
  const { window: ignoredWindow, ...oldFields } = value;
  await assert.rejects(
    oldCommand(f.admin, 'preview', {
      intent: { ...oldFields, period: '2030-03' },
    }),
    (e: any) => e.status === 409
  );
  const row = await draft(f, value);
  const oldEditor = {
    ...value,
    manualLines: value.manualLines.map(
      ({ labelTranslations, ...line }) => line
    ),
  };
  await assert.rejects(
    preview(f, oldEditor, { payrollId: row.id, expectedVersion: row.version }),
    (e: any) => e.status === 409 && /Upgrade the payroll editor/.test(e.message)
  );
  await assert.rejects(
    command(f.admin, 'draft.refresh', {
      id: row.id,
      version: row.version,
      intent: oldEditor,
      expectedSourceFingerprint: 'a'.repeat(64),
      expectedIntentFingerprint: 'b'.repeat(64),
      idempotencyKey: randomUUID(),
    }),
    (e: any) => e.status === 409 && /Upgrade the payroll editor/.test(e.message)
  );
  const clearTranslations = {
    ...value,
    manualLines: value.manualLines.map((line) => ({
      ...line,
      labelTranslations: {},
    })),
  };
  assert.equal(
    (
      await preview(f, clearTranslations, {
        payrollId: row.id,
        expectedVersion: row.version,
      })
    ).status,
    'ready'
  );
  await approve(f, row.id);
  await publish(f, row.id);
  const employee = await readEmployeePrintablePayslip(
    f.contexts.worker!,
    row.id
  );
  assert.deepEqual(
    await readEmployeePrintablePayslip(f.admin, row.id, 'management'),
    employee
  );
  assert.match(
    renderEmployeePrintablePayslip(employee, 'zh', ''),
    /Performance bonus \/ 绩效奖金/
  );
  assert.match(
    renderEmployeePrintablePayslip(employee, 'zh', ''),
    /constructor \/ 特殊奖金/
  );
  assert.match(
    renderEmployeePrintablePayslip(employee, 'bn', ''),
    /Performance bonus \/ কর্মদক্ষতা বোনাস/
  );
  assert.match(
    renderEmployeePrintablePayslip(employee, 'bn', ''),
    /Transport allowance \/ যাতায়াত ভাতা/
  );
  assert.match(
    renderEmployeePrintablePayslip(employee, 'zh', ''),
    /Transport allowance \/ 交通补贴/
  );
  assert.match(
    renderEmployeePrintablePayslip(employee, 'en', ''),
    /Transport allowance/
  );
  assert.doesNotMatch(
    renderEmployeePrintablePayslip(employee, 'en', ''),
    /绩效奖金|কর্মদক্ষতা বোনাস/
  );
  const hostile = {
    ...employee,
    lines: employee.lines.map((line) =>
      line.category === 'bonus'
        ? { ...line, labelTranslations: { zh: '<script>alert(1)</script>' } }
        : line
    ),
  };
  assert.doesNotMatch(
    renderEmployeePrintablePayslip(hostile, 'zh', ''),
    /<script>alert/
  );
});

test('published allowance translations survive as frozen bilingual payslip labels', async () => {
  const { readEmployeePrintablePayslip, renderEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const f = await fixture();
  await f.time('2030-03-01');
  const definition = allowanceDefinition('2030-03-01');
  definition.name = 'Meal allowance';
  definition.nameTranslations = { zh: '餐饮津贴' };
  const policy = await f.publish(definition);
  const qp = await f.preview('2030-03-01', '2030-03-31');
  const statement = await f.draft(qp);
  await f.confirm(statement);
  const value = intent(f);
  value.quantityStatementIds = [statement.id];
  const row = await draft(f, value);
  await approve(f, row.id);
  await publish(f, row.id);
  const before = await readEmployeePrintablePayslip(f.contexts.worker!, row.id);
  const output = renderEmployeePrintablePayslip(before, 'zh', '');
  assert.match(output, /Meal allowance \/ 餐饮津贴/);
  const next = {
    ...definition,
    effectiveFrom: '2030-04-01',
    nameTranslations: { zh: '新名称' },
  };
  await f.publish(next, policy);
  const after = await readEmployeePrintablePayslip(f.contexts.worker!, row.id);
  assert.deepEqual(after, before);
  assert.doesNotMatch(
    renderEmployeePrintablePayslip(after, 'zh', ''),
    /新名称/
  );
});

test('published merged allowances retain only translations shared by both policy versions', async () => {
  const { readEmployeePrintablePayslip, renderEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const f = await fixture();
  await f.time('2030-03-01');
  await f.time('2030-03-16');
  const definition = allowanceDefinition('2030-03-01');
  definition.name = 'Meal allowance';
  definition.nameTranslations = {
    en: 'Meal allowance',
    zh: '餐饮津贴',
    bn: 'খাবার ভাতা',
  };
  const original = await f.publish(definition);
  const changed = {
    ...definition,
    effectiveFrom: '2030-03-16',
    nameTranslations: { ...definition.nameTranslations, zh: '餐费' },
  };
  await f.publish(changed, original);
  const quantity = await f.preview('2030-03-01', '2030-03-31');
  const statement = await f.draft(quantity);
  await f.confirm(statement);
  const value = intent(f, '2030-03-01', '2030-03-31');
  value.quantityStatementIds = [statement.id];
  const row = await draft(f, value);
  await approve(f, row.id);
  await publish(f, row.id);
  const printable = await readEmployeePrintablePayslip(
    f.contexts.worker!,
    row.id
  );
  const line = printable.lines.find((item) => item.category === 'allowance');
  assert.ok(line);
  assert.deepEqual(line.labelTranslations, {
    en: 'Meal allowance',
    bn: 'খাবার ভাতা',
  });
  assert.match(
    renderEmployeePrintablePayslip(printable, 'bn', ''),
    /Meal allowance \/ খাবার ভাতা/
  );
  assert.doesNotMatch(
    renderEmployeePrintablePayslip(printable, 'zh', ''),
    /餐饮津贴|餐费/
  );
});

test('print rejects a translated line changed immediately before the final guard', async () => {
  const { readEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const f = await fixture(),
    value = intent(f);
  value.manualLines = [
    {
      key: 'translated',
      kind: 'bonus',
      label: 'Bonus',
      labelTranslations: { zh: '奖金' },
      amountCents: 100,
      employeeExplanation: 'Bonus',
      managementReason: 'Synthetic reason',
    },
  ];
  const row = await draft(f, value);
  await approve(f, row.id);
  await publish(f, row.id);
  const [payroll] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, row.id));
  const [line] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(
      and(
        eq(
          hrPayrollCalculationLine.calculationId,
          payroll.currentCalculationId!
        ),
        eq(hrPayrollCalculationLine.category, 'bonus')
      )
    );
  const client = db().$client as any;
  let changed = false;
  const mutate = async () => {
    if (changed) return;
    changed = true;
    const payload = JSON.parse(line.lineJson);
    payload.labelTranslations.zh = '篡改';
    // Fault injection simulates an out-of-band modification to an immutable calculation.
    await db()
      .update(hrPayrollCalculationLine)
      .set({ lineJson: JSON.stringify(payload) })
      .where(eq(hrPayrollCalculationLine.id, line.id));
  };
  const match = (query: string) =>
    query.includes('p.payslip_locale') &&
    query.includes('hr_payroll_publication');
  if (d1) {
    const original = client.prepare;
    client.prepare = function (query: string) {
      const statement = original.call(client, query);
      if (!match(query)) return statement;
      const wrap = (target: any): any =>
        new Proxy(target, {
          get(o, p) {
            if (p === 'bind') return (...args: any[]) => wrap(o.bind(...args));
            if (p === 'all' || p === 'raw')
              return async (...args: any[]) => {
                await mutate();
                return o[p](...args);
              };
            const v = o[p];
            return typeof v === 'function' ? v.bind(o) : v;
          },
        });
      return wrap(statement);
    };
    try {
      await assert.rejects(
        readEmployeePrintablePayslip(f.admin, row.id, 'management'),
        (e: any) => e.status === 409
      );
    } finally {
      client.prepare = original;
    }
  } else {
    const original = client.execute;
    client.execute = async function (query: any) {
      const statement = typeof query === 'string' ? query : query.sql;
      if (typeof statement === 'string' && match(statement)) await mutate();
      return original.call(client, query);
    };
    try {
      await assert.rejects(
        readEmployeePrintablePayslip(f.admin, row.id, 'management'),
        (e: any) => e.status === 409
      );
    } finally {
      client.execute = original;
    }
  }
  assert.equal(changed, true);
  await assert.rejects(
    readEmployeePrintablePayslip(f.admin, row.id, 'management')
  );
});

test('employee printable keeps missing historical employee number distinct from a later number', async () => {
  const { readEmployeePrintablePayslip, renderEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const { hrPerson } = await import('../src/config/db/hr-core-schema');
  const f = await fixture();
  await db()
    .update(hrPerson)
    .set({ personnelCode: '' })
    .where(eq(hrPerson.id, f.person.id));
  const row = await draft(f);
  await approve(f, row.id);
  await publish(f, row.id);
  const before = await readEmployeePrintablePayslip(f.contexts.worker!, row.id);
  assert.equal(before.detail.frozenIdentity.personCode, '');
  await db()
    .update(hrPerson)
    .set({ personnelCode: 'LATER-SYNTHETIC-CODE' })
    .where(eq(hrPerson.id, f.person.id));
  const after = await readEmployeePrintablePayslip(f.contexts.worker!, row.id);
  assert.equal(after.detail.frozenIdentity.personCode, '');
  const html = renderEmployeePrintablePayslip(after, 'zh', '');
  assert.match(html, /Employee number \/ 工号: Not recorded \/ 未记录/);
  assert.doesNotMatch(html, /LATER-SYNTHETIC-CODE/);
});

test('employee printable shows only disclosed payment and reversal events in eight locales', async () => {
  const { readEmployeePrintablePayslip, renderEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const { publishFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  const { singaporeToday } = await import('../src/modules/hr/core');
  const f = await fixture();
  const row = await draft(f);
  await approve(f, row.id);
  await publish(f, row.id);
  const approved = await detail(f, row.id);
  const date = singaporeToday();
  const payment = await f.operationsCommand(f.admin, 'payment.create', {
    payrollId: row.id,
    version: approved.version,
    amountCents: 500,
    paidOn: date,
    method: 'cash',
    reference: 'PRIVATE synthetic reference',
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(f.admin, 'payment.reverse', {
    id: payment.id,
    version: 1,
    occurredOn: date,
    reason: 'Private reversal reason',
    idempotencyKey: randomUUID(),
  });
  const before = await readEmployeePrintablePayslip(f.contexts.worker!, row.id);
  assert.equal(before.financial, null);
  assert.deepEqual(
    await readEmployeePrintablePayslip(f.admin, row.id, 'management'),
    before
  );
  const own = await detail(f, row.id, f.contexts.worker!, 'mine');
  await publishFinancialSnapshot(f.admin, {
    id: row.id,
    publicationId: own.publication!.id,
    reason: 'Synthetic disclosure',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  });
  const printable = await readEmployeePrintablePayslip(
    f.contexts.worker!,
    row.id
  );
  assert.equal(printable.financial?.payments.length, 2);
  assert.deepEqual(
    await readEmployeePrintablePayslip(f.admin, row.id, 'management'),
    printable
  );
  const english = renderEmployeePrintablePayslip(printable, 'en', '');
  for (const family of [
    'Noto Sans Bengali',
    'Noto Sans Myanmar',
    'Noto Sans Thai',
    'Noto Sans Devanagari',
    'Noto Sans Tamil',
  ]) {
    assert.ok(english.includes(`"${family}"`));
  }
  assert.ok(english.includes(`Payment · Reversed · <time datetime="${date}">`));
  assert.ok(english.includes(`Reversal · Posted · <time datetime="${date}">`));
  assert.match(
    english,
    /Payment · Reversed · <time[^>]*>[^<]*<\/time><\/th><td>(?:S)?\$5\.00<\/td>/
  );
  assert.match(
    english,
    /Reversal · Posted · <time[^>]*>[^<]*<\/time><\/th><td>-(?:S)?\$5\.00<\/td>/
  );
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { PublicFinancialSnapshot } =
    await import('../src/blocks/hr/payroll-settlement/public-financial');
  const ownAfterDisclosure = await detail(
    f,
    row.id,
    f.contexts.worker!,
    'mine'
  );
  const web = renderToStaticMarkup(
    createElement(PublicFinancialSnapshot, {
      value: ownAfterDisclosure,
      ctx: {} as any,
      scope: 'mine',
      onRefresh: () => {},
    })
  )
    .replace(/<!--.*?-->/g, '')
    .replace(/\s+/g, ' ');
  assert.match(web, /Payment · Reversed · (?:S)?\$5\.00/);
  assert.match(web, /Reversal · Posted · -(?:S)?\$5\.00/);
  assert.doesNotMatch(
    english,
    /PRIVATE synthetic reference|Private reversal reason/
  );
  assert.match(english, /<time datetime="2030-03-01">1 Mar 2030<\/time>/);
  for (const locale of [
    'en',
    'zh',
    'bn',
    'ms',
    'th',
    'hi',
    'my',
    'ta',
  ] as const) {
    const html = renderEmployeePrintablePayslip(printable, locale, '');
    assert.ok(html.includes(date) && html.includes('UTC'));
    assert.match(html, /<\/time><\/th><td>-(?:S)?\$5\.00<\/td>/, locale);
  }
});

test('employee printable historical projection is independent of adjustment publication', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { readEmployeePrintablePayslip, renderEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const f = await adjustmentRootFixture();
  const employeeDetail = () =>
    f.windowsGet(f.contexts.worker!, {
      view: 'payroll',
      scope: 'mine',
      id: f.original.id,
      settlementRepresentation: 'published_financial_v4',
    }) as Promise<PayrollWindowsDetail>;
  const render = async () => {
    const input = await readEmployeePrintablePayslip(
      f.contexts.worker!,
      f.original.id
    );
    return renderEmployeePrintablePayslip(input, input.payslipLocale, '');
  };
  const { handlePayslipGet } = await import('../src/server/hr/payslip-http');
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.contexts.worker!.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
  const cookie = `${name}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const url = `http://localhost:3000/api/hr/payslip?${new URLSearchParams({ companyId: f.admin.companyId, id: f.original.id, scope: 'mine' })}`;
  const http = async () => {
    const r = await handlePayslipGet(
      new Request(url, { headers: { cookie, 'x-hr-locale': 'zh' } }),
      ''
    );
    assert.equal(r.status, 200);
    return r.text();
  };
  assert.equal((await employeeDetail()).canPrintEmployeePayslip, true);
  const original = await render();
  assert.equal(await http(), original);
  await f.pay(100000);
  const draftAdjustment = await f.draft(90000);
  assert.equal((await employeeDetail()).canPrintEmployeePayslip, true);
  assert.equal(await render(), original);
  assert.equal(await http(), original);
  const approved = await f.approve(draftAdjustment.row.id);
  assert.equal((await employeeDetail()).canPrintEmployeePayslip, true);
  assert.equal(await render(), original);
  assert.equal(await http(), original);
  const publication = (await f.adjustment(f.admin, 'publication.publish', {
    id: approved.detail.id,
    version: approved.detail.version,
    calculationId: approved.detail.calculationId,
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  assert.equal((await employeeDetail()).canPrintEmployeePayslip, true);
  assert.equal(await render(), original);
  assert.equal(await http(), original);
  await f.adjustment(f.admin, 'publication.withdraw', {
    id: publication.id,
    version: publication.version,
    reason: 'Synthetic withdrawal',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await employeeDetail()).canPrintEmployeePayslip, true);
  assert.equal(await render(), original);
  assert.equal(await http(), original);
});

for (const printScope of ['mine', 'management'] as const) {
  test(`${printScope} printable read rejects a publication withdrawn during the read`, async () => {
    const { readEmployeePrintablePayslip } =
      await import('../src/server/hr/employee-payslip');
    const f = await fixture();
    const row = await draft(f);
    await approve(f, row.id);
    await publish(f, row.id);
    const own = await detail(f, row.id, f.contexts.worker!, 'mine');
    const client = db().$client as any;
    let triggered = false;
    const withdraw = async () => {
      if (triggered) return;
      triggered = true;
      await command(f.admin, 'publication.withdraw', {
        publicationId: own.publication!.id,
        version: own.publication!.version,
        reason: 'Synthetic concurrent withdrawal',
        idempotencyKey: randomUUID(),
      });
    };
    if (d1) {
      const original = client.prepare;
      client.prepare = function (sql: string) {
        const statement = original.call(client, sql);
        if (!sql.includes('hr_payroll_calculation_line')) return statement;
        const wrap = (value: any): any =>
          new Proxy(value, {
            get(target, property) {
              if (property === 'bind')
                return (...args: any[]) => wrap(target.bind(...args));
              if (property === 'all' || property === 'raw')
                return async (...args: any[]) => {
                  const result = await target[property](...args);
                  await withdraw();
                  return result;
                };
              const v = target[property];
              return typeof v === 'function' ? v.bind(target) : v;
            },
          });
        return wrap(statement);
      };
      try {
        await assert.rejects(() =>
          readEmployeePrintablePayslip(
            printScope === 'mine' ? f.contexts.worker! : f.admin,
            row.id,
            printScope
          )
        );
      } finally {
        client.prepare = original;
      }
    } else {
      const original = client.execute;
      client.execute = async function (query: any) {
        const result = await original.call(client, query);
        const sql = typeof query === 'string' ? query : query.sql;
        if (
          typeof sql === 'string' &&
          sql.includes('hr_payroll_calculation_line')
        )
          await withdraw();
        return result;
      };
      try {
        await assert.rejects(() =>
          readEmployeePrintablePayslip(
            printScope === 'mine' ? f.contexts.worker! : f.admin,
            row.id,
            printScope
          )
        );
      } finally {
        client.execute = original;
      }
    }
    assert.equal(triggered, true);
  });
}

test('management printable rejects finance membership disabled immediately before final guard', async () => {
  const { readEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const { hrMembership } = await import('../src/config/db/hr-core-schema');
  const f = await fixture(),
    row = await draft(f);
  await approve(f, row.id);
  await publish(f, row.id);
  const ctx = f.contexts.finance!;
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, ctx.membershipId));
  const client = db().$client as any;
  let triggered = false;
  const revoke = async () => {
    if (triggered) return;
    triggered = true;
    await f.coreCommand(f.admin, 'member.save', {
      id: member.id,
      version: member.version,
      email: `${f.ids.finance}@quantity-test.example`,
      role: 'finance',
      active: false,
    });
  };
  const match = (query: string) =>
    query.includes('p.payslip_locale') &&
    query.includes('hr_payroll_publication');
  if (d1) {
    const prepare = client.prepare;
    client.prepare = function (query: string) {
      const statement = prepare.call(client, query);
      if (!match(query)) return statement;
      const wrap = (target: any): any =>
        new Proxy(target, {
          get(object, property) {
            if (property === 'bind')
              return (...args: any[]) => wrap(object.bind(...args));
            if (property === 'all' || property === 'raw')
              return async (...args: any[]) => {
                await revoke();
                return object[property](...args);
              };
            const value = object[property];
            return typeof value === 'function' ? value.bind(object) : value;
          },
        });
      return wrap(statement);
    };
    try {
      await assert.rejects(
        readEmployeePrintablePayslip(ctx, row.id, 'management'),
        (e: any) => e.status === 409
      );
    } finally {
      client.prepare = prepare;
    }
  } else {
    const execute = client.execute;
    client.execute = async function (query: any) {
      const text = typeof query === 'string' ? query : query.sql;
      if (typeof text === 'string' && match(text)) await revoke();
      return execute.call(client, query);
    };
    try {
      await assert.rejects(
        readEmployeePrintablePayslip(ctx, row.id, 'management'),
        (e: any) => e.status === 409
      );
    } finally {
      client.execute = execute;
    }
  }
  assert.equal(triggered, true, 'the final-guard revocation must execute');
  await assert.rejects(readEmployeePrintablePayslip(ctx, row.id, 'management'));
});

test('employee printable disclosed payment rejects publication withdrawal during snapshot read', async () => {
  const { readEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const f = await fixture();
  const row = await draft(f);
  await approve(f, row.id);
  await publish(f, row.id);
  const own = await detail(f, row.id, f.contexts.worker!, 'mine');
  const { publishFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  await publishFinancialSnapshot(f.admin, {
    id: row.id,
    publicationId: own.publication!.id,
    reason: 'Synthetic disclosure',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  });
  const client = db().$client as any;
  let triggered = false;
  const withdraw = async () => {
    if (triggered) return;
    triggered = true;
    await command(f.admin, 'publication.withdraw', {
      publicationId: own.publication!.id,
      version: own.publication!.version,
      reason: 'Synthetic concurrent withdrawal',
      idempotencyKey: randomUUID(),
    });
  };
  if (d1) {
    const original = client.prepare;
    client.prepare = function (sql: string) {
      const statement = original.call(client, sql);
      if (!sql.includes('hr_payroll_public_financial_snapshot'))
        return statement;
      const wrap = (value: any): any =>
        new Proxy(value, {
          get(target, property) {
            if (property === 'bind')
              return (...args: any[]) => wrap(target.bind(...args));
            if (property === 'all' || property === 'raw')
              return async (...args: any[]) => {
                const result = await target[property](...args);
                await withdraw();
                return result;
              };
            const v = target[property];
            return typeof v === 'function' ? v.bind(target) : v;
          },
        });
      return wrap(statement);
    };
    try {
      await assert.rejects(() =>
        readEmployeePrintablePayslip(f.contexts.worker!, row.id)
      );
    } finally {
      client.prepare = original;
    }
  } else {
    const original = client.execute;
    client.execute = async function (query: any) {
      const result = await original.call(client, query);
      const sql = typeof query === 'string' ? query : query.sql;
      if (
        typeof sql === 'string' &&
        sql.includes('hr_payroll_public_financial_snapshot')
      )
        await withdraw();
      return result;
    };
    try {
      await assert.rejects(() =>
        readEmployeePrintablePayslip(f.contexts.worker!, row.id)
      );
    } finally {
      client.execute = original;
    }
  }
  assert.equal(triggered, true);
});

test('employee printable rejects withdrawal after the second empty financial snapshot read', async () => {
  const { readEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const f = await fixture();
  const row = await draft(f);
  await approve(f, row.id);
  await publish(f, row.id);
  const own = await detail(f, row.id, f.contexts.worker!, 'mine');
  const client = db().$client as any;
  let triggered = false;
  let seen = 0;
  const withdraw = async () => {
    if (triggered) return;
    triggered = true;
    await command(f.admin, 'publication.withdraw', {
      publicationId: own.publication!.id,
      version: own.publication!.version,
      reason: 'Synthetic concurrent withdrawal',
      idempotencyKey: randomUUID(),
    });
  };
  if (d1) {
    const original = client.prepare;
    client.prepare = function (sql: string) {
      const statement = original.call(client, sql);
      if (!sql.includes('hr_payroll_public_financial_snapshot') || ++seen !== 2)
        return statement;
      const wrap = (value: any): any =>
        new Proxy(value, {
          get(target, property) {
            if (property === 'bind')
              return (...args: any[]) => wrap(target.bind(...args));
            if (property === 'all' || property === 'raw')
              return async (...args: any[]) => {
                const result = await target[property](...args);
                await withdraw();
                return result;
              };
            const v = target[property];
            return typeof v === 'function' ? v.bind(target) : v;
          },
        });
      return wrap(statement);
    };
    try {
      await assert.rejects(() =>
        readEmployeePrintablePayslip(f.contexts.worker!, row.id)
      );
    } finally {
      client.prepare = original;
    }
  } else {
    const original = client.execute;
    client.execute = async function (query: any) {
      const result = await original.call(client, query);
      const sql = typeof query === 'string' ? query : query.sql;
      if (
        typeof sql === 'string' &&
        sql.includes('hr_payroll_public_financial_snapshot') &&
        ++seen === 2
      )
        await withdraw();
      return result;
    };
    try {
      await assert.rejects(() =>
        readEmployeePrintablePayslip(f.contexts.worker!, row.id)
      );
    } finally {
      client.execute = original;
    }
  }
  assert.equal(triggered, true);
});

test('employee printable rejects adjustment withdrawal after snapshot read', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { publishFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  const { readEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const draftCorrection = await f.draft(90000);
  await f.approve(draftCorrection.row.id);
  const d = await f.adjustmentDetail(draftCorrection.row.id);
  const pub: any = await f.adjustment(f.admin, 'publication.publish', {
    id: d.id,
    version: d.version,
    calculationId: d.calculationId,
    idempotencyKey: randomUUID(),
  });
  const own: any = await f.windowsGet(f.contexts.worker!, {
    view: 'payroll',
    scope: 'mine',
    id: f.original.id,
    settlementRepresentation: 'published_financial_v4',
  });
  await publishFinancialSnapshot(f.admin, {
    id: f.original.id,
    publicationId: own.publication.id,
    reason: 'Synthetic',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  });
  const client = db().$client as any;
  let count = 0,
    fired = false;
  const withdraw = async () => {
    fired = true;
    await f.adjustment(f.admin, 'publication.withdraw', {
      id: pub.id,
      version: pub.version,
      reason: 'Concurrent withdrawal',
      idempotencyKey: randomUUID(),
    });
  };
  if (d1) {
    const original = client.prepare;
    client.prepare = function (sql: string) {
      const statement = original.call(client, sql);
      if (
        !sql.includes('from "hr_payroll_publication"') ||
        !sql.includes('order by') ||
        ++count !== 2
      )
        return statement;
      const wrap = (value: any): any =>
        new Proxy(value, {
          get(target, property) {
            if (property === 'bind')
              return (...args: any[]) => wrap(target.bind(...args));
            if (property === 'all' || property === 'raw')
              return async (...args: any[]) => {
                const result = await target[property](...args);
                await withdraw();
                return result;
              };
            const v = target[property];
            return typeof v === 'function' ? v.bind(target) : v;
          },
        });
      return wrap(statement);
    };
    try {
      await assert.rejects(() =>
        readEmployeePrintablePayslip(f.contexts.worker!, f.original.id)
      );
      assert.equal(fired, true);
    } finally {
      client.prepare = original;
    }
  } else {
    const original = client.execute;
    client.execute = async function (query: any) {
      const result = await original.call(client, query);
      const sql = typeof query === 'string' ? query : query.sql;
      if (
        typeof sql === 'string' &&
        sql.includes('from "hr_payroll_publication"') &&
        sql.includes('order by') &&
        ++count === 2
      )
        await withdraw();
      return result;
    };
    try {
      await assert.rejects(() =>
        readEmployeePrintablePayslip(f.contexts.worker!, f.original.id)
      );
      assert.equal(fired, true);
    } finally {
      client.execute = original;
    }
  }
});

test('published financial snapshot does not change on a hidden adjustment', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { publishFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  const { readEmployeePrintablePayslip, renderEmployeePrintablePayslip } =
    await import('../src/server/hr/employee-payslip');
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const print = async () =>
    renderEmployeePrintablePayslip(
      await readEmployeePrintablePayslip(f.contexts.worker!, f.original.id),
      'en',
      ''
    );
  const own = () =>
    f.windowsGet(f.contexts.worker!, {
      view: 'payroll',
      scope: 'mine',
      id: f.original.id,
      settlementRepresentation: 'published_financial_v4',
    }) as Promise<PayrollWindowsDetail>;
  const original = await own();
  assert.equal(original.currentPayment.status, 'unavailable');
  assert.equal(original.publishedFinancialSnapshot, null);
  assert.doesNotMatch(await print(), /Recorded payment events/);
  const body = {
    id: f.original.id,
    publicationId: original.publication!.id,
    reason: 'Synthetic authorized financial publication',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(() =>
    publishFinancialSnapshot(f.contexts.worker!, body)
  );
  const result = await publishFinancialSnapshot(f.admin, body);
  assert.deepEqual(await publishFinancialSnapshot(f.admin, body), result);
  const { hrPayrollPublicFinancialSnapshot } =
    await import('../src/config/db/hr-payroll-public-financial-schema');
  const { hrAuditLog } = await import('../src/config/db/hr-core-schema');
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollPublicFinancialSnapshot)
        .where(eq(hrPayrollPublicFinancialSnapshot.payrollId, f.original.id))
    ).length,
    1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAuditLog)
        .where(
          and(
            eq(hrAuditLog.entityId, f.original.id),
            eq(hrAuditLog.action, 'payroll-financial.publish')
          )
        )
    ).length,
    1
  );
  const before = await own();
  assert.equal(before.publishedFinancialSnapshot?.paidCents, 100000);
  assert.equal(before.publishedFinancialSnapshot?.payments.length, 1);
  assert.ok(
    !JSON.stringify(before.publishedFinancialSnapshot).includes(
      'Independent actual-payment service test'
    )
  );
  assert.equal(before.currentPayment.status, 'unavailable');
  const disclosedPrint = await print();
  assert.match(disclosedPrint, /Recorded payment events/);
  assert.match(disclosedPrint, /not bank confirmation/);
  assert.ok(
    disclosedPrint.includes(
      before.publishedFinancialSnapshot!.payments[0]!.paidOn
    )
  );
  assert.doesNotMatch(
    disclosedPrint,
    /Independent actual-payment service test/
  );
  await assert.rejects(() =>
    f.windowsGet(f.contexts.worker!, {
      view: 'payments',
      scope: 'mine',
      id: f.original.id,
      settlementRepresentation: 'published_financial_v4',
    })
  );
  const draftCorrection = await f.draft(90000);
  assert.deepEqual(
    (await own()).publishedFinancialSnapshot,
    before.publishedFinancialSnapshot
  );
  await f.approve(draftCorrection.row.id);
  const after = await own();
  assert.equal(
    await print(),
    disclosedPrint,
    'hidden adjustment must not change disclosed print'
  );
  assert.deepEqual(
    after.publishedFinancialSnapshot,
    before.publishedFinancialSnapshot
  );
  assert.deepEqual(
    { ...after.currentPayment, observedAt: 0 },
    { ...before.currentPayment, observedAt: 0 }
  );
  assert.equal(after.adjustmentSettlement, before.adjustmentSettlement);
  assert.deepEqual(
    { ...after, currentPayment: { ...after.currentPayment, observedAt: 0 } },
    { ...before, currentPayment: { ...before.currentPayment, observedAt: 0 } }
  );
  await assert.rejects(
    () =>
      publishFinancialSnapshot(f.admin, {
        ...body,
        idempotencyKey: randomUUID(),
      }),
    /Publish all approved adjustments/
  );
  assert.deepEqual(
    (await own()).publishedFinancialSnapshot,
    before.publishedFinancialSnapshot
  );
  const adjustment = await f.adjustmentDetail(draftCorrection.row.id);
  const published = (await f.adjustment(f.admin, 'publication.publish', {
    id: adjustment.id,
    version: adjustment.version,
    calculationId: adjustment.calculationId,
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  await publishFinancialSnapshot(f.admin, {
    ...body,
    idempotencyKey: randomUUID(),
  });
  const disclosed = (await own()).publishedFinancialSnapshot;
  assert.equal(disclosed?.targetNetCents, 90000);
  assert.equal(disclosed?.cases.length, 1);
  const publishedCase = (await f.adjustmentGet(f.contexts.worker!, {
    view: 'case',
    scope: 'mine',
    id: adjustment.id,
  })) as any;
  assert.equal(publishedCase.currentSettlement.availability, 'unavailable');
  const hiddenA = await f.revalue(80000);
  const hiddenB = await f.revalue(70000);
  assert.deepEqual((await own()).publishedFinancialSnapshot, disclosed);
  const stillVisible = (await f.adjustmentGet(f.contexts.worker!, {
    view: 'case',
    scope: 'mine',
    id: adjustment.id,
  })) as any;
  assert.deepEqual(
    { ...stillVisible.currentSettlement, observedAt: 0 },
    { ...publishedCase.currentSettlement, observedAt: 0 }
  );
  await assert.rejects(
    () =>
      publishFinancialSnapshot(f.admin, {
        ...body,
        idempotencyKey: randomUUID(),
      }),
    /Publish all approved adjustments/
  );
  assert.deepEqual((await own()).publishedFinancialSnapshot, disclosed);
  for (const hidden of [hiddenA, hiddenB]) {
    const detail = await f.adjustmentDetail(hidden.detail.id);
    await f.adjustment(f.admin, 'publication.publish', {
      id: detail.id,
      version: detail.version,
      calculationId: detail.calculationId,
      idempotencyKey: randomUUID(),
    });
  }
  await publishFinancialSnapshot(f.admin, {
    ...body,
    idempotencyKey: randomUUID(),
  });
  assert.equal((await own()).publishedFinancialSnapshot?.targetNetCents, 70000);
  await f.adjustment(f.admin, 'publication.withdraw', {
    id: published.id,
    version: published.version,
    reason: 'Synthetic withdrawal',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await own()).publishedFinancialSnapshot, null);
  assert.doesNotMatch(
    await print(),
    /Recorded payment events/,
    'withdrawn disclosure must not remain printable'
  );
  const republish = await f.adjustmentDetail(adjustment.id);
  await f.adjustment(f.admin, 'publication.publish', {
    id: republish.id,
    version: republish.version,
    calculationId: republish.calculationId,
    idempotencyKey: randomUUID(),
  });
  assert.equal((await own()).publishedFinancialSnapshot, null);
  await publishFinancialSnapshot(f.admin, {
    ...body,
    idempotencyKey: randomUUID(),
  });
  assert.equal((await own()).publishedFinancialSnapshot?.targetNetCents, 70000);
});

test('financial snapshot rejects an adjustment approved concurrently', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { publishFinancialSnapshot, readPublishedFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const original = (await f.windowsGet(f.contexts.worker!, {
    view: 'payroll',
    scope: 'mine',
    id: f.original.id,
    settlementRepresentation: 'published_financial_v4',
  })) as PayrollWindowsDetail;
  const body = {
    id: f.original.id,
    publicationId: original.publication!.id,
    reason: 'Synthetic concurrent disclosure',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  };
  await publishFinancialSnapshot(f.admin, body);
  const before = await readPublishedFinancialSnapshot(
    f.contexts.worker!,
    f.original.id
  );
  const draftCorrection = await f.draft(90000),
    client = db().$client as any;
  let triggered = false;
  const change = async () => {
    if (triggered) return;
    triggered = true;
    await f.approve(draftCorrection.row.id);
  };
  if (d1) {
    const originalPrepare = client.prepare;
    client.prepare = function (sql: string) {
      const statement = originalPrepare.call(client, sql);
      if (!sql.includes('hr_payroll_public_financial_snapshot'))
        return statement;
      const wrap = (value: any): any =>
        new Proxy(value, {
          get(target, property) {
            if (property === 'bind')
              return (...args: any[]) => wrap(target.bind(...args));
            if (property === 'all' || property === 'raw')
              return async (...args: any[]) => {
                const result = await target[property](...args);
                await change();
                return result;
              };
            const v = target[property];
            return typeof v === 'function' ? v.bind(target) : v;
          },
        });
      return wrap(statement);
    };
    try {
      await assert.rejects(() =>
        publishFinancialSnapshot(f.admin, {
          ...body,
          idempotencyKey: randomUUID(),
        })
      );
    } finally {
      client.prepare = originalPrepare;
    }
  } else {
    const originalExecute = client.execute;
    client.execute = async function (query: any) {
      const result = await originalExecute.call(client, query);
      const sql = typeof query === 'string' ? query : query.sql;
      if (
        typeof sql === 'string' &&
        sql.includes('hr_payroll_public_financial_snapshot')
      )
        await change();
      return result;
    };
    try {
      await assert.rejects(() =>
        publishFinancialSnapshot(f.admin, {
          ...body,
          idempotencyKey: randomUUID(),
        })
      );
    } finally {
      client.execute = originalExecute;
    }
  }
  assert.equal(triggered, true);
  assert.deepEqual(
    await readPublishedFinancialSnapshot(f.contexts.worker!, f.original.id),
    before
  );
});

test('financial snapshot HTTP enforces session, company, confirmation and idempotency', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { POST } = await import('../src/routes/api/hr/payroll-adjustments');
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const f = await adjustmentRootFixture(),
    foreign = await fixture();
  const own = (await f.windowsGet(f.contexts.worker!, {
    view: 'payroll',
    scope: 'mine',
    id: f.original.id,
    settlementRepresentation: 'published_financial_v4',
  })) as PayrollWindowsDetail;
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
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
    return `${name}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  };
  const adminCookie = await cookie(f.admin.userId),
    workerCookie = await cookie(f.contexts.worker!.userId);
  const data = {
    id: f.original.id,
    publicationId: own.publication!.id,
    reason: 'Synthetic HTTP publication',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  };
  const request = (c?: string, companyId = f.admin.companyId, input = data) =>
    new Request('http://localhost:3000/api/hr/payroll-adjustments', {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        ...(c ? { cookie: c } : {}),
      },
      body: JSON.stringify({
        companyId,
        action: 'financialSnapshot.publish',
        data: input,
      }),
    });
  assert.equal((await POST({ request: request() })).status, 401);
  assert.equal((await POST({ request: request(workerCookie) })).status, 403);
  assert.equal(
    (await POST({ request: request(adminCookie, foreign.admin.companyId) }))
      .status,
    403
  );
  assert.notEqual(
    (
      await POST({
        request: request(adminCookie, f.admin.companyId, {
          ...data,
          confirmedRelease: false,
        }),
      })
    ).status,
    200
  );
  const first = await POST({ request: request(adminCookie) });
  assert.equal(first.status, 200);
  const second = await POST({ request: request(adminCookie) });
  assert.equal(second.status, 200);
  assert.deepEqual((await first.json()).data, (await second.json()).data);
});

test('legacy employee detail HTTP asks for upgrade consistently regardless of hidden adjustments', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { localizeHrError, genericHrError } =
    await import('../src/server/hr/error-localization');
  for (const locale of [
    'en',
    'zh',
    'bn',
    'ms',
    'th',
    'hi',
    'my',
    'ta',
  ] as const)
    assert.notEqual(
      localizeHrError(
        new Error('Update your client to view payroll details.'),
        locale
      ),
      genericHrError(locale)
    );
  const oldRoute = await import('../src/routes/api/hr/payroll-settlement');
  const windowsRoute = await import('../src/routes/api/hr/payroll-windows');
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const f = await adjustmentRootFixture(),
    foreign = await fixture();
  await f.pay(100000);
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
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
    return `${name}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  };
  const worker = await cookie(f.contexts.worker!.userId),
    other = await cookie(f.contexts.other!.userId),
    admin = await cookie(f.admin.userId);
  const req = (
    path: string,
    c: string,
    company = f.admin.companyId,
    representation?: string,
    view = 'payroll',
    scope = 'mine'
  ) =>
    new Request(
      `http://localhost:3000/api/hr/${path}?${new URLSearchParams({ companyId: company, id: f.original.id, scope, view, ...(representation ? { settlementRepresentation: representation } : {}) })}`,
      { headers: { cookie: c, 'x-hr-locale': 'zh' } }
    );
  const probe = async () => {
    const results = [];
    for (const [route, path] of [
      [oldRoute, 'payroll-settlement'],
      [windowsRoute, 'payroll-windows'],
    ] as const)
      for (const representation of [undefined, 'adjustments_v3']) {
        const response = await route.GET({
          request: req(path, worker, f.admin.companyId, representation),
        });
        assert.equal(response.status, 409);
        const body = await response.json();
        assert.equal(body.reasonCode, 'payroll_upgrade_required');
        assert.match(body.message, /更新/);
        results.push(body);
      }
    return results;
  };
  const expected = await probe();
  assert.equal(
    (
      await windowsRoute.GET({
        request: req(
          'payroll-windows',
          admin,
          f.admin.companyId,
          'adjustments_v3',
          'payroll',
          'management'
        ),
      })
    ).status,
    200
  );
  const v4Response = await windowsRoute.GET({
    request: req(
      'payroll-windows',
      worker,
      f.admin.companyId,
      'published_financial_v4'
    ),
  });
  assert.equal(v4Response.status, 200);
  const v4 = (await v4Response.json()).data;
  assert.equal(v4.settlementRepresentation, 'published_financial_v4');
  assert.equal(v4.publicVersionBasis, 'payroll_publication_revision');
  assert.equal(v4.paymentCount, null);
  assert.equal(v4.paymentCountAsOf, null);
  assert.equal(
    (await windowsRoute.GET({ request: req('payroll-windows', other) })).status,
    404
  );
  assert.equal(
    (
      await windowsRoute.GET({
        request: req('payroll-windows', worker, foreign.admin.companyId),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await windowsRoute.GET({
        request: req(
          'payroll-windows',
          worker,
          f.admin.companyId,
          undefined,
          'payrolls'
        ),
      })
    ).status,
    409
  );
  assert.equal(
    (
      await windowsRoute.GET({
        request: req(
          'payroll-windows',
          worker,
          f.admin.companyId,
          'published_financial_v4',
          'payrolls'
        ),
      })
    ).status,
    200
  );
  const draft = await f.draft(90000);
  assert.deepEqual(await probe(), expected);
  const approved = await f.approve(draft.row.id);
  assert.deepEqual(await probe(), expected);
  const pub = (await f.adjustment(f.admin, 'publication.publish', {
    id: approved.detail.id,
    version: approved.detail.version,
    calculationId: approved.detail.calculationId,
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  assert.deepEqual(await probe(), expected);
  await f.adjustment(f.admin, 'publication.withdraw', {
    id: pub.id,
    version: pub.version,
    reason: 'Synthetic withdrawal',
    idempotencyKey: randomUUID(),
  });
  assert.deepEqual(await probe(), expected);
  assert.equal(
    (
      await windowsRoute.GET({
        request: req(
          'payroll-windows',
          worker,
          f.admin.companyId,
          'published_financial_v4'
        ),
      })
    ).status,
    200
  );
});

test('financial snapshot rejects referenced publication withdrawn during read', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { publishFinancialSnapshot, readPublishedFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const correction = await f.revalue(90000);
  const pub = (await f.adjustment(f.admin, 'publication.publish', {
    id: correction.detail.id,
    version: correction.detail.version,
    calculationId: correction.detail.calculationId,
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  const own = (await f.windowsGet(f.contexts.worker!, {
    view: 'payroll',
    scope: 'mine',
    id: f.original.id,
    settlementRepresentation: 'published_financial_v4',
  })) as PayrollWindowsDetail;
  await publishFinancialSnapshot(f.admin, {
    id: f.original.id,
    publicationId: own.publication!.id,
    reason: 'Synthetic as-of disclosure',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  });
  const client = db().$client as any;
  let triggered = false;
  const change = async () => {
    if (triggered) return;
    triggered = true;
    await f.adjustment(f.admin, 'publication.withdraw', {
      id: pub.id,
      version: pub.version,
      reason: 'Concurrent synthetic withdrawal',
      idempotencyKey: randomUUID(),
    });
  };
  if (d1) {
    const originalPrepare = client.prepare;
    client.prepare = function (sql: string) {
      const statement = originalPrepare.call(client, sql);
      if (
        !sql.toLowerCase().startsWith('select') ||
        !sql.includes('hr_payroll_adjustment_publication')
      )
        return statement;
      const wrap = (value: any): any =>
        new Proxy(value, {
          get(target, property) {
            if (property === 'bind')
              return (...args: any[]) => wrap(target.bind(...args));
            if (property === 'all' || property === 'raw')
              return async (...args: any[]) => {
                const result = await target[property](...args);
                await change();
                return result;
              };
            const v = target[property];
            return typeof v === 'function' ? v.bind(target) : v;
          },
        });
      return wrap(statement);
    };
    try {
      await assert.rejects(() =>
        readPublishedFinancialSnapshot(f.contexts.worker!, f.original.id)
      );
    } finally {
      client.prepare = originalPrepare;
    }
  } else {
    const originalExecute = client.execute;
    client.execute = async function (query: any) {
      const result = await originalExecute.call(client, query);
      const sql = typeof query === 'string' ? query : query.sql;
      if (
        typeof sql === 'string' &&
        sql.includes('hr_payroll_adjustment_publication') &&
        sql.toLowerCase().startsWith('select')
      )
        await change();
      return result;
    };
    try {
      await assert.rejects(() =>
        readPublishedFinancialSnapshot(f.contexts.worker!, f.original.id)
      );
    } finally {
      client.execute = originalExecute;
    }
  }
  assert.equal(triggered, true);
  assert.equal(
    await readPublishedFinancialSnapshot(f.contexts.worker!, f.original.id),
    null
  );
});

test('employee V4 rejects a stale historical payroll warning when its count changes', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const f = await adjustmentRootFixture();
  const legacy = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2030-05',
    grossCents: 10000,
    otherDeductionsCents: 0,
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(await checkerFor(f.admin), 'payroll.approve', {
    id: legacy.id,
    version: 1,
    ruleReviewNote: 'Synthetic historical payroll review',
  });
  const request = {
    view: 'payrolls',
    scope: 'mine',
    settlementRepresentation: 'published_financial_v4',
  };
  const read = () => f.windowsGet(f.contexts.worker!, request);
  assert.equal(((await read()) as any).unsupportedLegacyCount, 1);
  const client = db().$client as any;
  const matches = (sql: string) =>
    /select\s+count\(\*\).*from\s+"?hr_payroll"?/i.test(sql);
  let injected = false;
  const change = async () => {
    if (injected) return;
    injected = true;
    await db()
      .update(hrPayroll)
      .set({ status: 'void' })
      .where(eq(hrPayroll.id, legacy.id));
  };
  if (d1) {
    const prepare = client.prepare,
      batch = client.batch;
    const wrapped = new WeakMap<object, any>();
    client.prepare = function (sql: string) {
      const stmt = prepare.call(client, sql);
      if (!matches(sql)) return stmt;
      const wrap = (target: any): any => {
        const proxy = new Proxy(target, {
          get(o, p) {
            if (p === 'bind') return (...args: any[]) => wrap(o.bind(...args));
            if (p === 'all' || p === 'raw')
              return async (...args: any[]) => {
                const result = await o[p](...args);
                await change();
                return result;
              };
            const value = o[p];
            return typeof value === 'function' ? value.bind(o) : value;
          },
        });
        wrapped.set(proxy, target);
        return proxy;
      };
      return wrap(stmt);
    };
    client.batch = function (statements: any[]) {
      return batch.call(
        client,
        statements.map((statement) => wrapped.get(statement) ?? statement)
      );
    };
    try {
      await assert.rejects(read, (e: any) => e.status === 409);
    } finally {
      client.prepare = prepare;
      client.batch = batch;
    }
  } else {
    const execute = client.execute;
    client.execute = async function (query: any) {
      const result = await execute.call(client, query);
      const sql = typeof query === 'string' ? query : query.sql;
      if (typeof sql === 'string' && matches(sql)) await change();
      return result;
    };
    try {
      await assert.rejects(read, (e: any) => e.status === 409);
    } finally {
      client.execute = execute;
    }
  }
  assert.equal(injected, true);
  assert.equal(((await read()) as any).unsupportedLegacyCount, 0);
});

test('employee V4 publication stays private across companies and withdrawal', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const a = await adjustmentRootFixture({ amount: 101234 });
  const b = await adjustmentRootFixture({ amount: 205678 });
  const secondCompanyPerson = await b.coreCommand(b.admin, 'person.save', {
    fullName: 'Synthetic second-company employee',
  });
  await b.coreCommand(b.admin, 'member.save', {
    email: `${a.ids.worker}@quantity-test.example`,
    role: 'employee',
    personId: secondCompanyPerson.id,
  });
  const { getContext } = await import('../src/modules/hr/core');
  const sameAccountOtherCompany = await getContext(a.ids.worker!, b.company.id);
  const list = {
    view: 'payrolls',
    scope: 'mine',
    settlementRepresentation: 'published_financial_v4',
  };
  const detail = { ...list, view: 'payroll', id: a.original.id };
  const own = (await a.windowsGet(
    a.contexts.worker!,
    detail
  )) as PayrollWindowsDetail;
  assert.equal(own.totals.netCents, 101234);
  const bPage = (await b.windowsGet(b.contexts.worker!, list)) as any;
  assert.ok(bPage.items.some((item: any) => item.id === b.original.id));
  assert.ok(bPage.items.every((item: any) => item.id !== a.original.id));
  await assert.rejects(() => b.windowsGet(b.contexts.worker!, detail));
  const sameAccountPage = (await b.windowsGet(
    sameAccountOtherCompany,
    list
  )) as any;
  assert.equal(sameAccountPage.total, 0);
  await assert.rejects(() => b.windowsGet(sameAccountOtherCompany, detail));
  await a.windows(a.admin, 'publication.withdraw', {
    publicationId: own.publication!.id,
    version: own.publication!.version,
    reason: 'Synthetic withdrawal',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(() => a.windowsGet(a.contexts.worker!, detail));
  const after = (await a.windowsGet(a.contexts.worker!, list)) as any;
  assert.ok(after.items.every((item: any) => item.id !== a.original.id));
  assert.equal(
    ((await b.windowsGet(b.contexts.worker!, list)) as any).items.some(
      (item: any) => item.id === b.original.id
    ),
    true
  );
});

test('employee V4 uses only public revisions, financial as-of counts and approval allocations', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { publishFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  const { mobilePayrolls } = await import('../src/modules/hr/mobile');
  const f = await adjustmentRootFixture({ advance: 10000 });
  await f.pay(40000);
  const ctx = f.contexts.worker!,
    raw = {
      scope: 'mine',
      id: f.original.id,
      settlementRepresentation: 'published_financial_v4',
    };
  const read = () =>
    f.windowsGet(ctx, {
      ...raw,
      view: 'payroll',
    }) as Promise<PayrollWindowsDetail>;
  const list = () =>
    f.windowsGet(ctx, {
      scope: 'mine',
      view: 'payrolls',
      settlementRepresentation: 'published_financial_v4',
    }) as Promise<any>;
  const before = await read();
  assert.equal(before.paymentCount, null);
  assert.equal(before.paymentCountAsOf, null);
  assert.equal(before.publicVersionBasis, 'payroll_publication_revision');
  assert.equal(before.version, before.publication?.revision);
  const page = await list();
  assert.equal(page.publicVersionBasis, 'payroll_publication_revision');
  assert.equal(page.settlementRepresentation, 'published_financial_v4');
  assert.equal(page.items[0].version, before.version);
  assert.equal('publicationCasVersionInternal' in page.items[0], false);
  assert.equal(page.unsupportedLegacyCount, 0);
  const emptyPage = (await f.windowsGet(ctx, {
    scope: 'mine',
    view: 'payrolls',
    page: 99,
    settlementRepresentation: 'published_financial_v4',
  })) as any;
  assert.equal(emptyPage.items.length, 0);
  assert.equal(emptyPage.publicVersionBasis, 'payroll_publication_revision');
  assert.equal(emptyPage.settlementRepresentation, 'published_financial_v4');
  const legacy = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2030-05',
    grossCents: 10000,
    otherDeductionsCents: 0,
    idempotencyKey: randomUUID(),
  });
  await f.operationsCommand(await checkerFor(f.admin), 'payroll.approve', {
    id: legacy.id,
    version: 1,
    ruleReviewNote: 'Synthetic legacy approval',
  });
  const withLegacy = await list();
  assert.equal(withLegacy.unsupportedLegacyCount, 1);
  assert.ok(withLegacy.items.every((x: any) => x.id !== legacy.id));
  await assert.rejects(
    () => f.windowsGet(ctx, { ...raw, id: legacy.id, view: 'payroll' }),
    /Historical payroll publication is unavailable/
  );
  const historical = (await f.windowsGet(ctx, {
    ...raw,
    view: 'historicalAllocations',
  })) as any;
  assert.equal(historical.basis, 'payroll_approval_snapshot');
  assert.equal(historical.settlementRepresentation, 'published_financial_v4');
  assert.equal(historical.items.length, 1);
  assert.equal(historical.items[0].amountCents, 10000);
  assert.equal('currentStatus' in historical.items[0], false);
  assert.equal('version' in historical.items[0], false);
  await assert.rejects(() =>
    f.windowsGet(ctx, { ...raw, view: 'allocations' })
  );
  await assert.rejects(
    () => mobilePayrolls(ctx, { scope: 'mine', id: f.original.id }),
    (e: any) => e.status === 409 && e.reasonCode === 'payroll_upgrade_required'
  );
  await assert.rejects(
    () =>
      f.windowsGet(ctx, {
        ...raw,
        view: 'payroll',
        settlementRepresentation: 'adjustments_v3',
      }),
    (e: any) => e.status === 409 && e.reasonCode === 'payroll_upgrade_required'
  );
  await publishFinancialSnapshot(f.admin, {
    id: f.original.id,
    publicationId: before.publication!.id,
    reason: 'Synthetic as-of disclosure',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  });
  const published = await read();
  assert.equal(published.paymentCount, 1);
  assert.equal(
    published.paymentCountAsOf,
    published.publishedFinancialSnapshot?.asOf
  );
  const { GET } = await import('../src/routes/api/hr/payroll-windows');
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: ctx.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const url = `http://localhost:3000/api/hr/payroll-windows?${new URLSearchParams({ companyId: f.admin.companyId, ...raw, view: 'payroll' })}`;
  const http = async () => {
    const response = await GET({
      request: new Request(url, { headers: { cookie } }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    const value = (await response.json()).data;
    value.currentPayment.observedAt = 0;
    return value;
  };
  const publishedHttp = await http();
  await f.revalue(90000);
  await f.pay(10000);
  const after = await read();
  assert.equal(after.version, published.version);
  assert.equal(after.paymentCount, published.paymentCount);
  assert.equal(after.paymentCountAsOf, published.paymentCountAsOf);
  assert.deepEqual(
    after.publishedFinancialSnapshot,
    published.publishedFinancialSnapshot
  );
  assert.deepEqual(await http(), publishedHttp);
  assert.equal((await list()).items[0].version, published.version);
  assert.deepEqual(
    (
      (await f.windowsGet(ctx, {
        ...raw,
        view: 'historicalAllocations',
      })) as any
    ).items,
    historical.items
  );
});

test('employee V4 remains stable when an unpublished payment occurs during the read', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { publishFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  const f = await adjustmentRootFixture();
  await f.pay(40000);
  const raw = {
    view: 'payroll',
    scope: 'mine',
    id: f.original.id,
    settlementRepresentation: 'published_financial_v4',
  };
  const first = (await f.windowsGet(
    f.contexts.worker!,
    raw
  )) as PayrollWindowsDetail;
  await publishFinancialSnapshot(f.admin, {
    id: f.original.id,
    publicationId: first.publication!.id,
    reason: 'Synthetic disclosed baseline',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  });
  const expected = (await f.windowsGet(
    f.contexts.worker!,
    raw
  )) as PayrollWindowsDetail;
  const client = db().$client as any;
  let triggered = false;
  const change = async () => {
    if (triggered) return;
    triggered = true;
    await f.pay(10000);
  };
  let value: PayrollWindowsDetail;
  if (d1) {
    const originalPrepare = client.prepare;
    client.prepare = function (sql: string) {
      const statement = originalPrepare.call(client, sql);
      if (
        !sql.toLowerCase().startsWith('select') ||
        !sql.includes('hr_payroll_public_financial_snapshot')
      )
        return statement;
      const wrap = (target: any): any =>
        new Proxy(target, {
          get(o, p) {
            if (p === 'bind') return (...args: any[]) => wrap(o.bind(...args));
            if (p === 'all' || p === 'raw')
              return async (...args: any[]) => {
                const result = await o[p](...args);
                await change();
                return result;
              };
            const v = o[p];
            return typeof v === 'function' ? v.bind(o) : v;
          },
        });
      return wrap(statement);
    };
    try {
      value = (await f.windowsGet(
        f.contexts.worker!,
        raw
      )) as PayrollWindowsDetail;
    } finally {
      client.prepare = originalPrepare;
    }
  } else {
    const originalExecute = client.execute;
    client.execute = async function (query: any) {
      const result = await originalExecute.call(client, query);
      const sql = typeof query === 'string' ? query : query.sql;
      if (
        typeof sql === 'string' &&
        sql.toLowerCase().startsWith('select') &&
        sql.includes('hr_payroll_public_financial_snapshot')
      )
        await change();
      return result;
    };
    try {
      value = (await f.windowsGet(
        f.contexts.worker!,
        raw
      )) as PayrollWindowsDetail;
    } finally {
      client.execute = originalExecute;
    }
  }
  assert.equal(triggered, true);
  assert.deepEqual(
    { ...value!, currentPayment: { ...value!.currentPayment, observedAt: 0 } },
    {
      ...expected,
      currentPayment: { ...expected.currentPayment, observedAt: 0 },
    }
  );
});

for (const view of ['payroll', 'payrolls'] as const)
  test(`employee V4 ${view} rejects withdrawal and republication during the read`, async () => {
    const f = await fixture(),
      row = await draft(f);
    await approve(f, row.id);
    await publish(f, row.id);
    const before = await detail(f, row.id, f.contexts.worker!, 'mine');
    let completed = false;
    const change = async () => {
      await command(f.admin, 'publication.withdraw', {
        publicationId: before.publication!.id,
        version: before.publication!.version,
        reason: 'Synthetic concurrent withdrawal',
        idempotencyKey: randomUUID(),
      });
      await publish(f, row.id);
      completed = true;
    };
    let failure: unknown;
    try {
      await afterWindowRead(
        () =>
          get(f.contexts.worker!, {
            view,
            scope: 'mine',
            ...(view === 'payroll' ? { id: row.id } : {}),
            settlementRepresentation: 'published_financial_v4',
          }),
        change
      );
    } catch (e) {
      failure = e;
    }
    assert.equal(
      completed,
      true,
      `concurrent publication change failed: ${String(failure)}`
    );
    assert.equal(
      (failure as { status?: number })?.status,
      409,
      'read must reject the changed publication with a conflict'
    );
    const after = await detail(f, row.id, f.contexts.worker!, 'mine');
    assert.notEqual(after.publication?.id, before.publication?.id);
  });

for (const view of [
  'lines',
  'sources',
  'timeProvenances',
  'timeSlices',
] as const)
  test(`employee V4 ${view} rejects withdrawal and republication during the section read`, async () => {
    const f = await fixture(),
      row = await draft(f);
    await approve(f, row.id);
    await publish(f, row.id);
    const before = await detail(f, row.id, f.contexts.worker!, 'mine');
    let completed = false;
    const change = async () => {
      await command(f.admin, 'publication.withdraw', {
        publicationId: before.publication!.id,
        version: before.publication!.version,
        reason: 'Synthetic concurrent withdrawal',
        idempotencyKey: randomUUID(),
      });
      await publish(f, row.id);
      completed = true;
    };
    let failure: unknown;
    try {
      await afterWindowRead(
        () =>
          get(f.contexts.worker!, {
            view,
            scope: 'mine',
            id: row.id,
            settlementRepresentation: 'published_financial_v4',
          }),
        change,
        /\bfrom\s+"?hr_payroll_calculation"?(?:\s|$)/i
      );
    } catch (e) {
      failure = e;
    }
    assert.equal(
      completed,
      true,
      `interleaving did not run: ${String(failure)}`
    );
    assert.equal(
      (failure as { status?: number })?.status,
      409,
      'section must reject changed publication'
    );
  });

test('employee section rejects person payslip access revoked immediately before the final guard', async () => {
  const f = await fixture(),
    row = await draft(f);
  await approve(f, row.id);
  await publish(f, row.id);
  const { hrPersonSelfAccess } =
    await import('../src/config/db/hr-core-schema');
  let revoked = false;
  const revoke = async () => {
    await db().insert(hrPersonSelfAccess).values({
      companyId: f.company.id,
      personId: f.person.id,
      payslipEnabled: false,
      version: 1,
      updatedAt: Date.now(),
    });
    revoked = true;
  };
  let failure: unknown;
  try {
    await afterWindowRead(
      () =>
        get(f.contexts.worker!, {
          view: 'lines',
          scope: 'mine',
          id: row.id,
          settlementRepresentation: 'published_financial_v4',
        }),
      revoke,
      /\bfrom\s+"?hr_payroll_publication"?(?:\s|$)[\s\S]*snapshot_json/i,
      true
    );
  } catch (e) {
    failure = e;
  }
  assert.equal(revoked, true, `revocation did not run: ${String(failure)}`);
  assert.equal((failure as { status?: number })?.status, 409);
});

test('employee historical allocations reject withdrawal and republication during the read', async () => {
  const f = await fixture(),
    row = await draft(f);
  await approve(f, row.id);
  await publish(f, row.id);
  const before = await detail(f, row.id, f.contexts.worker!, 'mine');
  let changed = false;
  const swap = async () => {
    await command(f.admin, 'publication.withdraw', {
      publicationId: before.publication!.id,
      version: before.publication!.version,
      reason: 'Synthetic concurrent withdrawal',
      idempotencyKey: randomUUID(),
    });
    await publish(f, row.id);
    changed = true;
  };
  let failure: unknown;
  try {
    await afterWindowRead(
      () =>
        get(f.contexts.worker!, {
          view: 'historicalAllocations',
          scope: 'mine',
          id: row.id,
          settlementRepresentation: 'published_financial_v4',
        }),
      swap,
      /^select\s+(?:(?!\bfrom\b)[\s\S])*?\bfrom\s+"?hr_payroll_publication"?(?:\s|$)/i
    );
  } catch (e) {
    failure = e;
  }
  assert.equal(changed, true, `interleaving did not run: ${String(failure)}`);
  assert.equal((failure as { status?: number })?.status, 409);
});

test('management section rejects a draft refreshed during the read', async () => {
  const f = await fixture(),
    row = await draft(f),
    value = intent(f);
  const next = await preview(f, value, {
    payrollId: row.id,
    expectedVersion: row.version,
  });
  let refreshed = false;
  const change = async () => {
    await command(f.admin, 'draft.refresh', {
      id: row.id,
      version: row.version,
      intent: value,
      expectedSourceFingerprint: next.sourceFingerprint,
      expectedIntentFingerprint: next.intentFingerprint,
      idempotencyKey: randomUUID(),
    });
    refreshed = true;
  };
  let failure: unknown;
  try {
    await afterWindowRead(
      () => get(f.admin, { view: 'lines', scope: 'management', id: row.id }),
      change,
      /\bfrom\s+"?hr_payroll_calculation"?(?:\s|$)/i
    );
  } catch (e) {
    failure = e;
  }
  assert.equal(refreshed, true, `refresh did not run: ${String(failure)}`);
  assert.equal((failure as { status?: number })?.status, 409);
});

for (const view of ['roundingAllocations', 'deferredAllowances'] as const)
  test(`employee ${view} rejects withdrawal and republication immediately before the final guard`, async () => {
    const f = await fixture(),
      row = await draft(f);
    await approve(f, row.id);
    await publish(f, row.id);
    const before = await detail(f, row.id, f.contexts.worker!, 'mine');
    let changed = false;
    const swap = async () => {
      await command(f.admin, 'publication.withdraw', {
        publicationId: before.publication!.id,
        version: before.publication!.version,
        reason: 'Synthetic withdrawal',
        idempotencyKey: randomUUID(),
      });
      await publish(f, row.id);
      changed = true;
    };
    let failure: unknown;
    try {
      await afterWindowRead(
        () =>
          get(f.contexts.worker!, {
            view,
            scope: 'mine',
            id: row.id,
            settlementRepresentation: 'published_financial_v4',
          }),
        swap,
        /\bfrom\s+"?hr_payroll_publication"?(?:\s|$)[\s\S]*snapshot_json/i,
        true
      );
    } catch (e) {
      failure = e;
    }
    assert.equal(changed, true, `interleaving did not run: ${String(failure)}`);
    assert.equal((failure as { status?: number })?.status, 409);
  });

test('employee section pages bind to the selected publication across separate requests', async () => {
  const f = await fixture(),
    row = await draft(f);
  await approve(f, row.id);
  await publish(f, row.id);
  const before = await detail(f, row.id, f.contexts.worker!, 'mine');
  const binding = {
    expectedPublicationId: before.publication!.id,
    expectedPublicationContentVersion: String(
      before.publication!.contentVersion
    ),
  };
  const params = {
    view: 'lines',
    scope: 'mine',
    id: row.id,
    calculationId: before.calculationId!,
    settlementRepresentation: 'published_financial_v4',
    ...binding,
  };
  const first = (await get(f.contexts.worker!, {
    ...params,
    page: 1,
    pageSize: 1,
  })) as any;
  assert.deepEqual(first.sectionReadStamp, {
    payrollId: row.id,
    publicationId: before.publication!.id,
    publicationContentVersion: before.publication!.contentVersion,
    calculationId: before.calculationId,
  });
  for (const view of ['roundingAllocations', 'deferredAllowances']) {
    const page = (await get(f.contexts.worker!, { ...params, view })) as any;
    assert.deepEqual(page.sectionReadStamp, first.sectionReadStamp);
  }
  await command(f.admin, 'publication.withdraw', {
    publicationId: before.publication!.id,
    version: before.publication!.version,
    reason: 'Synthetic withdrawal',
    idempotencyKey: randomUUID(),
  });
  await publish(f, row.id);
  await assert.rejects(
    () => get(f.contexts.worker!, { ...params, page: 2, pageSize: 1 }),
    (e: any) => e.status === 409
  );
  for (const view of ['roundingAllocations', 'deferredAllowances']) {
    await assert.rejects(
      () => get(f.contexts.worker!, { ...params, view }),
      (e: any) => e.status === 409
    );
  }
  const legacy = (await get(f.contexts.worker!, {
    view: 'lines',
    scope: 'mine',
    id: row.id,
    settlementRepresentation: 'published_financial_v4',
  })) as any;
  assert.ok(Array.isArray(legacy.items));
  assert.equal(legacy.sectionReadStamp, undefined);
});

test('management section pages bind to the selected payroll version', async () => {
  const f = await fixture(),
    row = await draft(f),
    value = intent(f);
  const params = {
    view: 'lines',
    scope: 'management',
    id: row.id,
    expectedPayrollVersion: String(row.version),
  };
  const first = (await get(f.admin, params)) as any;
  assert.equal(first.sectionReadStamp.payrollVersion, row.version);
  for (const view of [
    'roundingAllocations',
    'deferredAllowances',
    'calculations',
  ]) {
    const page = (await get(f.admin, { ...params, view })) as any;
    assert.equal(page.sectionReadStamp.payrollVersion, row.version);
  }
  const next = await preview(f, value, {
    payrollId: row.id,
    expectedVersion: row.version,
  });
  await command(f.admin, 'draft.refresh', {
    id: row.id,
    version: row.version,
    intent: value,
    expectedSourceFingerprint: next.sourceFingerprint,
    expectedIntentFingerprint: next.intentFingerprint,
    idempotencyKey: randomUUID(),
  });
  const latest = await detail(f, row.id);
  for (const view of ['lines', 'deferredAllowances']) {
    const historical = (await get(f.admin, {
      ...params,
      view,
      expectedPayrollVersion: String(latest.version),
      calculationId: first.sectionReadStamp.calculationId,
    })) as any;
    assert.equal(
      historical.sectionReadStamp.calculationId,
      first.sectionReadStamp.calculationId
    );
    assert.equal(historical.sectionReadStamp.payrollVersion, latest.version);
  }
  await assert.rejects(
    () => get(f.admin, params),
    (e: any) => e.status === 409
  );
  for (const view of [
    'roundingAllocations',
    'deferredAllowances',
    'calculations',
  ]) {
    await assert.rejects(
      () => get(f.admin, { ...params, view }),
      (e: any) => e.status === 409
    );
  }
});

test('employee V4 detail rejects a referenced correction withdrawal after reading the financial snapshot', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { publishFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const correction = await f.revalue(90000);
  const pub = (await f.adjustment(f.admin, 'publication.publish', {
    id: correction.detail.id,
    version: correction.detail.version,
    calculationId: correction.detail.calculationId,
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  const request = {
    view: 'payroll',
    scope: 'mine',
    id: f.original.id,
    settlementRepresentation: 'published_financial_v4',
  };
  const before = (await f.windowsGet(
    f.contexts.worker!,
    request
  )) as PayrollWindowsDetail;
  await publishFinancialSnapshot(f.admin, {
    id: f.original.id,
    publicationId: before.publication!.id,
    reason: 'Synthetic financial publication',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  });
  assert.ok(
    ((await f.windowsGet(f.contexts.worker!, request)) as PayrollWindowsDetail)
      .publishedFinancialSnapshot
  );
  const change = () =>
    f
      .adjustment(f.admin, 'publication.withdraw', {
        id: pub.id,
        version: pub.version,
        reason: 'Synthetic concurrent correction withdrawal',
        idempotencyKey: randomUUID(),
      })
      .then(() => {});
  await assert.rejects(
    () =>
      afterWindowRead(() => f.windowsGet(f.contexts.worker!, request), change),
    (e: any) => e.status === 409
  );
  assert.equal(
    ((await f.windowsGet(f.contexts.worker!, request)) as PayrollWindowsDetail)
      .publishedFinancialSnapshot,
    null
  );
});

test('employee V4 detail checks referenced correction at final publication read', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { publishFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  const f = await adjustmentRootFixture();
  await f.pay(100000);
  const c = await f.revalue(90000);
  const pub = (await f.adjustment(f.admin, 'publication.publish', {
    id: c.detail.id,
    version: c.detail.version,
    calculationId: c.detail.calculationId,
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  const request = {
    view: 'payroll',
    scope: 'mine',
    id: f.original.id,
    settlementRepresentation: 'published_financial_v4',
  };
  const own = (await f.windowsGet(
    f.contexts.worker!,
    request
  )) as PayrollWindowsDetail;
  await publishFinancialSnapshot(f.admin, {
    id: f.original.id,
    publicationId: own.publication!.id,
    reason: 'Synthetic public snapshot',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  });
  let completed = false;
  const change = async () => {
    await f.adjustment(f.admin, 'publication.withdraw', {
      id: pub.id,
      version: pub.version,
      reason: 'Final-read concurrent withdrawal',
      idempotencyKey: randomUUID(),
    });
    completed = true;
  };
  await assert.rejects(
    () =>
      beforeFinalPublicationRead(
        () => f.windowsGet(f.contexts.worker!, request),
        change
      ),
    (e: any) => e.status === 409
  );
  assert.equal(completed, true);
  assert.equal(
    ((await f.windowsGet(f.contexts.worker!, request)) as PayrollWindowsDetail)
      .publishedFinancialSnapshot,
    null
  );
});

test('employee V4 detail rejects membership revoked at final publication read', async () => {
  const f = await fixture(),
    row = await draft(f);
  await approve(f, row.id);
  await publish(f, row.id);
  const { hrMembership } = await import('../src/config/db/hr-core-schema');
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, f.contexts.worker!.membershipId));
  const request = {
    view: 'payroll',
    scope: 'mine',
    id: row.id,
    settlementRepresentation: 'published_financial_v4',
  };
  let completed = false;
  const change = async () => {
    await f.coreCommand(f.admin, 'member.save', {
      email: `${f.ids.worker}@quantity-test.example`,
      role: 'employee',
      personId: f.person.id,
      active: false,
      version: member.version,
    });
    completed = true;
  };
  await assert.rejects(
    () =>
      beforeFinalPublicationRead(
        () => get(f.contexts.worker!, request),
        change
      ),
    (e: any) => e.status === 409
  );
  assert.equal(completed, true);
});

test('WB01 explicit window draft/approval/publication/employee safe rounding and original acknowledgement receipt', async () => {
  const f = await fixture();
  const p = await measured('WB01.preview', () => preview(f));
  assert.equal(p.period.startOn, '2030-03-01');
  assert.equal(p.period.postingMonth, '2030-04');
  assert.equal(p.totals?.grossCents, 145161);
  const row = await measured('WB01.create', () => draft(f));
  await measured('WB01.approve', () => approve(f, row.id));
  const d = await detail(f, row.id);
  assert.equal(d.sourceCurrent, true);
  assert.equal(d.period.kind, 'regular_window');
  await publish(f, row.id);
  const own = await detail(f, row.id, f.contexts.worker!, 'mine');
  assert.equal(own.intent, null);
  assert.deepEqual(own.voidBlockerCodes, []);
  const lines = (await get(f.contexts.worker!, {
    view: 'lines',
    scope: 'mine',
    settlementRepresentation: 'published_financial_v4',
    id: row.id,
  })) as PayrollSettlementPage<PayrollWindowsLine>;
  assert.ok(lines.items[0]!.windowRounding);
  assert.equal(lines.items[0]!.windowRounding!.prior, null);
  assert.equal(lines.items[0]!.windowRounding!.cumulative, null);
  assert.equal(lines.items[0]!.managementReason, null);
  const ack = {
    publicationId: own.publication!.id,
    publicationVersion: own.publication!.contentVersion,
    acknowledgedRead: true,
    idempotencyKey: randomUUID(),
  };
  const result = await command(f.contexts.worker!, 'acknowledge', ack);
  await command(f.admin, 'publication.withdraw', {
    publicationId: own.publication!.id,
    version: own.publication!.version,
    reason: 'Synthetic withdrawal',
    idempotencyKey: randomUUID(),
  });
  assert.deepEqual(
    await oldCommand(f.contexts.worker!, 'acknowledge', ack),
    result
  );
  assert.deepEqual(
    await oldGet(f.contexts.worker!, {
      view: 'receipt',
      requestKey: ack.idempotencyKey,
    }),
    result
  );
  await assert.rejects(
    () => detail(f, row.id, f.contexts.worker!, 'mine'),
    /not found/
  );
});

test('WB02 two halves share one monthly component; stale draft rejects, refresh allocates remainder and inverse order is mandatory', async () => {
  const f = await fixture(1),
    a = await draft(f, intent(f, '2030-09-01', '2030-09-15')),
    b = await draft(f, intent(f, '2030-09-16', '2030-09-30'));
  const stale = await detail(f, b.id);
  await approve(f, a.id);
  assert.equal((await detail(f, b.id)).sourceCurrent, false);
  await assert.rejects(
    () =>
      command(f.contexts.finance!, 'approve', {
        id: b.id,
        version: stale.version,
        calculationId: stale.calculationId,
        expectedSourceFingerprint: stale.sourceFingerprint,
        reason: 'Stale',
        idempotencyKey: randomUUID(),
      }),
    /changed/
  );
  const i = intent(f, '2030-09-16', '2030-09-30'),
    p = await preview(f, i, { payrollId: b.id, expectedVersion: b.version });
  assert.equal(p.totals?.grossCents, 0);
  assert.equal(
    p.lines.items[0]!.windowRounding!.current.roundingAdjustmentCents,
    -1
  );
  await command(f.admin, 'draft.refresh', {
    id: b.id,
    version: b.version,
    intent: i,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  });
  await approve(f, b.id);
  const first = await detail(f, a.id);
  assert.equal(first.sourceCurrent, true);
  assert.equal(first.canVoid, false);
  assert.deepEqual(first.voidBlockerCodes, [
    'payroll_window_successor_allocation',
  ]);
  await assert.rejects(
    () =>
      command(f.contexts.finance!, 'void', {
        id: a.id,
        version: first.version,
        reason: 'Wrong reversal order',
        idempotencyKey: randomUUID(),
      }),
    /later monthly component/
  );
  const second = await detail(f, b.id);
  await command(f.contexts.finance!, 'void', {
    id: b.id,
    version: second.version,
    reason: 'Reverse tail',
    idempotencyKey: randomUUID(),
  });
  const reverse = (await command(f.contexts.finance!, 'voidAndReopen', {
    id: a.id,
    version: first.version,
    reason: 'Reverse and reopen',
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  const reopened = await detail(f, reverse.reopenedPayrollId!);
  assert.equal(reopened.sourceCurrent, true);
  assert.equal(reopened.period.windowId, first.period.windowId);
  await approve(f, reopened.id, f.admin);
  const heads = await db()
    .select()
    .from(hrPayrollMonthComponent)
    .where(eq(hrPayrollMonthComponent.companyId, f.company.id));
  assert.equal(heads.length, 1);
  assert.equal(heads[0]!.allocatedCents, 1);
});

test('WB03 actual coverage blocks cross-mode overlaps but same posting month and adjacent windows remain independent', async () => {
  const f = await fixture(),
    a = await draft(f);
  await assert.rejects(
    () => draft(f, intent(f, '2030-03-15', '2030-03-20')),
    /covers these actual dates/
  );
  await assert.rejects(
    () =>
      f.operationsCommand(f.admin, 'payroll.create', {
        personId: f.person.id,
        period: '2030-03',
        idempotencyKey: randomUUID(),
      }),
    /covers these actual dates/
  );
  const b = await draft(f, intent(f, '2030-03-16', '2030-03-31'));
  const list = (await get(f.admin, {
    view: 'payrolls',
    scope: 'management',
    postingMonth: '2030-04',
  })) as PayrollSettlementPage<PayrollWindowsDetail>;
  assert.equal(list.total, 2);
  assert.equal(new Set(list.items.map((i) => i.id)).size, 2);
  const c = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2030-05',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    () => draft(f, intent(f, '2030-05-01', '2030-05-02')),
    /covers these actual dates/
  );
  assert.ok(c.id && a.id && b.id);
});

test('finance can filter approved unavailable legacy payrolls without crossing tenants', async () => {
  const f = await fixture(),
    foreign = await fixture();
  const create = async (target: typeof f, period: string) =>
    target.operationsCommand(target.admin, 'payroll.create', {
      personId: target.person.id,
      period,
      grossCents: 50000,
      idempotencyKey: randomUUID(),
    });
  const approved = await create(f, '2030-05');
  await f.operationsCommand(await checkerFor(f.admin), 'payroll.approve', {
    id: approved.id,
    version: 1,
    ruleReviewNote: 'Synthetic review',
  });
  const draftLegacy = await create(f, '2030-06');
  const foreignApproved = await create(foreign, '2030-05');
  await foreign.operationsCommand(
    await checkerFor(foreign.admin),
    'payroll.approve',
    { id: foreignApproved.id, version: 1, ruleReviewNote: 'Synthetic review' }
  );
  const sourceDraft = await draft(f);
  const input = {
    view: 'payrolls',
    scope: 'management',
    legacyReview: 'approved_v1',
    settlementRepresentation: 'adjustments_v3',
  };
  for (const ctx of [f.admin, f.contexts.finance!]) {
    const page = (await get(ctx, input)) as any;
    assert.equal(page.legacyReview, 'approved_v1');
    assert.deepEqual(
      page.items.map((item: any) => item.id),
      [approved.id]
    );
    assert.ok(
      page.items.every(
        (item: any) =>
          ![draftLegacy.id, sourceDraft.id, foreignApproved.id].includes(
            item.id
          )
      )
    );
  }
  assert.equal(
    ((await get(f.admin, { ...input, postingMonth: '2030-06' })) as any).total,
    0
  );
  await assert.rejects(
    () => get(f.contexts.worker!, input),
    (e: any) => e.status === 403
  );
  await assert.rejects(
    () =>
      get(f.contexts.worker!, {
        ...input,
        scope: 'mine',
        settlementRepresentation: 'published_financial_v4',
      }),
    (e: any) => e.status === 400
  );
  await assert.rejects(
    () => get(f.admin, { ...input, legacyReview: 'unknown' }),
    (e: any) => e.status === 400
  );
});

test('coverage month keeps unknown windowless payrolls as candidates and gates old clients', async () => {
  const f = await fixture(),
    foreign = await fixture();
  const matching = await draft(f),
    outside = await draft(f, intent(f, '2030-05-01', '2030-05-15', '2030-06'));
  const legacy = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2029-11',
    grossCents: 50000,
    idempotencyKey: randomUUID(),
  });
  const other = await foreign.operationsCommand(
    foreign.admin,
    'payroll.create',
    {
      personId: foreign.person.id,
      period: '2029-11',
      grossCents: 50000,
      idempotencyKey: randomUUID(),
    }
  );
  const input = {
    view: 'payrolls',
    scope: 'management',
    coverageMonth: '2030-03',
    settlementRepresentation: 'adjustments_v3',
    coverageFilterSemantics: 'candidates_v1',
  };
  const result = (await get(
    f.admin,
    input
  )) as PayrollSettlementPage<PayrollWindowsDetail> & {
    coverageFilterSemantics?: string;
  };
  assert.equal(result.coverageFilterSemantics, 'candidates_v1');
  assert.deepEqual(
    new Set(result.items.map((i) => i.id)),
    new Set([matching.id, legacy.id])
  );
  assert.ok(
    !result.items.some((i) => i.id === outside.id || i.id === other.id)
  );
  const old = result.items.find((i) => i.id === legacy.id)!;
  assert.equal(old.period.kind, 'legacy_month');
  await assert.rejects(
    () => get(f.admin, { ...input, coverageFilterSemantics: undefined }),
    (e: any) => e.status === 409
  );
  await assert.rejects(
    () => get(f.admin, { ...input, coverageFilterSemantics: 'older' }),
    (e: any) => e.status === 409
  );
  const byPosting = (await get(f.admin, {
    ...input,
    postingMonth: '2029-11',
  })) as PayrollSettlementPage<PayrollWindowsDetail>;
  assert.deepEqual(
    byPosting.items.map((i) => i.id),
    [legacy.id]
  );
  const noKnown = (await get(f.admin, {
    ...input,
    coverageMonth: '2030-09',
  })) as PayrollSettlementPage<PayrollWindowsDetail>;
  assert.deepEqual(
    noKnown.items.map((i) => i.id),
    [legacy.id]
  );
  await assert.rejects(
    () => get(f.contexts.foreman!, input),
    (e: any) => e.status === 403
  );
  const [window] = await db()
    .select()
    .from(hrPayrollWindow)
    .where(eq(hrPayrollWindow.currentPayrollId, matching.id));
  await db()
    .update(hrPayrollWindow)
    .set({ personId: f.other.id })
    .where(eq(hrPayrollWindow.id, window.id));
  try {
    await assert.rejects(
      () => get(f.admin, { ...input, coverageMonth: '2030-09' }),
      (e: any) => e.status === 404 || e.status === 409
    );
  } finally {
    await db()
      .update(hrPayrollWindow)
      .set({ personId: f.person.id })
      .where(eq(hrPayrollWindow.id, window.id));
  }
});

test('WB04 immutable coverage and real three-month salary denominators; 32 days or hidden defaults rejected', async () => {
  const f = await fixture(310000),
    value = intent(f, '2030-01-31', '2030-03-02'),
    p = await preview(f, value);
  assert.equal(p.status, 'ready');
  assert.deepEqual(p.period.naturalMonths, ['2030-01', '2030-02', '2030-03']);
  assert.equal(p.totals!.grossCents, 340000);
  assert.equal(p.lines.total, 3);
  assert.equal(
    new Set(p.lines.items.map((l) => l.windowRounding!.naturalMonth)).size,
    3
  );
  const row = await draft(f, value);
  await assert.rejects(
    () =>
      preview(
        f,
        { ...value, window: { ...value.window, postingMonth: '2030-05' } },
        { payrollId: row.id, expectedVersion: row.version }
      ),
    /definition cannot change/
  );
  await assert.rejects(() => preview(f, intent(f, '2030-01-31', '2030-03-03')));
  const invalid: any = intent(f);
  delete invalid.window.fixedAllowancePosting;
  await assert.rejects(() => preview(f, invalid));
});

test('WB05 V1 upgrade gate only follows visibility and never leaks unposted or another employee window', async () => {
  const f = await fixture(),
    row = await draft(f);
  const mine = (await oldGet(f.contexts.worker!, {
    view: 'payrolls',
    scope: 'mine',
    settlementRepresentation: 'published_financial_v4',
  })) as { total: number };
  assert.equal(mine.total, 0);
  await assert.rejects(
    () =>
      oldGet(f.contexts.worker!, {
        view: 'payroll',
        scope: 'mine',
        id: row.id,
      }),
    /not found/
  );
  await assert.rejects(
    () => oldGet(f.admin, { view: 'payrolls', scope: 'management' }),
    (e: any) => e.reasonCode === 'payroll_upgrade_required'
  );
  await approve(f, row.id);
  await publish(f, row.id);
  await assert.rejects(
    () => oldGet(f.contexts.worker!, { view: 'payrolls', scope: 'mine' }),
    (e: any) => e.reasonCode === 'payroll_upgrade_required'
  );
  assert.equal(
    (
      (await oldGet(f.contexts.other!, {
        view: 'payrolls',
        scope: 'mine',
        settlementRepresentation: 'published_financial_v4',
        personId: f.person.id,
      })) as { total: number }
    ).total,
    0
  );
  const old = await f.operationsCommand(f.admin, 'payroll.create', {
    personId: f.other.id,
    period: '2030-06',
    idempotencyKey: randomUUID(),
  });
  const d = await detail(f, old.id);
  assert.equal(d.period.kind, 'legacy_month');
  assert.equal(d.period.scheduledPayOn, null);
  assert.equal(d.period.fixedAllowancePosting, null);
  assert.equal(d.roundingAllocationCount, 0);
});

test('WB06 competing overlapping drafts and same-head approvals cannot pass a read-before-write race', async () => {
  const f = await fixture(1),
    i = intent(f, '2030-09-01', '2030-09-15'),
    p = await preview(f, i);
  const payload = {
    intent: i,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
  };
  const race = await Promise.allSettled([
    command(f.admin, 'draft.create', {
      ...payload,
      idempotencyKey: randomUUID(),
    }),
    command(f.admin, 'draft.create', {
      ...payload,
      idempotencyKey: randomUUID(),
    }),
  ]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  const a = (
      race.find(
        (r) => r.status === 'fulfilled'
      ) as PromiseFulfilledResult<PayrollSettlementMutationResult>
    ).value,
    b = await draft(f, intent(f, '2030-09-16', '2030-09-30'));
  const [da, dd] = await Promise.all([detail(f, a.id), detail(f, b.id)]);
  const results = await Promise.allSettled(
    [da, dd].map((d) =>
      command(f.contexts.finance!, 'approve', {
        id: d.id,
        version: d.version,
        calculationId: d.calculationId,
        expectedSourceFingerprint: d.sourceFingerprint,
        reason: 'Racing exact heads',
        idempotencyKey: randomUUID(),
      })
    )
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const events = await db()
    .select()
    .from(hrPayrollComponentAllocation)
    .where(eq(hrPayrollComponentAllocation.companyId, f.company.id));
  assert.equal(events.length, 1);
  const rows = await db()
    .select()
    .from(hrPayroll)
    .where(
      and(
        eq(hrPayroll.companyId, f.company.id),
        eq(hrPayroll.status, 'approved')
      )
    );
  assert.equal(rows.length, 1);
});

test('WB07 approved missing allocation history fails closed without release or receipt; clean draft can void', async () => {
  const f = await fixture(),
    r = await draft(f);
  await approve(f, r.id);
  const d = await detail(f, r.id);
  await db()
    .update(hrPayrollMonthComponent)
    .set({ lastActiveAllocationId: null })
    .where(eq(hrPayrollMonthComponent.companyId, f.company.id));
  // The unified valuation chain now prevents deleting its referenced legacy
  // allocation. Assert that protection, then deliberately corrupt this isolated
  // fixture's new chain as well to retain the original missing-history probe.
  await assert.rejects(() =>
    db()
      .delete(hrPayrollComponentAllocation)
      .where(eq(hrPayrollComponentAllocation.payrollId, r.id))
  );
  await db()
    .update(hrPayrollMonthComponent)
    .set({ lastValuationEventId: null })
    .where(eq(hrPayrollMonthComponent.companyId, f.company.id));
  await db()
    .delete(hrPayrollValuationEvent)
    .where(eq(hrPayrollValuationEvent.payrollId, r.id));
  await db()
    .delete(hrPayrollComponentAllocation)
    .where(eq(hrPayrollComponentAllocation.payrollId, r.id));
  const requestKey = randomUUID();
  await assert.rejects(
    () =>
      command(f.contexts.finance!, 'void', {
        id: r.id,
        version: d.version,
        reason: 'Invalid missing allocation',
        idempotencyKey: requestKey,
      }),
    /allocation history/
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
    (await db().select().from(hrPayroll).where(eq(hrPayroll.id, r.id)))[0]!
      .status,
    'approved'
  );
  assert.ok(
    (
      await db()
        .select()
        .from(hrPayrollSourceClaim)
        .where(
          and(
            eq(hrPayrollSourceClaim.payrollId, r.id),
            eq(hrPayrollSourceClaim.status, 'active')
          )
        )
    ).length > 0
  );
  const other = await draft(f, intent(f, '2030-06-01', '2030-06-02'));
  await command(f.contexts.finance!, 'void', {
    id: other.id,
    version: other.version,
    reason: 'Clean draft',
    idempotencyKey: randomUUID(),
  });
  assert.equal((await detail(f, other.id)).status, 'void');
});

test('WB08 old financial actions keep separate same-posting-window obligations; paid window cannot void until reversal', async () => {
  const f = await fixture(),
    value = intent(f),
    a = await draft(f, value),
    b = await draft(f, intent(f, '2030-03-16', '2030-03-31'));
  await approve(f, b.id);
  const advance = await f.operationsCommand(f.admin, 'advance.create', {
    personId: f.person.id,
    amountCents: 1000,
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
  await f.operationsCommand(f.admin, 'payroll.allocate', {
    payrollId: a.id,
    advanceId: advance.id,
    amountCents: 1000,
    version: 1,
    advanceVersion: 3,
    idempotencyKey: randomUUID(),
  });
  const before = await detail(f, a.id),
    p = await preview(f, value, {
      payrollId: a.id,
      expectedVersion: before.version,
    });
  await command(f.admin, 'draft.refresh', {
    id: a.id,
    version: before.version,
    intent: value,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  });
  await approve(f, a.id);
  assert.equal((await detail(f, a.id)).sourceCurrent, true);
  const approved = await detail(f, a.id);
  const payment = await f.operationsCommand(f.admin, 'payment.create', {
    payrollId: a.id,
    version: approved.version,
    amountCents: 500,
    paidOn: '2030-04-20',
    method: 'cash',
    reference: 'PRIVATE synthetic reference',
    idempotencyKey: randomUUID(),
  });
  const paid = await detail(f, a.id);
  assert.equal(paid.currentPayment.paidCents, 500);
  assert.equal((await detail(f, b.id)).currentPayment.paidCents, 0);
  assert.equal(paid.canVoid, false);
  await assert.rejects(
    () =>
      command(f.contexts.finance!, 'void', {
        id: a.id,
        version: paid.version,
        reason: 'Paid',
        idempotencyKey: randomUUID(),
      }),
    /unpaid/
  );
  await f.operationsCommand(f.admin, 'payment.reverse', {
    id: payment.id,
    version: 1,
    occurredOn: '2030-04-20',
    reason: 'Synthetic reversal',
    idempotencyKey: randomUUID(),
  });
  await publish(f, a.id);
  await assert.rejects(() =>
    get(f.contexts.worker!, { view: 'payments', scope: 'mine', id: a.id })
  );
  const { publishFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  const mine = await detail(f, a.id, f.contexts.worker!, 'mine');
  await publishFinancialSnapshot(f.admin, {
    id: a.id,
    publicationId: mine.publication!.id,
    reason: 'Synthetic historical payment disclosure',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  });
  const disclosed = await detail(f, a.id, f.contexts.worker!, 'mine');
  assert.equal(disclosed.publishedFinancialSnapshot?.payments.length, 2);
  assert.ok(
    !JSON.stringify(disclosed.publishedFinancialSnapshot).includes(
      'PRIVATE synthetic reference'
    )
  );
});

test('WB09 final atomic head mutation rejects all approval side effects and keeps external competing change', async () => {
  const f = await fixture(1),
    a = await draft(f, intent(f, '2030-09-01', '2030-09-15'));
  await approve(f, a.id);
  const b = await draft(f, intent(f, '2030-09-16', '2030-09-30')),
    d = await detail(f, b.id),
    q = db() as any,
    original = q.batch;
  let injected = false;
  q.batch = async function (steps: unknown[]) {
    if (!injected) {
      injected = true;
      await q
        .update(hrPayrollMonthComponent)
        .set({ version: sql`${hrPayrollMonthComponent.version}+1` })
        .where(eq(hrPayrollMonthComponent.companyId, f.company.id));
    }
    return original.call(q, steps);
  };
  const requestKey = randomUUID();
  try {
    await assert.rejects(() =>
      command(f.contexts.finance!, 'approve', {
        id: b.id,
        version: d.version,
        calculationId: d.calculationId,
        expectedSourceFingerprint: d.sourceFingerprint,
        reason: 'Head changed at batch boundary',
        idempotencyKey: requestKey,
      })
    );
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(
    (await db().select().from(hrPayroll).where(eq(hrPayroll.id, b.id)))[0]!
      .status,
    'draft'
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollComponentAllocation)
        .where(eq(hrPayrollComponentAllocation.payrollId, b.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollSourceClaim)
        .where(eq(hrPayrollSourceClaim.payrollId, b.id))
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

test('WB10 V1 workspace upgrade does not block internal notifications or agent exact-range records', async () => {
  const f = await fixture(),
    row = await draft(f);
  await approve(f, row.id);
  const { getOperations } = await import('../src/modules/hr/operations');
  await assert.rejects(
    () => getOperations(f.admin),
    (e: any) => e.reasonCode === 'payroll_upgrade_required'
  );
  const timeOnly = await getOperations(f.admin, { finance: false });
  assert.equal(timeOnly.payrolls.length, 0);
  const { notificationCandidates } =
    await import('../src/server/hr/notifications/candidates');
  const notifications = await notificationCandidates(f.admin);
  const n = notifications.find((n) => n.sourceId === row.id)!;
  assert.equal(n.sourceType, 'payroll_window');
  assert.ok(
    n.data.date!.includes('2030-03-01') && n.data.date!.includes('2030-03-15')
  );
  assert.ok(!n.data.date!.includes('2030-04'));
  const { agentSnapshot, queryAgentRecords, getAgentRecord } =
    await import('../src/server/hr/agent-tools/records');
  const snapshot = await agentSnapshot(f.admin);
  const records = queryAgentRecords(f.admin, snapshot, {
    entity: 'payrolls',
    from: '2030-03-10',
    to: '2030-03-11',
  });
  assert.equal(records.total, 1);
  assert.equal(records.items[0]!.link.type, 'payroll_window');
  const precise = getAgentRecord(f.admin, snapshot, {
    entity: 'payrolls',
    id: row.id,
  });
  assert.equal(precise.record.actualStartOn, '2030-03-01');
  assert.equal(precise.record.actualEndOn, '2030-03-15');
  assert.equal(precise.record.postingMonth, '2030-04');
  assert.equal(precise.record.settlementKind, 'regular_window');
});

test('operations, assistant and reminders reject payroll windows linked to another worker, month or company', async () => {
  const f = await fixture(),
    otherCompany = await fixture();
  const row = await draft(f);
  await approve(f, row.id);
  const [payroll] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, row.id));
  assert.ok(payroll.windowId);
  const [original] = await db()
    .select()
    .from(hrPayrollWindow)
    .where(eq(hrPayrollWindow.id, payroll.windowId!));
  const { getOperations } = await import('../src/modules/hr/operations');
  const { agentSnapshot } =
    await import('../src/server/hr/agent-tools/records');
  const { notificationCandidates } =
    await import('../src/server/hr/notifications/candidates');
  const options = {
    payrollRepresentation: 'windows_v2' as const,
    settlementRepresentation: 'adjustments_v3' as const,
  };
  const before = await getOperations(f.admin, options);
  assert.equal(
    before.payrolls.find((p: any) => p.id === row.id)?.actualStartOn,
    original.startOn
  );
  try {
    for (const corrupt of [
      { personId: f.other.id },
      { postingMonth: '2030-05' },
      { companyId: otherCompany.company.id },
    ]) {
      await db()
        .update(hrPayrollWindow)
        .set(corrupt)
        .where(eq(hrPayrollWindow.id, original.id));
      const rejects = (error: any) =>
        error.status === 409 && /Payroll window not found/.test(error.message);
      await assert.rejects(() => getOperations(f.admin, options), rejects);
      await assert.rejects(
        () => getOperations(f.contexts.finance!, options),
        rejects
      );
      await assert.rejects(() => agentSnapshot(f.admin), rejects);
      await assert.rejects(() => notificationCandidates(f.admin), rejects);
      assert.equal(
        (await getOperations(f.admin, { finance: false })).payrolls.length,
        0
      );
      await db()
        .update(hrPayrollWindow)
        .set({
          companyId: original.companyId,
          personId: original.personId,
          postingMonth: original.postingMonth,
        })
        .where(eq(hrPayrollWindow.id, original.id));
    }
  } finally {
    await db()
      .update(hrPayrollWindow)
      .set({
        companyId: original.companyId,
        personId: original.personId,
        postingMonth: original.postingMonth,
      })
      .where(eq(hrPayrollWindow.id, original.id));
  }
  const recovered = await getOperations(f.admin, options);
  assert.equal(
    recovered.payrolls.find((p: any) => p.id === row.id)?.actualEndOn,
    original.endOn
  );
  assert.equal(
    (await getOperations(otherCompany.admin, options)).payrolls.length,
    0
  );
});

test('WB11 corrupted saved rounding cannot be read as employee or manager and cannot release a head', async () => {
  const f = await fixture(),
    r = await draft(f);
  await approve(f, r.id);
  await publish(f, r.id);
  const d = await detail(f, r.id);
  const [event] = await db()
    .select()
    .from(hrPayrollComponentAllocation)
    .where(eq(hrPayrollComponentAllocation.payrollId, r.id));
  assert.ok(event);
  const saved = JSON.parse(event.allocationJson);
  for (const corrupt of [
    {
      ...saved,
      current: {
        ...saved.current,
        allocatedCents: saved.current.allocatedCents + 1,
      },
    },
    { ...saved, naturalMonth: '2030-04' },
    { ...saved, prior: null },
    { ...saved, componentKey: 'different-component' },
    {},
  ]) {
    await db()
      .update(hrPayrollComponentAllocation)
      .set({ allocationJson: JSON.stringify(corrupt) })
      .where(eq(hrPayrollComponentAllocation.id, event.id));
    for (const scope of ['mine', 'management'])
      for (const view of ['lines', 'roundingAllocations'])
        await assert.rejects(
          () =>
            get(scope === 'mine' ? f.contexts.worker! : f.admin, {
              view,
              scope,
              ...(scope === 'mine'
                ? { settlementRepresentation: 'published_financial_v4' }
                : {}),
              id: r.id,
            }),
          /allocation history/
        );
    await assert.rejects(
      () =>
        command(f.contexts.finance!, 'void', {
          id: r.id,
          version: d.version,
          reason: 'Reject damaged allocation',
          idempotencyKey: randomUUID(),
        }),
      /allocation history/
    );
  }
  await db()
    .update(hrPayrollComponentAllocation)
    .set({ allocationJson: event.allocationJson })
    .where(eq(hrPayrollComponentAllocation.id, event.id));
  const { hrPayrollCalculationLine } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const [line] = await db()
    .select()
    .from(hrPayrollCalculationLine)
    .where(eq(hrPayrollCalculationLine.id, event.lineId));
  assert.ok(line);
  const value = JSON.parse(line.lineJson);
  await db()
    .update(hrPayrollCalculationLine)
    .set({ lineJson: JSON.stringify({ ...value, windowRounding: null }) })
    .where(eq(hrPayrollCalculationLine.id, line.id));
  await assert.rejects(
    () =>
      get(f.contexts.worker!, {
        view: 'lines',
        scope: 'mine',
        id: r.id,
        settlementRepresentation: 'published_financial_v4',
      }),
    /allocation history/
  );
  await db()
    .update(hrPayrollCalculationLine)
    .set({ lineJson: line.lineJson })
    .where(eq(hrPayrollCalculationLine.id, line.id));
  assert.equal(
    (
      (await get(f.contexts.worker!, {
        view: 'roundingAllocations',
        scope: 'mine',
        settlementRepresentation: 'published_financial_v4',
        id: r.id,
      })) as { total: number }
    ).total,
    1
  );
});

test('WB12 original approval receipt survives V1 upgrade routing and changed sources, but never revoked actor permissions', async () => {
  const f = await fixture(),
    r = await draft(f),
    d = await detail(f, r.id);
  const payload = {
    id: r.id,
    version: d.version,
    calculationId: d.calculationId,
    expectedSourceFingerprint: d.sourceFingerprint,
    reason: 'Explicit approval',
    idempotencyKey: randomUUID(),
  };
  const result = await command(f.contexts.finance!, 'approve', payload);
  assert.deepEqual(
    await oldCommand(f.contexts.finance!, 'approve', payload),
    result
  );
  const { hrMembership } = await import('../src/config/db/hr-core-schema');
  const [member] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, f.contexts.finance!.membershipId));
  assert.ok(member);
  await f.coreCommand(f.admin, 'member.save', {
    id: member.id,
    version: member.version,
    email: `${f.ids.finance}@quantity-test.example`,
    role: 'finance',
    personId: null,
    active: false,
  });
  await assert.rejects(
    () =>
      oldGet(f.contexts.finance!, {
        view: 'receipt',
        requestKey: payload.idempotencyKey,
      }),
    (e: any) => e.name === 'HrError' && e.status === 403
  );
  await assert.rejects(
    () => command(f.contexts.finance!, 'approve', payload),
    (e: any) => e.name === 'HrError' && e.status === 403
  );
});

function template(bankId = 'DBS') {
  return {
    templateId: 'synthetic-qa-only',
    specVersion: 'TEST-1',
    bankId,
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
}
function profileInput() {
  return {
    bankId: 'DBS',
    label: 'Fictional payroll account',
    debitAccount: '001234567890',
    debitAccountName: 'Fictional Employer',
    debitBankBic: 'DBSSSGSGXXX',
    organisationId: 'TESTCO',
    formatProfile: template(),
    companyConfirmed: true,
    confirmationReference: 'QA-only format evidence',
    enabled: true,
    idempotencyKey: randomUUID(),
  };
}

test('WB13 two approved windows for one posting month export separate immutable bank instructions without recording payment or allowing bypasses', async () => {
  mock.timers.setTime(new Date('2030-04-20T04:00:00Z').getTime());
  const f = await fixture(),
    { bankExportCommand, downloadBankExport } =
      await import('../src/modules/hr/bank-export');
  const profile = await bankExportCommand(
    f.admin,
    'profile.save',
    profileInput()
  );
  const beneficiary = await bankExportCommand(f.admin, 'beneficiary.save', {
    personId: f.person.id,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '009876543210',
    accountName: 'Synthetic Worker',
    idempotencyKey: randomUUID(),
  });
  // Maker-checker: another user confirms the account before it can be paid.
  await bankExportCommand(await checkerFor(f.admin), 'beneficiary.confirm', {
    id: beneficiary.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const a = await draft(f),
    b = await draft(f, intent(f, '2030-03-16', '2030-03-31'));
  await approve(f, a.id);
  const stale = await detail(f, b.id),
    i = intent(f, '2030-03-16', '2030-03-31'),
    p = await preview(f, i, {
      payrollId: b.id,
      expectedVersion: stale.version,
    });
  await command(f.admin, 'draft.refresh', {
    id: b.id,
    version: stale.version,
    intent: i,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  });
  await approve(f, b.id);
  const batch = await bankExportCommand(f.admin, 'batch.create', {
    profileId: profile.id,
    payrollIds: [a.id, b.id],
    paymentDate: '2030-04-20',
    reference: 'QA ONLY explicit windows',
    idempotencyKey: randomUUID(),
  });
  const { hrPayrollPaymentItem, hrPayrollPaymentBatch, hrBankExportArtifact } =
    await import('../src/config/db/hr-bank-export-schema');
  const items = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  assert.equal(items.length, 2);
  assert.equal(
    new Set(
      items.map((r: typeof hrPayrollPaymentItem.$inferSelect) => r.payrollId)
    ).size,
    2
  );
  assert.equal(
    items.reduce(
      (sum: number, r: typeof hrPayrollPaymentItem.$inferSelect) =>
        sum + r.amountCents,
      0
    ),
    300000
  );
  const byPayroll = new Map<string, typeof hrPayrollPaymentItem.$inferSelect>(
    items.map((r: typeof hrPayrollPaymentItem.$inferSelect) => [r.payrollId, r])
  );
  assert.equal(byPayroll.get(a.id)?.amountCents, 145161);
  assert.equal(byPayroll.get(b.id)?.amountCents, 154839);
  assert.ok(
    items.every(
      (r: typeof hrPayrollPaymentItem.$inferSelect) =>
        r.personId === f.person.id
    )
  );
  const [prepared] = await db()
    .select()
    .from(hrPayrollPaymentBatch)
    .where(eq(hrPayrollPaymentBatch.id, batch.id));
  assert.equal(prepared.itemCount, 2);
  assert.equal(prepared.totalAmountCents, 300000);
  const exportInput = {
    id: batch.id,
    version: prepared.version,
    idempotencyKey: randomUUID(),
  };
  const exported = await bankExportCommand(
    f.admin,
    'batch.export',
    exportInput
  );
  assert.ok(exported.artifactId);
  const artifactRows = () =>
    db()
      .select()
      .from(hrBankExportArtifact)
      .where(eq(hrBankExportArtifact.batchId, batch.id));
  const artifacts = await artifactRows();
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].recordCount, 2);
  assert.equal(artifacts[0].totalAmountCents, 300000);
  const frozenArtifact = JSON.stringify(artifacts[0]);
  const downloaded = await downloadBankExport(f.admin, exported.artifactId!);
  const bytes = Buffer.from(downloaded.contentBase64, 'base64');
  const expected = [
    `${byPayroll.get(a.id)!.id},OCBCSGSGXXX,009876543210,1451.61,Synthetic Worker`,
    `${byPayroll.get(b.id)!.id},OCBCSGSGXXX,009876543210,1548.39,Synthetic Worker`,
    '',
  ].join('\r\n');
  assert.deepEqual(bytes, Buffer.from(expected, 'ascii'));
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    downloaded.checksum
  );
  assert.equal(downloaded.checksum, artifacts[0].checksum);
  const replay = await bankExportCommand(f.admin, 'batch.export', exportInput);
  const reExport = await bankExportCommand(f.admin, 'batch.export', {
    ...exportInput,
    idempotencyKey: randomUUID(),
  });
  assert.equal(replay.artifactId, exported.artifactId);
  assert.equal(reExport.artifactId, exported.artifactId);
  const downloadedAgain = await downloadBankExport(
    f.admin,
    exported.artifactId!
  );
  assert.equal(downloadedAgain.contentBase64, downloaded.contentBase64);
  const afterArtifacts = await artifactRows();
  assert.equal(afterArtifacts.length, 1);
  assert.equal(JSON.stringify(afterArtifacts[0]), frozenArtifact);
  const [afterBatch] = await db()
    .select()
    .from(hrPayrollPaymentBatch)
    .where(eq(hrPayrollPaymentBatch.id, batch.id));
  assert.equal(afterBatch.snapshotEncrypted, prepared.snapshotEncrypted);
  const { hrPayment } = await import('../src/config/db/hr-operations-schema');
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.companyId, f.company.id))
    ).length,
    0
  );
  for (const id of [a.id, b.id]) {
    const d = await detail(f, id);
    assert.equal(d.currentPayment.availableToPayCents, 0);
    assert.equal(d.canVoid, false);
    const [payroll] = await db()
      .select()
      .from(hrPayroll)
      .where(eq(hrPayroll.id, id));
    assert.equal(payroll.paidCents, 0);
    assert.equal(payroll.bankReservedCents, byPayroll.get(id)!.amountCents);
    await assert.rejects(
      () =>
        command(f.contexts.finance!, 'void', {
          id,
          version: d.version,
          reason: 'Cannot bypass reservation',
          idempotencyKey: randomUUID(),
        }),
      /bank reservations/
    );
    await assert.rejects(() =>
      f.operationsCommand(f.admin, 'payment.create', {
        payrollId: id,
        version: d.version,
        amountCents: 1,
        paidOn: '2030-04-20',
        method: 'cash',
        reference: '',
        idempotencyKey: randomUUID(),
      })
    );
  }
});

test('WB14 employee receipt and publication reads reject changed person binding without changing original acknowledgement', async () => {
  const f = await fixture(),
    r = await draft(f);
  await approve(f, r.id);
  await publish(f, r.id);
  const d = await detail(f, r.id, f.contexts.worker!, 'mine');
  const data = {
    publicationId: d.publication!.id,
    publicationVersion: d.publication!.contentVersion,
    acknowledgedRead: true,
    idempotencyKey: randomUUID(),
  };
  const ack = await command(f.contexts.worker!, 'acknowledge', data);
  const { hrMembership } = await import('../src/config/db/hr-core-schema'),
    { getContext } = await import('../src/modules/hr/core');
  const [m] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.id, f.contexts.worker!.membershipId));
  assert.ok(m);
  const unbound = await f.coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic unbound receipt target',
    status: 'active',
  });
  await f.coreCommand(f.admin, 'member.save', {
    id: m.id,
    version: m.version,
    email: `${f.ids.worker}@quantity-test.example`,
    role: 'employee',
    personId: unbound.id,
    active: true,
  });
  const rebound = await getContext(f.ids.worker!, f.company.id);
  await assert.rejects(
    () => get(rebound, { view: 'receipt', requestKey: data.idempotencyKey }),
    /not found/
  );
  await assert.rejects(
    () => command(rebound, 'acknowledge', data),
    /not found/
  );
  await assert.rejects(() => detail(f, r.id, rebound, 'mine'), /not found/);
  const { hrPayrollAcknowledgement } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollAcknowledgement)
        .where(
          eq(
            hrPayrollAcknowledgement.id,
            (ack as PayrollSettlementMutationResult).id
          )
        )
    ).length,
    1
  );
});
