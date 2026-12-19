/** Repository hygiene: scratch work/ stays local, and tracked files stay portable. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function tracked(...pathspec: string[]): string[] | undefined {
  try {
    return execFileSync('git', ['ls-files', '-z', '--', ...pathspec], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
      .split('\0')
      .filter(Boolean);
  } catch {
    return undefined; // source archive without git metadata
  }
}

test('ignored work/ scratch folder is not tracked', (t) => {
  assert.match(readFileSync('.gitignore', 'utf8'), /^\/work\/$/m);
  const files = tracked('work');
  if (!files) return t.skip('git metadata unavailable');
  assert.deepEqual(files.slice(0, 10), []);
});

test('TypeScript project excludes the whole work/ folder', () => {
  // tsconfig.json may contain comments; the exclude array itself is plain JSON.
  const source = readFileSync('tsconfig.json', 'utf8');
  const match = source.match(/"exclude"\s*:\s*(\[[^\]]*\])/);
  assert.ok(match, 'tsconfig.json has an exclude list');
  assert.ok((JSON.parse(match[1]) as string[]).includes('work'));
});

test('tests that write under work/ create the directory first', () => {
  const files = tracked('tests/*.test.ts') ?? [];
  const offenders = files.filter((file) => {
    const source = readFileSync(file, 'utf8');
    return /['"`]work\//.test(source) && !/\bmkdir\(/.test(source);
  });
  assert.deepEqual(offenders, []);
});

test('tracked source, tests, app and materials carry no developer absolute paths', (t) => {
  // docs/ holds verbatim captured tool output kept as dated evidence; it is
  // excluded here on purpose rather than rewritten.
  const files = tracked(
    '.',
    ':!docs',
    ':!work',
    ':!tests/repo-hygiene.test.ts'
  );
  if (!files) return t.skip('git metadata unavailable');
  const developerPath =
    /(?:[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s]+|(?<![\w.-])\/Users\/[^/\s]+\/|AppData[\\/]+Local|D:[\\/]+alcz)/;
  const offenders: string[] = [];
  for (const file of files) {
    let text: string;
    try {
      const buffer = readFileSync(file);
      if (buffer.includes(0)) continue; // binary asset
      text = buffer.toString('utf8');
    } catch {
      continue; // deleted in the working tree
    }
    if (developerPath.test(text)) offenders.push(file);
  }
  assert.deepEqual(offenders, []);
});
