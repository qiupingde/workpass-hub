import { z } from 'zod';

/**
 * Candidate-only validation for already decoded, text-preserving worksheet cells.
 * This is not an XLSX parser, authorization check, payroll preview or import.
 * Callers must reject formulas and numeric employee codes during decoding: a
 * numeric cell may already have lost leading zeroes. No writes occur here.
 */
const mapping = z
  .object({
    employeeCode: z.number().int().min(0).max(49),
    period: z.number().int().min(0).max(49),
    gross: z.number().int().min(0).max(49),
    deductions: z.number().int().min(0).max(49),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (new Set(Object.values(value)).size !== 4)
      ctx.addIssue({
        code: 'custom',
        message: 'Each required field must use a different column.',
      });
  });
const inputSchema = z
  .object({
    mapping,
    // The first data row's actual worksheet row number, not an array offset.
    firstRow: z.number().int().min(1).max(1_048_576),
    rows: z
      .array(z.array(z.string().max(256)).max(50))
      .min(1)
      .max(500),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.firstRow + value.rows.length - 1 > 1_048_576)
      ctx.addIssue({
        code: 'custom',
        message: 'Worksheet rows exceed the limit.',
      });
  });

export type CandidateIssue =
  | 'employee_code'
  | 'period'
  | 'gross'
  | 'deductions'
  | 'deductions_exceed_gross'
  | 'duplicate_employee_period';
export type PayrollImportCandidate = {
  row: number;
  employeeCode: string;
  period: string;
  grossCents: number | null;
  deductionsCents: number | null;
  issues: CandidateIssue[];
};

/** Decimal amounts without grouping, rounding or binary floating-point conversion. Currency remains unverified. */
function parseCents(raw: string): number | null {
  const value = raw.trim();
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  return cents <= 100_000_000n ? Number(cents) : null;
}

/** Candidates are untrusted and cannot be used as authorization or write receipts. */
export function validatePayrollImportCandidates(
  raw: unknown
): PayrollImportCandidate[] {
  const input = inputSchema.parse(raw);
  const positions = input.mapping;
  const result = input.rows.map((cells, offset): PayrollImportCandidate => {
    const employeeCode = (cells[positions.employeeCode] ?? '')
      .trim()
      .toUpperCase();
    const period = (cells[positions.period] ?? '').trim();
    const grossCents = parseCents(cells[positions.gross] ?? '');
    const deductionsCents = parseCents(cells[positions.deductions] ?? '');
    const issues: CandidateIssue[] = [];
    if (
      !employeeCode ||
      employeeCode.length > 80 ||
      /^[=+@\-]/.test(employeeCode) ||
      /[\u0000-\u001f\u007f]/.test(employeeCode)
    )
      issues.push('employee_code');
    if (!/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/.test(period))
      issues.push('period');
    if (grossCents === null) issues.push('gross');
    if (deductionsCents === null) issues.push('deductions');
    if (
      grossCents !== null &&
      deductionsCents !== null &&
      deductionsCents > grossCents
    )
      issues.push('deductions_exceed_gross');
    return {
      row: input.firstRow + offset,
      employeeCode,
      period,
      grossCents,
      deductionsCents,
      issues,
    };
  });
  const keys = new Map<string, PayrollImportCandidate[]>();
  for (const candidate of result) {
    if (
      candidate.issues.includes('employee_code') ||
      candidate.issues.includes('period')
    )
      continue;
    const key = JSON.stringify([candidate.employeeCode, candidate.period]);
    const group = keys.get(key) ?? [];
    group.push(candidate);
    keys.set(key, group);
  }
  // Same-month rows need human review: separate legitimate pay windows may exist.
  for (const group of keys.values())
    if (group.length > 1)
      for (const row of group) row.issues.push('duplicate_employee_period');
  return result;
}
