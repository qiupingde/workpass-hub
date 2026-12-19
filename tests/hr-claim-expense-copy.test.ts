import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  ClaimExpensePayments,
  expensePaymentCopy,
  expensePaymentText,
} from '../src/blocks/hr/claims/expense-payments';

test('every language supplies the complete named payment vocabulary', () => {
  const expectedKeys = [
    'title',
    'description',
    'amount',
    'paymentDate',
    'method',
    'bankTransfer',
    'cash',
    'other',
    'paymentReference',
    'evidenceDescription',
    'reason',
    'confirmPaid',
    'recordPayment',
    'correctEntry',
    'confirmNoPayment',
    'correctionReason',
    'submitCorrection',
    'noRecords',
    'recorded',
    'corrected',
    'unknownResult',
    'retry',
    'invalid',
    'loadError',
    'refresh',
    'remaining',
    'evidence',
    'reference',
    'date',
    'unavailable',
  ];
  assert.deepEqual(Object.keys(expensePaymentCopy).sort(), [
    'bn',
    'en',
    'hi',
    'ms',
    'my',
    'ta',
    'th',
    'zh',
  ]);
  for (const [locale, phrases] of Object.entries(expensePaymentCopy)) {
    assert.deepEqual(Object.keys(phrases), expectedKeys, locale);
    for (const key of expectedKeys)
      assert.ok(
        phrases[key as keyof typeof phrases]?.trim(),
        `${locale}:${key}`
      );
  }
});

test('payment fields and states have the correct meaning in Chinese and English', () => {
  const expected = {
    title: ['外部付款记录', 'External payment records'],
    description: [
      '仅登记已在系统外完成的付款；不会转账或核验银行。',
      'Records an already completed payment; does not transfer money or verify the bank.',
    ],
    amount: ['金额', 'Amount'],
    paymentDate: ['付款日期', 'Payment date'],
    method: ['方式', 'Method'],
    bankTransfer: ['银行转账', 'Bank transfer'],
    cash: ['现金', 'Cash'],
    other: ['其他', 'Other'],
    paymentReference: ['付款参考号', 'Payment reference'],
    evidenceDescription: ['凭证编号或说明', 'Evidence reference / description'],
    reason: ['登记原因', 'Reason'],
    confirmPaid: [
      '我确认付款已在系统外发生',
      'I confirm payment already occurred outside this system',
    ],
    recordPayment: ['登记付款', 'Record payment'],
    correctEntry: ['纠正错误记录', 'Correct an erroneous record'],
    confirmNoPayment: [
      '我确认实际上没有付款；此操作不是退款',
      'I confirm no payment occurred; this is not a refund',
    ],
    correctionReason: ['纠正原因', 'Correction reason'],
    submitCorrection: ['纠正记录', 'Correct record'],
    noRecords: ['暂无付款记录', 'No payment records'],
    recorded: ['已登记', 'Recorded'],
    corrected: ['已纠正', 'Corrected'],
    unknownResult: [
      '付款操作结果未知，请先重试同一操作。',
      'Payment result unknown. Retry the exact operation before continuing.',
    ],
    retry: ['重试同一操作', 'Retry same operation'],
    invalid: ['请检查必填信息后重试。', 'Check required fields and try again.'],
    loadError: ['无法加载付款记录', 'Unable to load records'],
    refresh: ['刷新', 'Refresh'],
    remaining: ['未分配余额', 'Remaining'],
    evidence: ['凭证', 'Evidence'],
    reference: ['参考号', 'Reference'],
    date: ['日期', 'Date'],
    unavailable: [
      '此报销目前不可登记付款。',
      'Payment is not available for this claim.',
    ],
  } as const;
  for (const [key, [zh, en]] of Object.entries(expected)) {
    assert.equal(
      expensePaymentText(key as keyof typeof expensePaymentCopy.en, 'zh'),
      zh,
      key
    );
    assert.equal(
      expensePaymentText(key as keyof typeof expensePaymentCopy.en, 'en'),
      en,
      key
    );
  }
});

test('rendered payment facts bind date, evidence, reference and status to their labels', () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(
    ['claim-expense-facts', 'user', 'company', 'claim'],
    [
      {
        id: 'fact',
        amountCents: 400,
        currency: 'SGD',
        paidOn: '2026-10-29',
        method: 'cash',
        reference: 'SYNTHETIC-TEST-001',
        evidence: 'SYNTHETIC-EVIDENCE',
        status: 'recorded',
        version: 1,
        voidReason: null,
      },
    ]
  );
  const html = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ClaimExpensePayments, {
        companyId: 'company',
        userId: 'user',
        claim: {
          id: 'claim',
          version: 1,
          status: 'partially_paid',
          amountCents: 1200,
          paidCents: 400,
          allocatedCents: 0,
          currency: 'SGD',
        },
        onChanged: () => {},
      })
    )
  );
  assert.match(html, /Recorded/);
  assert.match(html, /Date: 2026-10-29/);
  assert.match(html, /Evidence: SYNTHETIC-EVIDENCE/);
  assert.match(html, /Reference: SYNTHETIC-TEST-001/);
  assert.match(html, /Method: Cash/);
  assert.doesNotMatch(html, /Corrected/);
});

test('each supported language distinguishes recorded, corrected and remaining', () => {
  const expected = {
    en: ['Recorded', 'Corrected', 'Remaining'],
    zh: ['已登记', '已纠正', '未分配余额'],
    bn: ['নথিভুক্ত', 'সংশোধিত', 'অবশিষ্ট'],
    ms: ['Direkod', 'Dibetulkan', 'Baki'],
    th: ['บันทึกแล้ว', 'แก้ไขแล้ว', 'ยอดคงเหลือ'],
    hi: ['दर्ज', 'सुधारा गया', 'शेष'],
    ta: ['பதிவு செய்யப்பட்டது', 'திருத்தப்பட்டது', 'மீதம்'],
    my: ['မှတ်တမ်းတင်ပြီး', 'ပြင်ဆင်ပြီး', 'ကျန်ငွေ'],
  };
  for (const [locale, values] of Object.entries(expected)) {
    assert.deepEqual(
      ['recorded', 'corrected', 'remaining'].map((key) =>
        expensePaymentText(key as keyof typeof expensePaymentCopy.en, locale)
      ),
      values,
      locale
    );
  }
});
