import assert from 'node:assert/strict';
import test from 'node:test';

import { absenceWorkOverlaps } from '../src/modules/hr/payroll-settlement/source-money';
import { monthlyPayrollPolicy } from './helpers/hr-payroll-policy-fixture';

function setup(absenceDays: any[], selected: any[], slices: any[] = []) {
  const definition = monthlyPayrollPolicy();
  if (definition.deductions.kind !== 'explicit_coverage')
    throw new Error('fixture');
  definition.deductions.absence = {
    enabled: true,
    rate: {
      currency: 'SGD',
      minorUnits: 1,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
  };
  return {
    base: {
      policies: [
        {
          status: 'published',
          effectiveFrom: '2030-01-01',
          effectiveUntil: null,
          revision: 1,
          definitionJson: JSON.stringify(definition),
        },
      ],
      intent: { absenceDays },
    },
    time: { selected: selected.map((time) => ({ time })), slices },
  } as any;
}
const day = (date: string, startMinute: number, endMinute: number) => ({
  date,
  intervals: [{ startMinute, endMinute }],
});
const night = {
  id: 'night-shift',
  date: '2030-03-04',
  startTime: '22:00',
  endTime: '06:00',
  breakMinutes: 60,
};

test('a single unknown overnight break cannot cover overlapping deductions twice across midnight', () => {
  const { base, time } = setup(
    [day('2030-03-04', 1380, 1440), day('2030-03-05', 0, 60)],
    [night]
  );
  assert.deepEqual(absenceWorkOverlaps(base, time), [
    { date: '2030-03-04', sourceId: 'night-shift', ambiguous: false },
    { date: '2030-03-05', sourceId: 'night-shift', ambiguous: false },
  ]);
});
test('unknown break location requires review even when intersections fit, including separate records', () => {
  let x = setup(
    [day('2030-03-04', 1410, 1440), day('2030-03-05', 0, 30)],
    [night]
  );
  assert.deepEqual(absenceWorkOverlaps(x.base, x.time), [
    { date: '2030-03-04', sourceId: 'night-shift', ambiguous: true },
    { date: '2030-03-05', sourceId: 'night-shift', ambiguous: true },
  ]);
  x = setup(
    [day('2030-03-04', 1380, 1440), day('2030-03-05', 0, 60)],
    [
      {
        ...night,
        id: 'first',
        date: '2030-03-04',
        startTime: '22:00',
        endTime: '23:59',
        breakMinutes: 60,
      },
      {
        ...night,
        id: 'second',
        date: '2030-03-05',
        startTime: '00:00',
        endTime: '06:00',
        breakMinutes: 60,
      },
    ]
  );
  assert.deepEqual(absenceWorkOverlaps(x.base, x.time), [
    { date: '2030-03-04', sourceId: 'first', ambiguous: true },
    { date: '2030-03-05', sourceId: 'second', ambiguous: true },
  ]);
});

test('previous window overnight evidence blocks ambiguous overlap but not a disjoint absence', () => {
  const x = setup([day('2030-03-05', 0, 30)], []);
  x.base.priorTimes = [night];
  assert.deepEqual(absenceWorkOverlaps(x.base, x.time), [
    { date: '2030-03-05', sourceId: 'night-shift', ambiguous: true },
  ]);
  x.base.intent.absenceDays = [day('2030-03-05', 7 * 60, 8 * 60)];
  assert.deepEqual(absenceWorkOverlaps(x.base, x.time), []);
});

test('missing clock times require review in the source and following day', () => {
  const x = setup(
    [day('2030-03-04', 500, 520), day('2030-03-05', 0, 30)],
    [{ ...night, startTime: null }]
  );
  assert.deepEqual(absenceWorkOverlaps(x.base, x.time), [
    { date: '2030-03-04', sourceId: 'night-shift', ambiguous: true },
    { date: '2030-03-05', sourceId: 'night-shift', ambiguous: true },
  ]);
  x.time.selected = [];
  x.base.priorTimes = [{ ...night, endTime: null }];
  x.base.intent.absenceDays = [day('2030-03-05', 1200, 1230)];
  assert.deepEqual(absenceWorkOverlaps(x.base, x.time), [
    { date: '2030-03-05', sourceId: 'night-shift', ambiguous: true },
  ]);
});
