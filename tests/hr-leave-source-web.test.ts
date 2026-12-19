import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { LeaveSourceAdjustments } from '../src/blocks/hr/payroll-adjustments/leave-source';
import { AdjustmentOperations } from '../src/blocks/hr/payroll-adjustments/use-adjustments';

test('leave source screen renders the restricted workflow and actual-payment safety text', () => {
  const ctx = { userId: 'synthetic-user', companyId: 'synthetic-company' };
  const screen = createElement(LeaveSourceAdjustments, { ctx, selectedId: '' });
  const operations = createElement(AdjustmentOperations, {
    ctx,
    canWrite: true,
    accessLost: false,
    onRecovered: () => {},
    children: screen,
  });
  const html = renderToStaticMarkup(
    createElement(QueryClientProvider, {
      client: new QueryClient(),
      children: operations,
    })
  );
  assert.match(html, /Late leave payroll correction/i);
  assert.match(html, /fully paid/i);
  assert.match(html, /Leave request ID/i);
  assert.doesNotMatch(html, /hr\.payrollAdjustments\.leaveSource/);
});
