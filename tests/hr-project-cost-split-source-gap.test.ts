import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PayrollSettlementTimeSlice } from '../src/config/hr/payroll-settlement';
import { allocatePayrollTime } from '../src/modules/hr/payroll-settlement/math-time';
import { projectCandidateTime } from '../src/modules/hr/project-cost/candidate-time-attribution';

const buckets = (normal: number) => ({
  normal,
  early_ot: 0,
  late_ot: 0,
  rest_day: 0,
  public_holiday: 0,
});
test('one frozen payroll slice cannot represent a timesheet split across two jobs', () => {
  const calculation = allocatePayrollTime({
    businessDate: '2030-09-30',
    order: 'earliest_first',
    before: buckets(120),
    remaining: buckets(120),
    slices: [
      {
        sourceKey: 'slice-a',
        timesheetId: 'time-1',
        siteId: 'site-1',
        date: '2030-09-30',
        startMinute: 540,
        endMinute: 660,
        buckets: buckets(120),
      },
    ],
  });
  const s = calculation.slices[0]!;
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
  const base = {
    periodStart: '2030-09-01',
    periodEnd: '2030-09-30',
    slices: [slice],
  };
  const a = {
    sliceId: s.sourceKey,
    projectId: 'project-a',
    groupId: 'group',
    jobId: 'job-a',
  };
  const b = { ...a, projectId: 'project-b', jobId: 'job-b' };
  const single = projectCandidateTime({ ...base, assignments: [a] });
  assert.equal(single.jobs[0]!.minutes.normal, 120);
  // A legitimate manual allocation can instead say A = 60, B = 60.
  // The candidate must reject two assignments to one unsplit frozen slice.
  assert.throws(
    () => projectCandidateTime({ ...base, assignments: [a, b] }),
    /cost_invalid_time_attribution/
  );
  const omitted = projectCandidateTime({ ...base, assignments: [] });
  assert.equal(omitted.allProvidedSlicesAssigned, false);
  assert.deepEqual(omitted.unassignedSliceIds, [s.sourceKey]);
});
