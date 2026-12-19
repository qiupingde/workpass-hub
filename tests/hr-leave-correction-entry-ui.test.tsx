import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  RequestCard,
  type LeaveRow,
} from '../src/blocks/hr/leave-workspace/request-card';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('leave reviewers retain the request ID but only eligible finance users see the correction link', () => {
  const row = {
    id: 'synthetic-request',
    personId: 'employee',
    personName: 'Synthetic',
    leaveType: 'unpaid',
    startOn: '2030-09-10',
    endOn: '2030-09-10',
    reason: 'Synthetic',
    status: 'pending',
    version: 1,
    managed: true,
    canCancel: false,
    canReview: true,
  } as LeaveRow;
  const previous = getLocale;
  try {
    overwriteGetLocale(() => 'en');
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    const render = (
      canPreparePayrollCorrection: boolean | undefined,
      isOwner = false
    ) =>
      renderToStaticMarkup(
        <RouterContextProvider router={router}>
          <RequestCard
            row={row}
            companyId="synthetic-company"
            busy={false}
            submit={() => {}}
            isOwner={isOwner}
            canPreparePayrollCorrection={canPreparePayrollCorrection}
          />
        </RouterContextProvider>
      );
    const ordinary = render(false);
    assert.match(ordinary, /synthetic-request/);
    assert.doesNotMatch(ordinary, /hr-payroll-adjustments/);
    assert.doesNotMatch(render(undefined), /hr-payroll-adjustments/);
    assert.match(render(true), /hr-payroll-adjustments/);
    assert.doesNotMatch(render(true, true), /hr-payroll-adjustments/);
  } finally {
    overwriteGetLocale(previous);
  }
});
