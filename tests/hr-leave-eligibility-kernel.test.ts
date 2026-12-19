import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  leaveEligibilitySchema,
  type LeaveEligibility,
} from '../src/config/hr/leave-eligibility';
import {
  annualFullGrantAllowed,
  continuousEmployment,
  evaluateEligibility,
  type EmploymentPeriod,
} from '../src/modules/hr/leave-management/eligibility';

const rule: LeaveEligibility = {
  mode: 'all',
  personIds: ['p1'],
  departmentIds: ['d1'],
  positionIds: ['j1'],
  requireEmployment: true,
  waitingDays: 30,
};
const empty = { departmentIds: [], positionIds: [] };
const full = { departmentIds: ['d1'], positionIds: ['j1'] };
const employment = (
  id: string,
  startOn: string,
  endOn: string | null,
  status = 'active'
): EmploymentPeriod => ({ id, version: 1, startOn, endOn, status });

test('eligibility combines selected dimensions explicitly; unconfigured legacy remains unrestricted', () => {
  assert.deepEqual(
    evaluateEligibility(undefined, 'p2', empty, [], '2030-01-01', '2030-01-01'),
    []
  );
  assert.deepEqual(
    evaluateEligibility(
      rule,
      'p1',
      full,
      [employment('1', '2030-01-01', null)],
      '2030-01-31',
      '2030-02-01'
    ),
    []
  );
  assert.deepEqual(
    evaluateEligibility(
      rule,
      'p1',
      empty,
      [employment('1', '2030-01-01', null)],
      '2030-01-31',
      '2030-01-31'
    ),
    ['not_in_scope']
  );
  assert.deepEqual(
    evaluateEligibility(
      { ...rule, mode: 'any' },
      'p2',
      full,
      [employment('1', '2030-01-01', null)],
      '2030-01-31',
      '2030-01-31'
    ),
    []
  );
  assert.throws(() =>
    leaveEligibilitySchema.parse({ ...rule, personIds: ['p1', 'p1'] })
  );
  assert.throws(() =>
    leaveEligibilitySchema.parse({ ...rule, requireEmployment: false })
  );
});

test('waiting period is measured from continuous employment and resets after rehire gap', () => {
  const onlyEmployment = {
    ...rule,
    personIds: [],
    departmentIds: [],
    positionIds: [],
  };
  assert.deepEqual(
    evaluateEligibility(
      onlyEmployment,
      'p1',
      empty,
      [],
      '2030-02-01',
      '2030-02-01'
    ),
    ['employment_required']
  );
  assert.deepEqual(
    evaluateEligibility(
      onlyEmployment,
      'p1',
      empty,
      [employment('1', '2030-01-01', null)],
      '2030-01-30',
      '2030-01-30'
    ),
    ['waiting_period']
  );
  assert.deepEqual(
    evaluateEligibility(
      onlyEmployment,
      'p1',
      empty,
      [employment('1', '2030-01-01', null)],
      '2030-01-31',
      '2030-01-31'
    ),
    []
  );
  const rehired = [
    employment('old', '2029-01-01', '2029-12-31', 'ended'),
    employment('new', '2030-01-10', null),
  ];
  assert.equal(continuousEmployment(rehired).length, 2);
  assert.deepEqual(
    evaluateEligibility(
      onlyEmployment,
      'p1',
      empty,
      rehired,
      '2030-01-31',
      '2030-01-31'
    ),
    ['waiting_period']
  );
  assert.deepEqual(
    evaluateEligibility(
      onlyEmployment,
      'p1',
      empty,
      rehired,
      '2030-02-09',
      '2030-02-09'
    ),
    []
  );
  assert.deepEqual(
    evaluateEligibility(
      onlyEmployment,
      'p1',
      empty,
      rehired,
      '2029-12-30',
      '2030-01-10'
    ),
    ['employment_required']
  );
});

test('safe annual full grant requires a confirmed continuous whole-year spell', () => {
  assert.equal(annualFullGrantAllowed([], 2030), false);
  assert.equal(
    annualFullGrantAllowed([employment('1', '2030-07-01', null)], 2030),
    false
  );
  assert.equal(
    annualFullGrantAllowed(
      [employment('1', '2030-01-01', '2030-11-30', 'ended')],
      2030
    ),
    false
  );
  assert.equal(
    annualFullGrantAllowed([employment('1', '2029-01-01', null)], 2030),
    true
  );
  assert.equal(
    annualFullGrantAllowed(
      [
        employment('1', '2029-01-01', '2030-06-30', 'ended'),
        employment('2', '2030-07-01', null),
      ],
      2030
    ),
    true
  );
  assert.equal(
    annualFullGrantAllowed(
      [
        employment('1', '2029-01-01', '2030-06-30', 'ended'),
        employment('2', '2030-07-02', null),
      ],
      2030
    ),
    false
  );
  assert.equal(
    annualFullGrantAllowed(
      [employment('1', '2029-01-01', null, 'ended')],
      2030
    ),
    false
  );
});
