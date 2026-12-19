// Runs once per `playwright test`: makes sure the isolated e2e database has
// the current schema and RBAC roles. Data from earlier runs is kept; every
// spec file seeds its own fresh company (see fixtures.ts), so runs never
// collide. `pnpm test:e2e:reset` wipes work/e2e/ for a clean slate.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

import { E2E_DIR, e2eEnv, PLATFORM_ADMIN } from './env';

export default function globalSetup() {
  mkdirSync(`${E2E_DIR}/suites`, { recursive: true });
  // Set when several runs share one already-prepared database.
  if (process.env.E2E_SKIP_SETUP === '1') return;
  const env = { ...process.env, ...e2eEnv };
  const run = (args: string[]) =>
    execFileSync(process.execPath, args, { env, stdio: 'pipe' });
  run([
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--config=drizzle.config.ts',
    '--force',
  ]);
  run([
    '--import',
    'tsx',
    'scripts/init-rbac.ts',
    `--admin-email=${PLATFORM_ADMIN.email}`,
    `--admin-password=${PLATFORM_ADMIN.password}`,
  ]);
}
