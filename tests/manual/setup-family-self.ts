import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const tag = process.env.PROJECT_TIME_QA_TAG || '';
if (!/^family-[a-z0-9-]{1,25}$/.test(tag))
  throw new Error('Use an isolated family QA tag');
const dir = resolve('work/business-journey-20261029/project-time-http-qa', tag);
const fixture = JSON.parse(
  await readFile(resolve(dir, 'private-fixture.json'), 'utf8')
);
if (
  fixture.environment.DATABASE_URL !==
    'file:' + resolve(dir, 'synthetic.db').replaceAll('\\', '/') ||
  fixture.environment.AUTH_URL !== 'http://127.0.0.1:3523'
)
  throw new Error('Wrong isolated database');
Object.assign(process.env, fixture.environment);
const { getContext } = await import('../../src/modules/hr/core');
const { getFamilyPolicy, saveFamilyPolicy, changeFamilyMember } =
  await import('../../src/modules/hr/family/service');
const admin = await getContext('journey-admin', fixture.companyId);
if ((await getFamilyPolicy(admin)).version !== 0)
  throw new Error('Refusing to reuse initialized family fixture');
await saveFamilyPolicy(admin, { enabled: true, version: 0 });
await changeFamilyMember(admin, 'save', {
  personId: fixture.personId,
  name: 'Synthetic child',
  relation: 'child',
  birthDate: '2016-04-03',
  idempotencyKey: randomUUID(),
});
const archived = await changeFamilyMember(admin, 'save', {
  personId: fixture.personId,
  name: 'Archived synthetic',
  relation: 'other',
  birthDate: null,
  idempotencyKey: randomUUID(),
});
await changeFamilyMember(admin, 'archive', {
  personId: fixture.personId,
  id: archived.id,
  version: archived.version,
  idempotencyKey: randomUUID(),
});
console.log(
  JSON.stringify({
    synthetic: true,
    companyId: fixture.companyId,
    employeeNumber: 'WK-1001',
  })
);
