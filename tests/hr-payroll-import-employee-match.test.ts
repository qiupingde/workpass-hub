import assert from 'node:assert/strict';
import { test } from 'node:test';

import { validatePayrollImportCandidates } from '../src/modules/hr/payroll-import/candidates';
import { matchPayrollEmployees } from '../src/modules/hr/payroll-import/employee-match';

const rows = validatePayrollImportCandidates({
  mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
  firstRow: 2,
  rows: ['001', 'abc', 'old', 'foreign', 'missing'].map((code) => [
    code,
    '2026-01',
    '10',
    '0',
  ]),
}).map((row) => ({ ...row, cellIssues: [] }));
const employees = [
  { id: 'a', companyId: 'one', personnelCode: '001', status: 'active' },
  { id: 'b', companyId: 'one', personnelCode: 'abc', status: 'active' },
  { id: 'c', companyId: 'one', personnelCode: ' ABC ', status: 'active' },
  { id: 'd', companyId: 'one', personnelCode: 'old', status: 'inactive' },
  { id: 'e', companyId: 'two', personnelCode: 'foreign', status: 'active' },
];

test('matches only the specified company and flags duplicates and historical status for review', () => {
  const result = matchPayrollEmployees('one', rows, employees);
  assert.deepEqual(
    result.map((r) => [r.outcome, r.personId, r.reviewStatus]),
    [
      ['matched', 'a', false],
      ['ambiguous', null, false],
      ['matched', 'd', true],
      ['not_found', null, false],
      ['not_found', null, false],
    ]
  );
  assert.equal(matchPayrollEmployees('two', rows, employees)[3].personId, 'e');
});

test('refuses identity matching for hidden or otherwise unsafe employee cells', () => {
  const unsafe = {
    ...rows[0],
    cellIssues: [{ field: 'employeeCode' as const, code: 'hidden' as const }],
  };
  assert.equal(
    matchPayrollEmployees('one', [unsafe], employees)[0].outcome,
    'invalid_code'
  );
  const invalid = { ...rows[0], issues: ['employee_code' as const] };
  assert.equal(
    matchPayrollEmployees('one', [invalid], employees)[0].personId,
    null
  );
});

test('preserves leading zeroes and rejects invalid snapshot structure', () => {
  assert.equal(
    matchPayrollEmployees('one', rows, [
      { ...employees[0], personnelCode: '1' },
    ])[0].outcome,
    'not_found'
  );
  assert.throws(() => matchPayrollEmployees('', rows, employees));
  assert.throws(() =>
    matchPayrollEmployees('one', rows, [{ ...employees[0], companyId: null }])
  );
});
