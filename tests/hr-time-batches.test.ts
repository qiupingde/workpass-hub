import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import type {
  TimeBatchDetail,
  TimeBatchItem,
  TimeBatchPage,
  TimeBatchUnitResult,
} from '../src/config/hr/time-batches';
import type { HrContext } from '../src/config/hr/types';
import { checkerFor } from './helpers/hr-independent-checker';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-time-batches-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-batch-synthetic-only',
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
const d1 = process.env.HR_TIME_BATCH_D1 === '1',
  dispose = d1
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(dir, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { atomic } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const { hrPerson, hrAssignment, hrAuditLog } =
  await import('../src/config/db/hr-core-schema');
const { hrTimesheet, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { hrTimeBatch, hrTimeBatchItem } =
  await import('../src/config/db/hr-time-batch-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { operationsCommand: op } = await import('../src/modules/hr/operations');
const { prepareTimeSave } =
  await import('../src/modules/hr/operations/time-plan');
const { timeBatchCommand: cmd, getTimeBatches: get } =
  await import('../src/modules/hr/time-batches');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
});
const date = '2035-02-02',
  template = {
    startTime: '09:00',
    endTime: '18:00',
    breakMinutes: 60,
    normalMinutes: 480,
    otMinutes: 0,
    remark: 'Explicit synthetic input',
  };
async function fixture(n = 2) {
  const owner = randomUUID(),
    foremanId = randomUUID();
  for (const id of [owner, foremanId])
    await db()
      .insert(user)
      .values({
        id,
        name: 'Synthetic batch actor',
        email: `${id}@batch.example.test`,
      });
  const company = await createCompany(owner, {
      name: 'Synthetic batch company',
    }),
    admin = await getContext(owner, company.id),
    site = await coreCommand(admin, 'site.save', { name: 'Batch site' }),
    people: Array<{ id: string; assignmentId: string }> = [];
  for (let i = 0; i < n; i++) {
    const id = randomUUID(),
      assignmentId = randomUUID(),
      now = Date.now();
    people.push({ id, assignmentId });
    await db()
      .insert(hrPerson)
      .values({
        id,
        companyId: company.id,
        fullName: `Worker ${i}`,
        status: 'active',
        createdBy: owner,
        createdAt: now,
        updatedAt: now,
      });
    await db().insert(hrAssignment).values({
      id: assignmentId,
      companyId: company.id,
      personId: id,
      siteId: site.id,
      foremanUserId: foremanId,
      startOn: '2030-01-01',
      createdAt: now,
      updatedAt: now,
    });
  }
  await coreCommand(admin, 'member.save', {
    email: `${foremanId}@batch.example.test`,
    role: 'foreman',
  });
  return {
    company,
    admin,
    site,
    people,
    foremanId,
    foreman: await getContext(foremanId, company.id),
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const detail = (ctx: HrContext, id: string) =>
  get(ctx, { view: 'batch', id }) as Promise<TimeBatchDetail>;
const rows = (ctx: HrContext, id: string) =>
  get(ctx, { view: 'items', id, pageSize: 50 }) as Promise<
    TimeBatchPage<TimeBatchItem>
  >;
async function create(
  f: Fixture,
  extra: Record<string, unknown> = {},
  ctx = f.admin
) {
  return (await cmd(ctx, 'batch.create', {
    siteId: f.site.id,
    date,
    selection: { mode: 'explicit', personIds: f.people.map((p) => p.id) },
    template,
    idempotencyKey: randomUUID(),
    ...extra,
  })) as { id: string; version: number };
}
async function ready(ctx: HrContext, id: string) {
  let b = await detail(ctx, id);
  while (!b.previewComplete) {
    await cmd(ctx, 'batch.preview', {
      id,
      version: b.version,
      idempotencyKey: randomUUID(),
    });
    b = await detail(ctx, id);
  }
  return b;
}
async function unit(ctx: HrContext, id: string, unitId = 'u1') {
  const b = await detail(ctx, id),
    u = b.units.find((u) => u.id === unitId)!;
  return {
    id,
    version: b.version,
    unitId,
    unitRevision: u.revision,
    expectedInputHash: u.inputHash,
    idempotencyKey: randomUUID(),
  };
}
const times = (f: Fixture) =>
  db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.companyId, f.company.id)) as Promise<
    Array<typeof hrTimesheet.$inferSelect>
  >;

test('server input draft and per-person overrides persist; saved time input survives later common template changes', async () => {
  const f = await fixture(),
    b = await create(f, { template: null });
  assert.equal((await times(f)).length, 0);
  const initial = await rows(f.admin, b.id),
    first = initial.items[0];
  assert.equal(first.effective, null);
  await cmd(f.admin, 'batch.update', {
    id: b.id,
    version: 1,
    template,
    items: [
      {
        itemId: first.itemId,
        version: first.version,
        override: { endTime: '17:00', normalMinutes: 420 },
      },
    ],
    idempotencyKey: randomUUID(),
  });
  const reopened = await rows(
    await getContext(f.admin.userId, f.company.id),
    b.id
  );
  assert.equal(
    reopened.items.find((i) => i.itemId === first.itemId)!.effective!
      .normalMinutes,
    420
  );
  await ready(f.admin, b.id);
  const saved = (await cmd(
    f.admin,
    'unit.save',
    await unit(f.admin, b.id)
  )) as TimeBatchUnitResult;
  assert.equal(saved.outcome, 'committed');
  assert.deepEqual(
    (await times(f)).map((t) => t.normalMinutes).sort((a, b) => a - b),
    [420, 480]
  );
  const current = await detail(f.admin, b.id);
  await cmd(f.admin, 'batch.update', {
    id: b.id,
    version: current.version,
    template: { ...template, normalMinutes: 300, endTime: '15:00' },
    idempotencyKey: randomUUID(),
  });
  assert.deepEqual(
    (await rows(f.admin, b.id)).items
      .map((i) => i.effective!.normalMinutes)
      .sort((a, b) => a - b),
    [420, 480]
  );
});
test('selection rejects duplicates and cross-company employees and treats percent search literally', async () => {
  const f = await fixture(),
    other = await fixture(1);
  await assert.rejects(
    create(f, {
      selection: {
        mode: 'explicit',
        personIds: [f.people[0].id, f.people[0].id],
      },
    }),
    /Duplicate/
  );
  await assert.rejects(
    create(f, {
      selection: { mode: 'explicit', personIds: [other.people[0].id] },
    }),
    /outside/
  );
  await db()
    .update(hrPerson)
    .set({ fullName: 'A% literal worker' })
    .where(eq(hrPerson.id, f.people[0].id));
  const found = (await get(f.admin, {
    view: 'people',
    siteId: f.site.id,
    date,
    search: '%',
  })) as TimeBatchPage<unknown>;
  assert.equal(found.total, 1);
  const b = await create(f, {
    selection: { mode: 'all_matching', search: '%', excludedPersonIds: [] },
  });
  assert.equal((await detail(f.admin, b.id)).selectedCount, 1);
  await assert.rejects(
    get(other.admin, { view: 'batch', id: b.id }),
    /not found/
  );
});
test('concurrent same-key creation captures one durable batch and different payload is rejected', async () => {
  const f = await fixture(),
    request = {
      siteId: f.site.id,
      date,
      selection: { mode: 'explicit', personIds: f.people.map((p) => p.id) },
      template,
      idempotencyKey: randomUUID(),
    };
  const result = (await Promise.all([
    cmd(f.admin, 'batch.create', request),
    cmd(f.admin, 'batch.create', request),
  ])) as Array<{ id: string }>;
  assert.equal(result[0].id, result[1].id);
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimeBatch)
        .where(eq(hrTimeBatch.companyId, f.company.id))
    ).length,
    1
  );
  await assert.rejects(
    cmd(f.admin, 'batch.create', { ...request, template: null }),
    /different request/
  );
});
test('concurrent unit replay and receipt recovery return the same targets and exactly one audit per saved row', async () => {
  const f = await fixture(),
    b = await create(f);
  await ready(f.admin, b.id);
  const request = await unit(f.admin, b.id),
    both = (await Promise.all([
      cmd(f.admin, 'unit.save', request),
      cmd(f.admin, 'unit.save', request),
    ])) as TimeBatchUnitResult[];
  assert.deepEqual(both[0].items, both[1].items);
  assert.equal((await times(f)).length, 2);
  const receipt = (await get(f.admin, {
    view: 'receipt',
    requestKey: request.idempotencyKey,
  })) as any;
  assert.equal(receipt.found, true);
  assert.deepEqual(receipt.result.items, both[0].items);
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, f.company.id),
        eq(hrAuditLog.action, 'time.save')
      )
    );
  assert.equal(audits.length, 2);
  assert.ok(audits.every((a: any) => a.beforeJson && a.afterJson));
  await assert.rejects(
    cmd(f.admin, 'unit.save', { ...request, unitId: 'u2' }),
    /different request/
  );
});
test('template update invalidates an old unit manifest without creating any targets', async () => {
  const f = await fixture(),
    b = await create(f);
  await ready(f.admin, b.id);
  const request = await unit(f.admin, b.id);
  await cmd(f.admin, 'batch.update', {
    id: b.id,
    version: request.version,
    template: { ...template, remark: 'Changed' },
    idempotencyKey: randomUUID(),
  });
  await assert.rejects(cmd(f.admin, 'unit.save', request), /changed/);
  assert.equal((await times(f)).length, 0);
  assert.equal((await detail(f.admin, b.id)).previewComplete, false);
});
test('incomplete input yields a durable blocked receipt; corrected complete overrides recover without fake zero time', async () => {
  const f = await fixture(1),
    b = await create(f, { template: null });
  await ready(f.admin, b.id);
  const request = await unit(f.admin, b.id),
    failed = (await cmd(f.admin, 'unit.save', request)) as TimeBatchUnitResult;
  assert.equal(failed.outcome, 'blocked');
  assert.equal(failed.items.length, 0);
  assert.equal((await times(f)).length, 0);
  const current = await detail(f.admin, b.id),
    r = (await rows(f.admin, b.id)).items[0];
  await cmd(f.admin, 'batch.update', {
    id: b.id,
    version: current.version,
    items: [{ itemId: r.itemId, version: r.version, override: template }],
    idempotencyKey: randomUUID(),
  });
  await ready(f.admin, b.id);
  assert.equal(
    ((await cmd(f.admin, 'unit.save', request)) as TimeBatchUnitResult).outcome,
    'blocked'
  );
  assert.equal(
    (
      (await cmd(
        f.admin,
        'unit.save',
        await unit(f.admin, b.id)
      )) as TimeBatchUnitResult
    ).outcome,
    'committed'
  );
  assert.equal((await times(f))[0].normalMinutes, 480);
});
test('external time edits require explicit refresh; refresh preserves current numbers and submission does not restore old values', async () => {
  const f = await fixture(1),
    b = await create(f);
  await ready(f.admin, b.id);
  const saved = (await cmd(
      f.admin,
      'unit.save',
      await unit(f.admin, b.id)
    )) as TimeBatchUnitResult,
    target = (await times(f))[0];
  await op(f.admin, 'time.save', {
    id: target.id,
    version: 1,
    personId: target.personId,
    siteId: f.site.id,
    date,
    ...template,
    endTime: '17:00',
    normalMinutes: 420,
  });
  const blocked = (await cmd(
    f.admin,
    'unit.submit',
    await unit(f.admin, b.id)
  )) as TimeBatchUnitResult;
  assert.equal(blocked.outcome, 'blocked');
  await cmd(f.admin, 'unit.refresh', await unit(f.admin, b.id));
  assert.equal(
    (await rows(f.admin, b.id)).items[0].effective!.normalMinutes,
    420
  );
  const submitted = (await cmd(
    f.admin,
    'unit.submit',
    await unit(f.admin, b.id)
  )) as TimeBatchUnitResult;
  assert.equal(submitted.outcome, 'committed');
  assert.equal(submitted.items[0].timesheetId, saved.items[0].timesheetId);
  assert.equal((await times(f))[0].normalMinutes, 420);
});
test('membership revocation and dated assignment loss block execution; unavailable row can only be excluded', async () => {
  const f = await fixture(),
    b = await create(f, {}, f.foreman);
  await ready(f.foreman, b.id);
  await db()
    .update(hrAssignment)
    .set({ foremanUserId: null })
    .where(eq(hrAssignment.id, f.people[0].assignmentId));
  const list = await rows(f.foreman, b.id),
    hidden = list.items.find((i) => !i.available)!;
  assert.ok(hidden);
  assert.equal('personName' in hidden, false);
  const d = await detail(f.foreman, b.id);
  await assert.rejects(
    cmd(f.foreman, 'batch.update', {
      id: b.id,
      version: d.version,
      items: [
        { itemId: hidden.itemId, version: hidden.version, override: template },
      ],
      idempotencyKey: randomUUID(),
    }),
    /available/
  );
  await cmd(f.foreman, 'batch.update', {
    id: b.id,
    version: d.version,
    items: [{ itemId: hidden.itemId, version: hidden.version, excluded: true }],
    idempotencyKey: randomUUID(),
  });
  await ready(f.foreman, b.id);
  await coreCommand(f.admin, 'member.save', {
    email: `${f.foremanId}@batch.example.test`,
    role: 'finance',
    version: 1,
  });
  await assert.rejects(
    get(f.foreman, { view: 'batch', id: b.id }),
    /Membership changed|Permission denied/
  );
  assert.equal((await times(f)).length, 0);
});
test('cancel versus save has one CAS winner and cancellation never deletes committed time', async () => {
  const f = await fixture(1),
    b = await create(f);
  await ready(f.admin, b.id);
  const input = await unit(f.admin, b.id),
    out = await Promise.allSettled([
      cmd(f.admin, 'unit.save', input),
      cmd(f.admin, 'batch.cancel', {
        id: b.id,
        version: input.version,
        reason: 'Synthetic cancel',
        idempotencyKey: randomUUID(),
      }),
    ]);
  assert.equal(out.filter((r) => r.status === 'fulfilled').length, 1);
  const d = await detail(f.admin, b.id);
  assert.equal((await times(f)).length, d.status === 'cancelled' ? 0 : 1);
});
test('prepared manual write cannot bypass payroll approved after preflight; approve and reject also freeze', async () => {
  const f = await fixture(1),
    personId = f.people[0].id,
    plan = await prepareTimeSave(f.admin, {
      personId,
      siteId: f.site.id,
      date,
      ...template,
    });
  const time = await op(f.admin, 'time.save', {
    personId,
    siteId: f.site.id,
    date: '2035-02-03',
    ...template,
  });
  await op(f.admin, 'time.submit', { id: time.id, version: 1 });
  const payroll = await op(f.admin, 'payroll.create', {
    personId,
    period: '2035-02',
    grossCents: 10000,
    idempotencyKey: randomUUID(),
  });
  await op(await checkerFor(f.admin), 'payroll.approve', {
    id: payroll.id,
    version: 1,
    ruleReviewNote: 'Synthetic confirmed payroll',
  });
  await assert.rejects(
    atomic(plan.build),
    /Approved payroll protects these employee dates|constraint/i
  );
  for (const action of ['time.approve', 'time.reject'])
    await assert.rejects(
      op(f.admin, action, {
        id: time.id,
        version: 2,
        reason: 'Synthetic review',
      }),
      /Approved payroll protects these employee dates/
    );
  assert.equal((await times(f)).length, 1);
  assert.equal((await times(f))[0].status, 'submitted');
});
test('invalid minutes and wrong-day intervals are blocked while explicit zero and 24:00 boundary retain exact intent', async () => {
  const f = await fixture(1),
    bad = await create(f, {
      template: {
        ...template,
        startTime: '22:00',
        endTime: '06:00',
        normalMinutes: 420,
      },
    });
  await ready(f.admin, bad.id);
  assert.equal(
    (
      (await cmd(
        f.admin,
        'unit.save',
        await unit(f.admin, bad.id)
      )) as TimeBatchUnitResult
    ).outcome,
    'blocked'
  );
  const zero = await create(f, {
    template: {
      startTime: null,
      endTime: null,
      breakMinutes: 0,
      normalMinutes: 0,
      otMinutes: 0,
      remark: 'Explicit zero',
    },
  });
  await ready(f.admin, zero.id);
  await cmd(f.admin, 'unit.save', await unit(f.admin, zero.id));
  assert.equal((await times(f))[0].normalMinutes, 0);
  await op(f.admin, 'time.void', {
    id: (await times(f))[0].id,
    version: 1,
    reason: 'Replaced explicit zero',
  });
  const late = await create(f, {
    template: {
      startTime: '23:00',
      endTime: '24:00',
      breakMinutes: 0,
      normalMinutes: 60,
      otMinutes: 0,
      remark: '',
    },
  });
  await ready(f.admin, late.id);
  assert.equal(
    (
      (await cmd(
        f.admin,
        'unit.save',
        await unit(f.admin, late.id)
      )) as TimeBatchUnitResult
    ).outcome,
    'committed'
  );
  assert.equal(
    (await times(f)).find((t) => t.status !== 'void')!.endTime,
    '24:00'
  );
});
test('database constraints reject accidental target rebinding and input-stage fake success', async () => {
  const f = await fixture(1),
    b = await create(f),
    [i] = await db()
      .select()
      .from(hrTimeBatchItem)
      .where(eq(hrTimeBatchItem.batchId, b.id));
  const constraint = (error: unknown) =>
    /constraint/i.test(
      String(error) + String((error as { cause?: unknown }).cause)
    );
  await assert.rejects(
    db()
      .update(hrTimeBatchItem)
      .set({ stage: 'saved' })
      .where(eq(hrTimeBatchItem.id, i.id)),
    constraint
  );
  await assert.rejects(
    db()
      .update(hrTimeBatchItem)
      .set({ excluded: sql`2` })
      .where(eq(hrTimeBatchItem.id, i.id)),
    constraint
  );
  await ready(f.admin, b.id);
  await cmd(f.admin, 'unit.save', await unit(f.admin, b.id));
  const other = await op(f.admin, 'time.save', {
    personId: f.people[0].id,
    siteId: f.site.id,
    date: '2035-02-03',
    ...template,
  });
  await assert.rejects(
    db()
      .update(hrTimeBatchItem)
      .set({ targetTimesheetId: other.id })
      .where(eq(hrTimeBatchItem.id, i.id)),
    constraint
  );
});

test('approved payroll blocks explicit attendance draft derivation without deleting its original evidence or saved calculation', async () => {
  const f = await fixture(1),
    personId = f.people[0].id,
    now = Date.now();
  const { hrAttendanceStream, hrAttendanceEvent, hrAttendanceEventOutcome } =
    await import('../src/config/db/hr-attendance-schema');
  const { attendanceCommand } = await import('../src/modules/hr/attendance');
  const { scheduleCommand } = await import('../src/modules/hr/scheduling');
  const rounding = { minimumMinutes: 0, roundingMinutes: 1, rounding: 'floor' };
  const shift = (await scheduleCommand(f.admin, 'shift.save', {
    definition: {
      code: 'DAY',
      name: 'Synthetic C1 payroll guard shift',
      enabled: true,
      validFrom: date,
      validUntil: date,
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
    },
    idempotencyKey: randomUUID(),
  })) as { id: string };
  await scheduleCommand(f.admin, 'shift.publish', {
    id: shift.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  await scheduleCommand(f.admin, 'assignment.save', {
    personId,
    shiftId: shift.id,
    startOn: date,
    endOn: date,
    idempotencyKey: randomUUID(),
  });
  await db().insert(hrAttendanceStream).values({
    id: randomUUID(),
    companyId: f.company.id,
    personId,
    createdAt: now,
    updatedAt: now,
  });
  const session = randomUUID();
  for (const [kind, hour] of [
    ['clock_in', '09:00'],
    ['clock_out', '18:00'],
  ]) {
    const id = randomUUID(),
      at = Date.parse(`${date}T${hour}:00+08:00`);
    await db().insert(hrAttendanceEvent).values({
      id,
      companyId: f.company.id,
      personId,
      actorId: f.admin.userId,
      installationId: 'synthetic-fixture',
      clientEventId: randomUUID(),
      clientSessionId: session,
      expectedPersonId: personId,
      kind,
      siteId: f.site.id,
      source: 'approved_manual',
      deviceCapturedAt: at,
      receivedAt: now,
      businessDate: date,
      timezone: 'Asia/Singapore',
      deviceJson: '{}',
      locationJson: '{}',
      payloadHash: randomUUID(),
    });
    await db().insert(hrAttendanceEventOutcome).values({
      id: randomUUID(),
      eventId: id,
      companyId: f.company.id,
      personId,
      disposition: 'accepted',
      effectiveAt: at,
      effectiveKind: kind,
      effectiveSiteId: f.site.id,
      timeAuthority: 'reviewed_manual',
      locationResultJson: '{}',
      createdAt: now,
      updatedAt: now,
    });
  }
  const original = await db()
    .select()
    .from(hrAttendanceEvent)
    .where(eq(hrAttendanceEvent.companyId, f.company.id));
  const input = {
    personId,
    businessDate: date,
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
  };
  const preview = (await attendanceCommand(
    f.admin,
    'calculation.preview',
    input
  )) as { status: string; sourceFingerprint: string; blockers: string[] };
  assert.equal(preview.status, 'ready', JSON.stringify(preview.blockers));
  const saved = (await attendanceCommand(f.admin, 'calculation.save', {
    ...input,
    expectedFingerprint: preview.sourceFingerprint,
    idempotencyKey: randomUUID(),
  })) as { id: string };
  const payroll = await op(f.admin, 'payroll.create', {
    personId,
    period: date.slice(0, 7),
    grossCents: 10000,
    idempotencyKey: randomUUID(),
  });
  await op(await checkerFor(f.admin), 'payroll.approve', {
    id: payroll.id,
    version: 1,
    ruleReviewNote: 'Synthetic confirmed payroll',
  });
  const request = {
    calculationId: saved.id,
    expectedFingerprint: preview.sourceFingerprint,
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    attendanceCommand(f.admin, 'drafts.create', request),
    /Approved payroll protects these employee dates/
  );
  assert.equal((await times(f)).length, 0);
  assert.deepEqual(
    await db()
      .select()
      .from(hrAttendanceEvent)
      .where(eq(hrAttendanceEvent.companyId, f.company.id)),
    original
  );
  await op(f.admin, 'payroll.void', {
    id: payroll.id,
    version: 2,
    reason: 'Synthetic release of frozen month',
  });
  const created = (await attendanceCommand(
    f.admin,
    'drafts.create',
    request
  )) as { ids: string[] };
  assert.equal(created.ids.length, 1);
  assert.equal((await times(f))[0].normalMinutes, 480);
});

test('blocked receipts recheck every issue employee after assignment revocation on both GET and same-key POST', async () => {
  const f = await fixture(1),
    b = await create(f, {}, f.foreman);
  await ready(f.foreman, b.id);
  const payroll = await op(f.admin, 'payroll.create', {
    personId: f.people[0].id,
    period: date.slice(0, 7),
    grossCents: 10000,
    idempotencyKey: randomUUID(),
  });
  await op(await checkerFor(f.admin), 'payroll.approve', {
    id: payroll.id,
    version: 1,
    ruleReviewNote: 'Synthetic frozen payroll',
  });
  const request = await unit(f.foreman, b.id),
    blocked = (await cmd(
      f.foreman,
      'unit.save',
      request
    )) as TimeBatchUnitResult;
  assert.equal(blocked.outcome, 'blocked');
  assert.equal(blocked.items.length, 0);
  assert.ok(blocked.issues.some((i) => i.code === 'payroll_frozen'));
  await db()
    .update(hrAssignment)
    .set({ foremanUserId: null })
    .where(eq(hrAssignment.id, f.people[0].assignmentId));
  const hidden = (await rows(f.foreman, b.id)).items[0];
  assert.equal(hidden.available, false);
  assert.deepEqual(hidden.issues, []);
  await assert.rejects(
    get(f.foreman, { view: 'receipt', requestKey: request.idempotencyKey }),
    /outside your current scope/
  );
  await assert.rejects(
    cmd(f.foreman, 'unit.save', request),
    /outside your current scope/
  );
  assert.equal((await times(f)).length, 0);
});

test('list and detail agree for revoked errors and all-excluded editable input drafts', async () => {
  const f = await fixture(1),
    b = await create(f, {}, f.foreman);
  await ready(f.foreman, b.id);
  await db()
    .update(hrAssignment)
    .set({ foremanUserId: null })
    .where(eq(hrAssignment.id, f.people[0].assignmentId));
  const list = (await get(f.foreman, {
      view: 'batches',
    })) as TimeBatchPage<TimeBatchDetail>,
    d = await detail(f.foreman, b.id);
  assert.equal(list.items[0].unavailableCount, d.unavailableCount);
  assert.equal(list.items[0].errorCount, d.errorCount);
  assert.equal(d.errorCount, 1);
  const r = (await rows(f.foreman, b.id)).items[0];
  await cmd(f.foreman, 'batch.update', {
    id: b.id,
    version: d.version,
    items: [{ itemId: r.itemId, version: r.version, excluded: true }],
    idempotencyKey: randomUUID(),
  });
  const excludedList = (await get(f.foreman, {
      view: 'batches',
    })) as TimeBatchPage<TimeBatchDetail>,
    excludedDetail = await detail(f.foreman, b.id);
  assert.equal(excludedList.items[0].canEdit, true);
  assert.equal(excludedList.items[0].canEdit, excludedDetail.canEdit);
  assert.equal(excludedList.items[0].errorCount, 0);
});

test('refresh keeps current payroll blockers and only re-enables submit after the payroll is actually released', async () => {
  const f = await fixture(1),
    b = await create(f);
  await ready(f.admin, b.id);
  await cmd(f.admin, 'unit.save', await unit(f.admin, b.id));
  const payroll = await op(f.admin, 'payroll.create', {
    personId: f.people[0].id,
    period: date.slice(0, 7),
    grossCents: 10000,
    idempotencyKey: randomUUID(),
  });
  await op(await checkerFor(f.admin), 'payroll.approve', {
    id: payroll.id,
    version: 1,
    ruleReviewNote: 'Synthetic current frozen payroll',
  });
  const before = await detail(f.admin, b.id);
  await cmd(f.admin, 'batch.preview', {
    id: b.id,
    version: before.version,
    restart: true,
    idempotencyKey: randomUUID(),
  });
  assert.equal((await detail(f.admin, b.id)).units[0].canSubmit, false);
  const refreshed = (await cmd(
    f.admin,
    'unit.refresh',
    await unit(f.admin, b.id)
  )) as TimeBatchUnitResult;
  assert.equal(refreshed.outcome, 'committed');
  const frozen = await detail(f.admin, b.id);
  assert.equal(frozen.units[0].canSubmit, false);
  assert.equal(frozen.errorCount, 1);
  assert.ok(
    (await rows(f.admin, b.id)).items[0].issues.some(
      (i) => i.code === 'payroll_frozen'
    )
  );
  assert.equal((await times(f))[0].status, 'draft');
  await op(f.admin, 'payroll.void', {
    id: payroll.id,
    version: 2,
    reason: 'Synthetic release',
  });
  await cmd(f.admin, 'unit.refresh', await unit(f.admin, b.id));
  const released = await detail(f.admin, b.id);
  assert.equal(released.errorCount, 0);
  assert.equal(released.units[0].canSubmit, true);
});
