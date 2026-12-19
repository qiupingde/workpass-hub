import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  projectTimeHasChanges,
  savedProjectWorkLabel,
} from '../src/blocks/hr/workspace/project-time-allocation';

test('project allocation close guard detects changed, removed and added work', () => {
  const saved = [{ jobId: 'job-a', normalMinutes: 210, overtimeMinutes: 0 }];
  const matching = [{ jobId: 'job-a', normal: '210', overtime: '0' }];
  assert.equal(projectTimeHasChanges(matching, saved), false);
  assert.equal(
    projectTimeHasChanges([{ ...matching[0], normal: '220' }], saved),
    true
  );
  assert.equal(projectTimeHasChanges([], saved), true);
  assert.equal(
    projectTimeHasChanges(
      [...matching, { jobId: 'job-b', normal: '1', overtime: '0' }],
      saved
    ),
    true
  );
  assert.equal(projectTimeHasChanges([], []), false);
});

test('unavailable saved work keeps project, shared group and localized historical names', () => {
  const shared = {
    jobId: 'job',
    normalMinutes: 60,
    overtimeMinutes: 0,
    job: { name: 'Work', nameTranslations: { zh: '工作' } },
    group: { name: 'Shared', nameTranslations: { zh: '共用组' } },
    project: { name: 'Project A', nameTranslations: { zh: '项目甲' } },
  };
  assert.equal(savedProjectWorkLabel(shared, 'zh'), '项目甲 / 共用组 / 工作');
  assert.equal(
    savedProjectWorkLabel({ ...shared, project: { name: 'Project B' } }, 'en'),
    'Project B / Shared / Work'
  );
  assert.equal(savedProjectWorkLabel(undefined, 'en'), '—');
});
