import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  payrollRequestPath,
  snapshotPayrollPending,
  validPayrollPending,
} from '../src/blocks/hr/payroll-settlement/recovery';
import { WindowRounding } from '../src/blocks/hr/payroll-settlement/window-results';
import {
  inclusiveDays,
  initialWindowIntent,
  naturalMonths,
  payrollFormErrors,
  periodTemplate,
  windowErrors,
} from '../src/blocks/hr/payroll-settlement/window-validation';
import type {
  PayrollWindowRounding,
  PayrollWindowsIntent,
} from '../src/config/hr/payroll-windows';
import { ApiError, apiGet } from '../src/lib/api-client';
import {
  previewPayrollWindows,
  readPayrollWindows,
} from '../src/lib/hr-payroll-windows-client';

const intent = (): PayrollWindowsIntent => ({
  personId: 'synthetic-person',
  window: {
    kind: 'regular',
    startOn: '2027-01-31',
    endOn: '2027-03-02',
    postingMonth: '2027-04',
    scheduledPayOn: '2027-04-12',
    fixedAllowancePosting: 'month_end',
  },
  timeSelection: 'all_approved_in_period',
  quantityStatementIds: [],
  absenceDays: [],
  manualLines: [],
  employeeNote: '',
  managementNote: '',
});

test('company precheck starts a fresh person window without copying financial facts', () => {
  const fresh = initialWindowIntent({
    personId: 'synthetic-person',
    startOn: '2027-01-31',
    endOn: '2027-02-10',
  });
  assert.equal(fresh.personId, 'synthetic-person');
  assert.equal(fresh.window.startOn, '2027-01-31');
  assert.equal(fresh.window.endOn, '2027-02-10');
  assert.equal(fresh.window.postingMonth, '');
  assert.equal(fresh.window.scheduledPayOn, '');
  assert.deepEqual(fresh.quantityStatementIds, []);
  assert.deepEqual(fresh.absenceDays, []);
  assert.deepEqual(fresh.manualLines, []);
  assert.equal(fresh.employeeNote, '');
  assert.equal(fresh.managementNote, '');
  assert.ok(payrollFormErrors(fresh).includes('required'));
  assert.equal(initialWindowIntent().personId, '');
});

test('date templates require an explicit cutoff and respect actual leap and short months', () => {
  assert.equal(periodTemplate('first', '2027-02', ''), null);
  assert.equal(periodTemplate('second', '2027-02', '28'), null);
  assert.equal(periodTemplate('first', '2027-02', '0'), null);
  assert.deepEqual(periodTemplate('first', '2027-02', '14'), {
    startOn: '2027-02-01',
    endOn: '2027-02-14',
  });
  assert.deepEqual(periodTemplate('second', '2027-02', '14'), {
    startOn: '2027-02-15',
    endOn: '2027-02-28',
  });
  assert.deepEqual(periodTemplate('month', '2028-02', ''), {
    startOn: '2028-02-01',
    endOn: '2028-02-29',
  });
  assert.deepEqual(periodTemplate('second', '2027-01', '30'), {
    startOn: '2027-01-31',
    endOn: '2027-01-31',
  });
});

test('inclusive actual dates can span three months and reject rolling or overlong calendar input', () => {
  assert.equal(inclusiveDays('2027-01-31', '2027-03-02'), 31);
  assert.deepEqual(naturalMonths('2027-01-31', '2027-03-02'), [
    '2027-01',
    '2027-02',
    '2027-03',
  ]);
  assert.equal(inclusiveDays('2027-02-31', '2027-03-03'), null);
  assert.equal(inclusiveDays('2027-03-03', '2027-03-02'), null);
  assert.equal(inclusiveDays('2027-03-01', '2027-03-01'), 1);
  assert.ok(
    windowErrors({ ...intent().window, endOn: '2027-03-03' }).includes(
      'invalidWindow'
    )
  );
  assert.ok(
    windowErrors({ ...intent().window, startOn: '1999-12-31' }).includes(
      'invalidWindow'
    )
  );
});

test('posting month and planned payment are explicit and never substitute for actual coverage', () => {
  assert.deepEqual(windowErrors(intent().window), []);
  assert.ok(
    windowErrors({ ...intent().window, postingMonth: '' }).includes('required')
  );
  assert.ok(
    windowErrors({ ...intent().window, scheduledPayOn: '' }).includes(
      'required'
    )
  );
  assert.ok(
    windowErrors({ ...intent().window, scheduledPayOn: '2027-02-29' }).includes(
      'required'
    )
  );
  assert.ok(
    windowErrors({
      ...intent().window,
      fixedAllowancePosting: 'half' as 'month_end',
    }).includes('required')
  );
});

test('manual absence validates against covered dates rather than the posting month and retains interval guards', () => {
  const v = intent();
  const day = (date: string) => ({
    date,
    intervals: [{ startMinute: 540, endMinute: 600 }],
    employeeExplanation: 'Synthetic absence',
    managementReason: 'Synthetic review',
  });
  v.absenceDays = [day('2027-01-31'), day('2027-02-28'), day('2027-03-02')];
  assert.deepEqual(payrollFormErrors(v), []);
  assert.ok(
    payrollFormErrors({ ...v, absenceDays: [day('2027-04-01')] }).includes(
      'invalidAbsence'
    )
  );
  assert.ok(
    payrollFormErrors({ ...v, absenceDays: [day('2027-02-31')] }).includes(
      'invalidAbsence'
    )
  );
  assert.ok(
    payrollFormErrors({
      ...v,
      absenceDays: [day('2027-02-28'), day('2027-02-28')],
    }).includes('invalidAbsence')
  );
  assert.ok(
    payrollFormErrors({
      ...v,
      absenceDays: [
        {
          ...day('2027-02-28'),
          intervals: [{ startMinute: 600, endMinute: 600 }],
        },
      ],
    }).includes('invalidAbsence')
  );
});

test('unknown original M3A and V2 envelopes preserve their endpoint and full immutable payload', () => {
  const original = snapshotPayrollPending(
    'company',
    'draft.refresh',
    { id: 'old', version: 2, intent: { period: '2026-10' } },
    'original-v1-key'
  );
  const before = JSON.stringify(original);
  assert.equal(payrollRequestPath(original), '/api/hr/payroll-settlement');
  assert.equal(JSON.stringify(JSON.parse(before)), before);
  assert.equal(Object.hasOwn(original, 'endpoint'), false);
  const data = {
    intent: intent(),
    expectedSourceFingerprint: 'source-head-v1',
    expectedIntentFingerprint: 'intent-v1',
  };
  const v2 = snapshotPayrollPending(
    'company',
    'draft.create',
    data,
    'original-v2-key',
    undefined,
    'windows_v2'
  );
  data.intent.window.postingMonth = '2028-01';
  assert.equal(
    (v2.data.intent as PayrollWindowsIntent).window.postingMonth,
    '2027-04'
  );
  assert.equal(
    payrollRequestPath(JSON.parse(JSON.stringify(v2))),
    '/api/hr/payroll-windows'
  );
  assert.equal(v2.data.expectedSourceFingerprint, 'source-head-v1');
  assert.equal(validPayrollPending(v2, 'other-company'), false);
  const finance = snapshotPayrollPending(
    'company',
    'payment.create',
    { payrollId: 'p', amountCents: 1 },
    'payment-original-key',
    'p'
  );
  assert.equal(payrollRequestPath(finance), '/api/hr/command');
});

test('corrupt endpoint metadata cannot reroute policy, finance or unsupported actions', () => {
  const p = snapshotPayrollPending(
    'c',
    'approve',
    { id: 'p' },
    'fixed-key',
    undefined,
    'windows_v2'
  );
  assert.equal(
    validPayrollPending({ ...p, endpoint: '/external/path' }, 'c'),
    false
  );
  assert.equal(validPayrollPending({ ...p, action: undefined }, 'c'), false);
  assert.equal(
    validPayrollPending({ ...p, action: 'policy.save' }, 'c'),
    false
  );
  assert.equal(
    validPayrollPending(
      { ...p, action: 'payment.create', targetPayrollId: 'p' },
      'c'
    ),
    false
  );
});

test('V2 client transmits independent filters and exact preview dates without deriving a month', async () => {
  const saved = globalThis.fetch;
  const requests: { url: string; body: unknown }[] = [];
  try {
    globalThis.fetch = async (url, options) => {
      requests.push({
        url: String(url),
        body: options?.body ? JSON.parse(String(options.body)) : null,
      });
      const data =
        options?.method === 'POST'
          ? {}
          : {
              settlementRepresentation: 'published_financial_v4',
              publicVersionBasis: 'payroll_publication_revision',
              coverageFilterSemantics: 'candidates_v1',
              items: [],
            };
      return new Response(JSON.stringify({ code: 0, data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    await readPayrollWindows('c', 'payrolls', {
      scope: 'mine',
      postingMonth: '2027-04',
      coverageMonth: '2027-02',
      page: '2',
    });
    await previewPayrollWindows('c', { intent: intent(), deferredPage: 2 });
    const query = new URL(requests[0].url, 'https://example.invalid')
      .searchParams;
    assert.equal(query.get('postingMonth'), '2027-04');
    assert.equal(query.get('coverageMonth'), '2027-02');
    assert.equal(query.get('coverageFilterSemantics'), 'candidates_v1');
    assert.equal(query.has('period'), false);
    assert.deepEqual(requests[1].body, {
      companyId: 'c',
      action: 'preview',
      data: { intent: intent(), deferredPage: 2 },
    });
  } finally {
    globalThis.fetch = saved;
  }
});

test('legacy review filter requires server support and validates returned record types', async () => {
  const saved = globalThis.fetch;
  let response: any = { items: [], total: 0, page: 1, pageSize: 20 };
  let requestUrl = '';
  try {
    globalThis.fetch = async (url) => {
      requestUrl = String(url);
      return new Response(JSON.stringify({ code: 0, data: response }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const read = () =>
      readPayrollWindows('c', 'payrolls', {
        scope: 'management',
        legacyReview: 'approved_v1',
      });
    await assert.rejects(read, (e: any) => e.httpStatus === 409);
    response = {
      ...response,
      legacyReview: 'approved_v1',
      items: [{ mode: 'source', status: 'approved' }],
    };
    await assert.rejects(read, (e: any) => e.httpStatus === 409);
    response.items = [{ mode: 'legacy_manual', status: 'draft' }];
    await assert.rejects(read, (e: any) => e.httpStatus === 409);
    response.items = [{ mode: 'legacy_manual', status: 'approved' }];
    await read();
    assert.equal(
      new URL(requestUrl, 'https://example.invalid').searchParams.get(
        'legacyReview'
      ),
      'approved_v1'
    );
  } finally {
    globalThis.fetch = saved;
  }
});

test('coverage filter rejects old server responses rather than hiding unknown records', async () => {
  const saved = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          code: 0,
          data: { items: [], total: 0, page: 1, pageSize: 20 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    await assert.rejects(
      () =>
        readPayrollWindows('c', 'payrolls', {
          scope: 'management',
          coverageMonth: '2030-01',
        }),
      (e: any) =>
        e.httpStatus === 409 &&
        e.reasonCode === 'payroll_coverage_filter_upgrade_required'
    );
    await readPayrollWindows('c', 'payrolls', { scope: 'management' });
  } finally {
    globalThis.fetch = saved;
  }
});

test('rendered current-only rounding hides prior totals and displays signed adjustment without input limits', () => {
  const r: PayrollWindowRounding = {
    basis: 'monthly_component_cumulative',
    naturalMonth: '2027-01',
    componentKey: 'internal-economic-component',
    rounding: 'half_up',
    disclosure: 'current_only',
    prior: {
      exactMinorUnits: { numerator: '3100000000', denominator: '1' },
      roundedCents: 3100000000,
    },
    current: {
      exactMinorUnits: { numerator: '1', denominator: '2' },
      standaloneRoundedCents: 1,
      allocatedCents: 0,
      roundingAdjustmentCents: -1,
    },
    cumulative: {
      exactMinorUnits: { numerator: '6200000001', denominator: '2' },
      roundedCents: 3100000001,
    },
    allocationId: null,
  };
  const employee = renderToStaticMarkup(
    createElement(WindowRounding, { value: r })
  );
  assert.ok(!employee.includes('31,000,000'));
  assert.ok(!employee.includes('3100000000'));
  assert.ok(!employee.includes('internal-economic-component'));
  assert.ok(employee.includes('0.01'));
  const management = renderToStaticMarkup(
    createElement(WindowRounding, { value: { ...r, disclosure: 'complete' } })
  );
  assert.ok(management.includes('31,000,000.00'));
  assert.ok(management.includes('3100000000'));
});

test('validated upgrade failure keeps only the stable upgrade code and no invented replacement instruction', async () => {
  const saved = globalThis.fetch;
  try {
    for (const reasonCode of [
      'payroll_upgrade_required',
      'run_arbitrary_action',
    ]) {
      globalThis.fetch = async () =>
        new Response(
          JSON.stringify({
            code: -1,
            message: 'Synthetic upgrade',
            reasonCode,
          }),
          { status: 409 }
        );
      await assert.rejects(apiGet('/api/hr/mobile/payrolls'), (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.responseValidated, true);
        assert.equal(
          error.reasonCode,
          reasonCode === 'payroll_upgrade_required' ? reasonCode : undefined
        );
        return true;
      });
    }
  } finally {
    globalThis.fetch = saved;
  }
});

test('section binding rejects missing and mismatched server stamps', async () => {
  const saved = globalThis.fetch;
  let stamp: Record<string, unknown> | undefined;
  let requestUrl = '';
  try {
    globalThis.fetch = async (url) => {
      requestUrl = String(url);
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            items: [],
            total: 0,
            page: 1,
            pageSize: 20,
            settlementRepresentation: 'published_financial_v4',
            sectionReadStamp: stamp,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    const employee = {
      scope: 'mine',
      id: 'p',
      calculationId: 'calc',
      expectedPublicationId: 'pub',
      expectedPublicationContentVersion: '2',
    };
    const read = () => readPayrollWindows('c', 'sources', employee);
    await assert.rejects(read, (e: any) => e.httpStatus === 409);
    stamp = {
      payrollId: 'p',
      calculationId: 'calc',
      publicationId: 'pub',
      publicationContentVersion: 3,
    };
    await assert.rejects(read, (e: any) => e.httpStatus === 409);
    stamp.publicationContentVersion = 2;
    await read();
    assert.equal(
      new URL(requestUrl, 'https://example.invalid').searchParams.get(
        'expectedPublicationId'
      ),
      'pub'
    );
    stamp = { payrollId: 'p', calculationId: 'calc', payrollVersion: 5 };
    await readPayrollWindows('c', 'sources', {
      scope: 'management',
      id: 'p',
      calculationId: 'calc',
      expectedPayrollVersion: '5',
    });
    stamp.calculationId = 'different';
    await assert.rejects(
      () =>
        readPayrollWindows('c', 'sources', {
          scope: 'management',
          id: 'p',
          calculationId: 'calc',
          expectedPayrollVersion: '5',
        }),
      (e: any) => e.httpStatus === 409
    );
  } finally {
    globalThis.fetch = saved;
  }
});
