/** Isolated synthetic candidate only; refuses to reuse an existing database. */
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createClient } from '@libsql/client';
import { hashPassword } from 'better-auth/crypto';

const dir = resolve('work/payment-review-browser-qa');
await mkdir(dir, { recursive: true });
const database = resolve(dir, 'synthetic.db').replaceAll('\\', '/');
try {
  await access(database);
  throw Error('Refusing to overwrite existing fixture');
} catch (e: any) {
  if (e.code !== 'ENOENT') throw e;
}
const origin = 'http://127.0.0.1:3591';
const environment = {
  NODE_ENV: 'test',
  HR_PAYMENT_REVIEW_CANDIDATE: '1',
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${database}`,
  AUTH_SECRET: randomBytes(32).toString('hex'),
  AUTH_URL: origin,
  VITE_APP_URL: origin,
  CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  AUTH_TRUSTED_ORIGINS: origin,
};
Object.assign(process.env, environment);
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=src/config/db/schema.sqlite.ts',
    `--url=${environment.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const client = createClient({ url: environment.DATABASE_URL });
for (const path of [
  'migrations/candidates/0056_payment_review_candidate.sql',
  'migrations/candidates/0057_bank_inflight_review_candidate.sql',
])
  for (const statement of (await readFile(path, 'utf8')).split(
    '--> statement-breakpoint'
  ))
    if (statement.trim()) await client.execute(statement.trim());
client.close();
const { db } = await import('../../src/core/db');
const { user, account } = await import('../../src/config/db/schema');
const { hrPayroll } = await import('../../src/config/db/hr-operations-schema');
const { createCompany, getContext, coreCommand } =
  await import('../../src/modules/hr/core');
const { savePaymentReviewModeCandidate } =
  await import('../../src/modules/hr/operations/payment-review-mode-candidate');
const { createPaymentReviewCandidate } =
  await import('../../src/modules/hr/operations/payment-review-candidate');
const password = randomBytes(16).toString('base64url') + 'Aa1!';
for (const id of ['synthetic-maker', 'synthetic-checker']) {
  const email = `${id}@example.test`;
  await db().insert(user).values({ id, name: id, email, emailVerified: true });
  await db()
    .insert(account)
    .values({
      id: id + '-auth',
      accountId: id,
      userId: id,
      providerId: 'credential',
      password: await hashPassword(password),
    });
}
const company = await createCompany('synthetic-maker', {
  name: 'Synthetic Payment Review Company',
});
const maker = await getContext('synthetic-maker', company.id);
await coreCommand(maker, 'member.save', {
  email: 'synthetic-checker@example.test',
  role: 'finance',
});
const person = await coreCommand(maker, 'person.save', {
  fullName: 'Synthetic Payee',
  status: 'active',
});
const payrollId = randomUUID();
await db().insert(hrPayroll).values({
  id: payrollId,
  companyId: company.id,
  personId: person.id,
  period: '2020-01',
  grossCents: 10000,
  status: 'approved',
  createdBy: maker.userId,
  createdAt: Date.now(),
  updatedAt: Date.now(),
});
await savePaymentReviewModeCandidate(maker, {
  enabled: true,
  version: 0,
  reason: 'Synthetic test',
  idempotencyKey: randomUUID(),
});
const candidate = await createPaymentReviewCandidate(maker, {
  payrollId,
  version: 1,
  amountCents: 6000,
  paidOn: '2020-02-01',
  method: 'bank',
  reference: 'Synthetic only',
  idempotencyKey: randomUUID(),
});
await writeFile(
  resolve(dir, 'private-fixture.json'),
  JSON.stringify({
    synthetic: true,
    origin,
    environment,
    companyId: company.id,
    payrollId,
    candidateId: candidate.id,
    password,
  }),
  { mode: 0o600 }
);
console.log('Synthetic payment review fixture created.');
process.exit(0);
