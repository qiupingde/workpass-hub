import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { hashPassword } from 'better-auth/crypto';

const directory = resolve('work/business-journey-20261029/payslip-switch-live');
await mkdir(directory, { recursive: true });
const database = resolve(directory, 'synthetic.db').replaceAll('\\', '/');
try {
  await access(database);
  throw new Error('Refusing to overwrite existing journey database');
} catch (error: any) {
  if (error.code !== 'ENOENT') throw error;
}
const origin = 'http://127.0.0.1:3108';
const environment = {
  NODE_ENV: 'test',
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file:' + database,
  AUTH_SECRET: randomBytes(32).toString('hex'),
  AUTH_URL: origin,
  VITE_APP_URL: origin,
  CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  AUTH_TRUSTED_ORIGINS: origin + ',http://127.0.0.1:3108',
  BETTER_CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
};
Object.assign(process.env, environment);
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=src/config/db/schema.sqlite.ts',
    '--url=' + environment.DATABASE_URL,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const { db } = await import('../../../../src/core/db');
const { user, account } = await import('../../../../src/config/db/schema');
const { createCompany, coreCommand, getContext } =
  await import('../../../../src/modules/hr/core');
const { issueEmployeeLogin } =
  await import('../../../../src/modules/hr/core/employee-login');
const password = randomBytes(24).toString('base64url');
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
const hrPerson = await coreCommand(admin, 'person.save', {
  fullName: 'Synthetic HR',
  status: 'active',
  personnelCode: 'HR-1001',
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
          : actor.id === 'journey-hr'
            ? hrPerson.id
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
await issueEmployeeLogin(admin, {
  personId: hrPerson.id,
  version: hrPerson.version,
  employeeNumber: 'HR-1001',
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
