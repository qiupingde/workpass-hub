import { z } from 'zod';

import {
  validatePayrollImportCandidates,
  type PayrollImportCandidate,
} from './candidates';
import { readPayrollWorkbook, type WorkbookCell } from './xlsx-workbook';

const mappingSchema = z
  .object({
    employeeCode: z.number().int().min(0).max(49),
    period: z.number().int().min(0).max(49),
    gross: z.number().int().min(0).max(49),
    deductions: z.number().int().min(0).max(49),
  })
  .strict()
  .superRefine((v, c) => {
    if (new Set(Object.values(v)).size !== 4)
      c.addIssue({
        code: 'custom',
        message: 'Each field must use a different column.',
      });
  });
type Field = keyof z.infer<typeof mappingSchema>;
type CellIssue = {
  field: Field;
  code:
    | 'hidden'
    | 'formula'
    | 'unsupported'
    | 'employee_code_not_text'
    | 'period_not_text'
    | 'numeric_style_unverified';
};
export type SheetCandidate = PayrollImportCandidate & {
  cellIssues: CellIssue[];
};

/** An isolated structural preview. No permission, employee lookup, currency,
 * payment window, payroll lock, authorization or import decision is implied. */
export function previewPayrollWorkbookCandidates(
  bytes: Uint8Array,
  raw: unknown
): {
  sheet: { id: string; name: string; state: string };
  rows: SheetCandidate[];
} {
  const input = z
    .object({
      sheetId: z.string().min(1).max(128),
      headerRow: z.number().int().min(1).max(1_048_576),
      mapping: mappingSchema,
    })
    .strict()
    .parse(raw);
  const sheets = readPayrollWorkbook(bytes);
  const sheet = sheets.find((s) => s.id === input.sheetId);
  if (!sheet || !sheet.rows.some((r) => r.row === input.headerRow))
    throw Error('Select an existing worksheet and header row.');
  const header = sheet.rows.find((r) => r.row === input.headerRow)!;
  if (
    header.hidden ||
    Object.values(input.mapping).some(
      (index) => header.cells.find((c) => c.column === index + 1)?.hidden
    )
  )
    throw Error('Selected header must be visible.');
  const selected = sheet.rows.filter((r) => r.row > input.headerRow);
  if (!selected.length || selected.length > 500)
    throw Error('The sheet must have between 1 and 500 data rows.');
  const issues: CellIssue[][] = [];
  const rows = selected.map((row) => {
    const cells = Array<string>(50).fill('');
    const errors: CellIssue[] = [];
    for (const [field, index] of Object.entries(input.mapping) as [
      Field,
      number,
    ][]) {
      const cell: WorkbookCell | undefined = row.cells.find(
        (c) => c.column === index + 1
      );
      if (sheet.state !== 'visible' || row.hidden || cell?.hidden)
        errors.push({ field, code: 'hidden' });
      if (!cell) continue;
      if (cell.kind === 'formula') {
        errors.push({ field, code: 'formula' });
        continue;
      }
      if (cell.kind === 'unsupported') {
        errors.push({ field, code: 'unsupported' });
        continue;
      }
      if (field === 'employeeCode' && cell.kind !== 'text') {
        errors.push({ field, code: 'employee_code_not_text' });
        continue;
      }
      if (field === 'period' && cell.kind !== 'text') {
        errors.push({ field, code: 'period_not_text' });
        continue;
      }
      // Dates can inherit a number format from the default, row, or column.
      // Only the narrowly verified General default is interpreted as money.
      if (cell.kind === 'number' && cell.numericFormatUnverified !== false) {
        errors.push({ field, code: 'numeric_style_unverified' });
        continue;
      }
      // Hidden values are not candidates, even though their cells are marked for review.
      if (sheet.state === 'visible' && !row.hidden && !cell.hidden)
        cells[index] = cell.value;
    }
    issues.push(errors);
    return cells;
  });
  const candidates = validatePayrollImportCandidates({
    mapping: input.mapping,
    firstRow: 1,
    rows,
  });
  return {
    sheet: { id: sheet.id, name: sheet.name, state: sheet.state },
    rows: candidates.map((candidate, index) => ({
      ...candidate,
      row: selected[index].row,
      cellIssues: issues[index],
    })),
  };
}
