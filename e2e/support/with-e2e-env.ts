// Usage: tsx e2e/support/with-e2e-env.ts <command> [args...]
// Runs a command with the isolated e2e environment (overrides any .env file).
import { execFileSync } from 'node:child_process';

import { e2eEnv } from './env';

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) throw new Error('No command');
try {
  execFileSync(cmd, args, {
    stdio: 'inherit',
    env: { ...process.env, ...e2eEnv },
  });
} catch (e: any) {
  process.exit(e.status ?? 1);
}
