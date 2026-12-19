import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { test } from 'node:test';
import * as prettier from 'prettier';

test('review sources and generated acceptance pages cannot silently drift', async () => {
  const directory = 'docs/requirements-acceptance-2026-10-29';
  const matrix = JSON.parse(await readFile(`${directory}/matrix.json`, 'utf8'));
  const checks = new Map<string, any>(
    matrix.checkpoints.map((item: any) => [item.id, item])
  );
  for (const name of [
    'current-review.json',
    'bank-review.json',
    'payroll-review.json',
    'access-face-review.json',
    'attendance-review.json',
    'experience-review.json',
  ]) {
    const source = JSON.parse(await readFile(`${directory}/${name}`, 'utf8'));
    for (const [id, entry] of Object.entries(source) as Array<[string, any]>) {
      assert.ok(checks.has(id), `${name}: missing ${id}`);
      assert.equal(checks.get(id).currentNote, entry.note, `${name}: ${id}`);
      assert.equal(
        checks.get(id).currentStatus,
        entry.status,
        `${name}: ${id}`
      );
    }
  }
  const parent = resolve(tmpdir());
  const temp = await mkdtemp(join(parent, 'workpass-acceptance-render-'));
  assert.ok(resolve(temp).startsWith(parent + sep));
  try {
    const target = join(temp, directory);
    await mkdir(target, { recursive: true });
    for (const name of ['matrix.json', 'render-matrix.py'])
      await copyFile(`${directory}/${name}`, join(target, name));
    execFileSync(
      process.platform === 'win32' ? 'python' : 'python3',
      [join(target, 'render-matrix.py')],
      { cwd: temp, stdio: 'pipe' }
    );
    for (const name of ['checkpoints.md', 'originals.md']) {
      const filepath = resolve(directory, name);
      const options = { ...(await prettier.resolveConfig(filepath)), filepath };
      const actual = await prettier.format(
        await readFile(filepath, 'utf8'),
        options
      );
      const generated = await prettier.format(
        await readFile(join(target, name), 'utf8'),
        options
      );
      const hash = (value: string) =>
        createHash('sha256').update(value).digest('hex');
      assert.equal(
        hash(actual),
        hash(generated),
        `${name} differs from its generated source; update the review data instead of editing generated output`
      );
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('acceptance links are reciprocal and department source has its own checkpoint', async () => {
  const matrix = JSON.parse(
    await readFile(
      'docs/requirements-acceptance-2026-10-29/matrix.json',
      'utf8'
    )
  );
  const originals = new Map<string, any>(
    matrix.originalRequirements.map((item: any) => [item.id, item])
  );
  const checks = new Map<string, any>(
    matrix.checkpoints.map((item: any) => [item.id, item])
  );
  assert.equal(originals.size, matrix.originalRequirements.length);
  assert.equal(checks.size, matrix.checkpoints.length);
  for (const [id, original] of originals) {
    assert.ok(original.sourceExcerpts.length > 0);
    assert.ok(
      original.sourceExcerpts.every(
        (source: any) => source.matchIgnoringWhitespace
      )
    );
    for (const checkpoint of original.checkpointIds)
      assert.ok(
        checks.get(checkpoint)?.originalRequirementIds.includes(id),
        `${id} -> ${checkpoint}`
      );
  }
  for (const [id, checkpoint] of checks) {
    for (const original of checkpoint.originalRequirementIds)
      assert.ok(
        originals.get(original)?.checkpointIds.includes(id),
        `${id} -> ${original}`
      );
  }
  const source = originals.get('ORI-033'),
    department = checks.get('EMP-018'),
    family = checks.get('EMP-016');
  assert.equal(source.sourceExcerpts[0].ref, 'W2:T03:R003');
  assert.match(
    source.sourceExcerpts[0].currentText,
    /Department \/ Job Category/
  );
  assert.deepEqual(source.historicalCheckpointIds, ['EMP-016']);
  assert.deepEqual(source.checkpointIds, ['EMP-018']);
  assert.deepEqual(family.historicalOriginalRequirementIds, ['ORI-033']);
  assert.deepEqual(family.originalRequirementIds, []);
  assert.deepEqual(department.originalRequirementIds, ['ORI-033']);
  assert.match(department.requirement, /部门与岗位/);
});

test('payroll batch assessment preserves original-source boundaries and evidence links', async () => {
  const matrix = JSON.parse(
    await readFile(
      'docs/requirements-acceptance-2026-10-29/matrix.json',
      'utf8'
    )
  );
  const check = matrix.checkpoints.find((item: any) => item.id === 'PAY-007');
  assert.ok(check);
  assert.equal(check.currentStatus, '存在缺口');
  assert.equal(check.sourceRef, 'W3:T13:R008');
  assert.deepEqual(check.originalRequirementIds, []);
  for (const ref of [
    'docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-journey-sqlite-20261102.log.txt',
    'docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-journey-d1-20261102.log.txt',
  ]) {
    assert.ok(check.currentEvidence.includes(ref), ref);
    const log = await readFile(ref, 'utf8');
    assert.match(log, /pass 5/);
    assert.match(log, /fail 0/);
  }
  const screenshots = await readFile(
    'docs/requirements-acceptance-2026-10-29/screenshots-review.md',
    'utf8'
  );
  for (const id of ['s12', 's16']) {
    const section = screenshots
      .split(`<a id="${id}"></a>`)[1]
      ?.split('<a id=')[0];
    assert.ok(section?.includes('PAY-007'), id);
  }
  for (const ref of ['W1:T09:R012', 'W2:T04:R018', 'W1:P034', 'W2:P029'])
    assert.ok(
      matrix.originalRequirements.some((item: any) =>
        item.sourceExcerpts.some(
          (source: any) => source.ref === ref && source.matchIgnoringWhitespace
        )
      ),
      ref
    );
});

test('face acceptance preserves synthetic-test limitations and links to review evidence', async () => {
  const matrix = JSON.parse(
    await readFile(
      'docs/requirements-acceptance-2026-10-29/matrix.json',
      'utf8'
    )
  );
  const check = matrix.checkpoints.find((item: any) => item.id === 'BIO-006');
  const evidence =
    'docs/requirements-acceptance-2026-10-29/face-new-company-android-20261102.md';
  assert.equal(check.currentStatus, '待验证');
  assert.ok(check.currentEvidence.includes(evidence));
  assert.match(check.currentNote, /未验证实际相机、真人或管理员网页/);
  const report = await readFile(evidence, 'utf8');
  for (const name of [
    'face-new-company-submit-android-20261102.log',
    'face-new-company-verification-20261102.log',
    'face-new-company-approved-android-20261102.log',
  ]) {
    assert.ok(report.includes(name));
    assert.ok(
      (
        await readFile(
          `docs/requirements-acceptance-2026-10-29/evidence/${name}`,
          'utf8'
        )
      ).length > 0
    );
  }
});

test('project cost acceptance distinguishes the supplementary checklist from original Word and preserves incomplete scope', async () => {
  const directory = 'docs/requirements-acceptance-2026-10-29';
  const matrix = JSON.parse(await readFile(`${directory}/matrix.json`, 'utf8'));
  const refs: Record<string, string> = {
    'COST-001': 'W3:T14:R002',
    'COST-003': 'W3:T14:R004',
    'COST-004': 'W3:T14:R005',
    'COST-005': 'W3:T14:R006',
    'COST-006': 'W3:T14:R007',
  };
  for (const [id, sourceRef] of Object.entries(refs)) {
    const entry = matrix.checkpoints.find((item: any) => item.id === id);
    assert.equal(entry.currentStatus, '存在缺口', id);
    assert.equal(entry.sourceRef, sourceRef, id);
    assert.deepEqual(entry.originalRequirementIds, [], id);
    assert.ok(
      entry.currentEvidence.includes(
        `${directory}/project-cost-source-audit.md`
      ),
      id
    );
  }
  for (const id of ['COST-001', 'COST-003', 'COST-004', 'COST-005']) {
    const note = matrix.checkpoints.find(
      (item: any) => item.id === id
    ).currentNote;
    assert.match(note, /用户尚未确认/);
    assert.match(note, /不是关账或完整成本报表/);
    assert.match(note, /标准加班/);
  }
  const screenshots = await readFile(
    `${directory}/screenshots-review.md`,
    'utf8'
  );
  for (const id of ['s30', 's31']) {
    const section = screenshots
      .split(`<a id="${id}"></a>`)[1]
      ?.split('<a id=')[0];
    assert.ok(section?.includes('仍未完成'), id);
    assert.ok(section?.includes('project-cost-source-audit.md'), id);
  }
});
