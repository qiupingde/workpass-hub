import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  fixedLeavePolicyCompatible,
  fixedLeavePreviewCompatible,
} from '../src/blocks/hr/leave-workspace/preview-mode';
import { unsupportedLeaveTextFor } from '../src/blocks/hr/leave-workspace/unsupported-format';

test('fixed preview rejects unknown calculation modes and roster business dates', () => {
  for (const preview of [
    {},
    { calculationMode: 'fixed', segments: [] },
    { segments: [{ date: '2030-01-01', businessDate: null }] },
    { segments: [{ date: '2030-01-01' }] },
  ])
    assert.equal(fixedLeavePreviewCompatible(preview), true);
  for (const preview of [
    null,
    [],
    { calculationMode: 'roster' },
    { calculationMode: 'unknown' },
    { calculationMode: null },
    { segments: [{ businessDate: '2030-01-01' }] },
    { segments: null },
    { segments: [null] },
  ])
    assert.equal(fixedLeavePreviewCompatible(preview), false);
});

test('legacy fixed policy remains selectable while unknown and roster policies fail closed', () => {
  assert.equal(fixedLeavePolicyCompatible({}), true);
  assert.equal(
    fixedLeavePolicyCompatible({ calculation: { mode: 'fixed' } }),
    true
  );
  for (const value of [
    null,
    { calculation: null },
    { calculation: {} },
    { calculation: { mode: 'roster' } },
    { calculation: { mode: 'unknown' } },
  ])
    assert.equal(fixedLeavePolicyCompatible(value), false);
});

test('unsupported format guidance matches Android in eight languages', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    const folder = locale === 'en' ? 'values' : `values-${locale}`;
    const xml = readFileSync(
      `mobile/android/app/src/main/res/${folder}/leave_format_unsupported.xml`,
      'utf8'
    );
    const match = xml.match(
      /<string name="leave_format_unsupported">([^<]+)<\/string>/
    );
    assert.ok(match, locale);
    assert.equal(match[1], unsupportedLeaveTextFor(locale));
  }
});
