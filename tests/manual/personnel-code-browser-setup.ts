/** Creates a separate synthetic SQLite fixture; never overwrites an existing database. */
import { randomBytes } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client';
import { hashPassword } from 'better-auth/crypto';

import { applyD1Migrations } from '../helpers/d1-migrations';

const directory = resolve('work/personnel-code-browser-qa');
await mkdir(directory, { recursive: true });
const database = resolve(directory, 'synthetic.db').replaceAll('\\', '/');
try {
  await access(database);
  throw new Error('Refusing to overwrite a fixture');
} catch (error: any) {
  if (error.code !== 'ENOENT') throw error;
}
const origin = 'http://127.0.0.1:3588';
const environment = {
  NODE_ENV: 'test',
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${database}`,
  AUTH_SECRET: randomBytes(32).toString('hex'),
  AUTH_URL: origin,
  VITE_APP_URL: origin,
  CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  AUTH_TRUSTED_ORIGINS: origin,
};
Object.assign(process.env, environment);
const migrator = createClient({ url: environment.DATABASE_URL });
await applyD1Migrations(migrator);
migrator.close();
const { db } = await import('../../src/core/db');
const { user, account } = await import('../../src/config/db/schema');
const { createCompany, getContext, coreCommand } =
  await import('../../src/modules/hr/core');
const password = randomBytes(16).toString('base64url') + 'aA1!';
await db().insert(user).values({
  id: 'synthetic-owner',
  name: 'Synthetic HR',
  email: 'unicode-browser@example.test',
  emailVerified: true,
});
await db()
  .insert(account)
  .values({
    id: 'synthetic-credential',
    accountId: 'synthetic-owner',
    userId: 'synthetic-owner',
    providerId: 'credential',
    password: await hashPassword(password),
  });
const company = await createCompany('synthetic-owner', {
  name: 'Synthetic Unicode Company',
});
const ctx = await getContext('synthetic-owner', company.id);
await coreCommand(ctx, 'person.save', {
  fullName: 'Synthetic Existing Worker',
  personnelCode: 'ß624',
});
await writeFile(
  resolve(directory, 'private-fixture.json'),
  JSON.stringify({
    synthetic: true,
    environment,
    origin,
    companyId: company.id,
    email: 'unicode-browser@example.test',
    password,
  }),
  { mode: 0o600 }
);
console.log('Isolated synthetic fixture created.');
process.exit(0);
