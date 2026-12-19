import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { RosterSourceKind } from '../src/config/hr/roster';
import type { ScheduleDayRule } from '../src/config/hr/scheduling';
import {
  resolveRosterCandidates,
  rosterOccupancyOverlaps,
  type RosterResolutionCandidate,
} from '../src/modules/hr/roster/resolution';

const rule = (
  startMinute = 540,
  endMinute = 1080,
  dayType: ScheduleDayRule['dayType'] = 'work'
): ScheduleDayRule => ({
  weekday: 1,
  dayType,
  startMinute,
  endMinute,
  breaks: [],
});
const candidate = (
  kind: RosterSourceKind,
  id: string = kind,
  targetKind: 'shift' | 'unassigned' = 'shift'
): RosterResolutionCandidate => ({
  kind,
  id,
  version: 1,
  targetKind,
  rule: targetKind === 'shift' ? rule() : null,
});
const permutations = <T>(values: T[]): T[][] =>
  values.length
    ? values.flatMap((v, i) =>
        permutations(values.filter((_, j) => j !== i)).map((rest) => [
          v,
          ...rest,
        ])
      )
    : [[]];

test('four explicit priority levels select the same source for every input order without mutating candidates', () => {
  const values = [
    candidate('site'),
    candidate('team'),
    candidate('person'),
    candidate('day_override'),
  ];
  for (let length = 1; length <= values.length; length++) {
    for (const order of permutations(values.slice(0, length))) {
      const original = JSON.stringify(order),
        result = resolveRosterCandidates(order);
      assert.equal(result.status, 'scheduled');
      assert.equal(result.selected, values[length - 1]);
      assert.equal(result.highest.length, 1);
      assert.equal(result.shadowed.length, length - 1);
      assert.equal(JSON.stringify(order), original);
    }
  }
});

test('same-level identical rules conflict; an explicit higher layer hides the conflict until removed', () => {
  const first = candidate('team', 'team-A'),
    second = candidate('team', 'team-B'),
    personal = candidate('person');
  for (const order of permutations([first, second, candidate('site')])) {
    const result = resolveRosterCandidates(order);
    assert.equal(result.status, 'conflict');
    assert.equal(result.selected, null);
    assert.deepEqual(result.highest.map((x) => x.id).sort(), [
      'team-A',
      'team-B',
    ]);
  }
  const withOverride = resolveRosterCandidates([first, second, personal]);
  assert.equal(withOverride.selected, personal);
  assert.equal(withOverride.shadowed.length, 2);
  assert.equal(resolveRosterCandidates([first, second]).status, 'conflict');
});

test('no source, explicit unassigned and a scheduled rest day remain distinct', () => {
  const empty = resolveRosterCandidates([]);
  assert.equal(empty.status, 'unassigned');
  assert.equal(empty.unassignedReason, 'no_source');
  assert.equal(empty.selected, null);
  const explicit = candidate('day_override', 'explicit-empty', 'unassigned');
  const result = resolveRosterCandidates([candidate('person'), explicit]);
  assert.equal(result.status, 'unassigned');
  assert.equal(result.unassignedReason, 'explicit');
  assert.equal(result.selected, explicit);
  const rest = {
    ...candidate('person'),
    rule: {
      ...rule(),
      dayType: 'rest' as const,
      startMinute: null,
      endMinute: null,
    },
  };
  assert.equal(resolveRosterCandidates([rest]).status, 'scheduled');
  assert.equal(resolveRosterCandidates([rest]).unassignedReason, null);
});

test('two explicit unassigned sources conflict and invalid target shapes never silently fall back', () => {
  assert.equal(
    resolveRosterCandidates([
      candidate('day_override', 'a', 'unassigned'),
      candidate('day_override', 'b', 'unassigned'),
    ]).status,
    'conflict'
  );
  assert.throws(
    () => resolveRosterCandidates([{ ...candidate('person'), rule: null }]),
    /do not agree/
  );
  assert.throws(
    () =>
      resolveRosterCandidates([
        { ...candidate('person'), kind: '__proto__' as RosterSourceKind },
      ]),
    /Unknown/
  );
  assert.throws(
    () =>
      resolveRosterCandidates([
        { ...candidate('person'), targetKind: 'unassigned' },
      ]),
    /do not agree/
  );
});

test('overnight overlap includes breaks and reports minutes relative to the first date regardless of input order', () => {
  const days = [
    {
      businessDate: '2035-06-15',
      rule: {
        ...rule(1320, 2040),
        breaks: [{ startMinute: 1980, endMinute: 2040 }],
      },
    },
    { businessDate: '2035-06-16', rule: rule(540, 1080) },
  ];
  const expected = [
    {
      firstDate: '2035-06-15',
      secondDate: '2035-06-16',
      startMinute: 1980,
      endMinute: 2040,
    },
  ];
  assert.deepEqual(rosterOccupancyOverlaps(days), expected);
  assert.deepEqual(rosterOccupancyOverlaps([...days].reverse()), expected);
});

test('touching windows and unassigned days do not overlap; rest/non-work windows still occupy time', () => {
  for (const type of ['work', 'rest', 'non_work'] as const) {
    assert.deepEqual(
      rosterOccupancyOverlaps([
        { businessDate: '2035-06-15', rule: rule(1320, 1980, type) },
        { businessDate: '2035-06-16', rule: rule(540, 1080) },
      ]),
      []
    );
    assert.equal(
      rosterOccupancyOverlaps([
        { businessDate: '2035-06-15', rule: rule(1320, 2040, type) },
        { businessDate: '2035-06-16', rule: rule(540, 1080) },
      ]).length,
      1
    );
  }
  assert.deepEqual(
    rosterOccupancyOverlaps([
      { businessDate: '2035-06-15', rule: null },
      {
        businessDate: '2035-06-16',
        rule: { ...rule(), startMinute: null, endMinute: null },
      },
    ]),
    []
  );
});

test('same-business-day candidates are left to priority resolution while adjacent calendar boundaries remain correct', () => {
  assert.deepEqual(
    rosterOccupancyOverlaps([
      { businessDate: '2035-06-15', rule: rule() },
      { businessDate: '2035-06-15', rule: rule() },
    ]),
    []
  );
  for (const [first, second] of [
    ['2035-12-31', '2036-01-01'],
    ['2036-02-29', '2036-03-01'],
  ]) {
    assert.deepEqual(
      rosterOccupancyOverlaps([
        { businessDate: second, rule: rule(0, 60) },
        { businessDate: first, rule: rule(1380, 1500) },
      ]),
      [
        {
          firstDate: first,
          secondDate: second,
          startMinute: 1440,
          endMinute: 1500,
        },
      ]
    );
  }
});

test('invalid civil dates and occupancy intervals reject rather than coercing to a different date or shift', () => {
  for (const date of [
    '2035-02-29',
    '2036-02-30',
    '2035-13-01',
    '2035-06-1',
    'not-a-date',
  ])
    assert.throws(
      () => rosterOccupancyOverlaps([{ businessDate: date, rule: null }]),
      /date/
    );
  for (const invalid of [
    { startMinute: 540, endMinute: null },
    { startMinute: -1, endMinute: 60 },
    { startMinute: 1440, endMinute: 1500 },
    { startMinute: 0, endMinute: 1441 },
    { startMinute: 540.5, endMinute: 600 },
    { startMinute: 540, endMinute: 540 },
    { startMinute: 540, endMinute: 500 },
  ])
    assert.throws(
      () =>
        rosterOccupancyOverlaps([
          { businessDate: '2035-06-15', rule: { ...rule(), ...invalid } },
        ]),
      /interval/
    );
});

test('400 deterministic adjacent-day cases match an independent minute-cell occupancy oracle', () => {
  let state = 20261027;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
  for (let i = 0; i < 400; i++) {
    const start = random() % 1440,
      end = start + 1 + (random() % 1440);
    const nextStart = random() % 1440,
      nextEnd = nextStart + 1 + (random() % 1440);
    const occupied = new Set(
      Array.from({ length: end - start }, (_, n) => start + n)
    );
    const intersection: number[] = [];
    for (let minute = 1440 + nextStart; minute < 1440 + nextEnd; minute++)
      if (occupied.has(minute)) intersection.push(minute);
    const result = rosterOccupancyOverlaps([
      { businessDate: '2035-06-15', rule: rule(start, end) },
      { businessDate: '2035-06-16', rule: rule(nextStart, nextEnd) },
    ]);
    if (!intersection.length) assert.deepEqual(result, [], `case ${i}`);
    else
      assert.deepEqual(
        result,
        [
          {
            firstDate: '2035-06-15',
            secondDate: '2035-06-16',
            startMinute: intersection[0],
            endMinute: intersection.at(-1)! + 1,
          },
        ],
        `case ${i}`
      );
  }
});
