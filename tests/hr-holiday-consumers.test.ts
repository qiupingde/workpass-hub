import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  ScheduleMonth,
  SchedulePage,
  ScheduleSnapshot,
} from '../src/config/hr/scheduling';

// No runtime application import before the fixture installs and asserts its isolated database.
const {
  fixture,
  db,
  scheduleCommand,
  getScheduling,
  operationsCommand,
  shift,
  readDay,
  day,
  addDay,
} = await import('./helpers/hr-roster-fixture');
const { atomic } = await import('../src/core/db/atomic');
const { preparePreview, snapshotSourceGuards } =
  await import('../src/modules/hr/scheduling/preview');
const { prepareTimeSubmit } =
  await import('../src/modules/hr/operations/time-plan');
const { hrLeaveCalendar } =
  await import('../src/config/db/hr-leave-management-schema');
const {
  hrHolidayOccurrence: occurrences,
  hrPersonalHolidayObservance: observances,
  hrPersonalCalendarDayRevision: revisions,
} = await import('../src/config/db/hr-holiday-observance-schema');
const { hrScheduleSnapshot } =
  await import('../src/config/db/hr-scheduling-schema');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const { hrAssignment } = await import('../src/config/db/hr-core-schema');
const { currentForecast } =
  await import('../src/modules/hr/roster-planning/reads');
const { hrAttendanceCalculation, hrAttendanceTimesheetLink } =
  await import('../src/config/db/hr-attendance-schema');

async function setup(night = false) {
  const f = await fixture(2);
  const scheduled = night
    ? await shift(f.admin, {
        code: 'NIGHT',
        days: Array.from({ length: 7 }, (_, i) => ({
          weekday: i + 1,
          dayType: 'work',
          startMinute: 1320,
          endMinute: 1560,
          breaks: [],
        })),
      })
    : f.shift;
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
  for (const person of f.people)
    await scheduleCommand(f.admin, 'assignment.save', {
      personId: person.id,
      shiftId: scheduled.id,
      startOn: '2035-06-01',
      endOn: '2035-06-30',
      idempotencyKey: randomUUID(),
    });
  return f;
}
const previewInput = (personId: string, businessDate = day) => ({
  personId,
  businessDate,
  observed: [{ startMinute: 540, endMinute: 1080 }],
  actualBreaks: [{ startMinute: 720, endMinute: 780 }],
  earlyOvertimeConfirmed: false,
  lateOvertimeConfirmed: false,
});

/** Synthetic confirmed source setup only. Lifecycle commands have separate service tests. */
async function seedObservation(
  f: Awaited<ReturnType<typeof setup>>,
  originalOn = day,
  observedOn = addDay(day)
) {
  const occurrenceId = randomUUID(),
    id = randomUUID(),
    now = Date.now();
  await db().insert(occurrences).values({
    id: occurrenceId,
    companyId: f.company.id,
    originalOn,
    legacyAnchorOn: originalOn,
    version: 1,
    status: 'active',
    firstCalendarVersion: 1,
    lastCalendarVersion: 1,
    createdAt: now,
    updatedAt: now,
  });
  await db().insert(observances).values({
    id,
    companyId: f.company.id,
    personId: f.people[0].id,
    occurrenceId,
    originalOn,
    observedOn,
    version: 1,
    status: 'confirmed',
    occurrenceVersion: 1,
    calendarVersion: 1,
    applicabilityBasis: 'Synthetic integration test',
    managementReason: 'Private synthetic manager reason',
    employeeNote: 'Synthetic employee note',
    confirmedBy: f.admin.userId,
    confirmedAt: now,
    createdBy: f.admin.userId,
    createdAt: now,
    updatedAt: now,
  });
  for (const date of [originalOn, observedOn])
    await db().insert(revisions).values({
      companyId: f.company.id,
      personId: f.people[0].id,
      date,
      version: 1,
      updatedAt: now,
    });
  return { id, occurrenceId };
}

test('C3E scheduling month and preview share personal dates while preserving work minutes and other people', async () => {
  const f = await setup();
  const before = await preparePreview(f.admin, previewInput(f.people[0].id));
  const forecastBefore = await currentForecast(f.admin, {
    personId: f.people[0].id,
    startOn: day,
    endOn: addDay(day),
  });
  const source = await seedObservation(f);
  const original = await preparePreview(f.admin, previewInput(f.people[0].id));
  const observed = await preparePreview(
    f.admin,
    previewInput(f.people[0].id, addDay(day))
  );
  const other = await preparePreview(f.admin, previewInput(f.people[1].id));
  assert.equal(before.preview.rawBuckets?.publicHolidayMinutes, 480);
  assert.equal(original.preview.rawBuckets?.publicHolidayMinutes, 0);
  assert.equal(observed.preview.rawBuckets?.publicHolidayMinutes, 480);
  assert.equal(other.preview.rawBuckets?.publicHolidayMinutes, 480);
  assert.equal(original.preview.plannedMinutes, before.preview.plannedMinutes);
  assert.equal(
    observed.preview.netObservedMinutes,
    before.preview.netObservedMinutes
  );
  const month = (await getScheduling(f.employee, {
    view: 'month',
    month: '2035-06',
  })) as ScheduleMonth;
  const root = month.days.find((d) => d.businessDate === day)!;
  const target = month.days.find((d) => d.businessDate === addDay(day))!;
  assert.equal(root.calendar.holiday, false);
  assert.equal(target.calendar.holiday, true);
  assert.equal(root.calendar.holidaySource?.[0].observanceId, source.id);
  assert.equal(root.calendar.holidaySource?.[0].canOpenRecord, true);
  assert.equal(
    JSON.stringify(month).includes('Private synthetic manager reason'),
    false
  );
  const foreman = (await getScheduling(f.foreman, {
    view: 'month',
    personId: f.people[0].id,
    month: '2035-06',
  })) as ScheduleMonth;
  assert.equal(
    foreman.days.find((d) => d.businessDate === day)?.calendar
      .holidaySource?.[0].canOpenRecord,
    false
  );
  const roster = await readDay(f.employee, f.people[0].id, addDay(day));
  assert.equal(roster.calendar?.[0].holiday, true);
  const forecastAfter = await currentForecast(f.admin, {
    personId: f.people[0].id,
    startOn: day,
    endOn: addDay(day),
  });
  assert.equal(
    forecastAfter.plannedNetMinutes,
    forecastBefore.plannedNetMinutes
  );
  assert.equal(
    forecastAfter.days.find((d) => d.date === addDay(day))?.calendar?.holiday,
    true
  );
  assert.equal(forecastAfter.plannedOvertime, 'not_inferred');
});

test('C3E prepared snapshot rejects missing-day revision 0 to 1 even after semantics return unchanged', async () => {
  const f = await setup();
  const prepared = await preparePreview(f.admin, previewInput(f.people[0].id));
  await db().insert(revisions).values({
    companyId: f.company.id,
    personId: f.people[0].id,
    date: day,
    version: 1,
    updatedAt: Date.now(),
  });
  const fresh = await preparePreview(f.admin, previewInput(f.people[0].id));
  assert.equal(fresh.preview.fingerprint, prepared.preview.fingerprint);
  await assert.rejects(() =>
    atomic(() => snapshotSourceGuards(f.admin, prepared))
  );
  await atomic(() => snapshotSourceGuards(f.admin, fresh));
});

test('C3E a daytime preview does not label an unused next-day personal holiday as ordinary', async () => {
  const f = await setup();
  await seedObservation(f);
  const p = await preparePreview(f.employee, previewInput(f.people[0].id));
  assert.equal(p.lastDate, day);
  assert.deepEqual(
    p.preview.calendar.map((d) => d.date),
    [day]
  );
  assert.equal(p.preview.calendar[0].holiday, false);
  assert.equal(p.calculationInput?.calendar.length, 2);
  const next = await preparePreview(
    f.employee,
    previewInput(f.people[0].id, addDay(day))
  );
  assert.equal(next.preview.calendar[0].holiday, true);
});

test('C3E frozen scheduling history stays byte-identical and is not filled from today after a personal date change', async () => {
  const f = await setup();
  const p = await preparePreview(f.admin, previewInput(f.people[0].id));
  const saved = (await scheduleCommand(f.admin, 'snapshot.save', {
    input: p.preview.input,
    expectedFingerprint: p.preview.fingerprint,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const [before] = await db()
    .select()
    .from(hrScheduleSnapshot)
    .where(eq(hrScheduleSnapshot.id, saved.id));
  await seedObservation(f);
  const history = (await getScheduling(f.employee, {
    view: 'snapshots',
    id: saved.id,
  })) as SchedulePage<ScheduleSnapshot>;
  assert.equal(history.items.length, 1);
  assert.equal(history.items[0].preview.calendar[0].holiday, true);
  assert.equal(
    history.items[0].preview.calendar[0].personalCalendarDay,
    undefined
  );
  const [after] = await db()
    .select()
    .from(hrScheduleSnapshot)
    .where(eq(hrScheduleSnapshot.id, saved.id));
  assert.equal(after.previewJson, before.previewJson);
});

test('C3E outside-scope month dates never expose personal source references', async () => {
  const f = await setup();
  await seedObservation(f);
  await db()
    .update(hrAssignment)
    .set({ endOn: day, version: sql`${hrAssignment.version}+1` })
    .where(
      and(
        eq(hrAssignment.companyId, f.company.id),
        eq(hrAssignment.personId, f.people[0].id)
      )
    );
  const month = (await getScheduling(f.foreman, {
    view: 'month',
    personId: f.people[0].id,
    month: '2035-06',
  })) as ScheduleMonth;
  const target = month.days.find((d) => d.businessDate === addDay(day))!;
  assert.equal(target.status, 'outside_scope');
  assert.equal(target.calendar.holidaySource, undefined);
  assert.equal(target.calendar.personalCalendarDay, undefined);
  assert.equal(target.scheduleSource?.selected, null);
});

test('C3E manual time submission guards the personal date but never rewrites canonical minutes', async () => {
  const f = await setup();
  const time = (await operationsCommand(f.admin, 'time.save', {
    personId: f.people[0].id,
    siteId: f.site.id,
    date: addDay(day),
    normalMinutes: 60,
    otMinutes: 0,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const command = { id: time.id, version: 1, idempotencyKey: randomUUID() };
  const plan = await prepareTimeSubmit(f.admin, command);
  await seedObservation(f);
  await assert.rejects(() => atomic((q) => plan.build(q)));
  const [before] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, time.id));
  assert.equal(before.status, 'draft');
  assert.equal(before.normalMinutes, 60);
  await operationsCommand(f.admin, 'time.submit', command);
  const [after] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, time.id));
  assert.equal(after.status, 'submitted');
  assert.equal(after.normalMinutes, 60);
});

test('C3E overnight derived drafts recheck both frozen dates before submission, including a changed prior date', async () => {
  const f = await setup(true);
  const input = {
    ...previewInput(f.people[0].id),
    observed: [{ startMinute: 1320, endMinute: 1560 }],
    actualBreaks: [],
  };
  const p = await preparePreview(f.admin, input);
  assert.equal(p.lastDate, addDay(day));
  const time = (await operationsCommand(f.admin, 'time.save', {
    personId: f.people[0].id,
    siteId: f.site.id,
    date: addDay(day),
    startTime: '00:00',
    endTime: '02:00',
    normalMinutes: 120,
    otMinutes: 0,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const calculationId = randomUUID();
  // This is an explicit synthetic source fixture for the adoption guard, not an
  // assertion that the raw-device-to-timesheet flow executed in this case.
  const frozen = JSON.stringify({
    ...p.preview,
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
    fingerprint: p.preview.fingerprint,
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
      sourceKey: `synthetic-${randomUUID()}`,
      timesheetId: time.id,
      timesheetVersion: 1,
      createdAt: Date.now(),
    });
  const command = { id: time.id, version: 1, idempotencyKey: randomUUID() };
  const prepared = await prepareTimeSubmit(f.admin, command);
  await seedObservation(f, day, addDay(day, 2));
  await assert.rejects(() => atomic((q) => prepared.build(q)));
  await assert.rejects(
    () => prepareTimeSubmit(f.admin, command),
    /personal holiday source/i
  );
  const [saved] = await db()
    .select()
    .from(hrAttendanceCalculation)
    .where(eq(hrAttendanceCalculation.id, calculationId));
  assert.equal(saved.resultJson, frozen);
  await operationsCommand(f.admin, 'time.void', {
    id: time.id,
    version: 1,
    reason: 'Resolve the explicitly obsolete derived source',
    idempotencyKey: randomUUID(),
  });
  const [voided] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, time.id));
  assert.equal(voided.status, 'void');
});

test('C3E successful time submission receipts remain replayable after a later personal revision', async () => {
  const f = await setup();
  const saved = (await operationsCommand(f.admin, 'time.save', {
    personId: f.people[0].id,
    siteId: f.site.id,
    date: addDay(day),
    normalMinutes: 45,
    otMinutes: 0,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const command = { id: saved.id, version: 1, idempotencyKey: randomUUID() };
  const first = await operationsCommand(f.admin, 'time.submit', command);
  // Directly inject only the revision to test receipt order. Public observance
  // confirmation must independently refuse adopted submitted history.
  await db()
    .insert(revisions)
    .values({
      companyId: f.company.id,
      personId: f.people[0].id,
      date: addDay(day),
      version: 1,
      updatedAt: Date.now(),
    });
  assert.deepEqual(
    await operationsCommand(f.admin, 'time.submit', command),
    first
  );
  const [time] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, saved.id));
  assert.equal(time.version, 2);
  assert.equal(time.status, 'submitted');
  assert.equal(time.normalMinutes, 45);
});
