import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCompanyPreference } from '../src/blocks/hr/workspace/company-preference';

test('unavailable storage uses per-user page memory without granting tenant access', () => {
  const pref = createCompanyPreference(() => {
    throw Error('denied');
  });
  assert.equal(pref.read('a'), '');
  pref.write('a', 'tenant-a');
  pref.write('b', 'tenant-b');
  assert.equal(pref.read('a'), 'tenant-a');
  assert.equal(pref.read('b'), 'tenant-b');
  pref.clear('a');
  assert.equal(pref.read('a'), '');
  assert.equal(pref.read('b'), 'tenant-b');
});
test('a failed removal cannot revive the stored revoked company', () => {
  const data = new Map([
    ['hr-company:a', 'revoked'],
    ['hr-company:b', 'other'],
  ]);
  let blockRemoval = true;
  const pref = createCompanyPreference(() => ({
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
    removeItem: (k) => {
      if (blockRemoval) throw Error('denied');
      data.delete(k);
    },
  }));
  assert.equal(pref.read('a'), 'revoked');
  pref.clear('a');
  assert.equal(pref.read('a'), '');
  assert.equal(pref.read('b'), 'other');
  pref.write('a', 'allowed');
  assert.equal(pref.read('a'), 'allowed');
  blockRemoval = false;
  pref.clear('a');
  assert.equal(pref.read('a'), '');
  assert.equal(data.has('hr-company:a'), false);
});
