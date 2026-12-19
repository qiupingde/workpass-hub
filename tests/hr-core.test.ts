import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-core-'));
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
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrMembership, hrTimeline, hrDocument, hrApplicationSnapshot } =
  await import('../src/config/db/hr-core-schema');
const {
  createCompany,
  getContext,
  coreCommand,
  getWorkspace,
  requirePerson,
  validateAssignment,
} = await import('../src/modules/hr/core');
for (const id of [
  'owner',
  'other',
  'hr',
  'foreman',
  'caseworker',
  'finance',
  'outsider',
])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const company = await createCompany('owner', { name: 'Company A' });
const companyB = await createCompany('other', { name: 'Company B' });
const admin = await getContext('owner', company.id);
const other = await getContext('other', companyB.id);
for (const role of ['hr', 'foreman', 'caseworker', 'finance'])
  await coreCommand(admin, 'member.save', {
    email: `${role}@example.test`,
    role,
    active: true,
  });
const hr = await getContext('hr', company.id),
  foreman = await getContext('foreman', company.id),
  caseworker = await getContext('caseworker', company.id),
  finance = await getContext('finance', company.id);
const person = await coreCommand(admin, 'person.save', {
  fullName: 'Demo Worker',
  passportNumber: 'TEST-P123',
  fin: 'TEST-G123',
  origin: 'passport',
  detailsJson: { fatherName: 'Demo parent' },
});
const second = await coreCommand(admin, 'person.save', {
  fullName: 'Unassigned Worker',
});
const foreign = await coreCommand(other, 'person.save', {
  fullName: 'Other company worker',
});
after(() => cleanupHrTest(dir, db()));

test('explicit company membership; a company administrator cannot access another tenant', async () => {
  await assert.rejects(getContext('owner', companyB.id), /access denied/);
  await assert.rejects(getContext('outsider', company.id), /access denied/);
  await assert.rejects(requirePerson(admin, foreign.id), /not found/);
  await assert.rejects(
    coreCommand(admin, 'application.save', {
      personId: foreign.id,
      employerName: 'A',
    }),
    /not found/
  );
  assert.deepEqual(
    (await getWorkspace(admin)).people.map((p) => p.id).sort(),
    [person.id, second.id].sort()
  );
});
test('foreman reads only assigned minimal personnel and cannot grant roles or read payroll', async () => {
  const site = await coreCommand(admin, 'site.save', {
    name: 'Site One',
    foremanUserId: 'foreman',
  });
  await coreCommand(admin, 'assignment.save', {
    personId: person.id,
    siteId: site.id,
    startOn: '2026-10-01',
    endOn: '2099-12-31',
  });
  const workspace = await getWorkspace(foreman);
  assert.equal(workspace.people.length, 1);
  assert.equal(workspace.people[0].id, person.id);
  assert.equal(workspace.people[0].passportNumber, null);
  assert.equal(workspace.people[0].fin, null);
  assert.equal(workspace.people[0].detailsJson, '{}');
  assert.deepEqual(workspace.documents, []);
  assert.deepEqual(workspace.applications, []);
  assert.deepEqual(workspace.timeline, []);
  await assert.rejects(
    coreCommand(foreman, 'member.save', {
      email: 'foreman@example.test',
      role: 'admin',
    }),
    /Permission denied/
  );
  await assert.rejects(
    coreCommand(hr, 'member.save', { email: 'hr@example.test', role: 'admin' }),
    /Permission denied/
  );
  // Out-of-scope and missing people are indistinguishable to a foreman.
  await assert.rejects(requirePerson(foreman, second.id), {
    message: 'Record not found in this company',
    status: 404,
  });
  await assert.rejects(requirePerson(foreman, 'missing-person-id'), {
    message: 'Record not found in this company',
    status: 404,
  });
  await assert.rejects(
    validateAssignment(foreman, person.id, site.id, '2026-09-30'),
    /not found/
  );
  assert.ok(
    await validateAssignment(foreman, person.id, site.id, '2026-10-14')
  );
});
test('foreman personnel scope ends with the dated assignment on web and API reads', async () => {
  const site = await coreCommand(admin, 'site.save', {
    name: 'Former Site',
    foremanUserId: 'foreman',
  });
  const former = await coreCommand(admin, 'person.save', {
    fullName: 'Former Crew Worker',
  });
  await coreCommand(admin, 'assignment.save', {
    personId: former.id,
    siteId: site.id,
    startOn: '2026-01-01',
    endOn: '2026-06-30',
  });
  await assert.rejects(requirePerson(foreman, former.id), {
    message: 'Record not found in this company',
    status: 404,
  });
  assert.ok(
    !(await getWorkspace(foreman)).people.some((p) => p.id === former.id),
    'Former crew is no longer listed on the web workspace'
  );
  // Dated operations for the period still covered by the assignment remain possible.
  assert.equal(
    (await requirePerson(foreman, former.id, { on: '2026-03-15' })).id,
    former.id
  );
  assert.ok(
    await validateAssignment(foreman, former.id, site.id, '2026-03-15')
  );
});
test('last active administrator is protected, including concurrent demotions', async () => {
  let members = (await getWorkspace(admin)).members;
  const owner = members.find((m) => m.userId === 'owner')!;
  await assert.rejects(
    coreCommand(admin, 'member.save', {
      id: owner.id,
      version: owner.version,
      email: 'owner@example.test',
      role: 'hr',
    }),
    /At least one/
  );
  await coreCommand(admin, 'member.save', {
    email: 'outsider@example.test',
    role: 'admin',
  });
  members = (await getWorkspace(admin)).members;
  const a = members.find((m) => m.userId === 'owner')!,
    b = members.find((m) => m.userId === 'outsider')!;
  const results = await Promise.allSettled([
    coreCommand(admin, 'member.save', {
      id: a.id,
      version: a.version,
      email: 'owner@example.test',
      role: 'hr',
    }),
    coreCommand(admin, 'member.save', {
      id: b.id,
      version: b.version,
      email: 'outsider@example.test',
      role: 'hr',
    }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const remaining = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.companyId, company.id));
  assert.equal(
    remaining.filter((m: any) => m.role === 'admin' && m.active).length,
    1
  );
  // Restore owner via the remaining administrator so the following tests remain independent.
  const surviving = remaining.find((m: any) => m.role === 'admin' && m.active)!;
  const currentOwner = remaining.find((m: any) => m.userId === 'owner')!;
  if (currentOwner.role !== 'admin')
    await coreCommand(
      await getContext(surviving.userId, company.id),
      'member.save',
      {
        id: currentOwner.id,
        version: currentOwner.version,
        email: 'owner@example.test',
        role: 'admin',
      }
    );
  // A new request must resolve current membership authority after demotion and
  // restoration; the pre-demotion context intentionally remains invalid.
  Object.assign(admin, await getContext('owner', company.id));
});
test('submitted application preserves a snapshot and status cannot be edited through generic save', async () => {
  const app = await coreCommand(caseworker, 'application.save', {
    personId: person.id,
    type: 'new',
    origin: 'passport',
    employerName: 'Company A',
  });
  await coreCommand(admin, 'record.save', {
    personId: person.id,
    kind: 'medical',
    title: 'Private health record',
    detailsJson: { private: 'hidden' },
  });
  const submitted = await coreCommand(caseworker, 'application.transition', {
    id: app.id,
    version: app.version,
    status: 'submitted',
    occurredOn: '2026-10-14',
  });
  const snapshot = JSON.parse(submitted.snapshotJson);
  assert.equal(snapshot.person.fullName, 'Demo Worker');
  assert.equal(
    snapshot.records.some((r: any) => r.kind === 'medical'),
    false
  );
  const current = (await getWorkspace(admin)).people.find(
    (p) => p.id === person.id
  )!;
  await coreCommand(admin, 'person.save', {
    id: person.id,
    version: current.version,
    fullName: 'Changed Name',
  });
  const after = (await getWorkspace(caseworker)).applications.find(
    (a) => a.id === app.id
  )!;
  assert.equal(JSON.parse(after.snapshotJson!).person.fullName, 'Demo Worker');
  assert.equal(
    (
      await db()
        .select()
        .from(hrApplicationSnapshot)
        .where(eq(hrApplicationSnapshot.applicationId, app.id))
    ).length,
    1
  );
  await assert.rejects(
    coreCommand(caseworker, 'application.save', {
      id: app.id,
      version: after.version,
      status: 'issued',
    }),
    /transition action/
  );
  await assert.rejects(
    coreCommand(caseworker, 'application.transition', {
      id: app.id,
      version: after.version,
      status: 'card_received',
    }),
    /not allowed/
  );
});
test('optimistic concurrent edits commit once and timeline is in the same atomic batch', async () => {
  const current = (await getWorkspace(admin)).people.find(
    (p) => p.id === person.id
  )!;
  const before = await db()
    .select()
    .from(hrTimeline)
    .where(eq(hrTimeline.personId, person.id));
  const results = await Promise.allSettled([
    coreCommand(admin, 'person.save', {
      id: person.id,
      version: current.version,
      fullName: 'Change A',
    }),
    coreCommand(admin, 'person.save', {
      id: person.id,
      version: current.version,
      fullName: 'Change B',
    }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const after = await db()
    .select()
    .from(hrTimeline)
    .where(eq(hrTimeline.personId, person.id));
  assert.equal(after.length, before.length + 1);
  assert.ok(after.every((e: any) => e.personId === person.id));
});
test('documents and medical histories are role-filtered; storage keys never enter workspace DTOs', async () => {
  const t = Date.now();
  for (const kind of ['passport', 'medical', 'payroll', 'payment_receipt'])
    await db()
      .insert(hrDocument)
      .values({
        id: `d-${kind}`,
        companyId: company.id,
        personId: person.id,
        kind,
        filename: `${kind}.pdf`,
        mime: 'application/pdf',
        size: 12,
        sha256: kind,
        storageKey: `private-${kind}`,
        version: 1,
        createdBy: 'owner',
        createdAt: t,
        updatedAt: t,
      });
  const workspace = await getWorkspace(caseworker);
  assert.deepEqual(
    workspace.documents.map((d) => d.kind),
    ['passport']
  );
  assert.ok(!('storageKey' in workspace.documents[0]));
  assert.ok(workspace.records.every((r) => r.kind !== 'medical'));
  assert.ok(workspace.timeline.every((t) => t.sensitivity !== 'medical'));
  const finances = await getWorkspace(finance);
  assert.equal(
    finances.people.find((p) => p.id === person.id)?.passportNumber,
    null
  );
  assert.deepEqual(
    finances.documents.map((d) => d.kind),
    ['payment_receipt']
  );
});
test('IPA extensions and permit renewal issuance produce distinct dated events', async () => {
  let app = await coreCommand(caseworker, 'application.save', {
    personId: person.id,
    type: 'renewal',
    origin: 'ipa',
    status: 'ipa_approved',
    employerName: 'A',
    ipaExpiry: '2026-11-01',
  });
  app = await coreCommand(caseworker, 'application.extendIpa', {
    id: app.id,
    version: app.version,
    ipaExpiry: '2026-12-01',
    reference: 'TEST-EXT',
    reason: 'Official extension received',
    occurredOn: '2026-10-14',
  });
  app = await coreCommand(caseworker, 'application.transition', {
    id: app.id,
    version: app.version,
    status: 'issued',
    occurredOn: '2026-10-15',
    permitExpiry: '2028-10-14',
  });
  await assert.rejects(
    coreCommand(caseworker, 'application.extendIpa', {
      id: app.id,
      version: app.version,
      ipaExpiry: '2027-01-01',
      reference: 'bad',
      reason: 'Invalid after issue',
    }),
    /before permit issuance/
  );
  const events = (await getWorkspace(caseworker)).timeline.filter(
    (e) => e.sourceId === app.id
  );
  assert.ok(
    events.some(
      (e) => e.eventType === 'ipa_extended' && e.occurredOn === '2026-10-14'
    )
  );
  assert.ok(
    events.some(
      (e) => e.eventType === 'wp_renewed' && e.occurredOn === '2026-10-15'
    )
  );
});

test('closing an assignment preserves recorded responsibilities, including a concurrent time entry', async () => {
  const { operationsCommand } = await import('../src/modules/hr/operations');
  const worker = await coreCommand(admin, 'person.save', {
    fullName: 'Assignment history worker',
  });
  const site = await coreCommand(admin, 'site.save', {
    name: 'History Site',
    foremanUserId: 'foreman',
  });
  const assignment = await coreCommand(admin, 'assignment.save', {
    personId: worker.id,
    siteId: site.id,
    startOn: '2026-10-01',
  });
  await operationsCommand(foreman, 'time.save', {
    personId: worker.id,
    siteId: site.id,
    date: '2026-10-14',
    normalMinutes: 480,
    otMinutes: 0,
  });
  await assert.rejects(
    coreCommand(admin, 'assignment.save', {
      id: assignment.id,
      version: assignment.version,
      endOn: '2026-10-13',
    }),
    /already recorded work/
  );
  await assert.rejects(
    coreCommand(admin, 'assignment.save', {
      id: assignment.id,
      version: assignment.version,
      foremanUserId: 'hr',
    }),
    /cannot be reassigned/
  );
  const outcomes = await Promise.allSettled([
    operationsCommand(foreman, 'time.save', {
      personId: worker.id,
      siteId: site.id,
      date: '2026-10-20',
      normalMinutes: 480,
      otMinutes: 0,
    }),
    coreCommand(admin, 'assignment.save', {
      id: assignment.id,
      version: assignment.version,
      endOn: '2026-10-19',
    }),
  ]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  const current = (await getWorkspace(admin)).assignments.find(
    (a) => a.id === assignment.id
  )!;
  const { getOperations } = await import('../src/modules/hr/operations');
  const entries = (await getOperations(admin)).timesheets.filter(
    (t: any) => t.personId === worker.id
  );
  assert.ok(
    entries.every((t: any) => !current.endOn || t.date <= current.endOn)
  );
});

test('dedicated audit rows reconstruct edits, identify actors and respect sensitive scopes', async () => {
  const p = await coreCommand(admin, 'person.save', {
    fullName: 'Audit Before',
    passportNumber: 'AUDIT-123',
  });
  const edited = await coreCommand(admin, 'person.save', {
    id: p.id,
    version: p.version,
    fullName: 'Audit After',
    changeReason: 'Corrected spelling from passport',
  });
  const logs = (await getWorkspace(admin)).auditLogs.filter(
    (l) => l.entityType === 'person' && l.entityId === p.id
  );
  assert.equal(logs.length, 2);
  const change = logs.find((l) => l.beforeJson !== null)!;
  assert.equal(change.actorUserId, 'owner');
  assert.equal(change.actorName, 'owner');
  assert.ok(change.recordedAt > 0);
  assert.equal(change.reason, 'Corrected spelling from passport');
  assert.equal(JSON.parse(change.beforeJson!).fullName, 'Audit Before');
  assert.equal(JSON.parse(change.afterJson!).fullName, 'Audit After');
  assert.equal(JSON.parse(change.afterJson!).version, edited.version);
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      id: p.id,
      version: p.version,
      fullName: 'Lost update',
    }),
    /Record changed/
  );
  assert.equal(
    (await getWorkspace(admin)).auditLogs.filter((l) => l.entityId === p.id)
      .length,
    2
  );
  assert.ok(
    (await getWorkspace(caseworker)).auditLogs.some((l) => l.entityId === p.id)
  );
  assert.ok(
    (await getWorkspace(caseworker)).auditLogs.every(
      (l) =>
        l.sensitivity !== 'admin' &&
        l.sensitivity !== 'medical' &&
        l.sensitivity !== 'finance'
    )
  );
  assert.ok(
    (await getWorkspace(finance)).auditLogs.every(
      (l) => l.sensitivity !== 'person'
    )
  );
  assert.deepEqual((await getWorkspace(foreman)).auditLogs, []);
  assert.ok(
    (await getWorkspace(other)).auditLogs.every(
      (l) => l.companyId !== company.id
    )
  );
  await assert.rejects(
    coreCommand(admin, 'audit.save', { id: change.id, afterJson: '{}' }),
    /Unknown/
  );
});

test('HR and caseworkers can maintain application salary terms without payroll privileges', async () => {
  const app = await coreCommand(hr, 'application.save', {
    personId: person.id,
    employerName: 'A',
    origin: 'ipa',
    status: 'ipa_approved',
    ipaExpiry: '2026-12-31',
  });
  await assert.rejects(
    coreCommand(caseworker, 'record.save', {
      personId: person.id,
      kind: 'salary_terms',
      title: 'Declared salary',
    }),
    /require an application/
  );
  const terms = await coreCommand(caseworker, 'record.save', {
    personId: person.id,
    applicationId: app.id,
    kind: 'salary_terms',
    title: 'Declared salary',
    amountCents: 180000,
    detailsJson: { fixedAllowanceCents: 5000 },
  });
  assert.equal(terms.kind, 'salary_terms');
  assert.ok((await getWorkspace(hr)).records.some((r) => r.id === terms.id));
  const audit = (await getWorkspace(caseworker)).auditLogs.find(
    (l) => l.entityId === terms.id
  )!;
  assert.equal(audit.sensitivity, 'application');
  await assert.rejects(
    coreCommand(caseworker, 'record.save', {
      personId: person.id,
      applicationId: app.id,
      kind: 'salary_change',
      title: 'Payroll salary',
    }),
    /Permission denied/
  );
});

test('company-defined categories allow many per worker and retain archived assignment history', async () => {
  const worker = await coreCommand(caseworker, 'person.save', {
    fullName: 'Tagged worker',
  });
  const skill = await coreCommand(hr, 'tag.save', {
    name: 'Steel fixing',
    color: '#125F65',
  });
  let crew = await coreCommand(caseworker, 'tag.save', {
    name: 'Crew A',
    description: 'Custom working group',
  });
  const assigned = await coreCommand(caseworker, 'person.tags.save', {
    personId: worker.id,
    version: worker.version,
    tagIds: [skill.id, crew.id],
    changeReason: 'Initial grouping',
  });
  let workspace = await getWorkspace(caseworker);
  assert.deepEqual(
    workspace.personTags
      .filter((l) => l.personId === worker.id)
      .map((l) => l.tagId)
      .sort(),
    [skill.id, crew.id].sort()
  );
  assert.equal(assigned.version, worker.version + 1);
  const audit = workspace.auditLogs.find(
    (a) => a.entityId === worker.id && a.action === 'person.tags.save'
  )!;
  assert.deepEqual(JSON.parse(audit.beforeJson!).tags, []);
  assert.equal(JSON.parse(audit.afterJson!).tags.length, 2);
  assert.equal(audit.reason, 'Initial grouping');
  crew = await coreCommand(hr, 'tag.save', {
    id: crew.id,
    version: crew.version,
    archived: true,
    changeReason: 'Crew no longer used',
  });
  workspace = await getWorkspace(caseworker);
  assert.ok(
    workspace.personTags.some(
      (l) => l.personId === worker.id && l.tagId === crew.id
    )
  );
  const another = await coreCommand(hr, 'person.save', {
    fullName: 'New category worker',
  });
  await assert.rejects(
    coreCommand(hr, 'person.tags.save', {
      personId: another.id,
      version: another.version,
      tagIds: [crew.id],
    }),
    /Archived categories/
  );
  const removed = await coreCommand(caseworker, 'person.tags.save', {
    personId: worker.id,
    version: assigned.version,
    tagIds: [skill.id],
    changeReason: 'Remove old crew',
  });
  assert.equal(
    (await getWorkspace(caseworker)).personTags.filter(
      (l) => l.personId === worker.id
    ).length,
    1
  );
  const { hrPersonTag } = await import('../src/config/db/hr-core-schema');
  const links = await db()
    .select()
    .from(hrPersonTag)
    .where(eq(hrPersonTag.personId, worker.id));
  assert.equal(links.length, 2);
  assert.ok(links.some((l: any) => l.tagId === crew.id && !l.active));
  crew = await coreCommand(hr, 'tag.save', {
    id: crew.id,
    version: crew.version,
    archived: false,
  });
  await coreCommand(caseworker, 'person.tags.save', {
    personId: worker.id,
    version: removed.version,
    tagIds: [skill.id, crew.id],
  });
  assert.equal(
    (
      await db()
        .select()
        .from(hrPersonTag)
        .where(eq(hrPersonTag.personId, worker.id))
    ).length,
    2
  );
});

test('category mutations enforce company, role and optimistic concurrency boundaries', async () => {
  const worker = await coreCommand(hr, 'person.save', {
    fullName: 'Category concurrency worker',
  });
  const tag = await coreCommand(hr, 'tag.save', { name: 'Concurrent test' });
  const foreignTag = await coreCommand(other, 'tag.save', {
    name: 'Other company category',
  });
  await assert.rejects(
    coreCommand(hr, 'person.tags.save', {
      personId: worker.id,
      version: worker.version,
      tagIds: [foreignTag.id],
    }),
    /not found/
  );
  await assert.rejects(
    coreCommand(hr, 'tag.save', {
      id: foreignTag.id,
      version: foreignTag.version,
      name: 'Hijack',
    }),
    /not found/
  );
  await assert.rejects(
    coreCommand(finance, 'tag.save', { name: 'Not permitted' }),
    /Permission denied/
  );
  await assert.rejects(
    coreCommand(foreman, 'person.tags.save', {
      personId: worker.id,
      version: worker.version,
      tagIds: [tag.id],
    }),
    /Permission denied/
  );
  assert.deepEqual((await getWorkspace(foreman)).tags, []);
  assert.ok((await getWorkspace(finance)).tags.some((t) => t.id === tag.id));
  const outcomes = await Promise.allSettled([
    coreCommand(hr, 'person.tags.save', {
      personId: worker.id,
      version: worker.version,
      tagIds: [tag.id],
    }),
    coreCommand(hr, 'person.tags.save', {
      personId: worker.id,
      version: worker.version,
      tagIds: [],
    }),
  ]);
  assert.equal(outcomes.filter((o) => o.status === 'fulfilled').length, 1);
  assert.equal(
    (await getWorkspace(hr)).auditLogs.filter(
      (a) => a.entityId === worker.id && a.action === 'person.tags.save'
    ).length,
    1
  );
});

test('application stage dates must follow the reached stage and each other', async () => {
  const draft = await coreCommand(hr, 'application.save', {
    personId: person.id,
    employerName: 'Stage Date Employer',
  });
  await assert.rejects(
    coreCommand(hr, 'application.save', {
      id: draft.id,
      version: draft.version,
      issuedOn: '2026-05-01',
      permitExpiry: '2026-04-01',
    }),
    /must match the application stage/
  );
  await assert.rejects(
    coreCommand(hr, 'application.save', {
      id: draft.id,
      version: draft.version,
      cardReceivedOn: '2026-05-01',
    }),
    /must match the application stage/
  );
  let app = await coreCommand(hr, 'application.transition', {
    id: draft.id,
    version: draft.version,
    status: 'submitted',
    occurredOn: '2026-03-01',
  });
  app = await coreCommand(hr, 'application.transition', {
    id: app.id,
    version: app.version,
    status: 'ipa_approved',
    ipaExpiry: '2026-06-01',
  });
  app = await coreCommand(hr, 'application.transition', {
    id: app.id,
    version: app.version,
    status: 'issued',
    occurredOn: '2026-04-01',
    permitExpiry: '2028-03-31',
  });
  await assert.rejects(
    coreCommand(hr, 'application.save', {
      id: app.id,
      version: app.version,
      permitExpiry: '2026-03-31',
    }),
    /expiry must be after the issue date/
  );
  await assert.rejects(
    coreCommand(hr, 'application.save', {
      id: app.id,
      version: app.version,
      issuedOn: '2026-02-01',
    }),
    /must follow submission, issuance and card receipt order/
  );
  const corrected = await coreCommand(hr, 'application.save', {
    id: app.id,
    version: app.version,
    issuedOn: '2026-04-02',
    permitExpiry: '2028-04-01',
  });
  assert.equal(corrected.permitExpiry, '2028-04-01');
});

test('an ended employment requires its end date and history uses that date', async () => {
  await assert.rejects(
    coreCommand(hr, 'employment.save', {
      personId: person.id,
      employerName: 'Previous Employer',
      startOn: '2024-01-01',
      status: 'ended',
    }),
    /requires its end date/
  );
  const ended = await coreCommand(hr, 'employment.save', {
    personId: person.id,
    employerName: 'Previous Employer',
    startOn: '2024-01-01',
    endOn: '2025-12-31',
    status: 'ended',
  });
  const [event] = await db()
    .select()
    .from(hrTimeline)
    .where(eq(hrTimeline.sourceId, ended.id));
  assert.equal(event.eventType, 'employment_ended');
  assert.equal(event.occurredOn, '2025-12-31');
});

test('salary terms details are bounded on the server like onboarding', async () => {
  const app = await coreCommand(hr, 'application.save', {
    personId: person.id,
    employerName: 'Terms Employer',
    origin: 'ipa',
    status: 'ipa_approved',
    ipaExpiry: '2026-12-31',
  });
  const base = {
    personId: person.id,
    applicationId: app.id,
    kind: 'salary_terms',
    title: 'Declared salary',
  };
  for (const detailsJson of [
    { weeklyHours: 500 },
    { weeklyHours: -10 },
    { weeklyHours: 'abc' },
    { workingDays: 9 },
    { workingDays: 2.7 },
    { otRateCents: 12.5 },
    { housingProvided: 'maybe' },
  ])
    await assert.rejects(
      coreCommand(hr, 'record.save', { ...base, detailsJson }),
      /Invalid salary terms/,
      JSON.stringify(detailsJson)
    );
  // Malformed JSON is a validation error, not an uncaught SyntaxError.
  await assert.rejects(
    coreCommand(hr, 'record.save', { ...base, detailsJson: '{bad' }),
    (e: any) => e.name === 'ZodError'
  );
  const ok = await coreCommand(hr, 'record.save', {
    ...base,
    detailsJson: {
      weeklyHours: 44,
      workingDays: 6,
      housingProvided: 'yes',
      onboardingDraftId: 'kept-unknown-key',
    },
  });
  assert.equal(
    JSON.parse(ok.detailsJson).onboardingDraftId,
    'kept-unknown-key'
  );
  // Other record kinds keep free-form details.
  await coreCommand(hr, 'record.save', {
    personId: person.id,
    kind: 'certificate',
    title: 'Cert',
    detailsJson: { weeklyHours: 500 },
  });
});

test('new date-consistency errors are localized in every catalog', async () => {
  const { localizeHrError } =
    await import('../src/server/hr/error-localization');
  const { hrDictionary, hrTextKey } =
    await import('../src/server/hr/localized-text');
  for (const message of [
    'An ended employment requires its end date',
    'This stage date can only be recorded after the application reaches that stage.',
    'Issue date cannot precede the submission date',
    'Card receipt cannot precede the issue date',
    'Permit expiry must be after the issue date',
    'IPA expiry cannot precede the submission date',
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
