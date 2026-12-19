import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { DraftEditor } from '../src/blocks/hr/claims/draft-editor';
import { editCopy } from '../src/blocks/hr/claims/edit-copy';
import {
  applyReceiptOcrCandidate,
  editedDraft,
  receiptAmount,
} from '../src/blocks/hr/claims/edit-draft';
import { fxEntryCopy } from '../src/blocks/hr/claims/fx-entry-copy';
import { unlinkClaimAttachment } from '../src/blocks/hr/claims/unlink';
import type { Draft } from '../src/modules/hr/claims/types';
import { calculate } from '../src/modules/hr/claims/validation';

const original: Draft = {
  purpose: 'Travel',
  duplicateAcknowledgment: 'Previously checked',
  receipts: [
    {
      occurredOn: '2026-10-29',
      merchant: 'Taxi',
      receiptNumber: 'T1',
      originalCurrency: 'SGD',
      originalCents: 1250,
      entryMode: 'manual',
      confirmedFields: true,
      attachmentIds: ['file-1'],
    },
  ],
};
test('unlink removes only the chosen reference and clears duplicate review', () => {
  const result = unlinkClaimAttachment(original, 'file-1');
  assert.deepEqual(result?.receipts[0].attachmentIds, []);
  assert.equal(result?.duplicateAcknowledgment, undefined);
  assert.deepEqual(original.receipts[0].attachmentIds, ['file-1']);
  assert.equal(unlinkClaimAttachment(original, 'missing'), null);
  const duplicate = {
    ...original,
    receipts: [original.receipts[0], original.receipts[0]],
  };
  assert.equal(unlinkClaimAttachment(duplicate, 'file-1'), null);
});
test('editing multiple manual receipts retains linked file and clears stale duplicate review', () => {
  const rows = [
    { receipt: original.receipts[0], amount: '13.50' },
    {
      receipt: {
        ...original.receipts[0],
        merchant: 'Bus',
        receiptNumber: 'B1',
        attachmentIds: ['file-2'],
      },
      amount: '2.30',
    },
  ];
  const result = editedDraft(original, ' Updated ', rows, 'SGD');
  assert.equal(result?.purpose, 'Updated');
  assert.deepEqual(
    result?.receipts.map((r) => [r.originalCents, r.attachmentIds]),
    [
      [1350, ['file-1']],
      [230, ['file-2']],
    ]
  );
  assert.equal(result?.duplicateAcknowledgment, undefined);
  assert.equal(original.duplicateAcknowledgment, 'Previously checked');
});
test('editing requires confirmation, positive currency precision, and at most ten receipts', () => {
  const row = { receipt: original.receipts[0], amount: '1.001' };
  assert.equal(editedDraft(original, 'x', [row], 'SGD'), null);
  assert.equal(
    editedDraft(
      original,
      'x',
      [
        {
          ...row,
          amount: '1.00',
          receipt: { ...row.receipt, confirmedFields: false },
        },
      ],
      'SGD'
    ),
    null
  );
  assert.equal(
    editedDraft(
      original,
      'x',
      Array(11).fill({ ...row, amount: '1.00' }),
      'SGD'
    ),
    null
  );
  assert.equal(receiptAmount(50, 'SGD'), '0.50');
  assert.equal(receiptAmount(12, 'JPY'), '12');
  assert.equal(receiptAmount(12345, 'KWD'), '12.345');
});

test('draft editor copy covers eight locales', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta'])
    for (let i = 0; i < 12; i++)
      assert.ok(editCopy(locale, i), `${locale} ${i}`);
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta'])
    for (let i = 0; i < 7; i++)
      assert.ok(fxEntryCopy(locale, i), `${locale} ${i}`);
});

test('foreign receipt uses exact minor-unit conversion and requires separately confirmed rate', () => {
  const row = {
    receipt: { ...original.receipts[0], originalCurrency: 'JPY' },
    amount: '1500',
    fxSource: '100',
    fxTarget: '0.90',
    fxReference: 'Manual documented rate',
    fxConfirmed: true,
  };
  const result = editedDraft(original, 'Travel', [row], 'SGD')!;
  assert.deepEqual(result.receipts[0].fx, {
    numerator: 90,
    denominator: 100,
    reference: 'Manual documented rate',
    confirmed: true,
  });
  assert.equal(result.receipts[0].originalCents, 1500);
  assert.equal(
    calculate(
      {
        name: 'Travel',
        currency: 'SGD',
        perClaim: { mode: 'unlimited' },
        monthly: { mode: 'unlimited' },
        yearly: { mode: 'unlimited' },
        prorate: false,
        receiptRequired: false,
        mode: 'receipt',
      },
      result
    ).total,
    1350
  );
  assert.equal(
    editedDraft(original, 'Travel', [{ ...row, fxConfirmed: false }], 'SGD'),
    null
  );
  assert.equal(
    editedDraft(original, 'Travel', [{ ...row, fxReference: ' ' }], 'SGD'),
    null
  );
  assert.equal(
    editedDraft(original, 'Travel', [{ ...row, fxTarget: '0.001' }], 'SGD'),
    null
  );
  assert.equal(
    editedDraft(original, 'Travel', [{ ...row, amount: '1.2' }], 'SGD'),
    null
  );
  const kwd = editedDraft(
    original,
    'Travel',
    [
      {
        ...row,
        receipt: { ...row.receipt, originalCurrency: 'KWD' },
        amount: '1.001',
        fxSource: '1.000',
        fxTarget: '4.10',
      },
    ],
    'SGD'
  )!;
  assert.equal(kwd.receipts[0].originalCents, 1001);
  assert.equal(kwd.receipts[0].fx?.denominator, 1000);
  assert.equal(kwd.receipts[0].fx?.numerator, 410);
  const existing = result.receipts[0];
  const restored = editedDraft(
    result,
    result.purpose,
    [
      {
        receipt: existing,
        amount: receiptAmount(
          existing.originalCents,
          existing.originalCurrency
        ),
        fxSource: receiptAmount(
          existing.fx!.denominator,
          existing.originalCurrency
        ),
        fxTarget: receiptAmount(existing.fx!.numerator, 'SGD'),
        fxReference: existing.fx!.reference,
        fxConfirmed: existing.fx!.confirmed,
      },
    ],
    'SGD'
  );
  assert.deepEqual(restored?.receipts[0], existing);
  const html = renderToStaticMarkup(
    createElement(DraftEditor, {
      draft: result,
      companyId: 'company',
      requestId: 'claim',
      attachments: [],
      currency: 'SGD',
      disabled: false,
      save: () => {},
      cancel: () => {},
    })
  );
  assert.match(html, /Manual documented rate/);
  assert.match(html, /JPY/);
  assert.match(html, /0\.90/);
});

test('selecting each OCR candidate requires fresh confirmation before a manual draft can be saved', () => {
  let row = { receipt: original.receipts[0], amount: '12.50' };
  for (const [field, value] of [
    ['date', '2026-10-28'],
    ['number', 'T2'],
    ['amount', '13.50'],
  ] as const) {
    row = applyReceiptOcrCandidate(
      { ...row, receipt: { ...row.receipt, confirmedFields: true } },
      field,
      value
    );
    assert.equal(row.receipt.confirmedFields, false);
    assert.equal(row.receipt.entryMode, 'manual');
    assert.deepEqual(row.receipt.attachmentIds, ['file-1']);
    assert.equal(editedDraft(original, 'Travel', [row], 'SGD'), null);
  }
  row = { ...row, receipt: { ...row.receipt, confirmedFields: true } };
  const result = editedDraft(original, 'Travel', [row], 'SGD');
  assert.equal(result?.receipts[0].occurredOn, '2026-10-28');
  assert.equal(result?.receipts[0].receiptNumber, 'T2');
  assert.equal(result?.receipts[0].originalCents, 1350);
  assert.equal(result?.duplicateAcknowledgment, undefined);
});
