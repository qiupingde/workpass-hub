import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { claimCopy } from '../src/blocks/hr/claims/copy';
import { discardTextFor } from '../src/blocks/hr/claims/discard-copy';
import { duplicateCopyFor } from '../src/blocks/hr/claims/duplicate-copy';
import {
  ClaimEligibility,
  eligibilityText,
  formatEligibilityMoney,
  parseClaimEligibility,
} from '../src/blocks/hr/claims/eligibility';
import { claimErrorFor } from '../src/blocks/hr/claims/error-copy';
import { claimPolicyCopy } from '../src/blocks/hr/claims/policy-copy';
import { getLocale } from '../src/paraglide/runtime';

test('claims UI labels exist for all eight supported locales', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta'])
    for (let i = 0; i <= 46; i++)
      assert.ok(claimCopy(locale, i).trim(), `${locale}:${i}`);
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta'])
    for (let i = 0; i < 20; i++)
      assert.ok(claimPolicyCopy(locale, i).trim(), `policy:${locale}:${i}`);
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    for (const index of [0, 1, 2] as const)
      assert.ok(
        discardTextFor(locale, index).trim(),
        `discard:${locale}:${index}`
      );
    for (let i = 0; i < 17; i++)
      assert.ok(
        eligibilityText(locale, i)?.trim(),
        `eligibility:${locale}:${i}`
      );
    for (let i = 0; i < 5; i++)
      assert.ok(duplicateCopyFor(locale, i).trim(), `duplicate:${locale}:${i}`);
    for (const code of [
      'CLAIM_QUOTA_CORRUPT',
      'RECEIPT_ATTACHMENT_REQUIRED',
      'POLICY_LIMIT_UNCONFIGURED',
      'POLICY_UPDATED_REVIEW_REQUIRED',
      'DUPLICATE_ACKNOWLEDGMENT_REQUIRED',
      'PERMISSION_DENIED',
      'CLAIM_APPLICANT_CHANGED',
      'CLAIM_STATE_CHANGED',
      'ATTACHMENT_IN_USE',
      'INVALID_AMOUNT',
      'FX_CONFIRMATION_REQUIRED',
    ])
      assert.ok(claimErrorFor(locale, code).trim(), `${locale}:${code}`);
    assert.equal(claimErrorFor(locale, 'RAW_INTERNAL_ERROR'), '');
    const duplicateError = claimErrorFor(
      locale,
      'DUPLICATE_ACKNOWLEDGMENT_REQUIRED'
    );
    assert.ok(duplicateError.includes(duplicateCopyFor(locale, 1)));
    assert.ok(duplicateError.includes(duplicateCopyFor(locale, 2)));
  }
  for (const locale of ['zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta'])
    assert.notEqual(claimCopy(locale, 0), claimCopy('en', 0));
  assert.match(claimErrorFor('zh', 'FX_CONFIRMATION_REQUIRED'), /勾选确认/);
});

test('eligibility component contains malformed cache and isolates sessions', () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const props = {
    companyId: 'company',
    userId: 'user',
    sessionId: 'old-session',
    personId: 'person',
    category: 'travel',
    date: '2026-10-31',
    revision: 0,
  };
  const key = [
    'claim-eligibility',
    props.userId,
    props.sessionId,
    props.companyId,
    props.personId,
    props.category,
    props.date,
    getLocale(),
    props.revision,
  ];
  client.setQueryData(key, { eligible: true, currency: 'SGD' });
  const render = (p: typeof props) =>
    renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client },
        createElement(ClaimEligibility, p)
      )
    );
  const broken = render(props);
  assert.ok(broken.includes(eligibilityText(getLocale(), 3)));
  assert.ok(broken.includes(eligibilityText(getLocale(), 4)));
  const newer = render({ ...props, sessionId: 'new-session' });
  assert.ok(newer.includes(eligibilityText(getLocale(), 2)));
  assert.ok(!newer.includes(eligibilityText(getLocale(), 3)));
  client.clear();
});

test('eligibility rejects incomplete or wrong-period responses and formats Myanmar money', () => {
  const value = {
    eligible: true,
    currency: 'SGD',
    perClaim: { mode: 'limited', cents: 0 },
    buckets: [
      {
        bucket: '2026-10',
        mode: 'limited',
        grantedCents: 5000,
        reservedCents: 1000,
        spentCents: 500,
        availableCents: 3500,
      },
      {
        bucket: '2026',
        mode: 'unlimited',
        grantedCents: null,
        reservedCents: 1000,
        spentCents: 500,
        availableCents: null,
      },
    ],
  };
  assert.equal(parseClaimEligibility(value, '2026-10-31').perClaim.cents, 0);
  assert.throws(() =>
    parseClaimEligibility({ eligible: true, currency: 'SGD' }, '2026-10-31')
  );
  assert.throws(() =>
    parseClaimEligibility({ ...value, currency: 'invalid' }, '2026-10-31')
  );
  assert.throws(() =>
    parseClaimEligibility(
      { ...value, perClaim: { mode: 'limited' } },
      '2026-10-31'
    )
  );
  assert.throws(() => parseClaimEligibility(value, '2026-11-01'));
  assert.throws(() =>
    parseClaimEligibility(
      {
        ...value,
        buckets: [
          { ...value.buckets[0], availableCents: 4000 },
          value.buckets[1],
        ],
      },
      '2026-10-31'
    )
  );
  assert.match(formatEligibilityMoney('my', 'SGD', 1234), /[၀-၉]/);
});
