import assert from 'node:assert/strict';
import { test } from 'node:test';

import type {
  ScheduleCalculationInput,
  ScheduleInterval,
  ScheduleMinuteBuckets,
  ScheduleShiftDefinition,
} from '../src/config/hr/scheduling';
import { calculateSchedule } from '../src/modules/hr/scheduling/calculation';

const interval = (
  startMinute: number,
  endMinute: number
): ScheduleInterval => ({ startMinute, endMinute });
const rounding = {
  minimumMinutes: 15,
  roundingMinutes: 15 as const,
  rounding: 'floor' as const,
};
const definition: ScheduleShiftDefinition = {
  code: 'DAY',
  name: 'Explicit learning shift',
  enabled: true,
  validFrom: '2026-01-01',
  validUntil: null,
  days: Array.from({ length: 7 }, (_, i) => ({
    weekday: i + 1,
    dayType: i < 5 ? ('work' as const) : ('rest' as const),
    startMinute: 540,
    endMinute: 1080,
    breaks: [interval(720, 780)],
  })),
  earlyOvertime: rounding,
  lateOvertime: rounding,
  restDay: rounding,
  publicHoliday: rounding,
  lateGraceMinutes: 5,
  earlyLeaveGraceMinutes: 5,
  graceMode: 'anomaly_only',
  maxWorkMinutes: 600,
};
function fixture(
  patch: Partial<ScheduleCalculationInput> = {}
): ScheduleCalculationInput {
  return structuredClone({
    businessDate: '2026-11-02',
    rule: definition.days[0],
    definition,
    observed: [interval(540, 1080)],
    actualBreaks: [],
    earlyOvertimeConfirmed: false,
    lateOvertimeConfirmed: false,
    calendar: [
      {
        date: '2026-11-02',
        holiday: false,
        holidayName: null,
        workingOverride: false,
      },
      {
        date: '2026-11-03',
        holiday: false,
        holidayName: null,
        workingOverride: false,
      },
    ],
    approvedLeave: [],
    ...patch,
  });
}
const workKeys = [
  'normalMinutes',
  'earlyOvertimeMinutes',
  'lateOvertimeMinutes',
  'restDayMinutes',
  'publicHolidayMinutes',
  'nonWorkingDayMinutes',
  'unconfirmedEarlyMinutes',
  'unconfirmedLateMinutes',
] as const;
const workTotal = (buckets: ScheduleMinuteBuckets) =>
  workKeys.reduce((n, k) => n + buckets[k], 0);

test('planned, observed, net and counted quantities have separate meanings; input is immutable', () => {
  const input = fixture();
  const original = structuredClone(input);
  const result = calculateSchedule(input);
  assert.equal(result.plannedMinutes, 480);
  assert.equal(result.expectedMinutes, 480);
  assert.equal(result.observedMinutes, 540);
  assert.equal(result.netObservedMinutes, 480);
  assert.equal(result.buckets!.normalMinutes, 480);
  assert.equal(result.buckets!.breakMinutes, 60);
  assert.deepEqual(result.blockers, []);
  assert.deepEqual(input, original);
  assert.equal(result.measurementBasis, 'local_clock_minutes');
});

test('overlapping observations and fixed/actual breaks are each counted once', () => {
  const input = fixture({
    observed: [interval(540, 900), interval(780, 1080)],
    actualBreaks: [interval(750, 810), interval(775, 800), interval(300, 400)],
  });
  input.rule.breaks.push(interval(730, 750));
  const result = calculateSchedule(input);
  assert.equal(result.observedMinutes, 540);
  assert.equal(result.buckets!.breakMinutes, 90);
  assert.equal(result.netObservedMinutes, 450);
  assert.equal(result.plannedMinutes, 480);
  assert.equal(result.buckets!.normalMinutes, 450);
  assert.ok(result.warnings.includes('worked_through_fixed_break'));
});

test('working through the fixed break and punching a later break is flagged, or deducts only the actual break when configured', () => {
  const input = fixture({ actualBreaks: [interval(780, 840)] });
  const both = calculateSchedule(input);
  assert.equal(both.buckets!.breakMinutes, 120);
  assert.deepEqual(both.warnings, ['worked_through_fixed_break']);
  input.definition.breakDeduction = 'actual_when_recorded';
  const result = calculateSchedule(input);
  assert.equal(result.buckets!.breakMinutes, 60);
  assert.equal(result.netObservedMinutes, 480);
  assert.equal(result.buckets!.normalMinutes, 480);
  assert.equal(result.buckets!.lateArrivalMinutes, 0);
  assert.equal(result.buckets!.earlyDepartureMinutes, 0);
  assert.deepEqual(result.warnings, []);
  assert.ok(result.trace.some((v) => v.code === 'actual_breaks_replace_fixed'));
  // A short punched break cannot turn a skipped fixed break into extra normal time
  // beyond the contracted shift: only 10 minutes of the fixed break are released.
  const skipped = calculateSchedule({
    ...input,
    actualBreaks: [interval(900, 910)],
  });
  assert.equal(skipped.buckets!.breakMinutes, 60);
  assert.equal(skipped.buckets!.normalMinutes, 480);
  assert.deepEqual(skipped.warnings, ['worked_through_fixed_break']);
  // Session slices deduct the same minutes as the whole day.
  const slices = [interval(540, 750), interval(750, 1080)].map(
    (slice) =>
      calculateSchedule({
        ...input,
        observed: [slice],
        actualBreaks: [interval(900, 910)],
      }).buckets!.normalMinutes
  );
  assert.equal(slices[0] + slices[1], 480);
  // Without a punched break the fixed break still applies in either mode.
  const fixedOnly = calculateSchedule({ ...input, actualBreaks: [] });
  assert.equal(fixedOnly.buckets!.breakMinutes, 60);
  assert.equal(fixedOnly.netObservedMinutes, 480);
  // A punched break that is the fixed break is not a warning.
  const same = calculateSchedule(
    fixture({ actualBreaks: [interval(720, 780)] })
  );
  assert.deepEqual(same.warnings, []);
});

test('a public holiday on a working shift suspends expected work without hiding holiday work', () => {
  const holiday = (patch: Partial<ScheduleCalculationInput> = {}) => {
    const input = fixture(patch);
    input.calendar[0].holiday = true;
    return calculateSchedule(input);
  };
  const absent = holiday({ observed: [] });
  assert.equal(absent.plannedMinutes, 480);
  assert.equal(absent.expectedMinutes, 0);
  assert.deepEqual(
    absent.trace.find((v) => v.code === 'holiday_suspension'),
    { code: 'holiday_suspension', minutes: 480 }
  );
  const partial = holiday({ observed: [interval(540, 660)] });
  assert.equal(partial.expectedMinutes, 0);
  assert.equal(partial.buckets!.publicHolidayMinutes, 120);
  assert.equal(partial.buckets!.earlyDepartureMinutes, 0);
  assert.equal(partial.buckets!.lateArrivalMinutes, 0);
  const override = fixture({ observed: [interval(540, 660)] });
  override.calendar[0].holiday = true;
  override.calendar[0].workingOverride = true;
  const worked = calculateSchedule(override);
  assert.equal(worked.expectedMinutes, 480);
  assert.equal(worked.buckets!.earlyDepartureMinutes, 360);
});

test('adjacent work intervals do not double-count endpoints or invent break time', () => {
  const result = calculateSchedule(
    fixture({
      observed: [interval(540, 720), interval(780, 900), interval(900, 1080)],
    })
  );
  assert.equal(result.observedMinutes, 480);
  assert.equal(result.netObservedMinutes, 480);
  assert.equal(result.buckets!.breakMinutes, 0);
  assert.equal(result.buckets!.normalMinutes, 480);
});

test('missing observations are unresolved, never fabricated zero hours or absence', () => {
  const result = calculateSchedule(fixture({ observed: [] }));
  assert.deepEqual(result.blockers, ['missing_observations']);
  assert.equal(result.buckets, null);
  assert.equal(result.rawBuckets, null);
  assert.equal(result.observedMinutes, null);
  assert.equal(result.netObservedMinutes, null);
  assert.equal(result.roundingDeltaMinutes, null);
  assert.equal(result.plannedMinutes, 480);
});

test('a break-only observation is shown as evidence with no net work, not absence', () => {
  const result = calculateSchedule(fixture({ observed: [interval(720, 780)] }));
  assert.equal(result.netObservedMinutes, 0);
  assert.ok(result.warnings.includes('no_work_observations'));
  assert.equal(result.buckets!.lateArrivalMinutes, 0);
  assert.equal(result.buckets!.earlyDepartureMinutes, 0);
});

test('unconfirmed early and late time stays outside confirmed overtime buckets', () => {
  const result = calculateSchedule(
    fixture({ observed: [interval(510, 1110)] })
  );
  assert.equal(result.rawBuckets!.unconfirmedEarlyMinutes, 30);
  assert.equal(result.rawBuckets!.unconfirmedLateMinutes, 30);
  assert.equal(result.buckets!.earlyOvertimeMinutes, 0);
  assert.equal(result.buckets!.lateOvertimeMinutes, 0);
  assert.ok(result.warnings.includes('unconfirmed_early_overtime'));
  assert.ok(result.warnings.includes('unconfirmed_late_overtime'));
});

for (const [side, confirmed] of [
  ['early', 'earlyOvertimeConfirmed'],
  ['late', 'lateOvertimeConfirmed'],
] as const)
  test(`${side} overtime applies raw minimum before rounding at 14/15/16 minutes`, () => {
    for (const [minutes, expected] of [
      [14, 0],
      [15, 15],
      [16, 15],
    ]) {
      const input = fixture({
        observed: [
          interval(
            side === 'early' ? 540 - minutes : 540,
            side === 'late' ? 1080 + minutes : 1080
          ),
        ],
        [confirmed]: true,
      });
      const key =
        side === 'early' ? 'earlyOvertimeMinutes' : 'lateOvertimeMinutes';
      const result = calculateSchedule(input);
      assert.equal(result.rawBuckets![key], minutes);
      assert.equal(result.buckets![key], expected);
      assert.equal(result.roundingDeltaMinutes, expected - minutes);
      assert.equal(workTotal(result.rawBuckets!), result.netObservedMinutes);
    }
  });

test('ceil cannot promote time below the minimum, and its positive adjustment remains visible', () => {
  const input = fixture({
    earlyOvertimeConfirmed: true,
    observed: [interval(526, 1080)],
  });
  input.definition.earlyOvertime.rounding = 'ceil';
  assert.equal(calculateSchedule(input).buckets!.earlyOvertimeMinutes, 0);
  input.observed = [interval(524, 1080)];
  const result = calculateSchedule(input);
  assert.equal(result.rawBuckets!.earlyOvertimeMinutes, 16);
  assert.equal(result.buckets!.earlyOvertimeMinutes, 30);
  assert.equal(result.roundingDeltaMinutes, 14);
  assert.equal(workTotal(result.buckets!), result.netObservedMinutes! + 14);
});

test('nearest rounding is half-up, and independent early/late rules do not bleed into each other', () => {
  const input = fixture({
    earlyOvertimeConfirmed: true,
    lateOvertimeConfirmed: true,
  });
  input.definition.earlyOvertime = {
    minimumMinutes: 0,
    roundingMinutes: 10,
    rounding: 'nearest',
  };
  input.definition.lateOvertime = {
    minimumMinutes: 20,
    roundingMinutes: 15,
    rounding: 'ceil',
  };
  for (const [early, expected] of [
    [4, 0],
    [5, 10],
    [6, 10],
  ]) {
    input.observed = [interval(540 - early, 1099)];
    const result = calculateSchedule(input);
    assert.equal(result.buckets!.earlyOvertimeMinutes, expected);
    assert.equal(result.buckets!.lateOvertimeMinutes, 0);
  }
});

test('grace changes only anomaly flags at boundary, without gifting working time or deducting pay', () => {
  for (const [gap, anomaly] of [
    [4, 0],
    [5, 0],
    [6, 6],
  ]) {
    const result = calculateSchedule(
      fixture({ observed: [interval(540 + gap, 1080 - gap)] })
    );
    assert.equal(result.rawBuckets!.lateArrivalMinutes, gap);
    assert.equal(result.rawBuckets!.earlyDepartureMinutes, gap);
    assert.equal(result.buckets!.lateArrivalMinutes, anomaly);
    assert.equal(result.buckets!.earlyDepartureMinutes, anomaly);
    assert.equal(result.buckets!.normalMinutes, 480 - 2 * gap);
    assert.equal(result.roundingDeltaMinutes, 0);
  }
});

test('approved morning leave reduces expected work and lateness without altering the old plan', () => {
  const input = fixture({
    observed: [interval(690, 1080)],
    approvedLeave: [
      {
        id: 'leave',
        version: 2,
        date: '2026-11-02',
        startMinute: 540,
        endMinute: 660,
      },
    ],
  });
  const result = calculateSchedule(input);
  assert.equal(result.plannedMinutes, 480);
  assert.equal(result.expectedMinutes, 360);
  assert.equal(result.buckets!.lateArrivalMinutes, 30);
  assert.equal(result.buckets!.leaveOverlapMinutes, 0);
  assert.deepEqual(result.blockers, []);
});

test('leave overlapping a fixed lunch reduces expected work only once', () => {
  const result = calculateSchedule(
    fixture({
      observed: [interval(780, 1080)],
      approvedLeave: [
        {
          id: 'leave',
          version: 2,
          date: '2026-11-02',
          startMinute: 540,
          endMinute: 780,
        },
        {
          id: 'duplicate-interval',
          version: 2,
          date: '2026-11-02',
          startMinute: 600,
          endMinute: 720,
        },
      ],
    })
  );
  assert.equal(result.expectedMinutes, 300);
  assert.equal(result.buckets!.lateArrivalMinutes, 0);
  assert.equal(
    result.trace.find((v) => v.code === 'leave_deduction')!.minutes,
    180
  );
});

test('actual overlap with approved leave blocks saving but remains in actual work evidence', () => {
  const result = calculateSchedule(
    fixture({
      approvedLeave: [
        {
          id: 'leave',
          version: 4,
          date: '2026-11-02',
          startMinute: 660,
          endMinute: 750,
        },
      ],
    })
  );
  assert.equal(result.expectedMinutes, 420);
  assert.equal(result.buckets!.leaveOverlapMinutes, 60);
  assert.equal(result.buckets!.normalMinutes, 480);
  assert.equal(result.netObservedMinutes, 480);
  assert.deepEqual(result.blockers, ['approved_leave_overlap']);
});

test('rest days keep their interval but have zero normal plan and a distinct bucket', () => {
  const input = fixture();
  input.rule.dayType = 'rest';
  const result = calculateSchedule(input);
  assert.equal(result.plannedMinutes, 0);
  assert.equal(result.expectedMinutes, 0);
  assert.equal(result.buckets!.normalMinutes, 0);
  assert.equal(result.buckets!.restDayMinutes, 480);
  assert.equal(result.buckets!.lateArrivalMinutes, 0);
});

test('non-working days without time boundaries retain observed work separately', () => {
  const input = fixture();
  input.rule = {
    weekday: 1,
    dayType: 'non_work',
    startMinute: null,
    endMinute: null,
    breaks: [],
  };
  const result = calculateSchedule(input);
  assert.equal(result.plannedMinutes, 0);
  assert.equal(result.buckets!.nonWorkingDayMinutes, 540);
  assert.equal(result.buckets!.restDayMinutes, 0);
  assert.equal(result.buckets!.normalMinutes, 0);
});

test('public holiday overrides the rest bucket; working override suppresses only holiday classification', () => {
  const input = fixture();
  input.rule.dayType = 'rest';
  input.calendar[0].holiday = true;
  const result = calculateSchedule(input);
  assert.equal(result.buckets!.publicHolidayMinutes, 480);
  assert.equal(result.buckets!.restDayMinutes, 0);
  input.calendar[0].workingOverride = true;
  assert.equal(calculateSchedule(input).buckets!.restDayMinutes, 480);
  assert.equal(calculateSchedule(input).buckets!.publicHolidayMinutes, 0);
});

test('cross-midnight work uses actual calendar dates, with multiple breaks and next-day leave', () => {
  const input = fixture({
    observed: [interval(1320, 1800)],
    approvedLeave: [
      {
        id: 'next-day',
        version: 1,
        date: '2026-11-03',
        startMinute: 120,
        endMinute: 180,
      },
    ],
  });
  input.rule.startMinute = 1320;
  input.rule.endMinute = 1800;
  input.rule.breaks = [interval(1410, 1440), interval(1560, 1575)];
  input.calendar[1].holiday = true;
  const result = calculateSchedule(input);
  assert.equal(result.plannedMinutes, 435);
  // The next-day public holiday suspends its 345 planned minutes (45 already on leave).
  assert.equal(result.expectedMinutes, 90);
  assert.equal(
    result.trace.find((v) => v.code === 'holiday_suspension')?.minutes,
    300
  );
  assert.equal(result.rawBuckets!.normalMinutes, 90);
  assert.equal(result.rawBuckets!.publicHolidayMinutes, 345);
  assert.equal(result.rawBuckets!.leaveOverlapMinutes, 45);
  assert.equal(result.buckets!.breakMinutes, 45);
  assert.equal(result.netObservedMinutes, 435);
  assert.deepEqual(
    result.trace
      .filter((v) => v.code === 'calendar_day_split')
      .map((v) => [v.date, v.minutes]),
    [
      ['2026-11-02', 90],
      ['2026-11-03', 345],
    ]
  );
});

test('cross-year calendar splitting is based on explicit date arithmetic, never machine locale', () => {
  const input = fixture({
    businessDate: '2026-12-31',
    observed: [interval(1380, 1500)],
    calendar: [
      {
        date: '2026-12-31',
        holiday: false,
        holidayName: null,
        workingOverride: false,
      },
      {
        date: '2027-01-01',
        holiday: true,
        holidayName: 'Configured holiday',
        workingOverride: false,
      },
    ],
  });
  input.rule.startMinute = 1380;
  input.rule.endMinute = 1500;
  input.rule.breaks = [];
  const result = calculateSchedule(input);
  assert.equal(result.buckets!.normalMinutes, 60);
  assert.equal(result.buckets!.publicHolidayMinutes, 60);
  assert.equal(result.measurementBasis, 'local_clock_minutes');
});

test('missing next-day classification blocks a calculation rather than guessing a non-holiday', () => {
  const input = fixture({ observed: [interval(1320, 1560)] });
  input.calendar.pop();
  const result = calculateSchedule(input);
  assert.deepEqual(result.blockers, ['missing_calendar_day']);
  assert.equal(result.buckets, null);
});

test('a daytime calculation reconstructs unchanged from its actual-date evidence alone', () => {
  const input = fixture();
  input.calendar[1].holiday = true;
  const before = calculateSchedule(input);
  input.calendar.pop();
  assert.deepEqual(calculateSchedule(input), before);
  assert.equal(before.buckets!.normalMinutes, 480);
  assert.equal(before.buckets!.publicHolidayMinutes, 0);
});

test('the next date is required by any actual cross-midnight source but not the exclusive midnight endpoint', () => {
  const midnight = fixture({ observed: [interval(1320, 1440)] });
  midnight.calendar.pop();
  assert.deepEqual(calculateSchedule(midnight).blockers, []);
  const variants = [
    fixture({ observed: [interval(1320, 1441)] }),
    fixture({
      rule: {
        ...definition.days[0],
        startMinute: 1320,
        endMinute: 1560,
        breaks: [],
      },
      observed: [interval(1320, 1440)],
    }),
    fixture({ actualBreaks: [interval(1430, 1450)] }),
  ];
  for (const input of variants) {
    input.calendar.pop();
    assert.deepEqual(calculateSchedule(input).blockers, [
      'missing_calendar_day',
    ]);
    assert.equal(calculateSchedule(input).buckets, null);
  }
});

test('maximum work warning is based on net evidence, not rounded quantities, and does not truncate', () => {
  const input = fixture({
    observed: [interval(540, 1201)],
    lateOvertimeConfirmed: true,
  });
  const result = calculateSchedule(input);
  assert.equal(result.netObservedMinutes, 601);
  assert.ok(result.warnings.includes('max_work_exceeded'));
  assert.equal(result.rawBuckets!.lateOvertimeMinutes, 121);
  input.observed[0].endMinute = 1200;
  assert.ok(!calculateSchedule(input).warnings.includes('max_work_exceeded'));
});

test('invalid minute geometry cannot produce negative, fractional or NaN working quantities', () => {
  for (const bad of [
    interval(-1, 10),
    interval(10, 10),
    interval(10, 9),
    interval(1.5, 10),
    interval(1, 2881),
    interval(1, NaN),
  ])
    assert.throws(
      () => calculateSchedule(fixture({ observed: [bad] })),
      RangeError
    );
  const input = fixture();
  input.rule.breaks = [interval(500, 600)];
  assert.throws(() => calculateSchedule(input), RangeError);
});

test('raw mutually exclusive work buckets conserve minutes across deterministic mixed intervals', () => {
  // A minute-set oracle is independent of interval merging/subtraction.
  let seed = 917;
  const rnd = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  for (let sample = 0; sample < 160; sample++) {
    const input = fixture();
    input.rule.startMinute = 1200;
    input.rule.endMinute = 1800;
    input.rule.breaks = [interval(1380, 1410), interval(1540, 1580)];
    input.rule.dayType = (['work', 'rest', 'non_work'] as const)[sample % 3];
    input.calendar[1].holiday = sample % 2 === 0;
    input.earlyOvertimeConfirmed = sample % 4 === 0;
    input.lateOvertimeConfirmed = sample % 5 === 0;
    input.observed = Array.from({ length: 4 }, () => {
      const start = rnd(2800);
      return interval(start, Math.min(2880, start + 1 + rnd(400)));
    });
    input.actualBreaks = Array.from({ length: 3 }, () => {
      const start = rnd(2800);
      return interval(start, Math.min(2880, start + 1 + rnd(100)));
    });
    const observed = new Set<number>();
    const breaks = new Set<number>();
    for (const v of input.observed)
      for (let m = v.startMinute; m < v.endMinute; m++) observed.add(m);
    for (const v of [...input.rule.breaks, ...input.actualBreaks])
      for (let m = v.startMinute; m < v.endMinute; m++) breaks.add(m);
    const actual = [...observed].filter((m) => !breaks.has(m));
    const result = calculateSchedule(input);
    assert.equal(result.observedMinutes, observed.size);
    assert.equal(result.netObservedMinutes, actual.length);
    assert.equal(
      result.rawBuckets!.breakMinutes,
      observed.size - actual.length
    );
    assert.equal(workTotal(result.rawBuckets!), actual.length);
    assert.equal(
      workTotal(result.buckets!),
      actual.length + result.roundingDeltaMinutes!
    );
    assert.equal(
      result.rawBuckets!.publicHolidayMinutes,
      input.calendar[1].holiday ? actual.filter((m) => m >= 1440).length : 0
    );
  }
});
