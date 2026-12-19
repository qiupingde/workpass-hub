import { strToU8, zipSync } from 'fflate';

import type { EligiblePayroll } from './types';

export const INTERNAL_REVIEW_MAX_ROWS = 5000;
// Excel preserves at most 15 significant decimal digits in a number. Refuse
// larger cents instead of silently changing the amount in a review document.
const MAX_EXCEL_CENTS = 999_999_999_999_999;
const escapeXml = (value: string) =>
  value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

// inlineStr is a literal cell, even when its text starts with =, +, - or @.
const textCell = (value: string) =>
  `<c t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
const moneyCell = (cents: number) => {
  if (!Number.isSafeInteger(cents) || Math.abs(cents) > MAX_EXCEL_CENTS)
    throw new Error('Invalid monetary amount');
  return `<c t="n"><v>${(cents / 100).toFixed(2)}</v></c>`;
};

type Review = {
  company: string;
  companyId: string;
  fetchedAt: string;
  title: string;
  disclaimer: string;
  headers: string[];
  payrolls: EligiblePayroll[];
  people: { id: string; personnelCode: string }[];
};

/** A read-only internal XLSX snapshot; never a bank upload or payment order. */
export function internalPaymentReviewXlsx(input: Review): Uint8Array {
  const rows = input.payrolls.filter((p) => p.payableCents > 0);
  if (rows.length > INTERNAL_REVIEW_MAX_ROWS)
    throw new Error('Internal review row limit exceeded');
  const code = new Map(input.people.map((p) => [p.id, p.personnelCode]));
  const row = (cells: string[]) => `<row>${cells.join('')}</row>`;
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${row([textCell(input.title)])}${row([textCell(input.disclaimer)])}${row([textCell(input.company), textCell(input.companyId), textCell(input.fetchedAt)])}${row(input.headers.map(textCell))}${rows.map((p) => row([textCell(p.id), textCell(code.get(p.personId) || ''), textCell(p.employeeName), textCell(p.period), textCell(p.currency), moneyCell(p.netCents), moneyCell(p.paidCents), moneyCell(p.reservedCents), moneyCell(p.payableCents)])).join('')}</sheetData></worksheet>`;
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
    ),
    'xl/workbook.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Internal review" sheetId="1" r:id="rId1"/></sheets></workbook>'
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'
    ),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  };
  return zipSync(files, { level: 6 });
}
