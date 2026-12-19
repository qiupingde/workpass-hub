import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { BatchCreator } from '../src/blocks/hr/bank-export-workspace/batch-creator';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('batch creator identifies the primary account and warns that split preview is not applied', () => {
  const previous = getLocale;
  overwriteGetLocale(() => 'en');
  try {
    const data: any = {
      profiles: [],
      eligiblePayrolls: [
        {
          id: 'p',
          personId: 'worker',
          employeeName: 'Synthetic worker',
          period: '2031-01',
          currency: 'SGD',
          netCents: 10001,
          paidCents: 0,
          reservedCents: 0,
          payableCents: 10001,
          beneficiaryId: 'primary',
          beneficiaryConfirmed: true,
        },
      ],
      beneficiaries: [
        {
          id: 'primary',
          personId: 'worker',
          slot: 1,
          bankBic: 'AAAASGSG',
          accountMasked: '****1111',
        },
        {
          id: 'secondary',
          personId: 'worker',
          slot: 2,
          bankBic: 'BBBBSGSG',
          accountMasked: '****2222',
        },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(BatchCreator, {
        data,
        busy: false,
        canCreate: true,
        submit: async () => ({}),
        onCreated: () => {},
      })
    );
    assert.match(html, /entire remaining balance for account 1/);
    assert.match(html, /allocation preview above is not applied/);
    assert.match(html, /AAAASGSG/);
    assert.match(html, /\*\*\*\*1111/);
    assert.doesNotMatch(html, /BBBBSGSG|\*\*\*\*2222/);
  } finally {
    overwriteGetLocale(previous);
  }
});
