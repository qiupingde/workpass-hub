import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { bankTextMax } from '../src/blocks/hr/bank-export-workspace/limits';
import { currentHolidayMonth } from '../src/blocks/hr/holiday-observances/validation';
import { QueryBody as RosterQueryBody } from '../src/blocks/hr/roster/common';
import { QueryBody as BatchQueryBody } from '../src/blocks/hr/time-batches/common';
import { dateTime } from '../src/blocks/hr/work-limits/common';
import {
  exampleDateTaken,
  nextExampleDate,
} from '../src/blocks/hr/work-quantities/editor-model';

// The device of an HR user travelling abroad: the browser zone is not Singapore.
process.env.TZ = 'UTC';

const query = (state: Partial<UseQueryResult<{ ok: true }, Error>>) =>
  ({
    isPending: false,
    isFetching: false,
    error: null,
    data: undefined,
    refetch: async () => ({}),
    ...state,
  }) as unknown as UseQueryResult<{ ok: true }, Error>;

for (const [name, QueryBody] of [
  ['roster', RosterQueryBody],
  ['time-batches', BatchQueryBody],
] as const) {
  const render = (q: UseQueryResult<{ ok: true }, Error>) =>
    renderToStaticMarkup(
      createElement(QueryBody<{ ok: true }>, {
        query: q,
        children: () => createElement('form', { id: 'draft' }, 'draft'),
      })
    );
  test(`${name} QueryBody keeps the subtree (errors, drafts, paging) mounted during a background refetch`, () => {
    const refetching = render(
      query({ isFetching: true, data: { ok: true }, status: 'success' })
    );
    assert.match(refetching, /id="draft"/);
    assert.doesNotMatch(refetching, /role="status"/);
    assert.match(
      render(query({ isPending: true, isFetching: true })),
      /role="status"/
    );
    assert.match(render(query({ isFetching: true })), /role="status"/);
  });
}

test('allowance example days never share a date, so date-linked rich days and sessions stay with their own day', () => {
  const period = { startOn: '2026-10-01', endOn: '2026-10-03' };
  assert.equal(nextExampleDate(period, []), '2026-10-01');
  assert.equal(nextExampleDate(period, [{ date: '2026-10-01' }]), '2026-10-02');
  assert.equal(
    nextExampleDate(period, [
      { date: '2026-10-01' },
      { date: '2026-10-02' },
      { date: '2026-10-03' },
    ]),
    null
  );
  assert.equal(nextExampleDate({ startOn: '', endOn: '' }, []), null);
  const days = [{ date: '2026-10-01' }, { date: '2026-10-02' }];
  assert.equal(exampleDateTaken(days, 1, '2026-10-01'), true);
  assert.equal(exampleDateTaken(days, 1, '2026-10-02'), false);
  assert.equal(exampleDateTaken(days, 1, '2026-10-03'), false);
});

test('holiday default month follows Singapore, not UTC, in the first hours of a month', () => {
  // 1 Nov 2026 02:00 SGT is still 31 Oct in UTC.
  const now = new Date('2026-10-31T18:00:00Z');
  assert.equal(currentHolidayMonth(undefined, now), '2026-11');
  assert.equal(currentHolidayMonth('Asia/Singapore', now), '2026-11');
  assert.equal(currentHolidayMonth('UTC', now), '2026-10');
  assert.equal(currentHolidayMonth('Not/AZone', now), '2026-11');
});

test('work-limit timestamps are shown in the policy time zone next to its label, not the device zone', () => {
  // 2026-10-29 01:30 SGT = 2026-10-28 17:30 UTC.
  const at = Date.UTC(2026, 9, 28, 17, 30);
  const shown = dateTime(at, 'Asia/Singapore', 'en-GB');
  assert.match(shown, /29\/10\/2026/);
  assert.match(shown, /01:30/);
  assert.equal(dateTime(at, undefined, 'en-GB'), shown);
  assert.equal(dateTime(at, 'Not/AZone', 'en-GB'), shown);
  assert.equal(dateTime(null), '—');
});

test('bank-export client text limits do not exceed the 200-character server limit', () => {
  const read = (p: string) =>
    readFileSync(new URL('../' + p, import.meta.url), 'utf8');
  const service = read('src/modules/hr/bank-export/service.ts');
  assert.match(
    service,
    new RegExp(
      `const text = z\\.string\\(\\)\\.trim\\(\\)\\.max\\(${bankTextMax}\\);`
    )
  );
  const reopen = read('src/modules/hr/bank-export/reconciliation.ts');
  assert.match(
    reopen,
    new RegExp(
      `reason: z\\.string\\(\\)\\.trim\\(\\)\\.min\\(1\\)\\.max\\(${bankTextMax}\\)`
    )
  );
  assert.match(
    reopen,
    new RegExp(
      `evidenceReference: z\\.string\\(\\)\\.trim\\(\\)\\.min\\(1\\)\\.max\\(${bankTextMax}\\)`
    )
  );
  const actions = read('src/blocks/hr/bank-export-workspace/batch-actions.tsx');
  for (const m of actions.matchAll(/\.max\(([^)]+)\)|maxLength=\{([^}]+)\}/g))
    assert.equal(m[1] ?? m[2], 'bankTextMax', m[0]);
  const profile = read('src/blocks/hr/bank-export-workspace/profile-form.tsx');
  assert.match(
    profile,
    /confirmationReference: z\s*\.string\(\)\s*\.trim\(\)\s*\.min\(1, required\)\s*\.max\(bankTextMax\)/
  );
});
