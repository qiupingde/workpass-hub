import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

const mode = process.env.NODE_ENV || 'development';
for (const file of [
  `.env.${mode}.local`,
  `.env.${mode}`,
  '.env.local',
  '.env',
]) {
  if (!existsSync(file)) continue;
  for (const [key, value] of Object.entries(
    parseEnv(readFileSync(file, 'utf8'))
  )) {
    if (!process.env[key]) process.env[key] = value;
  }
}
if ((process.env.FACE_SERVICE_TOKEN || '').length < 32) {
  console.error(
    'Set FACE_SERVICE_TOKEN to the same random value (at least 32 characters) used by the HR backend.'
  );
  process.exit(1);
}
const python = resolve(
  'work/face-verifier/venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'
);
if (!existsSync(python)) {
  console.error(
    'Create the face-verifier virtual environment and download its models first; see services/face-verifier/README.md.'
  );
  process.exit(1);
}
const child = spawn(
  python,
  [
    '-m',
    'uvicorn',
    'app:create_app',
    '--factory',
    '--app-dir',
    'services/face-verifier',
    '--host',
    '127.0.0.1',
    '--port',
    '8092',
    '--no-access-log',
    '--workers',
    '1',
    '--limit-concurrency',
    '8',
  ],
  {
    stdio: 'inherit',
    windowsHide: true,
    env: {
      ...process.env,
      FACE_PAD_ENABLED: process.env.FACE_PAD_ENABLED || '1',
    },
  }
);
child.on('error', () => {
  console.error(
    'Could not start the local face service. Check the Python environment.'
  );
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
