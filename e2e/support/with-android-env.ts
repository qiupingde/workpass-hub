// Usage: tsx e2e/support/with-android-env.ts <command> [args...]
import { execFileSync } from 'node:child_process';

import { androidEnv } from './android-env';

const [cmd, ...args] = process.argv.slice(2);
try {
  execFileSync(cmd, args, {
    stdio: 'inherit',
    env: { ...process.env, ...androidEnv },
  });
} catch (e: any) {
  process.exit(e.status ?? 1);
}
