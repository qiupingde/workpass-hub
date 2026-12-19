import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { ProfileCard } from '../src/blocks/hr/face-workspace';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('reviewer sees an explicit alert when comparison is unknown or mismatched', () => {
  const original = getLocale;
  overwriteGetLocale(() => 'zh');
  try {
    const row = {
      id: 'synthetic',
      version: 1,
      personId: 'person',
      fullName: '测试人员',
      personnelCode: 'T1',
      status: 'pending',
      reviewImageBase64: null,
      reviewReason: '',
      enrolledAt: 1793000000000,
      enrollmentMethod: 'admin',
      previousMatch: 'unknown',
    };
    const render = (previousMatch: string) =>
      renderToStaticMarkup(
        <ProfileCard
          row={{ ...row, previousMatch }}
          busy={false}
          submit={() => {}}
        />
      );
    const unknown = render('unknown');
    assert.match(unknown, /role="alert"[^>]*>无法与被替换的档案比对/);
    assert.match(unknown, /disabled=""[^>]*>批准/);
    assert.match(render('not_matched'), /role="alert"/);
    assert.doesNotMatch(render('matched'), /role="alert"/);
  } finally {
    overwriteGetLocale(original);
  }
});
