import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { createFinance } from '../src/blocks/hr/workspace/finance';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('advance approval button requires an affirmative server eligibility hint', () => {
  const original = getLocale;
  try {
    overwriteGetLocale(() => 'zh');
    const ctx: any = {
      w: {
        advances: [
          {
            id: 'advance',
            personId: 'person',
            amountCents: 10000,
            allocatedCents: 0,
            refundedCents: 0,
            occurredOn: '2026-01-01',
            reason: 'Test',
            status: 'draft',
          },
        ],
        payrolls: [],
        allocations: [],
        payments: [],
      },
      applications: [],
      financeStatus: 'all',
      financeMonth: '',
      search: '',
      financeTab: 'advances',
      peopleById: new Map(),
      can: (permission: string) => permission === 'payroll.approve',
      personButton: () => null,
      viewButton: () => null,
      Add: () => null,
    };
    for (const [hint, expected] of [
      [undefined, false],
      [false, false],
      [true, true],
    ] as const) {
      ctx.w.advances[0].canApprove = hint;
      const html = renderToStaticMarkup(createFinance(ctx).renderFinance());
      assert.equal(html.includes('>审核通过</button>'), expected);
    }
  } finally {
    overwriteGetLocale(original);
  }
});
