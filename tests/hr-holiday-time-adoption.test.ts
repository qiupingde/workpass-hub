import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  TimeBatchDetail,
  TimeBatchItem,
  TimeBatchPage,
  TimeBatchUnitResult,
} from '../src/config/hr/time-batches';

// The dynamic fixture installs and verifies a fresh isolated SQLite/local-D1
// database before ANY application runtime is imported. Never uses the main DB.
const { fixture, db, operationsCommand, scheduleCommand, shift, day, addDay } =
  await import('./helpers/hr-roster-fixture');
const { preparePreview } = await import('../src/modules/hr/scheduling/preview');
const { timeBatchCommand, getTimeBatches } =
  await import('../src/modules/hr/time-batches');
const { hrTimesheet, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { hrAuditLog } = await import('../src/config/db/hr-core-schema');
const { hrClockSession } = await import('../src/config/db/hr-face-schema');
const { hrAttendanceCalculation, hrAttendanceTimesheetLink } =
  await import('../src/config/db/hr-attendance-schema');
const { hrLeaveCalendar } =
  await import('../src/config/db/hr-leave-management-schema');
const {
  hrHolidayOccurrence: occurrences,
  hrPersonalHolidayObservance: observances,
  hrPersonalCalendarDayRevision: revisions,
} = await import('../src/config/db/hr-holiday-observance-schema');

type Fixture = Awaited<ReturnType<typeof fixture>>;
const timeRow = async (id: string) => {
  const [row] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, id));
  assert.ok(row);
  return row;
};
const receiptRows = (f: Fixture, key: string) =>
  db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, f.company.id),
        eq(hrOperationReceipt.requestKey, key)
      )
    );
const countAudits = async (f: Fixture, action: string) =>
  (
    await db()
      .select()
      .from(hrAuditLog)
      .where(
        and(
          eq(hrAuditLog.companyId, f.company.id),
          eq(hrAuditLog.action, action)
        )
      )
  ).length;
async function bumpDay(f: Fixture, personId: string, date: string) {
  // Synthetic concurrent writer: change only the revision, not a user lifecycle.
  await db()
    .run(sql`insert into hr_personal_calendar_day_revision(company_id,person_id,date,version,updated_at)
    values(${f.company.id},${personId},${date},1,${Date.now()})
    on conflict(company_id,person_id,date) do update set version=version+1,updated_at=excluded.updated_at`);
}

/** Explicit synthetic immutable classification, not raw device/camera evidence. */
async function derivedNight() {
  const f = await fixture();
  const night = await shift(f.admin, {
    code: 'NIGHT',
    days: Array.from({ length: 7 }, (_, i) => ({
      weekday: i + 1,
      dayType: 'work',
      startMinute: 1320,
      endMinute: 1560,
      breaks: [],
    })),
  });
  await db()
    .insert(hrLeaveCalendar)
    .values({
      companyId: f.company.id,
      version: 1,
      definitionJson: JSON.stringify({
        timezone: 'Asia/Singapore',
        holidays: [day],
        workingDates: [],
      }),
      updatedAt: Date.now(),
    });
  await scheduleCommand(f.admin, 'assignment.save', {
    personId: f.people[0].id,
    shiftId: night.id,
    startOn: '2035-06-01',
    endOn: '2035-06-30',
    idempotencyKey: randomUUID(),
  });
  const input = {
    personId: f.people[0].id,
    businessDate: day,
    observed: [{ startMinute: 1320, endMinute: 1560 }],
    actualBreaks: [],
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
  };
  const preview = await preparePreview(f.admin, input);
  const time = await operationsCommand(f.admin, 'time.save', {
    personId: f.people[0].id,
    siteId: f.site.id,
    date: addDay(day),
    startTime: '00:00',
    endTime: '02:00',
    normalMinutes: 120,
    otMinutes: 0,
    idempotencyKey: randomUUID(),
  });
  const calculationId = randomUUID();
  const frozen = JSON.stringify({
    ...preview.preview,
    observed: input.observed,
    actualBreaks: [],
  });
  await db().insert(hrAttendanceCalculation).values({
    id: calculationId,
    companyId: f.company.id,
    personId: f.people[0].id,
    businessDate: day,
    timezone: 'Asia/Singapore',
    streamVersion: 1,
    fingerprint: preview.preview.fingerprint,
    resultJson: frozen,
    sourceJson: '{}',
    createdBy: f.admin.userId,
    createdAt: Date.now(),
  });
  await db()
    .insert(hrAttendanceTimesheetLink)
    .values({
      id: randomUUID(),
      companyId: f.company.id,
      personId: f.people[0].id,
      calculationId,
      sourceKey: `synthetic-holiday-night-${randomUUID()}`,
      timesheetId: time.id,
      timesheetVersion: 1,
      createdAt: Date.now(),
    });
  return { ...f, timeId: time.id, calculationId, frozen };
}
async function changePriorNightDate(
  f: Awaited<ReturnType<typeof derivedNight>>
) {
  // Public confirmation deliberately prevents changing adopted history. This
  // fixture injects an already-stale historical source to test the repair path.
  const now = Date.now(),
    occurrenceId = randomUUID();
  await db().insert(occurrences).values({
    id: occurrenceId,
    companyId: f.company.id,
    originalOn: day,
    legacyAnchorOn: day,
    version: 1,
    status: 'active',
    firstCalendarVersion: 1,
    lastCalendarVersion: 1,
    createdAt: now,
    updatedAt: now,
  });
  await db()
    .insert(observances)
    .values({
      id: randomUUID(),
      companyId: f.company.id,
      personId: f.people[0].id,
      occurrenceId,
      originalOn: day,
      observedOn: addDay(day, 2),
      version: 1,
      status: 'confirmed',
      occurrenceVersion: 1,
      calendarVersion: 1,
      applicabilityBasis: 'Explicit synthetic stale-history fixture',
      managementReason: 'Synthetic only',
      employeeNote: 'Synthetic only',
      confirmedBy: f.admin.userId,
      confirmedAt: now,
      createdBy: f.admin.userId,
      createdAt: now,
      updatedAt: now,
    });
  await bumpDay(f, f.people[0].id, day);
  await bumpDay(f, f.people[0].id, addDay(day, 2));
}

test('C3E legacy clock-only link with null calculationId submits and approves without inventing PH classification', async () => {
  const f = await fixture(),
    clockId = randomUUID();
  const time = await operationsCommand(f.admin, 'time.save', {
    personId: f.people[0].id,
    siteId: f.site.id,
    date: day,
    normalMinutes: 95,
    otMinutes: 0,
    idempotencyKey: randomUUID(),
  });
  // Synthetic old-schema-compatible clock/link; this case does not claim an
  // actual face/device capture. All time transitions use the real service.
  await db()
    .insert(hrClockSession)
    .values({
      id: clockId,
      companyId: f.company.id,
      personId: f.people[0].id,
      userId: f.employee.userId,
      siteId: f.site.id,
      startedAt: Date.parse(`${day}T09:00:00+08:00`),
      endedAt: Date.parse(`${day}T10:35:00+08:00`),
      status: 'closed',
      version: 2,
    });
  await db()
    .insert(hrAttendanceTimesheetLink)
    .values({
      id: randomUUID(),
      companyId: f.company.id,
      personId: f.people[0].id,
      clockSessionId: clockId,
      calculationId: null,
      sourceKey: `synthetic-legacy-clock-${clockId}`,
      timesheetId: time.id,
      timesheetVersion: 1,
      createdAt: Date.now(),
    });
  await bumpDay(f, f.people[0].id, day);
  await operationsCommand(f.admin, 'time.submit', {
    id: time.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await operationsCommand(f.admin, 'time.approve', {
    id: time.id,
    version: 2,
    idempotencyKey: randomUUID(),
  });
  const after = await timeRow(time.id);
  assert.deepEqual(
    [after.status, after.version, after.normalMinutes, after.otMinutes],
    ['approved', 3, 95, 0]
  );
  const [link] = await db()
    .select()
    .from(hrAttendanceTimesheetLink)
    .where(eq(hrAttendanceTimesheetLink.timesheetId, time.id));
  assert.equal(link.calculationId, null);
  assert.equal(link.clockSessionId, clockId);
  assert.equal(
    (
      await db()
        .select()
        .from(hrAttendanceCalculation)
        .where(eq(hrAttendanceCalculation.companyId, f.company.id))
    ).length,
    0
  );
});

test('C3E stale overnight derived submitted time cannot approve but can reject; prior business-date change preserves saved JSON', async () => {
  const f = await derivedNight();
  await operationsCommand(f.admin, 'time.submit', {
    id: f.timeId,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await changePriorNightDate(f);
  const key = randomUUID();
  await assert.rejects(
    () =>
      operationsCommand(f.admin, 'time.approve', {
        id: f.timeId,
        version: 2,
        idempotencyKey: key,
      }),
    /personal holiday source/i
  );
  assert.equal((await timeRow(f.timeId)).status, 'submitted');
  assert.equal((await receiptRows(f, key)).length, 0);
  assert.equal(await countAudits(f, 'time.approve'), 0);
  await operationsCommand(f.admin, 'time.reject', {
    id: f.timeId,
    version: 2,
    reason: 'Repair obsolete synthetic prior-date classification',
    idempotencyKey: randomUUID(),
  });
  const after = await timeRow(f.timeId);
  assert.deepEqual(
    [after.status, after.version, after.normalMinutes],
    ['rejected', 3, 120]
  );
  const [saved] = await db()
    .select()
    .from(hrAttendanceCalculation)
    .where(eq(hrAttendanceCalculation.id, f.calculationId));
  assert.equal(saved.resultJson, f.frozen);
});

test('C3E successful approve receipt precedes stale-source checks and rejects same-key changed payload', async () => {
  const f = await derivedNight();
  await operationsCommand(f.admin, 'time.submit', {
    id: f.timeId,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const command = {
    id: f.timeId,
    version: 2,
    reason: 'Synthetic initial approval',
    idempotencyKey: randomUUID(),
  };
  const first = await operationsCommand(f.admin, 'time.approve', command);
  await changePriorNightDate(f);
  assert.deepEqual(
    await operationsCommand(f.admin, 'time.approve', command),
    first
  );
  assert.deepEqual(
    await operationsCommand(f.admin, 'time.approve', command),
    first
  );
  await assert.rejects(
    () =>
      operationsCommand(f.admin, 'time.approve', {
        ...command,
        reason: 'Changed payload',
      }),
    /[Ii]dempotency/
  );
  const after = await timeRow(f.timeId);
  assert.deepEqual(
    [after.status, after.version, after.normalMinutes],
    ['approved', 3, 120]
  );
  assert.equal((await receiptRows(f, command.idempotencyKey)).length, 1);
  assert.equal(await countAudits(f, 'time.approve'), 1);
});

test('C3E unit.submit final-item day revision 0 to 1 rolls back all ten rows; fresh retry and successful receipt replay commit once', async () => {
  const f = await fixture(10);
  const batch = await timeBatchCommand(f.admin, 'batch.create', {
    siteId: f.site.id,
    date: day,
    selection: { mode: 'explicit', personIds: f.people.map((p) => p.id) },
    template: {
      startTime: '09:00',
      endTime: '18:00',
      breakMinutes: 60,
      normalMinutes: 480,
      otMinutes: 0,
      remark: 'Synthetic holiday atomicity',
    },
    idempotencyKey: randomUUID(),
  });
  const detail = () =>
    getTimeBatches(f.admin, {
      view: 'batch',
      id: batch.id,
    }) as Promise<TimeBatchDetail>;
  let header = await detail();
  while (!header.previewComplete) {
    await timeBatchCommand(f.admin, 'batch.preview', {
      id: batch.id,
      version: header.version,
      idempotencyKey: randomUUID(),
    });
    header = await detail();
  }
  assert.equal(header.previewProcessed, 10);
  const unitInput = async () => {
    const b = await detail(),
      u = b.units[0];
    return {
      id: batch.id,
      version: b.version,
      unitId: u.id,
      unitRevision: u.revision,
      expectedInputHash: u.inputHash,
      idempotencyKey: randomUUID(),
    };
  };
  const saved = (await timeBatchCommand(
    f.admin,
    'unit.save',
    await unitInput()
  )) as TimeBatchUnitResult;
  assert.equal(saved.outcome, 'committed');
  const list = (await getTimeBatches(f.admin, {
    view: 'items',
    id: batch.id,
    pageSize: 20,
  })) as TimeBatchPage<TimeBatchItem>;
  const last = list.items.at(-1)!;
  assert.ok(last.personId);
  assert.equal(list.items.length, 10);
  const input = await unitInput(),
    beforeHeader = await detail();
  const q = db(),
    originalBatch = q.batch;
  let injected = false;
  // A deterministic concurrent writer runs after ALL ten preparations, just
  // before the genuine SQL batch. Actual SQL, rollback and service are not mocked.
  q.batch = async function (statements: any[]) {
    const writesTime = statements.some((statement) =>
      /update "hr_timesheet" set "status"/i.test(statement.toSQL().sql)
    );
    if (!injected && writesTime) {
      injected = true;
      await bumpDay(f, last.personId!, day);
    }
    return originalBatch.call(q, statements);
  };
  try {
    await assert.rejects(() => timeBatchCommand(f.admin, 'unit.submit', input));
  } finally {
    q.batch = originalBatch;
  }
  assert.equal(injected, true, 'fault occurred at the actual submission batch');
  const afterRows = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.companyId, f.company.id));
  assert.equal(afterRows.length, 10);
  assert.ok(
    afterRows.every(
      (row: typeof hrTimesheet.$inferSelect) =>
        row.status === 'draft' && row.version === 1 && row.normalMinutes === 480
    )
  );
  assert.equal((await receiptRows(f, input.idempotencyKey)).length, 0);
  assert.equal(
    await countAudits(f, 'time.submit'),
    0,
    'the preceding nine audit writes also rolled back'
  );
  assert.equal((await detail()).version, beforeHeader.version);
  const afterItems = (await getTimeBatches(f.admin, {
    view: 'items',
    id: batch.id,
    pageSize: 20,
  })) as TimeBatchPage<TimeBatchItem>;
  assert.ok(
    afterItems.items.every(
      (item) => item.status === 'saved' && item.target?.status === 'draft'
    )
  );
  // No successful receipt exists, so same original command may freshly prepare
  // against revision 1 without changing its business intent or idempotency key.
  const committed = (await timeBatchCommand(
    f.admin,
    'unit.submit',
    input
  )) as TimeBatchUnitResult;
  assert.equal(committed.outcome, 'committed');
  assert.equal(committed.items.length, 10);
  await bumpDay(f, last.personId!, day);
  const replay = (await timeBatchCommand(
    f.admin,
    'unit.submit',
    input
  )) as TimeBatchUnitResult;
  assert.deepEqual(replay, { ...committed, outcome: 'replayed' });
  const finalRows = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.companyId, f.company.id));
  assert.ok(
    finalRows.every(
      (row: typeof hrTimesheet.$inferSelect) =>
        row.status === 'submitted' &&
        row.version === 2 &&
        row.normalMinutes === 480
    )
  );
  assert.equal((await receiptRows(f, input.idempotencyKey)).length, 1);
  assert.equal(await countAudits(f, 'time.submit'), 10);
});
