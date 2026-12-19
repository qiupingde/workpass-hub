import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = resolve('work/personnel-code-browser-qa');
const fixture = JSON.parse(
  readFileSync(resolve(dir, 'private-fixture.json'), 'utf8')
);
if (
  !fixture.synthetic ||
  !fixture.environment.DATABASE_URL.replaceAll('\\', '/').endsWith(
    '/personnel-code-browser-qa/synthetic.db'
  )
)
  throw new Error('Wrong fixture');
const server = spawn(process.execPath, [resolve('.output/server/index.mjs')], {
  env: {
    ...process.env,
    ...fixture.environment,
    HOST: '127.0.0.1',
    PORT: '3588',
  },
  cwd: dir,
  stdio: 'inherit',
  windowsHide: true,
});
server.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    server.kill();
    process.exit(0);
  });
