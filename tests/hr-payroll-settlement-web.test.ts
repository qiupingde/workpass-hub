import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  legacyFinanceAction,
  payrollRejectionIsCertain,
  payrollResponseForRequest,
  payrollResult,
  snapshotPayrollPending,
  validPayrollPending,
} from '../src/blocks/hr/payroll-settlement/recovery';
import {
  decimalMoney,
  intentErrors,
  minuteValue,
  parseMoney,
  policyErrors,
  systemPayrollLineKey,
  systemPayrollSourceKey,
  validDate,
  validPeriod,
} from '../src/blocks/hr/payroll-settlement/validation';
import {
  readRecovery,
  recoveryTtlMs,
  writeRecovery,
} from '../src/blocks/hr/roster/recovery';
import type {
  PayrollSettlementIntent,
  PayrollSettlementPolicyDefinition,
} from '../src/config/hr/payroll-settlement';
import { ApiError, apiPost } from '../src/lib/api-client';

test('invalid unpaid-leave coverage has a specific message in all supported languages', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    const dictionary = JSON.parse(
      readFileSync(`messages/${locale}.json`, 'utf8')
    );
    const message =
      dictionary['hr.payrollSettlement.issue.payroll_unpaid_coverage_invalid'];
    assert.equal(typeof message, 'string', locale);
    assert.ok(message.length > 10, locale);
    assert.notEqual(
      message,
      dictionary['hr.payrollSettlement.sourceUnavailable'],
      locale
    );
  }
});

test('disabled payroll reimbursement has an explicit message in every supported language', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    const dictionary = JSON.parse(
      readFileSync(`messages/${locale}.json`, 'utf8')
    );
    const message =
      dictionary['hr.payrollSettlement.issue.payroll_claim_disabled'];
    assert.equal(typeof message, 'string', locale);
    assert.ok(message.length > 10, locale);
    assert.notEqual(
      message,
      dictionary['hr.payrollSettlement.sourceUnavailable'],
      locale
    );
  }
});

const rate = {
  currency: 'SGD' as const,
  minorUnits: 1250,
  per: { numerator: 1, denominator: 1 },
  rounding: 'half_up' as const,
};
const policy = (): PayrollSettlementPolicyDefinition => ({
  name: 'Synthetic reviewed rate',
  effectiveFrom: '2027-01-01',
  effectiveUntil: null,
  applicabilityNote: 'Explicit test configuration',
  currency: 'SGD',
  timeBasis: 'canonical',
  actualDateAllocation: 'earliest_first',
  base: {
    kind: 'monthly_salary',
    amountCents: 300000,
    proration: 'calendar_days',
    eligibleDays: 'confirmed_employment',
    rounding: 'half_up',
  },
  premiumRates: [{ bucket: 'canonical_overtime', unit: 'hour', rate }],
  deductions: {
    kind: 'explicit_coverage',
    unpaidLeave: { enabled: true, rate },
    absence: { enabled: false, rate: null },
    normalAdjustment: { kind: 'ignore_for_monthly_salary' },
    unit: 'hour',
    overlapPriority: 'unpaid_leave_first',
  },
  allowances: { basis: 'confirmed_statements', rounding: 'half_up' },
});
const intent = (): PayrollSettlementIntent => ({
  personId: 'p',
  period: '2027-01',
  timeSelection: 'all_approved_in_period',
  quantityStatementIds: [],
  absenceDays: [],
  manualLines: [],
  employeeNote: '',
  managementNote: '',
});
test('system payroll labels localize calculated categories without replacing custom or legacy labels', () => {
  assert.equal(
    systemPayrollSourceKey({
      kind: 'leave',
      label: 'unpaid_leave',
      key: 'leave:x',
    }),
    'unpaid_leave'
  );
  assert.equal(
    systemPayrollSourceKey({
      kind: 'manual_coverage',
      label: 'absence',
      key: 'absence:2026-10-05',
    }),
    'absence'
  );
  assert.equal(
    systemPayrollSourceKey({
      kind: 'quantity_statement',
      label: 'absence',
      key: 'quantity:x',
    }),
    null
  );
  assert.equal(
    systemPayrollSourceKey({
      kind: 'manual_coverage',
      label: 'Monthly salary',
      key: 'manual:x',
    }),
    null
  );
  assert.equal(
    systemPayrollSourceKey({
      kind: 'manual_coverage',
      label: 'absence',
      key: 'manual:absence',
    }),
    null
  );
  assert.equal(
    systemPayrollSourceKey({
      kind: 'manual_coverage',
      label: 'absence',
      key: 'absence:2026-10-05:2026-10-05:1020:1080',
    }),
    'absence'
  );
  assert.equal(
    systemPayrollLineKey({
      kind: 'calculated',
      category: 'monthly_salary',
      label: 'Monthly salary',
    }),
    'monthly_salary'
  );
  assert.equal(
    systemPayrollLineKey({
      kind: 'calculated',
      category: 'premium_time',
      label: 'late_ot',
    }),
    'late_ot'
  );
  assert.equal(
    systemPayrollLineKey({
      kind: 'calculated',
      category: 'premium_time',
      label: 'future_unknown_bucket',
    }),
    null
  );
  for (const category of ['allowance', 'bonus', 'other_deduction'] as const)
    assert.equal(
      systemPayrollLineKey({
        kind: 'calculated',
        category,
        label: 'Monthly salary',
      }),
      null
    );
  assert.equal(
    systemPayrollLineKey({
      kind: 'legacy_manual',
      category: 'legacy_manual',
      label: 'late_ot',
    }),
    null
  );
});
test('payroll amount input parses cents without binary rounding and rejects silent coercion or limits', () => {
  for (const [s, n] of [
    ['0', 0],
    ['0.01', 1],
    ['123.45', 12345],
    ['1000000.00', 100000000],
  ] as const) {
    assert.equal(parseMoney(s), n);
    assert.equal(parseMoney(decimalMoney(n)), n);
  }
  for (const s of [
    '',
    '-1',
    '1e3',
    '0.001',
    '1000000.01',
    '1,000',
    ' 1',
    '01',
    'Infinity',
    'NaN',
  ])
    assert.equal(parseMoney(s), null, s);
});
test('payroll dates and midnight are explicit and do not normalize invalid calendar input', () => {
  assert.equal(validDate('2028-02-29'), true);
  for (const d of ['2027-02-29', '2027-02-31', '1999-01-01', '2200-01-01'])
    assert.equal(validDate(d), false);
  assert.equal(validPeriod('2027-12'), true);
  assert.equal(validPeriod('2027-13'), false);
  assert.equal(minuteValue('24:00'), 1440);
  assert.equal(minuteValue('24:01'), null);
  assert.equal(minuteValue('09:30'), 570);
});
test('policy mode compatibility prevents duplicate absence/adjustment or canonical/detailed premiums', () => {
  assert.deepEqual(policyErrors(policy()), []);
  const p = policy();
  p.base = { kind: 'normal_time', unit: 'hour', rate };
  assert.ok(policyErrors(p).length);
  p.deductions = { kind: 'not_applicable_to_normal_time' };
  assert.deepEqual(policyErrors(p), []);
  p.premiumRates.push({ bucket: 'early_ot', unit: 'hour', rate });
  assert.ok(policyErrors(p).length);
  const a = policy();
  a.timeBasis = 'confirmed_adjusted';
  a.premiumRates = [];
  if (a.deductions.kind !== 'explicit_coverage') throw Error();
  a.deductions.normalAdjustment = { kind: 'deduct_with_rate', rate };
  a.deductions.absence = { enabled: true, rate };
  assert.ok(policyErrors(a).length);
  a.deductions.absence = { enabled: false, rate: null };
  assert.deepEqual(policyErrors(a), []);
});
test('intent validation keeps manual/absence explanations and month ranges explicit', () => {
  assert.deepEqual(intentErrors(intent()), []);
  const i = intent();
  i.absenceDays = [
    {
      date: '2027-02-01',
      intervals: [{ startMinute: 0, endMinute: 1440 }],
      employeeExplanation: 'reason',
      managementReason: 'reviewed',
    },
  ];
  assert.ok(intentErrors(i).includes('invalidAbsence'));
  i.absenceDays[0].date = '2027-01-31';
  assert.deepEqual(intentErrors(i), []);
  i.absenceDays[0].intervals[0].endMinute = 0;
  assert.ok(intentErrors(i).length);
  i.absenceDays = [];
  i.quantityStatementIds = ['same', 'same'];
  assert.ok(intentErrors(i).includes('invalidSelection'));
});
test('payroll journal freezes source and intent fingerprints and separates minimal finance command replay', () => {
  const input = {
    intent: intent(),
    expectedSourceFingerprint: 'seen-source',
    expectedIntentFingerprint: 'seen-intent',
  };
  const p = snapshotPayrollPending(
    'c',
    'draft.create',
    input,
    'original-request-key'
  );
  input.intent.period = '2028-03';
  input.expectedSourceFingerprint = 'later';
  assert.equal((p.data.intent as PayrollSettlementIntent).period, '2027-01');
  assert.equal(p.data.expectedSourceFingerprint, 'seen-source');
  assert.equal(validPayrollPending(p, 'other'), false);
  for (const action of [
    'preview',
    'policy.test',
    '/api/admin',
    'company.create',
  ])
    assert.equal(validPayrollPending({ ...p, action }, 'c'), false);
  assert.throws(() =>
    snapshotPayrollPending(
      'c',
      'payment.create',
      { amountCents: 1 },
      'fixed-original-key'
    )
  );
  const legacy = snapshotPayrollPending(
    'c',
    'payment.create',
    { amountCents: 1, payrollId: 'pay' },
    'fixed-original-key',
    'pay'
  );
  assert.equal(legacyFinanceAction(legacy.action), true);
  assert.deepEqual(payrollResponseForRequest({ id: 'payment' }, legacy), {
    id: 'payment',
    payrollId: 'pay',
  });
  assert.throws(() => payrollResponseForRequest({}, legacy));
});
test('minimal mutation receipts validate type and original action without restoring hidden amounts', () => {
  const result = {
    entity: 'publication',
    id: 'pub',
    version: 2,
    payrollId: 'pay',
    reopenedPayrollId: null,
  };
  assert.equal(payrollResult(result, 'publication.publish'), true);
  assert.equal(payrollResult(result, 'approve'), false);
  assert.equal(payrollResult({ id: 'x' }, 'draft.create'), false);
  assert.equal(
    payrollResult({ ...result, version: 0 }, 'publication.publish'),
    false
  );
  const ack = snapshotPayrollPending(
    'c',
    'acknowledge',
    { publicationId: 'pub', publicationVersion: 4, acknowledgedRead: true },
    'fixed-original-key'
  );
  assert.equal(ack.data.publicationVersion, 4);
  assert.equal(Object.hasOwn(ack.data, 'version'), false);
});
test('unknown writes retain exact input across recovery rejection while initial validated rejections are definitive', async () => {
  const old = globalThis.fetch;
  try {
    for (const status of [200, 403, 409, 503]) {
      globalThis.fetch = async () => new Response('{"code":', { status });
      await assert.rejects(apiPost('/api/hr/payroll-settlement', {}), (e) => {
        assert.ok(e instanceof ApiError);
        assert.equal(e.responseValidated, false);
        assert.equal(payrollRejectionIsCertain(e, 'initial'), false);
        assert.equal(payrollRejectionIsCertain(e, 'recovery'), false);
        return true;
      });
    }
    for (const status of [400, 401, 403, 404, 409, 413, 422, 429]) {
      const e = new ApiError(
        -1,
        'rejected now',
        undefined,
        status,
        undefined,
        true
      );
      assert.equal(payrollRejectionIsCertain(e, 'initial'), true);
      assert.equal(payrollRejectionIsCertain(e, 'recovery'), false);
    }
  } finally {
    globalThis.fetch = old;
  }
});
test('payroll recovery envelope is origin user company isolated with bounded lifetime', () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window'),
    oldStore = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { origin: 'https://example.invalid' } },
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  });
  try {
    const p = snapshotPayrollPending(
      'c',
      'draft.create',
      { intent: intent() },
      'fixed-original-key'
    );
    writeRecovery('slot', 'u', 'c', p);
    assert.deepEqual(readRecovery('slot', 'u', 'c').request, p);
    assert.equal(readRecovery('slot', 'other', 'c').request, null);
    writeRecovery('slot', 'u', 'c', p);
    assert.equal(readRecovery('slot', 'u', 'other').request, null);
    writeRecovery('slot', 'u', 'c', p);
    const row = JSON.parse(store.get('slot')!);
    row.createdAt = Date.now() - recoveryTtlMs - 1;
    store.set('slot', JSON.stringify(row));
    assert.equal(readRecovery('slot', 'u', 'c').request, null);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (oldStore) Object.defineProperty(globalThis, 'sessionStorage', oldStore);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});
test('payroll public state meanings have bilingual labels without conflating void, published and acknowledgement', () => {
  for (const locale of ['en', 'zh']) {
    const messages = JSON.parse(
      readFileSync(
        new URL(`../messages/${locale}.json`, import.meta.url),
        'utf8'
      )
    );
    for (const k of [
      'title',
      'legacyHelp',
      'voidHistory',
      'stateSeparation',
      'readOnlyAcknowledgement',
      'unknownRequest',
      'receiptMissing',
      'actionHelp.voidAndReopen',
    ])
      assert.ok(typeof messages['hr.payrollSettlement.' + k] === 'string');
    assert.notEqual(
      messages['hr.payrollSettlement.void'],
      messages['hr.payrollSettlement.withdrawn']
    );
  }
});

test('roster unpaid preset remains optional, explicitly limited and translated', async () => {
  const { parsePayrollPolicy } =
    await import('../src/modules/hr/payroll-settlement/policy-validation');
  const old = policy();
  assert.equal(parsePayrollPolicy(old).rosterUnpaid, undefined);
  assert.deepEqual(policyErrors(old), []);
  const configured = {
    ...old,
    rosterUnpaid: {
      attribution: 'business_date' as const,
      rateDate: 'business_date' as const,
      roundingScope: 'per_request_business_date' as const,
    },
  };
  assert.ok(policyErrors(configured).includes('invalidPolicy'));
  assert.throws(() => parsePayrollPolicy(configured));
  if (configured.deductions.kind !== 'explicit_coverage')
    throw new Error('fixture');
  configured.deductions = { ...configured.deductions, unit: 'minute' };
  assert.deepEqual(policyErrors(configured), []);
  assert.deepEqual(
    parsePayrollPolicy(configured).rosterUnpaid,
    configured.rosterUnpaid
  );
  assert.throws(() =>
    parsePayrollPolicy({
      ...configured,
      rosterUnpaid: { ...configured.rosterUnpaid, rateDate: 'actual_date' },
    })
  );
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    const dictionary = JSON.parse(
      readFileSync(`messages/${locale}.json`, 'utf8')
    );
    for (const key of [
      'hr.payrollSettlement.rosterUnpaidPreset',
      'hr.payrollSettlement.rosterUnpaidPresetHelp',
    ])
      assert.ok(
        typeof dictionary[key] === 'string' && dictionary[key].length > 2,
        `${locale}: ${key}`
      );
  }
});
