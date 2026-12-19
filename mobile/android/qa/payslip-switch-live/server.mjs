import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const f = JSON.parse(
  readFileSync(
    'work/business-journey-20261029/payslip-switch-live/private-fixture.json',
    'utf8'
  )
);
if (!f.environment.DATABASE_URL.includes('/payslip-switch-live/synthetic.db'))
  throw Error('Wrong test database');
const child = spawn(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    '--host',
    '127.0.0.1',
    '--port',
    '3487',
    '--strictPort',
    '--mode',
    'test',
  ],
  {
    env: { ...process.env, ...f.environment },
    stdio: 'inherit',
    windowsHide: true,
  }
);
child.on('exit', (code) => process.exit(code ?? 1));
for (const sig of ['SIGINT', 'SIGTERM'])
  process.on(sig, () => {
    child.kill();
    process.exit(0);
  });
