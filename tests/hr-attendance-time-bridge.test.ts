import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AttendanceInterval } from '../src/config/hr/attendance';
import { bridgeAttendanceTime } from '../src/modules/hr/attendance/time-bridge';

const at = (iso: string) => Date.parse(iso);
const base = at('2026-10-26T00:00:00Z');
const interval = (
  start: number,
  end: number,
  ids = ['e1', 'e2']
): AttendanceInterval => ({
  startAt: base + start * 60_000,
  endAt: base + end * 60_000,
  eventIds: ids,
});
const bridge = (
  workIntervals: AttendanceInterval[],
  breakIntervals: AttendanceInterval[] = []
) =>
  bridgeAttendanceTime({
    businessDate: '2026-10-26',
    timezone: 'Asia/Singapore',
    workIntervals,
    breakIntervals,
  });

test('UTC duration remains distinct from local schedule minutes and excludes actual breaks once', () => {
  const result = bridge(
    [interval(60, 600)],
    [interval(240, 300), interval(270, 330)]
  );
  assert.deepEqual(result.blockers, []);
  assert.equal(result.observedElapsedMinutes, 540);
  assert.equal(result.elapsedMinutes, 450);
  assert.deepEqual(result.observed, [{ startMinute: 540, endMinute: 1080 }]);
  assert.deepEqual(result.actualBreaks, [{ startMinute: 720, endMinute: 810 }]);
  assert.deepEqual(result.workSlices, [
    {
      date: '2026-10-26',
      startAt: base + 60 * 60000,
      endAt: base + 600 * 60000,
      startMinute: 540,
      endMinute: 1080,
      eventIds: ['e1', 'e2'],
    },
  ]);
});
test('cross-midnight intervals split exact UTC and local day boundaries, without inventing gaps', () => {
  const result = bridge(
    [interval(900, 1020), interval(1080, 1140, ['e3', 'e4'])],
    [interval(950, 970)]
  );
  assert.equal(result.elapsedMinutes, 160);
  assert.deepEqual(result.observed, [
    { startMinute: 1380, endMinute: 1440 },
    { startMinute: 1440, endMinute: 1500 },
    { startMinute: 1560, endMinute: 1620 },
  ]);
  assert.deepEqual(result.actualBreaks, [
    { startMinute: 1430, endMinute: 1440 },
    { startMinute: 1440, endMinute: 1450 },
  ]);
  assert.deepEqual(
    result.workSlices.map((x) => [x.date, x.startMinute, x.endMinute]),
    [
      ['2026-10-26', 1380, 1440],
      ['2026-10-27', 0, 60],
      ['2026-10-27', 120, 180],
    ]
  );
});
test('overlapping and adjacent work is unioned before quantization with source IDs preserved', () => {
  const result = bridge([
    interval(60.2, 62, ['b']),
    interval(61, 63.8, ['a']),
    interval(63.8, 65, ['c']),
  ]);
  assert.equal(result.observedElapsedMinutes, 4);
  assert.deepEqual(result.observed, [{ startMinute: 541, endMinute: 545 }]);
  assert.deepEqual(result.workSlices[0]?.eventIds, ['a', 'b', 'c']);
  assert.deepEqual(result.warnings, ['subminute_truncated']);
});
test('a twenty-second actual break never disappears into zero and falsely credits a full work minute', () => {
  const result = bridge([interval(60, 61)], [interval(60 + 1 / 3, 60 + 2 / 3)]);
  assert.equal(result.observedElapsedMinutes, 1);
  assert.equal(result.elapsedMinutes, 0);
  assert.deepEqual(result.actualBreaks, [{ startMinute: 540, endMinute: 541 }]);
  assert.ok(result.warnings.includes('subminute_truncated'));
});
test('break portions outside observed work are ignored with a warning and never become negative time', () => {
  const result = bridge(
    [interval(60, 90), interval(120, 150)],
    [interval(0, 75), interval(80, 140), interval(200, 210)]
  );
  assert.equal(result.elapsedMinutes, 15);
  assert.ok(result.warnings.includes('break_outside_observed_ignored'));
  assert.deepEqual(result.actualBreaks, [
    { startMinute: 540, endMinute: 555 },
    { startMinute: 560, endMinute: 570 },
    { startMinute: 600, endMinute: 620 },
  ]);
});
test('sub-minute work is held rather than reported as a useful zero-hour day', () => {
  const result = bridge([interval(60.1, 60.9)]);
  assert.deepEqual(result.blockers, ['no_complete_work_minutes']);
  assert.equal(result.elapsedMinutes, 0);
  assert.deepEqual(result.observed, []);
});
test('no closed work produces an explicit blocker, not an absence decision', () => {
  assert.deepEqual(bridge([]).blockers, ['no_closed_work_intervals']);
});
for (const [label, date, timezone, start, end] of [
  [
    'spring skip',
    '2026-03-08',
    'America/New_York',
    '2026-03-08T06:30:00Z',
    '2026-03-08T07:30:00Z',
  ],
  [
    'fall repeat',
    '2026-11-01',
    'America/New_York',
    '2026-11-01T05:30:00Z',
    '2026-11-01T06:30:00Z',
  ],
  [
    'wholly inside repeated hour',
    '2026-11-01',
    'America/New_York',
    '2026-11-01T06:15:00Z',
    '2026-11-01T06:30:00Z',
  ],
  [
    'half-hour DST transition',
    '2026-04-05',
    'Australia/Lord_Howe',
    '2026-04-04T14:45:00Z',
    '2026-04-04T15:45:00Z',
  ],
] as const)
  test(`${label} preserves UTC elapsed and refuses ambiguous civil buckets`, () => {
    const result = bridgeAttendanceTime({
      businessDate: date,
      timezone,
      workIntervals: [
        { startAt: at(start), endAt: at(end), eventIds: ['a', 'b'] },
      ],
      breakIntervals: [],
    });
    assert.deepEqual(result.blockers, ['dst_transition_requires_review']);
    assert.equal(result.elapsedMinutes, (at(end) - at(start)) / 60000);
    assert.deepEqual(result.observed, []);
    assert.deepEqual(result.workSlices, []);
  });
test('ordinary date in a DST timezone remains usable', () => {
  const result = bridgeAttendanceTime({
    businessDate: '2026-11-02',
    timezone: 'America/New_York',
    workIntervals: [
      {
        startAt: at('2026-11-02T14:00:00Z'),
        endAt: at('2026-11-02T22:00:00Z'),
        eventIds: ['a'],
      },
    ],
    breakIntervals: [],
  });
  assert.deepEqual(result.blockers, []);
  assert.deepEqual(result.observed, [{ startMinute: 540, endMinute: 1020 }]);
});
test('quarter-hour UTC offsets map without assuming whole-hour timezones', () => {
  const result = bridgeAttendanceTime({
    businessDate: '2026-10-26',
    timezone: 'Asia/Kathmandu',
    workIntervals: [interval(15, 75)],
    breakIntervals: [],
  });
  assert.deepEqual(result.blockers, []);
  assert.deepEqual(result.observed, [{ startMinute: 360, endMinute: 420 }]);
});
test('business window admits an exact second midnight end but refuses earlier or third-day evidence', () => {
  assert.deepEqual(bridge([interval(2399, 2400)]).blockers, []);
  for (const work of [
    [interval(-481, -480)],
    [interval(2400, 2401)],
    [interval(0, 4321)],
  ]) {
    const result = bridge(work);
    assert.deepEqual(result.blockers, ['outside_business_window']);
    assert.deepEqual(result.observed, []);
  }
});
test('invalid dates, zones, event IDs and times are rejected without a guessed timezone', () => {
  assert.throws(() =>
    bridgeAttendanceTime({
      businessDate: '2026-02-30',
      timezone: 'UTC',
      workIntervals: [],
      breakIntervals: [],
    })
  );
  assert.throws(() =>
    bridgeAttendanceTime({
      businessDate: '2026-10-26',
      timezone: 'Missing/Zone',
      workIntervals: [],
      breakIntervals: [],
    })
  );
  for (const item of [
    { ...interval(0, 1), startAt: NaN },
    { ...interval(0, 1), endAt: base + 0.5 },
    { ...interval(0, 1), eventIds: [] },
    interval(2, 1),
  ])
    assert.throws(() => bridge([item]));
});
test('inputs remain immutable and ordered input cannot affect the result', () => {
  const a = interval(60, 120, ['b', 'a']),
    b = interval(100, 180, ['d', 'c']);
  Object.freeze(a.eventIds);
  Object.freeze(a);
  Object.freeze(b.eventIds);
  Object.freeze(b);
  const list = [a, b];
  Object.freeze(list);
  assert.deepEqual(
    bridgeAttendanceTime({
      businessDate: '2026-10-26',
      timezone: 'Asia/Singapore',
      workIntervals: list,
      breakIntervals: [],
    }),
    bridge([b, a])
  );
});
test('independent sampled-minute oracle agrees on 80 deterministic fragmented streams', () => {
  let seed = 9271;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  for (let scenario = 0; scenario < 80; scenario++) {
    const work: Array<AttendanceInterval> = [],
      breaks: Array<AttendanceInterval> = [];
    for (let i = 0; i < 6; i++) {
      const start = next() % 600;
      work.push(
        interval(start / 10, (start + 1 + (next() % 90)) / 10, [`w${i}`])
      );
    }
    for (let i = 0; i < 5; i++) {
      const start = next() % 650;
      breaks.push(
        interval(start / 10, (start + 1 + (next() % 40)) / 10, [`b${i}`])
      );
    }
    // Each 100 ms sample spans an interval on the fixture's 6-second grid.
    // A minute is credited only if all its samples are work and none is break.
    let observed = 0,
      net = 0;
    for (let minute = 0; minute < 80; minute++) {
      let fullWork = true,
        touchesBreak = false;
      for (let tick = 0; tick < 600; tick++) {
        const stamp = base + minute * 60000 + tick * 100;
        if (!work.some((x) => x.startAt <= stamp && stamp < x.endAt))
          fullWork = false;
        if (breaks.some((x) => x.startAt <= stamp && stamp < x.endAt))
          touchesBreak = true;
      }
      if (fullWork) {
        observed++;
        if (!touchesBreak) net++;
      }
    }
    const result = bridge(work, breaks);
    assert.equal(
      result.observedElapsedMinutes,
      observed,
      `observed scenario ${scenario}`
    );
    assert.equal(result.elapsedMinutes, net, `net scenario ${scenario}`);
  }
});
