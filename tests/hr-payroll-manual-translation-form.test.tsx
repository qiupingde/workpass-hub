import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { IntentFields } from '../src/blocks/hr/payroll-settlement/intent-fields';
import { LineCard } from '../src/blocks/hr/payroll-settlement/results';
import { supportedLocales } from '../src/config/locale';
import { overwriteGetLocale } from '../src/paraglide/runtime.js';
import { localizeHrError } from '../src/server/hr/error-localization';

test('manual translation editor is capability-gated and retains saved language values', () => {
  const value = {
    personId: 'person',
    timeSelection: 'all_approved_in_period' as const,
    quantityStatementIds: [],
    absenceDays: [],
    employeeNote: '',
    managementNote: '',
    manualLines: [
      {
        key: 'one',
        kind: 'bonus' as const,
        label: 'Bonus',
        amountCents: 100,
        employeeExplanation: 'Bonus',
        managementReason: 'Reason',
        labelTranslations: { bn: 'বোনাস' },
      },
    ],
  };
  const props = {
    value,
    onChange: () => {},
    limits: { maxManualLines: 50, maxAbsenceIntervals: 200 },
  };
  const old = renderToStaticMarkup(<IntentFields {...props} />);
  assert.doesNotMatch(old, /বাংলা|বোনাস/);
  const enabled = renderToStaticMarkup(
    <IntentFields {...props} canTranslateManualLabels />
  );
  assert.match(enabled, /বাংলা/);
  assert.match(enabled, /বোনাস/);
  assert.match(enabled, /English/);
});

test('old-editor compatibility errors have a translation in every supported locale', () => {
  const original =
    'This payroll contains translated labels. Upgrade the payroll editor before changing it.';
  for (const locale of supportedLocales.filter((value) => value !== 'en'))
    assert.notEqual(
      localizeHrError(new Error(original), locale),
      original,
      locale
    );
});

test('payroll detail displays a saved manual label in the current interface language', () => {
  const line: any = {
    kind: 'calculated',
    category: 'bonus',
    label: 'Performance bonus',
    labelTranslations: { zh: '绩效奖金', bn: 'কর্মদক্ষতা বোনাস' },
    type: 'earning',
    amountCents: 1234,
    quantity: { numerator: '1', denominator: '1' },
    unit: 'occurrence',
    rate: {
      currency: 'SGD',
      minorUnits: 1234,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
    rounding: 'half_up',
    exactMinorUnits: { numerator: '1234', denominator: '1' },
    actualDates: [],
    sourceCount: 1,
    policyReferences: [],
    employeeExplanation: 'Synthetic bonus',
    managementReason: null,
  };
  try {
    overwriteGetLocale(() => 'zh');
    assert.match(renderToStaticMarkup(<LineCard value={line} />), /绩效奖金/);
    overwriteGetLocale(() => 'bn');
    assert.match(
      renderToStaticMarkup(<LineCard value={line} />),
      /কর্মদক্ষতা বোনাস/
    );
    overwriteGetLocale(() => 'ta');
    assert.match(
      renderToStaticMarkup(<LineCard value={line} />),
      /Performance bonus/
    );
  } finally {
    overwriteGetLocale(() => 'en');
  }
});
