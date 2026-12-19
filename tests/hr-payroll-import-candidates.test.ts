import assert from 'node:assert/strict';
import { test } from 'node:test';

import { validatePayrollImportCandidates as validate } from '../src/modules/hr/payroll-import/candidates';

const mapping = { employeeCode: 2, period: 0, gross: 3, deductions: 1 };
test('maps text cells and converts currency exactly without losing employee zeroes', () => {
  const [row] = validate({
    mapping,
    firstRow: 3,
    rows: [['2030-01', '0.05', '00123', '1000.10']],
  });
  assert.deepEqual(row, {
    row: 3,
    employeeCode: '00123',
    period: '2030-01',
    grossCents: 100010,
    deductionsCents: 5,
    issues: [],
  });
});
test('marks every duplicate employee and period, including differently cased codes', () => {
  const rows = validate({
    mapping,
    firstRow: 2,
    rows: [
      ['2030-01', '0', 'emp-1', '10'],
      ['2030-01', '0', ' EMP-1 ', '20'],
      ['2030-02', '0', 'emp-1', '10'],
    ],
  });
  assert.deepEqual(
    rows.map((row) => row.issues),
    [['duplicate_employee_period'], ['duplicate_employee_period'], []]
  );
});
test('rejects invalid dates, unsafe money, formula-like employee codes and deductions beyond gross', () => {
  const rows = validate({
    mapping,
    firstRow: 2,
    rows: [
      ['2030-13', '3', '=EMP', '2'],
      ['2030-01', '0.005', 'x', '1e3'],
      ['2030-01', '0', 'x', '1000000.01'],
      ['2030-01', '0', 'x', '1,000'],
    ],
  });
  assert.deepEqual(rows[0].issues, [
    'employee_code',
    'period',
    'deductions_exceed_gross',
  ]);
  assert.ok(
    rows[1].issues.includes('gross') && rows[1].issues.includes('deductions')
  );
  assert.ok(rows[2].issues.includes('gross'));
  assert.ok(rows[3].issues.includes('gross'));
});
test('rejects ambiguous mappings, malformed cell types and oversized input', () => {
  assert.throws(() =>
    validate({ mapping: { ...mapping, gross: 1 }, firstRow: 2, rows: [['x']] })
  );
  assert.throws(() =>
    validate({ mapping, firstRow: 2, rows: [['2030-01', '0', 123, '10']] })
  );
  assert.throws(() =>
    validate({
      mapping,
      firstRow: 2,
      rows: Array.from({ length: 501 }, () => ['x']),
    })
  );
  assert.throws(() =>
    validate({ mapping, firstRow: 1_048_576, rows: [['x'], ['y']] })
  );
});

test('marks absent cells and preserves exact maximum without silently rounding', () => {
  const rows = validate({
    mapping,
    firstRow: 11,
    rows: [
      ['2030-01', '0', 'E-01', '1000000.00'],
      ['2030-02', '0', 'E-01', '0.1'],
      ['2030-03', '', '', ''],
    ],
  });
  assert.equal(rows[0].grossCents, 100_000_000);
  assert.equal(rows[1].grossCents, 10);
  assert.deepEqual(rows[2].issues, ['employee_code', 'gross', 'deductions']);
});
