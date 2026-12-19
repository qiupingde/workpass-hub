import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseProjectCombinedWageSummary } from '../src/blocks/hr/workspace/project-combined-wage-summary';
import { parseProjectTimeWageSummary } from '../src/blocks/hr/workspace/project-time-wage-summary';
import { supportedLocales } from '../src/config/locale';
import { hrDictionary } from '../src/server/hr/localized-text';

const valid = {
  period: '2030-03',
  currency: 'SGD',
  payrollCount: 2,
  lineCount: 3,
  normalCents: 4000,
  overtimeCents: 1000,
  normalUnallocatedCents: 2000,
  overtimeUnallocatedCents: 0,
  projects: [
    { projectId: 'p', projectCode: 'P', normalCents: 667, overtimeCents: 0 },
    {
      projectId: 'q',
      projectCode: 'Q',
      normalCents: 1333,
      overtimeCents: 1000,
    },
  ],
  partial: true,
  unallocatedTie: 'first',
};

test('project time summary rejects wrong period, duplicate identities and inconsistent amounts', () => {
  assert.deepEqual(parseProjectTimeWageSummary(valid, '2030-03'), valid);
  assert.throws(() => parseProjectTimeWageSummary(valid, '2030-04'));
  assert.throws(() =>
    parseProjectTimeWageSummary({ ...valid, normalCents: 3999 }, '2030-03')
  );
  assert.throws(() =>
    parseProjectTimeWageSummary(
      { ...valid, projects: [valid.projects[0], valid.projects[0]] },
      '2030-03'
    )
  );
  assert.throws(() =>
    parseProjectTimeWageSummary({ ...valid, unallocatedTie: 'last' }, '2030-03')
  );
  assert.throws(() =>
    parseProjectTimeWageSummary({ ...valid, currency: 'USD' }, '2030-03')
  );
});

test('requested project name snapshots reject old or inconsistent time summaries', () => {
  const named = {
    ...valid,
    labels: 'snapshot_v1',
    projects: valid.projects.map((p) => ({
      ...p,
      labels: [
        {
          code: p.projectCode,
          name: 'Saved name',
          nameTranslations: { zh: '历史名称' },
        },
      ],
    })),
  };
  assert.deepEqual(parseProjectTimeWageSummary(named, '2030-03', true), named);
  assert.throws(() => parseProjectTimeWageSummary(valid, '2030-03', true));
  assert.throws(() =>
    parseProjectTimeWageSummary(
      {
        ...named,
        projects: named.projects.map((p, i) =>
          i
            ? p
            : {
                ...p,
                labels: [
                  { code: 'WRONG', name: 'Wrong', nameTranslations: {} },
                ],
              }
        ),
      },
      '2030-03',
      true
    )
  );
});

test('project time summary scope, title and error exist in all supported languages', () => {
  for (const locale of supportedLocales) {
    const dictionary = hrDictionary(locale);
    for (const key of [
      'title',
      'scope',
      'error',
      'normal',
      'overtime',
      'hostLimit',
    ]) {
      const value = dictionary[`hr.projectTimeSummary.${key}`];
      assert.ok(typeof value === 'string' && value.trim(), `${locale}:${key}`);
    }
  }
});

test('combined wage summary validates each component and project identity', () => {
  const combined = {
    period: '2030-03',
    currency: 'SGD',
    payrollCount: 2,
    fixedCents: 300000,
    normalCents: 2000,
    overtimeCents: 0,
    totalCents: 302000,
    coverage: 'gross_v1',
    approvedGrossCents: 307000,
    excludedGrossEarningsCents: 5000,
    assignedCents: 121333,
    unallocatedCents: 180667,
    fixedUnallocatedCents: 180000,
    normalUnallocatedCents: 667,
    overtimeUnallocatedCents: 0,
    projects: [
      {
        projectId: 'p',
        fixedCents: 120000,
        normalCents: 1333,
        overtimeCents: 0,
        timeProjectCode: 'P',
        fixedLabels: [{ code: 'P', name: 'Project', nameTranslations: {} }],
      },
    ],
    partial: true,
    unallocatedTie: 'first',
  };
  assert.deepEqual(
    parseProjectCombinedWageSummary(combined, '2030-03'),
    combined
  );
  const named = {
    ...combined,
    labels: 'snapshot_v1',
    projects: combined.projects.map((p) => ({
      ...p,
      timeLabels: [
        { code: 'P', name: 'Saved time project', nameTranslations: {} },
      ],
    })),
  };
  assert.deepEqual(
    parseProjectCombinedWageSummary(named, '2030-03', undefined, true),
    named
  );
  assert.throws(() =>
    parseProjectCombinedWageSummary(combined, '2030-03', undefined, true)
  );
  assert.throws(() =>
    parseProjectCombinedWageSummary(
      {
        ...named,
        projects: [
          {
            ...named.projects[0],
            timeLabels: [
              { code: 'WRONG', name: 'Wrong', nameTranslations: {} },
            ],
          },
        ],
      },
      '2030-03',
      undefined,
      true
    )
  );
  assert.throws(() =>
    parseProjectCombinedWageSummary(
      { ...combined, excludedGrossEarningsCents: 4999 },
      '2030-03'
    )
  );
  assert.throws(() =>
    parseProjectCombinedWageSummary(
      { ...combined, coverage: undefined },
      '2030-03'
    )
  );
  assert.throws(() =>
    parseProjectCombinedWageSummary(
      { ...combined, totalCents: 301999 },
      '2030-03'
    )
  );
  assert.throws(() =>
    parseProjectCombinedWageSummary(
      { ...combined, normalUnallocatedCents: 666 },
      '2030-03'
    )
  );
  assert.throws(() =>
    parseProjectCombinedWageSummary(
      { ...combined, projects: [{ ...combined.projects[0], fixedLabels: [] }] },
      '2030-03'
    )
  );
  assert.throws(() =>
    parseProjectCombinedWageSummary(
      { ...combined, projects: [combined.projects[0], combined.projects[0]] },
      '2030-03'
    )
  );
  assert.throws(() =>
    parseProjectCombinedWageSummary(
      {
        ...combined,
        projects: [
          combined.projects[0],
          {
            projectId: 'q',
            fixedCents: 0,
            normalCents: 0,
            overtimeCents: 0,
            timeProjectCode: 'P',
            fixedLabels: [],
          },
        ],
      },
      '2030-03'
    )
  );
  assert.throws(() => parseProjectCombinedWageSummary(combined, '2030-04'));
  const paged = {
    ...combined,
    payrollCount: 1,
    page: {
      after: null,
      limit: 1,
      payrollIds: ['payroll-a'],
      nextCursor: 'payroll-a',
      consistency: 'independent_query',
      fullMonth: false,
    },
  };
  assert.deepEqual(
    parseProjectCombinedWageSummary(paged, '2030-03', {
      after: null,
      limit: 1,
    }),
    paged
  );
  assert.throws(() => parseProjectCombinedWageSummary(paged, '2030-03'));
  // An earlier or unsorted payroll ID must not advance a forward cursor.
  const laterPage = {
    ...paged,
    page: {
      ...paged.page,
      after: 'payroll-b',
      payrollIds: ['payroll-a'],
      nextCursor: 'payroll-a',
    },
  };
  assert.throws(() =>
    parseProjectCombinedWageSummary(laterPage, '2030-03', {
      after: 'payroll-b',
      limit: 1,
    })
  );
  const reversed = {
    ...combined,
    page: {
      after: null,
      limit: 2,
      payrollIds: ['payroll-b', 'payroll-a'],
      nextCursor: 'payroll-a',
      consistency: 'independent_query',
      fullMonth: false,
    },
  };
  assert.throws(() =>
    parseProjectCombinedWageSummary(reversed, '2030-03', {
      after: null,
      limit: 2,
    })
  );
  const validNext = {
    ...paged,
    page: {
      ...paged.page,
      after: 'payroll-a',
      payrollIds: ['payroll-b'],
      nextCursor: null,
    },
  };
  assert.deepEqual(
    parseProjectCombinedWageSummary(validNext, '2030-03', {
      after: 'payroll-a',
      limit: 1,
    }),
    validNext
  );
  // SQLite's UTF-8 binary order differs from UTF-16 for these characters.
  const unicodePage = {
    ...combined,
    page: {
      after: null,
      limit: 2,
      payrollIds: ['\uE000', '\u{10000}'],
      nextCursor: null,
      consistency: 'independent_query',
      fullMonth: false,
    },
  };
  assert.deepEqual(
    parseProjectCombinedWageSummary(unicodePage, '2030-03', {
      after: null,
      limit: 2,
    }),
    unicodePage
  );

  assert.throws(() =>
    parseProjectCombinedWageSummary(paged, '2030-03', {
      after: 'another',
      limit: 1,
    })
  );
  assert.throws(() =>
    parseProjectCombinedWageSummary(
      { ...paged, page: { ...paged.page, nextCursor: 'wrong' } },
      '2030-03',
      { after: null, limit: 1 }
    )
  );
  for (const locale of supportedLocales)
    for (const key of [
      'title',
      'scope',
      'total',
      'pageMode',
      'monthMode',
      'pageScope',
      'pageBaseScope',
      'pageSize',
      'previous',
      'next',
      'pageTotal',
      'approvedGross',
      'excludedGross',
      'excludedExplanation',
    ])
      assert.ok(
        hrDictionary(locale)[`hr.projectCombinedSummary.${key}`],
        `${locale}:${key}`
      );
});
