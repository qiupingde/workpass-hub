import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-app-lifecycle-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'only-local-isolated-test-key-not-credential',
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
const useD1 = process.env.HR_LIFECYCLE_D1 === '1';
const dispose = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrApplicationSnapshot, hrApplication } =
  await import('../src/config/db/hr-core-schema');
const { createCompany, getContext, coreCommand, getWorkspace } =
  await import('../src/modules/hr/core');
const { collectDeadlines } = await import('../src/lib/hr-deadlines');
const { localizeHrError } = await import('../src/server/hr/error-localization');
const { hrDictionary, hrTextKey } =
  await import('../src/server/hr/localized-text');

for (const id of ['owner', 'other'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const company = await createCompany('owner', { name: 'Lifecycle Co' });
const otherCompany = await createCompany('other', { name: 'Other Co' });
const admin = await getContext('owner', company.id);
const outsider = await getContext('other', otherCompany.id);
const worker = await coreCommand(admin, 'person.save', {
  fullName: 'Lifecycle Worker',
  status: 'active',
});
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, useD1 ? undefined : db());
});

const snapshots = async (applicationId: string) =>
  db()
    .select()
    .from(hrApplicationSnapshot)
    .where(eq(hrApplicationSnapshot.applicationId, applicationId));

test('stage transitions keep dates already entered and only fill empty ones', async () => {
  let app = await coreCommand(admin, 'application.save', {
    personId: worker.id,
    employerName: 'Lifecycle Co',
    submittedOn: '2026-10-20',
  });
  app = await coreCommand(admin, 'application.transition', {
    id: app.id,
    version: app.version,
    status: 'submitted',
  });
  assert.equal(app.submittedOn, '2026-10-20');
  assert.equal(
    JSON.parse(app.snapshotJson).application.submittedOn,
    '2026-10-20'
  );
  app = await coreCommand(admin, 'application.transition', {
    id: app.id,
    version: app.version,
    status: 'ipa_approved',
    occurredOn: '2026-10-22',
    ipaExpiry: '2027-01-22',
  });
  assert.equal(app.ipaExpiry, '2027-01-22');
  // Issuing without a Work Permit expiry would silently stop all reminders.
  await assert.rejects(
    coreCommand(admin, 'application.transition', {
      id: app.id,
      version: app.version,
      status: 'issued',
      occurredOn: '2026-10-25',
    }),
    /requires its expiry date/
  );
  await assert.rejects(
    coreCommand(admin, 'application.transition', {
      id: app.id,
      version: app.version,
      status: 'issued',
      occurredOn: '2026-10-19',
      permitExpiry: '2028-10-18',
    }),
    /submission, issuance and card receipt order/
  );
  await assert.rejects(
    coreCommand(admin, 'application.transition', {
      id: app.id,
      version: app.version,
      status: 'issued',
      occurredOn: '2099-01-01',
      permitExpiry: '2101-01-01',
    }),
    /cannot be in the future/
  );
  await assert.rejects(
    coreCommand(admin, 'application.transition', {
      id: app.id,
      version: app.version,
      status: 'issued',
      occurredOn: '2026-10-25',
      permitExpiry: '2026-10-01',
    }),
    /expiry must be after the issue date/
  );
  app = await coreCommand(admin, 'application.transition', {
    id: app.id,
    version: app.version,
    status: 'issued',
    occurredOn: '2026-10-25',
    permitExpiry: '2028-10-24',
  });
  assert.equal(app.issuedOn, '2026-10-25');
  assert.equal(app.permitExpiry, '2028-10-24');
  // Correct the issue date after the fact; card receipt must not overwrite it.
  app = await coreCommand(admin, 'application.save', {
    id: app.id,
    version: app.version,
    issuedOn: '2026-10-24',
  });
  app = await coreCommand(admin, 'application.transition', {
    id: app.id,
    version: app.version,
    status: 'card_received',
    occurredOn: '2026-10-28',
  });
  assert.deepEqual(
    [app.submittedOn, app.issuedOn, app.cardReceivedOn],
    ['2026-10-20', '2026-10-24', '2026-10-28']
  );
  await assert.rejects(
    coreCommand(admin, 'application.save', {
      id: app.id,
      version: app.version,
      cardReceivedOn: null,
    }),
    /must match the application stage/
  );
  await assert.rejects(
    coreCommand(admin, 'application.save', {
      id: app.id,
      version: app.version,
      permitExpiry: null,
    }),
    /requires its expiry date/
  );
  const timeline = (await getWorkspace(admin)).timeline.filter(
    (e) => e.sourceId === app.id
  );
  assert.ok(
    timeline.some(
      (e) =>
        e.eventType === 'application_submitted' && e.occurredOn === '2026-10-20'
    )
  );
});

test('generic save keeps issue and card dates paired with the stage', async () => {
  const app = await coreCommand(admin, 'application.save', {
    personId: worker.id,
    employerName: 'Lifecycle Co',
  });
  for (const patch of [
    { issuedOn: '2026-10-20' },
    { cardReceivedOn: '2026-10-20' },
  ])
    await assert.rejects(
      coreCommand(admin, 'application.save', {
        id: app.id,
        version: app.version,
        ...patch,
      }),
      /must match the application stage/
    );
  await assert.rejects(
    coreCommand(admin, 'application.save', {
      id: app.id,
      version: app.version,
      submittedOn: '2099-01-01',
    }),
    /cannot be in the future/
  );
});

test('IPA-approved cases need an expiry, change it only through extension, and freeze declared terms', async () => {
  await assert.rejects(
    coreCommand(admin, 'application.save', {
      personId: worker.id,
      employerName: 'Lifecycle Co',
      origin: 'ipa',
      status: 'ipa_approved',
    }),
    /approved IPA requires its expiry date/
  );
  await coreCommand(admin, 'record.save', {
    personId: worker.id,
    kind: 'certificate',
    title: 'Trade certificate',
    endOn: '2027-01-01',
  });
  let draft = await coreCommand(admin, 'application.save', {
    personId: worker.id,
    employerName: 'Lifecycle Co',
  });
  await assert.rejects(
    coreCommand(admin, 'application.transition', {
      id: draft.id,
      version: draft.version,
      status: 'ipa_approved',
    }),
    /approved IPA requires its expiry date/
  );
  const terms = await coreCommand(admin, 'record.save', {
    personId: worker.id,
    applicationId: draft.id,
    kind: 'salary_terms',
    title: 'Declared salary',
    amountCents: 160000,
  });
  // Draft terms are still being prepared: no snapshot or reason needed yet.
  assert.equal((await snapshots(draft.id)).length, 0);
  draft = await coreCommand(admin, 'application.transition', {
    id: draft.id,
    version: draft.version,
    status: 'ipa_approved',
    ipaExpiry: '2027-02-01',
    occurredOn: '2026-10-21',
  });
  const frozen = JSON.parse(draft.snapshotJson);
  assert.equal(frozen.application.status, 'ipa_approved');
  assert.deepEqual(frozen.records.map((r: any) => r.kind).sort(), [
    'certificate',
    'salary_terms',
  ]);
  assert.equal(
    frozen.records.find((r: any) => r.kind === 'salary_terms').amountCents,
    160000
  );
  await assert.rejects(
    coreCommand(admin, 'record.save', {
      id: terms.id,
      version: terms.version,
      amountCents: 120000,
    }),
    /A reason is required/
  );
  await coreCommand(admin, 'record.save', {
    id: terms.id,
    version: terms.version,
    amountCents: 120000,
    changeReason: 'MOM approved revised salary declaration',
  });
  // The declared version stays frozen after the record is corrected.
  const [kept] = await snapshots(draft.id);
  assert.equal(
    JSON.parse(kept.snapshotJson).records.find(
      (r: any) => r.kind === 'salary_terms'
    ).amountCents,
    160000
  );
  await assert.rejects(
    coreCommand(admin, 'application.save', {
      id: draft.id,
      version: draft.version,
      ipaExpiry: '2027-06-01',
    }),
    /Use IPA extension/
  );
  // IPA-first imports with an expiry still work and freeze the dossier.
  const imported = await coreCommand(admin, 'application.save', {
    personId: worker.id,
    employerName: 'Lifecycle Co',
    origin: 'ipa',
    status: 'ipa_approved',
    ipaExpiry: '2027-03-01',
  });
  const importSnapshot = JSON.parse(imported.snapshotJson);
  assert.equal(importSnapshot.source, 'ipa_import_review');
  assert.ok(importSnapshot.records.some((r: any) => r.kind === 'certificate'));
  // A later supplement is a separate record and cannot rewrite the earlier snapshot.
  const [beforeSupplement] = await snapshots(imported.id);
  const laterTerms = await coreCommand(admin, 'record.save', {
    personId: worker.id,
    applicationId: imported.id,
    kind: 'salary_terms',
    title: 'IPA salary',
    amountCents: 150000,
  });
  const [declared] = await snapshots(imported.id);
  const after = (await getWorkspace(admin)).applications.find(
    (a) => a.id === imported.id
  )!;
  assert.equal(declared.snapshotJson, beforeSupplement.snapshotJson);
  assert.equal(after.snapshotJson, imported.snapshotJson);
  assert.ok(
    !JSON.parse(after.snapshotJson!).records.some(
      (r: any) => r.id === laterTerms.id
    )
  );
});

test('concurrent first salary declarations cannot overwrite the frozen version', async () => {
  const imported = await coreCommand(admin, 'application.save', {
    personId: worker.id,
    employerName: 'Lifecycle Co',
    origin: 'ipa',
    status: 'ipa_approved',
    ipaExpiry: '2027-04-01',
  });
  const declare = (amountCents: number) =>
    coreCommand(admin, 'record.save', {
      personId: worker.id,
      applicationId: imported.id,
      kind: 'salary_terms',
      title: 'IPA salary ' + amountCents,
      amountCents,
    });
  const results = await Promise.allSettled([declare(150000), declare(155000)]);
  // Both read the same frozen copy; the loser must not overwrite the winner.
  const won = results.filter(
    (r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled'
  );
  assert.equal(won.length, 1);
  assert.match(
    String((results.find((r) => r.status === 'rejected') as any).reason),
    /Record changed/
  );
  const [row] = await snapshots(imported.id);
  const after = (await getWorkspace(admin)).applications.find(
    (a) => a.id === imported.id
  )!;
  assert.equal(row.snapshotJson, imported.snapshotJson);
  assert.equal(after.snapshotJson, imported.snapshotJson);
  const terms = (await getWorkspace(admin)).records.filter(
    (r: any) => r.applicationId === imported.id && r.kind === 'salary_terms'
  );
  assert.equal(terms.length, 1);
  assert.equal(terms[0].amountCents, won[0].value.amountCents);
  const audits = (await getWorkspace(admin)).auditLogs.filter(
    (entry: any) =>
      entry.entityId === terms[0].id && entry.action === 'record.save'
  );
  assert.equal(audits.length, 1);
  assert.equal(audits[0].actorUserId, admin.userId);
  assert.ok(audits[0].recordedAt > 0);
});

test('legacy approved application without a snapshot is not backfilled by later salary records', async () => {
  const application = await coreCommand(admin, 'application.save', {
    personId: worker.id,
    employerName: 'Synthetic',
    origin: 'ipa',
    status: 'ipa_approved',
    ipaExpiry: '2027-07-01',
  });
  await db()
    .update(hrApplication)
    .set({ snapshotJson: null })
    .where(eq(hrApplication.id, application.id));
  await db()
    .delete(hrApplicationSnapshot)
    .where(eq(hrApplicationSnapshot.applicationId, application.id));
  await coreCommand(admin, 'record.save', {
    personId: worker.id,
    applicationId: application.id,
    kind: 'salary_terms',
    title: 'Later supplement',
    amountCents: 100000,
  });
  const current = (await getWorkspace(admin)).applications.find(
    (item) => item.id === application.id
  )!;
  assert.equal(current.snapshotJson, null);
  assert.equal((await snapshots(application.id)).length, 0);
});

test('a renewal supersedes the expired record once; reminders follow the renewal', async () => {
  const policyA = await coreCommand(admin, 'record.save', {
    personId: worker.id,
    kind: 'insurance',
    title: 'Medical insurance 2025',
    endOn: '2026-06-30',
  });
  const pcp = await coreCommand(admin, 'record.save', {
    personId: worker.id,
    kind: 'pcp',
    title: 'PCP',
    endOn: '2026-01-01',
  });
  await assert.rejects(
    coreCommand(admin, 'record.save', {
      personId: worker.id,
      kind: 'pcp',
      title: 'Wrong kind',
      endOn: '2028-01-01',
      detailsJson: { supersedesRecordId: policyA.id },
    }),
    /same person and kind/
  );
  await assert.rejects(
    coreCommand(outsider, 'record.save', {
      personId: (
        await coreCommand(outsider, 'person.save', { fullName: 'Other' })
      ).id,
      kind: 'insurance',
      title: 'Cross-company',
      detailsJson: { supersedesRecordId: policyA.id },
    }),
    /not found in this company/
  );
  const policyB = await coreCommand(admin, 'record.save', {
    personId: worker.id,
    kind: 'insurance',
    title: 'Medical insurance 2026',
    endOn: '2027-06-30',
    detailsJson: { supersedesRecordId: policyA.id },
  });
  await assert.rejects(
    coreCommand(admin, 'record.save', {
      personId: worker.id,
      kind: 'insurance',
      title: 'Duplicate renewal',
      endOn: '2027-07-30',
      detailsJson: { supersedesRecordId: policyA.id },
    }),
    /already been renewed/
  );
  const w = await getWorkspace(admin);
  const ids = collectDeadlines(w.people, w.applications, w.records, w.documents)
    .filter((d) => d.personId === worker.id)
    .map((d) => d.id);
  assert.ok(ids.includes('record:' + policyB.id));
  assert.ok(!ids.includes('record:' + policyA.id));
  assert.ok(ids.includes('record:' + pcp.id));
});

test('renewals cannot form a cycle that hides all expiry reminders', async () => {
  const first = await coreCommand(admin, 'record.save', {
    personId: worker.id,
    kind: 'insurance',
    title: 'Cycle first',
    endOn: '2030-01-01',
  });
  const second = await coreCommand(admin, 'record.save', {
    personId: worker.id,
    kind: 'insurance',
    title: 'Cycle second',
    endOn: '2031-01-01',
    detailsJson: { supersedesRecordId: first.id },
  });
  const third = await coreCommand(admin, 'record.save', {
    personId: worker.id,
    kind: 'insurance',
    title: 'Cycle third',
    endOn: '2032-01-01',
    detailsJson: { supersedesRecordId: second.id },
  });
  await assert.rejects(
    coreCommand(admin, 'record.save', {
      id: first.id,
      version: first.version,
      personId: worker.id,
      kind: 'insurance',
      title: 'Cycle first',
      endOn: '2030-01-01',
      detailsJson: { supersedesRecordId: third.id },
    }),
    /cycle/i
  );
  const w = await getWorkspace(admin);
  const original = w.records.find((r: any) => r.id === first.id)!;
  assert.equal(JSON.parse(original.detailsJson).supersedesRecordId, undefined);
  const ids = collectDeadlines(
    w.people,
    w.applications,
    w.records,
    w.documents
  ).map((d) => d.id);
  assert.ok(ids.includes('record:' + third.id));
});

test('new lifecycle errors are translated in every catalog', () => {
  for (const message of [
    'Application dates cannot be in the future',
    'Application dates must follow submission, issuance and card receipt order',
    'Issue and card receipt dates must match the application stage',
    'An issued Work Permit requires its expiry date',
    'Work Permit expiry must be after the issue date',
    'An approved IPA requires its expiry date',
    'Renewal must replace a record of the same person and kind',
    'Renewal records cannot form a cycle.',
    'The advance disbursement date is missing; review the record before refunding.',
    'Refund date cannot be before the advance disbursement date.',
    'Disbursement date cannot be before the advance date.',
    'The advance must be approved by an independent reviewer.',
    'Advance payment records do not match the disbursed amount. Review the cash history.',
    'Reversal date cannot be before the original payment date.',
    'Advance cash evidence requires a newer client.',
    'This account requires a different recovery process. Contact support.',
    'Leave time segments are incomplete or inconsistent. Contact HR to review the request.',
    'Approved leave has inconsistent segments. Resolve the leave record before calculating the schedule.',
    'Unsupported advance cash representation.',
    'This record has already been renewed. Refresh and renew the latest record.',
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
      if (locale !== 'en') assert.notEqual(text, message);
    }
});
