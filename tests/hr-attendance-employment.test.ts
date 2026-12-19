import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

const { fixture, coreCommand } = await import('./helpers/hr-roster-fixture');
const { singaporeToday } = await import('../src/modules/hr/core');
const { attendanceCommand, getAttendance } =
  await import('../src/modules/hr/attendance');
const { employmentAllowsAttendance } =
  await import('../src/modules/hr/attendance/employment');
const { prepareAttendanceEvents, currentClock } =
  await import('../src/modules/hr/attendance/events');
const { atomic } = await import('../src/core/db/atomic');
const { prepareClock } = await import('../src/modules/hr/face/clock');

const offset = (date: string, days: number) =>
  new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000)
    .toISOString()
    .slice(0, 10);

test('employment dates govern new attendance while closure, history and rehire remain available', async () => {
  const f = await fixture();
  const personId = f.people[0]!.id,
    today = singaporeToday();
  const createEmployment = (data: Record<string, unknown>) =>
    coreCommand(f.admin, 'employment.save', {
      personId,
      employerName: 'Synthetic employer',
      jobTitle: 'Worker',
      ...data,
    });
  // No employment record means the existing legacy admission behaviour is preserved.
  assert.equal(
    await employmentAllowsAttendance(f.employee, personId, today),
    true
  );
  const first: any = await createEmployment({
    startOn: offset(today, -10),
    status: 'active',
  });
  const captureSession = randomUUID(),
    installationId = randomUUID();
  const capture = (kind: string, extra: Record<string, unknown> = {}) => ({
    clientEventId: randomUUID(),
    clientSessionId: captureSession,
    expectedPersonId: personId,
    kind,
    siteId: f.site.id,
    deviceCapturedAt: Date.now(),
    device: { installationId, platform: 'android' },
    location: { status: 'not_requested' },
    ...extra,
  });
  const opened: any = await attendanceCommand(
    f.employee,
    'event.record',
    capture('clock_in')
  );
  assert.equal(opened.receipt.disposition, 'accepted');
  const lastDay: any = await coreCommand(f.admin, 'employment.save', {
    id: first.id,
    version: first.version,
    status: 'ended',
    endOn: today,
  });
  assert.equal(
    await employmentAllowsAttendance(f.employee, personId, today),
    true
  );
  assert.equal(
    await employmentAllowsAttendance(f.employee, personId, offset(today, 1)),
    false
  );
  const ended: any = await coreCommand(f.admin, 'employment.save', {
    id: first.id,
    version: lastDay.version,
    status: 'ended',
    endOn: offset(today, -1),
  });
  assert.equal(
    await employmentAllowsAttendance(f.employee, personId, offset(today, -1)),
    true
  );
  assert.equal(
    await employmentAllowsAttendance(f.employee, personId, today),
    false
  );
  const openAfterEnding = await currentClock(f.employee);
  assert.equal(openAfterEnding?.canStartBreak, false);
  assert.equal(openAfterEnding?.canClockOut, true);
  const closeInput = capture('clock_out', {
    serverClockId: opened.openClock.id,
    expectedClockVersion: opened.openClock.version,
  });
  const closed: any = await attendanceCommand(
    f.employee,
    'event.record',
    closeInput
  );
  assert.equal(closed.receipt.disposition, 'accepted');
  assert.equal(closed.openClock, null);
  await assert.rejects(
    () =>
      prepareClock(
        f.employee,
        {
          id: randomUUID(),
          personId,
          siteId: f.site.id,
          purpose: 'clock_in',
        } as any,
        {} as any
      ),
    /employee is unavailable/
  );
  const replay: any = await attendanceCommand(
    f.employee,
    'event.record',
    closeInput
  );
  assert.equal(replay.receipt.replayed, true);
  assert.ok(
    await getAttendance(f.employee, {
      view: 'event',
      id: opened.receipt.eventId,
    })
  );
  const denied: any = await attendanceCommand(
    f.employee,
    'event.record',
    capture('clock_in', { clientSessionId: randomUUID() })
  );
  assert.equal(denied.receipt.disposition, 'review_required');
  assert.ok(denied.receipt.reasonCodes.includes('employee_inactive'));
  assert.equal(denied.openClock, null);
  // A newly uploaded offline capture cannot use a past timestamp to open a
  // shift after the employment has ended; retain it for human review.
  const offline: any = await attendanceCommand(f.employee, 'event.sync', {
    events: [
      capture('clock_in', {
        clientSessionId: randomUUID(),
        deviceCapturedAt: Date.parse(`${offset(today, -1)}T04:00:00Z`),
      }),
    ],
  });
  assert.equal(offline.items[0].disposition, 'review_required');
  assert.ok(offline.items[0].reasonCodes.includes('employee_inactive'));
  assert.equal(offline.openClock, null);

  const planned: any = await createEmployment({
    startOn: today,
    status: 'planned',
  });
  assert.equal(
    await employmentAllowsAttendance(f.employee, personId, today),
    false
  );
  const active: any = await coreCommand(f.admin, 'employment.save', {
    id: planned.id,
    version: planned.version,
    status: 'active',
  });
  assert.equal(
    await employmentAllowsAttendance(f.employee, personId, today),
    true
  );
  assert.equal(
    await employmentAllowsAttendance(f.employee, personId, offset(today, -2)),
    true
  );
  const rehired: any = await attendanceCommand(
    f.employee,
    'event.record',
    capture('clock_in', { clientSessionId: randomUUID() })
  );
  assert.equal(rehired.receipt.disposition, 'accepted');
  assert.ok(rehired.openClock);
  assert.equal(ended.status, 'ended');
  assert.equal(active.status, 'active');
});

test('a concurrent employment change aborts the pending attendance transaction', async () => {
  const f = await fixture(),
    today = singaporeToday();
  const employment: any = await coreCommand(f.admin, 'employment.save', {
    personId: f.people[0]!.id,
    employerName: 'Synthetic employer',
    jobTitle: 'Worker',
    startOn: offset(today, -10),
    status: 'active',
  });
  const input: any = {
    clientEventId: randomUUID(),
    clientSessionId: randomUUID(),
    expectedPersonId: f.people[0]!.id,
    kind: 'clock_in',
    siteId: f.site.id,
    deviceCapturedAt: Date.now(),
    device: { installationId: randomUUID(), platform: 'android' },
    location: { status: 'not_requested' },
  };
  const prepared = await prepareAttendanceEvents(
    f.employee,
    [input],
    'live_manual'
  );
  await coreCommand(f.admin, 'employment.save', {
    id: employment.id,
    version: employment.version,
    status: 'ended',
    endOn: offset(today, -1),
  });
  await assert.rejects(() => atomic((q) => prepared.steps(q)), /changed/i);
  const retried: any = await attendanceCommand(
    f.employee,
    'event.record',
    input
  );
  assert.equal(retried.receipt.disposition, 'review_required');
  assert.ok(retried.receipt.reasonCodes.includes('employee_inactive'));
  assert.equal(retried.openClock, null);
});

test('legacy face clock also checks the employment decision atomically', async () => {
  const f = await fixture(),
    today = singaporeToday();
  const personId = f.people[0]!.id;
  const employment: any = await coreCommand(f.admin, 'employment.save', {
    personId,
    employerName: 'Synthetic employer',
    jobTitle: 'Worker',
    startOn: offset(today, -10),
    status: 'active',
  });
  const prepared = await prepareClock(
    f.employee,
    {
      id: randomUUID(),
      personId,
      siteId: f.site.id,
      purpose: 'clock_in',
    } as any,
    {
      score: 0.9,
      liveness: { status: 'passed' },
      modelVersion: 'synthetic',
    } as any
  );
  await coreCommand(f.admin, 'employment.save', {
    id: employment.id,
    version: employment.version,
    status: 'ended',
    endOn: offset(today, -1),
  });
  await assert.rejects(() => atomic((q) => prepared.steps(q)), /changed/i);
});
