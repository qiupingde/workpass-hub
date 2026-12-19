import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';

import './helpers/hr-2031-test-clock';

import { and, eq, inArray, sql } from 'drizzle-orm';

import type {
  SchedulePreview,
  ScheduleShiftDefinition,
} from '../src/config/hr/scheduling';
import {
  applyD1Migrations,
  d1MigrationStatements,
} from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

// This fixture's salary and payment events take place in 2035.
mock.timers.setTime(new Date('2036-01-15T04:00:00Z').getTime());

const dir = await mkdtemp(join(tmpdir(), 'workpass-roster-payroll-e2e-'));
process.env.HR_ROSTER_LEAVE_TEST_GATE = '1';
process.env.HR_PAYROLL_ROSTER_ENABLED = 'true';
const rosterIntegration = true;
const migrationChain = process.env.HR_ROSTER_PAYROLL_MIGRATION_CHAIN === '1';
let rosterSchemaDir: string | undefined;
if (rosterIntegration && !migrationChain) {
  // Isolated candidate schema, never a migration or a production database.
  rosterSchemaDir = await mkdtemp(
    join(process.cwd(), 'work', 'roster-integration-schema-')
  );
  await cp('src/config/db', join(rosterSchemaDir, 'db'), { recursive: true });
  const path = join(rosterSchemaDir, 'db', 'hr-leave-management-schema.ts');
  let source = await readFile(path, 'utf8');
  source = source
    .replace(
      `sql\`"calculation_mode"='fixed'\``,
      `sql\`"calculation_mode" in ('fixed','roster')\``
    )
    .replace(
      /check\(\s*'hr_leave_segment_business_date_disabled',\s*sql`"business_date" is null`\s*\)/,
      `check('hr_leave_segment_business_date_disabled', sql\`"business_date" is null or (length("business_date")=10 and date("business_date", '+0 days') is "business_date")\`)`
    );
  assert.ok(
    source.includes(`date("business_date", '+0 days') is "business_date"`)
  );
  await writeFile(path, source);
}
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-scheduling-test-secret',
});
if (!migrationChain)
  execFileSync(
    process.execPath,
    [
      'node_modules/drizzle-kit/bin.cjs',
      'push',
      '--dialect=sqlite',
      `--schema=${rosterSchemaDir ? join(rosterSchemaDir, 'db', 'schema.sqlite.ts').replaceAll('\\', '/') : 'src/config/db/schema.sqlite.ts'}`,
      `--url=${process.env.DATABASE_URL}`,
      '--force',
    ],
    { stdio: 'pipe', env: process.env }
  );
if (migrationChain) {
  const { createClient } = await import('@libsql/client');
  const sqlite = createClient({ url: process.env.DATABASE_URL! });
  await applyD1Migrations(sqlite);
  for (const name of [
    '0075_roster_storage_review.sql',
    '0076_leave_year_allocation.sql',
    '0077_roster_cross_year_review.sql',
  ]) {
    await sqlite.batch(
      d1MigrationStatements(
        await readFile(`migrations/candidates/${name}`, 'utf8')
      ),
      'write'
    );
  }
  sqlite.close();
} else if (rosterIntegration) {
  const { createClient } = await import('@libsql/client');
  const sqlite = createClient({ url: process.env.DATABASE_URL! });
  const proof = (
    await readFile('migrations/d1/0051_leave_roster_source_proof.sql', 'utf8')
  )
    .split('--> statement-breakpoint')
    .slice(1);
  const intervalTriggers = (
    await readFile(
      'tests/fixtures/roster-leave-multi-segment-candidate.sql',
      'utf8'
    )
  )
    .split('--> statement-breakpoint')
    .slice(2);
  for (const statement of [...proof, ...intervalTriggers])
    await sqlite.execute(statement.trim());
  sqlite.close();
}
const d1 = process.env.HR_ROSTER_PAYROLL_E2E_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(dir, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { user, session } = await import('../src/config/db/schema');
const { hrMembership, hrAssignment, hrPerson } =
  await import('../src/config/db/hr-core-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { hrLeaveSegment, hrLeaveManagedRequest, hrLeaveRosterSourceProof } =
  await import('../src/config/db/hr-leave-management-schema');
const { hrScheduleShift, hrScheduleAssignment, hrScheduleSnapshot } =
  await import('../src/config/db/hr-scheduling-schema');
const { createCompany, coreCommand, getContext, getWorkspace } =
  await import('../src/modules/hr/core');
const { getScheduling, scheduleCommand } =
  await import('../src/modules/hr/scheduling');
const { preparePreview, snapshotSourceGuards } =
  await import('../src/modules/hr/scheduling/preview');
const { prepareRosterLeaveSourceCandidate, compareRosterWithCurrentPolicy } =
  await import('../src/modules/hr/leave-management/roster-source-candidate');
const { prepareRosterPreviewCandidate, preparePreview: prepareLeavePreview } =
  await import('../src/modules/hr/leave-management/preview');
const {
  leaveManagementCommand,
  balances: leaveBalances,
  configuration: leaveConfiguration,
} = await import('../src/modules/hr/leave-management');
const { managedSubmit } =
  await import('../src/modules/hr/leave-management/requests');
const { prepareRosterOverlapProofs, noOverlappingLeave } =
  await import('../src/modules/hr/leave-management/overlap');
const { companyGuard: leaveCompanyGuard } =
  await import('../src/modules/hr/leave-management/shared');
const { leaveCommand } = await import('../src/modules/hr/leave');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
  if (rosterSchemaDir)
    await rm(rosterSchemaDir, { recursive: true, force: true });
});
const rounding = {
  minimumMinutes: 15,
  roundingMinutes: 15 as const,
  rounding: 'floor' as const,
};
const def: ScheduleShiftDefinition = {
  code: 'DAY',
  name: 'Synthetic day shift',
  enabled: true,
  validFrom: '2035-01-01',
  validUntil: '2035-12-31',
  days: Array.from({ length: 7 }, (_, i) => ({
    weekday: i + 1,
    dayType: 'work',
    startMinute: 540,
    endMinute: 1020,
    breaks: [{ startMinute: 720, endMinute: 780 }],
  })),
  earlyOvertime: rounding,
  lateOvertime: rounding,
  restDay: rounding,
  publicHoliday: rounding,
  lateGraceMinutes: 5,
  earlyLeaveGraceMinutes: 5,
  graceMode: 'anomaly_only',
  maxWorkMinutes: 720,
};
async function fixture(definition = def) {
  const ids = {
    admin: randomUUID(),
    worker: randomUUID(),
    other: randomUUID(),
    foreman: randomUUID(),
    finance: randomUUID(),
  };
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({ id, name: id, email: `${id}@schedule.example.test` });
  const company = await createCompany(ids.admin, {
      name: 'Synthetic scheduling company',
    }),
    admin = await getContext(ids.admin, company.id);
  const p = await coreCommand(admin, 'person.save', {
      fullName: 'Schedule employee',
      status: 'active',
    }),
    other = await coreCommand(admin, 'person.save', {
      fullName: 'Other employee',
      status: 'active',
    });
  for (const [key, role, personId] of [
    ['worker', 'employee', p.id],
    ['other', 'employee', other.id],
    ['foreman', 'foreman', null],
    ['finance', 'finance', null],
  ] as const)
    await coreCommand(admin, 'member.save', {
      email: `${ids[key]}@schedule.example.test`,
      role,
      personId,
    });
  const worker = await getContext(ids.worker, company.id),
    otherCtx = await getContext(ids.other, company.id),
    foreman = await getContext(ids.foreman, company.id),
    finance = await getContext(ids.finance, company.id);
  const site = await coreCommand(admin, 'site.save', {
      name: 'Synthetic site',
    }),
    scope = await coreCommand(admin, 'assignment.save', {
      personId: p.id,
      siteId: site.id,
      foremanUserId: ids.foreman,
      startOn: '2035-06-10',
      endOn: '2035-06-20',
    });
  const shift = (await scheduleCommand(admin, 'shift.save', {
    definition,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await scheduleCommand(admin, 'shift.publish', {
    id: shift.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  return {
    ids,
    company,
    admin,
    p,
    other,
    worker,
    otherCtx,
    foreman,
    finance,
    site,
    scope,
    shift,
  };
}
const command = async (
  f: Awaited<ReturnType<typeof fixture>>,
  action: string,
  data: Record<string, unknown>
) =>
  scheduleCommand(f.admin, action, {
    ...data,
    idempotencyKey: randomUUID(),
  }) as Promise<{ id: string }>;
const assign = (
  f: Awaited<ReturnType<typeof fixture>>,
  startOn = '2035-06-01',
  endOn = '2035-06-30'
) =>
  command(f, 'assignment.save', {
    personId: f.p.id,
    shiftId: f.shift.id,
    startOn,
    endOn,
  });
const input = (
  f: Awaited<ReturnType<typeof fixture>>,
  businessDate = '2035-06-15'
) => ({
  personId: f.p.id,
  businessDate,
  observed: [{ startMinute: 540, endMinute: 1020 }],
  actualBreaks: [],
  earlyOvertimeConfirmed: false,
  lateOvertimeConfirmed: false,
});
const preview = async (
  f: Awaited<ReturnType<typeof fixture>>,
  data = input(f),
  ctx = f.admin
) => (await scheduleCommand(ctx, 'preview', data)) as SchedulePreview;

test('isolated real overnight unpaid leave flows to gated payroll approval and does not deduct twice across months', async () => {
  const night: ScheduleShiftDefinition = {
    ...def,
    code: 'NIGHT-E2E',
    name: 'Synthetic payroll night',
    days: def.days.map((d) => ({
      ...d,
      startMinute: 1320,
      endMinute: 1800,
      breaks: [{ startMinute: 1380, endMinute: 1410 }],
    })),
  };
  const f = await fixture(night);
  const assignment = await assign(f);
  await coreCommand(f.admin, 'employment.save', {
    personId: f.p.id,
    employerName: 'Synthetic employer',
    startOn: '2020-01-01',
    endOn: null,
    status: 'active',
  });
  const wf = await leaveManagementCommand(f.admin, 'workflow.save', {
    definition: {
      name: 'Synthetic',
      routes: [
        {
          name: 'Default',
          leaveTypes: [],
          steps: [{ name: 'HR', mode: 'any', approvers: { kind: 'hr' } }],
        },
      ],
    },
    idempotencyKey: randomUUID(),
  });
  await leaveManagementCommand(f.admin, 'workflow.publish', {
    id: wf.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const leaveDefinition = {
    code: 'UNPAID-NIGHT',
    name: 'Synthetic unpaid night',
    leaveType: 'unpaid',
    dailyMinutes: 480,
    dayStartTime: '09:00',
    workWeek: [1, 2, 3, 4, 5, 6, 7],
    entitlementMode: 'manual',
    annualGrantMinutes: 0,
    monthlyAccrualMinutes: 0,
    allowNegative: true,
    allowedUnits: ['day'],
    calculation: {
      mode: 'roster',
      publicHolidays: 'include',
      breaks: 'exclude',
      restDays: 'exclude',
      halfDay: 'disabled',
    },
  };
  const lp = await leaveManagementCommand(f.admin, 'policy.save', {
    definition: leaveDefinition,
    idempotencyKey: randomUUID(),
  });
  await leaveManagementCommand(f.admin, 'policy.publish', {
    id: lp.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const leaveInput = {
    leaveType: 'unpaid',
    policyId: lp.id,
    unit: 'day',
    startOn: '2035-06-30',
    endOn: '2035-06-30',
  };
  const leavePreview = await prepareLeavePreview(f.worker, leaveInput, {
    rosterComparison: true,
    integrationSubmit: true,
  });
  assert.equal(leavePreview.result.durationMinutes, 450);
  const request = await managedSubmit(
    f.worker,
    {
      ...leaveInput,
      reason: 'Synthetic overnight unpaid',
      previewFingerprint: leavePreview.result.previewFingerprint,
      idempotencyKey: randomUUID(),
    },
    true
  );
  assert.ok(request);
  await leaveCommand(
    f.admin,
    'review',
    {
      id: request.id,
      version: 1,
      decision: 'approved',
      reason: 'Synthetic independent leave review',
    },
    true
  );
  const intervals = await db()
    .select()
    .from(hrLeaveSegment)
    .where(eq(hrLeaveSegment.requestId, request.id));
  assert.equal(intervals.length, 3);
  // The unpaid period follows the business-date shift but excludes its
  // scheduled break and splits the remaining work at local midnight.
  assert.deepEqual(
    intervals
      .map((s: typeof hrLeaveSegment.$inferSelect) => ({
        date: s.date,
        businessDate: s.businessDate,
        startMinute: s.startMinute,
        endMinute: s.endMinute,
        chargeMinutes: s.chargeMinutes,
      }))
      .sort(
        (
          a: { date: string; startMinute: number },
          b: { date: string; startMinute: number }
        ) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute
      ),
    [
      {
        date: '2035-06-30',
        businessDate: '2035-06-30',
        startMinute: 1320,
        endMinute: 1380,
        chargeMinutes: 60,
      },
      {
        date: '2035-06-30',
        businessDate: '2035-06-30',
        startMinute: 1410,
        endMinute: 1440,
        chargeMinutes: 30,
      },
      {
        date: '2035-07-01',
        businessDate: '2035-06-30',
        startMinute: 0,
        endMinute: 360,
        chargeMinutes: 360,
      },
    ]
  );
  assert.ok(
    intervals.some(
      (s: typeof hrLeaveSegment.$inferSelect) =>
        s.date === '2035-07-01' && s.businessDate === '2035-06-30'
    )
  );
  // From here onward only the real attendance/payroll gates remain enabled.
  delete process.env.HR_ROSTER_LEAVE_TEST_GATE;
  const attendanceInput = {
    personId: f.p.id,
    businessDate: '2035-06-30',
    observed: [{ startMinute: 1380, endMinute: 1410 }],
    actualBreaks: [{ startMinute: 1380, endMinute: 1410 }],
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
  };
  delete process.env.HR_ATTENDANCE_ROSTER_ENABLED;
  await assert.rejects(
    scheduleCommand(f.admin, 'preview', attendanceInput),
    /Approved leave has inconsistent segments/
  );
  process.env.HR_ATTENDANCE_ROSTER_ENABLED = 'true';
  const attendance = (await scheduleCommand(
    f.admin,
    'preview',
    attendanceInput
  )) as SchedulePreview;
  assert.equal(attendance.status, 'ready', JSON.stringify(attendance.blockers));
  assert.equal(attendance.plannedMinutes, 450);
  assert.equal(attendance.expectedMinutes, 0);
  assert.equal(attendance.source.approvedLeave.length, 3);
  const preparedAttendance = await preparePreview(f.admin, attendanceInput);
  await atomic(() => snapshotSourceGuards(f.admin, preparedAttendance));
  const spill = intervals.find(
    (s: typeof hrLeaveSegment.$inferSelect) => s.date === '2035-07-01'
  )!;
  if (migrationChain) {
    await assert.rejects(
      db()
        .update(hrLeaveSegment)
        .set({ businessDate: '2035-07-01' })
        .where(eq(hrLeaveSegment.id, spill.id))
    );
  } else {
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: '2035-07-01' })
      .where(eq(hrLeaveSegment.id, spill.id));
    await assert.rejects(
      atomic(() => snapshotSourceGuards(f.admin, preparedAttendance))
    );
    await assert.rejects(
      scheduleCommand(f.admin, 'preview', attendanceInput),
      /Approved leave has inconsistent segments/
    );
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: '2035-06-30' })
      .where(eq(hrLeaveSegment.id, spill.id));
  }
  await scheduleCommand(f.admin, 'snapshot.save', {
    input: attendanceInput,
    expectedFingerprint: attendance.fingerprint,
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(scheduleCommand(f.otherCtx, 'preview', attendanceInput));
  // Batch warning and work-limit approval consume the same frozen natural-day
  // intervals: 06:00 is adjacent to leave, 05:00 overlaps it.
  await coreCommand(f.admin, 'assignment.save', {
    personId: f.p.id,
    siteId: f.site.id,
    foremanUserId: f.ids.foreman,
    startOn: '2035-06-21',
    endOn: '2035-07-10',
  });
  const { timeBatchCommand: batchCommand, getTimeBatches } =
    await import('../src/modules/hr/time-batches');
  const { workLimitCommand } = await import('../src/modules/hr/work-limits');
  const limit = (await workLimitCommand(f.admin, 'policy.save', {
    name: 'Synthetic approval-stage limit',
    definition: {
      enforcementStage: 'approve',
      weekStartsOn: 1,
      rules: [
        {
          window: 'day',
          metric: 'work_minutes',
          maxMinutes: 480,
          mode: 'block',
        },
      ],
    },
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  await workLimitCommand(f.admin, 'policy.publish', {
    ...limit,
    expectedCurrentId: null,
    idempotencyKey: randomUUID(),
  });
  const template = {
    startTime: '06:00',
    endTime: '07:00',
    breakMinutes: 0,
    normalMinutes: 60,
    otMinutes: 0,
    remark: 'Synthetic adjacent',
  };
  const batch = (await batchCommand(f.admin, 'batch.create', {
    siteId: f.site.id,
    date: '2035-07-01',
    selection: { mode: 'explicit', personIds: [f.p.id] },
    template,
    idempotencyKey: randomUUID(),
  })) as any;
  delete process.env.HR_ATTENDANCE_ROSTER_ENABLED;
  await batchCommand(f.admin, 'batch.preview', {
    id: batch.id,
    version: batch.version,
    idempotencyKey: randomUUID(),
  });
  const disabledItems = (await getTimeBatches(f.admin, {
    view: 'items',
    id: batch.id,
    pageSize: 50,
  })) as any;
  assert.ok(
    disabledItems.items[0].issues.some((x: any) => x.code === 'approved_leave')
  );
  process.env.HR_ATTENDANCE_ROSTER_ENABLED = 'true';
  const previousBatch = (await getTimeBatches(f.admin, {
    view: 'batch',
    id: batch.id,
  })) as any;
  await batchCommand(f.admin, 'batch.preview', {
    id: batch.id,
    version: previousBatch.version,
    restart: true,
    idempotencyKey: randomUUID(),
  });
  const batchItems = (await getTimeBatches(f.admin, {
    view: 'items',
    id: batch.id,
    pageSize: 50,
  })) as any;
  assert.ok(
    !batchItems.items[0].issues.some((x: any) => x.code === 'approved_leave')
  );
  const {
    load: loadBatch,
    rows: batchRows,
    validateRows: validateBatchRows,
  } = await import('../src/modules/hr/time-batches/shared');
  const loadedBatch = await loadBatch(f.admin, batch.id);
  const validation = await validateBatchRows(
    f.admin,
    loadedBatch,
    await batchRows(f.admin, loadedBatch)
  );
  await atomic(() => validation.rosterGuards);
  if (migrationChain) {
    await assert.rejects(
      db()
        .update(hrLeaveSegment)
        .set({ businessDate: '2035-07-01' })
        .where(eq(hrLeaveSegment.id, spill.id))
    );
  } else {
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: '2035-07-01' })
      .where(eq(hrLeaveSegment.id, spill.id));
    await assert.rejects(atomic(() => validation.rosterGuards));
    const invalidValidation = await validateBatchRows(
      f.admin,
      loadedBatch,
      await batchRows(f.admin, loadedBatch)
    );
    assert.ok(
      [...invalidValidation.values()]
        .flat()
        .some((x) => x.code === 'approved_leave')
    );
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: '2035-06-30' })
      .where(eq(hrLeaveSegment.id, spill.id));
  }
  // Fault injection: an unverified late source must invalidate captured batch warnings.
  if (!migrationChain) {
    const [baseLeave] = await db()
      .select()
      .from(hrLeaveRequest)
      .where(eq(hrLeaveRequest.id, request.id));
    const [baseManaged] = await db()
      .select()
      .from(hrLeaveManagedRequest)
      .where(eq(hrLeaveManagedRequest.requestId, request.id));
    const lateId = randomUUID();
    try {
      await db()
        .insert(hrLeaveRequest)
        .values({
          ...baseLeave,
          id: lateId,
          startOn: '2035-07-01',
          endOn: '2035-07-01',
        });
      await db()
        .insert(hrLeaveManagedRequest)
        .values({ ...baseManaged, requestId: lateId });
      await db()
        .insert(hrLeaveSegment)
        .values({
          ...spill,
          id: randomUUID(),
          requestId: lateId,
          date: '2035-07-01',
          businessDate: '2035-07-01',
          startMinute: 480,
          endMinute: 540,
          chargeMinutes: 60,
        });
      await assert.rejects(atomic(() => validation.rosterGuards));
    } finally {
      await db()
        .delete(hrLeaveSegment)
        .where(eq(hrLeaveSegment.requestId, lateId));
      await db()
        .delete(hrLeaveManagedRequest)
        .where(eq(hrLeaveManagedRequest.requestId, lateId));
      await db().delete(hrLeaveRequest).where(eq(hrLeaveRequest.id, lateId));
    }
  }
  const overlapBatch = (await batchCommand(f.admin, 'batch.create', {
    siteId: f.site.id,
    date: '2035-07-01',
    selection: { mode: 'explicit', personIds: [f.p.id] },
    template: {
      ...template,
      startTime: '05:00',
      endTime: '05:59',
      normalMinutes: 59,
    },
    idempotencyKey: randomUUID(),
  })) as any;
  await batchCommand(f.admin, 'batch.preview', {
    id: overlapBatch.id,
    version: overlapBatch.version,
    idempotencyKey: randomUUID(),
  });
  const overlapItems = (await getTimeBatches(f.admin, {
    view: 'items',
    id: overlapBatch.id,
    pageSize: 50,
  })) as any;
  assert.ok(
    overlapItems.items[0].issues.some((x: any) => x.code === 'approved_leave')
  );
  const { operationsCommand } = await import('../src/modules/hr/operations');
  const unitInput = async () => {
    const detail = (await getTimeBatches(f.admin, {
      view: 'batch',
      id: batch.id,
    })) as any;
    const unit = detail.units.find((x: any) => x.id === 'u1');
    return {
      id: batch.id,
      version: detail.version,
      unitId: 'u1',
      unitRevision: unit.revision,
      expectedInputHash: unit.inputHash,
      idempotencyKey: randomUUID(),
    };
  };
  const savedBatch = (await batchCommand(
    f.admin,
    'unit.save',
    await unitInput()
  )) as any;
  assert.equal(
    savedBatch.outcome,
    'committed',
    JSON.stringify(savedBatch.issues)
  );
  const time = { id: savedBatch.items[0].timesheetId };
  const submittedBatch = (await batchCommand(
    f.admin,
    'unit.submit',
    await unitInput()
  )) as any;
  assert.equal(
    submittedBatch.outcome,
    'committed',
    JSON.stringify(submittedBatch.issues)
  );
  const { prepareWorkLimitIntent } =
    await import('../src/modules/hr/work-limits/intent');
  const limitIntent = await prepareWorkLimitIntent(f.admin, {
    action: 'time.approve',
    data: { id: time.id, version: 2 },
  });
  await atomic((q) => limitIntent.guards(q, []));
  if (migrationChain) {
    await assert.rejects(
      db()
        .update(hrLeaveSegment)
        .set({ businessDate: '2035-07-01' })
        .where(eq(hrLeaveSegment.id, spill.id))
    );
  } else {
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: '2035-07-01' })
      .where(eq(hrLeaveSegment.id, spill.id));
    await assert.rejects(atomic((q) => limitIntent.guards(q, [])));
    await db()
      .update(hrLeaveSegment)
      .set({ businessDate: '2035-06-30' })
      .where(eq(hrLeaveSegment.id, spill.id));
  }
  await operationsCommand(f.admin, 'time.approve', {
    id: time.id,
    version: 2,
    idempotencyKey: randomUUID(),
  });
  const overlapTime = (await operationsCommand(f.admin, 'time.save', {
    personId: f.p.id,
    siteId: f.site.id,
    date: '2035-07-01',
    ...template,
    startTime: '05:00',
    endTime: '05:59',
    normalMinutes: 59,
    idempotencyKey: randomUUID(),
  })) as any;
  await assert.rejects(
    operationsCommand(f.admin, 'time.submit', {
      id: overlapTime.id,
      version: 1,
      idempotencyKey: randomUUID(),
    }),
    { status: 409, message: /Approved leave overlaps/ }
  );
  const { monthlyPayrollPolicy } =
    await import('./helpers/hr-payroll-policy-fixture');
  const {
    payrollSettlementCommand: payroll,
    getPayrollSettlement: payrollRead,
  } = await import('../src/modules/hr/payroll-settlement');
  const definition = monthlyPayrollPolicy();
  if (definition.deductions.kind !== 'explicit_coverage')
    throw new Error('fixture');
  definition.rosterUnpaid = {
    attribution: 'business_date',
    rateDate: 'business_date',
    roundingScope: 'per_request_business_date',
  };
  definition.deductions.unpaidLeave = {
    enabled: true,
    rate: {
      currency: 'SGD',
      minorUnits: 1,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
  };
  const policy = (await payroll(f.admin, 'policy.save', {
    personId: f.p.id,
    definition,
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
  await payroll(f.admin, 'policy.publish', {
    id: policy.id,
    version: policy.version,
    expectedLatestPublishedId: null,
    confirmedApplicable: true,
    idempotencyKey: randomUUID(),
  });
  const intent = {
    personId: f.p.id,
    period: '2035-06',
    timeSelection: 'all_approved_in_period',
    quantityStatementIds: [],
    absenceDays: [],
    manualLines: [],
    employeeNote: 'Synthetic',
    managementNote: 'Synthetic',
  };
  // A July payroll without a roster source still protects the July 1 natural
  // fragment of a June 30 business-day leave. This is an actual approved
  // payroll, not a hand-written claim.
  const julyIntent = { ...intent, period: '2035-07' };
  const julyFirst = (await payroll(f.admin, 'preview', {
    intent: julyIntent,
  })) as any;
  assert.equal(julyFirst.status, 'ready', JSON.stringify(julyFirst.issues));
  assert.equal(julyFirst.totals.otherDeductionsCents, 0);
  const julyDraft = (await payroll(f.admin, 'draft.create', {
    intent: julyIntent,
    expectedSourceFingerprint: julyFirst.sourceFingerprint,
    expectedIntentFingerprint: julyFirst.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as any;
  const julyDraftDetail = (await payrollRead(f.admin, {
    view: 'payroll',
    id: julyDraft.id,
    scope: 'management',
  })) as any;
  const { payrollLeaveActualDatesClear, prepareLeavePayrollAdoption } =
    await import('../src/modules/hr/payroll-settlement/leave-adoption');
  const staleLeaveGuard = await prepareLeavePayrollAdoption(
    f.admin,
    request.id
  );
  await atomic(() => [staleLeaveGuard]);
  await payroll(f.finance, 'approve', {
    id: julyDraft.id,
    version: julyDraftDetail.version,
    calculationId: julyDraftDetail.calculationId,
    expectedSourceFingerprint: julyDraftDetail.sourceFingerprint,
    reason: 'Synthetic July payroll review',
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(
    atomic(() => [staleLeaveGuard]),
    /Approved payroll/
  );
  const { payrollCoverageRangeClear } =
    await import('../src/modules/hr/payroll-windows/protection');
  const { payrollClaimRangeClear } =
    await import('../src/modules/hr/operations/time-adoption');
  const [correlated] = await db()
    .select({
      parentClear: sql<number>`case when ${payrollCoverageRangeClear(f.admin, sql`${hrLeaveRequest.personId}`, sql`${hrLeaveRequest.startOn}`, sql`${hrLeaveRequest.endOn}`)} and ${payrollClaimRangeClear(f.admin, sql`${hrLeaveRequest.personId}`, sql`${hrLeaveRequest.startOn}`, sql`${hrLeaveRequest.endOn}`)} then 1 else 0 end`,
      actualClear: sql<number>`case when ${payrollLeaveActualDatesClear(f.admin, sql`${hrLeaveRequest.personId}`, sql`${hrLeaveRequest.id}`)} then 1 else 0 end`,
    })
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, request.id));
  assert.equal(Number(correlated.parentClear), 1);
  assert.equal(Number(correlated.actualClear), 0);
  // A different employee's same-date leave must not inherit this person's payroll lock.
  // The legacy fixture can inject this incomplete source. The migration-chain
  // schema correctly refuses segments without their matching roster proof.
  if (!migrationChain) {
    const [requestRow] = await db()
      .select()
      .from(hrLeaveRequest)
      .where(eq(hrLeaveRequest.id, request.id));
    const unrelatedId = randomUUID();
    try {
      await db()
        .insert(hrLeaveRequest)
        .values({
          ...requestRow,
          id: unrelatedId,
          personId: f.other.id,
          userId: f.ids.other,
        });
      for (const segment of intervals)
        await db()
          .insert(hrLeaveSegment)
          .values({ ...segment, id: randomUUID(), requestId: unrelatedId });
      const [otherClear] = await db()
        .select({
          ok: sql<number>`case when ${payrollLeaveActualDatesClear(f.admin, sql`${hrLeaveRequest.personId}`, sql`${hrLeaveRequest.id}`)} then 1 else 0 end`,
        })
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, unrelatedId));
      assert.equal(Number(otherClear.ok), 1);
    } finally {
      await db()
        .delete(hrLeaveSegment)
        .where(eq(hrLeaveSegment.requestId, unrelatedId));
      await db()
        .delete(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, unrelatedId));
    }
  }
  await assert.rejects(
    () => prepareLeavePayrollAdoption(f.admin, request.id),
    /Approved payroll/
  );
  const julyApproved = (await payrollRead(f.admin, {
    view: 'payroll',
    id: julyDraft.id,
    scope: 'management',
  })) as any;
  const julyPayment = (await operationsCommand(f.admin, 'payment.create', {
    payrollId: julyDraft.id,
    version: julyApproved.version,
    amountCents: 5000,
    paidOn: '2035-07-31',
    method: 'cash',
    reference: 'Synthetic July',
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await assert.rejects(
    () => prepareLeavePayrollAdoption(f.admin, request.id),
    /Approved payroll/
  );
  const julyPaid = (await payrollRead(f.admin, {
    view: 'payroll',
    id: julyDraft.id,
    scope: 'management',
  })) as any;
  await assert.rejects(
    payroll(f.finance, 'void', {
      id: julyDraft.id,
      version: julyPaid.version,
      reason: 'Synthetic paid cannot be erased',
      idempotencyKey: randomUUID(),
    }),
    /unpaid/
  );
  await operationsCommand(f.admin, 'payment.reverse', {
    id: julyPayment.id,
    version: 1,
    occurredOn: '2035-07-31',
    reason: 'Synthetic reversal',
    idempotencyKey: randomUUID(),
  });
  const julyUnpaid = (await payrollRead(f.admin, {
    view: 'payroll',
    id: julyDraft.id,
    scope: 'management',
  })) as any;
  await payroll(f.finance, 'void', {
    id: julyDraft.id,
    version: julyUnpaid.version,
    reason: 'Synthetic July cleanup',
    idempotencyKey: randomUUID(),
  });
  await prepareLeavePayrollAdoption(f.admin, request.id);
  delete process.env.HR_PAYROLL_ROSTER_ENABLED;
  const blocked = (await payroll(f.admin, 'preview', { intent })) as any;
  assert.equal(blocked.status, 'blocked');
  process.env.HR_PAYROLL_ROSTER_ENABLED = 'true';
  const preview = (await payroll(f.admin, 'preview', {
    intent,
    pageSize: 50,
  })) as any;
  assert.equal(preview.status, 'ready', JSON.stringify(preview.issues));
  assert.equal(preview.totals.otherDeductionsCents, 450);
  const payrollRow = (await payroll(f.admin, 'draft.create', {
    intent,
    expectedSourceFingerprint: preview.sourceFingerprint,
    expectedIntentFingerprint: preview.intentFingerprint,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const before = (await payrollRead(f.admin, {
    view: 'payroll',
    id: payrollRow.id,
    scope: 'management',
  })) as any;
  await payroll(f.finance, 'approve', {
    id: payrollRow.id,
    version: before.version,
    calculationId: before.calculationId,
    expectedSourceFingerprint: before.sourceFingerprint,
    reason: 'Synthetic independent payroll review',
    idempotencyKey: randomUUID(),
  });
  const approved = (await payrollRead(f.admin, {
    view: 'payroll',
    id: payrollRow.id,
    scope: 'management',
  })) as any;
  assert.equal(approved.status, 'approved');
  assert.equal(approved.totals.otherDeductionsCents, 450);
  const july = (await payroll(f.admin, 'preview', {
    intent: { ...intent, period: '2035-07' },
  })) as any;
  assert.equal(july.status, 'ready', JSON.stringify(july.issues));
  assert.equal(july.totals.otherDeductionsCents, 0);
  await operationsCommand(f.admin, 'payment.create', {
    payrollId: payrollRow.id,
    version: approved.version,
    amountCents: 5000,
    paidOn: '2035-06-30',
    method: 'cash',
    reference: 'Synthetic',
    idempotencyKey: randomUUID(),
  });
  delete process.env.HR_PAYROLL_ROSTER_ENABLED;
  const paidWithGateOff = (await payrollRead(f.admin, {
    view: 'payroll',
    id: payrollRow.id,
    scope: 'management',
  })) as any;
  assert.equal(paidWithGateOff.totals.otherDeductionsCents, 450);
  assert.equal(paidWithGateOff.currentPayment.paidCents, 5000);
  await assert.rejects(
    () => prepareLeavePayrollAdoption(f.admin, request.id),
    /Approved payroll/
  );
  await assert.rejects(
    () =>
      command(f, 'assignment.cancel', {
        id: assignment.id,
        version: 1,
        reason: 'Synthetic post payroll schedule change',
      }),
    /leave|payroll/i
  );
});
