import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const fixture = JSON.parse(
  readFileSync(
    resolve('work/payment-review-browser-qa/private-fixture.json'),
    'utf8'
  )
);
if (
  !fixture.synthetic ||
  !fixture.environment.DATABASE_URL.replaceAll('\\', '/').endsWith(
    '/payment-review-browser-qa/synthetic.db'
  ) ||
  fixture.origin !== 'http://127.0.0.1:3591'
)
  throw Error('Wrong isolated fixture');
const server = spawn(
  process.execPath,
  [
    resolve('node_modules/vite/bin/vite.js'),
    '--host',
    '127.0.0.1',
    '--port',
    '3591',
    '--strictPort',
  ],
  {
    env: { ...process.env, ...fixture.environment },
    stdio: 'inherit',
    windowsHide: true,
  }
);
server.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    server.kill();
    process.exit(0);
  });
