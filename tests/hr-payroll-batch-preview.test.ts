import assert from 'node:assert/strict';
import test from 'node:test';

import {
  runBatchPreviews,
  type BatchPreviewRow,
} from '../src/blocks/hr/payroll-settlement/batch-preview';
import type {
  PayrollWindowInput,
  PayrollWindowsIntent,
  PayrollWindowsPreview,
} from '../src/config/hr/payroll-windows';
import { ApiError } from '../src/lib/api-client';

const window: PayrollWindowInput = {
  kind: 'regular',
  startOn: '2030-03-01',
  endOn: '2030-03-15',
  postingMonth: '2030-03',
  scheduledPayOn: '2030-03-31',
  fixedAllowancePosting: 'month_end',
};
const people = [
  { personId: 'p1', name: 'One' },
  { personId: 'p2', name: 'Two' },
  { personId: 'p3', name: 'Three' },
];
const response = (i: PayrollWindowsIntent) =>
  ({
    representation: 'payroll_windows_v2',
    personId: i.personId,
    period: { ...i.window },
    status: 'ready',
    sourceCurrent: true,
    canCreate: true,
    totals: { currency: 'SGD', netCents: 123 },
    issues: [],
    unapprovedTime: { draft: 1, submitted: 0, rejected: 0, other: 0 },
  }) as unknown as PayrollWindowsPreview;

test('serial previews use fresh empty financial intent and continue after an individual conflict', async () => {
  const seen: PayrollWindowsIntent[] = [],
    rows: BatchPreviewRow[] = [];
  await runBatchPreviews(
    people,
    window,
    async (i) => {
      seen.push(i);
      if (i.personId === 'p2')
        throw new ApiError(-1, 'Conflict', undefined, 409, undefined, true);
      return response(i);
    },
    async () => true,
    new AbortController().signal,
    (r) => rows.push(r)
  );
  assert.deepEqual(
    rows.map((r) => r.state),
    ['checked', 'needs_review', 'checked']
  );
  assert.equal(rows[1].state === 'needs_review' && rows[1].reason, 'Conflict');
  assert.deepEqual(
    seen.map((i) => i.personId),
    ['p1', 'p2', 'p3']
  );
  for (const i of seen) {
    assert.deepEqual(i.manualLines, []);
    assert.deepEqual(i.absenceDays, []);
    assert.deepEqual(i.quantityStatementIds, []);
    assert.equal(i.managementNote, '');
    assert.equal(i.employeeNote, '');
    assert.deepEqual(i.window, window);
  }
});

test('only a bounded validated conflict is shown after access is rechecked', async () => {
  for (const [message, validated, expected] of [
    ['另有重叠工资。', true, '另有重叠工资。'],
    ['x'.repeat(501), true, undefined],
    ['Untrusted body', false, undefined],
  ] as const) {
    const rows: BatchPreviewRow[] = [];
    let checks = 0;
    await runBatchPreviews(
      [people[0]],
      window,
      async () => {
        throw new ApiError(-1, message, undefined, 409, undefined, validated);
      },
      async () => {
        checks++;
        return true;
      },
      new AbortController().signal,
      (row) => rows.push(row)
    );
    if (!validated) {
      assert.equal(checks, 0);
      assert.equal(rows[0].state, 'not_checked');
    } else {
      assert.equal(checks, 1);
      assert.equal(rows[0].state, 'needs_review');
      assert.equal(
        rows[0].state === 'needs_review' && rows[0].reason,
        expected
      );
    }
  }
});

test('permission, network or malformed responses stop subsequent people instead of guessing', async () => {
  for (const failure of ['forbidden', 'invalid', 'network'] as const) {
    const rows: BatchPreviewRow[] = [],
      calls: string[] = [];
    const pending = runBatchPreviews(
      people,
      window,
      async (i) => {
        calls.push(i.personId);
        if (i.personId === 'p2') {
          if (failure === 'forbidden')
            throw new ApiError(
              -1,
              'Forbidden',
              undefined,
              403,
              undefined,
              true
            );
          if (failure === 'network')
            throw new Error('Synthetic network failure');
          return { ...response(i), personId: 'wrong' };
        }
        return response(i);
      },
      async () => true,
      new AbortController().signal,
      (r) => rows.push(r)
    );
    if (failure === 'forbidden') await assert.rejects(pending, /Forbidden/);
    else await pending;
    assert.deepEqual(calls, ['p1', 'p2']);
    assert.deepEqual(
      rows.map((r) => r.state),
      failure === 'forbidden'
        ? ['checked']
        : ['checked', 'not_checked', 'not_checked']
    );
  }
});

test('a conflict cannot hide revoked access before later previews', async () => {
  const seen: string[] = [],
    rows: BatchPreviewRow[] = [];
  await assert.rejects(
    runBatchPreviews(
      people,
      window,
      async (i) => {
        seen.push(i.personId);
        if (i.personId === 'p2')
          throw new ApiError(-1, 'Conflict', undefined, 409, undefined, true);
        return response(i);
      },
      async () => false,
      new AbortController().signal,
      (r) => rows.push(r)
    ),
    (error: unknown) =>
      error instanceof ApiError &&
      error.httpStatus === 403 &&
      error.responseValidated
  );
  assert.deepEqual(seen, ['p1', 'p2']);
  assert.deepEqual(
    rows.map((r) => r.state),
    ['checked']
  );
});

test('cancellation prevents later results and selections must be bounded and unique', async () => {
  const abort = new AbortController(),
    rows: BatchPreviewRow[] = [];
  await runBatchPreviews(
    people,
    window,
    async (i) => {
      abort.abort();
      return response(i);
    },
    async () => true,
    abort.signal,
    (r) => rows.push(r)
  );
  assert.deepEqual(rows, []);
  await assert.rejects(
    runBatchPreviews(
      [people[0], people[0]],
      window,
      async (i) => response(i),
      async () => true,
      new AbortController().signal,
      () => {}
    )
  );
  await assert.rejects(
    runBatchPreviews(
      Array.from({ length: 11 }, (_, i) => ({
        personId: `p${i}`,
        name: 'Person',
      })),
      window,
      async (i) => response(i),
      async () => true,
      new AbortController().signal,
      () => {}
    )
  );
});
