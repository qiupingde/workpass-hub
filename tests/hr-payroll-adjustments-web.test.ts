import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { amount, Effect } from '../src/blocks/hr/payroll-adjustments/common';
import {
  adjustmentRejectionIsCertain,
  adjustmentResult,
  snapshotAdjustmentPending,
  validAdjustmentPending,
} from '../src/blocks/hr/payroll-adjustments/recovery';
import {
  AdjustmentLine,
  Settlement,
} from '../src/blocks/hr/payroll-adjustments/results';
import { adjustmentIntentErrors } from '../src/blocks/hr/payroll-adjustments/validation';
import { PayrollCurrentPayment } from '../src/blocks/hr/payroll-settlement/current-payment';
import type {
  PayrollAdjustmentIntent,
  PayrollAdjustmentLine,
  PayrollAdjustmentSettlement,
} from '../src/config/hr/payroll-adjustments';
import { ApiError } from '../src/lib/api-client';
import {
  previewPayrollAdjustments,
  readPayrollAdjustments,
} from '../src/lib/hr-payroll-adjustments-client';
import { readPayrollWindows } from '../src/lib/hr-payroll-windows-client';
import {
  workspacePayrollOutstanding,
  workspacePayrollPeriod,
  workspacePayrollUsesSettlement,
} from '../src/lib/hr-payroll-workspace';

function intent(): PayrollAdjustmentIntent {
  return {
    kind: 'revaluation',
    originalPayrollId: 'original-one',
    postingMonth: '2027-03',
    scheduledPayOn: '2027-03-20',
    rateChanges: [
      {
        originalLineId: 'source-line-one',
        effectiveFrom: '2027-01-15',
        effectiveUntil: '2027-01-31',
        rate: {
          minorUnits: 120000,
          per: { numerator: 31, denominator: 1 },
          rounding: 'half_up',
        },
        employeeExplanation: 'Synthetic rate basis',
      },
    ],
    employeeNote: 'Synthetic employee note',
    managementReason: 'Synthetic management reason',
  };
}

test('adjustment input requires real dates and keeps planned posting separate from source coverage', () => {
  assert.deepEqual(adjustmentIntentErrors(intent(), 250), []);
  for (const value of [
    { ...intent(), postingMonth: '2027-13' },
    { ...intent(), scheduledPayOn: '2027-02-29' },
    { ...intent(), originalPayrollId: '' },
    { ...intent(), managementReason: '' },
  ])
    assert.ok(adjustmentIntentErrors(value, 250).includes('required'));
  const input = intent();
  input.rateChanges[0].effectiveFrom = '2027-02-31';
  assert.ok(adjustmentIntentErrors(input, 250).includes('invalidChange'));
  input.rateChanges[0].effectiveFrom = '2027-02-01';
  assert.ok(adjustmentIntentErrors(input, 250).includes('invalidChange'));
});

test('inclusive date intersections are rejected only within the same original component', () => {
  const input = intent(),
    first = input.rateChanges[0];
  input.rateChanges.push({
    ...first,
    effectiveFrom: '2027-01-31',
    effectiveUntil: '2027-02-02',
  });
  assert.ok(adjustmentIntentErrors(input, 250).includes('overlappingChanges'));
  input.rateChanges[1].effectiveFrom = '2027-02-01';
  assert.deepEqual(adjustmentIntentErrors(input, 250), []);
  input.rateChanges[1].originalLineId = 'separate-component';
  input.rateChanges[1].effectiveFrom = first.effectiveFrom;
  assert.deepEqual(adjustmentIntentErrors(input, 250), []);
});

test('rate input does not coerce noninteger or negative money and keeps explicit zero distinct from missing', () => {
  for (const amount of [-1, NaN, Infinity, 0.5, 100000001]) {
    const input = intent();
    input.rateChanges[0].rate.minorUnits = amount;
    assert.ok(adjustmentIntentErrors(input, 250).includes('invalidRate'));
  }
  const input = intent();
  input.rateChanges[0].rate.minorUnits = 0;
  assert.deepEqual(adjustmentIntentErrors(input, 250), []);
  input.rateChanges[0].rate.per.denominator = 0;
  assert.ok(adjustmentIntentErrors(input, 250).includes('invalidRate'));
  assert.ok(adjustmentIntentErrors(intent(), 0).includes('invalidChanges'));
  assert.ok(
    adjustmentIntentErrors({ ...intent(), rateChanges: [] }, 250).includes(
      'invalidChanges'
    )
  );
});

test('saved adjustment command is an immutable original payload including source and intent fingerprints', () => {
  const input = {
    intent: intent(),
    expectedSourceFingerprint: 'source-before',
    expectedIntentFingerprint: 'intent-before',
  };
  const request = snapshotAdjustmentPending(
    'company-one',
    'draft.create',
    input,
    'original-command-key'
  );
  const bytes = JSON.stringify(request);
  input.intent.rateChanges[0].rate.minorUnits = 1;
  input.expectedSourceFingerprint = 'source-after';
  assert.equal(JSON.stringify(request), bytes);
  assert.equal(request.endpoint, 'adjustments_v3');
  assert.equal(validAdjustmentPending(JSON.parse(bytes), 'company-one'), true);
  assert.equal(validAdjustmentPending(JSON.parse(bytes), 'company-two'), false);
});

test('corrupt persisted endpoints, actions, keys and oversized UTF-8 inputs cannot become recoverable commands', () => {
  const request = snapshotAdjustmentPending(
    'company-one',
    'approve',
    { id: 'case-one' },
    'approve-original-key',
    'case-one'
  );
  assert.equal(
    validAdjustmentPending(
      { ...request, endpoint: 'windows_v2' },
      'company-one'
    ),
    false
  );
  assert.equal(
    validAdjustmentPending(
      { ...request, endpoint: 'https://example.invalid' },
      'company-one'
    ),
    false
  );
  assert.equal(
    validAdjustmentPending({ ...request, action: 'preview' }, 'company-one'),
    false
  );
  assert.equal(
    validAdjustmentPending(
      { ...request, action: 'payment.create' },
      'company-one'
    ),
    false
  );
  assert.equal(
    validAdjustmentPending(
      { ...request, data: { idempotencyKey: 'short' } },
      'company-one'
    ),
    false
  );
  assert.equal(
    validAdjustmentPending(
      { ...request, data: { ...request.data, reason: '字'.repeat(140000) } },
      'company-one'
    ),
    false
  );
  assert.equal(
    validAdjustmentPending({ ...request, targetCaseId: '' }, 'company-one'),
    false
  );
});

test('leave correction and actual return use recoverable commands tied to the same case', () => {
  for (const [action, entity] of [
    ['leaveSource.approve', 'adjustment'],
    ['cashReturn.source.create', 'cash_return'],
    ['cashReturn.source.reverse', 'cash_return'],
  ] as const) {
    const request = snapshotAdjustmentPending(
      'company-one',
      action,
      { id: 'case-one' },
      'original-key-123',
      'case-one'
    );
    assert.equal(validAdjustmentPending(request, 'company-one'), true);
    assert.equal(
      adjustmentResult(
        { entity, id: 'result-one', caseId: 'case-one', version: 1 },
        request
      ),
      true
    );
    assert.equal(
      adjustmentResult(
        { entity, id: 'result-one', caseId: 'wrong-case', version: 1 },
        request
      ),
      false
    );
  }
});

test('receipt acceptance checks action type, case identity and an actual positive version', () => {
  const request = snapshotAdjustmentPending(
    'company-one',
    'acknowledge',
    {
      id: 'publication-one',
      version: 4,
      caseId: 'case-one',
      contentVersion: 'frozen-publication-content',
    },
    'ack-original-key',
    'case-one'
  );
  const result = {
    entity: 'acknowledgement',
    id: 'ack-one',
    version: 1,
    caseId: 'case-one',
  };
  assert.equal(adjustmentResult(result, request), true);
  for (const wrong of [
    { ...result, entity: 'publication' },
    { ...result, caseId: 'other-case' },
    { ...result, id: '' },
    { ...result, version: 0 },
    { ...result, version: 1.5 },
    { ...result, caseId: null },
  ])
    assert.equal(adjustmentResult(wrong, request), false);
  assert.equal(request.data.contentVersion, 'frozen-publication-content');
});

test('only a validated initial rejection clears a new attempt; recovery failures never disprove an earlier commit', () => {
  for (const status of [400, 401, 403, 404, 409, 413, 422, 429]) {
    const response = new ApiError(
      -1,
      'Synthetic denial',
      undefined,
      status,
      undefined,
      true
    );
    assert.equal(adjustmentRejectionIsCertain(response, 'initial'), true);
    assert.equal(adjustmentRejectionIsCertain(response, 'recovery'), false);
  }
  for (const error of [
    new Error('Disconnected'),
    new ApiError(-1, 'Proxy body', undefined, 403),
    new ApiError(-1, 'Server error', undefined, 500, undefined, true),
  ]) {
    assert.equal(adjustmentRejectionIsCertain(error, 'initial'), false);
    assert.equal(adjustmentRejectionIsCertain(error, 'recovery'), false);
  }
});

test('adjustment client preserves exact preview values and fixed authority/query endpoint', async () => {
  const saved = globalThis.fetch,
    requests: { url: string; body: unknown }[] = [];
  try {
    globalThis.fetch = async (url, options) => {
      requests.push({
        url: String(url),
        body: options?.body ? JSON.parse(String(options.body)) : null,
      });
      return new Response(JSON.stringify({ code: 0, data: {} }), {
        headers: { 'Content-Type': 'application/json' },
      });
    };
    await readPayrollAdjustments('company-one', 'originalLines', {
      id: 'original-one',
      originalLineId: 'line-one',
      page: '2',
      companyId: 'attempted-override',
      view: 'cases',
    });
    const params = new URL(requests[0].url, 'https://example.invalid')
      .searchParams;
    assert.equal(params.get('companyId'), 'company-one');
    assert.equal(params.get('view'), 'originalLines');
    assert.equal(params.get('originalLineId'), 'line-one');
    assert.equal(params.get('page'), '2');
    const data = {
      intent: intent(),
      caseId: 'case-one',
      expectedVersion: 3,
      expectedSourceFingerprint: 'frozen-source',
      linePage: 2,
      sourcePage: 3,
      pageSize: 20,
    };
    await previewPayrollAdjustments('company-one', data);
    assert.deepEqual(requests[1].body, {
      companyId: 'company-one',
      action: 'preview',
      data,
    });
    await assert.rejects(
      () =>
        readPayrollWindows('company-one', 'payroll', {
          id: 'original-one',
          scope: 'mine',
        }),
      (e: any) => e.httpStatus === 409
    );
    assert.equal(
      new URL(requests[2].url, 'https://example.invalid').searchParams.get(
        'settlementRepresentation'
      ),
      'published_financial_v4'
    );
  } finally {
    globalThis.fetch = saved;
  }
});

function settlement(): PayrollAdjustmentSettlement {
  return {
    availability: 'available',
    observedAt: 0,
    earnedCents: 123456789,
    settledAdvanceCents: 100,
    targetNetCents: 123456689,
    paidCents: 123456789,
    returnedCents: 100,
    netCashCents: 123456689,
    payableCents: 0,
    bankReservedCents: 0,
    availableToPayCents: 0,
    recoverableCents: 0,
    version: 9,
    canRecordReturn: false,
  };
}
test('an unavailable settlement hides every supplied numeric balance instead of displaying stale or zero values', () => {
  const value = {
    ...settlement(),
    availability: 'unavailable' as const,
    payableCents: 987654321,
    recoverableCents: 987654321,
  };
  const html = renderToStaticMarkup(
    createElement(Settlement, { value, management: true })
  );
  assert.ok(!html.includes('1,234,567'));
  assert.ok(!html.includes('9,876,543'));
  assert.ok(!html.includes('0.00'));
  assert.ok(!html.includes('unpublished'));
  assert.notEqual(amount(null), amount(0));
  assert.notEqual(amount(undefined), amount(0));
  assert.notEqual(amount(NaN), amount(0));
  assert.ok(amount(-1).includes('0.01'));
});

test('original payroll payment display fails closed for unavailable current settlement even if stale numbers accompany it', () => {
  const html = renderToStaticMarkup(
    createElement(PayrollCurrentPayment, {
      value: {
        status: 'unavailable',
        observedAt: 0,
        paidCents: 987654321,
        bankReservedCents: 123456789,
        outstandingCents: 333333333,
        availableToPayCents: 444444444,
        canRecordPayment: false,
        canOpenPaymentRecords: false,
      },
    })
  );
  for (const hidden of [
    '9,876,543',
    '1,234,567',
    '3,333,333',
    '4,444,444',
    '0.00',
  ])
    assert.ok(!html.includes(hidden));
});

test('employee component rendering never reveals management before/target amounts while preserving the current frozen effect', () => {
  const line: PayrollAdjustmentLine = {
    id: 'line-one',
    originalLineId: 'internal-original-line',
    label: 'Monthly salary',
    type: 'earning',
    category: 'monthly_salary',
    actualDates: ['2027-01-15'],
    quantity: { numerator: '1', denominator: '1' },
    unit: 'day',
    rate: {
      minorUnits: 123,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up',
    },
    rateSegments: [
      {
        actualDates: ['2027-01-15'],
        quantity: { numerator: '1', denominator: '1' },
        rate: {
          minorUnits: 123,
          per: { numerator: 1, denominator: 1 },
          rounding: 'half_up',
        },
      },
    ],
    effect: { direction: 'recoverable', amountCents: 1, currency: 'SGD' },
    beforeCents: 987654321,
    targetCents: 987654320,
    employeeExplanation: 'Public explanation',
    sourceCount: 1,
  };
  const html = renderToStaticMarkup(
    createElement(AdjustmentLine, { value: line, management: false })
  );
  assert.ok(!html.includes('9,876,543'));
  assert.ok(!html.includes('internal-original-line'));
  assert.ok(html.includes('0.01'));
  assert.ok(html.includes('Public explanation'));
  const management = renderToStaticMarkup(
    createElement(AdjustmentLine, { value: line, management: true })
  );
  assert.ok(management.includes('9,876,543'));
});

test('a frozen decrease is labelled as an entitlement change, not an assertion that money was collected', () => {
  const decrease = renderToStaticMarkup(
    createElement(Effect, {
      direction: 'recoverable',
      amountCents: 100,
      currency: 'SGD',
    })
  );
  assert.ok(decrease.includes('1.00'));
  assert.ok(!decrease.includes('Actual cash returned'));
  const zero = renderToStaticMarkup(
    createElement(Effect, {
      direction: 'none',
      amountCents: 0,
      currency: 'SGD',
    })
  );
  assert.ok(zero.includes('0.00'));
});

test('mixed rates render each dated quantity separately and do not assert a single rate for the whole component', () => {
  const value: PayrollAdjustmentLine = {
    id: 'mixed-line',
    originalLineId: 'original-line',
    label: 'Allowance',
    type: 'earning',
    category: 'allowance',
    actualDates: ['2027-01-14', '2027-01-15'],
    quantity: { numerator: '2', denominator: '1' },
    unit: 'day',
    rate: null,
    rateSegments: [
      {
        actualDates: ['2027-01-14'],
        quantity: { numerator: '1', denominator: '1' },
        rate: {
          minorUnits: 101,
          per: { numerator: 1, denominator: 1 },
          rounding: 'half_up',
        },
      },
      {
        actualDates: ['2027-01-15'],
        quantity: { numerator: '1', denominator: '1' },
        rate: {
          minorUnits: 202,
          per: { numerator: 1, denominator: 1 },
          rounding: 'half_up',
        },
      },
    ],
    effect: { direction: 'payable', amountCents: 101, currency: 'SGD' },
    beforeCents: null,
    targetCents: null,
    employeeExplanation: 'One day uses the new rate.',
    sourceCount: 2,
  };
  const html = renderToStaticMarkup(
    createElement(AdjustmentLine, { value, management: false })
  );
  assert.ok(html.includes('14 January 2027'));
  assert.ok(html.includes('15 January 2027'));
  assert.deepEqual(value.actualDates, ['2027-01-14', '2027-01-15']);
  assert.ok(html.includes('1.01'));
  assert.ok(html.includes('2.02'));
  assert.ok(!html.includes('2 days ×'));
  assert.ok(!html.includes('NaN'));
});

test('main finance totals retain unknown obligations instead of silently adding them as zero', () => {
  assert.equal(
    workspacePayrollOutstanding([
      { status: 'approved', unpaidCents: 900 },
      { status: 'draft', unpaidCents: null },
    ]),
    900
  );
  assert.equal(
    workspacePayrollOutstanding([
      { status: 'approved', unpaidCents: 900 },
      { status: 'approved', unpaidCents: null },
    ]),
    null
  );
  assert.equal(workspacePayrollOutstanding([{ status: 'approved' }]), null);
  assert.equal(
    workspacePayrollOutstanding([{ status: 'approved', unpaidCents: -1 }]),
    null
  );
  assert.equal(
    workspacePayrollOutstanding([
      { status: 'approved', unpaidCents: Number.MAX_SAFE_INTEGER },
      { status: 'approved', unpaidCents: 1 },
    ]),
    null
  );
  assert.equal(
    workspacePayrollOutstanding([{ status: 'approved', unpaidCents: 0 }]),
    0
  );
});

test('main workspace uses the versioned view for source and adjustment payrolls and preserves actual adjustment coverage', () => {
  assert.equal(
    workspacePayrollUsesSettlement({ mode: 'source', windowId: null }),
    true
  );
  assert.equal(
    workspacePayrollUsesSettlement({
      mode: 'legacy_manual',
      adjustmentCaseId: 'adjustment-one',
    }),
    true
  );
  assert.equal(
    workspacePayrollUsesSettlement({
      mode: 'legacy_manual',
      windowId: null,
      adjustmentCaseId: null,
    }),
    false
  );
  assert.equal(
    workspacePayrollPeriod({
      windowId: null,
      period: '2027-03',
      settlementKind: 'adjustment_payable',
      actualStartOn: '2027-01-16',
      actualEndOn: '2027-01-31',
    }),
    '2027-01-16 – 2027-01-31'
  );
  assert.equal(
    workspacePayrollPeriod({
      windowId: null,
      period: '2027-03',
      settlementKind: 'adjustment_payable',
    }),
    '—'
  );
  assert.equal(
    workspacePayrollPeriod({
      windowId: null,
      period: '2027-03',
      settlementKind: 'legacy_month',
    }),
    '2027-03'
  );
});
