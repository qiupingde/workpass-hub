import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = resolve('work/business-journey-20261029/onboarding-link-http-qa');
const f = JSON.parse(
  readFileSync(resolve(dir, 'private-fixture.json'), 'utf8')
);
if (
  !f.environment.DATABASE_URL.replaceAll('\\', '/').includes(
    '/onboarding-link-http-qa/synthetic.db'
  )
)
  throw Error('Wrong isolated DB');
const entry = resolve('.output/server/index.mjs');
const server = spawn(process.execPath, [entry], {
  env: { ...process.env, ...f.environment, HOST: '127.0.0.1', PORT: '3524' },
  cwd: dir,
  stdio: 'inherit',
  windowsHide: true,
});
server.on('exit', (code) => process.exit(code ?? 1));
for (const s of ['SIGINT', 'SIGTERM'])
  process.on(s, () => {
    server.kill();
    process.exit(0);
  });
