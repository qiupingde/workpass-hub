import assert from 'node:assert/strict';
import { test } from 'node:test';

import { normalTimeReadinessResponse } from '../src/blocks/hr/payroll-settlement/normal-time-readiness';

const row = {
  sourceKey: 'time:one',
  state: 'unallocated',
  normalMinutes: 60,
  assignedNormalMinutes: 0,
  unassignedNormalMinutes: 60,
  allocations: [],
};
const body = (value: unknown) => ({
  payrollId: 'payroll',
  period: '2030-03',
  lines: [
    {
      lineKey: 'normal',
      sourceDates: ['2030-03-01'],
      verification: {
        verified: true,
        normalMinutes: 60,
        normalMinutesComplete: false,
      },
      evidence: { normalMinutesComplete: false, rows: [value] },
    },
  ],
});
const allocation = {
  projectId: 'p',
  projectCode: 'P',
  groupId: 'g',
  jobId: 'j',
  normalMinutes: 20,
};

test('web readiness accepts consistent allocation states and rejects contradictory server data', () => {
  assert.equal(normalTimeReadinessResponse.safeParse(body(row)).success, true);
  assert.equal(
    normalTimeReadinessResponse.safeParse(body({ ...row, state: 'partial' }))
      .success,
    false
  );
  assert.equal(
    normalTimeReadinessResponse.safeParse(body({ ...row, state: 'complete' }))
      .success,
    false
  );
  assert.equal(
    normalTimeReadinessResponse.safeParse(
      body({
        ...row,
        state: 'partial',
        assignedNormalMinutes: 20,
        unassignedNormalMinutes: 40,
        allocations: [allocation],
      })
    ).success,
    true
  );
  assert.equal(
    normalTimeReadinessResponse.safeParse(
      body({
        ...row,
        state: 'complete',
        assignedNormalMinutes: 60,
        unassignedNormalMinutes: 0,
        allocations: [{ ...allocation, normalMinutes: 60 }],
      })
    ).success,
    true
  );
  assert.equal(
    normalTimeReadinessResponse.safeParse(
      body({
        ...row,
        state: 'partial',
        assignedNormalMinutes: 40,
        unassignedNormalMinutes: 20,
        allocations: [allocation, allocation],
      })
    ).success,
    false
  );
  assert.equal(
    normalTimeReadinessResponse.safeParse(
      body({ ...row, allocations: [{ ...allocation, normalMinutes: 0 }] })
    ).success,
    false
  );
  assert.equal(
    normalTimeReadinessResponse.safeParse(
      body({
        ...row,
        state: 'zero_normal',
        normalMinutes: 0,
        unassignedNormalMinutes: 0,
      })
    ).success,
    true
  );
});
