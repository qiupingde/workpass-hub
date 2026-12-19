// Run from the repository root after formatting only. This does not rerun tests
// or justify a changed implementation; semantic changes need fresh evidence.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const path = 'docs/hr-m2c1-2026-10-27/backend-results.json';
const report = JSON.parse(await readFile(path, 'utf8'));
for (const entry of [...report.sources, ...report.artifacts]) {
  entry.sha256 = createHash('sha256')
    .update(await readFile(entry.path))
    .digest('hex');
}
report.hashesRefreshedAtUtc = new Date().toISOString();
await writeFile(path, JSON.stringify(report, null, 2) + '\n');
