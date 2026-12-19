import { z } from 'zod';

import type { SheetCandidate } from './workbook-preview';

const employeeSchema = z
  .object({
    id: z.string().min(1).max(128),
    companyId: z.string().min(1).max(128),
    personnelCode: z.string().max(256),
    status: z.string().max(40),
  })
  .strict();

export type EmployeeMatch = {
  row: number;
  personId: string | null;
  outcome: 'matched' | 'invalid_code' | 'not_found' | 'ambiguous';
  reviewStatus: boolean;
};

/**
 * Match against a caller-supplied snapshot, not an authorization or import
 * decision. The caller must obtain the snapshot under company authorization,
 * recheck it at write time, and never expose cross-company data.
 */
export function matchPayrollEmployees(
  companyId: string,
  rows: readonly SheetCandidate[],
  rawEmployees: unknown
): EmployeeMatch[] {
  const tenant = z.string().min(1).max(128).parse(companyId);
  const employees = z.array(employeeSchema).max(100_000).parse(rawEmployees);
  if (rows.length > 500) throw Error('Too many payroll rows.');
  const codes = new Map<string, typeof employees>();
  for (const employee of employees) {
    if (employee.companyId !== tenant) continue;
    const code = employee.personnelCode.trim().toUpperCase();
    if (!code) continue;
    const matches = codes.get(code) ?? [];
    matches.push(employee);
    codes.set(code, matches);
  }
  return rows.map((row) => {
    const invalid =
      row.issues.includes('employee_code') ||
      row.cellIssues.some((issue) => issue.field === 'employeeCode');
    if (invalid || !row.employeeCode)
      return {
        row: row.row,
        personId: null,
        outcome: 'invalid_code',
        reviewStatus: false,
      };
    const matches = codes.get(row.employeeCode.trim().toUpperCase()) ?? [];
    if (!matches.length)
      return {
        row: row.row,
        personId: null,
        outcome: 'not_found',
        reviewStatus: false,
      };
    if (matches.length !== 1)
      return {
        row: row.row,
        personId: null,
        outcome: 'ambiguous',
        reviewStatus: false,
      };
    return {
      row: row.row,
      personId: matches[0].id,
      outcome: 'matched',
      // Current status alone cannot decide historical payroll eligibility.
      reviewStatus: matches[0].status !== 'active',
    };
  });
}
