// Seeds one isolated company per e2e suite, with one signed-in account for
// each company role. Called per spec file by fixtures.ts (seedSuite).
//
//   tsx e2e/support/with-e2e-env.ts node --import tsx e2e/support/seed.ts suiteA suiteB ...
//
// Writes E2E_SEED_OUT (default work/e2e/state.json):
//   { runId, origin, suites: { [name]: { companyId, companyName, actors } }, loner }
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

import { E2E_ORIGIN, E2E_STATE } from './env';

const { envConfigs } = await import('../../src/config');
assert.ok(
  envConfigs.database_url.startsWith('file:work/e2e/'),
  'Refusing to seed anything except the isolated e2e database'
);
const { db } = await import('../../src/core/db');
const { user, session } = await import('../../src/config/db/schema');
const { getAuth } = await import('../../src/core/auth');
const { createCompany, coreCommand, getContext } =
  await import('../../src/modules/hr/core');

export const COMPANY_ROLES = [
  'admin',
  'hr',
  'caseworker',
  'finance',
  'foreman',
] as const;

const runId = randomUUID().slice(0, 6);
const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
  .name;

async function account(key: string, label: string) {
  const id = `e2e-${runId}-${key}`;
  const email = `${id}@example.test`.toLowerCase();
  const name = `E2E ${label} ${runId}`;
  await db().insert(user).values({ id, email, name, emailVerified: true });
  const token = randomUUID() + randomUUID();
  await db()
    .insert(session)
    .values({
      id: randomUUID(),
      token,
      userId: id,
      expiresAt: new Date(Date.now() + 2 * 86400000),
    });
  const signature = createHmac('sha256', envConfigs.auth_secret)
    .update(token)
    .digest('base64');
  return {
    id,
    email,
    name,
    cookies: [
      {
        name: cookieName,
        value: encodeURIComponent(token + '.' + signature),
        url: E2E_ORIGIN,
      },
    ],
  };
}

const suites: Record<string, any> = {};
for (const suite of process.argv.slice(2)) {
  const actors: Record<string, any> = {};
  for (const role of COMPANY_ROLES)
    actors[role] = {
      role,
      ...(await account(`${suite}-${role}`, `${suite} ${role}`)),
    };
  const companyName = `E2E ${suite} ${runId}`;
  const company = await createCompany(actors.admin.id, {
    name: companyName,
    uen: '202600001E',
    cpfNumber: '202600001E-PTE-01',
  });
  const admin = await getContext(actors.admin.id, company.id);
  for (const role of COMPANY_ROLES.filter((r) => r !== 'admin'))
    await coreCommand(admin, 'member.save', {
      email: actors[role].email,
      role,
    });
  suites[suite] = { companyId: company.id, companyName, actors };
}
// An account with no company: exercises the first-run "create company" flow.
const loner = await account('loner', 'loner');

writeFileSync(
  process.env.E2E_SEED_OUT || E2E_STATE,
  JSON.stringify({ runId, origin: E2E_ORIGIN, suites, loner }, null, 2),
  { mode: 0o600 }
);
console.log(`seeded ${Object.keys(suites).length} suites, run ${runId}`);
process.exit(0);
