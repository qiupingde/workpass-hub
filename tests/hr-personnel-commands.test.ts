import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-personnel-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'only-local-isolated-personnel-key-not-credential',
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
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrAssignment, hrAuditLog, hrMembership, hrPerson, hrSite } =
  await import('../src/config/db/hr-core-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { localizeHrError } = await import('../src/server/hr/error-localization');
const { hrDictionary, hrTextKey } =
  await import('../src/server/hr/localized-text');
for (const id of ['owner', 'foreman-a', 'foreman-b', 'foreman-c'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const company = await createCompany('owner', { name: 'Personnel Co' });
const admin = await getContext('owner', company.id);
for (const id of ['foreman-a', 'foreman-b', 'foreman-c'])
  await coreCommand(admin, 'member.save', {
    email: `${id}@example.test`,
    role: 'foreman',
  });
after(() => cleanupHrTest(dir, db()));

const assignmentsOf = (personId: string) =>
  db()
    .select()
    .from(hrAssignment)
    .where(
      and(
        eq(hrAssignment.companyId, company.id),
        eq(hrAssignment.personId, personId)
      )
    )
    .orderBy(hrAssignment.startOn) as Promise<
    (typeof hrAssignment.$inferSelect)[]
  >;
// The foreman leaves the company (membership deactivated).
const deactivate = (id: string) =>
  db()
    .update(hrMembership)
    .set({ active: false })
    .where(
      and(eq(hrMembership.companyId, company.id), eq(hrMembership.userId, id))
    );

test('personnel codes are unique per company before any login is issued', async () => {
  const first = await coreCommand(admin, 'person.save', {
    fullName: 'Code holder',
    personnelCode: 'NDH0001',
  });
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      fullName: 'Second worker',
      personnelCode: ' ndh0001 ',
    }),
    /already used by another person/
  );
  const second = await coreCommand(admin, 'person.save', {
    fullName: 'Second worker',
    personnelCode: 'NDH0002',
  });
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      id: second.id,
      version: second.version,
      personnelCode: 'NDH0001',
    }),
    /already used by another person/
  );
  // Saving a person again with an unchanged code is not a clash with itself.
  const renamed = await coreCommand(admin, 'person.save', {
    id: first.id,
    version: first.version,
    fullName: 'Code holder renamed',
  });
  assert.equal(renamed.personnelCode, 'NDH0001');
  // A legacy duplicate stays editable as long as its code is not changed.
  await db()
    .update(hrPerson)
    .set({ personnelCode: 'NDH0001' })
    .where(eq(hrPerson.id, second.id));
  const legacy = await coreCommand(admin, 'person.save', {
    id: second.id,
    version: second.version,
    phone: '+65 8000 0000',
  });
  assert.equal(legacy.phone, '+65 8000 0000');
  // Two concurrent saves of the same new code: the atomic guard keeps one.
  const raced = await Promise.allSettled(
    ['Race one', 'Race two'].map((fullName) =>
      coreCommand(admin, 'person.save', { fullName, personnelCode: 'NDH0099' })
    )
  );
  assert.equal(raced.filter((r) => r.status === 'fulfilled').length, 1);
});

test('Unicode case equivalents must not create two employee identities', async () => {
  await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic Unicode identifier',
    personnelCode: 'ß123',
  });
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      fullName: 'Synthetic equivalent identifier',
      personnelCode: 'SS123',
    }),
    /already used by another person/
  );
});

test('an assignment of a foreman who has left can still be ended', async () => {
  const worker = await coreCommand(admin, 'person.save', {
    fullName: 'Departed foreman worker',
  });
  const site = await coreCommand(admin, 'site.save', {
    name: 'Departed foreman site',
    foremanUserId: 'foreman-c',
  });
  const assignment = await coreCommand(admin, 'assignment.save', {
    personId: worker.id,
    siteId: site.id,
    startOn: '2026-01-01',
  });
  await deactivate('foreman-c');
  const ended = await coreCommand(admin, 'assignment.save', {
    id: assignment.id,
    version: assignment.version,
    endOn: '2026-06-30',
  });
  assert.equal(ended.endOn, '2026-06-30');
  assert.equal(ended.foremanUserId, 'foreman-c');
  // The site stays editable while its foreman is inactive …
  const renamed = await coreCommand(admin, 'site.save', {
    id: site.id,
    version: site.version,
    name: 'Departed foreman site (renamed)',
  });
  // … but a new assignment cannot be given to the departed foreman.
  await assert.rejects(
    coreCommand(admin, 'assignment.save', {
      personId: worker.id,
      siteId: site.id,
      startOn: '2026-07-01',
    }),
    /active matching company role/
  );
  // Replacing the departed foreman works and leaves the closed period alone.
  const replaced = await coreCommand(admin, 'site.save', {
    id: site.id,
    version: renamed.version,
    foremanUserId: 'foreman-b',
  });
  assert.equal(replaced.foremanUserId, 'foreman-b');
  assert.deepEqual(
    (await assignmentsOf(worker.id)).map((a) => [a.foremanUserId, a.endOn]),
    [['foreman-c', '2026-06-30']]
  );
});

test('changing the site foreman hands open assignments over from the effective date', async () => {
  const site = await coreCommand(admin, 'site.save', {
    name: 'Handover site',
    foremanUserId: 'foreman-a',
  });
  const running = await coreCommand(admin, 'person.save', {
    fullName: 'Running assignment',
  });
  const future = await coreCommand(admin, 'person.save', {
    fullName: 'Future assignment',
  });
  const ended = await coreCommand(admin, 'person.save', {
    fullName: 'Ended assignment',
  });
  const override = await coreCommand(admin, 'person.save', {
    fullName: 'Explicit foreman',
  });
  await coreCommand(admin, 'assignment.save', {
    personId: running.id,
    siteId: site.id,
    startOn: '2026-01-01',
    endOn: '2026-12-31',
  });
  await coreCommand(admin, 'assignment.save', {
    personId: future.id,
    siteId: site.id,
    startOn: '2026-08-01',
  });
  await coreCommand(admin, 'assignment.save', {
    personId: ended.id,
    siteId: site.id,
    startOn: '2026-01-01',
    endOn: '2026-03-31',
  });
  await coreCommand(admin, 'assignment.save', {
    personId: override.id,
    siteId: site.id,
    foremanUserId: 'owner',
    startOn: '2026-01-01',
  });
  await coreCommand(admin, 'site.save', {
    id: site.id,
    version: site.version,
    foremanUserId: 'foreman-b',
    foremanEffectiveOn: '2026-07-01',
    reason: 'Foreman A resigned',
  });
  const r = await assignmentsOf(running.id);
  assert.deepEqual(
    r.map((a) => [a.foremanUserId, a.startOn, a.endOn]),
    [
      ['foreman-a', '2026-01-01', '2026-06-30'],
      ['foreman-b', '2026-07-01', '2026-12-31'],
    ]
  );
  const f = await assignmentsOf(future.id);
  assert.deepEqual(
    f.map((a) => [a.foremanUserId, a.startOn, a.endOn, a.version]),
    [['foreman-b', '2026-08-01', null, 2]]
  );
  assert.equal((await assignmentsOf(ended.id))[0].foremanUserId, 'foreman-a');
  assert.equal((await assignmentsOf(override.id))[0].foremanUserId, 'owner');
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, company.id),
        eq(hrAuditLog.personId, running.id),
        eq(hrAuditLog.entityType, 'assignment'),
        eq(hrAuditLog.action, 'site.save')
      )
    );
  assert.equal(audits.length, 2);
  assert.ok(audits.every((a: any) => a.reason === 'Foreman A resigned'));
  // The new foreman now sees the handed-over workers.
  const { getWorkspace } = await import('../src/modules/hr/core');
  const b = await getContext('foreman-b', company.id);
  const visible = (await getWorkspace(b)).people.map((p) => p.id);
  assert.ok(visible.includes(running.id) && visible.includes(future.id));
});

test('a foreman handover racing a new assignment never leaves it with the old foreman', async () => {
  const site = await coreCommand(admin, 'site.save', {
    name: 'Race site',
    foremanUserId: 'foreman-a',
  });
  const worker = await coreCommand(admin, 'person.save', {
    fullName: 'Race worker',
  });
  // Another request creates an assignment that copies foreman A after the
  // handover has read the open assignments but before it writes.
  const conn: any = db();
  const batch = conn.batch;
  conn.batch = async (statements: unknown[]) => {
    conn.batch = batch;
    await conn.insert(hrAssignment).values({
      id: 'raced-assignment',
      companyId: company.id,
      personId: worker.id,
      siteId: site.id,
      foremanUserId: 'foreman-a',
      startOn: '2026-01-01',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return batch.call(conn, statements);
  };
  try {
    await assert.rejects(
      coreCommand(admin, 'site.save', {
        id: site.id,
        version: site.version,
        foremanUserId: 'foreman-b',
        foremanEffectiveOn: '2026-07-01',
        reason: 'Handover',
      }),
      /Reload before saving/
    );
  } finally {
    conn.batch = batch;
  }
  const [current] = await db()
    .select()
    .from(hrSite)
    .where(eq(hrSite.id, site.id));
  assert.equal(current.foremanUserId, 'foreman-a');
  // Retrying the handover now moves the assignment that was missed.
  await coreCommand(admin, 'site.save', {
    id: site.id,
    version: site.version,
    foremanUserId: 'foreman-b',
    foremanEffectiveOn: '2026-07-01',
    reason: 'Handover',
  });
  assert.deepEqual(
    (await assignmentsOf(worker.id)).map((a) => [a.foremanUserId, a.endOn]),
    [
      ['foreman-a', '2026-06-30'],
      ['foreman-b', null],
    ]
  );
});

test('declared salary terms details are typed integer cents consistent with the amount', async () => {
  const worker = await coreCommand(admin, 'person.save', {
    fullName: 'Salary terms worker',
  });
  const application = await coreCommand(admin, 'application.save', {
    personId: worker.id,
    employerName: 'Personnel Co',
  });
  const base = {
    personId: worker.id,
    applicationId: application.id,
    kind: 'salary_terms',
    title: 'Declared terms',
    amountCents: 60000,
  };
  for (const detailsJson of [
    { basicSalaryCents: 'abc' },
    { basicSalaryCents: 60000, otRateCents: -500 },
    { basicSalaryCents: 60000, fixedAllowanceCents: 100.5 },
    { basicSalaryCents: 60000, workingDays: 9 },
  ])
    await assert.rejects(
      coreCommand(admin, 'record.save', { ...base, detailsJson }),
      // Rejected by the shared salary-terms validator before the amount check.
      /Invalid salary terms|whole, non-negative cent amounts/
    );
  await assert.rejects(
    coreCommand(admin, 'record.save', {
      ...base,
      detailsJson: { basicSalaryCents: 70000 },
    }),
    /must equal the declared basic salary/
  );
  const saved = await coreCommand(admin, 'record.save', {
    ...base,
    detailsJson: {
      basicSalaryCents: 60000,
      fixedAllowanceCents: 15000,
      monthlySalaryCents: 75000,
      otRateCents: null,
      workingDays: 6,
      housingProvided: 'yes',
      notes: 'free text stays',
    },
  });
  assert.equal(JSON.parse(saved.detailsJson).notes, 'free text stays');
});

test('accommodation periods of one worker cannot overlap', async () => {
  const worker = await coreCommand(admin, 'person.save', {
    fullName: 'Dormitory worker',
  });
  const stay = (startOn: string | null, endOn: string | null = null) => ({
    personId: worker.id,
    kind: 'accommodation',
    title: 'Dormitory',
    startOn,
    endOn,
  });
  await assert.rejects(
    coreCommand(admin, 'record.save', stay(null)),
    /move-in date/
  );
  const a = await coreCommand(admin, 'record.save', stay('2026-01-01'));
  await assert.rejects(
    coreCommand(admin, 'record.save', stay('2026-03-01')),
    /overlaps another stay/
  );
  await assert.rejects(
    coreCommand(admin, 'record.save', stay('2025-06-01', '2026-01-01')),
    /overlaps another stay/
  );
  const closed = await coreCommand(admin, 'record.save', {
    id: a.id,
    version: a.version,
    endOn: '2026-02-28',
  });
  assert.equal(closed.endOn, '2026-02-28');
  await coreCommand(admin, 'record.save', stay('2026-03-01', '2029-12-31'));
  await coreCommand(admin, 'record.save', stay('2025-06-01', '2025-12-31'));
  const racedStays = await Promise.allSettled([
    coreCommand(admin, 'record.save', stay('2030-01-01')),
    coreCommand(admin, 'record.save', stay('2030-02-01')),
  ]);
  assert.equal(racedStays.filter((r) => r.status === 'fulfilled').length, 1);
  // Other record kinds keep allowing parallel periods.
  for (let i = 0; i < 2; i++)
    await coreCommand(admin, 'record.save', {
      ...stay('2026-01-01'),
      kind: 'insurance',
      title: `Policy ${i}`,
    });
});

test('new personnel errors are localized in every catalog', () => {
  for (const message of [
    'This personnel code is already used by another person.',
    'Salary terms must use whole, non-negative cent amounts and valid hours.',
    'The record amount must equal the declared basic salary.',
    'Accommodation records need a move-in date.',
    'This accommodation period overlaps another stay. End the previous accommodation first.',
  ])
    for (const locale of [
      'en',
      'zh',
      'bn',
      'hi',
      'ms',
      'my',
      'ta',
      'th',
    ] as const) {
      const text = hrDictionary(locale)[hrTextKey(message)];
      assert.ok(text, `${locale}: ${message}`);
      assert.equal(localizeHrError(new Error(message), locale), text);
    }
});
