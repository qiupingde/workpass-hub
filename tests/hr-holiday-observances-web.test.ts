import assert from 'node:assert/strict';
import test from 'node:test';

import { confirmedManagedLeaveFields } from '../src/blocks/hr/holiday-observances/leave-preview';
import {
  holidayRejectionIsCertain,
  holidayResult,
  snapshotHolidayPending,
  validHolidayPending,
} from '../src/blocks/hr/holiday-observances/recovery';
import {
  calendarComponentFields,
  holidayImpactHref,
  holidayScheduleParams,
  impactParams,
  monthRange,
  validHolidayDate,
} from '../src/blocks/hr/holiday-observances/validation';
import { snapshotEntitlementPending } from '../src/blocks/hr/leave-entitlements/recovery';
import {
  readRecovery,
  recoveryTtlMs,
  writeRecovery,
} from '../src/blocks/hr/roster/recovery';
import type { LeavePreview } from '../src/config/hr/leave-management';
import { ApiError, apiPost } from '../src/lib/api-client';

test('holiday dates reject normalization and month ranges include leap days without local timezone rollover', () => {
  for (const d of [
    '2026-02-31',
    '2025-02-29',
    '1999-12-31',
    '2200-01-01',
    '2026-2-01',
    '2026-01-00',
  ])
    assert.equal(validHolidayDate(d), false, d);
  assert.equal(validHolidayDate('2024-02-29'), true);
  assert.deepEqual(monthRange('2024-02'), {
    from: '2024-02-01',
    to: '2024-02-29',
  });
  assert.deepEqual(monthRange('2026-12'), {
    from: '2026-12-01',
    to: '2026-12-31',
  });
  assert.equal(monthRange('2026-13'), null);
});
test('calendar omission preserves the component while explicit null clears it and a selected key stays exact', () => {
  assert.deepEqual(calendarComponentFields(undefined), {});
  assert.equal(
    Object.hasOwn(calendarComponentFields(undefined), 'observanceComponentKey'),
    false
  );
  assert.deepEqual(calendarComponentFields(null), {
    observanceComponentKey: null,
  });
  assert.deepEqual(calendarComponentFields('explicit-ph-component'), {
    observanceComponentKey: 'explicit-ph-component',
  });
});
test('impact pages retain the exact preview context and source fingerprint for confirm and cancel', () => {
  assert.deepEqual(
    impactParams(
      {
        mode: 'confirm',
        personId: 'p',
        occurrenceId: 'o',
        observedOn: '2026-11-02',
        replacesId: 'old',
        replacesVersion: 3,
      },
      'frozen',
      2,
      'leave'
    ),
    {
      mode: 'confirm',
      personId: 'p',
      occurrenceId: 'o',
      observedOn: '2026-11-02',
      replacesId: 'old',
      replacesVersion: '3',
      sourceFingerprint: 'frozen',
      page: '2',
      pageSize: '20',
      recordType: 'leave',
    }
  );
  assert.deepEqual(
    impactParams(
      { mode: 'cancel', id: 'confirmed', version: 4 },
      'cancel-frozen',
      3
    ),
    {
      mode: 'cancel',
      id: 'confirmed',
      version: '4',
      sourceFingerprint: 'cancel-frozen',
      page: '3',
      pageSize: '20',
    }
  );
});
test('safe source navigation requires explicit readable exact routes and never invents payroll or roster record types', () => {
  const base = {
    id: 'source',
    version: 2,
    personId: 'person',
    businessDate: '2026-11-02',
    canOpenRecord: true,
    recordType: 'assignment' as const,
  };
  assert.deepEqual(holidayScheduleParams(base), {
    view: 'source',
    id: 'source',
    personId: 'person',
    businessDate: '2026-11-02',
    recordType: 'assignment',
  });
  assert.equal(
    holidayScheduleParams({ ...base, recordType: 'plan_item' })?.recordType,
    'plan_item'
  );
  assert.equal(holidayScheduleParams({ ...base, canOpenRecord: false }), null);
  assert.equal(
    holidayScheduleParams({ ...base, businessDate: '2026-02-31' }),
    null
  );
  assert.equal(
    holidayScheduleParams({ ...base, recordType: 'plan' as never }),
    null
  );
  assert.equal(
    holidayImpactHref('c', {
      recordType: 'payroll',
      id: 'x',
      canOpenRecord: true,
      code: '',
    }),
    null
  );
  assert.equal(
    holidayImpactHref('c', {
      recordType: 'entitlement_lot',
      id: 'x',
      canOpenRecord: false,
      code: '',
    }),
    null
  );
  assert.equal(
    holidayImpactHref('c', {
      recordType: 'quantity_statement',
      id: 'exact',
      canOpenRecord: true,
      code: '',
    }),
    '/hr-work-quantities?companyId=c&statementId=exact'
  );
});
test('managed legacy and dimensional leave both bind the seen generic preview and immutable original recovery payload', () => {
  const preview = {
    managed: true,
    canSubmit: true,
    previewFingerprint: 'seen-day-types',
  } as LeavePreview;
  assert.deepEqual(confirmedManagedLeaveFields(preview), {
    previewFingerprint: 'seen-day-types',
  });
  assert.deepEqual(
    confirmedManagedLeaveFields({
      ...preview,
      yearBreakdown: [{ year: 2030, chargeMinutes: 60, availableMinutes: 120 }],
    }),
    {
      previewFingerprint: 'seen-day-types',
      yearBreakdownFormat: 'v1',
    }
  );
  for (const invalid of [
    { ...preview, previewFingerprint: undefined },
    { ...preview, canSubmit: false },
    { ...preview, managed: false },
  ])
    assert.throws(() => confirmedManagedLeaveFields(invalid));
  const data = {
    ...confirmedManagedLeaveFields(preview),
    startOn: '2026-11-02',
    reason: 'reviewed',
    fundingFingerprint: 'separate-funds',
  };
  const pending = snapshotEntitlementPending(
    'c',
    'leave.submit',
    data,
    'fixed-original-key'
  );
  data.previewFingerprint = 'new-preview';
  data.fundingFingerprint = 'new-funds';
  assert.equal(pending.data.previewFingerprint, 'seen-day-types');
  assert.equal(pending.data.fundingFingerprint, 'separate-funds');
  assert.equal(pending.data.idempotencyKey, 'fixed-original-key');
  const crossYear = snapshotEntitlementPending(
    'c',
    'leave.submit',
    {
      ...confirmedManagedLeaveFields({
        ...preview,
        yearBreakdown: [
          { year: 2030, chargeMinutes: 60, availableMinutes: 120 },
        ],
      }),
      reason: 'reviewed',
    },
    'cross-year-key'
  );
  assert.equal(crossYear.data.yearBreakdownFormat, 'v1');
  const old = snapshotEntitlementPending(
    'c',
    'leave.submit',
    { reason: 'pre-upgrade' },
    'old-fixed-key'
  );
  assert.equal(Object.hasOwn(old.data, 'previewFingerprint'), false); // No backfill into an already unknown old command.
  assert.equal(Object.hasOwn(old.data, 'yearBreakdownFormat'), false);
});
test('holiday pending writes snapshot original payload and reject other companies, oversized input and non-write commands', () => {
  const input = {
    observedOn: '2026-11-02',
    fingerprint: 'original',
    nested: { reason: 'before' },
  };
  const p = snapshotHolidayPending(
    'company-a',
    'observance.confirm',
    input,
    'original-request-key'
  );
  input.fingerprint = 'changed';
  input.nested.reason = 'after';
  assert.equal(p.data.fingerprint, 'original');
  assert.deepEqual(p.data.nested, { reason: 'before' });
  assert.equal(validHolidayPending(p, 'company-b'), false);
  for (const action of [
    'observance.preview',
    'calendar.save',
    'time.approve',
    '/api/admin',
  ])
    assert.equal(validHolidayPending({ ...p, action }, 'company-a'), false);
  assert.equal(
    validHolidayPending(
      { ...p, data: { ...p.data, reason: 'x'.repeat(20001) } },
      'company-a'
    ),
    false
  );
  assert.equal(holidayResult({ id: 'record' }), false);
  assert.equal(holidayResult({ id: 'record', version: 1 }), true);
  assert.equal(holidayResult({ id: 'record', version: 0 }), false);
});
test('unknown holiday response recovery is origin/user/company bounded and expires without issuing a fresh command', () => {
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
    const p = snapshotHolidayPending(
      'a',
      'observance.save',
      { personId: 'p' },
      'fixed-save-key'
    );
    writeRecovery('slot', 'u', 'a', p);
    assert.deepEqual(readRecovery('slot', 'u', 'a').request, p);
    assert.equal(readRecovery('slot', 'other-user', 'a').request, null);
    writeRecovery('slot', 'u', 'a', p);
    assert.equal(readRecovery('slot', 'u', 'other-company').request, null);
    writeRecovery('slot', 'u', 'a', p);
    const row = JSON.parse(store.get('slot')!);
    row.createdAt = Date.now() - recoveryTtlMs - 1;
    store.set('slot', JSON.stringify(row));
    assert.equal(readRecovery('slot', 'u', 'a').request, null);
  } finally {
    if (oldStore) Object.defineProperty(globalThis, 'sessionStorage', oldStore);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
test('malformed 200/403/409/503 holiday responses and later recovery rejections retain unknown outcomes', async () => {
  const original = globalThis.fetch;
  try {
    for (const status of [200, 403, 409, 503]) {
      globalThis.fetch = async () => new Response('{"code":', { status });
      await assert.rejects(
        apiPost('/api/hr/holiday-observances', {}),
        (e: unknown) => {
          assert.ok(e instanceof ApiError);
          assert.equal(e.responseValidated, false);
          assert.equal(holidayRejectionIsCertain(e, 'initial'), false);
          assert.equal(holidayRejectionIsCertain(e, 'recovery'), false);
          return true;
        }
      );
    }
    for (const status of [400, 401, 403, 404, 409, 413, 422, 429]) {
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ code: -1, message: 'Rejected now' }), {
          status,
        });
      await assert.rejects(
        apiPost('/api/hr/holiday-observances', {}),
        (e: unknown) => {
          assert.equal(holidayRejectionIsCertain(e, 'initial'), true);
          assert.equal(holidayRejectionIsCertain(e, 'recovery'), false);
          return true;
        }
      );
    }
  } finally {
    globalThis.fetch = original;
  }
});
