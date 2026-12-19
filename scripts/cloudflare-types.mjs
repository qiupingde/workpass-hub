import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

// Keep Wrangler's actual binding types. Omit its required process.env
// augmentation because this app also compiles isolated Node scripts/tests.
execFileSync('pnpm', ['exec', 'wrangler', 'types', 'worker-configuration.d.ts',
  '--include-runtime=false', '--strict-vars=false'], { stdio: 'inherit' });
const path = 'worker-configuration.d.ts';
const generated = readFileSync(path, 'utf8');
writeFileSync(path, generated.replace(/type StringifyValues<[\s\S]*?declare namespace NodeJS \{[\s\S]*?\n\}/, ''));
