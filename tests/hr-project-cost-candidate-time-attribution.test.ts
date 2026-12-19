import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PayrollSettlementTimeSlice } from '../src/config/hr/payroll-settlement';
import { allocatePayrollTime } from '../src/modules/hr/payroll-settlement/math-time';
import { projectCandidateTime } from '../src/modules/hr/project-cost/candidate-time-attribution';

const buckets = (normal: number, late_ot = 0) => ({
  normal,
  early_ot: 0,
  late_ot,
  rest_day: 0,
  public_holiday: 0,
});
const source = allocatePayrollTime({
  businessDate: '2030-09-30',
  order: 'earliest_first',
  before: buckets(120, 60),
  remaining: buckets(90, 60),
  slices: [
    {
      sourceKey: 'first',
      timesheetId: 't1',
      siteId: 'site-a',
      date: '2030-09-30',
      startMinute: 1320,
      endMinute: 1440,
      buckets: buckets(120),
    },
    {
      sourceKey: 'second',
      timesheetId: 't2',
      siteId: 'site-b',
      date: '2030-10-01',
      startMinute: 0,
      endMinute: 60,
      buckets: buckets(0, 60),
    },
  ],
});
const slices: PayrollSettlementTimeSlice[] = source.slices.map((s) => ({
  id: s.sourceKey,
  provenanceId: 'prov',
  timesheetId: s.timesheetId,
  timesheetVersion: 1,
  siteId: s.siteId,
  businessDate: '2030-09-30',
  actualDate: s.date,
  startMinute: s.startMinute,
  endMinute: s.endMinute,
  policyId: 'policy',
  before: s.buckets,
  deduction: s.deducted,
  after: s.remaining,
  includedInPeriod: s.date === '2030-09-30',
}));
const assignment = {
  sliceId: 'first',
  projectId: 'p',
  groupId: 'g',
  jobId: 'j',
};
const input = {
  periodStart: '2030-09-01',
  periodEnd: '2030-09-30',
  slices,
  assignments: [assignment],
};

test('candidate attributes actual payroll slices after deductions and excludes adjacent month', () => {
  const result = projectCandidateTime(input);
  assert.equal(result.allProvidedSlicesAssigned, true);
  assert.deepEqual(result.jobs[0]!.minutes, buckets(90));
  assert.equal(result.jobs.length, 1);
});

test('next-month view accounts for the adjacent slice only once', () => {
  const nextMonth = {
    periodStart: '2030-10-01',
    periodEnd: '2030-10-31',
    slices: slices.map((slice) => ({
      ...slice,
      includedInPeriod: slice.actualDate === '2030-10-01',
    })),
    assignments: [{ ...assignment, sliceId: 'second' }],
  };
  const result = projectCandidateTime(nextMonth);
  assert.equal(result.allProvidedSlicesAssigned, true);
  assert.deepEqual(result.jobs[0]!.minutes, buckets(0, 60));
});

test('candidate marks missing assignments and missing slice evidence instead of reporting zero completeness', () => {
  const missing = projectCandidateTime({ ...input, assignments: [] });
  assert.equal(missing.allProvidedSlicesAssigned, false);
  assert.deepEqual(missing.unassignedSliceIds, ['first']);
  assert.deepEqual(missing.jobs, []);
  const absent = projectCandidateTime({
    ...input,
    slices: [],
    assignments: [],
  });
  assert.equal(absent.allProvidedSlicesAssigned, false);
  assert.equal(absent.noTimeSlices, true);
});

test('candidate refuses duplicate, unknown and out-of-period attribution', () => {
  for (const assignments of [
    [assignment, assignment],
    [{ ...assignment, sliceId: 'unknown' }],
    [{ ...assignment, sliceId: 'second' }],
  ])
    assert.throws(
      () => projectCandidateTime({ ...input, assignments }),
      /cost_invalid_time_attribution/
    );
  assert.throws(
    () =>
      projectCandidateTime({
        ...input,
        slices: [slices[0]!, { ...slices[1]!, includedInPeriod: true }],
      }),
    /cost_invalid_time_period/
  );
});

test('candidate rejects altered time buckets and overlapping employee slices', () => {
  assert.throws(
    () =>
      projectCandidateTime({
        ...input,
        slices: [{ ...slices[0]!, after: buckets(91) }, slices[1]!],
      }),
    /cost_invalid_time_slice/
  );
  const overlap = {
    ...slices[0]!,
    id: 'overlap',
    timesheetId: 't3',
    startMinute: 1380,
    before: buckets(60),
    after: buckets(60),
    deduction: buckets(0),
  };
  assert.throws(
    () =>
      projectCandidateTime({
        ...input,
        slices: [slices[0]!, overlap, slices[1]!],
      }),
    /cost_overlapping_time_slices/
  );
});
