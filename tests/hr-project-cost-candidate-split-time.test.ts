import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PayrollSettlementTimeSlice } from '../src/config/hr/payroll-settlement';
import { allocatePayrollTime } from '../src/modules/hr/payroll-settlement/math-time';
import { reconcileCandidateSplitTime } from '../src/modules/hr/project-cost/candidate-split-time';

const bucket = (normal: number, late_ot = 0) => ({
  normal,
  early_ot: 0,
  late_ot,
  rest_day: 0,
  public_holiday: 0,
});
const calculated = allocatePayrollTime({
  businessDate: '2030-09-30',
  order: 'earliest_first',
  before: bucket(90, 30),
  remaining: bucket(80, 30),
  slices: [
    {
      sourceKey: 'slice',
      timesheetId: 'time',
      siteId: 'site',
      date: '2030-09-30',
      startMinute: 540,
      endMinute: 660,
      buckets: bucket(90, 30),
    },
  ],
});
const s = calculated.slices[0]!;
const slice: PayrollSettlementTimeSlice = {
  id: s.sourceKey,
  provenanceId: 'provenance',
  timesheetId: s.timesheetId,
  timesheetVersion: 2,
  siteId: s.siteId,
  businessDate: '2030-09-30',
  actualDate: s.date,
  startMinute: s.startMinute,
  endMinute: s.endMinute,
  policyId: 'policy',
  before: s.buckets,
  deduction: s.deducted,
  after: s.remaining,
  includedInPeriod: true,
};
const a = {
  sliceId: 'slice',
  projectId: 'A',
  groupId: 'group',
  jobId: 'job-a',
  startMinute: 540,
  endMinute: 600,
  minutes: bucket(50),
};
const b = {
  ...a,
  projectId: 'B',
  jobId: 'job-b',
  startMinute: 600,
  endMinute: 660,
  minutes: bucket(30, 30),
};
const input = {
  periodStart: '2030-09-01',
  periodEnd: '2030-09-30',
  slices: [slice],
  segments: [a, b],
};
test('explicit segments reconcile two projects to frozen post-deduction buckets', () => {
  const result = reconcileCandidateSplitTime(input);
  assert.equal(result.declaredMinutesReconciled, true);
  assert.deepEqual(
    result.jobs.map((x) => [x.projectId, x.minutes.normal, x.minutes.late_ot]),
    [
      ['A', 50, 0],
      ['B', 30, 30],
    ]
  );
  assert.deepEqual(result.remaining[0]!.minutes, bucket(0));
});
test('partial or absent declarations preserve missing quantities', () => {
  const partial = reconcileCandidateSplitTime({ ...input, segments: [a] });
  assert.equal(partial.declaredMinutesReconciled, false);
  assert.deepEqual(partial.remaining[0]!.minutes, bucket(30, 30));
  assert.equal(
    reconcileCandidateSplitTime({ ...input, slices: [], segments: [] })
      .declaredMinutesReconciled,
    false
  );
});
test('rejects overlaps, excess buckets, invalid spans, unknown slices and malformed data', () => {
  for (const segments of [
    [a, { ...b, startMinute: 590 }],
    [a, { ...b, minutes: bucket(31, 30) }],
    [{ ...a, startMinute: 539 }],
    [{ ...a, sliceId: 'other' }],
    [{ ...a, minutes: bucket(-1) }],
    [{ ...a, minutes: bucket(61) }],
  ])
    assert.throws(() => reconcileCandidateSplitTime({ ...input, segments }));
});
test('adjacent-month slices cannot be attributed to the current period', () => {
  const adjacent = {
    ...slice,
    id: 'other',
    actualDate: '2030-10-01',
    startMinute: 0,
    endMinute: 120,
    includedInPeriod: false,
  };
  assert.throws(() =>
    reconcileCandidateSplitTime({
      ...input,
      slices: [slice, adjacent],
      segments: [{ ...a, sliceId: 'other', startMinute: 0, endMinute: 60 }],
    })
  );
});
