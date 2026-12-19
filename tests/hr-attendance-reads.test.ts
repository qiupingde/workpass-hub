import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import type { AttendanceEventKind } from '../src/config/hr/attendance';
import type { ScheduleShiftDefinition } from '../src/config/hr/scheduling';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

// Isolated synthetic read-service fixtures, not real device/GPS validation.
const directory = await mkdtemp(join(tmpdir(), 'workpass-attendance-reads-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-attendance-read-tests',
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
const d1 = process.env.HR_ATTENDANCE_READS_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrAssignment, hrEmployment, hrMembership, hrPerson } =
  await import('../src/config/db/hr-core-schema');
const {
  hrAttendanceEvent,
  hrAttendanceEventOutcome,
  hrAttendanceStream,
  hrAttendanceCalculation,
  hrAttendanceDay,
} = await import('../src/config/db/hr-attendance-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { hrLeaveCalendar } =
  await import('../src/config/db/hr-leave-management-schema');
const { coreCommand, createCompany, getContext } =
  await import('../src/modules/hr/core');
const { scheduleCommand } = await import('../src/modules/hr/scheduling');
const { leaveManagementCommand } =
  await import('../src/modules/hr/leave-management');
const {
  events,
  eventDetail,
  sessions,
  sessionDetail,
  days,
  anomalies,
  daySource,
} = await import('../src/modules/hr/attendance/reads');
const { prepareCalculation } =
  await import('../src/modules/hr/attendance/calculations');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});
const at = (day: string, clock: string) =>
  Date.parse(`${day}T${clock}:00+08:00`);
const forbidden = (error: any) => error?.status === 403;
async function fixture() {
  const ids = {
    admin: randomUUID(),
    worker: randomUUID(),
    foreman: randomUUID(),
    finance: randomUUID(),
  };
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic reader',
        email: `${id}@attendance-read.example.test`,
      });
  const company = await createCompany(ids.admin, {
    name: 'Synthetic attendance reads',
  });
  const admin = await getContext(ids.admin, company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic reader employee',
    status: 'active',
  });
  for (const [key, role, personId] of [
    ['worker', 'employee', person.id],
    ['foreman', 'foreman', null],
    ['finance', 'finance', null],
  ] as const)
    await coreCommand(admin, 'member.save', {
      email: `${ids[key]}@attendance-read.example.test`,
      role,
      personId,
    });
  const worker = await getContext(ids.worker, company.id),
    foreman = await getContext(ids.foreman, company.id),
    finance = await getContext(ids.finance, company.id);
  const a = await coreCommand(admin, 'site.save', { name: 'Synthetic site A' }),
    b = await coreCommand(admin, 'site.save', { name: 'Synthetic site B' });
  const assign = (startOn: string, endOn = startOn, siteId = a.id) =>
    coreCommand(admin, 'assignment.save', {
      personId: person.id,
      siteId,
      foremanUserId: ids.foreman,
      startOn,
      endOn,
    });
  async function event(
    day: string,
    kind: AttendanceEventKind,
    clock: string,
    options: {
      key?: string;
      rawSite?: string;
      effectiveSite?: string;
      effectiveDay?: string;
      effectiveClock?: string;
      personId?: string;
      disposition?: 'accepted' | 'review_required';
      excluded?: boolean;
    } = {}
  ) {
    const id = randomUUID(),
      instant = at(day, clock),
      target = options.personId ?? person.id;
    await db()
      .insert(hrAttendanceEvent)
      .values({
        id,
        companyId: company.id,
        personId: target,
        actorId: ids.worker,
        installationId: 'synthetic',
        clientEventId: randomUUID(),
        clientSessionId: options.key ?? randomUUID(),
        expectedPersonId: target,
        kind,
        siteId: options.rawSite ?? a.id,
        source: 'web_manual',
        deviceCapturedAt: instant,
        receivedAt: instant,
        businessDate: day,
        timezone: 'Asia/Singapore',
        deviceJson: 'null',
        locationJson: 'null',
        evidenceJson: '{}',
        payloadHash: 'synthetic',
      });
    await db()
      .insert(hrAttendanceEventOutcome)
      .values({
        id: randomUUID(),
        eventId: id,
        companyId: company.id,
        personId: target,
        disposition: options.disposition ?? 'accepted',
        effectiveAt: at(
          options.effectiveDay ?? day,
          options.effectiveClock ?? clock
        ),
        effectiveKind: kind,
        effectiveSiteId: options.effectiveSite ?? options.rawSite ?? a.id,
        timeAuthority: 'server',
        excluded: options.excluded ?? false,
        locationResultJson: '{}',
        reasonCodesJson: '[]',
        createdAt: instant,
        updatedAt: instant,
      });
    return id;
  }
  async function work(
    day: string,
    start: string,
    end: string,
    options: Parameters<typeof event>[3] = {}
  ) {
    const key = options.key ?? randomUUID();
    const first = await event(day, 'clock_in', start, { ...options, key });
    const last = await event(day, 'clock_out', end, { ...options, key });
    return { key, first, last };
  }
  async function schedule(
    startOn = '2020-06-01',
    endOn = '2020-06-30',
    overnight = false,
    extra: Partial<ScheduleShiftDefinition> = {}
  ) {
    const rounding = {
      minimumMinutes: 0,
      roundingMinutes: 1 as const,
      rounding: 'floor' as const,
    };
    const definition: ScheduleShiftDefinition = {
      code: 'SYNTHETIC_' + startOn,
      name: 'Synthetic weekday shift',
      enabled: true,
      validFrom: startOn,
      validUntil: endOn,
      days: Array.from({ length: 7 }, (_, i) => ({
        weekday: i + 1,
        dayType: i < 5 ? 'work' : 'rest',
        startMinute: i < 5 ? (overnight ? 1320 : 540) : null,
        endMinute: i < 5 ? (overnight ? 1800 : 1020) : null,
        breaks:
          i < 5 && !overnight ? [{ startMinute: 720, endMinute: 780 }] : [],
      })),
      earlyOvertime: rounding,
      lateOvertime: rounding,
      restDay: rounding,
      publicHoliday: rounding,
      lateGraceMinutes: 5,
      earlyLeaveGraceMinutes: 5,
      graceMode: 'anomaly_only',
      maxWorkMinutes: null,
      ...extra,
    };
    const shift = (await scheduleCommand(admin, 'shift.save', {
      definition,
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
      startOn,
      endOn,
      idempotencyKey: randomUUID(),
    });
  }
  return {
    ids,
    company,
    admin,
    person,
    worker,
    foreman,
    finance,
    a,
    b,
    assign,
    event,
    work,
    schedule,
  };
}

test('event pagination counts only rows readable at both original and corrected scopes', async () => {
  const f = await fixture();
  await f.assign('2020-06-01');
  const one = await f.event('2020-06-01', 'clock_in', '09:00');
  const hiddenSite = await f.event('2020-06-01', 'clock_in', '10:00', {
    effectiveSite: f.b.id,
  });
  const two = await f.event('2020-06-01', 'clock_in', '11:00');
  const hiddenDate = await f.event('2020-06-01', 'clock_in', '12:00', {
    effectiveDay: '2020-06-02',
  });
  const query = { personId: f.person.id, month: '2020-06', pageSize: 1 };
  const first = await events(f.foreman, query),
    second = await events(f.foreman, { ...query, page: 2 }),
    empty = await events(f.foreman, { ...query, page: 3 });
  assert.equal(first.total, 2);
  assert.equal(second.total, 2);
  assert.equal(empty.total, 2);
  assert.deepEqual(
    first.items.map((r) => r.id),
    [two]
  );
  assert.deepEqual(
    second.items.map((r) => r.id),
    [one]
  );
  assert.equal(empty.items.length, 0);
  await assert.rejects(eventDetail(f.foreman, hiddenSite), forbidden);
  await assert.rejects(eventDetail(f.foreman, hiddenDate), forbidden);
  assert.equal((await events(f.admin, query)).total, 4);
});

test('cross-date raw session rows are expanded as a whole and never paired from a visible fragment', async () => {
  const f = await fixture();
  await f.assign('2020-06-01');
  const key = randomUUID();
  await f.event('2020-06-01', 'clock_in', '22:00', { key });
  await f.event('2020-06-02', 'clock_out', '06:00', { key });
  const query = { personId: f.person.id, businessDate: '2020-06-01' };
  assert.equal((await sessions(f.foreman, query)).total, 0);
  await assert.rejects(sessionDetail(f.foreman, key), forbidden);
  await f.assign('2020-06-02');
  const visible = await sessions(f.foreman, query);
  assert.equal(visible.total, 1);
  assert.equal(visible.items[0].status, 'closed');
  assert.equal(
    visible.items[0].workIntervals[0].endAt -
      visible.items[0].workIntervals[0].startAt,
    8 * 3600000
  );
  assert.equal((await sessionDetail(f.foreman, key)).eventIds.length, 2);
});

test('32-hour sessions require the intermediate calendar day, and hidden groups do not affect pagination', async () => {
  const f = await fixture();
  await f.assign('2020-06-01');
  await f.assign('2020-06-03');
  const key = randomUUID();
  await f.event('2020-06-01', 'clock_in', '22:00', { key });
  await f.event('2020-06-01', 'clock_out', '06:00', {
    key,
    effectiveDay: '2020-06-03',
  });
  const visible = await f.work('2020-06-01', '09:00', '17:00');
  const query = { personId: f.person.id, month: '2020-06', pageSize: 1 };
  const first = await sessions(f.foreman, query);
  assert.equal(first.total, 1);
  assert.equal(first.items[0].sessionKey, visible.key);
  await assert.rejects(sessionDetail(f.foreman, key), forbidden);
  await f.assign('2020-06-02');
  assert.equal((await sessions(f.foreman, { ...query, page: 2 })).total, 2);
  assert.equal((await sessionDetail(f.foreman, key)).status, 'closed');
});

test('a caller session-key collision across two people cannot merge exact session details', async () => {
  const f = await fixture(),
    key = randomUUID();
  const other = await coreCommand(f.admin, 'person.save', {
    fullName: 'Second synthetic person',
    status: 'active',
  });
  await f.work('2020-06-01', '09:00', '17:00', { key });
  await f.work('2020-06-01', '10:00', '18:00', { key, personId: other.id });
  await assert.rejects(
    sessionDetail(f.admin, key),
    (e: any) => e.status === 404
  );
  const own = await sessions(f.worker, {
    month: '2020-06',
    personId: f.person.id,
  });
  assert.equal(own.total, 1);
  assert.equal(own.items[0].personId, f.person.id);
  assert.equal(own.items[0].eventIds.length, 2);
});

test('month marks a mixed unauthorized source day outside scope without failing other days', async () => {
  const f = await fixture();
  await f.assign('2020-06-01', '2020-06-02');
  await f.event('2020-06-01', 'clock_in', '09:00', { effectiveSite: f.b.id });
  await f.work('2020-06-02', '09:00', '17:00');
  const month = await days(f.foreman, {
    month: '2020-06',
    personId: f.person.id,
  });
  const hidden = month.days[0],
    visible = month.days[1];
  assert.equal(hidden.status, 'outside_scope');
  assert.equal(hidden.eventCount, 0);
  assert.equal(hidden.sourceFingerprint, null);
  assert.equal(hidden.canRequestCorrection, false);
  assert.equal(visible.eventCount, 2);
  assert.notEqual(visible.status, 'outside_scope');
});

test('live month metrics and anomaly filtering work before any calculation is saved', async () => {
  const f = await fixture();
  await f.schedule();
  await f.work('2020-06-01', '09:30', '16:30');
  await f.work('2020-06-02', '09:30', '18:30');
  const month = await days(f.worker, {
    month: '2020-06',
    personId: f.person.id,
  });
  const first = month.days[0],
    second = month.days[1];
  assert.equal(first.expectedMinutes, 420);
  assert.equal(first.actualMinutes, 360);
  assert.equal(first.lateMinutes, 30);
  assert.equal(first.earlyDepartureMinutes, 30);
  assert.equal(first.shortMinutes, 60);
  assert.deepEqual(first.anomalyCodes, ['late', 'early', 'short_work']);
  assert.equal(second.actualMinutes, 480);
  assert.equal(
    second.shortMinutes,
    30,
    'late overtime does not cancel missing scheduled minutes'
  );
  const filtered = await anomalies(f.worker, {
    month: '2020-06',
    personId: f.person.id,
    code: 'late',
    pageSize: 1,
    page: 2,
  });
  assert.equal(filtered.total, 2);
  assert.equal(filtered.items[0].businessDate, '2020-06-02');
  assert.equal((await db().select().from(hrAttendanceCalculation)).length, 0);
});

test('a mid-shift actual break remains short work despite equal total minutes and no late or early boundary', async () => {
  const f = await fixture();
  await f.schedule();
  const { key } = await f.work('2020-06-01', '09:00', '18:00');
  await f.event('2020-06-01', 'break_start', '14:00', { key });
  await f.event('2020-06-01', 'break_end', '15:00', { key });
  const row = (
    await days(f.worker, { month: '2020-06', personId: f.person.id })
  ).days[0];
  assert.equal(row.expectedMinutes, 420);
  assert.equal(row.actualMinutes, 420);
  assert.equal(row.shortMinutes, 60);
  assert.equal(row.lateMinutes, 0);
  assert.equal(row.earlyDepartureMinutes, 0);
  assert.deepEqual(row.anomalyCodes, ['short_work']);
});

test('punched breaks replace fixed breaks when the shift is configured so, without false short work', async () => {
  const f = await fixture();
  await f.schedule('2020-06-01', '2020-06-30', false, {
    breakDeduction: 'actual_when_recorded',
  });
  const { key } = await f.work('2020-06-01', '09:00', '17:00');
  await f.event('2020-06-01', 'break_start', '14:00', { key });
  await f.event('2020-06-01', 'break_end', '15:00', { key });
  const row = (
    await days(f.worker, { month: '2020-06', personId: f.person.id })
  ).days[0];
  assert.equal(row.expectedMinutes, 420);
  assert.equal(row.actualMinutes, 420);
  assert.equal(row.shortMinutes, 0);
  assert.deepEqual(row.anomalyCodes, []);
});

test('a public holiday on a working shift is not an absence candidate or short work', async () => {
  const f = await fixture();
  await f.schedule();
  await leaveManagementCommand(f.admin, 'calendar.save', {
    version: 0,
    definition: {
      timezone: 'Asia/Singapore',
      holidays: ['2020-06-02', '2020-06-03'],
      workingDates: [],
    },
    idempotencyKey: randomUUID(),
  });
  await f.work('2020-06-03', '09:00', '11:00');
  const month = await days(f.worker, {
    month: '2020-06',
    personId: f.person.id,
  });
  assert.deepEqual(month.days[0].anomalyCodes, ['absence_candidate']);
  assert.equal(month.days[1].expectedMinutes, 0);
  assert.deepEqual(month.days[1].anomalyCodes, []);
  assert.equal(month.days[2].expectedMinutes, 0);
  assert.equal(month.days[2].shortMinutes, 0);
  assert.equal(month.days[2].earlyDepartureMinutes, 0);
  assert.deepEqual(month.days[2].anomalyCodes, []);
});

test('absence candidates require past planned work; rest, full approved leave and future days do not become absence', async () => {
  const f = await fixture();
  await f.schedule();
  await db().insert(hrLeaveRequest).values({
    id: randomUUID(),
    companyId: f.company.id,
    personId: f.person.id,
    userId: f.ids.worker,
    leaveType: 'sick',
    startOn: '2020-06-03',
    endOn: '2020-06-03',
    reason: 'Private synthetic leave reason',
    status: 'approved',
    createdAt: 1,
    updatedAt: 1,
  });
  const month = await days(f.worker, {
    month: '2020-06',
    personId: f.person.id,
  });
  assert.deepEqual(month.days[0].anomalyCodes, ['absence_candidate']);
  assert.equal(month.days[0].employmentInScope, null); // no employment rows: legacy policy
  assert.equal(month.days[0].actualMinutes, null);
  assert.equal(month.days[0].expectedMinutes, 420);
  assert.equal(month.days[2].expectedMinutes, 0);
  assert.deepEqual(month.days[2].anomalyCodes, []);
  assert.equal(month.days[5].expectedMinutes, 0);
  assert.deepEqual(month.days[5].anomalyCodes, []);
  await f.schedule('2099-06-01', '2099-06-30');
  const future = await anomalies(f.worker, {
    month: '2099-06',
    personId: f.person.id,
  });
  assert.equal(future.total, 0);
  const absent = await anomalies(f.worker, {
    month: '2020-06',
    personId: f.person.id,
    code: 'absence_candidate',
  });
  assert.equal(absent.total, 21);
  assert.ok(absent.items.every((r) => r.status === 'review_required'));
  assert.ok(!JSON.stringify(month).includes('Private synthetic leave reason'));
});

test('a past placeholder is neither worked nor an absence candidate', async () => {
  const f = await fixture();
  await f.schedule();
  await db().insert(hrAttendanceDay).values({
    id: randomUUID(),
    companyId: f.company.id,
    personId: f.person.id,
    businessDate: '2020-06-01',
    timezone: 'Asia/Singapore',
    status: 'placeholder',
    reason: 'Synthetic placeholder awaiting records',
    createdBy: f.ids.admin,
    createdAt: 1,
    updatedAt: 1,
  });
  const month = await days(f.worker, {
    month: '2020-06',
    personId: f.person.id,
  });
  assert.equal(month.days[0].status, 'placeholder');
  assert.deepEqual(month.days[0].anomalyCodes, []);
  assert.equal(month.days[0].shortMinutes, null);
  assert.deepEqual(month.days[1].anomalyCodes, ['absence_candidate']);
  const queue = await anomalies(f.worker, {
    month: '2020-06',
    personId: f.person.id,
  });
  assert.equal(
    queue.items.find((d) => d.businessDate === '2020-06-01')?.status,
    'placeholder'
  );
  const absent = await anomalies(f.worker, {
    month: '2020-06',
    personId: f.person.id,
    code: 'absence_candidate',
  });
  assert.ok(absent.items.every((d) => d.businessDate !== '2020-06-01'));
});

test('a public holiday no-show or short holiday shift is not an absence, late or short-work anomaly', async () => {
  const f = await fixture();
  await f.schedule();
  await db()
    .insert(hrLeaveCalendar)
    .values({
      companyId: f.company.id,
      version: 1,
      definitionJson: JSON.stringify({
        timezone: 'Asia/Singapore',
        holidays: ['2020-06-02', '2020-06-04'],
        workingDates: [],
      }),
      updatedAt: Date.now(),
    });
  await f.work('2020-06-04', '09:30', '12:00');
  const month = await days(f.worker, {
    month: '2020-06',
    personId: f.person.id,
  });
  assert.deepEqual(month.days[0].anomalyCodes, ['absence_candidate']);
  assert.deepEqual(month.days[1].anomalyCodes, []);
  assert.equal(month.days[1].status, 'unobserved');
  assert.deepEqual(month.days[3].anomalyCodes, []);
  assert.equal(month.days[3].status, 'ready');
  assert.equal(month.days[3].actualMinutes, 150);
  const absent = await anomalies(f.worker, {
    month: '2020-06',
    personId: f.person.id,
    code: 'absence_candidate',
  });
  assert.equal(absent.total, 20);
});

test('the day exception queue covers every visible person, filters by site and respects role scope', async () => {
  const f = await fixture();
  await f.schedule();
  await f.assign('2020-06-01', '2020-06-30');
  await f.work('2020-06-02', '09:30', '18:00');
  const other = await coreCommand(f.admin, 'person.save', {
    fullName: 'Synthetic unscheduled colleague',
    status: 'active',
  });
  await coreCommand(f.admin, 'assignment.save', {
    personId: other.id,
    siteId: f.b.id,
    startOn: '2020-06-01',
    endOn: '2020-06-30',
  });
  const queue = await anomalies(f.admin, {
    scope: 'day',
    businessDate: '2020-06-01',
  });
  assert.equal(queue.total, 1);
  assert.equal(queue.items[0].personId, f.person.id);
  assert.deepEqual(queue.items[0].anomalyCodes, ['absence_candidate']);
  const late = await anomalies(f.admin, {
    scope: 'day',
    businessDate: '2020-06-02',
    code: 'late',
  });
  assert.deepEqual(
    late.items.map((d) => d.personId),
    [f.person.id]
  );
  // A worker who has since left still owns that day's punches for final pay.
  await db()
    .update(hrPerson)
    .set({ status: 'inactive' })
    .where(eq(hrPerson.id, f.person.id));
  assert.deepEqual(
    (
      await anomalies(f.admin, {
        scope: 'day',
        businessDate: '2020-06-02',
        code: 'late',
      })
    ).items.map((d) => d.personId),
    [f.person.id]
  );
  await db()
    .update(hrPerson)
    .set({ status: 'active' })
    .where(eq(hrPerson.id, f.person.id));
  assert.equal(
    (
      await anomalies(f.admin, {
        scope: 'day',
        businessDate: '2020-06-01',
        siteId: f.b.id,
      })
    ).total,
    0
  );
  const foreman = await anomalies(f.foreman, {
    scope: 'day',
    businessDate: '2020-06-01',
    siteId: f.a.id,
  });
  assert.deepEqual(
    foreman.items.map((d) => d.personId),
    [f.person.id]
  );
  await assert.rejects(
    anomalies(f.worker, { scope: 'day', businessDate: '2020-06-01' }),
    forbidden
  );
  await assert.rejects(
    anomalies(f.finance, { scope: 'day', businessDate: '2020-06-01' }),
    forbidden
  );
  await assert.rejects(
    anomalies(f.admin, {
      scope: 'day',
      businessDate: '2020-06-01',
      siteId: randomUUID(),
    })
  );
});

test('held evidence, open sessions, unscheduled dates and confirmed non-work preserve unknown metrics', async () => {
  const f = await fixture();
  await f.schedule('2020-06-01', '2020-06-04');
  await f.event('2020-06-01', 'clock_in', '09:00', {
    disposition: 'review_required',
  });
  await f.event('2020-06-02', 'clock_in', '09:00');
  await db().insert(hrAttendanceDay).values({
    id: randomUUID(),
    companyId: f.company.id,
    personId: f.person.id,
    businessDate: '2020-06-03',
    timezone: 'Asia/Singapore',
    status: 'confirmed_not_worked',
    reason: 'Synthetic reviewed non-work',
    createdBy: f.ids.admin,
    createdAt: 1,
    updatedAt: 1,
  });
  const month = await days(f.worker, {
    month: '2020-06',
    personId: f.person.id,
  });
  assert.deepEqual(month.days[0].anomalyCodes, ['evidence_review_required']);
  assert.equal(month.days[0].actualMinutes, null);
  assert.equal(month.days[0].shortMinutes, null);
  assert.deepEqual(month.days[1].anomalyCodes, ['missing_out']);
  assert.equal(month.days[1].actualMinutes, null);
  assert.equal(month.days[2].status, 'confirmed_not_worked');
  assert.deepEqual(month.days[2].anomalyCodes, []);
  assert.equal(month.days[4].expectedMinutes, null);
  assert.deepEqual(month.days[4].anomalyCodes, []);
});

test('correction fingerprints remain distinct from combined calculation fingerprints and reads do not save snapshots', async () => {
  const f = await fixture();
  await f.schedule();
  await f.work('2020-06-01', '09:00', '17:00');
  const source = await daySource(f.worker, f.person.id, '2020-06-01');
  const calc = await prepareCalculation(f.worker, {
    personId: f.person.id,
    businessDate: '2020-06-01',
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
  });
  const row = (
    await days(f.worker, { month: '2020-06', personId: f.person.id })
  ).days[0];
  assert.equal(row.sourceFingerprint, source.fingerprint);
  assert.equal(calc.result.attendanceSourceFingerprint, source.fingerprint);
  assert.notEqual(calc.result.sourceFingerprint, source.fingerprint);
  assert.equal(row.latestCalculationId, null);
  assert.equal(row.actualMinutes, 420);
  assert.equal((await db().select().from(hrAttendanceCalculation)).length, 0);
});

test('revoking dated assignment or membership immediately removes list/detail access, and finance has no attendance access', async () => {
  const f = await fixture(),
    foreign = await fixture();
  const assignment = await f.assign('2020-06-01');
  const work = await f.work('2020-06-01', '09:00', '17:00');
  assert.equal(
    (await sessions(f.foreman, { month: '2020-06', personId: f.person.id }))
      .total,
    1
  );
  await db().delete(hrAssignment).where(eq(hrAssignment.id, assignment.id));
  await assert.rejects(sessionDetail(f.foreman, work.key), forbidden);
  await assert.rejects(
    events(f.foreman, { month: '2020-06', personId: f.person.id }),
    (e: any) => e.status === 403 || e.status === 404
  );
  await assert.rejects(eventDetail(f.finance, work.first), forbidden);
  await assert.rejects(
    eventDetail(foreign.admin, work.first),
    (e: any) => e.status === 404
  );
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, f.worker.membershipId));
  await assert.rejects(eventDetail(f.worker, work.first), forbidden);
});

test('a previous-business-date overnight shift is not an absence candidate before its scheduled end', async () => {
  const f = await fixture();
  await f.schedule('2020-06-01', '2020-06-02', true);
  const originalNow = Date.now;
  try {
    Date.now = () => at('2020-06-02', '01:00');
    const before = await days(f.worker, {
      month: '2020-06',
      personId: f.person.id,
    });
    assert.equal(before.days[0].expectedMinutes, 480);
    assert.deepEqual(before.days[0].anomalyCodes, []);
    Date.now = () => at('2020-06-02', '07:00');
    const after = await days(f.worker, {
      month: '2020-06',
      personId: f.person.id,
    });
    assert.deepEqual(after.days[0].anomalyCodes, ['absence_candidate']);
  } finally {
    Date.now = originalNow;
  }
});

test('day-source collection read rejects a concurrent stream revision change', async () => {
  const f = await fixture(),
    id = randomUUID();
  await db().insert(hrAttendanceStream).values({
    id,
    companyId: f.company.id,
    personId: f.person.id,
    version: 1,
    createdAt: 1,
    updatedAt: 1,
  });
  const database = db(),
    originalSelect = database.select;
  let injected = false;
  database.select = function (...args: any[]) {
    const builder = originalSelect.apply(database, args),
      originalFrom = builder.from;
    builder.from = function (table: unknown) {
      const query = originalFrom.call(builder, table);
      if (table === hrAttendanceStream) {
        const originalThen = query.then;
        query.then = function (resolve: any, reject: any) {
          return originalThen
            .call(
              query,
              async (rows: any[]) => {
                if (!injected) {
                  injected = true;
                  await database
                    .update(hrAttendanceStream)
                    .set({ version: 2 })
                    .where(eq(hrAttendanceStream.id, id));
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
    await assert.rejects(
      daySource(f.worker, f.person.id, '2020-06-01'),
      (e: any) => e.status === 409 && /source changed/.test(e.message)
    );
    assert.equal(injected, true);
  } finally {
    database.select = originalSelect;
  }
});

test('employment dates bound absence candidates while preserving off-spell attendance evidence', async () => {
  const f = await fixture();
  await f.schedule();
  await coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic employer',
    startOn: '2020-06-10',
    endOn: '2020-06-19',
    status: 'ended',
  });
  const month = await days(f.worker, {
    month: '2020-06',
    personId: f.person.id,
  });
  for (const day of ['2020-06-01', '2020-06-22']) {
    const row = month.days.find((x) => x.businessDate === day)!;
    assert.ok(
      !row.anomalyCodes.includes('absence_candidate'),
      `${day} must not imply absence outside employment`
    );
    assert.equal(row.employmentInScope, false);
    assert.equal(row.expectedMinutes, null);
    assert.equal(row.shortMinutes, null);
  }
  for (const day of ['2020-06-10', '2020-06-19']) {
    const row = month.days.find((x) => x.businessDate === day)!;
    assert.ok(
      row.anomalyCodes.includes('absence_candidate'),
      `${day} is in the inclusive employment spell`
    );
    assert.equal(row.employmentInScope, true);
  }
  const planned: any = await coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic rehire',
    startOn: '2020-06-25',
    status: 'planned',
  });
  const {
    attendanceEmploymentSnapshot,
    attendanceEmploymentInScope,
    employmentAllowsAttendance,
  } = await import('../src/modules/hr/attendance/employment');
  const snapshot = await attendanceEmploymentSnapshot(f.admin, [f.person.id]);
  for (const date of [
    '2020-06-01',
    '2020-06-10',
    '2020-06-19',
    '2020-06-22',
    '2020-06-25',
  ])
    assert.equal(
      attendanceEmploymentInScope(snapshot, f.person.id, date) !== false,
      await employmentAllowsAttendance(f.worker, f.person.id, date),
      `decision must match admission on ${date}`
    );
  const plannedMonth = await days(f.worker, {
    month: '2020-06',
    personId: f.person.id,
  });
  const plannedDay = plannedMonth.days.find(
    (x) => x.businessDate === '2020-06-25'
  )!;
  assert.equal(plannedDay.employmentInScope, false);
  assert.ok(!plannedDay.anomalyCodes.includes('absence_candidate'));
  await coreCommand(f.admin, 'employment.save', {
    id: planned.id,
    version: planned.version,
    status: 'active',
  });
  const rehiredMonth = await days(f.worker, {
    month: '2020-06',
    personId: f.person.id,
  });
  const rehiredDay = rehiredMonth.days.find(
    (x) => x.businessDate === '2020-06-25'
  )!;
  assert.equal(rehiredDay.employmentInScope, true);
  assert.ok(rehiredDay.anomalyCodes.includes('absence_candidate'));
  await f.assign('2020-06-01', '2020-06-30');
  const foremanMonth = await days(f.foreman, {
    month: '2020-06',
    personId: f.person.id,
  });
  const foremanOutside = foremanMonth.days.find(
    (x) => x.businessDate === '2020-06-01'
  )!;
  assert.equal(
    foremanOutside.employmentInScope,
    null,
    'attendance reviewers do not gain employment details'
  );
  assert.ok(!foremanOutside.anomalyCodes.includes('absence_candidate'));
  const queue = await anomalies(f.admin, {
    scope: 'day',
    businessDate: '2020-06-22',
  });
  assert.ok(!queue.items.some((x) => x.personId === f.person.id));
  await f.event('2020-06-01', 'clock_in', '09:00');
  const recorded = await days(f.worker, {
    month: '2020-06',
    personId: f.person.id,
  });
  const offSpell = recorded.days.find((x) => x.businessDate === '2020-06-01')!;
  assert.equal(offSpell.eventCount, 1);
  assert.ok(
    offSpell.anomalyCodes.includes('missing_out'),
    'off-spell actual evidence stays reviewable'
  );
});

test('month absence read rejects a concurrent employment change', async () => {
  const f = await fixture();
  await f.schedule();
  const employment: any = await coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic employer',
    startOn: '2020-06-01',
    endOn: '2020-06-30',
    status: 'ended',
  });
  const database = db(),
    originalSelect = database.select;
  let injected = false;
  database.select = function (...args: any[]) {
    const builder = originalSelect.apply(database, args),
      originalFrom = builder.from;
    builder.from = function (table: unknown) {
      const query = originalFrom.call(builder, table);
      if (table === hrEmployment) {
        const originalThen = query.then;
        query.then = function (resolve: any, reject: any) {
          return originalThen
            .call(
              query,
              async (rows: any[]) => {
                if (!injected) {
                  injected = true;
                  await database
                    .update(hrEmployment)
                    .set({
                      endOn: '2020-06-15',
                      version: employment.version + 1,
                    })
                    .where(eq(hrEmployment.id, employment.id));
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
    await assert.rejects(
      days(f.worker, { month: '2020-06', personId: f.person.id }),
      (e: any) => e.status === 409 && /Attendance data changed/.test(e.message)
    );
    assert.equal(injected, true);
  } finally {
    database.select = originalSelect;
  }
});

test('day absence queue rejects a concurrent person status change', async () => {
  const f = await fixture();
  await f.schedule();
  const database = db(),
    originalSelect = database.select;
  let injected = false;
  database.select = function (...args: any[]) {
    const builder = originalSelect.apply(database, args),
      originalFrom = builder.from;
    builder.from = function (table: unknown) {
      const query = originalFrom.call(builder, table);
      if (table === hrEmployment) {
        const originalThen = query.then;
        query.then = function (resolve: any, reject: any) {
          return originalThen
            .call(
              query,
              async (rows: any[]) => {
                if (!injected) {
                  injected = true;
                  await database
                    .update(hrPerson)
                    .set({ status: 'inactive' })
                    .where(eq(hrPerson.id, f.person.id));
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
    await assert.rejects(
      anomalies(f.admin, { scope: 'day', businessDate: '2020-06-01' }),
      (e: any) => e.status === 409 && /Attendance data changed/.test(e.message)
    );
    assert.equal(injected, true);
  } finally {
    database.select = originalSelect;
  }
});
