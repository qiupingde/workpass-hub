import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { PayrollBatchCreate } from '../src/blocks/hr/payroll-settlement/batch-create';
import { BatchReviewMessage } from '../src/blocks/hr/payroll-settlement/batch-multi-preview';
import {
  batchPersonAccessibleLabel,
  BatchPersonIdentity,
} from '../src/blocks/hr/payroll-settlement/batch-person-identity';
import { PayrollBatchRecovery } from '../src/blocks/hr/payroll-settlement/batch-recovery';
import { PayrollList } from '../src/blocks/hr/payroll-settlement/list';
import {
  listPayrollBatches,
  previewPayrollBatchItem,
  readPayrollBatch,
  savePayrollBatchItem,
} from '../src/lib/hr-payroll-batches-client';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

const item = {
  id: 'item',
  personId: 'person',
  personName: 'Synthetic Person',
  personCode: 'P01',
  pendingTimeCount: 0,
  pendingAcknowledged: false,
  state: 'pending',
  payrollId: null,
};

test('same-named payroll employees retain a distinguishable ID and code in every locale', () => {
  const first = {
    personId: 'person-0001',
    name: 'Synthetic Lee',
    personCode: 'E001',
  };
  const second = {
    personId: 'person-0002',
    name: 'Synthetic Lee',
    personCode: 'E002',
  };
  const noCode = {
    personId: 'person-0003',
    name: 'Synthetic Lee',
    personCode: ' ',
  };
  const duplicateCode = {
    personId: 'person-0004',
    name: 'Synthetic Lee',
    personCode: 'E001',
  };
  assert.equal(
    new Set(
      [first, second, noCode, duplicateCode].map(batchPersonAccessibleLabel)
    ).size,
    4
  );
  const original = getLocale;
  try {
    for (const lang of [
      'en',
      'zh',
      'bn',
      'ms',
      'th',
      'hi',
      'my',
      'ta',
    ] as const) {
      overwriteGetLocale(() => lang);
      const words = JSON.parse(readFileSync(`messages/${lang}.json`, 'utf8'));
      assert.ok(words['hr.payrollSettlement.batchPersonId']);
      for (const person of [first, second, noCode, duplicateCode]) {
        const html = renderToStaticMarkup(
          <BatchPersonIdentity person={person} />
        );
        assert.ok(html.includes(person.personId));
        assert.ok(html.includes(words['hr.payrollSettlement.batchPersonId']));
        if (person.personCode.trim())
          assert.ok(html.includes(person.personCode));
      }
    }
    const html = renderToStaticMarkup(
      <BatchPersonIdentity
        person={{ personId: 'p<2>', name: '<Lee>', personCode: '<X>' }}
      />
    );
    assert.ok(
      html.includes('&lt;Lee&gt;') &&
        html.includes('p&lt;2&gt;') &&
        html.includes('&lt;X&gt;')
    );
  } finally {
    overwriteGetLocale(original);
  }
});

test('management payroll list displays employee identifiers without changing self-service projection', () => {
  const client = new QueryClient();
  const ctx = { userId: 'user', companyId: 'company' };
  const period = {
    kind: 'regular',
    startOn: '2030-03-01',
    endOn: '2030-03-15',
    postingMonth: '2030-04',
    scheduledPayOn: '2030-04-20',
    timezone: 'Asia/Singapore',
  };
  const items = [
    {
      id: 'wage-a',
      personId: 'person-1',
      personName: 'Synthetic Lee',
      personCode: 'QA001',
      period,
      totals: { netCents: 10000 },
      mode: 'source',
      status: 'draft',
      publicationStatus: 'unpublished',
      publishedAt: null,
      canOpenRecord: true,
    },
    {
      id: 'wage-b',
      personId: 'person-2',
      personName: 'Synthetic Lee',
      personCode: 'QA002',
      period,
      totals: { netCents: 10000 },
      mode: 'source',
      status: 'draft',
      publicationStatus: 'unpublished',
      publishedAt: null,
      canOpenRecord: true,
    },
  ];
  const data = { items, page: 1, pageSize: 20, total: 2 };
  for (const scope of ['management', 'mine'] as const)
    client.setQueryData(
      [
        'payroll-settlement',
        'user',
        'company',
        'payrolls',
        { scope, page: '1', pageSize: '20' },
        'v2',
      ],
      data
    );
  const render = (scope: 'management' | 'mine') =>
    renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <PayrollList ctx={ctx} scope={scope} open={() => {}} />
      </QueryClientProvider>
    );
  const management = render('management');
  for (const label of ['QA001', 'QA002', 'person-1', 'person-2'])
    assert.ok(management.includes(label));
  const mine = render('mine');
  for (const label of ['QA001', 'QA002', 'person-1', 'person-2'])
    assert.ok(!mine.includes(label));
});
const detail = {
  id: 'batch',
  version: 1,
  status: 'active',
  window: { startOn: '2030-03-01', endOn: '2030-03-15' },
  items: [item],
};

test('individual conflict renders its reason safely without presenting it as a payroll result', () => {
  const html = renderToStaticMarkup(
    <BatchReviewMessage
      row={{
        person: { personId: 'p1', name: 'Synthetic' },
        state: 'needs_review',
        reason: 'Existing payroll <check>',
      }}
    />
  );
  assert.match(html, /Existing payroll &lt;check&gt;/);
  assert.doesNotMatch(html, /Existing payroll <check>/);
  const unchecked = renderToStaticMarkup(
    <BatchReviewMessage
      row={{
        person: { personId: 'p2', name: 'Synthetic' },
        state: 'not_checked',
      }}
    />
  );
  assert.doesNotMatch(unchecked, /Existing payroll/);
});

test('batch web client validates recovery payloads and keeps exact item identity on retry', async () => {
  const original = globalThis.fetch;
  const calls: { url: string; init?: RequestInit }[] = [];
  let payload: unknown = detail;
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return Response.json({ code: 0, data: payload });
  };
  try {
    assert.equal(
      (await readPayrollBatch('company', 'batch')).items[0].personName,
      'Synthetic Person'
    );
    assert.equal(
      (calls[0].init?.headers as Record<string, string>)[
        'X-WorkPass-Batch-Review'
      ],
      'v1'
    );
    payload = { ...detail, items: [{ ...item, state: 'needs_review' }] };
    assert.equal(
      (await readPayrollBatch('company', 'batch')).items[0].state,
      'needs_review'
    );
    payload = {
      ...detail,
      items: [{ ...item, state: 'needs_review', payrollId: 'payroll' }],
    };
    await assert.rejects(readPayrollBatch('company', 'batch'));
    payload = {
      ...detail,
      items: [{ ...item, state: 'created', payrollId: null }],
    };
    await assert.rejects(readPayrollBatch('company', 'batch'));
    payload = {
      ...detail,
      items: [{ ...item, pendingTimeCount: 1, pendingAcknowledged: false }],
    };
    await assert.rejects(readPayrollBatch('company', 'batch'));
    const reviewBatch = {
      ...detail,
      window: {
        ...detail.window,
        postingMonth: '2030-04',
        scheduledPayOn: '2030-04-20',
        fixedAllowancePosting: 'month_end',
      },
    } as any;
    const page = { items: [], page: 1, pageSize: 20, total: 0 };
    const review = {
      representation: 'payroll_windows_v2',
      status: 'ready',
      canCreate: true,
      sourceCurrent: true,
      personId: 'person',
      sourceFingerprint: 'a'.repeat(64),
      intentFingerprint: 'b'.repeat(64),
      period: {
        ...reviewBatch.window,
        kind: 'regular_window',
        timezone: 'Asia/Singapore',
        naturalMonths: ['2030-03'],
      },
      totals: {
        currency: 'SGD',
        grossCents: 100,
        otherDeductionsCents: 0,
        allocatedCents: 0,
        netCents: 100,
      },
      unapprovedTime: { draft: 0, submitted: 0, rejected: 0, other: 0 },
      lines: page,
      sources: page,
      deferredAllowances: page,
      issues: [],
      deductionCoverage: [],
    };
    const pages = { linePage: 1, sourcePage: 1, deferredPage: 1 };
    payload = review;
    assert.equal(
      (
        await previewPayrollBatchItem(
          'company',
          reviewBatch,
          item as any,
          pages
        )
      ).totals?.netCents,
      100
    );
    payload = { ...review, personId: 'other' };
    await assert.rejects(
      previewPayrollBatchItem('company', reviewBatch, item as any, pages)
    );
    payload = {
      ...review,
      unapprovedTime: { ...review.unapprovedTime, draft: 1 },
    };
    await assert.rejects(
      previewPayrollBatchItem('company', reviewBatch, item as any, pages)
    );
    payload = { items: [], nextCursor: null };
    await listPayrollBatches('company', { id: 'last', createdAt: 10 });
    assert.match(calls.at(-1)!.url, /cursorId=last/);
    payload = {
      entity: 'payroll',
      id: 'p',
      version: 1,
      payrollId: 'p',
      reopenedPayrollId: null,
    };
    await savePayrollBatchItem('company', 'batch', 'item');
    await savePayrollBatchItem('company', 'batch', 'item');
    const a = JSON.parse(String(calls.at(-2)!.init!.body));
    const b = JSON.parse(String(calls.at(-1)!.init!.body));
    assert.deepEqual(a, b);
    assert.deepEqual(a.data, {
      batchId: 'batch',
      itemId: 'item',
      confirmedReviewed: true,
    });
    payload = {
      entity: 'payroll',
      id: 'p',
      version: 1,
      payrollId: 'wrong',
      reopenedPayrollId: null,
    };
    await assert.rejects(savePayrollBatchItem('company', 'batch', 'item'));
  } finally {
    globalThis.fetch = original;
  }
});

test('batch recovery entry renders with all supported locale messages', () => {
  const original = getLocale;
  try {
    for (const lang of [
      'en',
      'zh',
      'bn',
      'ms',
      'th',
      'hi',
      'my',
      'ta',
    ] as const) {
      overwriteGetLocale(() => lang);
      const messages = JSON.parse(
        readFileSync(`messages/${lang}.json`, 'utf8')
      );
      for (const key of [
        'batchCancelStorageError',
        'batchCancelUnknown',
        'batchCancelRetry',
        'batchCancelAbandonConfirm',
        'batchCancelAbandon',
        'batchCancelHelp',
        'batchCancelReason',
        'batchCancelConfirm',
        'batchCancelAction',
        'batchCancelTarget',
      ])
        assert.ok(messages['hr.payrollSettlement.' + key], `${lang}:${key}`);

      const html = renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <PayrollBatchRecovery
            ctx={{ userId: 'user', companyId: 'company' }}
          />
          <PayrollBatchCreate
            ctx={{ userId: 'user', companyId: 'company' }}
            draft={null}
            onCreated={() => {}}
          />
        </QueryClientProvider>
      );
      assert.ok(
        html.includes(messages['hr.payrollSettlement.batchRecoveryTitle']),
        lang
      );
      assert.ok(
        html.includes(messages['hr.payrollSettlement.batchRecoveryLoad']),
        lang
      );
      assert.ok(
        html.includes(messages['hr.payrollSettlement.batchCreateTitle']),
        lang
      );
      assert.ok(
        html.includes(messages['hr.payrollSettlement.batchCreateAction']),
        lang
      );
    }
  } finally {
    overwriteGetLocale(original);
  }
});
