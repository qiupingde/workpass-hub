import assert from 'node:assert/strict';
import test from 'node:test';

import { leaveSignInReturnPath } from '../src/blocks/hr/leave-entitlements/navigation';

test('leave revocation and entitlement detail destinations survive sign-in', () => {
  for (const key of [
    'revocationId',
    'requestId',
    'accountId',
    'lotId',
    'leaveId',
  ]) {
    const url = new URL(
      leaveSignInReturnPath(
        'entitlements',
        `?companyId=tenant&${key}=detail&personId=employee`
      ),
      'https://example.test'
    );
    assert.equal(url.pathname, '/hr-leave-entitlements');
    assert.equal(url.searchParams.get('companyId'), 'tenant');
    assert.equal(url.searchParams.get(key), 'detail');
    assert.equal(url.searchParams.get('personId'), 'employee');
  }
});

test('leave request and configuration deep links retain permitted context', () => {
  const request = new URL(
    leaveSignInReturnPath(
      'leave',
      '?companyId=tenant&requestId=abc&scope=review'
    ),
    'https://example.test'
  );
  assert.equal(request.searchParams.get('requestId'), 'abc');
  assert.equal(request.searchParams.get('scope'), 'review');
  const configuration = new URL(
    leaveSignInReturnPath(
      'leave',
      '?companyId=tenant&view=configuration&section=workCalendar'
    ),
    'https://example.test'
  );
  assert.equal(configuration.searchParams.get('view'), 'configuration');
  assert.equal(configuration.searchParams.get('section'), 'workCalendar');
});

test('return destinations stay internal and reject unexpected controls', () => {
  for (const page of ['leave', 'entitlements'] as const) {
    const path = leaveSignInReturnPath(
      page,
      '?callbackUrl=https%3A%2F%2Fevil.example&scope=admin&view=external&section=other&companyId=%2F%2Fevil.example'
    );
    const url = new URL(path, 'https://example.test');
    assert.equal(url.origin, 'https://example.test');
    assert.equal(url.searchParams.has('callbackUrl'), false);
    assert.equal(url.searchParams.has('scope'), false);
    assert.equal(url.searchParams.has('view'), false);
    assert.equal(url.searchParams.has('section'), false);
    assert.equal(url.searchParams.get('companyId'), '//evil.example');
  }
});
