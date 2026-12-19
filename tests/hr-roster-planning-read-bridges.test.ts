import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { and, eq } from 'drizzle-orm';

import type { AttendanceCalculation } from '../src/config/hr/attendance';
import type { PlanningRun } from '../src/config/hr/roster-planning';
import type {
  ScheduleMonth,
  SchedulePreview,
} from '../src/config/hr/scheduling';
import {
  coreCommand,
  db,
  fixture,
  get as getRoster,
  getScheduling,
  measured,
  scheduleCommand,
  shift,
} from './helpers/hr-roster-fixture';

const { rosterPlanningCommand: command, getRosterPlanning: get } =
  await import('../src/modules/hr/roster-planning');
const { attendanceCommand, getAttendance } =
  await import('../src/modules/hr/attendance');
const { hrAttendanceCalculation } =
  await import('../src/config/db/hr-attendance-schema');
const { hrScheduleSnapshot } =
  await import('../src/config/db/hr-scheduling-schema');
const { hrOperationReceipt, hrTimesheet } =
  await import('../src/config/db/hr-operations-schema');
const { AtomicGuardError } = await import('../src/core/db/atomic');

test('PB01 planning site and full overnight span are enforced through old month, assignment, snapshot and saved attendance calculation readers', async () => {
  const f = await fixture(),
    personId = f.people[0].id,
    day = '2020-06-15',
    next = '2020-06-16';
  const a = await coreCommand(f.admin, 'assignment.save', {
    personId,
    siteId: f.site.id,
    foremanUserId: f.foreman.userId,
    startOn: '2020-01-01',
    endOn: null,
  });
  const b = await coreCommand(f.admin, 'site.save', {
    name: 'Synthetic site B remains authorized',
  });
  await coreCommand(f.admin, 'assignment.save', {
    personId,
    siteId: b.id,
    foremanUserId: f.foreman.userId,
    startOn: '2020-01-01',
    endOn: null,
  });
  const night = await shift(f.admin, {
    code: 'BRIDGE_NIGHT',
    validFrom: '2020-01-01',
    validUntil: '2020-12-31',
    days: Array.from({ length: 7 }, (_, i) => ({
      weekday: i + 1,
      dayType: 'work' as const,
      startMinute: 1320,
      endMinute: 1800,
      breaks: [{ startMinute: 1560, endMinute: 1590 }],
    })),
  });
  const profile = await command(f.admin, 'profile.save', {
    name: 'Explicit bridge profile',
    definition: {
      minRestMinutes: 600,
      maxConsecutiveDays: null,
      maxNetMinutesPerDay: null,
      maxNetMinutesPerWeek: null,
      maxNetMinutesPerMonth: null,
      weekStartsOn: 1,
      applicabilityNote: 'Synthetic bridge permissions, no statutory default',
    },
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'profile.publish', {
    id: profile.id,
    version: 1,
    expectedLatestPublishedId: null,
    idempotencyKey: randomUUID(),
  });
  const created = await command(f.admin, 'run.create', {
    name: 'Synthetic A-site night',
    startOn: day,
    endOn: day,
    profileId: profile.id,
    selection: { mode: 'explicit', personIds: [personId] },
    demands: [
      {
        id: randomUUID(),
        businessDate: day,
        siteId: f.site.id,
        shiftId: night.id,
        requiredSkillIds: [],
        headcount: 1,
      },
    ],
    reason: 'Synthetic permission bridge',
    idempotencyKey: randomUUID(),
  });
  await command(f.admin, 'run.generate', {
    id: created.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  let run = (await get(f.admin, {
    view: 'run',
    id: created.id,
  })) as PlanningRun;
  assert.equal(run.outcome, 'feasible');
  await command(f.admin, 'run.review', {
    id: run.id,
    version: run.version,
    manifestHash: run.manifestHash,
    reason: 'Explicit full result review',
    idempotencyKey: randomUUID(),
  });
  run = (await get(f.admin, { view: 'run', id: run.id })) as PlanningRun;
  await command(f.admin, 'run.publish', {
    id: run.id,
    version: run.version,
    manifestHash: run.manifestHash,
    idempotencyKey: randomUUID(),
  });

  const input = {
    personId,
    businessDate: day,
    observed: [{ startMinute: 1320, endMinute: 1800 }],
    actualBreaks: [{ startMinute: 1560, endMinute: 1590 }],
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
  };
  const preview = (await scheduleCommand(
    f.admin,
    'preview',
    input
  )) as SchedulePreview;
  assert.equal(preview.netObservedMinutes, 450);
  const snapshot = (await scheduleCommand(f.admin, 'snapshot.save', {
    input,
    expectedFingerprint: preview.fingerprint,
    idempotencyKey: randomUUID(),
  })) as { id: string };

  // Build a real reviewed evidence calculation. Its actual evidence is at B,
  // which remains authorized, so only the saved planned site A can deny it.
  const calcInput = {
    personId,
    businessDate: day,
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
  };
  const initial = (await attendanceCommand(
    f.employee,
    'calculation.preview',
    calcInput
  )) as AttendanceCalculation;
  const sessionKey = randomUUID();
  const operations = [
    ['clock_in', day, '22:00'],
    ['break_start', next, '02:00'],
    ['break_end', next, '02:30'],
    ['clock_out', next, '06:00'],
  ].map(([eventKind, date, time]) => ({
    kind: 'add_event',
    clientRef: randomUUID(),
    sessionKey,
    eventKind,
    siteId: b.id,
    occurredAt: Date.parse(`${date}T${time}:00+08:00`),
  }));
  const correction = (await attendanceCommand(f.employee, 'correction.submit', {
    personId,
    businessDate: day,
    sourceFingerprint: initial.attendanceSourceFingerprint,
    operations,
    reason: 'Synthetic reviewed historical evidence',
    attachmentIds: [],
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await attendanceCommand(f.admin, 'correction.review', {
    id: correction.id,
    version: 1,
    decision: 'approved',
    reason: 'Synthetic evidence reviewed',
    idempotencyKey: randomUUID(),
  });
  const actual = (await attendanceCommand(
    f.admin,
    'calculation.preview',
    calcInput
  )) as AttendanceCalculation;
  assert.equal(actual.canSave, true);
  assert.equal(actual.netObservedMinutes, 450);
  const calculation = (await attendanceCommand(f.admin, 'calculation.save', {
    ...calcInput,
    expectedFingerprint: actual.sourceFingerprint,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const [snapshotBefore] = await db()
    .select()
    .from(hrScheduleSnapshot)
    .where(eq(hrScheduleSnapshot.id, snapshot.id));
  const [calculationBefore] = await db()
    .select()
    .from(hrAttendanceCalculation)
    .where(eq(hrAttendanceCalculation.id, calculation.id));

  const query = { personId, month: '2020-06', pageSize: 50 };
  assert.equal(
    ((await getScheduling(f.foreman, { ...query, view: 'assignments' })) as any)
      .total,
    1
  );
  assert.equal(
    (
      (await getScheduling(f.foreman, {
        view: 'snapshots',
        id: snapshot.id,
      })) as any
    ).items.length,
    1
  );
  assert.equal(
    (
      (await getAttendance(f.foreman, {
        view: 'calculation',
        id: calculation.id,
      })) as AttendanceCalculation
    ).netObservedMinutes,
    450
  );
  const beforeHistory = (await getRoster(f.foreman, {
    view: 'history',
    personId,
    businessDate: day,
    pageSize: 50,
  })) as any;
  assert.equal(beforeHistory.total, 2);

  await coreCommand(f.admin, 'assignment.save', {
    id: a.id,
    version: 1,
    personId,
    siteId: f.site.id,
    foremanUserId: f.foreman.userId,
    startOn: '2020-01-01',
    endOn: day,
  });
  const deniedMonth = (await measured('bridge-month-site-span-denied', () =>
    getScheduling(f.foreman, { ...query, view: 'month' })
  )) as ScheduleMonth;
  const denied = deniedMonth.days.find((d) => d.businessDate === day)!;
  assert.equal(denied.status, 'outside_scope');
  assert.equal(denied.shiftId, null);
  assert.equal(denied.snapshotId, null);
  assert.equal(denied.scheduleSource?.selected, null);
  assert.equal(
    (
      (await measured('bridge-assignment-count-filtered', () =>
        getScheduling(f.foreman, { ...query, view: 'assignments' })
      )) as any
    ).total,
    0
  );
  await assert.rejects(
    scheduleCommand(f.foreman, 'preview', input),
    /not found|scope/i
  );
  assert.equal(
    (
      (await measured('bridge-snapshot-count-filtered', () =>
        getScheduling(f.foreman, { ...query, view: 'snapshots' })
      )) as any
    ).total,
    0
  );
  await assert.rejects(
    getScheduling(f.foreman, { view: 'snapshots', id: snapshot.id }),
    /not found/i
  );
  await assert.rejects(
    getAttendance(f.foreman, { view: 'calculation', id: calculation.id }),
    /scope|not found/i
  );
  const hiddenHistory = (await measured(
    'bridge-combined-history-count-filtered',
    () =>
      getRoster(f.foreman, {
        view: 'history',
        personId,
        businessDate: day,
        pageSize: 50,
      })
  )) as any;
  assert.equal(hiddenHistory.total, 0);
  assert.deepEqual(hiddenHistory.items, []);
  assert.equal(
    (
      (await getScheduling(f.employee, {
        view: 'snapshots',
        id: snapshot.id,
      })) as any
    ).items.length,
    1
  );
  assert.equal(
    (
      (await getAttendance(f.employee, {
        view: 'calculation',
        id: calculation.id,
      })) as AttendanceCalculation
    ).netObservedMinutes,
    450
  );
  const own = (await getScheduling(f.employee, {
    ...query,
    view: 'month',
  })) as ScheduleMonth;
  assert.equal(
    own.days.find((d) => d.businessDate === day)!.status,
    'scheduled'
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrScheduleSnapshot)
        .where(eq(hrScheduleSnapshot.id, snapshot.id))
    )[0].previewJson,
    snapshotBefore.previewJson
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceCalculation)
        .where(eq(hrAttendanceCalculation.id, calculation.id))
    )[0].resultJson,
    calculationBefore.resultJson
  );
  await coreCommand(f.admin, 'assignment.save', {
    id: a.id,
    version: 2,
    personId,
    siteId: f.site.id,
    foremanUserId: f.foreman.userId,
    startOn: '2020-01-01',
    endOn: null,
  });
  const q = db(),
    original = q.batch,
    requestKey = randomUUID();
  let injected = false;
  q.batch = async function (statements: any[]) {
    const receiptWrite = statements.some((statement) => {
      try {
        return /insert into "hr_operation_receipt"/i.test(
          statement.toSQL().sql
        );
      } catch {
        return false;
      }
    });
    if (!injected && receiptWrite) {
      injected = true;
      await coreCommand(f.admin, 'assignment.save', {
        id: a.id,
        version: 3,
        personId,
        siteId: f.site.id,
        foremanUserId: f.foreman.userId,
        startOn: '2020-01-01',
        endOn: day,
      });
    }
    return original.call(q, statements);
  };
  try {
    await assert.rejects(
      attendanceCommand(f.foreman, 'drafts.create', {
        calculationId: calculation.id,
        expectedFingerprint: actual.sourceFingerprint,
        idempotencyKey: requestKey,
      }),
      AtomicGuardError
    );
  } finally {
    q.batch = original;
  }
  assert.ok(
    injected,
    'Permission is removed at the final write boundary, after a readable preparation'
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimesheet)
        .where(
          and(
            eq(hrTimesheet.companyId, f.company.id),
            eq(hrTimesheet.personId, personId)
          )
        )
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
