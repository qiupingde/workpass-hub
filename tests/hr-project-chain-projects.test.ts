import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  candidateWageTotals,
  mergeCandidateProjects,
} from '../src/modules/hr/project-cost/report-chain-projects';

const label = {
  code: 'P-01',
  name: 'Original project',
  nameTranslations: { zh: '原项目', bn: 'মূল প্রকল্প' },
};
const row = (
  projectId: string,
  timeProjectCode: string | null,
  fixedCents = 0
) => ({
  projectId,
  timeProjectCode,
  fixedCents,
  normalCents: 10,
  overtimeCents: 1,
  fixedLabels: fixedCents ? [label] : [],
  timeLabels: timeProjectCode ? [{ ...label, code: timeProjectCode }] : [],
});

test('cross-page project totals retain salary label snapshots and time codes', () => {
  const first = mergeCandidateProjects([], [row('a', null, 100)]);
  const unchanged = structuredClone(first);
  const second = mergeCandidateProjects(first, [
    {
      ...row('a', 'P-01', 25),
      fixedLabels: [
        { ...label, nameTranslations: { bn: 'মূল প্রকল্প', zh: '原项目' } },
      ],
    },
  ]);
  assert.deepEqual(first, unchanged);
  assert.deepEqual(second, [
    {
      id: 'a',
      fixed: 125,
      normal: 20,
      overtime: 2,
      timeProjectCode: 'P-01',
      fixedLabels: [label],
      timeLabels: [label],
    },
  ]);
  const renamed = {
    code: 'P-02',
    name: 'Renamed',
    nameTranslations: { zh: '新项目' },
  };
  const third = mergeCandidateProjects(second, [
    { ...row('a', 'P-01', 5), fixedLabels: [renamed] },
  ]);
  assert.deepEqual(third[0]?.fixedLabels, [label, renamed]);
});

test('cross-page time-code conflicts are rejected without mutating the prior page', () => {
  const first = mergeCandidateProjects([], [row('a', 'P-01')]);
  const original = structuredClone(first);
  assert.throws(
    () => mergeCandidateProjects(first, [row('a', 'P-02')]),
    /codes are inconsistent/i
  );
  assert.throws(
    () => mergeCandidateProjects(first, [row('b', 'P-01')]),
    /codes are inconsistent/i
  );
  assert.deepEqual(first, original);
});

test('cross-page sums reject unsafe integers', () => {
  const first = mergeCandidateProjects(
    [],
    [{ ...row('a', null), normalCents: Number.MAX_SAFE_INTEGER }]
  );
  assert.throws(
    () => mergeCandidateProjects(first, [row('a', null)]),
    /capacity/i
  );
  assert.throws(
    () => mergeCandidateProjects([], [{ ...row('a', null), normalCents: -1 }]),
    /capacity/i
  );
});

test('each wage category conserves assigned and unassigned amounts independently', () => {
  const projects = mergeCandidateProjects(
    [],
    [{ ...row('a', 'P-01', 100), normalCents: 20, overtimeCents: 3 }]
  );
  const value = {
    fixed: 120,
    normal: 25,
    overtime: 5,
    fixedUnallocated: 20,
    normalUnallocated: 5,
    overtimeUnallocated: 2,
    projects,
  };
  assert.deepEqual(candidateWageTotals(value), {
    fixedAssigned: 100,
    normalAssigned: 20,
    overtimeAssigned: 3,
    assigned: 123,
    unallocated: 27,
    total: 150,
  });
  // An aggregate-only check would accept +1 fixed and -1 normal.
  assert.throws(
    () => candidateWageTotals({ ...value, fixed: 121, normal: 24 }),
    /inconsistent/i
  );
  assert.throws(
    () => candidateWageTotals({ ...value, overtimeUnallocated: -1 }),
    /capacity/i
  );
});

test('cross-page aggregation retains all distinct time project name snapshots', () => {
  const oldLabel = {
    code: 'P-01',
    name: 'Old site',
    nameTranslations: { zh: '旧项目' },
  };
  const newLabel = {
    code: 'P-01',
    name: 'Renamed site',
    nameTranslations: { zh: '新项目' },
  };
  const first = mergeCandidateProjects(
    [],
    [{ ...row('a', 'P-01'), timeLabels: [oldLabel] }]
  );
  const second = mergeCandidateProjects(first, [
    { ...row('a', 'P-01'), timeLabels: [newLabel, oldLabel] },
  ]);
  assert.deepEqual(second[0]?.timeLabels, [oldLabel, newLabel]);
  assert.throws(
    () =>
      mergeCandidateProjects(first, [{ ...row('a', 'P-01'), timeLabels: [] }]),
    /labels are inconsistent/i
  );
  assert.throws(
    () =>
      mergeCandidateProjects(first, [
        { ...row('a', 'P-01'), timeLabels: [{ ...oldLabel, code: 'P-02' }] },
      ]),
    /labels are inconsistent/i
  );
});

test('time-name snapshots are bounded and invalid continuations cannot mutate prior state', () => {
  const prior = mergeCandidateProjects([], [row('a', 'P-01')]);
  const before = structuredClone(prior);
  const tooMany = Array.from({ length: 51 }, (_, i) => ({
    ...label,
    name: `Name ${i}`,
  }));
  assert.throws(
    () =>
      mergeCandidateProjects(prior, [
        { ...row('a', 'P-01'), timeLabels: tooMany },
      ]),
    /capacity/i
  );
  assert.deepEqual(prior, before);
  assert.throws(
    () =>
      mergeCandidateProjects(prior, [
        { ...row('a', null), timeLabels: [label] },
      ]),
    /labels are inconsistent/i
  );
});
