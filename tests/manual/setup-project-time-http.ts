import { randomBytes } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client';
import { hashPassword } from 'better-auth/crypto';

import { applyD1Migrations } from '../helpers/d1-migrations';

const tag = process.env.PROJECT_TIME_QA_TAG || 'default';
if (!/^[a-z0-9-]{1,32}$/.test(tag)) throw new Error('Invalid QA tag');
const directory = resolve(
  'work/business-journey-20261029/project-time-http-qa',
  tag
);
await mkdir(directory, { recursive: true });
const database = resolve(directory, 'synthetic.db').replaceAll('\\', '/');
try {
  await access(database);
  throw new Error('Refusing to overwrite existing journey database');
} catch (error: any) {
  if (error.code !== 'ENOENT') throw error;
}
const origin = 'http://127.0.0.1:3523';
const environment = {
  NODE_ENV: 'test',
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file:' + database,
  AUTH_SECRET: randomBytes(32).toString('hex'),
  AUTH_URL: origin,
  VITE_APP_URL: origin,
  CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  AUTH_TRUSTED_ORIGINS: origin,
  BETTER_CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
};
Object.assign(process.env, environment);
const migrator = createClient({ url: environment.DATABASE_URL });
await applyD1Migrations(migrator);
migrator.close();
const { db } = await import('../../src/core/db');
const { user, account } = await import('../../src/config/db/schema');
const { createCompany, coreCommand, getContext } =
  await import('../../src/modules/hr/core');
const { issueEmployeeLogin } =
  await import('../../src/modules/hr/core/employee-login');
const password = 'Synthetic-Journey-Only-2026!';
const actors = [
  {
    id: 'journey-admin',
    name: '演练公司管理员',
    email: 'admin@journey.example.test',
    role: 'admin',
  },
  {
    id: 'journey-supervisor',
    name: '演练主管王工',
    email: 'supervisor@journey.example.test',
    role: 'foreman',
  },
  {
    id: 'journey-hr',
    name: '演练人事李经理',
    email: 'hr@journey.example.test',
    role: 'hr',
  },
  {
    id: 'journey-worker',
    name: '演练员工陈明',
    email: 'worker@journey.example.test',
    role: 'employee',
  },
];
const passwordHash = await hashPassword(password);
for (const actor of actors) {
  await db().insert(user).values({
    id: actor.id,
    name: actor.name,
    email: actor.email,
    emailVerified: true,
  });
  await db()
    .insert(account)
    .values({
      id: actor.id + '-credential',
      accountId: actor.id,
      userId: actor.id,
      providerId: 'credential',
      password: passwordHash,
    });
}
const company = await createCompany('journey-admin', {
  name: '业务动线演练公司（虚构）',
  publicCode: 'JOURNEY2026',
  directoryEnabled: true,
});
const admin = await getContext('journey-admin', company.id);
const person = await coreCommand(admin, 'person.save', {
  fullName: '演练员工陈明',
  status: 'active',
  personnelCode: 'WK-1001',
});
const supervisor = await coreCommand(admin, 'person.save', {
  fullName: 'Synthetic Supervisor',
  status: 'active',
  personnelCode: 'SUP-1001',
});
for (const actor of actors.slice(1)) {
  await coreCommand(admin, 'member.save', {
    email: actor.email,
    role: actor.role,
    personId:
      actor.id === 'journey-worker'
        ? person.id
        : actor.id === 'journey-supervisor'
          ? supervisor.id
          : null,
    active: true,
  });
}
await coreCommand(admin, 'employment.save', {
  personId: person.id,
  employerName: '业务动线演练公司（虚构）',
  startOn: '2026-01-01',
  status: 'active',
});
const site = await coreCommand(admin, 'site.save', {
  name: '演练甲工地',
  address: 'Synthetic site only',
  foremanUserId: 'journey-supervisor',
});
await coreCommand(admin, 'assignment.save', {
  personId: person.id,
  siteId: site.id,
  foremanUserId: 'journey-supervisor',
  startOn: '2026-01-01',
});
const supervisorLogin = await issueEmployeeLogin(admin, {
  personId: supervisor.id,
  version: supervisor.version,
  employeeNumber: 'SUP-1001',
});
const employeeLogin = await issueEmployeeLogin(admin, {
  personId: person.id,
  version: person.version,
  employeeNumber: 'WK-1001',
  idempotencyKey: 'journey-issue-worker-20261029',
});
await writeFile(
  resolve(directory, 'private-fixture.json'),
  JSON.stringify(
    {
      environment,
      password,
      actors,
      companyId: company.id,
      personId: person.id,
      siteId: site.id,
      employeeLogin,
      supervisorLogin,
    },
    null,
    2
  )
);
await writeFile(
  resolve(directory, 'fixture-summary.json'),
  JSON.stringify(
    {
      synthetic: true,
      origin,
      companyId: company.id,
      personId: person.id,
      actors: actors.map(({ email, ...actor }) => actor),
      employeeNumber: 'WK-1001',
      rulesConfigured: false,
    },
    null,
    2
  )
);
console.log(
  JSON.stringify({
    synthetic: true,
    companyId: company.id,
    personId: person.id,
    rulesConfigured: false,
  })
);
process.exit(0);
