import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { PayrollActions } from '../src/blocks/hr/payroll-settlement/actions';
import { pt } from '../src/blocks/hr/payroll-settlement/common';
import { PayrollOperations } from '../src/blocks/hr/payroll-settlement/use-payroll';
import type { PayrollWindowsDetail } from '../src/config/hr/payroll-windows';
import { tDynamic } from '../src/core/i18n/dynamic';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

// Render the production action panel with its real context. No mutation or API
// request is triggered by this server render; the financial service is unchanged.
function renderActions(
  kind: PayrollWindowsDetail['period']['kind'],
  codes: string[],
  allowed = false
) {
  const client = new QueryClient();
  const value = {
    id: 'synthetic-ui-payroll',
    version: 1,
    period: { kind },
    status: 'approved',
    publication: null,
    voidBlockerCodes: codes,
    canVoid: allowed,
    canVoidAndReopen: allowed,
    canRefresh: false,
    canApprove: false,
    canPublish: false,
  } as PayrollWindowsDetail;
  try {
    return renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client },
        createElement(PayrollOperations, {
          ctx: { userId: 'synthetic-user', companyId: 'synthetic-company' },
          canWrite: true,
          accessLost: false,
          onRecovered: () => {},
          children: createElement(PayrollActions, {
            value,
            onRefresh: () => {},
          }),
        })
      )
    );
  } finally {
    client.clear();
  }
}

test('adjustment payable keeps read/payment separation without irrelevant original-payroll void warning or controls', () => {
  const html = renderActions('adjustment_payable', [
    'payroll_adjustment_adopted',
  ]);
  assert.ok(html.includes(pt('stateSeparation')));
  assert.ok(!html.includes(pt('issue.payroll_adjustment_adopted')));
  assert.ok(!html.includes(pt('sourceUnavailable')));
  assert.ok(!html.includes('<button'));
});

test('blocked original payroll still explains adopted adjustments and successor allocation without granting void controls', () => {
  const codes = [
    'payroll_adjustment_adopted',
    'payroll_window_successor_allocation',
  ];
  const html = renderActions('regular_window', codes);
  for (const code of codes) assert.ok(html.includes(pt('issue.' + code)));
  assert.ok(!html.includes(pt('sourceUnavailable')));
  assert.ok(!html.includes('<button'));
});

test('a server-authorized ordinary payroll still exposes both void actions', () => {
  const html = renderActions('regular_window', [], true);
  assert.ok(html.includes(pt('voidAction')));
  assert.ok(html.includes(pt('voidAndReopen')));
  assert.equal((html.match(/<button/g) ?? []).length, 2);
});

// These values come from actual HR audit writers, including core save events
// and operationAuditScope's action-to-entity mapping. Exercise compiled labels,
// not source-code structure, so new modules cannot silently render raw keys.
const auditedEntities = [
  'company',
  'tag',
  'member',
  'face_profile',
  'face_session',
  'clock',
  'bankExport',
  'bankExportArtifact',
  'person',
  'application',
  'task',
  'assignment',
  'employment',
  'record',
  'site',
  'leave',
  'leaveManagement',
  'holidayObservance',
  'attendance',
  'attendance_fence',
  'onboarding',
  'document',
  'leaveEntitlement',
  'time_batch',
  'scheduling',
  'timesheet',
  'workLimit',
  'roster',
  'workQuantity',
  'roster_planning',
  'payroll_adjustment',
  'payroll',
  'allocation',
  'advance',
  'payment',
] as const;

test('all emitted HR audit entities and adopted-payroll reason resolve in both compiled locales', () => {
  const oldLocale = getLocale;
  try {
    for (const locale of ['en', 'zh'] as const) {
      overwriteGetLocale(() => locale);
      for (const entity of auditedEntities) {
        const label = tDynamic('hr.source.' + entity);
        assert.ok(label.trim().length > 0, `${locale}: ${entity} is empty`);
        assert.ok(
          !label.startsWith('hr.'),
          `${locale}: ${entity} is unresolved`
        );
      }
      assert.ok(!pt('issue.payroll_adjustment_adopted').startsWith('hr.'));
      assert.notEqual(
        pt('issue.payroll_adjustment_adopted'),
        pt('sourceUnavailable')
      );
    }
  } finally {
    overwriteGetLocale(oldLocale);
  }
});
