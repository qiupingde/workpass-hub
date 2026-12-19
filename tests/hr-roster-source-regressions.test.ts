import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import type {
  ScheduleMonth,
  SchedulePreview,
  ScheduleShiftDefinition,
} from '../src/config/hr/scheduling';
import { checkerFor } from './helpers/hr-independent-checker';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-roster-sources-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-roster-source-tests',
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
const d1 = process.env.HR_ROSTER_SOURCES_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const { hrCompany, hrPerson } = await import('../src/config/db/hr-core-schema');
const { hrScheduleAssignment, hrScheduleSnapshot } =
  await import('../src/config/db/hr-scheduling-schema');
const { coreCommand, createCompany, getContext } =
  await import('../src/modules/hr/core');
const { scheduleCommand, getScheduling } =
  await import('../src/modules/hr/scheduling');
const { preparePreview, snapshotSourceGuards } =
  await import('../src/modules/hr/scheduling/preview');
const { operationsCommand } = await import('../src/modules/hr/operations');
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});

const day = '2035-06-15';
const rounding = {
  minimumMinutes: 0,
  roundingMinutes: 1 as const,
  rounding: 'floor' as const,
};
const definition: ScheduleShiftDefinition = {
  code: 'DAY',
  name: 'Synthetic scheduled day',
  enabled: true,
  validFrom: '2035-01-01',
  validUntil: '2035-12-31',
  days: Array.from({ length: 7 }, (_, i) => ({
    weekday: i + 1,
    dayType: 'work',
    startMinute: 540,
    endMinute: 1080,
    breaks: [{ startMinute: 720, endMinute: 780 }],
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
async function fixture() {
  const adminId = randomUUID(),
    workerId = randomUUID();
  for (const [id, name] of [
    [adminId, 'Synthetic HR'],
    [workerId, 'Synthetic worker'],
  ])
    await db()
      .insert(user)
      .values({ id, name, email: `${id}@roster-sources.example.test` });
  const company = await createCompany(adminId, {
    name: 'Synthetic roster source company',
  });
  const admin = await getContext(adminId, company.id);
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic roster person',
    status: 'active',
  });
  await coreCommand(admin, 'member.save', {
    email: `${workerId}@roster-sources.example.test`,
    role: 'employee',
    personId: person.id,
  });
  const worker = await getContext(workerId, company.id);
  const cmd = (action: string, data: Record<string, unknown>) =>
    scheduleCommand(admin, action, {
      ...data,
      idempotencyKey: randomUUID(),
    }) as Promise<{ id: string }>;
  const shift = await cmd('shift.save', { definition });
  await cmd('shift.publish', { id: shift.id, version: 1 });
  const input = {
    personId: person.id,
    businessDate: day,
    observed: [{ startMinute: 540, endMinute: 1080 }],
    actualBreaks: [],
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
  };
  const preview = () =>
    scheduleCommand(admin, 'preview', input) as Promise<SchedulePreview>;
  const assign = (shiftId = shift.id, startOn = day, endOn = day) =>
    cmd('assignment.save', { personId: person.id, shiftId, startOn, endOn });
  return { company, admin, person, worker, cmd, shift, input, preview, assign };
}

test('publishing a new shift revision does not invalidate the exact older revision still assigned to the day', async () => {
  const f = await fixture();
  await f.assign();
  const before = await f.preview();
  const next = await f.cmd('shift.save', {
    id: f.shift.id,
    version: 2,
    definition: {
      ...definition,
      name: 'Synthetic revised shift',
      days: definition.days.map((d) => ({ ...d, startMinute: 600 })),
    },
  });
  await f.cmd('shift.publish', { id: next.id, version: 1 });
  const after = await f.preview();
  assert.equal(after.source.assignmentId, before.source.assignmentId);
  assert.equal(after.source.shiftId, f.shift.id);
  assert.deepEqual(after.buckets, before.buckets);
  assert.equal(
    after.fingerprint,
    before.fingerprint,
    'isCurrent is catalogue metadata, not the adopted day rule'
  );
});

test('renaming a company or person keeps business fingerprints stable while atomic authorization claims still reject an old prepared write', async () => {
  const f = await fixture();
  await f.assign();
  const prepared = await preparePreview(f.admin, f.input),
    before = prepared.preview;
  const [company] = await db()
    .select()
    .from(hrCompany)
    .where(eq(hrCompany.id, f.company.id));
  await coreCommand(f.admin, 'company.save', {
    name: 'Synthetic renamed company',
    version: company.version,
  });
  const [person] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, f.person.id));
  await coreCommand(f.admin, 'person.save', {
    id: f.person.id,
    version: person.version,
    fullName: 'Synthetic renamed person',
  });
  const after = await f.preview();
  assert.deepEqual(after.buckets, before.buckets);
  assert.equal(
    after.fingerprint,
    before.fingerprint,
    'identity labels and administrative versions do not change calculated minutes'
  );
  await assert.rejects(
    atomic(() => snapshotSourceGuards(f.admin, prepared)),
    'old prepared CAS claims must still fail'
  );
});

test('an unassigned day retains a currently authorized route to the exact immutable historical preview', async () => {
  const f = await fixture(),
    assignment = await f.assign(),
    preview = await f.preview();
  const saved = await f.cmd('snapshot.save', {
    input: f.input,
    expectedFingerprint: preview.fingerprint,
  });
  const [before] = await db()
    .select()
    .from(hrScheduleSnapshot)
    .where(eq(hrScheduleSnapshot.id, saved.id));
  await f.cmd('assignment.cancel', {
    id: assignment.id,
    version: 1,
    reason: 'Synthetic plan withdrawn without deleting history',
  });
  const month = (await getScheduling(f.worker, {
    view: 'month',
    personId: f.person.id,
    month: '2035-06',
  })) as ScheduleMonth;
  const current = month.days.find((d) => d.businessDate === day)!;
  assert.equal(current.status, 'unassigned');
  assert.equal(current.assignmentId, null);
  assert.equal(
    current.snapshotId,
    saved.id,
    'history entry must not depend on a currently selected assignment'
  );
  const historical: any = await getScheduling(f.worker, {
    view: 'snapshots',
    personId: f.person.id,
    month: '2035-06',
    id: saved.id,
  });
  assert.equal(historical.items.length, 1);
  const [after] = await db()
    .select()
    .from(hrScheduleSnapshot)
    .where(eq(hrScheduleSnapshot.id, saved.id));
  assert.equal(after.previewJson, before.previewJson);
});

test('legacy assignment creation also rejects an adjacent business-day overnight overlap', async () => {
  const f = await fixture();
  const night = await f.cmd('shift.save', {
    definition: {
      ...definition,
      code: 'NIGHT',
      name: 'Synthetic night',
      days: definition.days.map((d) => ({
        ...d,
        startMinute: 1320,
        endMinute: 2040,
        breaks: [],
      })),
    },
  });
  await f.cmd('shift.publish', { id: night.id, version: 1 });
  await f.assign(night.id, day, day);
  await assert.rejects(
    f.assign(f.shift.id, '2035-06-16', '2035-06-16'),
    '22:00–next 10:00 overlaps the following 09:00 shift'
  );
  const rows = await db()
    .select()
    .from(hrScheduleAssignment)
    .where(eq(hrScheduleAssignment.companyId, f.company.id));
  assert.equal(
    rows.length,
    1,
    'failed neighbor check cannot leave a second assignment'
  );
});

test('legacy schedule writes cannot silently change a month whose payroll is already approved', async () => {
  const f = await fixture();
  const payroll = await operationsCommand(f.admin, 'payroll.create', {
    personId: f.person.id,
    period: '2035-06',
    grossCents: 10000,
    idempotencyKey: randomUUID(),
  });
  await operationsCommand(await checkerFor(f.admin), 'payroll.approve', {
    id: payroll.id,
    version: 1,
    ruleReviewNote: 'Synthetic payroll review',
  });
  await assert.rejects(
    f.assign(),
    'new schedule cannot change an adopted historical month through the old endpoint'
  );
  const rows = await db()
    .select()
    .from(hrScheduleAssignment)
    .where(eq(hrScheduleAssignment.companyId, f.company.id));
  assert.equal(rows.length, 0);
});

test('an explicit replacement of the adopted shift changes the business fingerprint and retains old snapshot content', async () => {
  const f = await fixture(),
    assignment = await f.assign(),
    before = await f.preview();
  const saved = await f.cmd('snapshot.save', {
    input: f.input,
    expectedFingerprint: before.fingerprint,
  });
  const [old] = await db()
    .select()
    .from(hrScheduleSnapshot)
    .where(eq(hrScheduleSnapshot.id, saved.id));
  const next = await f.cmd('shift.save', {
    definition: {
      ...definition,
      code: 'SHORT',
      name: 'Synthetic shorter day',
      days: definition.days.map((d) => ({ ...d, endMinute: 1020 })),
    },
  });
  await f.cmd('shift.publish', { id: next.id, version: 1 });
  await f.cmd('assignment.replace', {
    id: assignment.id,
    version: 1,
    shiftId: next.id,
    reason: 'Explicit shorter day',
  });
  const after = await f.preview();
  assert.notEqual(after.fingerprint, before.fingerprint);
  assert.equal(after.plannedMinutes, 420);
  const [stored] = await db()
    .select()
    .from(hrScheduleSnapshot)
    .where(eq(hrScheduleSnapshot.id, saved.id));
  assert.equal(stored.previewJson, old.previewJson);
});
