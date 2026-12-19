import assert from 'node:assert/strict';
import { test } from 'node:test';

import { calculatePayrollAmounts } from '../src/modules/hr/payroll-settlement/math';
import { validateCanonicalNormalLine } from '../src/modules/hr/project-cost/canonical-normal-line';
import {
  assessCanonicalTimeEvidence,
  canonicalTimeBreakdownSources,
} from '../src/modules/hr/project-cost/canonical-time-evidence';
import { projectWageHierarchy } from '../src/modules/hr/project-cost/hierarchical-wage';
import { allocateNormalProjectWage } from '../src/modules/hr/project-cost/normal-project-wage';

const baseTime = {
  id: 'time-1',
  companyId: 'company',
  personId: 'person',
  version: 3,
  status: 'approved',
  siteId: 'site',
  date: '2030-03-01',
  startTime: '09:00',
  endTime: '10:00',
  breakMinutes: 0,
  source: 'manual',
  normalMinutes: 60,
  overtimeMinutes: 0,
};
const baseClaim = {
  componentKey: 'time:time-1',
  sourceKind: 'timesheet',
  sourceId: 'time-1',
  sourceVersion: 3,
  actualDate: '2030-03-01',
  groupKey: null,
  wholeAllocationFingerprint: null,
  snapshot: { date: '2030-03-01', normal: 60, overtime: 0 },
};
const { companyId: _companyId, status: _status, ...snapshot } = baseTime;
const name = (id: string) => ({
  id,
  version: 1,
  code: id,
  name: id,
  nameTranslations: {},
});
const entry = (job: string, project: string, normalMinutes: number) => ({
  jobId: job,
  normalMinutes,
  overtimeMinutes: 0,
  job: name(job),
  group: name('group'),
  project: name(project),
  linkId: 'link',
  linkVersion: 1,
});
const row = (parts: unknown[]) => ({
  companyId: 'company',
  timesheetId: 'time-1',
  timesheetVersion: 3,
  revision: 1,
  status: 'active',
  sourceJson: JSON.stringify(snapshot),
  allocationsJson: JSON.stringify(parts),
});
const input = {
  companyId: 'company',
  personId: 'person',
  sourceKeys: ['time:time-1'],
  claims: [baseClaim],
  timesheets: [baseTime],
  allocations: [],
};

test('hierarchy apportions each frozen project total through shared groups, jobs and days', () => {
  const t1 = { ...baseTime, normalMinutes: 30, endTime: '09:30' };
  const t2 = { ...t1, id: 'time-2', date: '2030-03-02' };
  const c1 = { ...baseClaim, snapshot: { ...baseClaim.snapshot, normal: 30 } };
  const c2 = {
    ...c1,
    componentKey: 'time:time-2',
    sourceId: 'time-2',
    actualDate: t2.date,
    snapshot: { ...c1.snapshot, date: t2.date },
  };
  const p = (job: string, project: string, group: string, minutes: number) => ({
    ...entry(job, project, minutes),
    group: name(group),
  });
  const makeRow = (time: typeof t1, parts: unknown[]) => {
    const { companyId: _company, status: _status, ...saved } = time;
    return {
      ...row(parts),
      timesheetId: time.id,
      sourceJson: JSON.stringify(saved),
    };
  };
  const allocations = [
    makeRow(t1, [p('p-job-1', 'P', 'G', 20), p('q-job', 'Q', 'G', 10)]),
    makeRow(t2, [p('p-job-2', 'P', 'H', 20), p('q-job', 'Q', 'G', 10)]),
  ];
  const sourceKeys = ['time:time-1', 'time:time-2'];
  const evidence = assessCanonicalTimeEvidence({
    ...input,
    sourceKeys,
    claims: [c1, c2],
    timesheets: [t1, t2],
    allocations,
  });
  const calculated = calculatePayrollAmounts({
    currency: 'SGD',
    allocatedCents: 0,
    components: [
      {
        key: 'normal',
        label: 'Normal',
        type: 'earning',
        unit: 'hour',
        rate: {
          currency: 'SGD',
          minorUnits: 3,
          per: { numerator: 1, denominator: 1 },
        },
        rounding: 'half_up',
        quantities: sourceKeys.map((sourceKey) => ({
          sourceKey,
          quantity: { numerator: 30, denominator: 60 },
        })),
      },
    ],
  }).lines[0]!;
  const wage = allocateNormalProjectWage({
    line: {
      ...calculated,
      kind: 'calculated',
      category: 'normal_time',
      id: calculated.key,
      sourceCount: 2,
    },
    sourceKeys,
    evidence,
    unallocatedTie: 'first',
  });
  assert.equal(wage.available, true);
  if (!wage.available) throw Error('unavailable');
  const details = canonicalTimeBreakdownSources({
    evidence,
    allocations,
    dates: { 'time:time-1': t1.date, 'time:time-2': t2.date },
    basis: 'normal',
  });
  const projects = projectWageHierarchy(wage, details);
  assert.deepEqual(
    projects.map((v) => [v.projectCode, v.amountCents]),
    [
      ['P', 2],
      ['Q', 1],
    ]
  );
  assert.deepEqual(
    projects[0]!.groups.map((v) => [v.code, v.amountCents]),
    [
      ['G', 1],
      ['H', 1],
    ]
  );
  assert.deepEqual(
    projects[1]!.groups[0]!.jobs[0]!.dates.map((v) => [v.date, v.amountCents]),
    [
      ['2030-03-01', 1],
      ['2030-03-02', 0],
    ]
  );
  assert.throws(
    () => projectWageHierarchy(wage, details.slice(1)),
    /cost_invalid_breakdown/
  );
  const inconsistent = structuredClone(details);
  inconsistent[1]!.group.code = 'changed';
  assert.throws(
    () => projectWageHierarchy(wage, inconsistent),
    /cost_ambiguous_hierarchy_code/
  );
});

test('normal wage allocation groups projects before largest-remainder rounding and retains unallocated minutes', () => {
  const component = {
    key: 'normal',
    label: 'Normal',
    type: 'earning' as const,
    unit: 'hour' as const,
    rate: {
      currency: 'SGD',
      minorUnits: 1,
      per: { numerator: 1, denominator: 1 },
    },
    rounding: 'half_up' as const,
    quantities: [
      {
        sourceKey: 'time:time-1',
        quantity: { numerator: 60, denominator: 60 },
      },
    ],
  };
  const calculated = calculatePayrollAmounts({
    currency: 'SGD',
    allocatedCents: 0,
    components: [component],
  }).lines[0]!;
  const line = {
    ...calculated,
    kind: 'calculated',
    category: 'normal_time',
    id: calculated.key,
    sourceCount: 1,
  };
  const make = (parts: unknown[]) => ({
    line,
    sourceKeys: input.sourceKeys,
    evidence: assessCanonicalTimeEvidence({
      ...input,
      allocations: [row(parts)],
    }),
    unallocatedTie: 'first' as const,
  });
  const split = [entry('job-1', 'B', 30), entry('job-2', 'A', 30)];
  const result = allocateNormalProjectWage(make(split));
  assert.equal(result.available, true);
  if (!result.available) throw Error('unavailable');
  assert.deepEqual(
    result.projects.map((p) => [p.projectCode, p.amountCents]),
    [
      ['A', 1],
      ['B', 0],
    ]
  );
  assert.deepEqual(allocateNormalProjectWage(make(split.reverse())), result);
  const grouped = allocateNormalProjectWage(
    make([entry('j1', 'A', 15), entry('j2', 'B', 25), entry('j3', 'A', 20)])
  );
  assert.equal(grouped.available, true);
  if (!grouped.available) throw Error('unavailable');
  assert.deepEqual(
    grouped.projects.map((p) => [p.projectCode, p.amountCents]),
    [
      ['A', 1],
      ['B', 0],
    ]
  );
  const partial = make([entry('j1', 'A', 30)]);
  const unassignedFirst = allocateNormalProjectWage(partial);
  const projectFirst = allocateNormalProjectWage({
    ...partial,
    unallocatedTie: 'last',
  });
  assert.equal(
    unassignedFirst.available && unassignedFirst.unallocatedCents,
    1
  );
  assert.equal(
    projectFirst.available && projectFirst.projects[0]!.amountCents,
    1
  );
  // Check a grid of small whole-cent salaries, including ties and unassigned
  // time, against an independent integer largest-remainder calculation.
  for (const amount of [1, 2, 5, 11, 101]) {
    const calculatedLine = calculatePayrollAmounts({
      currency: 'SGD',
      allocatedCents: 0,
      components: [
        { ...component, rate: { ...component.rate, minorUnits: amount } },
      ],
    }).lines[0]!;
    for (let a = 0; a <= 60; a += 10) {
      for (let b = 0; b <= 60 - a; b += 10) {
        const parts = [
          ...(a ? [entry('grid-a', 'A', a)] : []),
          ...(b ? [entry('grid-b', 'B', b)] : []),
        ];
        const actual = allocateNormalProjectWage({
          ...make(parts),
          line: {
            ...calculatedLine,
            kind: 'calculated',
            category: 'normal_time',
            id: calculatedLine.key,
            sourceCount: 1,
          },
        });
        assert.equal(actual.available, true);
        if (!actual.available) throw Error('unavailable');
        const buckets = [
          { code: '', minutes: 60 - a - b },
          { code: 'A', minutes: a },
          { code: 'B', minutes: b },
        ]
          .filter((bucket) => bucket.minutes > 0)
          .map((bucket) => ({
            ...bucket,
            cents: Math.floor((amount * bucket.minutes) / 60),
            remainder: (amount * bucket.minutes) % 60,
          }));
        const remaining =
          amount - buckets.reduce((sum, bucket) => sum + bucket.cents, 0);
        buckets.sort(
          (x, y) =>
            y.remainder - x.remainder ||
            (x.code < y.code ? -1 : x.code > y.code ? 1 : 0)
        );
        for (let i = 0; i < remaining; i++) buckets[i]!.cents++;
        assert.equal(
          actual.unallocatedCents,
          buckets.find((bucket) => bucket.code === '')?.cents ?? 0
        );
        assert.deepEqual(
          actual.projects.map((project) => project.projectCode),
          ['A', 'B'].filter((code) =>
            buckets.some((bucket) => bucket.code === code)
          )
        );
        for (const project of actual.projects)
          assert.equal(
            project.amountCents,
            buckets.find((bucket) => bucket.code === project.projectCode)?.cents
          );
        assert.equal(
          actual.unallocatedCents +
            actual.projects.reduce(
              (sum, project) => sum + project.amountCents,
              0
            ),
          amount
        );
      }
    }
  }
  const weighted = calculatePayrollAmounts({
    currency: 'SGD',
    allocatedCents: 0,
    components: [
      { ...component, rate: { ...component.rate, minorUnits: 101 } },
    ],
  }).lines[0]!;
  const uneven = allocateNormalProjectWage({
    ...make([entry('j1', 'A', 10), entry('j2', 'B', 20), entry('j3', 'C', 30)]),
    line: {
      ...weighted,
      kind: 'calculated',
      category: 'normal_time',
      id: weighted.key,
      sourceCount: 1,
    },
  });
  assert.equal(uneven.available, true);
  if (!uneven.available) throw Error('unavailable');
  assert.deepEqual(
    uneven.projects.map((p) => p.amountCents),
    [17, 34, 50]
  );
  assert.equal(
    uneven.projects.reduce(
      (n, p) => n + p.amountCents,
      uneven.unallocatedCents
    ),
    uneven.frozenCents
  );
  const duplicateCode = entry('j2', 'B', 30);
  duplicateCode.project.code = 'A';
  assert.throws(
    () =>
      allocateNormalProjectWage(make([entry('j1', 'A', 30), duplicateCode])),
    /cost_ambiguous_project_code/
  );
  const stale = {
    ...partial.evidence,
    rows: [{ sourceKey: 'time:time-1', state: 'stale_time' as const }],
  };
  assert.deepEqual(allocateNormalProjectWage({ ...partial, evidence: stale }), {
    available: false,
    reason: 'time_evidence_unavailable',
  });
  assert.throws(
    () =>
      allocateNormalProjectWage({
        ...partial,
        line: { ...line, amountCents: 2 },
      }),
    /cost_payroll_snapshot_mismatch/
  );
});

test('canonical time evidence keeps unassigned minutes explicit and reconciles an attested split', () => {
  const missing = assessCanonicalTimeEvidence(input);
  assert.equal(missing.normalMinutesComplete, false);
  assert.deepEqual(missing.rows[0], {
    sourceKey: 'time:time-1',
    state: 'unallocated',
    normalMinutes: 60,
    assignedNormalMinutes: 0,
    unassignedNormalMinutes: 60,
    allocations: [],
  });
  const partial = assessCanonicalTimeEvidence({
    ...input,
    allocations: [row([entry('a', 'p1', 20), entry('b', 'p2', 10)])],
  });
  assert.equal(partial.normalMinutesComplete, false);
  assert.equal(partial.rows[0]!.state, 'partial');
  assert.equal((partial.rows[0] as any).unassignedNormalMinutes, 30);
  const complete = assessCanonicalTimeEvidence({
    ...input,
    allocations: [row([entry('a', 'p1', 20), entry('b', 'p2', 40)])],
  });
  assert.equal(complete.normalMinutesComplete, true);
  assert.deepEqual(
    (complete.rows[0] as any).allocations.map((v: any) => v.normalMinutes),
    [20, 40]
  );
});

test('saved empty or overtime-only allocations leave all normal minutes unallocated', () => {
  const overtimeTime = { ...baseTime, overtimeMinutes: 30 };
  const {
    companyId: _company,
    status: _status,
    ...overtimeSnapshot
  } = overtimeTime;
  const overtimeRow = (parts: unknown[]) => ({
    ...row(parts),
    sourceJson: JSON.stringify(overtimeSnapshot),
  });
  const overtimeInput = {
    ...input,
    timesheets: [overtimeTime],
    claims: [
      { ...baseClaim, snapshot: { ...baseClaim.snapshot, overtime: 30 } },
    ],
  };
  for (const parts of [[], [{ ...entry('a', 'p1', 0), overtimeMinutes: 30 }]]) {
    const result = assessCanonicalTimeEvidence({
      ...overtimeInput,
      allocations: [overtimeRow(parts)],
    });
    assert.equal(result.rows[0]!.state, 'unallocated');
    assert.equal((result.rows[0] as any).assignedNormalMinutes, 0);
    assert.equal((result.rows[0] as any).unassignedNormalMinutes, 60);
    assert.equal(result.normalMinutesComplete, false);
  }
});

test('canonical overtime wage uses overtime assignments and the frozen overtime rate', () => {
  const current = { ...baseTime, overtimeMinutes: 30, endTime: '10:30' };
  const { companyId: _company, status: _status, ...captured } = current;
  const parts = [
    entry('job-normal', 'A', 60),
    { ...entry('job-ot', 'B', 0), overtimeMinutes: 30 },
  ];
  const overtimeInput = {
    ...input,
    timesheets: [current],
    claims: [
      { ...baseClaim, snapshot: { ...baseClaim.snapshot, overtime: 30 } },
    ],
    allocations: [{ ...row(parts), sourceJson: JSON.stringify(captured) }],
  };
  const overtime = assessCanonicalTimeEvidence(overtimeInput, 'overtime');
  const normal = assessCanonicalTimeEvidence(overtimeInput);
  assert.equal((normal.rows[0] as any).allocations[0].projectCode, 'A');
  assert.equal((overtime.rows[0] as any).allocations[0].projectCode, 'B');
  const result = calculatePayrollAmounts({
    currency: 'SGD',
    allocatedCents: 0,
    components: [
      {
        key: 'ot',
        label: 'canonical_overtime',
        type: 'earning',
        unit: 'hour',
        rate: {
          currency: 'SGD',
          minorUnits: 30,
          per: { numerator: 1, denominator: 1 },
        },
        rounding: 'half_up',
        quantities: [
          {
            sourceKey: 'time:time-1',
            quantity: { numerator: 30, denominator: 60 },
          },
        ],
      },
    ],
  }).lines[0]!;
  const line = {
    ...result,
    kind: 'calculated',
    category: 'premium_time',
    id: result.key,
    sourceCount: 1,
  };
  const wage = allocateNormalProjectWage({
    line,
    evidence: overtime,
    sourceKeys: input.sourceKeys,
    basis: 'overtime',
    unallocatedTie: 'first',
  });
  assert.equal(wage.available, true);
  if (!wage.available) throw Error('unavailable');
  assert.deepEqual(
    wage.projects.map((p) => [p.projectCode, p.amountCents]),
    [['B', 15]]
  );
  const onlyOvertime = { ...current, normalMinutes: 0, endTime: '09:30' };
  const {
    companyId: _company2,
    status: _status2,
    ...onlyCaptured
  } = onlyOvertime;
  const onlyEvidence = assessCanonicalTimeEvidence(
    {
      ...overtimeInput,
      timesheets: [onlyOvertime],
      claims: [
        {
          ...baseClaim,
          snapshot: { ...baseClaim.snapshot, normal: 0, overtime: 30 },
        },
      ],
      allocations: [
        {
          ...row([{ ...entry('job-ot', 'B', 0), overtimeMinutes: 30 }]),
          sourceJson: JSON.stringify(onlyCaptured),
        },
      ],
    },
    'overtime'
  );
  const onlyWage = allocateNormalProjectWage({
    line,
    evidence: onlyEvidence,
    sourceKeys: input.sourceKeys,
    basis: 'overtime',
    unallocatedTie: 'first',
  });
  assert.equal(onlyWage.available && onlyWage.projects[0]!.amountCents, 15);
  const partialEvidence = assessCanonicalTimeEvidence(
    {
      ...overtimeInput,
      allocations: [
        {
          ...row([
            entry('job-normal', 'A', 60),
            { ...entry('job-ot', 'B', 0), overtimeMinutes: 15 },
          ]),
          sourceJson: JSON.stringify(captured),
        },
      ],
    },
    'overtime'
  );
  const partialWage = allocateNormalProjectWage({
    line,
    evidence: partialEvidence,
    sourceKeys: input.sourceKeys,
    basis: 'overtime',
    unallocatedTie: 'first',
  });
  assert.equal(partialWage.available && partialWage.unallocatedCents, 8);
  assert.equal(
    partialWage.available && partialWage.projects[0]!.amountCents,
    7
  );
  assert.throws(
    () =>
      allocateNormalProjectWage({
        line,
        evidence: normal,
        sourceKeys: input.sourceKeys,
        basis: 'normal',
        unallocatedTie: 'first',
      }),
    /cost_unsupported_time_line/
  );
  assert.throws(
    () =>
      allocateNormalProjectWage({
        line: { ...line, label: 'early_ot' },
        evidence: overtime,
        sourceKeys: input.sourceKeys,
        basis: 'overtime',
        unallocatedTie: 'first',
      }),
    /cost_unsupported_time_line/
  );
});

test('canonical time evidence refuses missing, foreign, stale, rich and inconsistent inputs', () => {
  assert.throws(
    () => assessCanonicalTimeEvidence({ ...input, claims: [] }),
    /cost_missing_frozen_claim/
  );
  assert.throws(
    () =>
      assessCanonicalTimeEvidence({
        ...input,
        sourceKeys: ['time:time-1', 'time:time-1'],
      }),
    /cost_duplicate_evidence/
  );
  assert.throws(
    () =>
      assessCanonicalTimeEvidence({
        ...input,
        allocations: [row([entry('a', 'p1', 61)])],
      }),
    /cost_invalid_allocation_snapshot/
  );
  assert.equal(
    assessCanonicalTimeEvidence({
      ...input,
      timesheets: [{ ...baseTime, companyId: 'other' }],
    }).rows[0]!.state,
    'stale_time'
  );
  assert.equal(
    assessCanonicalTimeEvidence({
      ...input,
      timesheets: [{ ...baseTime, version: 4 }],
    }).rows[0]!.state,
    'stale_time'
  );
  assert.equal(
    assessCanonicalTimeEvidence({
      ...input,
      allocations: [{ ...row([entry('a', 'p1', 60)]), timesheetVersion: 2 }],
    }).rows[0]!.state,
    'stale_allocation'
  );
  assert.equal(
    assessCanonicalTimeEvidence({
      ...input,
      claims: [
        {
          ...baseClaim,
          groupKey: 'rich',
          wholeAllocationFingerprint: 'fingerprint',
        },
      ],
    }).rows[0]!.state,
    'unsupported_rich_time'
  );
  const zero = assessCanonicalTimeEvidence({
    ...input,
    claims: [{ ...baseClaim, snapshot: { ...baseClaim.snapshot, normal: 0 } }],
    timesheets: [{ ...baseTime, normalMinutes: 0 }],
  });
  assert.equal(zero.normalMinutesComplete, true);
  assert.equal(zero.rows[0]!.state, 'zero_normal');
});

test('a complete source cannot hide a different unassigned or unsupported source', () => {
  const second = { ...baseTime, id: 'time-2', date: '2030-03-02' };
  const claim2 = {
    ...baseClaim,
    componentKey: 'time:time-2',
    sourceId: 'time-2',
    actualDate: second.date,
    snapshot: { ...baseClaim.snapshot, date: second.date },
  };
  const mixed = {
    ...input,
    sourceKeys: ['time:time-1', 'time:time-2'],
    claims: [baseClaim, claim2],
    timesheets: [baseTime, second],
    allocations: [row([entry('a', 'p1', 60)])],
  };
  const assessed = assessCanonicalTimeEvidence(mixed);
  assert.equal(assessed.normalMinutesComplete, false);
  assert.deepEqual(
    assessed.rows.map((v) => v.state),
    ['complete', 'unallocated']
  );
  const rich = assessCanonicalTimeEvidence({
    ...mixed,
    claims: [
      baseClaim,
      { ...claim2, groupKey: 'rich', wholeAllocationFingerprint: 'frozen' },
    ],
  });
  assert.equal(rich.normalMinutesComplete, false);
  assert.deepEqual(
    rich.rows.map((v) => v.state),
    ['complete', 'unsupported_rich_time']
  );
});

test('normal payroll line is verified after aggregating exact source minutes before rounding', () => {
  const first = { ...baseTime, normalMinutes: 30 },
    second = { ...first, id: 'time-2', date: '2030-03-02' };
  const claim1 = {
      ...baseClaim,
      snapshot: { ...baseClaim.snapshot, normal: 30 },
    },
    claim2 = {
      ...claim1,
      componentKey: 'time:time-2',
      sourceId: 'time-2',
      actualDate: second.date,
      snapshot: { ...claim1.snapshot, date: second.date },
    };
  const sourceKeys = ['time:time-1', 'time:time-2'];
  const source = {
    ...input,
    sourceKeys,
    claims: [claim1, claim2],
    timesheets: [first, second],
  };
  const evidence = assessCanonicalTimeEvidence(source);
  const component = {
    key: 'normal',
    label: 'Normal time',
    type: 'earning' as const,
    unit: 'hour' as const,
    rate: {
      currency: 'SGD',
      minorUnits: 1,
      per: { numerator: 1, denominator: 1 },
    },
    rounding: 'half_up' as const,
    quantities: sourceKeys.map((sourceKey) => ({
      sourceKey,
      quantity: { numerator: 30, denominator: 60 },
    })),
  };
  const calculated = calculatePayrollAmounts({
    currency: 'SGD',
    allocatedCents: 0,
    components: [component],
  }).lines[0]!;
  const line = {
    ...calculated,
    kind: 'calculated',
    category: 'normal_time',
    id: calculated.key,
    sourceCount: sourceKeys.length,
  };
  assert.equal(line.amountCents, 1);
  assert.deepEqual(
    validateCanonicalNormalLine({ line, sourceKeys, evidence }),
    { verified: true, normalMinutes: 60, normalMinutesComplete: false }
  );
  const inconsistent = structuredClone(evidence);
  inconsistent.rows[0]!.state = 'partial';
  assert.throws(() =>
    validateCanonicalNormalLine({ line, sourceKeys, evidence: inconsistent })
  );
  assert.throws(
    () =>
      validateCanonicalNormalLine({
        line,
        sourceKeys,
        evidence: { ...evidence, normalMinutesComplete: true },
      }),
    /cost_inconsistent_time_evidence/
  );
  const stale = assessCanonicalTimeEvidence({
    ...source,
    timesheets: [{ ...first, version: 4 }, second],
  });
  assert.deepEqual(
    validateCanonicalNormalLine({ line, sourceKeys, evidence: stale }),
    { verified: false, reason: 'time_evidence_unavailable' }
  );
  assert.throws(
    () =>
      validateCanonicalNormalLine({
        line,
        sourceKeys: sourceKeys.slice(0, 1),
        evidence,
      }),
    /cost_incomplete_source_assignments/
  );
  assert.throws(
    () =>
      validateCanonicalNormalLine({
        line: { ...line, amountCents: 2 },
        sourceKeys,
        evidence,
      }),
    /cost_payroll_snapshot_mismatch/
  );
});
