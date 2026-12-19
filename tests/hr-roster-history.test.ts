import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import {
  hrAttendanceCalculation,
  hrAttendanceEventOutcome,
} from '../src/config/db/hr-attendance-schema';
import type { AttendanceCalculation } from '../src/config/hr/attendance';
import {
  coreCommand,
  db,
  definition,
  fixture,
  command as rosterCommand,
  scheduleCommand,
  shift,
} from './helpers/hr-roster-fixture';

const { attendanceCommand: command, getAttendance: get } =
  await import('../src/modules/hr/attendance');
const { daySource } = await import('../src/modules/hr/attendance/reads');
const { calculationHistoryCondition } =
  await import('../src/modules/hr/attendance/calculation-history');
const day = '2025-06-30';

async function savedFixture(
  night = false,
  locked = false,
  rawOvernight = false
) {
  const f = await fixture();
  const historicalAssignment = await coreCommand(f.admin, 'assignment.save', {
    personId: f.people[0]!.id,
    siteId: f.site.id,
    foremanUserId: f.foreman.userId,
    startOn: '2025-01-01',
    endOn: '2025-12-31',
  });
  f.people[0]!.assignmentId = historicalAssignment.id;
  const s = await shift(f.admin, {
    code: night ? 'HISTORY_NIGHT' : 'HISTORY_DAY',
    validFrom: '2025-01-01',
    validUntil: '2025-12-31',
    days: definition.days.map((d) =>
      night ? { ...d, startMinute: 1320, endMinute: 1800, breaks: [] } : d
    ),
  });
  const assignment = (await scheduleCommand(f.admin, 'assignment.save', {
    personId: f.people[0]!.id,
    shiftId: s.id,
    startOn: day,
    endOn: day,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  if (locked) {
    const controls: any = await (
      await import('../src/modules/hr/roster')
    ).getRoster(f.admin, {
      view: 'day',
      personId: f.people[0]!.id,
      businessDate: day,
    });
    await rosterCommand(f.admin, 'day.lock', {
      personId: f.people[0]!.id,
      businessDate: day,
      version: controls.dayControl.version,
      reason: 'Synthetic private HR lock rationale',
      idempotencyKey: randomUUID(),
    });
  }
  const sessionKey = randomUUID(),
    source = await daySource(f.employee, f.people[0]!.id, day);
  const correction = (await command(f.employee, 'correction.submit', {
    personId: f.people[0]!.id,
    businessDate: day,
    sourceFingerprint: source.fingerprint,
    reason: 'Synthetic saved-history attendance',
    attachmentIds: [],
    idempotencyKey: randomUUID(),
    operations: [
      ['clock_in', night ? '22:00' : '09:00'],
      ['clock_out', rawOvernight ? '06:00' : night ? '23:00' : '18:00'],
    ].map(([eventKind, time]) => ({
      kind: 'add_event',
      clientRef: randomUUID(),
      sessionKey,
      eventKind,
      siteId: f.site.id,
      occurredAt: Date.parse(
        `${rawOvernight && eventKind === 'clock_out' ? '2025-07-01' : day}T${time}:00+08:00`
      ),
    })),
  })) as { id: string };
  await command(f.admin, 'correction.review', {
    id: correction.id,
    version: 1,
    decision: 'approved',
    reason: 'Synthetic approved evidence',
    idempotencyKey: randomUUID(),
  });
  if (rawOvernight) {
    // Isolated historical data shape: accepted, business-day-anchored overnight events
    // without correction IDs, as in native event history. This does not test device ingestion.
    await db()
      .update(hrAttendanceEventOutcome)
      .set({ correctionId: null })
      .where(eq(hrAttendanceEventOutcome.companyId, f.company.id));
  }
  const input = {
    personId: f.people[0]!.id,
    businessDate: day,
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
  };
  const preview = (await command(
    f.admin,
    'calculation.preview',
    input
  )) as AttendanceCalculation;
  assert.equal(preview.canSave, true, JSON.stringify(preview.blockers));
  const saved = (await command(f.admin, 'calculation.save', {
    ...input,
    expectedFingerprint: preview.sourceFingerprint,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  return { ...f, saved, assignment, preview };
}
async function row(id: string) {
  const [value] = await db()
    .select()
    .from(hrAttendanceCalculation)
    .where(eq(hrAttendanceCalculation.id, id));
  assert.ok(value);
  return value as typeof hrAttendanceCalculation.$inferSelect;
}
async function indexed(ctx: Parameters<typeof get>[0], id: string) {
  const query = db()
    .select({ id: hrAttendanceCalculation.id })
    .from(hrAttendanceCalculation)
    .where(
      and(
        eq(hrAttendanceCalculation.companyId, ctx.companyId),
        eq(hrAttendanceCalculation.id, id),
        calculationHistoryCondition(
          ctx,
          sql`${hrAttendanceCalculation.personId}`,
          sql`${hrAttendanceCalculation.resultJson}`,
          sql`${hrAttendanceCalculation.sourceJson}`
        )
      )
    );
  const compiled = query.toSQL();
  assert.ok(
    compiled.params.length <= 100,
    'history authorization stays inside the D1 binding limit'
  );
  assert.ok(Buffer.byteLength(compiled.sql) <= 100000);
  return query;
}

test('a withdrawn night retains its old full-span authorization even when actual observed work ended before midnight', async () => {
  const f = await savedFixture(true),
    before = await row(f.saved.id);
  await scheduleCommand(f.admin, 'assignment.cancel', {
    id: f.assignment.id,
    version: 1,
    reason: 'Synthetic historical schedule withdrawal',
    idempotencyKey: randomUUID(),
  });
  const employee = (await get(f.employee, {
    view: 'calculation',
    id: f.saved.id,
  })) as AttendanceCalculation;
  assert.equal(employee.sourceCurrent, false);
  assert.equal(employee.canCreateDrafts, false);
  assert.equal(employee.source.assignmentId, f.assignment.id);
  assert.equal(employee.observed.at(-1)?.endMinute, 1380);
  assert.equal((await indexed(f.foreman, f.saved.id)).length, 1);
  await coreCommand(f.admin, 'assignment.save', {
    id: f.people[0]!.assignmentId,
    version: 1,
    personId: f.people[0]!.id,
    siteId: f.site.id,
    foremanUserId: f.foreman.userId,
    startOn: '2025-01-01',
    endOn: day,
  });
  await assert.rejects(get(f.foreman, { view: 'calculation', id: f.saved.id }));
  assert.equal(
    (await indexed(f.foreman, f.saved.id)).length,
    0,
    'COUNT/OFFSET applies the same saved full-span scope'
  );
  assert.equal((await indexed(f.employee, f.saved.id)).length, 1);
  assert.equal((await row(f.saved.id)).resultJson, before.resultJson);
});

test('an authorized day history stays readable when the new current night extends outside the foreman scope', async () => {
  const f = await savedFixture(),
    before = await row(f.saved.id);
  const night = await shift(f.admin, {
    code: 'NEW_NIGHT',
    validFrom: '2025-01-01',
    validUntil: '2025-12-31',
    days: definition.days.map((d) => ({
      ...d,
      startMinute: 1320,
      endMinute: 1800,
      breaks: [],
    })),
  });
  await scheduleCommand(f.admin, 'assignment.replace', {
    id: f.assignment.id,
    version: 1,
    shiftId: night.id,
    reason: 'Synthetic current source now crosses midnight',
    idempotencyKey: randomUUID(),
  });
  await coreCommand(f.admin, 'assignment.save', {
    id: f.people[0]!.assignmentId,
    version: 1,
    personId: f.people[0]!.id,
    siteId: f.site.id,
    foremanUserId: f.foreman.userId,
    startOn: '2025-01-01',
    endOn: day,
  });
  const historical = (await get(f.foreman, {
    view: 'calculation',
    id: f.saved.id,
  })) as AttendanceCalculation;
  assert.equal(historical.sourceCurrent, false);
  assert.equal(historical.canCreateDrafts, false);
  assert.equal(historical.source.shiftId, f.preview.source.shiftId);
  assert.equal((await indexed(f.foreman, f.saved.id)).length, 1);
  assert.equal((await row(f.saved.id)).resultJson, before.resultJson);
});

test('saved HR lock rationale and historical lock buttons are redacted from employee and foreman projections without rewriting JSON', async () => {
  const f = await savedFixture(false, true),
    before = await row(f.saved.id);
  assert.ok(before.resultJson.includes('Synthetic private HR lock rationale'));
  for (const ctx of [f.employee, f.foreman]) {
    const read = (await get(ctx, {
      view: 'calculation',
      id: f.saved.id,
    })) as AttendanceCalculation;
    assert.equal(read.source.dayControl?.reason, null);
    assert.equal(read.source.dayControl?.canLock, false);
    assert.equal(read.source.dayControl?.canUnlock, false);
    assert.ok(
      !JSON.stringify(read).includes('Synthetic private HR lock rationale')
    );
    assert.equal(read.canSave, false);
  }
  const admin = (await get(f.admin, {
    view: 'calculation',
    id: f.saved.id,
  })) as AttendanceCalculation;
  assert.equal(
    admin.source.dayControl?.reason,
    'Synthetic private HR lock rationale'
  );
  assert.equal(admin.source.dayControl?.canUnlock, false);
  assert.equal((await row(f.saved.id)).resultJson, before.resultJson);
});

test('current permissions and active employment govern draft capability while foreman time.write remains supported', async () => {
  const f = await savedFixture();
  const foreman = (await get(f.foreman, {
    view: 'calculation',
    id: f.saved.id,
  })) as AttendanceCalculation;
  assert.equal(foreman.sourceCurrent, true);
  assert.equal(foreman.canCreateDrafts, true);
  assert.equal(
    (
      (await get(f.employee, {
        view: 'calculation',
        id: f.saved.id,
      })) as AttendanceCalculation
    ).canCreateDrafts,
    false
  );
  await coreCommand(f.admin, 'person.save', {
    id: f.people[0]!.id,
    version: 1,
    fullName: f.people[0]!.name,
    status: 'inactive',
  });
  const inactive = (await get(f.admin, {
    view: 'calculation',
    id: f.saved.id,
  })) as AttendanceCalculation;
  assert.equal(inactive.canCreateDrafts, false);
  await assert.rejects(
    command(f.admin, 'drafts.create', {
      calculationId: f.saved.id,
      expectedFingerprint: inactive.sourceFingerprint,
      idempotencyKey: randomUUID(),
    })
  );
});

test('legacy saved calculations without C2 metadata use their frozen shift span and remain byte-for-byte unchanged', async () => {
  const f = await savedFixture(true),
    original = await row(f.saved.id),
    legacy = JSON.parse(original.resultJson);
  delete legacy.source.scheduleSource;
  delete legacy.source.dayControl;
  // Synthetic compatibility fixture only; no application migration rewrites historical records.
  const encoded = JSON.stringify(legacy);
  const legacySource = JSON.parse(original.sourceJson);
  delete legacySource.readScopes;
  await db()
    .update(hrAttendanceCalculation)
    .set({ resultJson: encoded, sourceJson: JSON.stringify(legacySource) })
    .where(eq(hrAttendanceCalculation.id, f.saved.id));
  await coreCommand(f.admin, 'assignment.save', {
    id: f.people[0]!.assignmentId,
    version: 1,
    personId: f.people[0]!.id,
    siteId: f.site.id,
    foremanUserId: f.foreman.userId,
    startOn: '2025-01-01',
    endOn: day,
  });
  await assert.rejects(get(f.foreman, { view: 'calculation', id: f.saved.id }));
  assert.equal((await indexed(f.foreman, f.saved.id)).length, 0);
  const employee = (await get(f.employee, {
    view: 'calculation',
    id: f.saved.id,
  })) as AttendanceCalculation;
  assert.equal(employee.source.scheduleSource, undefined);
  assert.equal(employee.source.dayControl, undefined);
  assert.equal((await row(f.saved.id)).resultJson, encoded);
});

test('next-day access at a different site cannot unlock native overnight history, for frozen and legacy scope formats', async () => {
  for (const legacy of [false, true]) {
    const f = await savedFixture(true, false, true),
      before = await row(f.saved.id);
    assert.deepEqual(JSON.parse(before.resultJson).correctionIds, []);
    if (legacy) {
      const source = JSON.parse(before.sourceJson);
      delete source.readScopes;
      await db()
        .update(hrAttendanceCalculation)
        .set({ sourceJson: JSON.stringify(source) })
        .where(eq(hrAttendanceCalculation.id, f.saved.id));
    }
    assert.equal((await indexed(f.foreman, f.saved.id)).length, 1);
    const otherSite = await coreCommand(f.admin, 'site.save', {
      name: 'Synthetic unrelated next-day site',
    });
    await coreCommand(f.admin, 'assignment.save', {
      personId: f.people[0]!.id,
      siteId: otherSite.id,
      foremanUserId: f.foreman.userId,
      startOn: '2025-07-01',
      endOn: '2025-12-31',
    });
    await coreCommand(f.admin, 'assignment.save', {
      id: f.people[0]!.assignmentId,
      version: 1,
      personId: f.people[0]!.id,
      siteId: f.site.id,
      foremanUserId: f.foreman.userId,
      startOn: '2025-01-01',
      endOn: day,
    });
    await assert.rejects(
      get(f.foreman, { view: 'calculation', id: f.saved.id })
    );
    assert.equal((await indexed(f.foreman, f.saved.id)).length, 0);
    assert.equal((await indexed(f.employee, f.saved.id)).length, 1);
    assert.equal((await row(f.saved.id)).resultJson, before.resultJson);
  }
});
