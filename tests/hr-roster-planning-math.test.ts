import assert from 'node:assert/strict';
import test from 'node:test';

import { forecastRosterPerson } from '../src/modules/hr/roster-planning/forecast';
import type {
  PlanningKernelConstraints,
  PlanningKernelInput,
  PlanningKernelPerson,
} from '../src/modules/hr/roster-planning/kernel-contract';
import {
  projectPlanningDuty,
  requiredPlanningContext,
  solveRosterPlanning,
  validatePlanningSolution,
} from '../src/modules/hr/roster-planning/solver';

const constraints: PlanningKernelConstraints = {
  weekStartsOn: 1,
  minRestMinutes: 0,
  maxConsecutiveDays: null,
  maxNetMinutesPerDay: null,
  maxNetMinutesPerWeek: null,
  maxNetMinutesPerMonth: null,
};
const rule = {
  startMinute: 540,
  endMinute: 1020,
  breaks: [{ startMinute: 720, endMinute: 780 }],
};
function person(id: string, skills: string[] = []): PlanningKernelPerson {
  return {
    id,
    active: true,
    sites: [{ siteId: 'site', startOn: '2026-01-01', endOn: null }],
    qualifications: skills.map((skillId) => ({
      skillId,
      startOn: '2026-01-01',
      endOn: null,
    })),
    unavailable: [],
    unknownDates: [],
  };
}
function fixture(): PlanningKernelInput {
  const input: PlanningKernelInput = {
    startOn: '2026-11-02',
    endOn: '2026-11-02',
    contextStartOn: '',
    contextEndOn: '',
    people: [person('A')],
    demands: [
      {
        id: 'D',
        businessDate: '2026-11-02',
        siteId: 'site',
        shiftId: 'shift',
        requiredSkillIds: [],
        headcount: 1,
        rule: structuredClone(rule),
      },
    ],
    fixedDuties: [],
    absences: [],
    constraints: { ...constraints },
  };
  context(input);
  return input;
}
function context(input: PlanningKernelInput) {
  const range = requiredPlanningContext(
    input.startOn,
    input.endOn,
    input.constraints
  );
  input.contextStartOn = range.startOn;
  input.contextEndOn = range.endOn;
}
test('C3C kernel unions breaks, splits midnight and preserves the input', () => {
  const duty = {
    startMinute: 1320,
    endMinute: 1620,
    breaks: [
      { startMinute: 1410, endMinute: 1470 },
      { startMinute: 1440, endMinute: 1500 },
    ],
  };
  const before = structuredClone(duty),
    result = projectPlanningDuty('2026-11-30', duty);
  assert.equal(result.totalMinutes, 210);
  assert.deepEqual(result.slices, [
    { date: '2026-11-30', minutes: 90 },
    { date: '2026-12-01', minutes: 120 },
  ]);
  assert.deepEqual(result.occupancyDates, ['2026-11-30', '2026-12-01']);
  assert.deepEqual(duty, before);
  assert.throws(() => projectPlanningDuty('2026-02-30', duty), /date/);
  assert.throws(
    () =>
      projectPlanningDuty('2026-11-30', {
        ...duty,
        breaks: [{ startMinute: 1300, endMinute: 1400 }],
      }),
    /break/
  );
});
test('C3C constraints are explicit and required context includes whole windows and previous-night sources', () => {
  const input = fixture();
  assert.ok(input.contextStartOn <= '2026-10-31');
  assert.ok(input.contextEndOn >= '2026-11-30');
  input.contextStartOn = input.startOn;
  assert.throws(() => solveRosterPlanning(input), /context/);
  context(input);
  input.constraints.weekStartsOn = 7;
  assert.throws(() => solveRosterPlanning(input), /constraints/);
});
test('C3C solver backtracks through a greedy matching trap and fills distinct skill positions', () => {
  const input = fixture();
  input.people = [
    person('A', ['x', 'y']),
    person('B', ['x']),
    person('C', ['y']),
  ];
  input.demands = ['x', 'y', 'y'].map((skill, index) => ({
    ...input.demands[0],
    id: `D${index}`,
    requiredSkillIds: [skill],
  }));
  const before = structuredClone(input),
    result = solveRosterPlanning(input);
  assert.equal(result.status, 'feasible');
  assert.deepEqual(
    result.assignments.map((row) => row.personId),
    ['B', 'A', 'C']
  );
  assert.ok(result.search.nodes > 3);
  assert.equal(validatePlanningSolution(input, result.assignments), true);
  assert.deepEqual(input, before);
});
test('C3C fixed work is retained and counted once, not duplicated or assigned to an unknown site', () => {
  const input = fixture();
  input.people.push(person('B'));
  input.fixedDuties = [
    {
      id: 'fixed',
      personId: 'A',
      businessDate: input.startOn,
      siteId: 'site',
      shiftId: 'shift',
      rule,
    },
  ];
  input.demands[0].headcount = 2;
  const result = solveRosterPlanning(input);
  assert.equal(result.status, 'feasible');
  assert.deepEqual(
    result.assignments.find((row) => row.personId === 'A'),
    {
      demandId: 'D',
      position: 0,
      personId: 'A',
      source: 'existing',
      fixedDutyId: 'fixed',
    }
  );
  assert.equal(
    result.assignments.filter((row) => row.source === 'new').length,
    1
  );
  input.fixedDuties[0].siteId = null;
  assert.equal(solveRosterPlanning(input).status, 'infeasible_proven');
});
test('C3C fixed empty controls, inactive people and source ambiguity are not overwritten', () => {
  for (const mode of ['locked', 'inactive', 'unknown'] as const) {
    const input = fixture();
    if (mode === 'locked')
      input.people[0].unavailable = [
        { date: input.startOn, codes: ['locked'] },
      ];
    if (mode === 'inactive') input.people[0].active = false;
    if (mode === 'unknown')
      input.people[0].unknownDates = [
        { date: input.startOn, codes: ['source_conflict'] },
      ];
    const result = solveRosterPlanning(input);
    assert.equal(result.status, 'infeasible_proven');
    assert.deepEqual(result.assignments, []);
    assert.equal(result.demandDiagnostics[0].eligiblePeople, 0);
  }
});
test('C3C skill and site qualifications cover every overnight occupied date', () => {
  const input = fixture();
  input.demands[0].rule = { startMinute: 1320, endMinute: 1560, breaks: [] };
  input.demands[0].requiredSkillIds = ['x'];
  input.people = [person('A', ['x'])];
  input.people[0].qualifications[0].endOn = input.startOn;
  assert.equal(
    solveRosterPlanning(input).demandDiagnostics[0].rejections[0].code,
    'skill_unavailable'
  );
  input.people[0].qualifications[0].endOn = null;
  input.people[0].sites[0].endOn = input.startOn;
  assert.equal(
    solveRosterPlanning(input).demandDiagnostics[0].rejections[0].code,
    'site_unavailable'
  );
  input.people[0].sites.push({
    siteId: 'site',
    startOn: '2026-11-03',
    endOn: null,
  });
  assert.equal(solveRosterPlanning(input).status, 'feasible');
});
test('C3C approved leave is compared against net work, including next-day work', () => {
  const input = fixture();
  input.absences = [
    {
      id: 'L',
      personId: 'A',
      date: input.startOn,
      startMinute: 720,
      endMinute: 780,
    },
  ];
  assert.equal(solveRosterPlanning(input).status, 'feasible');
  input.absences[0].endMinute = 781;
  assert.equal(
    solveRosterPlanning(input).demandDiagnostics[0].rejections[0].code,
    'approved_leave'
  );
  input.demands[0].rule = { startMinute: 1320, endMinute: 1560, breaks: [] };
  input.absences[0] = {
    id: 'L',
    personId: 'A',
    date: '2026-11-03',
    startMinute: 60,
    endMinute: 120,
  };
  assert.equal(solveRosterPlanning(input).status, 'infeasible_proven');
});
test('C3C minimum rest considers the fixed previous and following outer duty boundaries', () => {
  const input = fixture();
  input.constraints.minRestMinutes = 600;
  context(input);
  input.demands[0].rule = { startMinute: 1080, endMinute: 1320, breaks: [] };
  input.fixedDuties = [
    {
      id: 'previous',
      personId: 'A',
      businessDate: '2026-11-01',
      siteId: 'site',
      shiftId: 'night',
      rule: { startMinute: 1200, endMinute: 1920, breaks: [] },
    },
  ];
  assert.equal(solveRosterPlanning(input).status, 'feasible');
  input.constraints.minRestMinutes = 601;
  context(input);
  assert.equal(
    solveRosterPlanning(input).demandDiagnostics[0].rejections[0].code,
    'minimum_rest'
  );
  input.constraints.minRestMinutes = 600;
  input.fixedDuties = [
    {
      id: 'following',
      personId: 'A',
      businessDate: '2026-11-03',
      siteId: 'site',
      shiftId: 'early',
      rule: { startMinute: 420, endMinute: 600, breaks: [] },
    },
  ];
  assert.equal(solveRosterPlanning(input).status, 'infeasible_proven');
});
test('C3C consecutive work counts positive actual-date slices instead of shift count', () => {
  const input = fixture();
  input.constraints.maxConsecutiveDays = 1;
  context(input);
  input.demands[0].rule = { startMinute: 1320, endMinute: 1560, breaks: [] };
  assert.equal(
    solveRosterPlanning(input).demandDiagnostics[0].rejections[0].code,
    'consecutive_days'
  );
  input.demands[0].rule.breaks = [{ startMinute: 1440, endMinute: 1560 }];
  assert.equal(solveRosterPlanning(input).status, 'feasible');
});
test('C3C day/week/month caps count all fixed sites and candidate contributions once', () => {
  const input = fixture();
  input.startOn = input.endOn = '2026-11-03';
  input.demands[0].businessDate = input.startOn;
  input.fixedDuties = [
    {
      id: 'other-site',
      personId: 'A',
      businessDate: '2026-11-02',
      siteId: 'other',
      shiftId: 'shift',
      rule,
    },
  ];
  for (const [key, code] of [
    ['maxNetMinutesPerWeek', 'week_limit'],
    ['maxNetMinutesPerMonth', 'month_limit'],
  ] as const) {
    input.constraints = { ...constraints, [key]: 839 };
    context(input);
    assert.equal(
      solveRosterPlanning(input).demandDiagnostics[0].rejections[0].code,
      code
    );
    input.constraints[key] = 840;
    assert.equal(solveRosterPlanning(input).status, 'feasible');
  }
  input.constraints = { ...constraints, maxNetMinutesPerDay: 419 };
  context(input);
  const result = solveRosterPlanning(input);
  assert.equal(result.status, 'infeasible_proven');
});
test('C3C an overnight duty crossing a month tests both actual-date cap windows', () => {
  const input = fixture();
  input.startOn = input.endOn = '2026-11-30';
  input.demands[0].businessDate = input.startOn;
  input.demands[0].rule = { startMinute: 1320, endMinute: 1560, breaks: [] };
  input.constraints.maxNetMinutesPerDay = 120;
  input.constraints.maxNetMinutesPerMonth = 120;
  context(input);
  assert.ok(input.contextEndOn >= '2026-12-31');
  assert.equal(solveRosterPlanning(input).status, 'feasible');
  input.fixedDuties.push({
    id: 'future',
    personId: 'A',
    businessDate: '2026-12-03',
    siteId: 'site',
    shiftId: 'shift',
    rule: { startMinute: 600, endMinute: 601, breaks: [] },
  });
  assert.equal(solveRosterPlanning(input).status, 'infeasible_proven');
});
test('C3C fixed baseline contradictions are explained and not silently waived', () => {
  const input = fixture();
  input.constraints.maxNetMinutesPerDay = 400;
  context(input);
  input.fixedDuties = [
    {
      id: 'fixed',
      personId: 'A',
      businessDate: input.startOn,
      siteId: 'site',
      shiftId: 'shift',
      rule,
    },
  ];
  const result = solveRosterPlanning(input);
  assert.equal(result.status, 'infeasible_proven');
  assert.equal(result.baselineIssues[0].code, 'day_limit');
  assert.equal(result.baselineIssues[0].observed, 420);
  assert.equal(result.search.nodes, 0);
});
test('C3C true exhaustive failure is distinct from node or domain budget exhaustion', () => {
  const input = fixture();
  input.people = [person('A'), person('B')];
  input.demands = ['one', 'two', 'three'].map((id) => ({
    ...input.demands[0],
    id,
  }));
  const impossible = solveRosterPlanning(input);
  assert.equal(impossible.status, 'infeasible_proven');
  assert.equal(impossible.search.exhaustive, true);
  assert.deepEqual(impossible.assignments, []);
  input.budget = { maxNodes: 1 };
  const bounded = solveRosterPlanning(input);
  assert.equal(bounded.status, 'search_exhausted');
  assert.equal(bounded.search.exhaustive, false);
  assert.equal(bounded.bestPartial.length, 1);
  input.budget = { maxChecks: 1 };
  assert.equal(solveRosterPlanning(input).status, 'search_exhausted');
});
test('C3C whole-result validation rejects duplicate people, missing slots and borrowed fixed IDs', () => {
  const input = fixture();
  input.people.push(person('B'));
  input.demands[0].headcount = 2;
  const result = solveRosterPlanning(input);
  assert.equal(
    validatePlanningSolution(input, result.assignments.slice(0, 1)),
    false
  );
  assert.equal(
    validatePlanningSolution(
      input,
      result.assignments.map((row) => ({ ...row, personId: 'A' }))
    ),
    false
  );
  assert.equal(
    validatePlanningSolution(
      input,
      result.assignments.map((row) => ({
        ...row,
        source: 'existing',
        fixedDutyId: 'invented',
      }))
    ),
    false
  );
  assert.equal(validatePlanningSolution(input, result.assignments), true);
});
test('C3C 343 independent matching matrices agree with brute-force feasibility', () => {
  let checked = 0;
  for (let a = 1; a < 8; a++)
    for (let b = 1; b < 8; b++)
      for (let c = 1; c < 8; c++) {
        const masks = [a, b, c],
          input = fixture();
        input.people = ['A', 'B', 'C'].map((id, p) =>
          person(
            id,
            masks.flatMap((mask, d) => (mask & (1 << p) ? [`skill${d}`] : []))
          )
        );
        input.demands = masks.map((_, d) => ({
          ...input.demands[0],
          id: `D${d}`,
          requiredSkillIds: [`skill${d}`],
        }));
        const oracle = [0, 1, 2].some((x) =>
          [0, 1, 2].some((y) =>
            [0, 1, 2].some(
              (z) =>
                x !== y &&
                x !== z &&
                y !== z &&
                !!(a & (1 << x)) &&
                !!(b & (1 << y)) &&
                !!(c & (1 << z))
            )
          )
        );
        const result = solveRosterPlanning(input);
        assert.equal(result.status === 'feasible', oracle, `matrix ${masks}`);
        assert.notEqual(result.status, 'search_exhausted');
        checked++;
      }
  assert.equal(checked, 343);
});
test('C3C forecast separates planned quantities, known empty dates and unknown sources', () => {
  const input = fixture();
  input.endOn = '2026-11-04';
  input.demands = [];
  context(input);
  input.fixedDuties = [
    {
      id: 'fixed',
      personId: 'A',
      businessDate: input.startOn,
      siteId: 'site',
      shiftId: 'shift',
      rule,
    },
  ];
  let forecast = forecastRosterPerson(input, 'A');
  assert.deepEqual(
    forecast.days.map((day) => day.plannedNetMinutes),
    [420, 0, 0]
  );
  assert.equal(forecast.totalPlannedNetMinutes, 420);
  assert.equal(forecast.actualIncluded, false);
  assert.equal(forecast.quantity, 'planned_net_minutes');
  input.people[0].unknownDates = [
    { date: '2026-11-03', codes: ['source_conflict'] },
  ];
  forecast = forecastRosterPerson(input, 'A');
  assert.deepEqual(
    forecast.days.map((day) => day.plannedNetMinutes),
    [420, null, null]
  );
  assert.equal(forecast.totalPlannedNetMinutes, null);
  assert.equal(
    forecast.windows.find((window) => window.window === 'month')!
      .plannedNetMinutes,
    null
  );
});
test('C3C forecast includes prior-night sources and complete out-of-range monthly work', () => {
  const input = fixture();
  input.startOn = input.endOn = '2026-11-01';
  input.demands = [];
  context(input);
  input.fixedDuties = [
    {
      id: 'night',
      personId: 'A',
      businessDate: '2026-10-31',
      siteId: 'site',
      shiftId: 'night',
      rule: { startMinute: 1320, endMinute: 1560, breaks: [] },
    },
    {
      id: 'later',
      personId: 'A',
      businessDate: '2026-11-20',
      siteId: 'site',
      shiftId: 'shift',
      rule,
    },
  ];
  const result = forecastRosterPerson(input, 'A');
  assert.equal(result.totalPlannedNetMinutes, 120);
  assert.deepEqual(result.days[0].sourceIds, ['night']);
  assert.equal(
    result.windows.find((window) => window.window === 'month')!
      .plannedNetMinutes,
    540
  );
  assert.equal(
    result.windows.every((window) => window.coverageComplete),
    true
  );
});
test('C3C headcount symmetry retains a complete solution and deterministic input-order independence', () => {
  const input = fixture();
  input.people = ['D', 'C', 'B', 'A'].map((id) => person(id));
  input.demands[0].headcount = 3;
  const first = solveRosterPlanning(input);
  input.people.reverse();
  const second = solveRosterPlanning(input);
  assert.equal(first.status, 'feasible');
  assert.deepEqual(first.assignments, second.assignments);
  assert.deepEqual(
    first.assignments.map((row) => row.personId),
    ['A', 'B', 'C']
  );
});

test('C3C bounded solver handles 100 people and 1000 staffed slots across 31 days', () => {
  const input = fixture();
  input.startOn = '2026-11-01';
  input.endOn = '2026-12-01';
  input.people = Array.from({ length: 100 }, (_, index) =>
    person(`P${String(index).padStart(3, '0')}`)
  );
  input.constraints = {
    ...constraints,
    minRestMinutes: 660,
    maxConsecutiveDays: 6,
    maxNetMinutesPerDay: 420,
    maxNetMinutesPerWeek: 2520,
    maxNetMinutesPerMonth: 10080,
  };
  input.demands = Array.from({ length: 31 }, (_, index) => ({
    id: `D${String(index).padStart(2, '0')}`,
    businessDate: new Date(Date.parse(input.startOn) + index * 86400000)
      .toISOString()
      .slice(0, 10),
    siteId: 'site',
    shiftId: 'shift',
    requiredSkillIds: [],
    headcount: index < 8 ? 33 : 32,
    rule,
  }));
  context(input);
  const result = solveRosterPlanning(input);
  assert.equal(result.status, 'feasible', JSON.stringify(result.search));
  assert.equal(result.assignments.length, 1000);
  assert.equal(validatePlanningSolution(input, result.assignments), true);
  assert.ok(result.search.nodes <= 100000);
  assert.ok(result.search.checks <= 2000000);
  console.log(
    `PLANNING_KERNEL_CAPACITY ${JSON.stringify({ people: 100, days: 31, slots: 1000, ...result.search })}`
  );
});

test('C3C rest boundary captures the prior origin of an overnight duty and unknown context', () => {
  const input = fixture();
  input.startOn = input.endOn = '2026-06-01';
  input.demands[0].businessDate = input.startOn;
  input.demands[0].rule = { startMinute: 0, endMinute: 60, breaks: [] };
  input.constraints.minRestMinutes = 600;
  context(input);
  assert.ok(input.contextStartOn <= '2026-05-30');
  input.fixedDuties = [
    {
      id: 'boundary-night',
      personId: 'A',
      businessDate: '2026-05-30',
      siteId: 'site',
      shiftId: 'night',
      rule: { startMinute: 1439, endMinute: 2879, breaks: [] },
    },
  ];
  assert.equal(solveRosterPlanning(input).status, 'infeasible_proven');
  input.fixedDuties = [];
  input.people[0].unknownDates = [
    { date: '2026-05-30', codes: ['source_conflict'] },
  ];
  const result = solveRosterPlanning(input);
  assert.equal(result.status, 'infeasible_proven');
  assert.equal(
    result.demandDiagnostics[0].rejections[0].code,
    'unknown_context'
  );
});

test('C3C overlapping adjacent-day roster sources produce unknown instead of duplicate forecast minutes', () => {
  const input = fixture();
  input.startOn = '2026-11-01';
  input.endOn = '2026-11-02';
  input.demands = [];
  context(input);
  input.fixedDuties = [
    {
      id: 'night',
      personId: 'A',
      businessDate: '2026-11-01',
      siteId: 'site',
      shiftId: 'night',
      rule: { startMinute: 1320, endMinute: 2040, breaks: [] },
    },
    {
      id: 'day',
      personId: 'A',
      businessDate: '2026-11-02',
      siteId: 'site',
      shiftId: 'day',
      rule: { startMinute: 540, endMinute: 1020, breaks: [] },
    },
  ];
  const forecast = forecastRosterPerson(input, 'A');
  assert.equal(forecast.days[0].plannedNetMinutes, 120);
  assert.equal(forecast.days[1].plannedNetMinutes, null);
  assert.deepEqual(forecast.days[1].unknownCodes, [
    'overlapping_roster_duties',
  ]);
  assert.equal(forecast.totalPlannedNetMinutes, null);
  assert.equal(
    forecast.windows.find((row) => row.window === 'month')!.plannedNetMinutes,
    null
  );
});
