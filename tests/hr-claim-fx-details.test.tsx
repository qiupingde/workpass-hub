import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  ClaimFxDetails,
  convertedMinorUnits,
} from '../src/blocks/hr/claims/fx-details';
import type { Policy, Receipt } from '../src/modules/hr/claims/types';
import { calculate } from '../src/modules/hr/claims/validation';

const policy: Policy = {
  name: 'Travel',
  currency: 'SGD',
  perClaim: { mode: 'unlimited' },
  monthly: { mode: 'unlimited' },
  yearly: { mode: 'unlimited' },
  prorate: false,
  receiptRequired: false,
  mode: 'receipt',
};
const receipt: Receipt = {
  occurredOn: '2026-10-01',
  merchant: 'Test',
  receiptNumber: '',
  originalCurrency: 'JPY',
  originalCents: 1500,
  entryMode: 'manual',
  confirmedFields: true,
  attachmentIds: [],
  fx: {
    numerator: 9,
    denominator: 10,
    reference: 'Manual rate <verified>',
    confirmed: true,
  },
};

test('reviewed conversion follows the persisted minor-unit ratio and server rounding', () => {
  for (const r of [
    receipt,
    {
      ...receipt,
      originalCurrency: 'KWD',
      originalCents: 1001,
      fx: { ...receipt.fx!, numerator: 41, denominator: 300 },
    },
  ]) {
    assert.equal(
      convertedMinorUnits(r),
      calculate(policy, { purpose: 'Travel', receipts: [r] }).total
    );
  }
  assert.equal(
    convertedMinorUnits({ ...receipt, fx: { ...receipt.fx!, denominator: 0 } }),
    null
  );
});

test('review exposes the rate basis and confirmation without interpreting a minor-unit ratio as a major-unit rate', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const html = renderToStaticMarkup(
      createElement(ClaimFxDetails, {
        receipt,
        currency: 'SGD',
        locale,
        formatMoney: (amount, code) =>
          `${code} ${code === 'JPY' ? amount : (amount / 100).toFixed(2)}`,
      })
    );
    assert.match(html, /JPY 10 → SGD 0\.09/);
    assert.match(html, /SGD 13\.50/);
    assert.match(html, /Manual rate &lt;verified&gt;/);
    if (locale !== 'en') assert.doesNotMatch(html, /Exchange basis/);
  }
  const unconfirmed = renderToStaticMarkup(
    createElement(ClaimFxDetails, {
      receipt: { ...receipt, fx: { ...receipt.fx!, confirmed: false } },
      currency: 'SGD',
      locale: 'en',
      formatMoney: String,
    })
  );
  assert.match(unconfirmed, /Not confirmed/);
  assert.doesNotMatch(unconfirmed, /Converted amount/);
});

test('rate basis displays major currency values for zero- and three-decimal currencies', () => {
  const formatMoney = (minor: number, currency: string) => {
    const formatter = new Intl.NumberFormat('en-SG', {
      style: 'currency',
      currency,
    });
    return formatter.format(
      minor / 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 2)
    );
  };
  const jpy = renderToStaticMarkup(
    createElement(ClaimFxDetails, {
      receipt,
      currency: 'SGD',
      locale: 'en',
      formatMoney,
    })
  ).replace(/\s/g, ' ');
  assert.match(jpy, /¥10 → \$0\.09/);
  const kwd = renderToStaticMarkup(
    createElement(ClaimFxDetails, {
      receipt: {
        ...receipt,
        originalCurrency: 'KWD',
        originalCents: 1000,
        fx: { ...receipt.fx!, denominator: 1000, numerator: 410 },
      },
      currency: 'SGD',
      locale: 'en',
      formatMoney,
    })
  ).replace(/\s/g, ' ');
  assert.match(kwd, /KWD 1\.000 → \$4\.10/);
});
