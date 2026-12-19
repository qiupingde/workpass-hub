import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { resolveConfig } from 'vite';

import {
  PaymentReviewPanel,
  PaymentReviewProvider,
  usePaymentReview,
} from '../src/blocks/hr/payroll-settlement/payment-review-production';
import { includePaymentReviewCandidate } from '../vite.config';

test('candidate is only included in explicitly enabled isolated test dev, never a build', () => {
  const oldNode = process.env.NODE_ENV;
  const oldGate = process.env.HR_PAYMENT_REVIEW_CANDIDATE;
  try {
    for (const node of ['test', 'production', 'development']) {
      for (const gate of ['1', '0']) {
        process.env.NODE_ENV = node;
        process.env.HR_PAYMENT_REVIEW_CANDIDATE = gate;
        assert.equal(includePaymentReviewCandidate('build'), false);
        assert.equal(
          includePaymentReviewCandidate('serve'),
          node === 'test' && gate === '1'
        );
      }
    }
  } finally {
    if (oldNode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = oldNode;
    if (oldGate === undefined) delete process.env.HR_PAYMENT_REVIEW_CANDIDATE;
    else process.env.HR_PAYMENT_REVIEW_CANDIDATE = oldGate;
  }
});

test('production replacement never accesses browser storage and preserves children', () => {
  const previous = Object.getOwnPropertyDescriptor(
    globalThis,
    'sessionStorage'
  );
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    get() {
      throw Error('storage denied');
    },
  });
  try {
    function Probe() {
      return (
        <output data-ordinary-payment={String(usePaymentReview() === null)} />
      );
    }
    const markup = renderToStaticMarkup(
      <PaymentReviewProvider>
        <Probe />
        <PaymentReviewPanel />
      </PaymentReviewProvider>
    );
    assert.match(markup, /data-ordinary-payment="true"/);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

test('Vite build resolves the actual candidate import to the production replacement', async () => {
  const config = await resolveConfig(
    { configFile: 'vite.config.ts', logLevel: 'silent' },
    'build'
  );
  const entry = config.resolve.alias.find(
    (alias) =>
      alias.find instanceof RegExp &&
      alias.find.test('./payment-review-candidate')
  );
  assert.ok(entry);
  assert.match(entry.replacement, /payment-review-production\.tsx$/);
  assert.ok(entry.find instanceof RegExp);
  assert.ok(entry.find.test('./payroll-settlement/payment-review-candidate'));
  assert.equal(
    entry.find.test('@/modules/hr/operations/payment-review-candidate'),
    false
  );
});

test('explicit isolated test dev leaves the actual candidate import intact', async () => {
  const oldNode = process.env.NODE_ENV;
  const oldGate = process.env.HR_PAYMENT_REVIEW_CANDIDATE;
  try {
    process.env.NODE_ENV = 'test';
    process.env.HR_PAYMENT_REVIEW_CANDIDATE = '1';
    const config = await resolveConfig(
      { configFile: 'vite.config.ts', logLevel: 'silent' },
      'serve'
    );
    assert.equal(
      config.resolve.alias.some(
        (alias) =>
          alias.find instanceof RegExp &&
          alias.find.test('./payment-review-candidate')
      ),
      false
    );
  } finally {
    if (oldNode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = oldNode;
    if (oldGate === undefined) delete process.env.HR_PAYMENT_REVIEW_CANDIDATE;
    else process.env.HR_PAYMENT_REVIEW_CANDIDATE = oldGate;
  }
});
