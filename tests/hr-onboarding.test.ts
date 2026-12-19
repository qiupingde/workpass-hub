import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-onboarding-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-test-only-not-a-production-secret',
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
// Load UI code before starting the local D1 bridge: first-time compilation can
// otherwise leave its connection idle until workerd resets it mid-test.
const { createPersonnelForms } =
  await import('../src/blocks/hr/workspace/PersonnelForms');
const useD1 = process.env.HR_ONBOARDING_D1 === '1';
const dispose = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user, session } = await import('../src/config/db/schema');
const {
  hrPerson,
  hrApplication,
  hrApplicationSnapshot,
  hrDocument,
  hrRecord,
  hrTask,
  hrAuditLog,
  hrMembership,
  hrEmployeeLogin,
} = await import('../src/config/db/hr-core-schema');
const { hrOnboardingDraft } =
  await import('../src/config/db/hr-onboarding-schema');
const { hrOnboardingFile } =
  await import('../src/config/db/hr-onboarding-file-schema');
const { createCompany, getContext, coreCommand, getWorkspace } =
  await import('../src/modules/hr/core');
const { issueEmployeeLogin } =
  await import('../src/modules/hr/core/employee-login');
const { readPersonnelCodeSnapshot } =
  await import('../src/modules/hr/core/personnel-code-snapshot');
const { onboardingCommand, getOnboardingDrafts } =
  await import('../src/modules/hr/onboarding');
const {
  writePrivateFile: writeSyntheticSource,
  deletePrivateFile: deleteSyntheticSource,
} = await import('../src/server/hr/private-files');
const syntheticSourceKeys: string[] = [];
async function syntheticPdfSource() {
  const storageKey = randomUUID(),
    bytes = new TextEncoder().encode(
      '%PDF-1.7\nSynthetic reviewed original\n%%EOF'
    );
  await writeSyntheticSource(storageKey, bytes);
  syntheticSourceKeys.push(storageKey);
  return {
    storageKey,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
for (const id of ['owner', 'other', 'finance', 'foreman', 'caseworker', 'hr'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const company = await createCompany('owner', { name: 'Onboarding Company' });
const otherCompany = await createCompany('other', { name: 'Other Company' });
const admin = await getContext('owner', company.id);
const other = await getContext('other', otherCompany.id);
for (const role of ['finance', 'foreman', 'caseworker', 'hr'])
  await coreCommand(admin, 'member.save', {
    email: `${role}@example.test`,
    role,
  });
const finance = await getContext('finance', company.id);
const foreman = await getContext('foreman', company.id);
const caseworker = await getContext('caseworker', company.id);
const hr = await getContext('hr', company.id);
after(async () => {
  for (const key of syntheticSourceKeys) await deleteSyntheticSource(key);
  await dispose?.();
  await cleanupHrTest(directory, useD1 ? undefined : db());
});

const ready = (passportNumber: string) => ({
  person: {
    fullName: 'Fictional Worker',
    passportNumber,
    nationality: 'IND',
    gender: 'M',
    dob: '1990-02-03',
    passportExpiry: '2030-04-05',
  },
  application: { employerName: 'Onboarding Company', employerUen: 'TEST-UEN' },
  source: { kind: 'manual' },
  checklist: [
    {
      key: 'education',
      title: 'Education review',
      status: 'deferred',
      notes: 'Awaiting school document',
    },
    {
      key: 'sourceDocument',
      title: 'Archive original',
      status: 'deferred',
      notes: 'Worker will provide original photo later',
    },
  ],
  review: {
    identityConfirmed: true,
    applicationConfirmed: true,
    checklistConfirmed: true,
  },
});
async function save(data: any, origin = 'passport') {
  return (await onboardingCommand(admin, 'onboarding.save', {
    origin,
    step: 'checklist',
    data,
  })) as any;
}
async function commit(draft: any) {
  return (await onboardingCommand(admin, 'onboarding.commit', {
    id: draft.id,
    version: draft.version,
  })) as any;
}
async function people(passportNumber: string) {
  return db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.passportNumber, passportNumber));
}

test('onboarding preserves home region and payslip preference in resumed drafts and new profiles', async () => {
  const data = ready('REGION-LANGUAGE-01');
  const draft = await save({
    ...data,
    person: {
      ...data.person,
      nationality: 'இந்தியா',
      homeRegion: 'தமிழ்நாடு',
      payslipLocale: 'ta',
    },
  });
  const [storedDraft] = await db()
    .select()
    .from(hrOnboardingDraft)
    .where(eq(hrOnboardingDraft.id, draft.id));
  const stored = JSON.parse(storedDraft.dataJson);
  assert.equal(stored.person.homeRegion, 'தமிழ்நாடு');
  assert.equal(stored.person.payslipLocale, 'ta');
  await commit(draft);
  const [person] = await people('REGION-LANGUAGE-01');
  assert.equal(person.nationality, 'இந்தியா');
  assert.equal(person.homeRegion, 'தமிழ்நாடு');
  assert.equal(person.payslipLocale, 'ta');
  await assert.rejects(
    save({
      ...ready('REGION-LANGUAGE-02'),
      person: {
        ...ready('REGION-LANGUAGE-02').person,
        payslipLocale: 'invalid',
      },
    })
  );
  const legacy = await save(ready('REGION-LANGUAGE-03'));
  await commit(legacy);
  const [legacyPerson] = await people('REGION-LANGUAGE-03');
  assert.equal(legacyPerson.payslipLocale, 'auto');
});

test('company onboarding policy pins versions, enforces deferral, and creates follow-up tasks', async () => {
  const legacyData: any = ready('POLICY-OLD');
  legacyData.checklist.push({
    key: 'profile_custom_old',
    title: 'Legacy custom follow up',
    status: 'deferred',
    notes: 'Existing reason',
  });
  const legacy = await save(legacyData);
  await db()
    .update(hrOnboardingDraft)
    .set({ policyJson: '{}', profileGuardVersion: 0 })
    .where(eq(hrOnboardingDraft.id, legacy.id));
  const policy: any = await onboardingCommand(hr, 'onboarding.policy.save', {
    version: 0,
    rules: { chineseName: 'required', emergencyContactName: 'deferrable' },
  });
  assert.equal(policy.version, 1);
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.policy.save', {
      version: 0,
      rules: {},
    })
  );
  await assert.rejects(
    onboardingCommand(caseworker, 'onboarding.policy.save', {
      version: 1,
      rules: {},
    }),
    /Permission denied/
  );
  const otherPolicy: any = await onboardingCommand(
    other,
    'onboarding.policy.get',
    {}
  );
  assert.equal(otherPolicy.version, 0);
  const otherData: any = ready('NO-POLICY-FORGERY');
  otherData.checklist.push({
    key: 'profile_fatherName',
    title: 'Forged',
    status: 'deferred',
    notes: 'Reason',
  });
  const otherDraft: any = await onboardingCommand(other, 'onboarding.save', {
    origin: 'passport',
    step: 'checklist',
    data: otherData,
  });
  assert.equal(otherDraft.policy.version, 0);
  assert.equal(otherDraft.profileGuardVersion, 1);
  await assert.rejects(
    onboardingCommand(other, 'onboarding.commit', {
      id: otherDraft.id,
      version: otherDraft.version,
    }),
    /Invalid profile follow-up/
  );
  const data: any = ready('POLICY-NEW');
  const draft = await save(data);
  assert.equal(draft.policy.version, 1);
  assert.equal(draft.profileGuardVersion, 1);
  assert.equal(draft.readiness.ready, false);
  await assert.rejects(commit(draft), /chineseName/);
  await onboardingCommand(admin, 'onboarding.policy.save', {
    version: 1,
    rules: {},
  });
  const resumed: any = await onboardingCommand(admin, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(resumed.policy.version, 1);
  assert.equal(resumed.readiness.ready, false);
  data.person.chineseName = 'Synthetic name';
  data.checklist.push({
    key: 'profile_emergencyContactName',
    title: 'Synthetic follow up',
    status: 'deferred',
    notes: '',
  });
  let updated: any = await onboardingCommand(admin, 'onboarding.save', {
    id: draft.id,
    version: draft.version,
    origin: 'passport',
    step: 'checklist',
    data,
  });
  await assert.rejects(commit(updated), /emergencyContactName/);
  data.checklist.at(-1).notes = 'Awaiting contact';
  updated = await onboardingCommand(admin, 'onboarding.save', {
    id: updated.id,
    version: updated.version,
    origin: 'passport',
    step: 'checklist',
    data,
  });
  const result = await commit(updated);
  const tasks = await db()
    .select()
    .from(hrTask)
    .where(eq(hrTask.personId, result.personId));
  assert.ok(
    tasks.some(
      (task: any) =>
        task.title ===
          'Follow up: Emergency contact name [profile_emergencyContactName]' &&
        task.status === 'todo' &&
        task.notes.includes('Awaiting contact')
    )
  );
  const followUp = tasks.find(
    (task: any) => task.onboardingProfileField === 'emergencyContactName'
  );
  assert.ok(followUp);
  assert.equal(followUp.onboardingDraftId, draft.id);
  await assert.rejects(
    coreCommand(admin, 'task.save', {
      id: followUp.id,
      version: followUp.version,
      title: 'Misleading',
    }),
    /title.*cannot be changed/
  );
  await assert.rejects(
    coreCommand(admin, 'task.save', {
      id: followUp.id,
      version: followUp.version,
      onboardingProfileField: 'fatherName',
    }),
    /origin cannot be changed/
  );
  await assert.rejects(
    coreCommand(other, 'task.save', {
      id: followUp.id,
      version: followUp.version,
      status: 'done',
    }),
    /not found/
  );
  await assert.rejects(
    coreCommand(admin, 'task.save', {
      id: followUp.id,
      version: followUp.version,
      status: 'done',
    }),
    /Complete the profile field/
  );
  await assert.rejects(
    coreCommand(admin, 'task.save', {
      id: followUp.id,
      version: followUp.version,
      status: 'not_applicable',
    }),
    /not applicable/
  );
  const [personBefore] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, result.personId));
  const supplied = await coreCommand(admin, 'person.save', {
    id: result.personId,
    version: personBefore.version,
    emergencyContactName: 'Synthetic Contact',
  });
  const updatedFollowUp = await coreCommand(admin, 'task.save', {
    id: followUp.id,
    version: followUp.version,
    status: 'done',
  });
  assert.equal(updatedFollowUp.onboardingProfileField, 'emergencyContactName');
  assert.equal(updatedFollowUp.onboardingDraftId, draft.id);
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      id: result.personId,
      version: supplied.version,
      emergencyContactName: '',
    }),
    /Reopen the completed profile follow-up/
  );
  const { Route: commandRoute } = await import('../src/routes/api/hr/command');
  const { getAuth } = await import('../src/core/auth');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signature = createHmac('sha256', process.env.AUTH_SECRET!)
    .update(token)
    .digest('base64');
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  const forgedResponse = await (
    commandRoute.options as any
  ).server.handlers.POST({
    request: new Request('http://localhost:3000/api/hr/command', {
      method: 'POST',
      headers: {
        cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        companyId: admin.companyId,
        action: 'task.save',
        data: {
          id: followUp.id,
          version: updatedFollowUp.version,
          onboardingProfileField: 'fatherName',
        },
      }),
    }),
  });
  assert.equal(forgedResponse.status, 409);
  const reopened = await coreCommand(admin, 'task.save', {
    id: followUp.id,
    version: updatedFollowUp.version,
    status: 'todo',
  });
  const cleared = await coreCommand(admin, 'person.save', {
    id: result.personId,
    version: supplied.version,
    emergencyContactName: '',
  });
  const closedWithoutField = await (
    commandRoute.options as any
  ).server.handlers.POST({
    request: new Request('http://localhost:3000/api/hr/command', {
      method: 'POST',
      headers: {
        cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        companyId: admin.companyId,
        action: 'task.save',
        data: { id: followUp.id, version: reopened.version, status: 'done' },
      }),
    }),
  });
  assert.equal(closedWithoutField.status, 409);
  const restored = await coreCommand(admin, 'person.save', {
    id: result.personId,
    version: cleared.version,
    emergencyContactName: 'Synthetic Contact',
  });
  const race = await Promise.allSettled([
    coreCommand(admin, 'task.save', {
      id: followUp.id,
      version: reopened.version,
      status: 'done',
    }),
    coreCommand(admin, 'person.save', {
      id: result.personId,
      version: restored.version,
      emergencyContactName: '',
    }),
  ]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  const [finalTask] = await db()
    .select()
    .from(hrTask)
    .where(eq(hrTask.id, followUp.id));
  const [finalPerson] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, result.personId));
  assert.ok(
    finalTask.status !== 'done' || finalPerson.emergencyContactName.trim()
  );
  await assert.rejects(
    coreCommand(admin, 'task.save', {
      personId: result.personId,
      title: 'Forged',
      onboardingDraftId: draft.id,
      onboardingProfileField: 'fatherName',
    }),
    /origin cannot be changed/
  );
  const manual = await coreCommand(admin, 'task.save', {
    personId: result.personId,
    title: 'Manual task',
  });
  const renamedManual = await coreCommand(admin, 'task.save', {
    id: manual.id,
    version: manual.version,
    title: 'Renamed manual task',
  });
  assert.equal(renamedManual.title, 'Renamed manual task');
  assert.equal(legacy.policy.version, 0);
  const legacyResult = await commit(legacy);
  assert.ok(legacyResult.personId);
  const legacyTasks = await db()
    .select()
    .from(hrTask)
    .where(eq(hrTask.personId, legacyResult.personId));
  assert.ok(
    legacyTasks.some((task: any) => task.title === 'Legacy custom follow up')
  );
});

test('upgraded 0033 drafts with nonempty policies retain old custom checklist entries after resume', async () => {
  const current: any = await onboardingCommand(
    admin,
    'onboarding.policy.get',
    {}
  );
  await onboardingCommand(admin, 'onboarding.policy.save', {
    version: current.version,
    rules: { fatherName: 'deferrable' },
  });
  const data: any = ready('UPGRADE-POLICY');
  data.person.fatherName = 'Provided';
  data.checklist.push({
    key: 'profile_custom_old',
    title: 'Legacy custom check',
    status: 'deferred',
    notes: 'Awaiting legacy document',
  });
  const old = await save(data);
  assert.ok(old.policy.version > 0);
  await db()
    .update(hrOnboardingDraft)
    .set({ profileGuardVersion: 0 })
    .where(eq(hrOnboardingDraft.id, old.id));
  const resumed: any = await onboardingCommand(admin, 'onboarding.get', {
    id: old.id,
  });
  assert.equal(resumed.profileGuardVersion, 0);
  assert.deepEqual(resumed.policy, old.policy);
  const saved: any = await onboardingCommand(admin, 'onboarding.save', {
    id: old.id,
    version: old.version,
    origin: 'passport',
    step: 'checklist',
    data,
  });
  assert.equal(saved.profileGuardVersion, 0);
  const result = await commit(saved);
  const tasks = await db()
    .select()
    .from(hrTask)
    .where(eq(hrTask.personId, result.personId));
  const item = tasks.find((task: any) => task.title === 'Legacy custom check');
  assert.ok(item);
  assert.equal(item.onboardingProfileField, null);
  assert.equal(item.onboardingDraftId, null);
  const end: any = await onboardingCommand(admin, 'onboarding.policy.get', {});
  await onboardingCommand(admin, 'onboarding.policy.save', {
    version: end.version,
    rules: {},
  });
});

test('profile follow-ups reject forged keys, wrong policy, and already supplied fields', async () => {
  const current: any = await onboardingCommand(
    admin,
    'onboarding.policy.get',
    {}
  );
  await onboardingCommand(admin, 'onboarding.policy.save', {
    version: current.version,
    rules: { fatherName: 'deferrable', motherName: 'required' },
  });
  for (const [index, item, person] of [
    [
      0,
      {
        key: 'profile_unknown',
        title: 'Forged',
        status: 'deferred',
        notes: 'Reason',
      },
      {},
    ],
    [
      1,
      {
        key: 'profile_motherName',
        title: 'Forged',
        status: 'deferred',
        notes: 'Reason',
      },
      { motherName: 'Supplied' },
    ],
    [
      2,
      {
        key: 'profile_fatherName',
        title: 'Forged',
        status: 'deferred',
        notes: 'Reason',
      },
      { fatherName: 'Supplied', motherName: 'Supplied' },
    ],
    [
      3,
      {
        key: 'profile_fatherName',
        title: 'Forged',
        status: 'done',
        notes: 'Reason',
      },
      { motherName: 'Supplied' },
    ],
  ] as const) {
    const data: any = ready(`FORGED-${index}`);
    Object.assign(data.person, person);
    data.checklist.push(item);
    const draft = await save(data);
    await assert.rejects(commit(draft), /Invalid profile follow-up/);
    assert.equal((await people(`FORGED-${index}`)).length, 0);
  }
  const end: any = await onboardingCommand(admin, 'onboarding.policy.get', {});
  await onboardingCommand(admin, 'onboarding.policy.save', {
    version: end.version,
    rules: {},
  });
  const emptyPolicy: any = ready('FORGED-NO-POLICY');
  emptyPolicy.checklist.push({
    key: 'profile_fatherName',
    title: 'Forged',
    status: 'deferred',
    notes: 'Reason',
  });
  await assert.rejects(
    commit(await save(emptyPolicy)),
    /Invalid profile follow-up/
  );
});

test('concurrent policy change and draft creation cannot produce a mismatched snapshot', async () => {
  const results = await Promise.allSettled([
    onboardingCommand(other, 'onboarding.policy.save', {
      version: 0,
      rules: { fatherName: 'required' },
    }),
    onboardingCommand(other, 'onboarding.save', {
      origin: 'passport',
      step: 'identity',
      data: ready('POLICY-RACE'),
    }),
  ]);
  const created: any =
    results[1].status === 'fulfilled' ? results[1].value : null;
  if (created) {
    assert.ok(created.policy.version === 0 || created.policy.version === 1);
    assert.equal(
      created.policy.rules.fatherName ?? 'optional',
      created.policy.version === 1 ? 'required' : 'optional'
    );
    const resumed: any = await onboardingCommand(other, 'onboarding.get', {
      id: created.id,
    });
    assert.deepEqual(resumed.policy, created.policy);
  }
  assert.ok(results.some((result) => result.status === 'fulfilled'));
  const current: any = await onboardingCommand(
    other,
    'onboarding.policy.get',
    {}
  );
  await onboardingCommand(other, 'onboarding.policy.save', {
    version: current.version,
    rules: {},
  });
});

test('onboarding personnel codes are tenant scoped and concurrent commits leave no partial records', async () => {
  await coreCommand(admin, 'person.save', {
    fullName: 'Existing',
    personnelCode: 'Emp-42',
  });
  const duplicate = await save({
    ...ready('CODE-DUP'),
    person: { ...ready('CODE-DUP').person, personnelCode: ' emp-42 ' },
  });
  await assert.rejects(commit(duplicate), /personnel code is already used/);
  assert.equal((await people('CODE-DUP')).length, 0);
  const untouched: any = await onboardingCommand(admin, 'onboarding.get', {
    id: duplicate.id,
  });
  assert.equal(untouched.status, 'draft');
  assert.equal(untouched.personId, null);
  assert.equal(untouched.applicationId, null);

  const otherDraft: any = await onboardingCommand(other, 'onboarding.save', {
    origin: 'passport',
    step: 'checklist',
    data: {
      ...ready('CODE-OTHER'),
      person: { ...ready('CODE-OTHER').person, personnelCode: 'EMP-42' },
    },
  });
  const otherResult: any = await onboardingCommand(other, 'onboarding.commit', {
    id: otherDraft.id,
    version: otherDraft.version,
  });
  assert.ok(otherResult.personId);

  const a = await save({
    ...ready('RACE-CODE-A'),
    person: { ...ready('RACE-CODE-A').person, personnelCode: 'race-44' },
  });
  const b = await save({
    ...ready('RACE-CODE-B'),
    person: { ...ready('RACE-CODE-B').person, personnelCode: ' RACE-44 ' },
  });
  const outcomes = await Promise.allSettled([commit(a), commit(b)]);
  assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(
    (await people('RACE-CODE-A')).length + (await people('RACE-CODE-B')).length,
    1
  );
  const losingDraft = outcomes[0].status === 'rejected' ? a : b;
  const losingState: any = await onboardingCommand(admin, 'onboarding.get', {
    id: losingDraft.id,
  });
  assert.equal(losingState.status, 'draft');
  assert.equal(losingState.personId, null);
  assert.equal(losingState.applicationId, null);
  const mixed = await save({
    ...ready('RACE-MIXED'),
    person: { ...ready('RACE-MIXED').person, personnelCode: 'mixed-45' },
  });
  const mixedOutcomes = await Promise.allSettled([
    commit(mixed),
    coreCommand(admin, 'person.save', {
      fullName: 'Concurrent manual person',
      personnelCode: 'MIXED-45',
    }),
  ]);
  assert.equal(mixedOutcomes.filter((r) => r.status === 'fulfilled').length, 1);
  const mixedPeople = await db()
    .select()
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, company.id),
        eq(hrPerson.personnelCode, 'MIXED-45')
      )
    );
  const mixedOnboarding = await people('RACE-MIXED');
  assert.equal(mixedPeople.length + mixedOnboarding.length, 1);
  const emptyA = await commit(await save(ready('EMPTY-CODE-A')));
  const emptyB = await commit(await save(ready('EMPTY-CODE-B')));
  assert.ok(emptyA.personId && emptyB.personId);
});

test('HTTP personnel code conflicts are localized, role restricted and tenant scoped', async () => {
  const { Route } = await import('../src/routes/api/hr/command');
  const { getAuth } = await import('../src/core/auth');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function cookieFor(userId: string) {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    return `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  }
  const cookies = {
    admin: await cookieFor(admin.userId),
    hr: await cookieFor(hr.userId),
    foreman: await cookieFor(foreman.userId),
    other: await cookieFor(other.userId),
  };
  const post = (
    cookie: string | undefined,
    companyId: string,
    action: string,
    data: object
  ) =>
    (Route.options as any).server.handlers.POST({
      request: new Request('http://localhost:3000/api/hr/command', {
        method: 'POST',
        headers: {
          ...(cookie ? { cookie } : {}),
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
          'x-hr-locale': 'zh',
        },
        body: JSON.stringify({ companyId, action, data }),
      }),
    });
  const first = await post(cookies.admin, company.id, 'person.save', {
    fullName: 'Synthetic HTTP holder',
    personnelCode: 'ß941',
  });
  assert.equal(first.status, 200);
  const duplicate = await post(cookies.hr, company.id, 'person.save', {
    fullName: 'Synthetic HTTP duplicate',
    personnelCode: 'SS941',
  });
  assert.equal(duplicate.status, 409);
  const body = await duplicate.json();
  assert.equal(body.message, '该工号已被其他人员使用。');
  assert.equal(duplicate.headers.get('content-language'), 'zh');
  assert.equal(
    (
      await post(cookies.foreman, company.id, 'person.save', {
        fullName: 'No permission',
        personnelCode: 'SS941',
      })
    ).status,
    403
  );
  assert.equal(
    (
      await post(undefined, company.id, 'person.save', {
        fullName: 'No session',
        personnelCode: 'SS941',
      })
    ).status,
    401
  );
  assert.equal(
    (
      await post(cookies.hr, otherCompany.id, 'person.save', {
        fullName: 'Wrong tenant',
        personnelCode: 'SS941',
      })
    ).status,
    403
  );
  assert.equal(
    (
      await post(cookies.other, otherCompany.id, 'person.save', {
        fullName: 'Other tenant',
        personnelCode: 'SS941',
      })
    ).status,
    200
  );
  const draft = await save({
    ...ready('HTTP-UNICODE-942'),
    person: { ...ready('HTTP-UNICODE-942').person, personnelCode: 'SS941' },
  });
  const onboarding = await post(cookies.hr, company.id, 'onboarding.commit', {
    id: draft.id,
    version: draft.version,
  });
  assert.equal(onboarding.status, 409);
  assert.equal((await onboarding.json()).message, '该工号已被其他人员使用。');
  const preserved: any = await onboardingCommand(admin, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(preserved.status, 'draft');
  assert.equal(preserved.personId, null);
});

test('Unicode equivalent codes are protected across manual, onboarding and issuance paths', async () => {
  await coreCommand(admin, 'person.save', {
    fullName: 'Unicode holder',
    personnelCode: 'ß781',
  });
  const duplicate = await save({
    ...ready('UNICODE-DUP'),
    person: { ...ready('UNICODE-DUP').person, personnelCode: 'SS781' },
  });
  await assert.rejects(commit(duplicate), /personnel code is already used/);
  assert.equal((await people('UNICODE-DUP')).length, 0);
  const otherCompany = await coreCommand(other, 'person.save', {
    fullName: 'Same code in another company',
    personnelCode: 'SS781',
  });
  assert.ok(otherCompany.id);
  await coreCommand(admin, 'person.save', {
    fullName: 'ASCII first',
    personnelCode: 'SS785',
  });
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      fullName: 'Unicode second',
      personnelCode: 'ß785',
    }),
    /personnel code is already used/
  );

  const legacy = await coreCommand(admin, 'person.save', {
    fullName: 'Legacy Unicode',
    personnelCode: 'TEMP-782',
    status: 'active',
  });
  await db()
    .update(hrPerson)
    .set({ personnelCode: 'ß782' })
    .where(eq(hrPerson.id, legacy.id));
  const rival = await coreCommand(admin, 'person.save', {
    fullName: 'Legacy rival',
    personnelCode: 'TEMP-783',
    status: 'active',
  });
  await db()
    .update(hrPerson)
    .set({ personnelCode: 'SS782' })
    .where(eq(hrPerson.id, rival.id));
  await assert.rejects(
    issueEmployeeLogin(admin, { personId: rival.id, version: rival.version }),
    /personnel code is duplicated/
  );

  const raceDraft = await save({
    ...ready('UNICODE-RACE'),
    person: { ...ready('UNICODE-RACE').person, personnelCode: 'ß784' },
  });
  const outcomes = await Promise.allSettled([
    commit(raceDraft),
    coreCommand(admin, 'person.save', {
      fullName: 'Unicode concurrent manual',
      personnelCode: 'SS784',
    }),
  ]);
  assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1);
});

test('legacy Unicode-spaced personnel codes block duplicate creation, onboarding and login issuance within a tenant', async () => {
  const holder = await coreCommand(admin, 'person.save', {
    fullName: 'Legacy code holder',
    personnelCode: 'LEGACY-TEMP',
  });
  await db()
    .update(hrPerson)
    .set({ personnelCode: '\u00a0legacy-77\u3000' })
    .where(eq(hrPerson.id, holder.id));
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      fullName: 'Manual duplicate',
      personnelCode: 'LEGACY-77',
    }),
    /personnel code is already used/
  );
  const draft = await save({
    ...ready('LEGACY-CODE-PASSPORT'),
    person: {
      ...ready('LEGACY-CODE-PASSPORT').person,
      personnelCode: 'LEGACY-77',
    },
  });
  await assert.rejects(commit(draft), /personnel code is already used/);
  assert.equal((await people('LEGACY-CODE-PASSPORT')).length, 0);
  const otherPerson = await coreCommand(other, 'person.save', {
    fullName: 'Other tenant',
    personnelCode: 'LEGACY-77',
  });
  assert.ok(otherPerson.id);
  const candidate = await coreCommand(admin, 'person.save', {
    fullName: 'Legacy duplicate',
    personnelCode: 'DIFFERENT-77',
    status: 'active',
  });
  await db()
    .update(hrPerson)
    .set({ personnelCode: 'LEGACY-77' })
    .where(eq(hrPerson.id, candidate.id));
  await assert.rejects(
    issueEmployeeLogin(admin, {
      personId: candidate.id,
      version: candidate.version,
    }),
    /personnel code is duplicated/
  );
  const edited = await coreCommand(admin, 'person.save', {
    id: holder.id,
    version: holder.version,
    phone: '+65 8000 0011',
  });
  assert.equal(edited.personnelCode, '\u00a0legacy-77\u3000');
  assert.equal(edited.phone, '+65 8000 0011');
});

test('late Unicode-spaced personnel code conflicts roll back manual, onboarding and login transactions', async () => {
  const holder = await coreCommand(admin, 'person.save', {
    fullName: 'Late holder',
    personnelCode: 'LATE-TEMP',
  });
  const q = db(),
    originalBatch = q.batch;
  async function introduce(value: string) {
    q.batch = async function (...args: any[]) {
      q.batch = originalBatch;
      await q
        .update(hrPerson)
        .set({ personnelCode: `\u00a0${value.toLowerCase()}\u3000` })
        .where(eq(hrPerson.id, holder.id));
      return originalBatch.apply(this, args);
    };
  }
  try {
    await introduce('LATE-MANUAL');
    await assert.rejects(
      coreCommand(admin, 'person.save', {
        fullName: 'Late duplicate',
        personnelCode: 'LATE-MANUAL',
      }),
      /Record changed/
    );
    const draft = await save({
      ...ready('LATE-CODE-PASSPORT'),
      person: {
        ...ready('LATE-CODE-PASSPORT').person,
        personnelCode: 'LATE-ONBOARD',
      },
    });
    await introduce('LATE-ONBOARD');
    await assert.rejects(commit(draft), /Record changed/);
    assert.equal((await people('LATE-CODE-PASSPORT')).length, 0);
    const after: any = await onboardingCommand(admin, 'onboarding.get', {
      id: draft.id,
    });
    assert.equal(after.status, 'draft');
    const candidate = await coreCommand(admin, 'person.save', {
      fullName: 'Login target',
      personnelCode: 'LATE-LOGIN',
      status: 'active',
    });
    await introduce('LATE-LOGIN');
    await assert.rejects(
      issueEmployeeLogin(admin, {
        personId: candidate.id,
        version: candidate.version,
      }),
      /Record changed/
    );
    const issued = await q
      .select()
      .from(hrEmployeeLogin)
      .where(eq(hrEmployeeLogin.personId, candidate.id));
    assert.equal(issued.length, 0);
    const [unchanged] = await q
      .select()
      .from(hrPerson)
      .where(eq(hrPerson.id, candidate.id));
    assert.equal(unchanged.version, candidate.version);
    assert.equal(unchanged.personnelCode, 'LATE-LOGIN');
  } finally {
    q.batch = originalBatch;
  }
});

test(
  'personnel code snapshot works with 5000 synthetic workers',
  { skip: process.env.HR_PERSONNEL_SCALE !== '1' },
  async (t) => {
    const values = JSON.stringify(Array.from({ length: 5000 }, (_, i) => i));
    const now = Date.now();
    await db()
      .run(sql`insert into hr_person (id, company_id, full_name, personnel_code, created_by, created_at, updated_at)
    select 'scale-' || value, ${company.id}, 'Synthetic scale worker', 'SCALE-' || value, 'owner', ${now}, ${now}
    from json_each(${values})`);
    const start = performance.now();
    const result = await readPersonnelCodeSnapshot(company.id, '');
    const readMs = performance.now() - start;
    assert.ok(result.codes.includes('SCALE-4999'));
    assert.ok(result.codes.length >= 5000);
    const saveStart = performance.now();
    await coreCommand(admin, 'person.save', {
      fullName: 'Synthetic scale insertion',
      personnelCode: 'SCALE-NEW',
    });
    const saveMs = performance.now() - saveStart;
    await assert.rejects(
      coreCommand(admin, 'person.save', {
        fullName: 'Synthetic scale duplicate',
        personnelCode: 'scale-4999',
      }),
      /already used/
    );
    t.diagnostic(
      JSON.stringify({
        count: result.codes.length,
        snapshotBytes: Buffer.byteLength(result.snapshot),
        readMs: Math.round(readMs),
        saveMs: Math.round(saveMs),
        mode: useD1 ? 'local-d1' : 'sqlite',
      })
    );
  }
);

test('a concurrent profile without a personnel code does not block a coded profile', async () => {
  const q = db() as any;
  const originalBatch = q.batch;
  try {
    q.batch = async function (...args: any[]) {
      q.batch = originalBatch;
      const now = Date.now();
      await q.insert(hrPerson).values({
        id: randomUUID(),
        companyId: company.id,
        fullName: 'Synthetic no-code profile',
        personnelCode: '\u00a0\u3000',
        createdBy: 'owner',
        createdAt: now,
        updatedAt: now,
      });
      return originalBatch.apply(this, args);
    };
    const saved = await coreCommand(admin, 'person.save', {
      fullName: 'Synthetic coded profile',
      personnelCode: 'NO-CODE-RACE-1',
    });
    assert.equal(saved.personnelCode, 'NO-CODE-RACE-1');
  } finally {
    q.batch = originalBatch;
  }
});

test('a previously empty code assigned during the transaction is detected', async () => {
  const holder = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic previously empty code',
  });
  const q = db() as any;
  const originalBatch = q.batch;
  try {
    q.batch = async function (...args: any[]) {
      q.batch = originalBatch;
      await q
        .update(hrPerson)
        .set({ personnelCode: 'ß992' })
        .where(eq(hrPerson.id, holder.id));
      return originalBatch.apply(this, args);
    };
    await assert.rejects(
      coreCommand(admin, 'person.save', {
        fullName: 'Synthetic concurrent duplicate',
        personnelCode: 'SS992',
      }),
      /Record changed/
    );
    const peopleWithCode = await q
      .select()
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.companyId, company.id),
          eq(hrPerson.personnelCode, 'SS992')
        )
      );
    assert.equal(peopleWithCode.length, 0);
  } finally {
    q.batch = originalBatch;
  }
});

test('late Unicode case conflict rolls back a prepared employee login', async () => {
  const holder = await coreCommand(admin, 'person.save', {
    fullName: 'Late Unicode holder',
    personnelCode: 'TEMP-UNICODE-991',
  });
  const candidate = await coreCommand(admin, 'person.save', {
    fullName: 'Late Unicode login',
    personnelCode: 'SS991',
    status: 'active',
  });
  const q = db() as any;
  const originalBatch = q.batch;
  try {
    q.batch = async function (...args: any[]) {
      q.batch = originalBatch;
      await q
        .update(hrPerson)
        .set({ personnelCode: 'ß991' })
        .where(eq(hrPerson.id, holder.id));
      return originalBatch.apply(this, args);
    };
    await assert.rejects(
      issueEmployeeLogin(admin, {
        personId: candidate.id,
        version: candidate.version,
      }),
      /Record changed/
    );
    assert.equal(
      (
        await q
          .select()
          .from(hrEmployeeLogin)
          .where(eq(hrEmployeeLogin.personId, candidate.id))
      ).length,
      0
    );
    const [unchanged] = await q
      .select()
      .from(hrPerson)
      .where(eq(hrPerson.id, candidate.id));
    assert.equal(unchanged.version, candidate.version);
  } finally {
    q.batch = originalBatch;
  }
});

test('previous employment records keep dates and are restricted to authorized tenant roles', async () => {
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic history worker',
  });
  const input = {
    personId: person.id,
    kind: 'work_history',
    title: 'Electrician',
    issuer: 'Prior employer',
    startOn: '2020-01-01',
    endOn: '2022-12-31',
    detailsJson: { notes: 'Synthetic work history' },
  };
  await assert.rejects(
    coreCommand(admin, 'record.save', { ...input, issuer: '  ' }),
    /requires an employer/
  );
  const first = await coreCommand(admin, 'record.save', input);
  const second = await coreCommand(admin, 'record.save', {
    ...input,
    title: 'Supervisor',
    issuer: 'Other employer',
    startOn: '2023-01-01',
    endOn: null,
  });
  assert.notEqual(first.id, second.id);
  await assert.rejects(
    coreCommand(admin, 'record.save', {
      ...input,
      startOn: '2023-01-01',
      endOn: '2022-01-01',
    }),
    /End date precedes start date/
  );
  await assert.rejects(coreCommand(foreman, 'record.save', input));
  await assert.rejects(coreCommand(other, 'record.save', input));
  await assert.rejects(
    coreCommand(other, 'record.save', {
      ...input,
      id: first.id,
      version: first.version,
    })
  );
  await assert.rejects(
    coreCommand(admin, 'record.save', {
      ...input,
      id: first.id,
      version: first.version + 1,
    })
  );
  const updated = await coreCommand(admin, 'record.save', {
    id: first.id,
    version: first.version,
    issuer: 'Corrected employer',
  });
  assert.equal(updated.issuer, 'Corrected employer');
  await assert.rejects(
    coreCommand(admin, 'record.save', {
      id: first.id,
      version: updated.version,
      issuer: '',
    }),
    /requires an employer/
  );
  const own = await getWorkspace(admin, { timeline: 'none', audit: false });
  const row = own.records.find((r: any) => r.id === first.id);
  assert.equal(row?.kind, 'work_history');
  assert.equal(row?.startOn, '2020-01-01');
  assert.equal(row?.endOn, '2022-12-31');
  assert.equal(row?.issuer, 'Corrected employer');
  const foreign = await getWorkspace(other, { timeline: 'none', audit: false });
  const restricted = await getWorkspace(foreman, {
    timeline: 'none',
    audit: false,
  });
  assert.equal(
    foreign.records.some((r: any) => r.id === first.id),
    false
  );
  assert.equal(
    restricted.records.some((r: any) => r.id === first.id),
    false
  );
  // Legacy API-created records with an empty employer remain editable.
  await db()
    .update(hrRecord)
    .set({ issuer: '' })
    .where(eq(hrRecord.id, second.id));
  let form: any[] = [];
  createPersonnelForms({
    personId: person.id,
    openForm: (...args: any[]) => {
      form = args;
    },
  } as any).recordForm({ ...second, issuer: '' } as any);
  assert.equal(
    form[1].find((field: any) => field.name === 'issuer').required,
    false
  );
  const values = Object.fromEntries(
    form[1].map((field: any) => [field.name, field.value ?? ''])
  );
  const legacy = await coreCommand(admin, 'record.save', {
    ...form[3],
    ...form[4]({ ...values, title: 'Legacy title corrected' }),
  });
  assert.equal(legacy.issuer, '');
});

test('incomplete onboarding persists without a person and resumes across requests with authoritative readiness', async () => {
  const draft = await save({ person: { fullName: 'Only a name' } });
  assert.equal(draft.status, 'draft');
  assert.equal(draft.readiness.ready, false);
  assert.ok(
    draft.readiness.issues.some((i: any) => i.field === 'passportNumber')
  );
  const resumed: any = await onboardingCommand(caseworker, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(resumed.data.person.fullName, 'Only a name');
  assert.ok(
    (await getOnboardingDrafts(caseworker)).some((item) => item.id === draft.id)
  );
  await assert.rejects(commit(draft), /Complete onboarding review/);
  const rows = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.fullName, 'Only a name'));
  assert.equal(rows.length, 0);
});

test('optional structured profile survives draft resume, save and commit', async () => {
  const fields = {
    chineseName: 'Synthetic name',
    profileEmail: 'synthetic@example.test',
    homeCountryAddress: 'Synthetic address A',
    singaporeAddress: 'Synthetic address B',
    emergencyContactName: 'Synthetic contact',
    emergencyContactRelationship: 'Relative',
    emergencyContactPhone: '00000000',
    fatherName: 'Synthetic father',
    motherName: 'Synthetic mother',
    previousEmployer: 'Synthetic employer',
    shoeSize: 'EU 42',
  };
  const draft = await save({
    ...ready('PROFILE-DRAFT'),
    person: { ...ready('PROFILE-DRAFT').person, ...fields },
  });
  const resumed: any = await onboardingCommand(caseworker, 'onboarding.get', {
    id: draft.id,
  });
  for (const [key, value] of Object.entries(fields))
    assert.equal(resumed.data.person[key], value);
  const saved: any = await onboardingCommand(caseworker, 'onboarding.save', {
    id: resumed.id,
    version: resumed.version,
    origin: 'passport',
    step: 'checklist',
    data: resumed.data,
  });
  const result = await commit(saved);
  const [person] = await people('PROFILE-DRAFT');
  assert.equal(person.id, result.personId);
  for (const [key, value] of Object.entries(fields))
    assert.equal((person as any)[key], value);
});

test('main contractor persists from draft and direct application without changing submitted snapshots', async () => {
  const input = ready('CONTRACTOR-DRAFT');
  const draft = await save(
    {
      ...input,
      application: {
        ...input.application,
        mainContractor: 'Synthetic Contractor A',
      },
    },
    'ipa'
  );
  // This IPA draft requires a validity date and deferred reference before commit.
  const read: any = await onboardingCommand(caseworker, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(read.data.application.mainContractor, 'Synthetic Contractor A');
  const adjusted: any = await onboardingCommand(caseworker, 'onboarding.save', {
    id: read.id,
    version: read.version,
    origin: 'ipa',
    step: 'checklist',
    data: {
      ...read.data,
      application: { ...read.data.application, ipaExpiry: '2030-04-05' },
      checklist: [
        ...read.data.checklist,
        {
          key: 'reference',
          title: 'Reference',
          status: 'deferred',
          notes: 'Later',
        },
      ],
    },
  });
  const created = await commit(adjusted);
  const [app] = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.id, created.applicationId));
  assert.equal(app.mainContractor, 'Synthetic Contractor A');
  assert.equal(
    JSON.parse(app.snapshotJson!).application.mainContractor,
    'Synthetic Contractor A'
  );
  const [firstSnapshot] = await db()
    .select()
    .from(hrApplicationSnapshot)
    .where(eq(hrApplicationSnapshot.applicationId, app.id));
  const updated = await coreCommand(admin, 'application.save', {
    id: app.id,
    version: app.version,
    mainContractor: 'Synthetic Contractor B',
  });
  assert.equal(updated.mainContractor, 'Synthetic Contractor B');
  assert.equal(updated.snapshotJson, app.snapshotJson);
  assert.equal(
    (
      await db()
        .select()
        .from(hrApplicationSnapshot)
        .where(eq(hrApplicationSnapshot.applicationId, app.id))
    )[0].snapshotJson,
    firstSnapshot.snapshotJson
  );
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(eq(hrAuditLog.companyId, company.id), eq(hrAuditLog.entityId, app.id))
    );
  assert.ok(
    audit.some((r: any) => r.afterJson?.includes('Synthetic Contractor B'))
  );
  await assert.rejects(
    coreCommand(other, 'application.save', {
      id: app.id,
      version: updated.version,
      mainContractor: 'Foreign',
    })
  );
  await assert.rejects(
    coreCommand(finance, 'application.save', {
      id: app.id,
      version: updated.version,
      mainContractor: 'No access',
    })
  );
  await assert.rejects(
    coreCommand(admin, 'application.save', {
      id: app.id,
      version: updated.version,
      mainContractor: 'x'.repeat(201),
    })
  );
  const direct = await coreCommand(admin, 'application.save', {
    personId: created.personId,
    employerName: 'Synthetic',
    mainContractor: 'Direct contractor',
  });
  const submitted = await coreCommand(admin, 'application.transition', {
    id: direct.id,
    version: direct.version,
    status: 'submitted',
    occurredOn: '2026-10-01',
  });
  assert.equal(
    JSON.parse(submitted.snapshotJson!).application.mainContractor,
    'Direct contractor'
  );
  const preserved = await coreCommand(admin, 'application.save', {
    id: submitted.id,
    version: submitted.version,
    notes: 'Unrelated edit',
  });
  assert.equal(preserved.mainContractor, 'Direct contractor');
  assert.equal(preserved.snapshotJson, submitted.snapshotJson);
});

test('reported arrival date survives draft and does not rewrite historical application snapshots', async () => {
  const base = ready('ARRIVAL-TEST');
  const draft = await save(
    {
      ...base,
      application: {
        ...base.application,
        arrivalOn: '2026-09-15',
        ipaExpiry: '2030-04-05',
      },
      checklist: [
        ...base.checklist,
        {
          key: 'reference',
          title: 'Reference',
          status: 'deferred',
          notes: 'Later',
        },
      ],
    },
    'ipa'
  );
  const read: any = await onboardingCommand(caseworker, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(read.data.application.arrivalOn, '2026-09-15');
  const saved: any = await onboardingCommand(caseworker, 'onboarding.save', {
    id: read.id,
    version: read.version,
    origin: 'ipa',
    step: 'checklist',
    data: read.data,
  });
  const result = await commit(saved);
  const [app] = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.id, result.applicationId));
  assert.equal(app.arrivalOn, '2026-09-15');
  assert.equal(
    JSON.parse(app.snapshotJson!).application.arrivalOn,
    '2026-09-15'
  );
  const [snapshot] = await db()
    .select()
    .from(hrApplicationSnapshot)
    .where(eq(hrApplicationSnapshot.applicationId, app.id));
  const updated = await coreCommand(admin, 'application.save', {
    id: app.id,
    version: app.version,
    arrivalOn: '2026-09-16',
  });
  assert.equal(updated.snapshotJson, app.snapshotJson);
  assert.equal(updated.arrivalOn, '2026-09-16');
  assert.equal(
    (
      await db()
        .select()
        .from(hrApplicationSnapshot)
        .where(eq(hrApplicationSnapshot.applicationId, app.id))
    )[0].snapshotJson,
    snapshot.snapshotJson
  );
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(eq(hrAuditLog.companyId, company.id), eq(hrAuditLog.entityId, app.id))
    );
  assert.ok(audit.some((a: any) => a.afterJson?.includes('2026-09-16')));
  await assert.rejects(
    coreCommand(admin, 'application.save', {
      id: app.id,
      version: updated.version,
      arrivalOn: '2026-02-30',
    })
  );
  await assert.rejects(
    coreCommand(other, 'application.save', {
      id: app.id,
      version: updated.version,
      arrivalOn: '2026-09-17',
    })
  );
  await assert.rejects(
    coreCommand(finance, 'application.save', {
      id: app.id,
      version: updated.version,
      arrivalOn: '2026-09-17',
    })
  );
  const cleared = await coreCommand(admin, 'application.save', {
    id: app.id,
    version: updated.version,
    arrivalOn: '',
  });
  assert.equal(cleared.arrivalOn, null);
  const direct = await coreCommand(admin, 'application.save', {
    personId: result.personId,
    employerName: 'Synthetic',
    arrivalOn: '2026-08-01',
  });
  const submitted = await coreCommand(admin, 'application.transition', {
    id: direct.id,
    version: direct.version,
    status: 'submitted',
    occurredOn: '2026-10-01',
  });
  assert.equal(
    JSON.parse(submitted.snapshotJson!).application.arrivalOn,
    '2026-08-01'
  );
  const retained = await coreCommand(admin, 'application.save', {
    id: submitted.id,
    version: submitted.version,
    notes: 'Unrelated edit',
  });
  assert.equal(retained.arrivalOn, '2026-08-01');
});

test('draft save enforces company and role isolation, field whitelist and optimistic concurrency', async () => {
  const draft = await save(ready('DRAFT-SCOPE'));
  await assert.rejects(
    onboardingCommand(other, 'onboarding.get', { id: draft.id }),
    /not found/
  );
  for (const ctx of [finance, foreman]) {
    await assert.rejects(
      onboardingCommand(ctx, 'onboarding.list', {}),
      /Permission denied/
    );
    assert.deepEqual(await getOnboardingDrafts(ctx), []);
  }
  const outcomes = await Promise.allSettled([
    onboardingCommand(admin, 'onboarding.save', {
      id: draft.id,
      version: draft.version,
      origin: 'passport',
      step: 'identity',
      sourceFileId: 'forged-file',
      data: ready('DRAFT-A'),
    }),
    onboardingCommand(caseworker, 'onboarding.save', {
      id: draft.id,
      version: draft.version,
      origin: 'passport',
      step: 'identity',
      data: ready('DRAFT-B'),
    }),
  ]);
  assert.equal(
    outcomes.filter((result) => result.status === 'fulfilled').length,
    1
  );
  const after: any = await onboardingCommand(admin, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(after.version, draft.version + 1);
  assert.equal(after.sourceFileId, null);
  assert.equal(after.personId, null);
});

test('explicit deferred fields produce follow-up tasks; missing or pending checklist cannot bypass commit', async () => {
  const data = ready('DEFER-TEST');
  data.person.dob = '';
  let draft = await save(data);
  assert.ok(draft.readiness.issues.some((i: any) => i.field === 'dob'));
  await assert.rejects(commit(draft), /dob/);
  draft = await save({
    ...data,
    checklist: [
      ...data.checklist,
      {
        key: 'dob',
        title: 'Confirm full birth date',
        status: 'deferred',
        notes: 'Awaiting legible passport',
      },
    ],
  });
  const result = await commit(draft);
  assert.ok(result.personId && result.applicationId);
  const [person] = await people('DEFER-TEST');
  assert.equal(person.dob, null);
  const tasks = await db()
    .select()
    .from(hrTask)
    .where(eq(hrTask.personId, result.personId));
  assert.ok(
    tasks.some(
      (task: any) =>
        task.title === 'Confirm full birth date' && task.status === 'todo'
    )
  );
  const invalid = await save({
    ...ready('CHECK-PENDING'),
    checklist: [{ key: 'education', title: 'Education', status: 'pending' }],
  });
  await assert.rejects(commit(invalid), /has not been reviewed/);
});

test('atomic commit and concurrent repeat create exactly one complete passport-first record set', async () => {
  const draft = await save(ready('ATOMIC-P123'));
  const [first, second] = await Promise.all([commit(draft), commit(draft)]);
  assert.equal(first.personId, second.personId);
  assert.equal(first.applicationId, second.applicationId);
  assert.equal((await people('ATOMIC-P123')).length, 1);
  const applications = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.personId, first.personId));
  assert.equal(applications.length, 1);
  assert.equal(applications[0].status, 'draft');
  const records = await db()
    .select()
    .from(hrRecord)
    .where(eq(hrRecord.personId, first.personId));
  assert.equal(
    records.filter((record: any) => record.kind === 'passport').length,
    1
  );
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.entityId, draft.id),
        eq(hrAuditLog.action, 'onboarding.commit')
      )
    );
  assert.equal(audits.length, 1);
  assert.equal(audits[0].actorUserId, 'owner');
  assert.equal(JSON.parse(audits[0].afterJson!).person.id, first.personId);
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.save', {
      id: first.id,
      version: first.version,
      origin: 'passport',
      step: 'identity',
      data: ready('HACK'),
    }),
    /committed/
  );
});

test('IPA commit archives staged original and frozen salary snapshot without inventing a reference', async () => {
  const data: any = ready('IPA-STAGED');
  data.application.ipaExpiry = '2027-01-14';
  data.checklist = [
    data.checklist[0],
    {
      key: 'reference',
      title: 'Verify IPA reference',
      status: 'deferred',
      notes: 'No reference printed on supplied document',
    },
  ];
  data.salaryTerms = {
    basicSalaryCents: 110000,
    fixedAllowanceCents: 25000,
    fixedDeductionCents: 5000,
    otRateCents: 725,
  };
  let draft = await save(data, 'ipa');
  assert.equal(draft.readiness.ready, false);
  const source = await syntheticPdfSource();
  await db().insert(hrOnboardingFile).values({
    id: 'file-ipa',
    companyId: company.id,
    draftId: draft.id,
    filename: 'Fictional IPA.pdf',
    mime: 'application/pdf',
    size: source.size,
    sha256: source.sha256,
    storageKey: source.storageKey,
    kind: 'ipa_employer',
    createdBy: 'owner',
    createdAt: Date.now(),
  });
  await db()
    .update(hrOnboardingDraft)
    .set({ sourceFileId: 'file-ipa', version: draft.version + 1 })
    .where(eq(hrOnboardingDraft.id, draft.id));
  draft = await onboardingCommand(admin, 'onboarding.get', { id: draft.id });
  assert.equal(draft.sourceFileRetained, true);
  assert.equal(draft.sourceFile.filename, 'Fictional IPA.pdf');
  assert.equal('storageKey' in draft.sourceFile, false);
  assert.equal(draft.readiness.ready, true);
  const result = await commit(draft);
  assert.ok(result.documentId);
  const [document] = await db()
    .select()
    .from(hrDocument)
    .where(eq(hrDocument.id, result.documentId));
  assert.equal(document.storageKey, source.storageKey);
  assert.equal(document.personId, result.personId);
  const [application] = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.id, result.applicationId));
  assert.equal(application.status, 'ipa_approved');
  assert.equal(application.reference, '');
  const snapshot = JSON.parse(application.snapshotJson!);
  assert.equal(snapshot.person.passportNumber, 'IPA-STAGED');
  assert.equal(
    JSON.parse(
      snapshot.records.find((row: any) => row.kind === 'salary_terms')
        .detailsJson
    ).otRateCents,
    725
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrApplicationSnapshot)
        .where(eq(hrApplicationSnapshot.applicationId, application.id))
    ).length,
    1
  );
  const retry = await commit(draft);
  assert.equal(retry.documentId, result.documentId);
  // The IPA is not disguised as an Onboard booking (booking no. = IPA ref).
  const created = await db()
    .select()
    .from(hrRecord)
    .where(eq(hrRecord.personId, result.personId));
  assert.equal(
    created.filter((record: any) => record.kind === 'onboard').length,
    0
  );
});

test('duplicate imports race safely and failed commits leave their draft intact without partial application data', async () => {
  const [a, b] = await Promise.all([
    save(ready('DUPLICATE-ID')),
    save(ready('DUPLICATE-ID')),
  ]);
  const outcomes = await Promise.allSettled([commit(a), commit(b)]);
  assert.equal(
    outcomes.filter((result) => result.status === 'fulfilled').length,
    1
  );
  const rows = await people('DUPLICATE-ID');
  assert.equal(rows.length, 1);
  const drafts = await db()
    .select()
    .from(hrOnboardingDraft)
    .where(eq(hrOnboardingDraft.companyId, company.id));
  const relevant = drafts.filter((draft: any) =>
    [a.id, b.id].includes(draft.id)
  );
  assert.equal(
    relevant.filter((draft: any) => draft.status === 'draft').length,
    1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrApplication)
        .where(eq(hrApplication.personId, rows[0].id))
    ).length,
    1
  );
});

test('identity numbers are tenant-scoped and atomic across manual and onboarding paths', async () => {
  const holder = await coreCommand(admin, 'person.save', {
    fullName: 'Identity holder',
    passportNumber: ' mixed-pass ',
    fin: ' f12345 ',
  });
  for (const identity of [
    { passportNumber: 'MIXED-PASS' },
    { fin: 'F12345' },
  ]) {
    await assert.rejects(
      coreCommand(admin, 'person.save', { fullName: 'Duplicate', ...identity }),
      /passport or FIN already exists/
    );
  }
  const second = await coreCommand(admin, 'person.save', {
    fullName: 'Second person',
    passportNumber: 'OTHER-PASS',
  });
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      id: second.id,
      version: second.version,
      fin: 'f12345',
    }),
    /passport or FIN already exists/
  );
  await coreCommand(other, 'person.save', {
    fullName: 'Other tenant',
    passportNumber: 'mixed-pass',
    fin: 'f12345',
  });
  await db()
    .update(hrPerson)
    .set({ passportNumber: '\t mixed-pass \n' })
    .where(eq(hrPerson.id, holder.id));
  const collision = await save(ready('MIXED-PASS'));
  await assert.rejects(commit(collision), /passport or FIN already exists/);
  const finCollision = await save({
    ...ready('UNIQUE-PASSPORT'),
    person: { ...ready('UNIQUE-PASSPORT').person, fin: ' f12345 ' },
  });
  await assert.rejects(commit(finCollision), /passport or FIN already exists/);
  assert.equal(
    (
      await db()
        .select()
        .from(hrApplication)
        .where(eq(hrApplication.personId, holder.id))
    ).length,
    0
  );
  // Historical identifiers may contain Unicode whitespace from OCR or imports.
  await db()
    .update(hrPerson)
    .set({
      passportNumber: '\u00a0mixed-pass\u3000',
      fin: '\ufefff12345\u00a0',
    })
    .where(eq(hrPerson.id, holder.id));
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      fullName: 'Unicode whitespace duplicate',
      passportNumber: 'MIXED-PASS',
    }),
    /passport or FIN already exists/
  );
  const unicodeCollision = await save(ready('MIXED-PASS'));
  await assert.rejects(
    commit(unicodeCollision),
    /passport or FIN already exists/
  );
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      fullName: 'Unicode whitespace FIN duplicate',
      fin: 'F12345',
    }),
    /passport or FIN already exists/
  );
  const unicodeFinCollision = await save({
    ...ready('UNICODE-UNIQUE-PASSPORT'),
    person: { ...ready('UNICODE-UNIQUE-PASSPORT').person, fin: 'F12345' },
  });
  await assert.rejects(
    commit(unicodeFinCollision),
    /passport or FIN already exists/
  );
  const unchanged = await coreCommand(admin, 'person.save', {
    id: holder.id,
    version: holder.version,
    phone: '+65 8000 2222',
  });
  assert.equal(unchanged.passportNumber, '\u00a0mixed-pass\u3000');
  assert.equal(unchanged.fin, '\ufefff12345\u00a0');
  // Preserve historic duplicate rows and allow unrelated edits.
  await db()
    .update(hrPerson)
    .set({ passportNumber: 'MIXED-PASS' })
    .where(eq(hrPerson.id, second.id));
  const updated = await coreCommand(admin, 'person.save', {
    id: second.id,
    version: second.version,
    phone: '+65 8000 1111',
  });
  assert.equal(updated.phone, '+65 8000 1111');
  const draft = await save(ready('RACE-IDENTITY'));
  const outcomes = await Promise.allSettled([
    commit(draft),
    coreCommand(admin, 'person.save', {
      fullName: 'Manual race',
      passportNumber: 'race-identity',
    }),
  ]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal((await people('RACE-IDENTITY')).length, 1);
  const racePerson = (await people('RACE-IDENTITY'))[0];
  const apps = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.personId, racePerson.id));
  assert.equal(apps.length, outcomes[0].status === 'fulfilled' ? 1 : 0);
  const finDraft = await save({
    ...ready('RACE-FIN-PASSPORT'),
    person: { ...ready('RACE-FIN-PASSPORT').person, fin: 'race-fin' },
  });
  const finRace = await Promise.allSettled([
    commit(finDraft),
    coreCommand(admin, 'person.save', {
      fullName: 'Manual FIN race',
      fin: ' RACE-FIN ',
    }),
  ]);
  assert.equal(finRace.filter((x) => x.status === 'fulfilled').length, 1);
  const finPeople = await db()
    .select()
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, company.id), eq(hrPerson.fin, 'RACE-FIN'))
    );
  assert.equal(finPeople.length, 1);
  const finApps = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.personId, finPeople[0].id));
  assert.equal(finApps.length, finRace[0].status === 'fulfilled' ? 1 : 0);
});

test('identity guard rejects a legacy Unicode-spaced identifier introduced after precheck', async () => {
  const holder = await coreCommand(admin, 'person.save', {
    fullName: 'Late legacy holder',
    passportNumber: 'LATE-ORIGINAL',
  });
  const draft = await save(ready('LATE-ONBOARDING'));
  const q = db();
  const originalBatch = q.batch;
  let intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = originalBatch;
    intercepted = true;
    await q
      .update(hrPerson)
      .set({ passportNumber: '\u00a0late-onboarding\u3000' })
      .where(eq(hrPerson.id, holder.id));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(commit(draft), /passport or FIN already exists/);
  } finally {
    q.batch = originalBatch;
  }
  assert.equal(intercepted, true);
  assert.equal((await people('LATE-ONBOARDING')).length, 0);
  const [draftAfter] = await q
    .select()
    .from(hrOnboardingDraft)
    .where(eq(hrOnboardingDraft.id, draft.id));
  assert.equal(draftAfter.status, 'draft');
  assert.equal(draftAfter.personId, null);

  intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = originalBatch;
    intercepted = true;
    await q
      .update(hrPerson)
      .set({ fin: '\ufefflate-fin\u00a0' })
      .where(eq(hrPerson.id, holder.id));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(
      coreCommand(admin, 'person.save', {
        fullName: 'Late manual',
        fin: 'LATE-FIN',
      }),
      /passport or FIN already exists/i
    );
  } finally {
    q.batch = originalBatch;
  }
  assert.equal(intercepted, true);
  assert.equal(
    (
      await q
        .select()
        .from(hrPerson)
        .where(
          and(eq(hrPerson.companyId, company.id), eq(hrPerson.fin, 'LATE-FIN'))
        )
    ).length,
    0
  );

  const changedDraft = await save(ready('LATE-DRAFT-CHANGE'));
  q.batch = async function (...args: any[]) {
    q.batch = originalBatch;
    await q
      .update(hrOnboardingDraft)
      .set({ version: changedDraft.version + 1 })
      .where(eq(hrOnboardingDraft.id, changedDraft.id));
    await q
      .update(hrPerson)
      .set({ passportNumber: '\u00a0late-draft-change\u3000' })
      .where(eq(hrPerson.id, holder.id));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(
      commit(changedDraft),
      /Draft changed or was committed/
    );
  } finally {
    q.batch = originalBatch;
  }
  assert.equal((await people('LATE-DRAFT-CHANGE')).length, 0);
});

test('employment confirmation date persists, validates, and stays within its company', async () => {
  const person = await coreCommand(admin, 'person.save', {
    fullName: 'Confirmation synthetic',
  });
  const old = await coreCommand(admin, 'employment.save', {
    personId: person.id,
    employerName: 'Synthetic',
    startOn: '2030-01-01',
  });
  assert.equal(old.confirmationOn, null);
  const updated = await coreCommand(admin, 'employment.save', {
    id: old.id,
    version: old.version,
    confirmationOn: '2030-03-01',
  });
  assert.equal(updated.confirmationOn, '2030-03-01');
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(eq(hrAuditLog.companyId, company.id), eq(hrAuditLog.entityId, old.id))
    );
  assert.ok(
    audit.some((entry: any) => entry.afterJson?.includes('2030-03-01'))
  );
  await assert.rejects(
    coreCommand(admin, 'employment.save', {
      id: old.id,
      version: old.version,
      confirmationOn: '2030-04-01',
    })
  );
  const preserved = await coreCommand(admin, 'employment.save', {
    id: updated.id,
    version: updated.version,
    jobTitle: 'Synthetic title',
    endOn: '2030-02-01',
  });
  assert.equal(preserved.confirmationOn, '2030-03-01');
  await assert.rejects(
    coreCommand(admin, 'employment.save', {
      id: preserved.id,
      version: preserved.version,
      confirmationOn: '2029-12-31',
    }),
    /Confirmation date precedes/
  );
  await assert.rejects(
    coreCommand(admin, 'employment.save', {
      id: preserved.id,
      version: preserved.version,
      confirmationOn: '2030-02-30',
    })
  );
  await assert.rejects(
    coreCommand(foreman, 'employment.save', {
      id: preserved.id,
      version: preserved.version,
      confirmationOn: '2030-04-01',
    })
  );
  await assert.rejects(
    coreCommand(other, 'employment.save', {
      id: preserved.id,
      version: preserved.version,
      confirmationOn: '2030-04-01',
    })
  );
  const own = await getWorkspace(admin, { timeline: 'none', audit: false });
  assert.equal(
    own.employments.find((e: any) => e.id === preserved.id)?.confirmationOn,
    '2030-03-01'
  );
  const foreign = await getWorkspace(other, { timeline: 'none', audit: false });
  assert.equal(
    foreign.employments.some((e: any) => e.id === preserved.id),
    false
  );
  const cleared = await coreCommand(admin, 'employment.save', {
    id: preserved.id,
    version: preserved.version,
    confirmationOn: '',
  });
  assert.equal(cleared.confirmationOn, null);
});

test('source integrity, assignee scope and revoked roles are validated before committing', async () => {
  const data = ready('INVALID-SOURCE');
  let draft = await save(data);
  await db()
    .update(hrOnboardingDraft)
    .set({ sourceFileId: 'file-ipa' })
    .where(eq(hrOnboardingDraft.id, draft.id));
  await assert.rejects(commit(draft), /source document is unavailable/);
  assert.equal((await people('INVALID-SOURCE')).length, 0);
  draft = await save({
    ...ready('WRONG-ASSIGNEE'),
    application: { employerName: 'A', assigneeUserId: 'other' },
  });
  await assert.rejects(commit(draft), /matching company role/);
  assert.equal((await people('WRONG-ASSIGNEE')).length, 0);
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, caseworker.membershipId));
  await assert.rejects(
    onboardingCommand(caseworker, 'onboarding.get', { id: draft.id }),
    /access denied/
  );
});

test('onboarding readiness blocks contradictory salary totals and accepts a 5.5-day week', async () => {
  const data: any = ready('SALARY-CHECK');
  data.salaryTerms = {
    basicSalaryCents: 60000,
    fixedAllowanceCents: 5000,
    otherDeductionCents: 0,
    monthlySalaryCents: 50000,
    workingDays: 5.5,
  };
  const draft = await save(data);
  assert.ok(
    draft.readiness.issues.some(
      (issue: any) => issue.field === 'monthlySalaryCents'
    )
  );
  await assert.rejects(commit(draft), /Monthly salary must equal/);
  data.salaryTerms.monthlySalaryCents = 65000;
  const fixed = await onboardingCommand(admin, 'onboarding.save', {
    id: draft.id,
    version: draft.version,
    origin: 'passport',
    step: 'checklist',
    data,
  });
  assert.equal(fixed.readiness.ready, true);
  assert.equal(fixed.data.salaryTerms?.workingDays, 5.5);
});

test('single-source IPA keeps manually reviewed CPF number in its immutable submission snapshot', async () => {
  const data: any = ready('CPF-SINGLE');
  data.application.ipaExpiry = '2030-04-05';
  data.application.cpfNumber = 'MANUAL-CPF';
  data.checklist.push({
    key: 'reference',
    title: 'Reference',
    status: 'deferred',
    notes: 'Will supply later',
  });
  const draft = await save(data, 'ipa');
  const restored: any = await onboardingCommand(admin, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(restored.data.application.cpfNumber, 'MANUAL-CPF');
  const result = await commit(draft);
  const [application] = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.id, result.applicationId));
  assert.equal(
    JSON.parse(application.snapshotJson!).application.cpfNumber,
    'MANUAL-CPF'
  );
  await coreCommand(admin, 'application.save', {
    id: application.id,
    version: application.version,
    notes: 'Later administrative edit',
  });
  const [after] = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.id, result.applicationId));
  assert.equal(after.snapshotJson, application.snapshotJson);
  const beforeRows = await db()
    .select()
    .from(hrApplicationSnapshot)
    .where(eq(hrApplicationSnapshot.applicationId, application.id));
  const supplement = await coreCommand(admin, 'record.save', {
    personId: result.personId,
    applicationId: application.id,
    kind: 'salary_terms',
    title: 'Later manual terms',
    detailsJson: { basicSalaryCents: 100000 },
  });
  const [afterSupplement] = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.id, application.id));
  const afterRows = await db()
    .select()
    .from(hrApplicationSnapshot)
    .where(eq(hrApplicationSnapshot.applicationId, application.id));
  assert.equal(afterSupplement.snapshotJson, application.snapshotJson);
  assert.deepEqual(afterRows, beforeRows);
  const [audit] = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.entityId, supplement.id));
  assert.equal(audit.action, 'record.save');
  assert.equal(audit.actorUserId, admin.userId);
  assert.ok(audit.recordedAt > 0);
});

test('existing personnel can receive a separate application without creating a duplicate, but the onboarding draft remains unlinked', async () => {
  const passport = 'LINK-EXISTING-2035';
  const existing: any = await coreCommand(admin, 'person.save', {
    fullName: 'Existing worker',
    passportNumber: passport,
  });
  const draft = await save(ready(passport));
  await assert.rejects(
    commit(draft),
    /person with this passport or FIN already exists/i
  );
  const saved: any = await onboardingCommand(admin, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(saved.status, 'draft');
  assert.equal(saved.personId, null);
  const application: any = await coreCommand(admin, 'application.save', {
    personId: existing.id,
    employerName: 'Onboarding Company',
  });
  assert.equal(application.personId, existing.id);
  const samePeople = await db()
    .select()
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, company.id),
        eq(hrPerson.passportNumber, passport)
      )
    );
  assert.equal(samePeople.length, 1);
  assert.equal(samePeople[0].id, existing.id);
  await assert.rejects(
    coreCommand(other, 'application.save', {
      personId: existing.id,
      employerName: 'Other Company',
    }),
    /not found|access/i
  );
  const savedAfter: any = await onboardingCommand(admin, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(savedAfter.status, 'draft');
  assert.equal(savedAfter.personId, null);
});

for (const operation of ['get', 'list'] as const)
  test(`onboarding ${operation} does not disclose drafts after permission is revoked while reading`, async () => {
    const { hrTenantRolePolicy } =
      await import('../src/config/db/hr-tenant-templates-schema');
    const ownerId = randomUUID(),
      hrId = randomUUID();
    for (const id of [ownerId, hrId])
      await db()
        .insert(user)
        .values({
          id,
          name: 'Synthetic read race',
          email: `${id}@example.test`,
        });
    const c = await createCompany(ownerId, {
        name: 'Synthetic onboarding read race',
      }),
      owner = await getContext(ownerId, c.id);
    await coreCommand(owner, 'member.save', {
      email: `${hrId}@example.test`,
      role: 'hr',
      active: true,
    });
    const actor = await getContext(hrId, c.id);
    const draft: any = await onboardingCommand(owner, 'onboarding.save', {
      origin: 'passport',
      step: 'checklist',
      data: ready(`RACE-${randomUUID()}`),
    });
    const database = db(),
      originalSelect = database.select;
    let injected = false;
    database.select = function (...args: any[]) {
      const builder = originalSelect.apply(database, args),
        originalFrom = builder.from;
      builder.from = function (table: unknown) {
        const query = originalFrom.call(builder, table);
        if (table === hrOnboardingDraft) {
          const originalThen = query.then;
          query.then = function (resolve: any, reject: any) {
            return originalThen
              .call(
                query,
                async (rows: any[]) => {
                  if (!injected) {
                    injected = true;
                    const now = Date.now();
                    await database.insert(hrTenantRolePolicy).values({
                      id: randomUUID(),
                      companyId: c.id,
                      role: 'hr',
                      permissionsJson: '[]',
                      version: 1,
                      createdAt: now,
                      updatedAt: now,
                    });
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
        operation === 'get'
          ? onboardingCommand(actor, 'onboarding.get', { id: draft.id })
          : getOnboardingDrafts(actor),
        /changed|permission/i
      );
      assert.equal(injected, true);
    } finally {
      database.select = originalSelect;
    }
    await assert.rejects(
      onboardingCommand(await getContext(hrId, c.id), 'onboarding.get', {
        id: draft.id,
      }),
      /permission/i
    );
    assert.equal(
      (await onboardingCommand(owner, 'onboarding.get', { id: draft.id })).id,
      draft.id
    );
  });

for (const operation of ['save', 'commit'] as const)
  test(`onboarding ${operation} does not return personal details after post-commit revocation`, async () => {
    const { hrTenantRolePolicy } =
      await import('../src/config/db/hr-tenant-templates-schema');
    const ownerId = randomUUID(),
      hrId = randomUUID();
    for (const id of [ownerId, hrId])
      await db()
        .insert(user)
        .values({
          id,
          name: 'Synthetic write race',
          email: `${id}@example.test`,
        });
    const c = await createCompany(ownerId, {
        name: 'Synthetic onboarding write race',
      }),
      owner = await getContext(ownerId, c.id);
    await coreCommand(owner, 'member.save', {
      email: `${hrId}@example.test`,
      role: 'hr',
      active: true,
    });
    const actor = await getContext(hrId, c.id),
      data = ready(`WRITE-${randomUUID().slice(0, 20)}`),
      draft: any = await onboardingCommand(owner, 'onboarding.save', {
        origin: 'passport',
        step: 'checklist',
        data,
      });
    const database = db(),
      originalBatch = database.batch;
    let injected = false;
    database.batch = async function (...args: any[]) {
      const result = await originalBatch.apply(this, args);
      if (!injected) {
        injected = true;
        const now = Date.now();
        await database.insert(hrTenantRolePolicy).values({
          id: randomUUID(),
          companyId: c.id,
          role: 'hr',
          permissionsJson: '[]',
          version: 1,
          createdAt: now,
          updatedAt: now,
        });
      }
      return result;
    };
    try {
      const write =
        operation === 'save'
          ? onboardingCommand(actor, 'onboarding.save', {
              id: draft.id,
              version: draft.version,
              origin: 'passport',
              step: 'checklist',
              data,
            })
          : onboardingCommand(actor, 'onboarding.commit', {
              id: draft.id,
              version: draft.version,
            });
      await assert.rejects(write, /changed|permission/i);
      assert.equal(injected, true);
    } finally {
      database.batch = originalBatch;
    }
    const stored: any = await onboardingCommand(owner, 'onboarding.get', {
      id: draft.id,
    });
    assert.equal(stored.status, operation === 'commit' ? 'committed' : 'draft');
    assert.equal(stored.version, draft.version + 1);
    if (operation === 'commit') {
      const applications = await db()
        .select()
        .from(hrApplication)
        .where(
          and(
            eq(hrApplication.companyId, c.id),
            eq(hrApplication.id, stored.applicationId)
          )
        );
      assert.equal(applications.length, 1);
      const recovered: any = await onboardingCommand(
        owner,
        'onboarding.commit',
        { id: draft.id, version: draft.version }
      );
      assert.equal(recovered.applicationId, stored.applicationId);
    }
    await assert.rejects(
      onboardingCommand(await getContext(hrId, c.id), 'onboarding.get', {
        id: draft.id,
      }),
      /permission/i
    );
  });

test('onboarding original download refuses data after access is revoked during metadata read', async () => {
  const { hrTenantRolePolicy } =
    await import('../src/config/db/hr-tenant-templates-schema');
  const { downloadOnboardingFile } =
    await import('../src/server/hr/onboarding-files');
  const { writePrivateFile, deletePrivateFile } =
    await import('../src/server/hr/private-files');
  const ownerId = randomUUID(),
    hrId = randomUUID(),
    fileId = randomUUID(),
    storageKey = randomUUID();
  for (const id of [ownerId, hrId])
    await db()
      .insert(user)
      .values({ id, name: 'Synthetic file race', email: `${id}@example.test` });
  const c = await createCompany(ownerId, {
      name: 'Synthetic source access race',
    }),
    owner = await getContext(ownerId, c.id);
  await coreCommand(owner, 'member.save', {
    email: `${hrId}@example.test`,
    role: 'hr',
    active: true,
  });
  const actor = await getContext(hrId, c.id),
    draft: any = await onboardingCommand(owner, 'onboarding.save', {
      origin: 'passport',
      step: 'checklist',
      data: ready(`FILE-${randomUUID()}`),
    });
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);
  await writePrivateFile(storageKey, bytes);
  try {
    await db()
      .insert(hrOnboardingFile)
      .values({
        id: fileId,
        companyId: c.id,
        draftId: draft.id,
        filename: 'synthetic.png',
        mime: 'image/png',
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        storageKey,
        kind: 'passport',
        createdBy: ownerId,
        createdAt: Date.now(),
      });
    await db()
      .update(hrOnboardingDraft)
      .set({ sourceFileId: fileId, version: draft.version + 1 })
      .where(eq(hrOnboardingDraft.id, draft.id));
    const normal = await downloadOnboardingFile(actor, draft.id);
    assert.deepEqual(new Uint8Array(await normal.arrayBuffer()), bytes);
    const { Route: fileRoute } =
      await import('../src/routes/api/hr/onboarding-file');
    const { getAuth } = await import('../src/core/auth');
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: hrId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
    const getFile = (credential: string) =>
      (fileRoute.options as any).server.handlers.GET({
        request: new Request(
          `http://localhost:3000/api/hr/onboarding-file?${new URLSearchParams({ companyId: c.id, draftId: draft.id })}`,
          { headers: { cookie: credential } }
        ),
      });
    assert.equal((await getFile('')).status, 401);
    const allowed = await getFile(cookie);
    assert.equal(allowed.status, 200);
    assert.match(allowed.headers.get('cache-control') ?? '', /no-store/);
    assert.deepEqual(new Uint8Array(await allowed.arrayBuffer()), bytes);
    const database = db(),
      originalSelect = database.select;
    let injected = false;
    database.select = function (...args: any[]) {
      const builder = originalSelect.apply(database, args),
        originalFrom = builder.from;
      builder.from = function (table: unknown) {
        const query = originalFrom.call(builder, table);
        if (table === hrOnboardingFile) {
          const originalThen = query.then;
          query.then = function (resolve: any, reject: any) {
            return originalThen
              .call(
                query,
                async (rows: any[]) => {
                  if (!injected) {
                    injected = true;
                    const now = Date.now();
                    await database.insert(hrTenantRolePolicy).values({
                      id: randomUUID(),
                      companyId: c.id,
                      role: 'hr',
                      permissionsJson: '[]',
                      version: 1,
                      createdAt: now,
                      updatedAt: now,
                    });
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
      const response = await getFile(cookie);
      assert.equal(response.status, 409);
      assert.notEqual(response.headers.get('content-type'), 'image/png');
      assert.equal(injected, true);
    } finally {
      database.select = originalSelect;
    }
    await assert.rejects(
      downloadOnboardingFile(await getContext(hrId, c.id), draft.id),
      /permission/i
    );
    assert.equal((await getFile(cookie)).status, 403);
  } finally {
    await deletePrivateFile(storageKey);
  }
});

test('explicitly reviewed existing-person onboarding archives the draft without overwriting the person', async () => {
  const existing: any = await coreCommand(admin, 'person.save', {
    fullName: 'Original profile name',
    passportNumber: 'LINK-IPA-2036',
    passportExpiry: '2029-01-01',
    homeRegion: 'Original region',
    payslipLocale: 'bn',
  });
  const data: any = ready('LINK-IPA-2036');
  data.person.homeRegion = 'Tamil Nadu';
  data.person.payslipLocale = 'ta';
  data.application.ipaExpiry = '2035-01-01';
  data.checklist.push({
    key: 'reference',
    title: 'IPA reference',
    status: 'deferred',
    notes: 'Verify reference later',
  });
  data.salaryTerms = { basicSalaryCents: 110000, fixedAllowanceCents: 25000 };
  let draft = await save(data, 'ipa');
  const source = await syntheticPdfSource();
  await db().insert(hrOnboardingFile).values({
    id: 'link-test-file',
    companyId: company.id,
    draftId: draft.id,
    filename: 'synthetic.pdf',
    mime: 'application/pdf',
    size: source.size,
    sha256: source.sha256,
    storageKey: source.storageKey,
    kind: 'ipa_employer',
    createdBy: 'owner',
    createdAt: Date.now(),
  });
  await db()
    .update(hrOnboardingDraft)
    .set({ sourceFileId: 'link-test-file', version: draft.version + 1 })
    .where(eq(hrOnboardingDraft.id, draft.id));
  draft = await onboardingCommand(admin, 'onboarding.get', { id: draft.id });
  const link = {
    id: existing.id,
    version: existing.version,
    identityConfirmed: true,
    reason: 'Verified synthetic passport',
  };
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: draft.id,
      version: draft.version,
      existingPerson: { ...link, version: existing.version + 1 },
    }),
    /Person changed/
  );
  await assert.rejects(
    onboardingCommand(other, 'onboarding.commit', {
      id: draft.id,
      version: draft.version,
      existingPerson: link,
    }),
    /not found/i
  );
  const result: any = await onboardingCommand(admin, 'onboarding.commit', {
    id: draft.id,
    version: draft.version,
    existingPerson: link,
  });
  assert.equal(result.personId, existing.id);
  const [personAfter] = await db()
    .select()
    .from(hrPerson)
    .where(eq(hrPerson.id, existing.id));
  assert.equal(personAfter.fullName, 'Original profile name');
  assert.equal(personAfter.passportExpiry, '2029-01-01');
  assert.equal(personAfter.homeRegion, 'Original region');
  assert.equal(personAfter.payslipLocale, 'bn');
  assert.equal(personAfter.version, existing.version);
  const [application] = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.id, result.applicationId));
  const snapshot = JSON.parse(application.snapshotJson!);
  assert.equal(snapshot.person.id, existing.id);
  assert.equal(snapshot.reviewedPerson.fullName, 'Fictional Worker');
  assert.equal(snapshot.reviewedPerson.homeRegion, 'Tamil Nadu');
  assert.equal(snapshot.reviewedPerson.payslipLocale, 'ta');
  assert.equal(snapshot.existingPersonLink.reason, link.reason);
  const audit = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.entityId, draft.id),
        eq(hrAuditLog.action, 'onboarding.commit')
      )
    );
  assert.equal(audit.length, 1);
  assert.equal(audit[0].reason, link.reason);
  assert.equal(
    (
      await db()
        .select()
        .from(hrApplicationSnapshot)
        .where(eq(hrApplicationSnapshot.applicationId, application.id))
    ).length,
    1
  );
  const records = await db()
    .select()
    .from(hrRecord)
    .where(eq(hrRecord.applicationId, application.id));
  assert.ok(records.some((r: any) => r.kind === 'salary_terms'));
  assert.ok(
    (
      await db()
        .select()
        .from(hrTask)
        .where(eq(hrTask.applicationId, application.id))
    ).length > 0
  );
  const [doc] = await db()
    .select()
    .from(hrDocument)
    .where(eq(hrDocument.id, result.documentId));
  assert.equal(doc.personId, existing.id);
  assert.equal(doc.applicationId, application.id);
  const retry: any = await onboardingCommand(admin, 'onboarding.commit', {
    id: draft.id,
    version: draft.version,
    existingPerson: link,
  });
  assert.equal(retry.applicationId, result.applicationId);
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: draft.id,
      version: draft.version,
      existingPerson: { ...link, id: 'different-person' },
    }),
    /another person/
  );
});

test('existing-person onboarding rejects conflicting identities and a profile changed after precheck', async () => {
  const existing: any = await coreCommand(admin, 'person.save', {
    fullName: 'Existing profile',
    passportNumber: 'LINK-RACE',
    fin: 'FIN-ORIGINAL',
  });
  const wrong: any = ready('LINK-RACE');
  wrong.person.fin = 'FIN-DIFFERENT';
  const wrongDraft = await save(wrong);
  const link = {
    id: existing.id,
    version: existing.version,
    identityConfirmed: true,
    reason: 'Verified identity manually',
  };
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: wrongDraft.id,
      version: wrongDraft.version,
      existingPerson: link,
    }),
    /Identity numbers do not confirm/
  );
  const draft = await save(ready('LINK-RACE'));
  const foreignPerson: any = await coreCommand(other, 'person.save', {
    fullName: 'Foreign person',
    passportNumber: 'LINK-RACE',
  });
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: draft.id,
      version: draft.version,
      existingPerson: {
        ...link,
        id: foreignPerson.id,
        version: foreignPerson.version,
      },
    }),
    /not found in this company/i
  );
  await assert.rejects(
    onboardingCommand(finance, 'onboarding.commit', {
      id: draft.id,
      version: draft.version,
      existingPerson: link,
    }),
    /permission denied/i
  );
  const q = db();
  const originalBatch = q.batch;
  let intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = originalBatch;
    intercepted = true;
    await q
      .update(hrPerson)
      .set({ version: existing.version + 1, fullName: 'Changed concurrently' })
      .where(eq(hrPerson.id, existing.id));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(
      onboardingCommand(admin, 'onboarding.commit', {
        id: draft.id,
        version: draft.version,
        existingPerson: link,
      }),
      /Person changed/
    );
  } finally {
    q.batch = originalBatch;
  }
  assert.equal(intercepted, true);
  const [after] = await q
    .select()
    .from(hrOnboardingDraft)
    .where(eq(hrOnboardingDraft.id, draft.id));
  assert.equal(after.status, 'draft');
  assert.equal(
    (
      await q
        .select()
        .from(hrApplication)
        .where(eq(hrApplication.personId, existing.id))
    ).length,
    0
  );
});
