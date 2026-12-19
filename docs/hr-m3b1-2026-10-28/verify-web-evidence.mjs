import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Run from any directory. Refresh only artifact metadata, never execution inputs.
const base = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(base, '../..');
const manifestFile = path.join(base, 'web-manifest.json');
const refresh = process.argv.includes('--refresh');
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const sha = (p) =>
  crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const same = (a, b, why) => assert.deepEqual(a, b, why);
const source = read(path.join(base, 'web-source-manifest.json'));
same(source.runtimeAndTests.length, 44, 'Frozen source/test coverage');
for (const item of source.runtimeAndTests) {
  const absolute = path.resolve(repo, item.path);
  assert(
    absolute.startsWith(repo + path.sep),
    'Source path outside repository'
  );
  same(sha(absolute), item.sha256, 'Frozen source/test changed: ' + item.path);
  same(fs.statSync(absolute).size, item.bytes, 'Source length: ' + item.path);
  if (item.candidate1SavedBytes) {
    same(
      sha(path.join(base, item.candidate1SavedBytes)),
      item.candidate1Sha256,
      'C1 original bytes: ' + item.path
    );
  } else {
    same(
      item.candidate1Sha256,
      item.sha256,
      'Only the two message literals may differ from C1'
    );
  }
}
const req = read(path.join(base, 'requirements-scope.json'));
const prior = read(path.resolve(repo, req.previousMatrix.path));
same(
  sha(path.resolve(repo, req.previousMatrix.path)),
  req.previousMatrix.sha256,
  'Previous matrix hash'
);
same(
  [
    req.originalRequirements.length,
    req.checkpoints.length,
    req.screenshots.length,
  ],
  [103, 181, 32],
  'Complete inherited matrix'
);
for (const key of ['originalRequirements', 'checkpoints', 'screenshots']) {
  same(
    req[key].map(({ m3b1Rows, ...old }) => old),
    prior[key],
    'Historical fields changed: ' + key
  );
}
same(req.historicalM3ARows, prior.rows, 'Historical M3A rows');
same(req.documents, prior.documents, 'Word extraction metadata');
for (const doc of req.documents)
  same(
    sha(path.resolve(repo, doc.path)),
    doc.sha256,
    'Original Word bytes ' + doc.id
  );
same(
  sha(path.resolve(repo, req.historicalTraceability.path)),
  req.historicalTraceability.sha256,
  'Original traceability'
);
const report = read(path.join(base, 'web-results.json'));
const recovery = read(path.join(base, 'web-recovery/manifest.json'));
for (const item of recovery.files) {
  const file = path.join(base, 'web-recovery', item.path);
  same(sha(file), item.sha256, 'Frozen recovery evidence ' + item.path);
  same(
    fs.statSync(file).size,
    item.bytes,
    'Frozen recovery bytes ' + item.path
  );
}
const v1 = read(path.join(base, 'web/development/web-focused-frozen-v1.json'));
for (const item of [v1.sourceManifest, v1.log]) {
  const file = path.join(base, 'web/development', path.basename(item.path));
  same(sha(file), item.sha256, 'Historical focused execution ' + item.path);
  same(
    fs.statSync(file).size,
    item.bytes,
    'Historical focused bytes ' + item.path
  );
}
same(report.cases.length, 13, 'Evidence groups');
same(req.rows.length, 14, 'B1 subconditions');
const ids = new Set(report.cases.map((x) => x.id));
const android = read(path.join(base, 'android/ui-cases.json'));
const androidText = JSON.stringify(android);
for (const row of req.rows) {
  for (const id of row.webCases) assert(ids.has(id), 'Unknown Web case ' + id);
  for (const id of row.androidEvidence.caseIds)
    assert(androidText.includes(id), 'Unknown Android case ' + id);
}
for (const c of report.cases)
  for (const p of c.evidence)
    assert(fs.existsSync(path.join(base, p)), 'Missing case evidence: ' + p);

const top = [
  'web-results.md',
  'web-results.json',
  'requirements-scope.md',
  'requirements-scope.json',
  'web-security-review.md',
  'web-source-manifest.json',
  'verify-web-evidence.mjs',
];
for (const file of top.filter((x) => x.endsWith('.md'))) {
  const text = fs.readFileSync(path.join(base, file), 'utf8');
  for (const hit of text.matchAll(/\]\(([^)]+)\)/g)) {
    const ref = hit[1].split('#')[0];
    if (!ref || /^(https?:|mailto:)/.test(ref)) continue;
    assert(
      fs.existsSync(path.resolve(base, ref)),
      `${file}: missing link ${ref}`
    );
  }
}
function files(dir, prefix) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const rel = `${prefix}/${e.name}`;
    return e.isDirectory() ? files(path.join(dir, e.name), rel) : [rel];
  });
}
const inventory = [
  ...top,
  ...files(path.join(base, 'web'), 'web'),
  ...files(path.join(base, 'web-recovery'), 'web-recovery'),
].sort();
assert(
  !inventory.some((p) =>
    /(?:^|\/)(?:private|journal|cookies?)(?:\.|\/)/i.test(p)
  ),
  'Private file in inventory'
);
const metadata = inventory.map((p) => ({
  path: p,
  bytes: fs.statSync(path.join(base, p)).size,
  sha256: sha(path.join(base, p)),
}));
if (refresh) {
  fs.writeFileSync(
    manifestFile,
    JSON.stringify(
      {
        schemaVersion: 1,
        pathBase: 'this_manifest_directory',
        batch: 'M3B1',
        refreshedAt: new Date().toISOString(),
        sourceManifest: 'web-source-manifest.json',
        sourcePathBase: 'repository_root',
        sourcePolicy:
          'Validate 44 current frozen source/test inputs and two C1 message originals before any artifact refresh; never rewrite their expected hashes.',
        artifacts: metadata,
        boundary:
          'Only Web-owned reports and captured Web/recovery evidence; root/backend/Android evidence has independent manifests. This metadata is not a new test execution.',
      },
      null,
      2
    ) + '\n'
  );
}
const saved = read(manifestFile);
same(
  saved.artifacts,
  metadata,
  'Artifact inventory/hash mismatch; use --refresh only after intentional report formatting'
);
console.log(
  JSON.stringify({
    ok: true,
    refreshed: refresh,
    runtimeAndTestInputs: 44,
    candidate1OriginalMessageFiles: 2,
    artifacts: metadata.length,
    webGroups: 13,
    matrix: [103, 181, 32],
    androidCaseLinks: true,
    manifestSha256: sha(manifestFile),
  })
);
