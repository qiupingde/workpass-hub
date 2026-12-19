import assert from 'node:assert/strict';
import test from 'node:test';

import {
  personalCalendarSemantics,
  resolvePersonalCalendarDays,
  type PersonalCalendarResolutionInput,
} from '../src/modules/hr/holiday-observances/resolution';

const dates = ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'];
const source = (originalOn = dates[1], observedOn = dates[2]) => ({
  id: `observation-${originalOn}`,
  version: 1,
  occurrenceId: `holiday-${originalOn}`,
  originalOn,
  observedOn,
});
function input(): PersonalCalendarResolutionInput {
  return {
    dates,
    calendar: {
      timezone: 'Asia/Singapore',
      holidays: [dates[1]],
      workingDates: [],
    },
    occurrences: [
      {
        id: `holiday-${dates[1]}`,
        version: 1,
        originalOn: dates[1],
        status: 'active',
      },
    ],
    observances: [source()],
  };
}

test('C3E pure default retains legacy working override precedence without inventing occurrence IDs', () => {
  const p = input();
  p.observances = [];
  p.occurrences = [];
  p.calendar.workingDates = [dates[1], dates[3]];
  const rows = resolvePersonalCalendarDays(p);
  assert.deepEqual(
    rows.map((r) => [r.holiday, r.workingOverride, r.classification]),
    [
      [false, false, 'ordinary'],
      [false, true, 'working_override'],
      [false, false, 'ordinary'],
      [false, true, 'working_override'],
    ]
  );
  assert.equal(rows[1].sources[0].occurrenceId, null);
  assert.equal(rows[1].sources[0].occurrenceVersion, null);
  assert.ok(rows.every((r) => r.sources.every((s) => !s.canOpenRecord)));
});

test('C3E pure moves only the named holiday and does not manufacture shifts, pay, leave or permission', () => {
  const p = input(),
    before = structuredClone(p);
  const rows = resolvePersonalCalendarDays(p);
  assert.deepEqual(
    rows.map((r) => r.holiday),
    [false, false, true, false]
  );
  assert.deepEqual(rows[1].reasonCodes, ['holiday_moved_to_personal_date']);
  assert.deepEqual(rows[2].reasonCodes, ['personal_holiday_observed']);
  assert.equal(rows[1].classification, 'ordinary');
  assert.equal(rows[1].workingOverride, false);
  assert.deepEqual(rows[1].sources, rows[2].sources);
  assert.deepEqual(Object.keys(rows[1]).sort(), [
    'classification',
    'date',
    'holiday',
    'reasonCodes',
    'sources',
    'timezone',
    'workingOverride',
  ]);
  assert.equal(rows[2].sources[0].canOpenRecord, false);
  assert.deepEqual(p, before);
});

test('C3E pure handles cross-year dates and reading either side independently', () => {
  const p = input();
  p.dates = ['2026-12-31', '2027-01-02'];
  p.calendar.holidays = ['2026-12-31'];
  p.occurrences = [
    {
      id: 'holiday-2026-12-31',
      version: 8,
      originalOn: '2026-12-31',
      status: 'active',
    },
  ];
  p.observances = [source('2026-12-31', '2027-01-02')];
  const both = resolvePersonalCalendarDays(p);
  assert.equal(both[0].holiday, false);
  assert.equal(both[1].holiday, true);
  for (const day of both)
    assert.deepEqual(resolvePersonalCalendarDays({ ...p, dates: [day.date] }), [
      day,
    ]);
});

test('C3E pure independent 3072-case truth table protects both dates and leaves unrelated dates unchanged', () => {
  let count = 0;
  for (let holidayMask = 0; holidayMask < 16; holidayMask++) {
    for (let workingMask = 0; workingMask < 16; workingMask++) {
      for (let origin = 0; origin < 4; origin++) {
        for (let target = 0; target < 4; target++) {
          if (origin === target) continue;
          const isHoliday = (i: number) => !!(holidayMask & (1 << i));
          const isWorking = (i: number) => !!(workingMask & (1 << i));
          const allowed =
            isHoliday(origin) &&
            !isWorking(origin) &&
            !isHoliday(target) &&
            !isWorking(target);
          const p: PersonalCalendarResolutionInput = {
            dates,
            calendar: {
              timezone: 'Asia/Singapore',
              holidays: dates.filter((_, i) => isHoliday(i)),
              workingDates: dates.filter((_, i) => isWorking(i)),
            },
            occurrences: dates.map((originalOn) => ({
              id: `holiday-${originalOn}`,
              originalOn,
              version: 1,
              status: 'active',
            })),
            observances: [source(dates[origin], dates[target])],
          };
          const rows = resolvePersonalCalendarDays(p);
          for (let i = 0; i < 4; i++) {
            const affected = i === origin || i === target;
            const expectedHoliday = affected
              ? allowed
                ? i === target
                : null
              : isHoliday(i) && !isWorking(i);
            const expectedWorking = affected && !allowed ? null : isWorking(i);
            assert.equal(
              rows[i].holiday,
              expectedHoliday,
              `${holidayMask}/${workingMask}/${origin}/${target}/${i}`
            );
            assert.equal(rows[i].workingOverride, expectedWorking);
            assert.equal(
              rows[i].classification === 'conflict',
              affected && !allowed
            );
          }
          count++;
        }
      }
    }
  }
  assert.equal(count, 3072);
});

test('C3E pure competing target and competing occurrence mark every involved date unknown, independent of order', () => {
  const p = input();
  p.calendar.holidays = [dates[0], dates[1]];
  p.occurrences = [dates[0], dates[1]].map((originalOn) => ({
    id: `holiday-${originalOn}`,
    version: 1,
    originalOn,
    status: 'active',
  }));
  p.observances = [source(dates[0], dates[2]), source(dates[1], dates[2])];
  const rows = resolvePersonalCalendarDays(p);
  assert.deepEqual(
    rows.map((r) => r.holiday),
    [null, null, null, false]
  );
  assert.deepEqual(
    rows,
    resolvePersonalCalendarDays({
      ...p,
      observances: [...p.observances].reverse(),
    })
  );
  p.observances = [
    source(dates[1], dates[2]),
    { ...source(dates[1], dates[3]), id: 'competing' },
  ];
  assert.deepEqual(
    resolvePersonalCalendarDays(p).map((r) => r.holiday),
    [true, null, null, null]
  );
});

test('C3E pure missing, retired, mismatched and duplicated occurrence fail closed only on affected dates', () => {
  const base = input();
  const variants: PersonalCalendarResolutionInput[] = [
    { ...base, occurrences: [] },
    { ...base, occurrences: [{ ...base.occurrences[0], status: 'retired' }] },
    {
      ...base,
      occurrences: [{ ...base.occurrences[0], originalOn: dates[0] }],
    },
    {
      ...base,
      occurrences: [
        ...base.occurrences,
        { ...base.occurrences[0], id: 'duplicate-original' },
      ],
    },
    { ...base, observances: [{ ...base.observances[0], version: 0 }] },
  ];
  for (const p of variants) {
    const rows = resolvePersonalCalendarDays(p);
    assert.deepEqual(
      rows.map((r) => r.holiday),
      [false, null, null, false]
    );
    assert.ok(
      rows[1].reasonCodes.includes('holiday_observance_source_conflict')
    );
    assert.ok(
      rows[2].reasonCodes.includes('holiday_observance_source_conflict')
    );
  }
});

test('C3E pure unrelated broken relationship does not poison a different month', () => {
  const p = input();
  p.observances = [
    { ...source('2027-01-01', '2027-01-02'), occurrenceId: 'missing' },
  ];
  const rows = resolvePersonalCalendarDays(p);
  assert.deepEqual(
    rows.map((r) => r.holiday),
    [false, true, false, false]
  );
});

test('C3E pure semantic identity excludes permission, versions and legacy anchor materialization', () => {
  const p = input();
  p.observances = [];
  const withAnchor = resolvePersonalCalendarDays(p);
  p.occurrences = [];
  assert.deepEqual(
    personalCalendarSemantics(withAnchor),
    personalCalendarSemantics(resolvePersonalCalendarDays(p))
  );
  const personal = resolvePersonalCalendarDays(input());
  const relabelled = structuredClone(personal);
  for (const row of relabelled)
    for (const s of row.sources) {
      s.canOpenRecord = true;
      s.occurrenceVersion = 99;
      s.observanceVersion = 101;
    }
  assert.deepEqual(
    personalCalendarSemantics(personal),
    personalCalendarSemantics(relabelled)
  );
  assert.notDeepEqual(
    personalCalendarSemantics(withAnchor),
    personalCalendarSemantics(personal)
  );
});

test('C3E pure rejects malformed and unsupported dates, duplicate requests are resolved once', () => {
  const p = input();
  for (const value of [
    '2026-02-30',
    '2100-02-29',
    '1999-12-31',
    '2200-01-01',
    '2026-1-01',
    'not-a-date',
  ])
    assert.throws(
      () => resolvePersonalCalendarDays({ ...p, dates: [value] }),
      RangeError
    );
  assert.equal(
    resolvePersonalCalendarDays({ ...p, dates: ['2000-02-29'] })[0].date,
    '2000-02-29'
  );
  assert.deepEqual(
    resolvePersonalCalendarDays({ ...p, dates: [dates[2], dates[2]] }),
    [resolvePersonalCalendarDays(p)[2]]
  );
  assert.throws(
    () =>
      resolvePersonalCalendarDays({ ...p, dates: Array(367).fill(dates[0]) }),
    RangeError
  );
});
