import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('regeneration preserves current acceptance outcomes and source mappings', async () => {
  const output = await mkdtemp(join(tmpdir(), 'workpass-matrix-audit-'));
  const python = `
from pathlib import Path
import sys
src = Path('docs/requirements-acceptance-2026-10-29/build-matrix.py').read_text(encoding='utf-8')
sys.path.insert(0, str(Path('docs/requirements-acceptance-2026-10-29').resolve()))
old = "OUT = ROOT / 'docs/requirements-acceptance-2026-10-29'"
assert old in src
src = src.replace(old, 'OUT = Path(sys.argv[1])', 1)
exec(compile(src, 'build-matrix-audit.py', 'exec'))
`;
  try {
    execFileSync('python', ['-c', python, output], { stdio: 'pipe' });
    const existing = JSON.parse(
      await readFile(
        'docs/requirements-acceptance-2026-10-29/matrix.json',
        'utf8'
      )
    );
    const generated = JSON.parse(
      await readFile(join(output, 'matrix.json'), 'utf8')
    );
    const summary = JSON.parse(
      await readFile(join(output, 'audit-summary.json'), 'utf8')
    );
    assert.deepEqual(summary.sourceExcerptMismatches, []);
    assert.deepEqual(summary.supplementaryMismatches, []);
    assert.deepEqual(summary.supplementaryImageMissingOrRepeated, []);
    assert.deepEqual(summary.supplementaryImageUnmatchedOrAmbiguous, []);
    assert.equal(summary.documentHashesMatch, true);
    assert.equal(summary.screenshotHashesMatch, true);
    assert.deepEqual(
      generated.checkpoints.map((c) => c.id),
      existing.checkpoints.map((c) => c.id)
    );
    for (let i = 0; i < existing.checkpoints.length; i++) {
      const a = existing.checkpoints[i],
        b = generated.checkpoints[i];
      for (const field of [
        'currentStatus',
        'currentNote',
        'currentEvidence',
        'unavailableEvidence',
        'menu',
        'api',
        'entity',
      ]) {
        assert.deepEqual(b[field], a[field], `${a.id} ${field}`);
      }
    }
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});
