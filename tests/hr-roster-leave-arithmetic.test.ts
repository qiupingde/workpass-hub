import assert from 'node:assert/strict';
import test from 'node:test';

import type { ScheduleDayRule } from '../src/config/hr/scheduling';
import { chargeLeaveFunding } from '../src/modules/hr/leave-entitlements/math-funding';
import {
  calculateRosterLeave,
  calculateRosterLeaveWithOrigins,
  type RosterLeaveDay,
} from '../src/modules/hr/leave-management/roster-arithmetic';

const monday: ScheduleDayRule = {
  weekday: 1,
  dayType: 'work',
  startMinute: 540,
  endMinute: 1020,
  breaks: [{ startMinute: 720, endMinute: 780 }],
};
const day = (
  rule: ScheduleDayRule = monday,
  businessDate = '2035-01-01'
): RosterLeaveDay => ({
  businessDate,
  eligibility: 'charge',
  roster: 'selected',
  rule,
});
test('full shift excludes the break and returns disjoint intervals', () => {
  assert.deepEqual(calculateRosterLeave([day()], { unit: 'day' }), [
    {
      date: '2035-01-01',
      startMinute: 540,
      endMinute: 720,
      chargeMinutes: 180,
    },
    {
      date: '2035-01-01',
      startMinute: 780,
      endMinute: 1020,
      chargeMinutes: 240,
    },
  ]);
});
test('overnight shift splits at midnight and excludes an overnight break', () => {
  const night: ScheduleDayRule = {
    weekday: 1,
    dayType: 'work',
    startMinute: 1320,
    endMinute: 1800,
    breaks: [{ startMinute: 1440, endMinute: 1500 }],
  };
  assert.deepEqual(calculateRosterLeave([day(night)], { unit: 'day' }), [
    {
      date: '2035-01-01',
      startMinute: 1320,
      endMinute: 1440,
      chargeMinutes: 120,
    },
    { date: '2035-01-02', startMinute: 60, endMinute: 360, chargeMinutes: 300 },
  ]);
  assert.deepEqual(
    calculateRosterLeaveWithOrigins([day(night)], { unit: 'day' }),
    [
      {
        date: '2035-01-01',
        businessDate: '2035-01-01',
        startMinute: 1320,
        endMinute: 1440,
        chargeMinutes: 120,
      },
      {
        date: '2035-01-02',
        businessDate: '2035-01-01',
        startMinute: 60,
        endMinute: 360,
        chargeMinutes: 300,
      },
    ]
  );
});
test('explicit paid-minute half and hourly selection preserve breaks', () => {
  assert.deepEqual(
    calculateRosterLeave([day()], {
      unit: 'half_day',
      half: 'first',
      split: 'paid_minutes',
    }).map((x) => [x.startMinute, x.endMinute]),
    [
      [540, 720],
      [780, 810],
    ]
  );
  assert.deepEqual(
    calculateRosterLeave([day()], {
      unit: 'half_day',
      half: 'second',
      split: 'paid_minutes',
    }).map((x) => [x.startMinute, x.endMinute]),
    [[810, 1020]]
  );
  assert.deepEqual(
    calculateRosterLeave([day()], {
      unit: 'hours',
      startMinute: 690,
      endMinute: 810,
      basis: 'business_date',
      breakTreatment: 'exclude',
    }).map((x) => [x.startMinute, x.endMinute]),
    [
      [690, 720],
      [780, 810],
    ]
  );
  assert.throws(
    () =>
      calculateRosterLeave([day()], {
        unit: 'hours',
        startMinute: 725,
        endMinute: 755,
        basis: 'business_date',
        breakTreatment: 'exclude',
      }),
    /no chargeable/i
  );
});
test('unknown calendars and missing or conflicting roster sources fail closed', () => {
  for (const patch of [
    { eligibility: 'unknown' },
    { roster: 'unassigned' },
    { roster: 'conflict' },
  ] as const)
    assert.throws(() =>
      calculateRosterLeave([{ ...day(), ...patch }], { unit: 'day' })
    );
  assert.throws(
    () =>
      calculateRosterLeave([day({ ...monday, weekday: 2 })], { unit: 'day' }),
    /weekday/
  );
  assert.throws(
    () =>
      calculateRosterLeave(
        [
          day({
            ...monday,
            breaks: [
              { startMinute: 600, endMinute: 700 },
              { startMinute: 650, endMinute: 710 },
            ],
          }),
        ],
        { unit: 'day' }
      ),
    /overlapping/
  );
});
test('adjacent business shifts may not claim overlapping natural-date intervals', () => {
  const night: ScheduleDayRule = {
    weekday: 1,
    dayType: 'work',
    startMinute: 1320,
    endMinute: 1800,
    breaks: [],
  };
  const early: ScheduleDayRule = {
    weekday: 2,
    dayType: 'work',
    startMinute: 300,
    endMinute: 600,
    breaks: [],
  };
  assert.throws(
    () =>
      calculateRosterLeave([day(night), day(early, '2035-01-02')], {
        unit: 'day',
      }),
    /overlap/
  );
});
test('rest days and odd-minute half shifts do not create inferred leave', () => {
  assert.throws(
    () =>
      calculateRosterLeave(
        [
          day({
            weekday: 1,
            dayType: 'rest',
            startMinute: null,
            endMinute: null,
            breaks: [],
          }),
        ],
        { unit: 'day' }
      ),
    /no chargeable/i
  );
  assert.throws(
    () =>
      calculateRosterLeave([day({ ...monday, endMinute: 1021 })], {
        unit: 'half_day',
        half: 'first',
        split: 'paid_minutes',
      }),
    /even/
  );
  assert.throws(
    () =>
      calculateRosterLeave([{ ...day(), eligibility: 'unknown' }], {
        unit: 'day',
      }),
    /unknown/
  );
});

test('existing entitlement funding rejects the multiple same-date intervals, so this calculator cannot be connected yet', () => {
  const segments = calculateRosterLeave([day()], { unit: 'day' });
  assert.throws(() =>
    chargeLeaveFunding({
      unit: 'minute',
      requestUnit: 'day',
      dailyMinutes: 420,
      segments,
    })
  );
});
