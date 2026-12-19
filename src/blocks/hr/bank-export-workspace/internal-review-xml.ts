import type { EligiblePayroll } from './types';

export const INTERNAL_REVIEW_MAX_ROWS = 5000;

/** Excel 2003 XML is an internal review document, never a bank upload file. */
const xml = (value: string) =>
  value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
const text = (value: string) =>
  `<Cell><Data ss:Type="String">${xml(value)}</Data></Cell>`;
const number = (cents: number) => {
  if (!Number.isSafeInteger(cents)) throw new Error('Invalid monetary amount');
  return `<Cell><Data ss:Type="Number">${(cents / 100).toFixed(2)}</Data></Cell>`;
};
export function internalPaymentReviewXml(input: {
  company: string;
  companyId: string;
  fetchedAt: string;
  title: string;
  disclaimer: string;
  headers: string[];
  payrolls: EligiblePayroll[];
  people: { id: string; personnelCode: string }[];
}): string {
  const rows = input.payrolls.filter((p) => p.payableCents > 0);
  if (rows.length > INTERNAL_REVIEW_MAX_ROWS)
    throw new Error('Internal review row limit exceeded');
  const code = new Map(input.people.map((p) => [p.id, p.personnelCode]));
  const row = (cells: string[]) => `<Row>${cells.join('')}</Row>`;
  return `<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Internal review"><Table>${row([text(input.title)])}${row([text(input.disclaimer)])}${row([text(input.company), text(input.companyId), text(input.fetchedAt)])}${row(input.headers.map(text))}${rows.map((p) => row([text(p.id), text(code.get(p.personId) || ''), text(p.employeeName), text(p.period), text(p.currency), number(p.netCents), number(p.paidCents), number(p.reservedCents), number(p.payableCents)])).join('')}</Table></Worksheet></Workbook>`;
}
