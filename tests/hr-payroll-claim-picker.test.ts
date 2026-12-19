import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { ClaimPicker } from '../src/blocks/hr/payroll-settlement/claim-picker';
import {
  claimPickerLocales,
  claimPickerText,
  type ClaimPickerKey,
} from '../src/blocks/hr/payroll-settlement/claim-picker-copy';

test('all eight locales include the experimental restrictions and selection vocabulary', () => {
  const keys: ClaimPickerKey[] = [
    'manualConflict',
    'approvedClaim',
    'switchMonth',
    'switchWindow',
    'notice',
    'title',
    'help',
    'none',
    'selected',
    'max',
    'loading',
    'error',
    'previous',
    'next',
    'page',
    'missing',
    'clear',
  ];
  assert.deepEqual([...claimPickerLocales].sort(), [
    'bn',
    'en',
    'hi',
    'ms',
    'my',
    'ta',
    'th',
    'zh',
  ]);
  for (const locale of claimPickerLocales)
    for (const key of keys)
      assert.ok(claimPickerText(key, locale).trim(), `${locale}:${key}`);
  assert.match(
    claimPickerText('manualConflict', 'zh'),
    /其他工资中的手工报销无法自动关联去重/
  );
  assert.match(claimPickerText('notice', 'zh'), /最多五笔/);
  assert.match(claimPickerText('notice', 'zh'), /不支持部分付款或部分退回/);
  assert.match(claimPickerText('notice', 'en'), /five approved claims/);
  assert.match(claimPickerText('notice', 'en'), /does not send money/);
});

test('picker renders only the localized candidate name and approved amount', () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const params = {
    personId: 'person',
    locale: 'en',
    page: '1',
    pageSize: '20',
  };
  client.setQueryData(
    ['payroll-settlement', 'user', 'company', 'claimCandidates', params, 'v1'],
    {
      items: [
        {
          id: 'claim',
          version: 1,
          amountCents: 1234,
          currency: 'SGD',
          display: { nameResolution: { text: 'Synthetic transport' } },
        },
      ],
      page: 1,
      pageSize: 20,
      total: 1,
    }
  );
  const html = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ClaimPicker, {
        ctx: { userId: 'user', companyId: 'company' },
        personId: 'person',
        selected: [],
        onChange: () => {},
      })
    )
  );
  assert.match(html, /Synthetic transport/);
  assert.match(html, /12\.34/);
  assert.match(html, /type="checkbox"/);
  assert.doesNotMatch(html, /receipt|evidence/i);
});

test('manual reimbursement blocks a new claim selection and displays cross-payroll limitation', () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const params = {
    personId: 'person',
    locale: 'en',
    page: '1',
    pageSize: '20',
  };
  client.setQueryData(
    ['payroll-settlement', 'user', 'company', 'claimCandidates', params, 'v1'],
    {
      items: [
        {
          id: 'claim',
          version: 1,
          amountCents: 1234,
          currency: 'SGD',
          display: { nameResolution: { text: 'Synthetic' } },
        },
      ],
      page: 1,
      pageSize: 20,
      total: 1,
    }
  );
  const html = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ClaimPicker, {
        ctx: { userId: 'user', companyId: 'company' },
        personId: 'person',
        selected: [],
        blocked: true,
        onChange: () => {},
      })
    )
  );
  assert.match(html, /type="checkbox" disabled=""/);
  assert.match(
    html,
    /Manually entered reimbursements on other payrolls cannot be matched automatically/
  );
});
