import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type { AttendanceCalculation } from '../src/config/hr/attendance';
import type { HrContext } from '../src/config/hr/types';
import type {
  WorkLimitEvaluation,
  WorkLimitException,
} from '../src/config/hr/work-limits';
import { measureD1, type D1Metrics } from './helpers/d1-metrics';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const enabled = process.env.HR_WORK_LIMIT_CAPACITY === '1';
const directory = await mkdtemp(
  join(tmpdir(), 'workpass-work-limit-capacity-')
);
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-work-limit-capacity-only',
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
const d1 = process.env.HR_WORK_LIMITS_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const meter = d1 ? measureD1((globalThis as any).__CF_ENV__.DB) : undefined;
if (meter) (globalThis as any).__CF_ENV__.DB = meter.binding;
const measurements: D1Metrics[] = [];
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const {
  hrAttendanceEvent,
  hrAttendanceEventOutcome,
  hrAttendanceStream,
  hrAttendanceTimesheetLink,
} = await import('../src/config/db/hr-attendance-schema');
const { hrTimesheet, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { hrWorkLimitDayRevision, hrWorkLimitEvaluation, hrWorkLimitException } =
  await import('../src/config/db/hr-work-limit-schema');
const { createCompany, coreCommand, getContext } =
  await import('../src/modules/hr/core');
const { scheduleCommand } = await import('../src/modules/hr/scheduling');
const { leaveManagementCommand } =
  await import('../src/modules/hr/leave-management');
const { attendanceCommand } = await import('../src/modules/hr/attendance');
const { getWorkLimits, workLimitCommand } =
  await import('../src/modules/hr/work-limits');
after(async () => {
  if (process.env.HR_WORK_LIMIT_METRICS_PATH)
    await writeFile(
      process.env.HR_WORK_LIMIT_METRICS_PATH,
      JSON.stringify(
        {
          provider: d1 ? 'local-workerd-d1' : 'sqlite',
          scope:
            'Actual service calls after isolated synthetic raw-evidence seeding. Does not validate device ingestion, HTTP authentication, production CPU or remote quotas.',
          measurements,
        },
        null,
        2
      )
    );
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
async function measured<T>(label: string, callback: () => Promise<T>) {
  if (!meter) return callback();
  const { result, metrics } = await meter.run(label, async () => {
    try {
      return { value: await callback(), error: null };
    } catch (error) {
      return { value: undefined, error };
    }
  });
  measurements.push(metrics);
  assert.ok(
    metrics.calls <= 40,
    label +
      ': at most 40 service binding calls, leaving HTTP authentication headroom'
  );
  assert.ok(metrics.maxBindingsPerStatement <= 100, label + ' binding budget');
  assert.ok(metrics.maxSqlBytes <= 100000, label + ' SQL byte budget');
  assert.ok(
    metrics.maxBoundValueBytes <= 2000000,
    label + ' bound value budget'
  );
  if (result.error) throw result.error;
  return result.value as T;
}
async function command(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>
) {
  return (await workLimitCommand(ctx, action, {
    ...data,
    idempotencyKey: randomUUID(),
  })) as { id: string; version: number };
}
const date = '2030-01-31';
async function fixture(count: number) {
  const adminId = randomUUID(),
    reviewerId = randomUUID();
  for (const id of [adminId, reviewerId])
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic capacity user',
        email: `${id}@capacity.example.test`,
      });
  const company = await createCompany(adminId, {
    name: 'Synthetic limits capacity',
  });
  const admin = await getContext(adminId, company.id);
  await coreCommand(admin, 'member.save', {
    email: `${reviewerId}@capacity.example.test`,
    role: 'hr',
    active: true,
  });
  const reviewer = await getContext(reviewerId, company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic capacity worker',
    status: 'active',
  });
  const site = await coreCommand(admin, 'site.save', {
    name: 'Synthetic capacity site',
  });
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    foremanUserId: adminId,
    startOn: '2030-01-01',
    endOn: '2030-02-28',
  });
  const rounding = { minimumMinutes: 0, roundingMinutes: 1, rounding: 'floor' };
  const shift = (await scheduleCommand(admin, 'shift.save', {
    definition: {
      code: 'CAPACITY',
      name: 'Explicit synthetic final half-hour',
      enabled: true,
      validFrom: '2030-01-01',
      validUntil: '2030-02-28',
      days: Array.from({ length: 7 }, (_, i) => ({
        weekday: i + 1,
        dayType: 'work',
        startMinute: 1408,
        endMinute: 1440,
        breaks: [],
      })),
      earlyOvertime: rounding,
      lateOvertime: rounding,
      restDay: rounding,
      publicHoliday: rounding,
      lateGraceMinutes: 0,
      earlyLeaveGraceMinutes: 0,
      graceMode: 'anomaly_only',
      maxWorkMinutes: 1440,
    },
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await scheduleCommand(admin, 'shift.publish', {
    id: shift.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await scheduleCommand(admin, 'assignment.save', {
    personId: person.id,
    shiftId: shift.id,
    startOn: date,
    endOn: '2030-02-01',
    idempotencyKey: randomUUID(),
  });
  await leaveManagementCommand(admin, 'calendar.save', {
    version: 0,
    definition: { timezone: 'Asia/Singapore', holidays: [], workingDates: [] },
    idempotencyKey: randomUUID(),
  });
  const policy = await command(admin, 'policy.save', {
    name: 'Explicit six-rule zero-cap stress policy',
    definition: {
      enforcementStage: 'save',
      weekStartsOn: 1,
      rules: (['day', 'week', 'month'] as const).flatMap((window) =>
        (['work_minutes', 'overtime_minutes'] as const).map((metric) => ({
          window,
          metric,
          maxMinutes: 0,
          mode: 'block',
        }))
      ),
    },
  });
  await command(admin, 'policy.publish', {
    ...policy,
    expectedCurrentId: null,
  });
  const start = Date.parse(`${date}T23:28:00+08:00`),
    installationId = randomUUID(),
    now = Date.now();
  const events: Array<typeof hrAttendanceEvent.$inferInsert> = [],
    outcomes: Array<typeof hrAttendanceEventOutcome.$inferInsert> = [];
  // The raw rows are synthetic accepted fixtures, not claims of device/face capture.
  // Each minute is a separate complete session; adjacent sessions union to one
  // observed interval while actual derivation still produces count real targets.
  for (let i = 0; i < count; i++) {
    const session = randomUUID();
    for (const [kind, at] of [
      ['clock_in', start + i * 60000],
      ['clock_out', start + (i + 1) * 60000],
    ] as const) {
      const id = randomUUID();
      events.push({
        id,
        companyId: company.id,
        personId: person.id,
        actorId: adminId,
        installationId,
        clientEventId: randomUUID(),
        clientSessionId: session,
        expectedPersonId: person.id,
        kind,
        siteId: site.id,
        source: 'offline_manual',
        deviceCapturedAt: at,
        receivedAt: at,
        businessDate: date,
        timezone: 'Asia/Singapore',
        deviceJson: '{}',
        locationJson: '{"status":"not_requested"}',
        evidenceJson: '{"syntheticCapacityFixture":true}',
        payloadHash: 'synthetic-capacity',
      });
      outcomes.push({
        id: randomUUID(),
        eventId: id,
        companyId: company.id,
        personId: person.id,
        disposition: 'accepted',
        effectiveAt: at,
        effectiveKind: kind,
        effectiveSiteId: site.id,
        timeAuthority: 'device',
        excluded: false,
        locationResultJson: '{}',
        reasonCodesJson: '[]',
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  await atomic((q) => [
    q.insert(hrAttendanceStream).values({
      id: randomUUID(),
      companyId: company.id,
      personId: person.id,
      version: 1,
      createdAt: now,
      updatedAt: now,
    }),
    ...events.map((e) => q.insert(hrAttendanceEvent).values(e)),
    ...outcomes.map((o) => q.insert(hrAttendanceEventOutcome).values(o)),
  ]);
  const input = {
    personId: person.id,
    businessDate: date,
    earlyOvertimeConfirmed: true,
    lateOvertimeConfirmed: true,
  };
  const preview = (await measured(`calculation.preview-${count}`, () =>
    attendanceCommand(admin, 'calculation.preview', input)
  )) as AttendanceCalculation;
  assert.equal(preview.status, 'ready', JSON.stringify(preview.blockers));
  assert.equal(preview.netObservedMinutes, count);
  const saved = (await measured(`calculation.save-${count}`, () =>
    attendanceCommand(admin, 'calculation.save', {
      ...input,
      expectedFingerprint: preview.sourceFingerprint,
      idempotencyKey: randomUUID(),
    })
  )) as { id: string };
  const operation = {
    action: 'attendance.drafts.create' as const,
    data: {
      calculationId: saved.id,
      expectedFingerprint: preview.sourceFingerprint,
    },
  };
  return { company, admin, reviewer, person, site, operation, count };
}

test(
  'WLC01 actual 64-target derivation with six rules crosses month windows, blocks atomically, and consumes one precise exception',
  { skip: !enabled, timeout: 900000 },
  async () => {
    const f = await fixture(64);
    await assert.rejects(
      measured('drafts.create-64-blocked', () =>
        attendanceCommand(f.admin, 'drafts.create', {
          ...f.operation.data,
          idempotencyKey: randomUUID(),
        })
      ),
      /work limits/
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrTimesheet)
          .where(eq(hrTimesheet.companyId, f.company.id))
      ).length,
      0
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrWorkLimitDayRevision)
          .where(eq(hrWorkLimitDayRevision.companyId, f.company.id))
      ).length,
      0
    );
    const e = await measured('evaluation.create-64-six-rules', () =>
      command(f.admin, 'evaluation.create', { operation: f.operation })
    );
    const detail = (await measured('evaluation.detail-64', () =>
      getWorkLimits(f.admin, { view: 'evaluation', id: e.id })
    )) as WorkLimitEvaluation;
    assert.equal(detail.targets.length, 64);
    assert.equal(detail.status, 'blocked');
    assert.equal(detail.sourceCurrent, true);
    assert.equal(
      detail.assessments.length,
      10,
      'two day + two month + one week windows for each metric'
    );
    const [stored] = await db()
      .select()
      .from(hrWorkLimitEvaluation)
      .where(eq(hrWorkLimitEvaluation.id, e.id));
    const source = JSON.parse(stored.sourceJson);
    assert.equal(
      source.days.length,
      59,
      'Jan and Feb 2030 full-month vector, deduplicated week/day windows'
    );
    assert.equal(
      new Set(
        source.days.map(
          (d: { personId: string; date: string }) => d.personId + ':' + d.date
        )
      ).size,
      59
    );
    const x = await measured('exception.request-64', () =>
      command(f.admin, 'exception.request', {
        evaluationId: e.id,
        reason: 'Synthetic whole 64-target exception',
      })
    );
    const pending = (await measured('exception.detail-64-pending', () =>
      getWorkLimits(f.reviewer, { view: 'exception', id: x.id })
    )) as WorkLimitException;
    assert.equal(pending.canReview, true);
    await measured('exception.review-64', () =>
      command(f.reviewer, 'exception.review', {
        ...x,
        decision: 'approved',
        reason: 'Reviewed all 64 synthetic targets',
      })
    );
    const approved = (await measured('exception.detail-64-approved', () =>
      getWorkLimits(f.admin, { view: 'exception', id: x.id })
    )) as WorkLimitException;
    assert.equal(approved.canExecute, true);
    const input = {
      ...f.operation.data,
      workLimitAuthorization: { evaluationId: e.id, exceptionId: x.id },
      idempotencyKey: randomUUID(),
    };
    const made = (await measured('drafts.create-64-authorized', () =>
      attendanceCommand(f.admin, 'drafts.create', input)
    )) as { id: string; ids: string[] };
    assert.equal(made.ids.length, 64);
    assert.deepEqual(
      made.ids,
      detail.targets.map((t) => t.timesheetId)
    );
    const times: Array<typeof hrTimesheet.$inferSelect> = await db()
      .select()
      .from(hrTimesheet)
      .where(eq(hrTimesheet.companyId, f.company.id));
    assert.equal(times.length, 64);
    assert.equal(
      times.reduce((s, t) => s + t.normalMinutes, 0),
      32
    );
    assert.equal(
      times.reduce((s, t) => s + t.otMinutes, 0),
      32
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrAttendanceTimesheetLink)
          .where(eq(hrAttendanceTimesheetLink.companyId, f.company.id))
      ).length,
      64
    );
    const revisions: Array<typeof hrWorkLimitDayRevision.$inferSelect> =
      await db()
        .select()
        .from(hrWorkLimitDayRevision)
        .where(eq(hrWorkLimitDayRevision.companyId, f.company.id));
    assert.equal(revisions.length, 2);
    assert.ok(revisions.every((r) => r.revision === 1));
    const [consumed] = await db()
      .select()
      .from(hrWorkLimitException)
      .where(eq(hrWorkLimitException.id, x.id));
    assert.equal(consumed.status, 'consumed');
    assert.deepEqual(
      await measured('drafts.create-64-replay', () =>
        attendanceCommand(f.admin, 'drafts.create', input)
      ),
      made
    );
    const exact = (await measured('exception.detail-64-consumed', () =>
      getWorkLimits(f.admin, {
        view: 'exception',
        id: x.id,
      })
    )) as WorkLimitException;
    assert.equal(exact.canExecute, false);
    assert.equal(exact.authorization, null);
  }
);

test(
  'WLC02 65 actual targets are rejected without splitting, receipts, links, revisions or partial timesheets',
  { skip: !enabled, timeout: 900000 },
  async () => {
    const f = await fixture(65),
      key = randomUUID();
    await assert.rejects(
      measured('drafts.create-65-rejected', () =>
        attendanceCommand(f.admin, 'drafts.create', {
          ...f.operation.data,
          idempotencyKey: key,
        })
      ),
      /at most 64/
    );
    await assert.rejects(
      measured('evaluation.create-65-rejected', () =>
        command(f.admin, 'evaluation.create', { operation: f.operation })
      ),
      /at most 64/
    );
    for (const table of [
      hrTimesheet,
      hrAttendanceTimesheetLink,
      hrWorkLimitDayRevision,
      hrWorkLimitEvaluation,
    ] as const)
      assert.equal(
        (
          await db()
            .select()
            .from(table)
            .where(eq(table.companyId, f.company.id))
        ).length,
        0
      );
    assert.equal(
      (
        await db()
          .select()
          .from(hrOperationReceipt)
          .where(
            and(
              eq(hrOperationReceipt.companyId, f.company.id),
              eq(hrOperationReceipt.requestKey, key)
            )
          )
      ).length,
      0
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrAttendanceEvent)
          .where(eq(hrAttendanceEvent.companyId, f.company.id))
      ).length,
      130
    );
  }
);
