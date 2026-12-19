import assert from 'node:assert/strict';
import { test } from 'node:test';

import { renderEmployeePrintablePayslip } from '../src/server/hr/employee-payslip';

const printable: any = {
  payslipLocale: 'zh',
  detail: {
    frozenIdentity: {
      companyName: 'Synthetic',
      personName: 'Worker',
      personCode: 'W1',
    },
    period: { startOn: '2026-11-01', endOn: '2026-11-30' },
    totals: {
      grossCents: 100,
      otherDeductionsCents: 0,
      allocatedCents: 0,
      netCents: 100,
    },
    leaveSnapshot: { effectiveDate: '2026-11-30', balances: [] },
  },
  lines: [
    {
      kind: 'calculated',
      label: 'constructor',
      category: 'normal_time',
      labelTranslations: { zh: '特殊项目' },
      type: 'earning',
      amountCents: 100,
      unit: 'hour',
      quantity: { numerator: '1', denominator: '1' },
      rate: {
        currency: 'SGD',
        minorUnits: 100,
        per: { numerator: 1, denominator: 1 },
      },
    },
  ],
  financial: null,
};

test('prototype-named payroll labels do not suppress configured translations', () => {
  const html = renderEmployeePrintablePayslip(printable, 'zh', '');
  assert.match(html, /constructor \/ 特殊项目/);
  assert.match(html, /\$1\.00/);
});

test('unknown category names do not suppress configured translations', () => {
  for (const category of ['constructor', '__proto__', 'toString']) {
    const input = {
      ...printable,
      lines: [{ ...printable.lines[0], category, label: 'name' }],
    };
    assert.match(
      renderEmployeePrintablePayslip(input, 'zh', ''),
      /name \/ 特殊项目/,
      category
    );
  }
});

test('actual system labels still translate, while custom categories retain their own translation', () => {
  const normal = {
    ...printable,
    lines: [
      { ...printable.lines[0], label: 'Normal time', category: 'normal_time' },
    ],
  };
  const custom = {
    ...printable,
    lines: [{ ...printable.lines[0], label: 'Normal time', category: 'bonus' }],
  };
  assert.doesNotMatch(
    renderEmployeePrintablePayslip(normal, 'zh', ''),
    /Normal time \/ 特殊项目/
  );
  assert.match(
    renderEmployeePrintablePayslip(custom, 'zh', ''),
    /Normal time \/ 特殊项目/
  );
});
