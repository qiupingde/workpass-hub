import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  clearProof,
  proofFingerprint,
  proofJournalKey,
  readProof,
  saveProof,
} from '../src/blocks/hr/leave-workspace/proof-journal';

test('tab journal refuses changed, corrupt and unavailable records and scopes requests', () => {
  const data = new Map<string, string>();
  const store = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    removeItem: (k: string) => {
      data.delete(k);
    },
  };
  const key = proofJournalKey('user', 'company', 'request');
  const record = {
    id: 'd1a26dd3-25a8-413f-a011-aaa2018223ea',
    fingerprint: 'a'.repeat(64),
  };
  saveProof(store, key, record);
  assert.deepEqual(readProof(store, key), record);
  assert.equal(
    readProof(store, proofJournalKey('other', 'company', 'request')),
    null
  );
  assert.equal(
    readProof(store, proofJournalKey('user', 'other', 'request')),
    null
  );
  assert.equal(
    readProof(store, proofJournalKey('user', 'company', 'other')),
    null
  );
  assert.throws(() =>
    saveProof(store, key, { ...record, fingerprint: 'b'.repeat(64) })
  );
  assert.throws(() =>
    clearProof(store, key, { ...record, fingerprint: 'b'.repeat(64) })
  );
  clearProof(store, key, record);
  assert.equal(readProof(store, key), null);
  data.set(key, '{broken');
  assert.throws(() => readProof(store, key));
  assert.throws(() => saveProof(store, key, record));
  const blocked = {
    ...store,
    setItem: () => {
      throw Error('blocked');
    },
  };
  data.clear();
  assert.throws(() => saveProof(blocked, key, record));
});

test('fingerprint detects each changed retry input without persisting it', async () => {
  const fields = { date: '2030-01-02', days: '2', clinic: 'Synthetic clinic' };
  const file = new File(['test'], 'proof.pdf', { type: 'application/pdf' });
  const original = await proofFingerprint(file, fields);
  assert.equal(await proofFingerprint(file, fields), original);
  for (const candidate of [
    await proofFingerprint(
      new File(['other'], 'proof.pdf', { type: 'application/pdf' }),
      fields
    ),
    await proofFingerprint(
      new File(['test'], 'renamed.pdf', { type: 'application/pdf' }),
      fields
    ),
    await proofFingerprint(
      new File(['test'], 'proof.pdf', { type: 'image/png' }),
      fields
    ),
    await proofFingerprint(file, { ...fields, date: '2030-01-03' }),
    await proofFingerprint(file, { ...fields, days: '3' }),
    await proofFingerprint(file, { ...fields, clinic: 'Other' }),
  ])
    assert.notEqual(candidate, original);
});
