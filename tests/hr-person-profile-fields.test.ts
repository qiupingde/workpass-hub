import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-profile-fields-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-profile-test-secret',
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
const dispose =
  process.env.HR_PROFILE_D1 === '1'
    ? await (
        await import('./helpers/local-d1')
      ).useLocalD1(dir, process.env.DATABASE_URL!)
    : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { createCompany, getContext, coreCommand, getWorkspace } =
  await import('../src/modules/hr/core');
for (const id of ['owner', 'foreign', 'finance', 'foreman', 'worker'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@profile.example.test` });
const a = await createCompany('owner', { name: 'Synthetic A' }),
  b = await createCompany('foreign', { name: 'Synthetic B' });
const admin = await getContext('owner', a.id),
  other = await getContext('foreign', b.id);
const person = await coreCommand(admin, 'person.save', {
  fullName: 'Synthetic Worker',
  personnelCode: 'SYN001',
  detailsJson: { legacyNote: 'keep' },
  chineseName: '样例',
  profileEmail: 'synthetic@example.test',
  homeCountryAddress: 'Synthetic overseas',
  singaporeAddress: 'Synthetic local',
  emergencyContactName: 'Synthetic contact',
  emergencyContactRelationship: 'Sibling',
  emergencyContactPhone: '+6500000000',
  fatherName: 'Synthetic father',
  motherName: 'Synthetic mother',
  previousEmployer: 'Synthetic employer',
  shoeSize: 'EU 42',
});
for (const role of ['finance', 'foreman', 'worker'])
  await coreCommand(admin, 'member.save', {
    email: `${role}@profile.example.test`,
    role: role === 'worker' ? 'employee' : role,
    personId: role === 'worker' ? person.id : null,
    active: true,
  });
const site = await coreCommand(admin, 'site.save', {
  name: 'Synthetic site',
  foremanUserId: 'foreman',
});
await coreCommand(admin, 'assignment.save', {
  personId: person.id,
  siteId: site.id,
  foremanUserId: 'foreman',
  startOn: '2020-01-01',
});
const finance = await getContext('finance', a.id),
  foreman = await getContext('foreman', a.id),
  worker = await getContext('worker', a.id);
after(async () => {
  if (dispose) await dispose();
  await cleanupHrTest(dir, dispose ? undefined : db());
});
test('profile fields persist, partial updates preserve data, own employee reads them', async () => {
  const updated = await coreCommand(admin, 'person.save', {
    id: person.id,
    version: person.version,
    occupation: 'Synthetic role',
  });
  assert.equal(updated.chineseName, '样例');
  assert.equal(updated.fatherName, 'Synthetic father');
  assert.equal(updated.emergencyContactPhone, '+6500000000');
  assert.deepEqual(JSON.parse(updated.detailsJson), { legacyNote: 'keep' });
  const self = (await getWorkspace(worker)).people.find(
    (r: any) => r.id === person.id
  );
  assert.equal(self?.motherName, 'Synthetic mother');
  assert.equal(self?.profileEmail, 'synthetic@example.test');
  assert.equal(self?.shoeSize, 'EU 42');
  const cleared = await coreCommand(admin, 'person.save', {
    id: person.id,
    version: updated.version,
    profileEmail: '',
  });
  assert.equal(cleared.profileEmail, '');
  assert.equal(cleared.previousEmployer, 'Synthetic employer');
});
test('restricted roles cannot read expanded personal profile or write it', async () => {
  for (const ctx of [finance, foreman]) {
    const row = (await getWorkspace(ctx)).people.find(
      (p: any) => p.id === person.id
    );
    assert.ok(row);
    for (const k of [
      'chineseName',
      'profileEmail',
      'homeCountryAddress',
      'singaporeAddress',
      'emergencyContactName',
      'emergencyContactRelationship',
      'emergencyContactPhone',
      'fatherName',
      'motherName',
      'previousEmployer',
      'shoeSize',
    ])
      assert.equal((row as any)[k], '');
    await assert.rejects(
      coreCommand(ctx, 'person.save', {
        id: person.id,
        version: 1,
        fullName: 'Synthetic Worker',
        fatherName: 'not allowed',
      })
    );
  }
  await assert.rejects(
    coreCommand(other, 'person.save', {
      id: person.id,
      version: 1,
      fullName: 'Synthetic Worker',
    })
  );
});
test('invalid email and oversize fields are rejected', async () => {
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      fullName: 'Bad email',
      profileEmail: 'invalid-email',
    })
  );
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      fullName: 'Too long',
      fatherName: 'x'.repeat(181),
    })
  );
});
test('optional shoe size preserves its system and obeys profile access', async () => {
  const created = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic shoe size',
    shoeSize: ' UK 8 ',
  });
  assert.equal(created.shoeSize, 'UK 8');
  const edited = await coreCommand(admin, 'person.save', {
    id: created.id,
    version: created.version,
    occupation: 'Synthetic',
  });
  assert.equal(edited.shoeSize, 'UK 8');
  const read = (await getWorkspace(admin)).people.find(
    (r: any) => r.id === created.id
  );
  assert.equal(read?.shoeSize, 'UK 8');
  await assert.rejects(
    coreCommand(admin, 'person.save', {
      id: created.id,
      version: edited.version,
      shoeSize: 'x'.repeat(41),
    })
  );
  await assert.rejects(
    coreCommand(other, 'person.save', {
      id: created.id,
      version: edited.version,
      shoeSize: 'EU 42',
    })
  );
  await assert.rejects(
    coreCommand(finance, 'person.save', {
      id: created.id,
      version: edited.version,
      shoeSize: 'EU 42',
    })
  );
  const financeRow = (await getWorkspace(finance)).people.find(
    (r: any) => r.id === created.id
  );
  assert.equal(financeRow?.shoeSize, '');
  const changed = await coreCommand(admin, 'person.save', {
    id: created.id,
    version: edited.version,
    shoeSize: 'EU 42',
  });
  assert.equal(changed.shoeSize, 'EU 42');
  const cleared = await coreCommand(admin, 'person.save', {
    id: created.id,
    version: changed.version,
    shoeSize: '',
  });
  assert.equal(cleared.shoeSize, '');
});
