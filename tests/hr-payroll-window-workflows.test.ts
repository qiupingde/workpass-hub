import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type { AttendanceCorrection } from '../src/config/hr/attendance';
import type {
  EntitlementAccountSummary,
  EntitlementGrantPreview,
  EntitlementMutationResult,
  LeaveRevocation,
} from '../src/config/hr/leave-entitlements';
import type { LeavePolicyDefinition } from '../src/config/hr/leave-management';
import type { PayrollSettlementMutationResult } from '../src/config/hr/payroll-settlement';
import type {
  PayrollWindowsDetail,
  PayrollWindowsIntent,
  PayrollWindowsPreview,
} from '../src/config/hr/payroll-windows';
import type {
  TimeBatchDetail,
  TimeBatchItem,
  TimeBatchPage,
  TimeBatchUnitResult,
} from '../src/config/hr/time-batches';
import { measureD1, type D1Metrics } from './helpers/d1-metrics';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { quantityFixture } from './helpers/hr-work-quantities-fixture';

// Only isolated synthetic service fixtures. No production or HTTP database is read.
const directory = await mkdtemp(join(tmpdir(), 'workpass-window-workflows-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-window-workflows-only',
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
const d1 = process.env.HR_PAYROLL_WINDOW_WORKFLOWS_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const meter = d1 ? measureD1((globalThis as any).__CF_ENV__.DB) : undefined;
if (meter) (globalThis as any).__CF_ENV__.DB = meter.binding;
const measurements: D1Metrics[] = [];
const { db } = await import('../src/core/db');
const { payrollWindowsCommand: payroll, getPayrollWindows } =
  await import('../src/modules/hr/payroll-windows');
const { payrollSettlementCommand: oldPayroll } =
  await import('../src/modules/hr/payroll-settlement');
const { attendanceCommand: attendance, getAttendance } =
  await import('../src/modules/hr/attendance');
const { daySource } = await import('../src/modules/hr/attendance/reads');
const { timeBatchCommand: batch, getTimeBatches } =
  await import('../src/modules/hr/time-batches');
const { leaveManagementCommand: manage, preview: leavePreview } =
  await import('../src/modules/hr/leave-management');
const { leaveCommand } = await import('../src/modules/hr/leave');
const { leaveEntitlementCommand: entitlement, getLeaveEntitlements } =
  await import('../src/modules/hr/leave-entitlements');
const { hrTimesheet, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { hrAttendanceCorrection, hrAttendanceEvent } =
  await import('../src/config/db/hr-attendance-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { hrLeavePolicy } =
  await import('../src/config/db/hr-leave-management-schema');
after(async () => {
  if (process.env.HR_PAYROLL_WINDOW_WORKFLOWS_METRICS_PATH)
    await writeFile(
      process.env.HR_PAYROLL_WINDOW_WORKFLOWS_METRICS_PATH,
      JSON.stringify(
        {
          provider: d1 ? 'local-workerd-d1' : 'sqlite',
          scope:
            'isolated service workflows; not HTTP authentication or production CPU',
          measurements,
        },
        null,
        2
      )
    );
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
async function measured<T>(name: string, action: () => Promise<T>) {
  if (!meter) return action();
  const { result, metrics } = await meter.run(name, action);
  measurements.push(metrics);
  assert.ok(metrics.maxBindingsPerStatement <= 100, name);
  return result;
}
type Fixture = Awaited<ReturnType<typeof quantityFixture>>;
async function payrollPolicy(f: Fixture, personId = f.person.id) {
  await f.coreCommand(f.admin, 'employment.save', {
    personId,
    employerName: 'Synthetic workflow employer',
    startOn: '2020-01-01',
    endOn: '2099-12-31',
    status: 'ended',
  });
  const definition = monthlyPayrollPolicy();
  definition.effectiveFrom = '2020-01-01';
  const p = (await oldPayroll(f.admin, 'policy.save', {
    personId,
    definition,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await oldPayroll(f.admin, 'policy.publish', {
    id: p.id,
    version: p.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
}
async function fixture() {
  const f = await quantityFixture();
  await payrollPolicy(f);
  return f;
}
async function approveWindow(
  f: Fixture,
  startOn = '2026-05-01',
  endOn = '2026-05-15',
  postingMonth = '2026-06',
  personId = f.person.id
) {
  const intent: PayrollWindowsIntent = {
    personId,
    window: {
      kind: 'regular',
      startOn,
      endOn,
      postingMonth,
      scheduledPayOn: `${postingMonth}-20`,
      fixedAllowancePosting: 'month_end',
    },
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    absenceDays: [],
    manualLines: [],
    employeeNote: 'Synthetic workflow',
    managementNote: '',
  };
  const p = (await payroll(f.admin, 'preview', {
    intent,
  })) as PayrollWindowsPreview;
  assert.equal(p.status, 'ready', JSON.stringify(p.issues));
  const saved = (await payroll(f.admin, 'draft.create', {
    intent,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  const detail = (await getPayrollWindows(f.admin, {
    view: 'payroll',
    id: saved.id,
    scope: 'management',
  })) as PayrollWindowsDetail;
  await payroll(f.contexts.finance!, 'approve', {
    id: detail.id,
    version: detail.version,
    calculationId: detail.calculationId,
    expectedSourceFingerprint: detail.sourceFingerprint,
    reason: 'Independent synthetic approval',
    idempotencyKey: randomUUID(),
  });
  return saved;
}
async function correction(f: Fixture, date: string) {
  const sessionKey = randomUUID();
  return attendance(f.contexts.worker!, 'correction.submit', {
    personId: f.person.id,
    businessDate: date,
    sourceFingerprint: (await daySource(f.contexts.worker!, f.person.id, date))
      .fingerprint,
    operations: ['clock_in', 'clock_out'].map((eventKind, index) => ({
      kind: 'add_event',
      clientRef: randomUUID(),
      sessionKey,
      eventKind,
      siteId: f.site.id,
      occurredAt: Date.parse(`${date}T${index ? '10' : '09'}:00:00+08:00`),
    })),
    reason: 'Synthetic historical work',
    attachmentIds: [],
    idempotencyKey: randomUUID(),
  }) as Promise<{ id: string }>;
}
const correctionDecision = (id: string, decision = 'approved') => ({
  id,
  version: 1,
  decision,
  reason: 'Synthetic independent review',
  idempotencyKey: randomUUID(),
});

test('WW01 attendance correction protects actual window dates, allows later/posting dates, and preserves pending evidence on blocked approval', async () => {
  const f = await fixture(),
    pending = await correction(f, '2026-05-11');
  await approveWindow(f);
  await assert.rejects(
    correction(f, '2026-05-10'),
    /submitted|approved|payroll|protect/i
  );
  const body = correctionDecision(pending.id);
  await assert.rejects(
    attendance(f.admin, 'correction.review', body),
    /submitted|approved|payroll|protect/i
  );
  assert.equal(
    (
      (await getAttendance(f.admin, {
        view: 'correction',
        id: pending.id,
      })) as AttendanceCorrection
    ).status,
    'pending'
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceEvent)
        .where(eq(hrAttendanceEvent.companyId, f.company.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, body.idempotencyKey))
    ).length,
    0
  );
  await attendance(
    f.admin,
    'correction.review',
    correctionDecision(pending.id, 'rejected')
  );
  for (const date of ['2026-05-20', '2026-06-10']) {
    const row = await correction(f, date),
      request = correctionDecision(row.id);
    const result = await measured(`correction-approve-${date}`, () =>
      attendance(f.admin, 'correction.review', request)
    );
    assert.deepEqual(
      await attendance(f.admin, 'correction.review', request),
      result
    );
    assert.equal(
      (
        (await getAttendance(f.admin, {
          view: 'correction',
          id: row.id,
        })) as AttendanceCorrection
      ).status,
      'approved'
    );
  }
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceEvent)
        .where(eq(hrAttendanceEvent.companyId, f.company.id))
    ).length,
    4
  );
});

const template = {
  startTime: '09:00',
  endTime: '10:00',
  breakMinutes: 0,
  normalMinutes: 60,
  otMinutes: 0,
  remark: 'Synthetic batch workflow',
};
const batchDetail = (f: Fixture, id: string) =>
  getTimeBatches(f.admin, { view: 'batch', id }) as Promise<TimeBatchDetail>;
async function createBatch(
  f: Fixture,
  date: string,
  personIds = [f.person.id]
) {
  const row = (await batch(f.admin, 'batch.create', {
    siteId: f.site.id,
    date,
    selection: { mode: 'explicit', personIds },
    template,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  let b = await batchDetail(f, row.id);
  for (let i = 0; !b.previewComplete; i++) {
    assert.ok(i < 3);
    await batch(f.admin, 'batch.preview', {
      id: row.id,
      version: b.version,
      idempotencyKey: randomUUID(),
    });
    b = await batchDetail(f, row.id);
  }
  return b;
}
async function unitInput(f: Fixture, id: string) {
  const b = await batchDetail(f, id),
    u = b.units[0];
  return {
    id,
    version: b.version,
    unitId: u.id,
    unitRevision: u.revision,
    expectedInputHash: u.inputHash,
    idempotencyKey: randomUUID(),
  };
}
test('WW02 batch preview and atomic save share actual coverage; an intervening payroll rolls back every member and preserves blocked replay', async () => {
  const f = await fixture();
  await approveWindow(f);
  const blocked = await createBatch(f, '2026-05-10');
  assert.equal(blocked.errorCount, 1);
  const denied = (await batch(
    f.admin,
    'unit.save',
    await unitInput(f, blocked.id)
  )) as TimeBatchUnitResult;
  assert.equal(denied.outcome, 'blocked');
  assert.ok(denied.issues.some((i) => i.code === 'payroll_frozen'));
  for (const date of ['2026-05-20', '2026-06-10']) {
    const b = await createBatch(f, date);
    assert.equal(b.errorCount, 0);
    assert.equal(
      (
        (await batch(
          f.admin,
          'unit.save',
          await unitInput(f, b.id)
        )) as TimeBatchUnitResult
      ).outcome,
      'committed'
    );
    assert.equal(
      (
        (await batch(
          f.admin,
          'unit.submit',
          await unitInput(f, b.id)
        )) as TimeBatchUnitResult
      ).outcome,
      'committed'
    );
  }
  await payrollPolicy(f, f.other.id);
  await f.coreCommand(f.admin, 'assignment.save', {
    personId: f.other.id,
    siteId: f.site.id,
    startOn: '2020-01-01',
    endOn: '2099-12-31',
    foremanUserId: f.ids.foreman,
  });
  const b = await createBatch(f, '2026-05-25', [f.person.id, f.other.id]);
  const listed = (await getTimeBatches(f.admin, {
    view: 'items',
    id: b.id,
    pageSize: 50,
  })) as TimeBatchPage<TimeBatchItem>;
  const protectedId = listed.items.at(-1)!.personId!;
  const request = await unitInput(f, b.id),
    q = db(),
    original = q.batch;
  let injected = false;
  // Deterministic writer seam; payroll approval and the rejected batch both run real SQL.
  q.batch = async function (statements: any[]) {
    if (
      !injected &&
      statements.some(
        (s) =>
          typeof s?.toSQL === 'function' &&
          /^insert|^update/i.test(s.toSQL().sql)
      )
    ) {
      injected = true;
      await approveWindow(
        f,
        '2026-05-25',
        '2026-05-25',
        '2026-07',
        protectedId
      );
    }
    return original.call(q, statements);
  };
  let result: TimeBatchUnitResult;
  try {
    result = (await batch(
      f.admin,
      'unit.save',
      request
    )) as TimeBatchUnitResult;
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(result!.outcome, 'blocked');
  assert.ok(result!.issues.some((i) => i.code === 'payroll_frozen'));
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimesheet)
        .where(
          and(
            eq(hrTimesheet.companyId, f.company.id),
            eq(hrTimesheet.date, '2026-05-25')
          )
        )
    ).length,
    0
  );
  assert.deepEqual(await batch(f.admin, 'unit.save', request), result!);
  const after = (await getTimeBatches(f.admin, {
    view: 'items',
    id: b.id,
    pageSize: 50,
  })) as TimeBatchPage<TimeBatchItem>;
  assert.ok(
    after.items.every((i) => i.target === null && i.status === 'input')
  );
});

async function fundedFixture() {
  const f = await fixture();
  const definition: LeavePolicyDefinition = {
    code: 'WINDOW-FUNDING',
    name: 'Synthetic window funding',
    leaveType: 'other',
    dailyMinutes: 480,
    dayStartTime: '09:00',
    workWeek: [1, 2, 3, 4, 5, 6, 7],
    entitlementMode: 'manual',
    annualGrantMinutes: 0,
    monthlyAccrualMinutes: 0,
    allowNegative: false,
    allowedUnits: ['day'],
    funding: {
      kind: 'entitlement_lots',
      unit: 'minute',
      grantTicks: 0,
      grantStartOn: '2026-01-01',
      automaticExpiry: { kind: 'none' },
      carry: {
        enabled: false,
        ratioBasisPoints: 0,
        capTicks: 0,
        validMonths: 1,
        maxGenerations: 0,
      },
      manualSourceKind: 'manual_confirmation',
      electionGroup: 'synthetic',
      applicabilityNote: 'Synthetic explicit minute entitlement',
    },
  };
  const saved = await manage(f.admin, 'policy.save', {
    definition,
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'policy.publish', {
    id: saved.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const [policy] = await db()
    .select()
    .from(hrLeavePolicy)
    .where(eq(hrLeavePolicy.id, saved.id));
  const flow = await manage(f.admin, 'workflow.save', {
    definition: {
      name: 'Independent HR',
      routes: [
        {
          name: 'All',
          leaveTypes: [],
          steps: [{ name: 'HR', mode: 'any', approvers: { kind: 'hr' } }],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await manage(f.admin, 'workflow.publish', {
    id: flow.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const input = {
    personId: f.person.id,
    policyId: policy.id,
    ticks: 4800,
    validFrom: '2026-01-01',
    expiresOn: null,
    source: { kind: 'manual_confirmation', reference: randomUUID() },
    applicabilityBasis: 'Synthetic explicit eligibility',
    reason: 'Synthetic grant',
  };
  const p = (await entitlement(
    f.admin,
    'grant.preview',
    input
  )) as EntitlementGrantPreview;
  assert.equal(p.canConfirm, true, JSON.stringify(p.blockers));
  await entitlement(f.admin, 'grant.confirm', {
    ...input,
    fingerprint: p.fingerprint,
    idempotencyKey: randomUUID(),
  });
  return { ...f, policy };
}
type Funded = Awaited<ReturnType<typeof fundedFixture>>;
async function approvedLeave(f: Funded, date: string) {
  const input = {
      policyId: f.policy.id,
      leaveType: 'other' as const,
      startOn: date,
      endOn: date,
      unit: 'day' as const,
    },
    p = await leavePreview(f.contexts.worker!, input);
  assert.equal(p.canSubmit, true, JSON.stringify(p.blockers));
  const row = await leaveCommand(f.contexts.worker!, 'submit', {
    ...input,
    fundingFingerprint: p.funding!.fingerprint,
    previewFingerprint: p.previewFingerprint,
    reason: 'Synthetic funded leave',
    idempotencyKey: randomUUID(),
  });
  await leaveCommand(f.contexts.hr!, 'review', {
    id: row.id,
    version: 1,
    decision: 'approved',
    reason: 'Independent HR approval',
  });
  return row;
}
async function revoke(f: Funded, requestId: string) {
  return entitlement(f.contexts.worker!, 'revocation.request', {
    requestId,
    version: 2,
    reason: 'Synthetic whole-leave cancellation',
    idempotencyKey: randomUUID(),
  }) as Promise<EntitlementMutationResult>;
}
const used = async (f: Funded) =>
  (
    (await getLeaveEntitlements(f.contexts.worker!, { view: 'accounts' })) as {
      items: EntitlementAccountSummary[];
    }
  ).items[0].usedTicks;
async function readBoth(f: Funded, id: string, blocked: boolean) {
  const exact = (await getLeaveEntitlements(f.admin, {
    view: 'revocation',
    id,
  })) as LeaveRevocation;
  const page = (await getLeaveEntitlements(f.admin, {
    view: 'revocations',
    scope: 'review',
  })) as { items: LeaveRevocation[] };
  assert.equal(exact.canReview, true);
  assert.equal(exact.blockers.length > 0, blocked);
  assert.equal(
    page.items.find((r) => r.id === id)!.blockers.length > 0,
    blocked
  );
}
test('WW03 funded revocation list/exact and refund agree on covered dates while the same-month later date remains refundable', async () => {
  const f = await fundedFixture(),
    covered = await approvedLeave(f, '2026-05-10'),
    later = await approvedLeave(f, '2026-05-20');
  await approveWindow(f);
  const blocked = await revoke(f, covered.id),
    allowed = await revoke(f, later.id);
  await readBoth(f, blocked.id, true);
  await readBoth(f, allowed.id, false);
  assert.equal(await used(f), 960);
  const denied = {
    id: blocked.id,
    version: 1,
    decision: 'approved',
    reason: 'Must preserve frozen coverage',
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    entitlement(f.admin, 'revocation.review', denied),
    /payroll/i
  );
  assert.equal(await used(f), 960);
  const request = {
    id: allowed.id,
    version: 1,
    decision: 'approved',
    reason: 'Allowed later date',
    idempotencyKey: randomUUID(),
  };
  const result = await measured('refund-later-actual-date', () =>
    entitlement(f.admin, 'revocation.review', request)
  );
  assert.deepEqual(
    await entitlement(f.admin, 'revocation.review', request),
    result
  );
  assert.equal(await used(f), 480);
  await entitlement(f.admin, 'revocation.review', {
    ...denied,
    decision: 'rejected',
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, covered.id))
    )[0].status,
    'approved'
  );
});

test('WW04 an intervening actual refund-date window atomically blocks refund, remains listed, and permits rejection', async () => {
  const f = await fundedFixture(),
    leave = await approvedLeave(f, '2026-05-20'),
    r = await revoke(f, leave.id);
  await readBoth(f, r.id, false);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const postingMonth = new Date(
    Date.parse(`${today}T00:00:00Z`) + 40 * 86400000
  )
    .toISOString()
    .slice(0, 7);
  const request = {
      id: r.id,
      version: 1,
      decision: 'approved',
      reason: 'Synthetic refund race',
      idempotencyKey: randomUUID(),
    },
    q = db(),
    original = q.batch;
  let injected = false;
  q.batch = async function (statements: any[]) {
    if (
      !injected &&
      statements.some(
        (s) =>
          typeof s?.toSQL === 'function' &&
          /^insert|^update/i.test(s.toSQL().sql)
      )
    ) {
      injected = true;
      await approveWindow(f, today, today, postingMonth);
    }
    return original.call(q, statements);
  };
  try {
    await assert.rejects(entitlement(f.admin, 'revocation.review', request));
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.equal(await used(f), 480);
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, leave.id))
    )[0].status,
    'approved'
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, request.idempotencyKey))
    ).length,
    0
  );
  await readBoth(f, r.id, true);
  await entitlement(f.admin, 'revocation.review', {
    ...request,
    decision: 'rejected',
    idempotencyKey: randomUUID(),
  });
  assert.equal(await used(f), 480);
});
