import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { RevocationBody } from '../src/blocks/hr/leave-entitlements/revocations';
import { EntitlementOperations } from '../src/blocks/hr/leave-entitlements/use-entitlements';
import type { LeaveRevocation } from '../src/config/hr/leave-entitlements';

const base: LeaveRevocation = {
  id: 'r',
  requestId: 'l',
  personId: 'p',
  personName: 'Synthetic',
  version: 1,
  status: 'approved',
  requestedBy: 'u',
  requestedAt: 1,
  reason: 'Synthetic',
  reviewedAt: 2,
  reviewReason: null,
  leaveStartOn: '2030-09-10',
  leaveEndOn: '2030-09-10',
  coverageMinutes: 480,
  refund: null,
  refundDestination: 'none',
  expiredRefundTicks: null,
  canReview: false,
  canCancel: false,
  blockers: [],
};
function render(row: LeaveRevocation) {
  const ctx = { userId: 'u', companyId: 'c' };
  const child = createElement(RevocationBody, { row, ctx });
  const operations = createElement(EntitlementOperations, {
    ctx,
    canWrite: true,
    accessLost: false,
    onRecovered: () => {},
    children: child,
  });
  return renderToStaticMarkup(
    createElement(QueryClientProvider, {
      client: new QueryClient(),
      children: operations,
    })
  );
}
test('unlimited revocation does not render quota refund fields while ordinary policy still does', () => {
  const unlimited = render({ ...base, quotaMode: 'unlimited' });
  assert.doesNotMatch(unlimited, /refund/i);
  const limited = render({
    ...base,
    refund: { unit: 'minute', ticksPerUnit: 1, ticks: 480 },
    refundDestination: 'legacy_balance',
  });
  assert.match(limited, /refund/i);
});
