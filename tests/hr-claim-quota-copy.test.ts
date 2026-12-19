import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { claimErrorFor } from '../src/blocks/hr/claims/error-copy';
import { unlinkTextFor } from '../src/blocks/hr/claims/unlink-copy';

test('quota integrity error has matching human guidance on web and Android in eight languages', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const dir = locale === 'en' ? 'values' : `values-${locale}`;
    const xml = readFileSync(
      `mobile/android/app/src/main/res/${dir}/claim_quota_integrity.xml`,
      'utf8'
    );
    const match = xml.match(
      /<string name="claim_quota_integrity">([^<]+)<\/string>/
    );
    assert.ok(match, locale);
    assert.equal(match[1], claimErrorFor(locale, 'CLAIM_QUOTA_CORRUPT'));
    assert.ok(!match[1].includes('CLAIM_QUOTA_CORRUPT'), locale);
  }
});

test('draft integrity error gives matching localized web and Android guidance', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const dir = locale === 'en' ? 'values' : `values-${locale}`;
    const xml = readFileSync(
      `mobile/android/app/src/main/res/${dir}/claim_draft_integrity.xml`,
      'utf8'
    );
    const match = xml.match(
      /<string name="claim_draft_integrity">([^<]+)<\/string>/
    );
    assert.ok(match, locale);
    assert.equal(match[1], claimErrorFor(locale, 'CLAIM_DRAFT_INCONSISTENT'));
    assert.ok(!match[1].includes('CLAIM_DRAFT_INCONSISTENT'), locale);
  }
});

test('confirmed rollback uses matching reload guidance on web and Android', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const dir = locale === 'en' ? 'values' : `values-${locale}`;
    const xml = readFileSync(
      `mobile/android/app/src/main/res/${dir}/claim_state_changed.xml`,
      'utf8'
    );
    const match = xml.match(
      /<string name="claim_state_changed">([^<]+)<\/string>/
    );
    assert.ok(match, locale);
    assert.equal(match[1], claimErrorFor(locale, 'CLAIM_STATE_CHANGED'));
  }
});
test('attachment unlink and conflict guidance match on both clients', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    const dir = locale === 'en' ? 'values' : `values-${locale}`;
    const error = readFileSync(
      `mobile/android/app/src/main/res/${dir}/claim_attachment_in_use.xml`,
      'utf8'
    );
    assert.equal(
      error.match(
        /<string name="claim_attachment_in_use">([^<]+)<\/string>/
      )?.[1],
      claimErrorFor(locale, 'ATTACHMENT_IN_USE')
    );
    const unlink = readFileSync(
      `mobile/android/app/src/main/res/${dir}/claim_unlink_file.xml`,
      'utf8'
    );
    assert.equal(
      unlink.match(/<string name="claim_unlink_file">([^<]+)<\/string>/)?.[1],
      unlinkTextFor(locale, 0)
    );
    assert.equal(
      unlink.match(
        /<string name="claim_unlink_confirm">([^<]+)<\/string>/
      )?.[1],
      unlinkTextFor(locale, 1)
    );
  }
});
