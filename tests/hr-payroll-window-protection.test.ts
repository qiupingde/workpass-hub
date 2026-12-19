import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type {
  PayrollSettlementDetail,
  PayrollSettlementIntent,
  PayrollSettlementMutationResult,
  PayrollSettlementPreview,
} from '../src/config/hr/payroll-settlement';
import type {
  PayrollWindowsDetail,
  PayrollWindowsIntent,
  PayrollWindowsPreview,
} from '../src/config/hr/payroll-windows';
import type { RosterMutationResult, RosterPlan } from '../src/config/hr/roster';
import type { ScheduleShiftDefinition } from '../src/config/hr/scheduling';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import {
  quantityFixture,
  richQuantityDay,
} from './helpers/hr-work-quantities-fixture';

const directory = await mkdtemp(join(tmpdir(), 'workpass-window-protection-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-window-protection-tests',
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
const d1 = process.env.HR_PAYROLL_WINDOW_PROTECTION_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { envConfigs } = await import('../src/config');
assert.equal(envConfigs.database_url, process.env.DATABASE_URL);
assert.equal(envConfigs.database_provider, d1 ? 'd1' : 'sqlite');
const { db } = await import('../src/core/db');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { hrScheduleAssignment } =
  await import('../src/config/db/hr-scheduling-schema');
const { payrollWindowsCommand: command, getPayrollWindows: get } =
  await import('../src/modules/hr/payroll-windows');
const { payrollSettlementCommand: oldCommand, getPayrollSettlement: oldGet } =
  await import('../src/modules/hr/payroll-settlement');
const { scheduleCommand } = await import('../src/modules/hr/scheduling');
const { rosterCommand, getRoster } = await import('../src/modules/hr/roster');
const { leaveCommand } = await import('../src/modules/hr/leave');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function fixture(rich = false) {
  const f = await quantityFixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic range-protection employer',
    startOn: rich ? '2026-01-01' : '2030-01-01',
    endOn: rich ? '2026-12-31' : '2030-12-31',
    status: 'ended',
  });
  const definition = monthlyPayrollPolicy();
  if (rich) {
    definition.effectiveFrom = '2026-01-01';
    definition.timeBasis = 'rich_counted';
    definition.premiumRates[0].bucket = 'late_ot';
  }
  const policy = (await oldCommand(f.admin, 'policy.save', {
    personId: f.person.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  await oldCommand(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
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
    absenceDays: [],
    manualLines: [],
    employeeNote: 'Synthetic window',
    managementNote: 'Synthetic private note',
  };
}
async function approveWindow(f: Fixture, value = intent(f)) {
  const p = (await command(f.admin, 'preview', {
    intent: value,
  })) as PayrollWindowsPreview;
  assert.equal(p.status, 'ready', JSON.stringify(p.issues));
  const row = (await command(f.admin, 'draft.create', {
    intent: value,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  const d = (await get(f.admin, {
    view: 'payroll',
    id: row.id,
    scope: 'management',
  })) as PayrollWindowsDetail;
  await command(f.contexts.finance!, 'approve', {
    id: d.id,
    version: d.version,
    calculationId: d.calculationId,
    expectedSourceFingerprint: d.sourceFingerprint,
    reason: 'Synthetic independent approval',
    idempotencyKey: randomUUID(),
  });
  return row;
}
const timeData = (f: Fixture, date: string) => ({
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
async function shift(f: Fixture) {
  const rounding = {
    minimumMinutes: 0,
    roundingMinutes: 1 as const,
    rounding: 'floor' as const,
  };
  const definition: ScheduleShiftDefinition = {
    code: 'WINDOW',
    name: 'Synthetic window shift',
    enabled: true,
    validFrom: '2030-01-01',
    validUntil: '2030-12-31',
    days: Array.from({ length: 7 }, (_, i) => ({
      weekday: i + 1,
      dayType: 'work',
      startMinute: 540,
      endMinute: 1020,
      breaks: [],
    })),
    earlyOvertime: rounding,
    lateOvertime: rounding,
    restDay: rounding,
    publicHoliday: rounding,
    lateGraceMinutes: 0,
    earlyLeaveGraceMinutes: 0,
    graceMode: 'anomaly_only',
    maxWorkMinutes: null,
  };
  const row = (await scheduleCommand(f.admin, 'shift.save', {
    definition,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await scheduleCommand(f.admin, 'shift.publish', {
    id: row.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  return row;
}
async function plan(f: Fixture, shiftId: string, date: string) {
  const row = (await rosterCommand(f.admin, 'plan.create', {
    name: 'Synthetic payroll protection plan',
    sourceKind: 'person',
    startOn: date,
    endOn: date,
    selection: { mode: 'explicit', personIds: [f.person.id] },
    exclusions: { dates: [], weekdays: [], locked: false },
    template: { kind: 'shift', shiftId },
    reason: 'Synthetic protection check',
    idempotencyKey: randomUUID(),
  })) as RosterMutationResult;
  let detail = (await getRoster(f.admin, {
    view: 'plan',
    id: row.id,
  })) as RosterPlan;
  for (let n = 0; !detail.previewComplete; n++) {
    assert.ok(n < 3, 'One item preview must complete with bounded progress.');
    await rosterCommand(f.admin, 'plan.preview', {
      id: row.id,
      version: detail.version,
      idempotencyKey: randomUUID(),
    });
    detail = (await getRoster(f.admin, {
      view: 'plan',
      id: row.id,
    })) as RosterPlan;
  }
  return detail;
}

test('WP01 approved first window protects actual covered dates while allowing later dates and its different posting month', async () => {
  const f = await fixture();
  await approveWindow(f);
  await assert.rejects(
    f.operationsCommand(f.admin, 'time.save', timeData(f, '2030-03-10')),
    /payroll|protect|frozen/i
  );
  await f.time('2030-03-20');
  await f.time('2030-04-10');
  const rows = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.companyId, f.company.id));
  assert.deepEqual(
    rows.map((r: typeof hrTimesheet.$inferSelect) => r.date).sort(),
    ['2030-03-20', '2030-04-10']
  );
  assert.ok(
    rows.every((r: typeof hrTimesheet.$inferSelect) => r.status === 'approved')
  );
});

test('WP02 an unadopted earlier draft cannot be submitted after its coverage is approved', async () => {
  const f = await fixture();
  const protectedDraft = await f.operationsCommand(
    f.admin,
    'time.save',
    timeData(f, '2030-03-10')
  );
  const futureDraft = await f.operationsCommand(
    f.admin,
    'time.save',
    timeData(f, '2030-03-20')
  );
  await approveWindow(f);
  await assert.rejects(
    f.operationsCommand(f.admin, 'time.submit', {
      id: protectedDraft.id,
      version: 1,
      idempotencyKey: randomUUID(),
    }),
    /payroll|protect|frozen/i
  );
  await f.operationsCommand(f.admin, 'time.submit', {
    id: futureDraft.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const rows = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.companyId, f.company.id));
  assert.equal(
    rows.find(
      (r: typeof hrTimesheet.$inferSelect) => r.id === protectedDraft.id
    )?.status,
    'draft'
  );
  assert.equal(
    rows.find((r: typeof hrTimesheet.$inferSelect) => r.id === futureDraft.id)
      ?.status,
    'submitted'
  );
});

test('WP03 ordinary leave approval uses actual window coverage and preserves the blocked pending request', async () => {
  const f = await fixture();
  await approveWindow(f);
  const submit = async (date: string) =>
    leaveCommand(f.contexts.worker!, 'submit', {
      leaveType: 'unpaid',
      startOn: date,
      endOn: date,
      reason: 'Synthetic absence request',
      idempotencyKey: randomUUID(),
    });
  const later = await submit('2030-03-25');
  await leaveCommand(f.contexts.hr!, 'review', {
    id: later.id,
    version: 1,
    decision: 'approved',
    reason: 'Synthetic independent review',
  });
  const earlier = await submit('2030-03-10');
  await assert.rejects(
    leaveCommand(f.contexts.hr!, 'review', {
      id: earlier.id,
      version: 1,
      decision: 'approved',
      reason: 'Covered period must stay protected',
    }),
    /payroll|adopt|protect/i
  );
  const rows = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.companyId, f.company.id));
  assert.equal(
    rows.find((r: typeof hrLeaveRequest.$inferSelect) => r.id === later.id)
      ?.status,
    'approved'
  );
  assert.equal(
    rows.find((r: typeof hrLeaveRequest.$inferSelect) => r.id === earlier.id)
      ?.status,
    'pending'
  );
});

test('WP04 legacy schedule assignments use the same new window boundary', async () => {
  const f = await fixture(),
    s = await shift(f);
  await approveWindow(f);
  const assign = (date: string) =>
    scheduleCommand(f.admin, 'assignment.save', {
      personId: f.person.id,
      shiftId: s.id,
      startOn: date,
      endOn: date,
      idempotencyKey: randomUUID(),
    });
  await assign('2030-03-20');
  await assert.rejects(assign('2030-03-10'), /payroll|protect/i);
  const rows = await db()
    .select()
    .from(hrScheduleAssignment)
    .where(eq(hrScheduleAssignment.companyId, f.company.id));
  assert.deepEqual(
    rows.map((r: typeof hrScheduleAssignment.$inferSelect) => r.startOn),
    ['2030-03-20']
  );
});

test('WP05 roster preview sees covered dates and publishing rechecks a new intervening payroll window', async () => {
  const f = await fixture(),
    s = await shift(f);
  await approveWindow(f);
  const covered = await plan(f, s.id, '2030-03-10');
  assert.ok(covered.counts.errors > 0);
  const allowed = await plan(f, s.id, '2030-03-20');
  assert.equal(allowed.counts.errors, 0);
  assert.equal(allowed.ready, true);
  await approveWindow(f, intent(f, '2030-03-20', '2030-03-20'));
  await assert.rejects(
    rosterCommand(f.admin, 'plan.publish', {
      id: allowed.id,
      version: allowed.version,
      manifestHash: allowed.manifestHash!,
      idempotencyKey: randomUUID(),
    }),
    /payroll|protect|changed|refresh/i
  );
  const rows = await db()
    .select()
    .from(hrScheduleAssignment)
    .where(eq(hrScheduleAssignment.companyId, f.company.id));
  assert.equal(rows.length, 0, 'No assignment may escape an obsolete preview.');
});

test('WP06 adopted overnight evidence protects its next-day dependency outside the window', async () => {
  const f = await fixture(true);
  await richQuantityDay(f, '2026-09-15', { night: true });
  const value = intent(f, '2026-09-01', '2026-09-15', '2026-10');
  value.window.scheduledPayOn = '2026-10-20';
  await approveWindow(f, value);
  await assert.rejects(
    f.operationsCommand(f.admin, 'time.save', timeData(f, '2026-09-16')),
    /payroll|protect|frozen/i
  );
  await f.time('2026-09-17');
  const rows = await db()
    .select()
    .from(hrTimesheet)
    .where(
      and(
        eq(hrTimesheet.companyId, f.company.id),
        eq(hrTimesheet.date, '2026-09-16')
      )
    );
  assert.equal(
    rows.length,
    1,
    'The existing night slice remains the sole next-day timesheet.'
  );
  assert.equal(rows[0].status, 'approved');
});

test('WP07 existing M3A source-month approval retains whole-month protection', async () => {
  const f = await fixture();
  const { window, ...rest } = intent(f);
  const value: PayrollSettlementIntent = { ...rest, period: '2030-05' };
  const p = (await oldCommand(f.admin, 'preview', {
    intent: value,
  })) as PayrollSettlementPreview;
  assert.equal(p.status, 'ready');
  const row = (await oldCommand(f.admin, 'draft.create', {
    intent: value,
    expectedSourceFingerprint: p.sourceFingerprint,
    expectedIntentFingerprint: p.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as PayrollSettlementMutationResult;
  const d = (await oldGet(f.admin, {
    view: 'payroll',
    id: row.id,
    scope: 'management',
  })) as PayrollSettlementDetail;
  await oldCommand(f.contexts.finance!, 'approve', {
    id: d.id,
    version: d.version,
    calculationId: d.calculationId,
    expectedSourceFingerprint: d.sourceFingerprint,
    reason: 'Synthetic old whole-month review',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    f.operationsCommand(f.admin, 'time.save', timeData(f, '2030-05-25')),
    /payroll|protect|frozen/i
  );
  await f.time('2030-06-01');
});
