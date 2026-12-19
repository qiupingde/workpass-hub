import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ComparisonForm } from '../src/blocks/hr/bank-export-workspace/comparison';
import {
  validBankComparison,
  validBankReferences,
} from '../src/blocks/hr/bank-export-workspace/comparison-validation';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

const valid = {
  rows: [
    { line: 2, result: 'matched' },
    { line: 3, result: 'mismatch' },
  ],
  matchedCount: 1,
  expectedCount: 2,
  missingCount: 1,
};

test('bank comparison rejects inconsistent row and batch summaries', () => {
  assert.deepEqual(validBankComparison(valid, 2), valid);
  for (const value of [
    { ...valid, matchedCount: 2, missingCount: 0 },
    { ...valid, missingCount: 0 },
    { ...valid, expectedCount: 3, missingCount: 2 },
    {
      ...valid,
      rows: [
        { line: 2, result: 'matched' },
        { line: 2, result: 'mismatch' },
      ],
    },
    { ...valid, rows: [{ line: 2, result: 'unknown' }] },
    { ...valid, rows: [] },
  ])
    assert.equal(validBankComparison(value, 2), null);
  assert.equal(validBankComparison(valid, 0), null);
});

test('bank references require masked accounts and consistent batch totals', () => {
  const rows = [
    {
      reference: 'A',
      employeeName: 'Synthetic A',
      accountMasked: '****1234',
      amountCents: 6000,
    },
    {
      reference: 'B',
      employeeName: 'Synthetic B',
      accountMasked: '****5678',
      amountCents: 4000,
    },
  ];
  assert.deepEqual(validBankReferences({ rows }, 2, 10000), rows);
  assert.deepEqual(
    validBankReferences(
      { rows: [{ ...rows[0], accountMasked: '****' }, rows[1]] },
      2,
      10000
    )?.[0].accountMasked,
    '****'
  );
  assert.equal(
    validBankReferences(
      { rows: [{ ...rows[0], accountMasked: '001234567890' }, rows[1]] },
      2,
      10000
    ),
    null
  );
  assert.equal(
    validBankReferences(
      { rows: [rows[0], { ...rows[1], reference: 'A' }] },
      2,
      10000
    ),
    null
  );
  assert.equal(validBankReferences({ rows }, 1, 10000), null);
  assert.equal(validBankReferences({ rows }, 2, 9999), null);
});

test('unmasked bank reference response is not shown and a valid retry succeeds', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = globalThis.fetch,
    originalLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let account = '001234567890';
  globalThis.fetch = async () =>
    Response.json({
      code: 0,
      data: {
        rows: [
          {
            reference: 'A',
            employeeName: 'Synthetic A',
            accountMasked: account,
            amountCents: 10000,
          },
        ],
      },
    });
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <ComparisonForm
          companyId="synthetic"
          batchId="synthetic"
          batchItemCount={1}
          batchTotalCents={10000}
        />
      );
    });
    const button = () =>
      renderer!.root
        .findAllByType('button')
        .find((b) => b.children.includes('Show internal references'))!;
    await act(async () => button().props.onClick());
    assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /001234567890/);
    assert.match(JSON.stringify(renderer!.toJSON()), /Could not compare/);
    account = '****7890';
    await act(async () => button().props.onClick());
    assert.match(JSON.stringify(renderer!.toJSON()), /\*\*\*\*7890/);
    assert.doesNotMatch(
      JSON.stringify(renderer!.toJSON()),
      /Could not compare/
    );
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = originalFetch;
    overwriteGetLocale(originalLocale);
    delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
  }
});

test('bank comparison clears previous results when a later response is inconsistent', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = globalThis.fetch,
    originalLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let payload: unknown = valid;
  globalThis.fetch = async () => Response.json({ code: 0, data: payload });
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <ComparisonForm
          companyId="synthetic"
          batchId="synthetic"
          batchItemCount={2}
          batchTotalCents={10000}
        />
      );
    });
    const input = renderer!.root.findByProps({ type: 'file' });
    const file = new File(['synthetic'], 'comparison.csv');
    await act(async () => {
      input.props.onChange({ currentTarget: { files: [file], value: 'file' } });
    });
    assert.match(JSON.stringify(renderer!.toJSON()), /Matched 1/);
    payload = { ...valid, matchedCount: 2, missingCount: 0 };
    await act(async () => {
      input.props.onChange({ currentTarget: { files: [file], value: 'file' } });
    });
    const output = JSON.stringify(renderer!.toJSON());
    assert.doesNotMatch(output, /Matched 1/);
    assert.doesNotMatch(output, /Matched 2/);
    assert.match(output, /Could not compare/);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = originalFetch;
    overwriteGetLocale(originalLocale);
    delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
  }
});
