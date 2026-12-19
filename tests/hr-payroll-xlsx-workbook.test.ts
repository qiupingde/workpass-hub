import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { strFromU8, strToU8, zipSync } from 'fflate';

import { readPayrollXlsxParts } from '../src/modules/hr/payroll-import/xlsx-container';
import { readPayrollWorkbook as read } from '../src/modules/hr/payroll-import/xlsx-workbook';

const fixture = readFileSync('tests/fixtures/payroll-import-synthetic.xlsx');
const mutate = (edit: (parts: Record<string, Uint8Array>) => void) => {
  const parts = Object.fromEntries(readPayrollXlsxParts(fixture));
  edit(parts);
  return zipSync(parts);
};
const replace = (
  parts: Record<string, Uint8Array>,
  path: string,
  from: string,
  to: string
) => {
  const text = strFromU8(parts[path]);
  assert.ok(text.includes(from), `fixture missing ${from}`);
  parts[path] = strToU8(text.replace(from, to));
};
test('reads a real spreadsheet with typed text, numbers and formulas without evaluating formulas', () => {
  const [sheet] = read(fixture);
  assert.equal(sheet.name, 'Payroll');
  assert.equal(sheet.rows[1].cells[0].value, '00123');
  assert.equal(sheet.rows[1].cells[0].kind, 'text');
  assert.equal(sheet.rows[1].cells[2].kind, 'number');
  assert.equal(sheet.rows[2].cells[2].kind, 'formula');
  assert.equal(sheet.rows[2].cells[2].value, '');
});
test('resolves linked shared strings and keeps numeric employee codes numeric', () => {
  const bytes = mutate((p) => {
    replace(
      p,
      'xl/worksheets/sheet1.xml',
      't="inlineStr"><is><t>00123</t></is>',
      't="s"><v>0</v>'
    );
    replace(
      p,
      'xl/worksheets/sheet1.xml',
      't="inlineStr"><is><t>00124</t></is>',
      't="n"><v>124</v>'
    );
    replace(
      p,
      'xl/_rels/workbook.xml.rels',
      '</Relationships>',
      '<Relationship Id="shared" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>'
    );
    p['xl/sharedStrings.xml'] = strToU8(
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><r><t>00</t></r><r><t>123</t></r></si></sst>'
    );
  });
  const [s] = read(bytes);
  assert.equal(s.rows[1].cells[0].value, '00123');
  assert.equal(s.rows[2].cells[0].kind, 'number');
});
test('exposes hidden rows, columns and sheets rather than silently omitting them', () => {
  const bytes = mutate((p) => {
    replace(p, 'xl/workbook.xml', 'state="visible"', 'state="hidden"');
    replace(
      p,
      'xl/worksheets/sheet1.xml',
      '<row r="2">',
      '<row r="2" hidden="1">'
    );
    replace(
      p,
      'xl/worksheets/sheet1.xml',
      '</worksheet>',
      '<cols><col min="2" max="2" hidden="1"/></cols></worksheet>'
    );
  });
  const [s] = read(bytes);
  assert.equal(s.state, 'hidden');
  assert.equal(s.rows[1].hidden, true);
  assert.equal(s.rows[2].cells[1].hidden, true);
});
test('rejects external relationships, macros, DOCTYPE and merged cells', () => {
  assert.throws(() =>
    read(
      mutate((p) =>
        replace(
          p,
          'xl/_rels/workbook.xml.rels',
          'Target="styles.xml"',
          'Target="https://example.invalid/x" TargetMode="External"'
        )
      )
    )
  );
  assert.throws(() =>
    read(
      mutate((p) => {
        p['xl/vbaProject.bin'] = strToU8('not a macro');
      })
    )
  );
  assert.throws(() =>
    read(
      mutate((p) =>
        replace(
          p,
          'xl/workbook.xml',
          '<workbook ',
          '<!DOCTYPE workbook><workbook '
        )
      )
    )
  );
  assert.throws(() =>
    read(
      mutate((p) =>
        replace(
          p,
          'xl/worksheets/sheet1.xml',
          '</worksheet>',
          '<mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells></worksheet>'
        )
      )
    )
  );
});
test('rejects ambiguous coordinates, invalid hidden flags and mislabelled inline values', () => {
  assert.throws(() =>
    read(
      mutate((p) => replace(p, 'xl/worksheets/sheet1.xml', 'r="B2"', 'r="A2"'))
    )
  );
  assert.throws(() =>
    read(
      mutate((p) =>
        replace(
          p,
          'xl/worksheets/sheet1.xml',
          '<row r="2">',
          '<row r="2" hidden="yes">'
        )
      )
    )
  );
  assert.throws(() =>
    read(
      mutate((p) =>
        replace(
          p,
          'xl/worksheets/sheet1.xml',
          't="inlineStr"><is><t>00123</t></is>',
          't="inlineStr"><v>123</v>'
        )
      )
    )
  );
});
test('rejects missing shared string relationship and namespace-spoofed sheet data', () => {
  assert.throws(() =>
    read(
      mutate((p) => {
        p['xl/sharedStrings.xml'] = strToU8(
          '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>'
        );
      })
    )
  );
  assert.throws(() =>
    read(
      mutate((p) =>
        replace(
          p,
          'xl/worksheets/sheet1.xml',
          '<row r="2">',
          '<row xmlns="urn:wrong" r="2">'
        )
      )
    )
  );
});
