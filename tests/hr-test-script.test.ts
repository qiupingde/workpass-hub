import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

// Every HR test file must be picked up by `pnpm test:hr`; a file the script's
// globs miss can never fail and silently stops guarding its behaviour.
test('test:hr runs every HR test file regardless of extension', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const script: string = pkg.scripts['test:hr'];
  const globs = script
    .split(/\s+/)
    .filter((part) => part.startsWith('tests/') && part.includes('*'))
    .map(
      (glob) =>
        new RegExp(
          `^${glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`
        )
    );
  assert.ok(globs.length > 0, 'test:hr must list its test globs');
  const files = readdirSync('tests').filter((name) =>
    /^hr-.*\.test\.[cm]?[jt]sx?$/.test(name)
  );
  assert.ok(files.includes('hr-work-limits-web.test.mjs'));
  const missed = files.filter(
    (name) => !globs.some((glob) => glob.test(`tests/${name}`))
  );
  assert.deepEqual(missed, []);
});
