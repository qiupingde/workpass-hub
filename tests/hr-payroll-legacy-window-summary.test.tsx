import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  calendarMonth,
  calendarRange,
  pt,
} from '../src/blocks/hr/payroll-settlement/common';
import { PayrollCurrentPayment } from '../src/blocks/hr/payroll-settlement/current-payment';
import { PayrollDetailHeading } from '../src/blocks/hr/payroll-settlement/detail-heading';
import { importText } from '../src/blocks/hr/payroll-settlement/import-copy';
import { WindowSummary } from '../src/blocks/hr/payroll-settlement/window-fields';
import type { PayrollWindowPeriod } from '../src/config/hr/payroll-windows';
import { supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('legacy payroll shows posting month without claiming verified coverage', () => {
  const original = getLocale;
  const legacy: PayrollWindowPeriod = {
    kind: 'legacy_month',
    windowId: null,
    startOn: '2029-11-01',
    endOn: '2029-11-30',
    postingMonth: '2029-11',
    scheduledPayOn: null,
    naturalMonths: ['2029-11'],
    timezone: 'Asia/Singapore',
    fixedAllowancePosting: null,
  };
  try {
    for (const locale of supportedLocales) {
      overwriteGetLocale(() => locale);
      for (const compact of [false, true]) {
        const html = renderToStaticMarkup(
          <WindowSummary value={legacy} compact={compact} />
        );
        assert.ok(html.includes(importText('legacyCoverageUnknown')), locale);
        assert.ok(html.includes(pt('postingMonth')), locale);
        assert.equal(
          html.split(calendarMonth('2029-11')).length - 1,
          1,
          locale
        );
        assert.ok(!html.includes(pt('naturalMonths')), locale);
      }
      const detail = {
        personName: 'Synthetic employee',
        period: legacy,
        status: 'approved',
        publicationStatus: 'legacy_visible',
        currentPayment: {
          status: 'unavailable',
          paidCents: null,
          outstandingCents: null,
        },
        totals: { netCents: 10000 },
      } as any;
      const heading = renderToStaticMarkup(
        <PayrollDetailHeading value={detail} />
      );
      const managementHeading = renderToStaticMarkup(
        <PayrollDetailHeading
          value={{
            ...detail,
            projection: 'management',
            personId: 'synthetic-person-id',
            personCode: 'QA001',
          }}
        />
      );
      assert.ok(managementHeading.includes('synthetic-person-id'), locale);
      assert.ok(managementHeading.includes('QA001'), locale);
      const employeeHeading = renderToStaticMarkup(
        <PayrollDetailHeading
          value={{
            ...detail,
            projection: 'employee',
            personId: 'synthetic-person-id',
            personCode: 'QA001',
          }}
        />
      );
      assert.ok(!employeeHeading.includes('synthetic-person-id'), locale);
      assert.ok(!employeeHeading.includes('QA001'), locale);
      assert.ok(heading.includes(importText('legacyCoverageUnknown')), locale);
      assert.ok(heading.includes(calendarMonth(legacy.postingMonth)), locale);
      assert.ok(
        !heading.includes(calendarRange(legacy.startOn, legacy.endOn)),
        locale
      );
      const legacyPayment = renderToStaticMarkup(
        <PayrollCurrentPayment value={detail.currentPayment} legacy />
      );
      assert.ok(legacyPayment.includes(pt('legacyPaymentHelp')), locale);
      assert.ok(!legacyPayment.includes(pt('paymentHelp')), locale);
      const regular = renderToStaticMarkup(
        <WindowSummary
          value={{
            ...legacy,
            kind: 'regular_window',
            startOn: '2029-11-03',
            endOn: '2029-11-15',
          }}
        />
      );
      assert.ok(!regular.includes(importText('legacyCoverageUnknown')), locale);
      assert.ok(regular.includes(pt('naturalMonths')), locale);
      const regularHeading = renderToStaticMarkup(
        <PayrollDetailHeading
          value={{
            ...detail,
            period: {
              ...legacy,
              kind: 'regular_window',
              startOn: '2029-11-03',
              endOn: '2029-11-15',
            },
          }}
        />
      );
      assert.ok(
        regularHeading.includes(calendarRange('2029-11-03', '2029-11-15')),
        locale
      );
    }
  } finally {
    overwriteGetLocale(original);
  }
});
