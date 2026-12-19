import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  PaymentReviewProvider,
  usePaymentReview,
} from '../src/blocks/hr/payroll-settlement/payment-review-candidate';
import {
  parseReviewPending,
  reviewPendingMatchesSession,
  reviewSessionKey,
  reviewStorageKey,
  snapshotReviewPending,
} from '../src/blocks/hr/payroll-settlement/payment-review-recovery';
import {
  extra,
  recoveryHelp,
  reviewTextKeys,
  reviewTranslations,
  statuses,
  storagePrivacy,
} from '../src/blocks/hr/payroll-settlement/payment-review-text';

const identity = {
  userId: 'worker-a',
  sessionId: 'session-a',
  companyId: 'company-a',
};
test('review recovery freezes original input and scopes it to origin, user, tenant and session', () => {
  const input = { id: 'draft-a', version: 1, reason: 'Synthetic decision' };
  const saved = snapshotReviewPending(
    identity,
    'payment.review.close',
    input,
    'operation-key-a'
  );
  input.reason = 'changed';
  assert.equal(saved.data.reason, 'Synthetic decision');
  const stored = JSON.stringify(saved);
  assert.deepEqual(parseReviewPending(stored, identity), saved);
  assert.equal(reviewPendingMatchesSession(saved, identity), true);
  assert.equal(
    reviewPendingMatchesSession(saved, {
      ...identity,
      sessionId: 'new-session',
    }),
    false
  );
  assert.throws(() =>
    parseReviewPending(stored, { ...identity, companyId: 'company-b' })
  );
  assert.throws(() =>
    parseReviewPending(stored, { ...identity, userId: 'worker-b' })
  );
  assert.notEqual(
    reviewStorageKey('https://a.example', identity),
    reviewStorageKey('https://b.example', identity)
  );
  assert.notEqual(
    reviewStorageKey('https://a.example', identity),
    reviewStorageKey('https://a.example', {
      ...identity,
      companyId: 'company-b',
    })
  );
  assert.throws(() =>
    parseReviewPending(
      JSON.stringify({ ...saved, action: 'payment.create' }),
      identity
    )
  );
  assert.throws(() => parseReviewPending('{bad', identity));
  assert.throws(() => parseReviewPending('x'.repeat(16001), identity));
});

test('review request keys are bound to the current session without embedding it', async () => {
  const expected =
    createHash('sha256').update(identity.sessionId).digest('hex').slice(0, 32) +
    '.nonce-value';
  const generated = await reviewSessionKey(identity.sessionId, 'nonce-value');
  assert.equal(generated, expected);
  assert.ok(!generated.includes(identity.sessionId));
  assert.notEqual(
    await reviewSessionKey('other-session', 'nonce-value'),
    generated
  );
});

test('candidate labels cover all eight languages without missing entries', () => {
  assert.deepEqual(Object.keys(reviewTranslations).sort(), [
    'bn',
    'en',
    'hi',
    'ms',
    'my',
    'ta',
    'th',
    'zh',
  ]);
  for (const [locale, values] of Object.entries(reviewTranslations)) {
    assert.equal(values.length, reviewTextKeys.length, locale);
    for (const value of values) assert.ok(value.trim(), locale);
  }
  for (const locale of Object.keys(reviewTranslations)) {
    assert.ok(recoveryHelp[locale]?.trim(), locale);
    assert.ok(storagePrivacy[locale]?.trim(), locale);
    assert.equal(extra[locale]?.length, 4, locale);
    for (const value of extra[locale] ?? []) assert.ok(value.trim(), locale);
    for (const status of ['pending', 'posted', 'cancelled', 'rejected'])
      assert.ok(statuses[locale]?.[status]?.trim(), locale);
  }
});

function Probe() {
  const state = usePaymentReview()!;
  return (
    <output
      data-mode={state.mode}
      data-locked={String(state.unresolved)}
      data-can-act={String(state.canAct())}
      data-queue={String(!!state.queue)}
    />
  );
}
test('candidate controls start blocked until recovery is read, and stale identity cannot render prior queue', () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const queue = {
    enabled: true,
    settingVersion: 1,
    canManageSettings: true,
    truncated: false,
    items: [],
  };
  client.setQueryData(
    [
      'payment-review-candidate',
      identity.userId,
      identity.sessionId,
      identity.companyId,
    ],
    queue
  );
  const render = (current: boolean) =>
    renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <PaymentReviewProvider identity={identity} isCurrent={() => current}>
          <Probe />
        </PaymentReviewProvider>
      </QueryClientProvider>
    );
  const initial = render(true);
  assert.match(initial, /data-mode="checking"/);
  assert.match(initial, /data-locked="true"/);
  assert.match(initial, /data-can-act="false"/);
  const changed = render(false);
  assert.match(changed, /data-mode="blocked"/);
  assert.match(changed, /data-queue="false"/);
  assert.match(changed, /data-can-act="false"/);
});
