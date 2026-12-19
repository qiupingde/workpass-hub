import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { RosterPreviewDetails } from '../src/blocks/hr/leave-workspace/roster-display';
import { rosterDisplay } from '../src/blocks/hr/leave-workspace/roster-display-model';
import { LeaveYearBreakdown } from '../src/blocks/hr/leave-workspace/year-breakdown';

test('year breakdown renders both annual charges and balances', () => {
  const html = renderToStaticMarkup(
    createElement(LeaveYearBreakdown, {
      entries: [
        { year: 2026, chargeMinutes: 90, availableMinutes: 900 },
        { year: 2027, chargeMinutes: 360, availableMinutes: 600 },
      ],
    })
  );
  for (const value of ['2026', '2027', '90', '360', '900', '600'])
    assert.match(html, new RegExp(value));
});

test('roster display renders distinct business and calendar dates with overnight intervals', () => {
  const raw = {
    calculationMode: 'roster',
    policyId: 'p',
    durationMinutes: 180,
    segments: [
      {
        businessDate: '2030-01-07',
        date: '2030-01-07',
        startMinute: 1320,
        endMinute: 1440,
        chargeMinutes: 120,
      },
      {
        businessDate: '2030-01-07',
        date: '2030-01-08',
        startMinute: 0,
        endMinute: 60,
        chargeMinutes: 60,
      },
    ],
  };
  const value = rosterDisplay(
    raw,
    { selectedFormat: 'roster-v2', roster: { read: true } },
    'roster',
    'p'
  );
  assert.ok(value);
  const html = renderToStaticMarkup(
    createElement(RosterPreviewDetails, { value })
  );
  assert.match(html, /22:00–24:00/);
  assert.match(html, /00:00–01:00/);
  assert.equal((html.match(/<li/g) || []).length, 2);
});
