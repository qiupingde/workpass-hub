import assert from 'node:assert/strict';
import { test } from 'node:test';

import { projectTimeSubtotals } from '../src/blocks/hr/workspace/project-time-subtotals';

test('shared work groups remain separate under each project and preserve nested totals', () => {
  const label = (project: string, job: string) => ({
    project: {
      id: project,
      code: project,
      name: project,
      version: 1,
      nameTranslations: {},
    },
    group: {
      id: 'g',
      code: 'g',
      name: 'Shared',
      version: 1,
      nameTranslations: {},
    },
    job: { id: job, code: job, name: job, version: 1, nameTranslations: {} },
  });
  const group = (
    projectId: string,
    jobId: string,
    personId: string,
    normalMinutes: number,
    overtimeMinutes: number
  ) => ({
    projectId,
    groupId: 'g',
    jobId,
    personId,
    date: '2026-10-28',
    normalMinutes,
    overtimeMinutes,
    labels: [label(projectId, jobId)],
  });
  const totals = projectTimeSubtotals([
    group('p1', 'j1', 'a', 60, 10),
    group('p1', 'j1', 'b', 30, 5),
    group('p2', 'j2', 'a', 20, 2),
  ]);
  const find = (...ids: string[]) =>
    totals.find((x) => JSON.stringify(x.ids) === JSON.stringify(ids));
  assert.equal(find('p1')?.normalMinutes, 90);
  assert.equal(find('p1', 'g')?.overtimeMinutes, 15);
  assert.equal(find('p1', 'g', 'j1')?.normalMinutes, 90);
  assert.equal(find('p2', 'g')?.normalMinutes, 20);
  assert.equal(totals.length, 6);
  assert.deepEqual(
    totals.map((x) => x.ids),
    [
      ['p1'],
      ['p1', 'g'],
      ['p1', 'g', 'j1'],
      ['p2'],
      ['p2', 'g'],
      ['p2', 'g', 'j2'],
    ]
  );
});
