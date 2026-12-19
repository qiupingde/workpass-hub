import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const tag = process.env.PROJECT_TIME_QA_TAG || 'default';
if (!/^[a-z0-9-]{1,32}$/.test(tag)) throw new Error('Invalid QA tag');
const dir = resolve('work/business-journey-20261029/project-time-http-qa', tag);
const f = JSON.parse(
  readFileSync(resolve(dir, 'private-fixture.json'), 'utf8')
);
if (
  f.environment.DATABASE_URL !==
    'file:' + resolve(dir, 'synthetic.db').replaceAll('\\', '/') ||
  f.environment.AUTH_URL !== 'http://127.0.0.1:3523'
)
  throw Error('Wrong isolated DB');
const entry = resolve('.output/server/index.mjs');
const server = spawn(process.execPath, [entry], {
  env: { ...process.env, ...f.environment, HOST: '127.0.0.1', PORT: '3523' },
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
