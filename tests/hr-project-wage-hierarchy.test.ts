import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  projectWageHierarchySchema,
  validateProjectWageHierarchy,
} from '../src/lib/hr-project-wage-hierarchy';

const label = (id: string) => ({
  id,
  version: 1,
  code: id,
  name: id,
  nameTranslations: {},
});
const wage = {
  available: true as const,
  projects: [{ projectId: 'P', projectCode: 'P', minutes: 60, amountCents: 3 }],
};
const input = [
  {
    projectId: 'P',
    projectCode: 'P',
    labels: [label('P')],
    minutes: 60,
    amountCents: 3,
    groups: [
      {
        id: 'G',
        code: 'G',
        labels: [label('G')],
        minutes: 60,
        amountCents: 3,
        jobs: [
          {
            id: 'J',
            code: 'J',
            labels: [label('J')],
            minutes: 60,
            amountCents: 3,
            dates: [
              { date: '2030-03-01', minutes: 30, amountCents: 2 },
              { date: '2030-03-02', minutes: 30, amountCents: 1 },
            ],
          },
        ],
      },
    ],
  },
];
test('wage hierarchy rejects hidden or duplicated source dates, amounts and identities', () => {
  const good = projectWageHierarchySchema.parse(input),
    dates = ['2030-03-01', '2030-03-02'];
  assert.equal(validateProjectWageHierarchy(wage, good, dates), true);
  const wrong = structuredClone(good);
  wrong[0]!.groups[0]!.jobs[0]!.dates[1]!.amountCents = 0;
  assert.equal(validateProjectWageHierarchy(wage, wrong, dates), false);
  assert.equal(validateProjectWageHierarchy(wage, good, ['2030-03-01']), false);
  const duplicate = structuredClone(good);
  duplicate[0]!.groups[0]!.jobs[0]!.dates[1]!.date = '2030-03-01';
  assert.equal(validateProjectWageHierarchy(wage, duplicate, dates), false);
  const wrongProject = structuredClone(good);
  wrongProject[0]!.labels[0]!.id = 'other';
  assert.equal(validateProjectWageHierarchy(wage, wrongProject, dates), false);
  assert.equal(
    validateProjectWageHierarchy({ available: false }, good, dates),
    false
  );
  assert.equal(
    validateProjectWageHierarchy({ available: false }, null, dates),
    true
  );
});
