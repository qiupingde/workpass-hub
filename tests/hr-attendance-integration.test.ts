import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const project = process.cwd(),
  directory = await mkdtemp(join(tmpdir(), 'workpass-attendance-integration-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-attendance-integration-tests',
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
const d1 = process.env.HR_ATTENDANCE_INTEGRATION_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrAssignment } = await import('../src/config/db/hr-core-schema');
const {
  hrAttendanceEvent,
  hrAttendanceEventOutcome,
  hrAttendanceAttachment,
  hrAttendanceCorrection,
} = await import('../src/config/db/hr-attendance-schema');
const { coreCommand, createCompany, getContext } =
  await import('../src/modules/hr/core');
const { attendanceCommand: command, getAttendance: get } =
  await import('../src/modules/hr/attendance');
const { daySource } = await import('../src/modules/hr/attendance/reads');
const { scheduleCommand } = await import('../src/modules/hr/scheduling');
const { operationsCommand } = await import('../src/modules/hr/operations');
const { hrTimesheet } = await import('../src/config/db/hr-operations-schema');
const {
  uploadAttendanceAttachment: upload,
  downloadAttendanceAttachment: download,
} = await import('../src/server/hr/attendance-files');
const day = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Singapore',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(Date.now() - 86400000);
const at = (clock: string) => Date.parse(`${day}T${clock}:00+08:00`);
const pdf = '%PDF-1.7\nSynthetic correction evidence.\n%%EOF';
process.chdir(directory);
after(async () => {
  process.chdir(project);
  await dispose?.();
  await cleanupHrTest(directory, d1 ? undefined : db());
});

async function fixture() {
  const ids = Object.fromEntries(
    ['admin', 'worker', 'other', 'foreman', 'finance', 'caseworker'].map(
      (key) => [key, randomUUID()]
    )
  );
  for (const id of Object.values(ids))
    await db()
      .insert(user)
      .values({
        id,
        name: id,
        email: `${id}@attendance-integration.example.test`,
      });
  const company = await createCompany(ids.admin!, {
      name: 'Synthetic correction integration',
    }),
    admin = await getContext(ids.admin!, company.id);
  const person = await coreCommand(admin, 'person.save', {
      fullName: 'Synthetic attendance person',
      status: 'active',
    }),
    other = await coreCommand(admin, 'person.save', {
      fullName: 'Other attendance person',
      status: 'active',
    });
  for (const [key, role, personId] of [
    ['worker', 'employee', person.id],
    ['other', 'employee', other.id],
    ['foreman', 'foreman', null],
    ['finance', 'finance', null],
    ['caseworker', 'caseworker', null],
  ] as const)
    await coreCommand(admin, 'member.save', {
      email: `${ids[key]}@attendance-integration.example.test`,
      role,
      personId,
    });
  const worker = await getContext(ids.worker!, company.id),
    otherCtx = await getContext(ids.other!, company.id),
    foreman = await getContext(ids.foreman!, company.id),
    finance = await getContext(ids.finance!, company.id),
    caseworker = await getContext(ids.caseworker!, company.id);
  const site = await coreCommand(admin, 'site.save', {
    name: 'Synthetic correction site',
  });
  const assignment = await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    foremanUserId: ids.foreman,
    startOn: day,
    endOn: day,
  });
  const source = () => daySource(worker, person.id, day);
  async function submit(
    operations: any[],
    attachmentIds: string[] = [],
    extra: Record<string, unknown> = {}
  ) {
    return command(worker, 'correction.submit', {
      personId: person.id,
      businessDate: day,
      sourceFingerprint: (await source()).fingerprint,
      operations,
      reason: 'Synthetic correction request',
      attachmentIds,
      idempotencyKey: randomUUID(),
      ...extra,
    }) as Promise<{ id: string }>;
  }
  const addWork = () => {
    const sessionKey = randomUUID();
    return [
      {
        kind: 'add_event',
        clientRef: randomUUID(),
        sessionKey,
        eventKind: 'clock_in',
        siteId: site.id,
        occurredAt: at('09:00'),
      },
      {
        kind: 'add_event',
        clientRef: randomUUID(),
        sessionKey,
        eventKind: 'clock_out',
        siteId: site.id,
        occurredAt: at('18:00'),
      },
    ];
  };
  const approve = (id: string, version = 1) =>
    command(admin, 'correction.review', {
      id,
      version,
      decision: 'approved',
      reason: 'Synthetic reviewed evidence',
      idempotencyKey: randomUUID(),
    });
  async function attach() {
    const form = new FormData();
    for (const [key, value] of Object.entries({
      companyId: company.id,
      expectedPersonId: person.id,
      businessDate: day,
      purpose: 'correction',
      clientUploadId: randomUUID(),
    }))
      form.set(key, value);
    form.set(
      'file',
      new File([pdf], 'evidence.pdf', { type: 'application/pdf' })
    );
    return upload(worker, form);
  }
  const raw = () =>
    db()
      .select()
      .from(hrAttendanceEvent)
      .where(
        and(
          eq(hrAttendanceEvent.companyId, company.id),
          eq(hrAttendanceEvent.personId, person.id)
        )
      )
      .orderBy(hrAttendanceEvent.id);
  return {
    ids,
    company,
    admin,
    person,
    worker,
    other,
    otherCtx,
    foreman,
    finance,
    caseworker,
    site,
    assignment,
    source,
    submit,
    addWork,
    approve,
    attach,
    raw,
  };
}

test('bound correction attachments follow the real parent scope and freeze once bound', async () => {
  const f = await fixture(),
    foreign = await fixture(),
    attachment = await f.attach();
  await assert.rejects(download(f.foreman, attachment.id));
  const correction = await f.submit(f.addWork(), [attachment.id]);
  assert.equal(await (await download(f.foreman, attachment.id)).text(), pdf);
  assert.equal(await (await download(f.admin, attachment.id)).text(), pdf);
  for (const ctx of [f.otherCtx, f.finance, f.caseworker, foreign.admin])
    await assert.rejects(download(ctx, attachment.id));
  await assert.rejects(
    f.submit(f.addWork(), [attachment.id]),
    /bound|unavailable/
  );
  const [stored] = await db()
    .select()
    .from(hrAttendanceAttachment)
    .where(eq(hrAttendanceAttachment.id, attachment.id));
  assert.equal(stored?.correctionId, correction.id);
  assert.equal(stored?.version, 2);
  await db()
    .update(hrAssignment)
    .set({ foremanUserId: null })
    .where(eq(hrAssignment.id, f.assignment.id));
  await assert.rejects(download(f.foreman, attachment.id));
  await assert.rejects(
    get(f.foreman, { view: 'correction', id: correction.id })
  );
});

test('competing correction submissions can bind an attachment to only one parent', async () => {
  const f = await fixture(),
    a = await f.attach();
  const attempts = await Promise.allSettled([
    f.submit(f.addWork(), [a.id]),
    f.submit(f.addWork(), [a.id]),
  ]);
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  const rows = await db()
    .select()
    .from(hrAttendanceCorrection)
    .where(eq(hrAttendanceCorrection.companyId, f.company.id));
  assert.equal(rows.length, 1);
  const [attachment] = await db()
    .select()
    .from(hrAttendanceAttachment)
    .where(eq(hrAttendanceAttachment.id, a.id));
  assert.equal(attachment?.correctionId, rows[0]?.id);
});

test('review/cancel race commits exactly one decision and never a partial effective event view', async () => {
  const f = await fixture(),
    request = await f.submit(f.addWork());
  await assert.rejects(
    command(f.worker, 'correction.review', {
      id: request.id,
      version: 1,
      decision: 'approved',
      reason: 'self',
      idempotencyKey: randomUUID(),
    })
  );
  const attempts = await Promise.allSettled([
    f.approve(request.id),
    command(f.worker, 'correction.cancel', {
      id: request.id,
      version: 1,
      idempotencyKey: randomUUID(),
    }),
  ]);
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  const detail: any = await get(f.worker, {
    view: 'correction',
    id: request.id,
  });
  assert.ok(['approved', 'cancelled'].includes(detail.status));
  assert.equal(detail.version, 2);
  const rows = await f.raw();
  assert.equal(rows.length, detail.status === 'approved' ? 2 : 0);
  if (rows.length)
    assert.ok(
      rows.every(
        (row: typeof hrAttendanceEvent.$inferSelect) =>
          row.source === 'approved_correction'
      )
    );
});

test('replace_event cannot import a site from a different company even when HR reviews', async () => {
  const f = await fixture(),
    foreign = await fixture(),
    initial = await f.submit(f.addWork());
  await f.approve(initial.id);
  const source = await f.source(),
    before = await f.raw(),
    row = source.rows.find((r) => r.outcome.effectiveKind === 'clock_out')!;
  await assert.rejects(
    f.submit([
      {
        kind: 'replace_event',
        eventId: row.event.id,
        outcomeVersion: row.outcome.version,
        eventKind: 'clock_out',
        siteId: foreign.site.id,
        occurredAt: at('17:00'),
      },
    ])
  );
  assert.deepEqual(await f.raw(), before);
  const [outcome] = await db()
    .select()
    .from(hrAttendanceEventOutcome)
    .where(eq(hrAttendanceEventOutcome.eventId, row.event.id));
  assert.equal(outcome?.effectiveSiteId, f.site.id);
});

test('a new correction can explicitly supersede an approved one while preserving original evidence', async () => {
  const f = await fixture(),
    initial = await f.submit(f.addWork());
  await f.approve(initial.id);
  const source = await f.source(),
    before = await f.raw(),
    row = source.rows.find((r) => r.outcome.effectiveKind === 'clock_out')!;
  const next = await f.submit(
    [
      {
        kind: 'replace_event',
        eventId: row.event.id,
        outcomeVersion: row.outcome.version,
        eventKind: 'clock_out',
        siteId: f.site.id,
        occurredAt: at('17:00'),
      },
    ],
    [],
    { supersedesId: initial.id }
  );
  await f.approve(next.id);
  assert.deepEqual(await f.raw(), before);
  const [outcome] = await db()
    .select()
    .from(hrAttendanceEventOutcome)
    .where(eq(hrAttendanceEventOutcome.eventId, row.event.id));
  assert.equal(outcome?.effectiveAt, at('17:00'));
  assert.equal(outcome?.correctionId, next.id);
  const old: any = await get(f.worker, { view: 'correction', id: initial.id });
  assert.equal(old.status, 'approved');
  assert.equal(old.operations[1].occurredAt, at('18:00'));
});

test('later evidence invalidates an old pending correction instead of being overwritten', async () => {
  const f = await fixture(),
    initial = await f.submit(f.addWork());
  await f.approve(initial.id);
  const source = await f.source(),
    row = source.rows.find((r) => r.outcome.effectiveKind === 'clock_out')!;
  const change = (time: string) => [
    {
      kind: 'replace_event',
      eventId: row.event.id,
      outcomeVersion: row.outcome.version,
      eventKind: 'clock_out',
      siteId: f.site.id,
      occurredAt: at(time),
    },
  ];
  const pending = await f.submit(change('17:00')),
    other = await f.submit(change('16:00'));
  await f.approve(other.id);
  await assert.rejects(f.approve(pending.id), /source changed/);
  const [outcome] = await db()
    .select()
    .from(hrAttendanceEventOutcome)
    .where(eq(hrAttendanceEventOutcome.eventId, row.event.id));
  assert.equal(outcome?.effectiveAt, at('16:00'));
});

test('manual capture cannot claim a verified face source or a different employee', async () => {
  const f = await fixture();
  const input = {
    clientEventId: randomUUID(),
    clientSessionId: randomUUID(),
    expectedPersonId: f.person.id,
    kind: 'clock_in',
    siteId: f.site.id,
    deviceCapturedAt: Date.now(),
    device: { installationId: randomUUID(), platform: 'web' },
    location: { status: 'denied' },
  };
  await assert.rejects(
    command(f.worker, 'event.record', { ...input, source: 'face_verified' })
  );
  await assert.rejects(
    command(f.worker, 'event.record', {
      ...input,
      expectedPersonId: f.other.id,
    })
  );
  assert.equal((await f.raw()).length, 0);
});

async function configureShift(f: Awaited<ReturnType<typeof fixture>>) {
  const rounding = { minimumMinutes: 0, roundingMinutes: 1, rounding: 'floor' };
  const shift = (await scheduleCommand(f.admin, 'shift.save', {
    definition: {
      code: 'DAY',
      name: 'Source integration shift',
      enabled: true,
      validFrom: day,
      validUntil: day,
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
    personId: f.person.id,
    shiftId: shift.id,
    startOn: day,
    endOn: day,
    idempotencyKey: randomUUID(),
  });
}
async function createSourceDraft(f: Awaited<ReturnType<typeof fixture>>) {
  const input = {
    personId: f.person.id,
    businessDate: day,
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
  };
  const preview: any = await command(f.admin, 'calculation.preview', input);
  assert.equal(preview.status, 'ready', JSON.stringify(preview.blockers));
  const saved: any = await command(f.admin, 'calculation.save', {
    ...input,
    expectedFingerprint: preview.sourceFingerprint,
    idempotencyKey: randomUUID(),
  });
  const drafts: any = await command(f.admin, 'drafts.create', {
    calculationId: saved.id,
    expectedFingerprint: preview.sourceFingerprint,
    idempotencyKey: randomUUID(),
  });
  assert.equal(drafts.ids.length, 1);
  return { preview, saved, id: drafts.ids[0] as string };
}

test('a correction with unchanged start/end invalidates the old draft and can create a new source version', async () => {
  const f = await fixture();
  await configureShift(f);
  const initial = await f.submit(f.addWork());
  await f.approve(initial.id);
  const first = await createSourceDraft(f);
  const [old] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, first.id));
  assert.equal(old?.normalMinutes, 480);
  assert.equal(old?.breakMinutes, 60);
  const source = await f.source(),
    sessionKey = source.rows[0]!.event.clientSessionId;
  const changed = await f.submit(
    [
      {
        kind: 'add_event',
        clientRef: randomUUID(),
        sessionKey,
        eventKind: 'break_start',
        siteId: f.site.id,
        occurredAt: at('13:00'),
      },
      {
        kind: 'add_event',
        clientRef: randomUUID(),
        sessionKey,
        eventKind: 'break_end',
        siteId: f.site.id,
        occurredAt: at('13:30'),
      },
    ],
    [],
    { supersedesId: initial.id }
  );
  await f.approve(changed.id);
  const [voided] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, first.id));
  assert.equal(voided?.status, 'void');
  const second = await createSourceDraft(f);
  assert.notEqual(second.id, first.id);
  const [next] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, second.id));
  assert.equal(next?.normalMinutes, 450);
  assert.equal(next?.breakMinutes, 90);
  const all = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.companyId, f.company.id));
  assert.equal(all.length, 2);
  assert.equal(
    all.filter((row: typeof hrTimesheet.$inferSelect) => row.status !== 'void')
      .length,
    1
  );
});

test('submitted attendance sources cannot be changed underneath the timesheet approval flow', async () => {
  const f = await fixture();
  await configureShift(f);
  const initial = await f.submit(f.addWork());
  await f.approve(initial.id);
  const draft = await createSourceDraft(f);
  await operationsCommand(f.admin, 'time.submit', {
    id: draft.id,
    version: 1,
    idempotencyKey: randomUUID(),
  });
  const source = await f.source(),
    row = source.rows.find((r) => r.outcome.effectiveKind === 'clock_out')!;
  await assert.rejects(
    f.submit([
      {
        kind: 'replace_event',
        eventId: row.event.id,
        outcomeVersion: row.outcome.version,
        eventKind: 'clock_out',
        siteId: f.site.id,
        occurredAt: at('17:00'),
      },
    ]),
    /submitted or approved/
  );
  const [unchanged] = await db()
    .select()
    .from(hrTimesheet)
    .where(eq(hrTimesheet.id, draft.id));
  assert.equal(unchanged?.status, 'submitted');
  assert.equal(unchanged?.normalMinutes, 480);
});
