import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';

import { previewPayrollWorkbookCandidates as preview } from '../src/modules/hr/payroll-import/workbook-preview';
import { readPayrollXlsxParts } from '../src/modules/hr/payroll-import/xlsx-container';

const fixture = readFileSync('tests/fixtures/payroll-import-synthetic.xlsx');
const args = {
  sheetId: 'rId1',
  headerRow: 1,
  mapping: { employeeCode: 0, period: 1, gross: 2, deductions: 3 },
};
test('maps actual XLSX cells to candidates and refuses cached formula amounts', () => {
  const result = preview(fixture, args);
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].row, 2);
  assert.equal(result.rows[0].employeeCode, '00123');
  assert.equal(result.rows[0].grossCents, 100010);
  assert.deepEqual(result.rows[0].issues, []);
  assert.equal(result.rows[1].grossCents, null);
  assert.deepEqual(result.rows[1].cellIssues, [
    { field: 'gross', code: 'formula' },
  ]);
});
test('flags numeric employee numbers and hidden rows without treating them as valid identities', () => {
  const parts = Object.fromEntries(readPayrollXlsxParts(fixture));
  let xml = new TextDecoder().decode(parts['xl/worksheets/sheet1.xml']);
  xml = xml
    .replace('t="inlineStr"><is><t>00123</t></is>', 't="n"><v>123</v>')
    .replace('<row r="2">', '<row r="2" hidden="1">');
  parts['xl/worksheets/sheet1.xml'] = strToU8(xml);
  const [row] = preview(zipSync(parts), args).rows;
  assert.equal(row.employeeCode, '');
  assert.ok(row.issues.includes('employee_code'));
  assert.ok(row.cellIssues.some((x) => x.code === 'employee_code_not_text'));
  assert.equal(row.cellIssues.filter((x) => x.code === 'hidden').length, 4);
});
test('does not return hidden row values as payroll candidates', () => {
  const parts = Object.fromEntries(readPayrollXlsxParts(fixture));
  const xml = new TextDecoder().decode(parts['xl/worksheets/sheet1.xml']);
  assert.ok(xml.includes('<row r="2">'));
  parts['xl/worksheets/sheet1.xml'] = strToU8(
    xml.replace('<row r="2">', '<row r="2" hidden="1">')
  );
  const [row] = preview(zipSync(parts), args).rows;
  assert.equal(row.employeeCode, '');
  assert.equal(row.period, '');
  assert.equal(row.grossCents, null);
  assert.equal(row.deductionsCents, null);
  assert.equal(
    row.cellIssues.filter((issue) => issue.code === 'hidden').length,
    4
  );
});
test('preserves actual noncontiguous worksheet row numbers', () => {
  const parts = Object.fromEntries(readPayrollXlsxParts(fixture));
  let xml = new TextDecoder().decode(parts['xl/worksheets/sheet1.xml']);
  xml = xml
    .replace('<row r="3">', '<row r="9">')
    .replaceAll('A3', 'A9')
    .replaceAll('B3', 'B9')
    .replaceAll('C3', 'C9')
    .replaceAll('D3', 'D9');
  parts['xl/worksheets/sheet1.xml'] = strToU8(xml);
  assert.deepEqual(
    preview(zipSync(parts), args).rows.map((r) => r.row),
    [2, 9]
  );
});
test('rejects missing sheet, missing header and duplicate mappings', () => {
  assert.throws(() => preview(fixture, { ...args, sheetId: 'missing' }));
  assert.throws(() => preview(fixture, { ...args, headerRow: 30 }));
  assert.throws(() =>
    preview(fixture, { ...args, mapping: { ...args.mapping, gross: 0 } })
  );
});

test('does not silently use a hidden header', () => {
  const parts = Object.fromEntries(readPayrollXlsxParts(fixture));
  let xml = new TextDecoder().decode(parts['xl/worksheets/sheet1.xml']);
  xml = xml.replace('<row r="1">', '<row r="1" hidden="1">');
  parts['xl/worksheets/sheet1.xml'] = strToU8(xml);
  assert.throws(() => preview(zipSync(parts), args), /header must be visible/);
});

test('requires an explicit sheet and preserves hidden sheet status', () => {
  const parts = Object.fromEntries(readPayrollXlsxParts(fixture));
  let book = new TextDecoder().decode(parts['xl/workbook.xml']);
  book = book.replace(
    '</sheets>',
    '<sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="Other" sheetId="2" state="hidden" r:id="rIdOther"/></sheets>'
  );
  parts['xl/workbook.xml'] = strToU8(book);
  let rels = new TextDecoder().decode(parts['xl/_rels/workbook.xml.rels']);
  rels = rels.replace(
    '</Relationships>',
    '<Relationship Id="rIdOther" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>'
  );
  parts['xl/_rels/workbook.xml.rels'] = strToU8(rels);
  parts['xl/worksheets/sheet2.xml'] = parts['xl/worksheets/sheet1.xml'];
  const result = preview(zipSync(parts), { ...args, sheetId: 'rIdOther' });
  assert.equal(result.sheet.state, 'hidden');
  assert.equal(result.rows[0].employeeCode, '');
  assert.equal(result.rows[0].period, '');
  assert.equal(result.rows[0].grossCents, null);
  assert.equal(result.rows[0].deductionsCents, null);
  assert.equal(
    result.rows[0].cellIssues.filter((x) => x.code === 'hidden').length,
    4
  );
});

test('does not misread a styled numeric date as payroll money', () => {
  const parts = Object.fromEntries(readPayrollXlsxParts(fixture));
  let xml = new TextDecoder().decode(parts['xl/worksheets/sheet1.xml']);
  xml = xml.replace('<c r="C2" t="n">', '<c r="C2" s="1" t="n">');
  parts['xl/worksheets/sheet1.xml'] = strToU8(xml);
  const row = preview(zipSync(parts), args).rows[0];
  assert.equal(row.grossCents, null);
  assert.ok(
    row.cellIssues.some(
      (x) => x.field === 'gross' && x.code === 'numeric_style_unverified'
    )
  );
});

test('does not treat inherited row, column or altered default date formats as money', () => {
  for (const mode of ['row', 'column', 'default', 'conditional'] as const) {
    const parts = Object.fromEntries(readPayrollXlsxParts(fixture));
    let sheet = new TextDecoder().decode(parts['xl/worksheets/sheet1.xml']);
    if (mode === 'row')
      sheet = sheet.replace(
        '<row r="2">',
        '<row r="2" s="1" customFormat="1">'
      );
    if (mode === 'column')
      sheet = sheet.replace(
        '<sheetData>',
        '<cols><col min="3" max="3" style="1"/></cols><sheetData>'
      );
    if (mode === 'conditional')
      sheet = sheet.replace(
        '</sheetData>',
        '</sheetData><conditionalFormatting sqref="C2"><cfRule type="expression" dxfId="0" priority="1"><formula>1</formula></cfRule></conditionalFormatting>'
      );
    if (mode === 'default') {
      let styles = new TextDecoder().decode(parts['xl/styles.xml']);
      styles = styles.replace(
        '<cellXfs count="1"><xf numFmtId="0"',
        '<cellXfs count="1"><xf numFmtId="14"'
      );
      parts['xl/styles.xml'] = strToU8(styles);
    }
    parts['xl/worksheets/sheet1.xml'] = strToU8(sheet);
    const row = preview(zipSync(parts), args).rows[0];
    assert.equal(row.grossCents, null, mode);
    assert.ok(
      row.cellIssues.some(
        (x) => x.field === 'gross' && x.code === 'numeric_style_unverified'
      ),
      mode
    );
  }
});

test('requires a trustworthy linked General style and rejects built-in format redefinition', () => {
  const parts = Object.fromEntries(readPayrollXlsxParts(fixture));
  let styles = new TextDecoder().decode(parts['xl/styles.xml']);
  styles = styles.replace(
    '<numFmts count="0"/>',
    '<numFmts count="1"><numFmt numFmtId="00" formatCode="yyyy-mm-dd"/></numFmts>'
  );
  parts['xl/styles.xml'] = strToU8(styles);
  assert.equal(preview(zipSync(parts), args).rows[0].grossCents, null);
  const rels = new TextDecoder().decode(parts['xl/_rels/workbook.xml.rels']);
  parts['xl/_rels/workbook.xml.rels'] = strToU8(
    rels.replace(/<Relationship[^>]+\/styles"[^>]+\/>/, '')
  );
  assert.throws(() => preview(zipSync(parts), args), /styles relationship/);
});
