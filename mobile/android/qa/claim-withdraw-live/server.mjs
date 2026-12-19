import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const withAttachment = process.env.QA_WITH_ATTACHMENT === '1';
const withPending = process.env.QA_WITH_PENDING === '1';
if (withAttachment && withPending) throw Error('Choose one fixture mode');
const runName = process.env.QA_FIXTURE_NAME;
if (runName && !/^claim-withdraw-ui-\d{8}(?:-[a-z0-9]{1,12})?$/.test(runName))
  throw Error('Invalid isolated fixture name');
const root = process.cwd();
const name =
  runName ??
  (withPending
    ? 'claim-discard-upload-v2-live'
    : withAttachment
      ? 'claim-withdraw-attachment-v3-live'
      : 'claim-withdraw-live');
const directory = resolve(root, 'work/business-journey-20261029', name);
const fixture = JSON.parse(
  readFileSync(resolve(directory, 'private-fixture.json'), 'utf8')
);
if (!fixture.environment.DATABASE_URL.endsWith(`/${name}/synthetic.db`))
  throw Error('Wrong test database');
const child = spawn(
  process.execPath,
  [
    resolve(root, 'node_modules/vite/bin/vite.js'),
    root,
    '--host',
    '127.0.0.1',
    '--port',
    '3488',
    '--strictPort',
    '--mode',
    'test',
  ],
  {
    env: { ...process.env, ...fixture.environment },
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
  }
);
child.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    child.kill();
    process.exit(0);
  });
