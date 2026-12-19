import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client';
import { hashPassword } from 'better-auth/crypto';

import { applyD1Migrations } from '../../tests/helpers/d1-migrations';

const dir = resolve(
  'work/payroll-claim-setting-browser',
  'run-' + randomUUID()
);
await mkdir(dir, { recursive: true });
const origin = 'http://127.0.0.1:3591';
const environment = {
  NODE_ENV: 'test',
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file:' + resolve(dir, 'synthetic.db').replaceAll('\\', '/'),
  AUTH_SECRET: randomBytes(32).toString('hex'),
  CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  AUTH_URL: origin,
  VITE_APP_URL: origin,
  AUTH_TRUSTED_ORIGINS: origin,
  BETTER_AUTH_TRUSTED_ORIGINS: origin,
  HR_PAYROLL_CLAIM_SOURCES_ENABLED: 'true',
};
Object.assign(process.env, environment);
const c = createClient({ url: environment.DATABASE_URL });
await applyD1Migrations(c);
c.close();
const { db } = await import('../../src/core/db');
const { user, account } = await import('../../src/config/db/schema');
const { createCompany } = await import('../../src/modules/hr/core');
const userId = randomUUID(),
  email = 'admin@setting-browser.example.test',
  password = 'Synthetic-Setting-Browser-Only!';
await db()
  .insert(user)
  .values({ id: userId, name: 'Synthetic Admin', email, emailVerified: true });
await db()
  .insert(account)
  .values({
    id: randomUUID(),
    accountId: userId,
    userId,
    providerId: 'credential',
    password: await hashPassword(password),
  });
const company = await createCompany(userId, { name: 'Synthetic Company' });
await writeFile(
  resolve(dir, 'fixture.json'),
  JSON.stringify({
    synthetic: true,
    origin,
    environment,
    email,
    password,
    companyId: company.id,
  }),
  { flag: 'wx' }
);
console.log(dir);
await db().$client.close();
