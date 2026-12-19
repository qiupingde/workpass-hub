import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  pairAttendanceEvents,
  type AttendancePairEvent,
  type AttendancePairKind,
} from '../src/modules/hr/attendance/pairing';

const base = Date.UTC(2026, 9, 27, 9);
const event = (
  id: string,
  kind: AttendancePairKind,
  minutes: number,
  patch: Partial<AttendancePairEvent> = {}
): AttendancePairEvent => ({
  id,
  sessionKey: 'session',
  kind,
  occurredAt: base + minutes * 60_000,
  siteId: 'site-a',
  eligible: true,
  ...patch,
});
const pair = (events: AttendancePairEvent[], maxSessionMs = 36 * 3_600_000) =>
  pairAttendanceEvents({ events, maxSessionMs });
const valid = () => [
  event('in', 'clock_in', 0),
  event('b1', 'break_start', 180),
  event('b2', 'break_end', 225),
  event('b3', 'break_start', 360),
  event('b4', 'break_end', 375),
  event('out', 'clock_out', 540),
];
test('pairs a work span and independent break intervals without double deduction', () => {
  const s = pair(valid()).sessions[0];
  assert.equal(s.status, 'closed');
  assert.equal(s.workIntervals.length, 1);
  assert.equal(
    (s.workIntervals[0].endAt - s.workIntervals[0].startAt) / 60_000,
    540
  );
  assert.deepEqual(
    s.breakIntervals.map((b) => (b.endAt - b.startAt) / 60_000),
    [45, 15]
  );
  assert.deepEqual(s.anomalies, []);
  assert.equal(s.eventIds.length, 6);
});
test('unordered delivery uses occurrence time while input arrays remain unchanged', () => {
  const events = valid().reverse();
  const before = structuredClone(events);
  assert.deepEqual(pair(events), pair(valid()));
  assert.deepEqual(events, before);
});
test('session keys never infer a pair across separate captures', () => {
  const r = pair([
    event('in', 'clock_in', 0, { sessionKey: 'a' }),
    event('out', 'clock_out', 60, { sessionKey: 'b' }),
  ]);
  assert.equal(r.sessions.length, 2);
  assert.equal(r.sessions[0].status, 'open');
  assert.equal(r.sessions[1].status, 'anomalous');
  assert.ok(r.sessions.every((s) => !s.workIntervals.length));
});
test('valid open clock does not fabricate clock-out or absence', () => {
  const s = pair([event('in', 'clock_in', 0)]).sessions[0];
  assert.equal(s.startAt, base);
  assert.equal(s.endAt, null);
  assert.equal(s.status, 'open');
  assert.deepEqual(s.anomalies, []);
  assert.deepEqual(s.workIntervals, []);
});
test('an open break remains open without inventing its end', () => {
  const s = pair([event('in', 'clock_in', 0), event('b', 'break_start', 60)])
    .sessions[0];
  assert.equal(s.status, 'open');
  assert.equal(s.endAt, null);
  assert.deepEqual(s.breakIntervals, []);
});
test('held events neither mutate state nor acquire pairing eligibility', () => {
  const r = pair([
    event('held', 'clock_in', 0, { eligible: false }),
    event('out', 'clock_out', 60),
  ]);
  assert.deepEqual(r.heldEventIds, ['held']);
  assert.equal(r.sessions[0].status, 'anomalous');
  assert.ok(!r.sessions[0].eventIds.includes('held'));
});
test('all held input yields evidence ids and no fabricated session', () => {
  const r = pair([event('held', 'clock_in', 0, { eligible: false })]);
  assert.deepEqual(r, { sessions: [], heldEventIds: ['held'] });
});
for (const [name, events, code] of [
  [
    'duplicate clock-in',
    [
      event('i', 'clock_in', 0),
      event('i2', 'clock_in', 1),
      event('o', 'clock_out', 60),
    ],
    'duplicate_in',
  ],
  [
    'duplicate clock-out',
    [
      event('i', 'clock_in', 0),
      event('o', 'clock_out', 60),
      event('o2', 'clock_out', 61),
    ],
    'duplicate_out',
  ],
  ['orphan clock-out', [event('o', 'clock_out', 60)], 'orphan_out'],
  [
    'orphan break-end',
    [
      event('i', 'clock_in', 0),
      event('b', 'break_end', 30),
      event('o', 'clock_out', 60),
    ],
    'orphan_break_end',
  ],
  [
    'nested breaks',
    [
      event('i', 'clock_in', 0),
      event('b1', 'break_start', 20),
      event('b2', 'break_start', 25),
      event('b3', 'break_end', 30),
      event('o', 'clock_out', 60),
    ],
    'nested_break',
  ],
  [
    'break before clock-in',
    [
      event('b1', 'break_start', 0),
      event('b2', 'break_end', 10),
      event('i', 'clock_in', 20),
      event('o', 'clock_out', 60),
    ],
    'break_without_open',
  ],
  [
    'clock-out during break',
    [
      event('i', 'clock_in', 0),
      event('b', 'break_start', 30),
      event('o', 'clock_out', 60),
    ],
    'out_during_break',
  ],
  [
    'break after clock-out',
    [
      event('i', 'clock_in', 0),
      event('o', 'clock_out', 60),
      event('b1', 'break_start', 70),
      event('b2', 'break_end', 80),
    ],
    'break_without_open',
  ],
  [
    'site mismatch',
    [
      event('i', 'clock_in', 0),
      event('o', 'clock_out', 60, { siteId: 'site-b' }),
    ],
    'site_mismatch',
  ],
  [
    'ambiguous simultaneous actions',
    [event('i', 'clock_in', 0), event('o', 'clock_out', 0)],
    'ambiguous_timestamp',
  ],
  [
    'reverse device time',
    [event('i', 'clock_in', 60), event('o', 'clock_out', 0)],
    'orphan_out',
  ],
] as const)
  test(`${name} preserves evidence but produces no adoptable intervals`, () => {
    const s = pair([...events]).sessions[0];
    assert.equal(s.status, 'anomalous');
    assert.ok(s.anomalies.some((a) => a.code === code));
    assert.deepEqual(s.workIntervals, []);
    assert.deepEqual(s.breakIntervals, []);
    assert.equal(s.eventIds.length, events.length);
  });
test('separate same-day sessions and site transfer do not merge travel time', () => {
  const s = pair([
    event('a', 'clock_in', 0, { sessionKey: 'a' }),
    event('b', 'clock_out', 60, { sessionKey: 'a' }),
    event('c', 'clock_in', 90, { sessionKey: 'b', siteId: 'site-b' }),
    event('d', 'clock_out', 150, { sessionKey: 'b', siteId: 'site-b' }),
  ]).sessions;
  assert.equal(s.length, 2);
  assert.ok(s.every((v) => v.status === 'closed'));
  assert.deepEqual(
    s.map((v) => (v.endAt! - v.startAt!) / 60_000),
    [60, 60]
  );
});
test('cross-night is preserved in real timestamps without local day truncation', () => {
  const s = pair([
    event('i', 'clock_in', 13 * 60),
    event('o', 'clock_out', 21 * 60),
  ]).sessions[0];
  assert.equal(s.status, 'closed');
  assert.equal((s.endAt! - s.startAt!) / 3_600_000, 8);
});
test('maximum duration includes breaks and rejects only above exact limit', () => {
  assert.equal(
    pair([event('i', 'clock_in', 0), event('o', 'clock_out', 60)], 3_600_000)
      .sessions[0].status,
    'closed'
  );
  const s = pair(
    [
      event('i', 'clock_in', 0),
      event('o', 'clock_out', 60, { occurredAt: base + 3_600_001 }),
    ],
    3_600_000
  ).sessions[0];
  assert.equal(s.status, 'anomalous');
  assert.ok(s.anomalies.some((a) => a.code === 'interval_too_long'));
});
test('duplicate identity is rejected rather than silently collapsing different evidence', () => {
  assert.throws(
    () => pair([event('same', 'clock_in', 0), event('same', 'clock_out', 60)]),
    /Duplicate/
  );
});
test('invalid timestamps, missing association and invalid duration fail closed', () => {
  for (const occurredAt of [-1, NaN, Infinity, 1.5])
    assert.throws(
      () => pair([event('i', 'clock_in', 0, { occurredAt })]),
      RangeError
    );
  assert.throws(
    () => pair([event('i', 'clock_in', 0, { sessionKey: '' })]),
    RangeError
  );
  assert.throws(() => pair([], 0), RangeError);
});
test('every permutation of a short valid stream returns the same deterministic evidence', () => {
  const original = valid()
    .slice(0, 3)
    .concat(event('out', 'clock_out', 540));
  const permutations = (xs: AttendancePairEvent[]): AttendancePairEvent[][] =>
    xs.length
      ? xs.flatMap((x, i) =>
          permutations(xs.filter((_, j) => i !== j)).map((rest) => [x, ...rest])
        )
      : [[]];
  const expected = pair(original);
  for (const p of permutations(original)) assert.deepEqual(pair(p), expected);
});
