import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

import {
  familyRecoveryScope,
  listFamilyRecovery,
  removeFamilyRecovery,
  saveFamilyRecovery,
} from '../src/blocks/hr/profile-change/family-recovery-storage';

class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  clear() {
    this.data.clear();
  }
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}
test('recovery stores only opaque scoped identifiers and rejects conflicting writes', async () => {
  const a = await familyRecoveryScope(
    'synthetic-company',
    'synthetic-user',
    'synthetic-person'
  );
  const b = await familyRecoveryScope(
    'synthetic-company',
    'other-user',
    'synthetic-person'
  );
  assert.notEqual(a, b);
  assert.match(a, /^[a-f0-9]{64}$/);
  const s = new MemoryStorage(),
    token = { requestKey: randomUUID(), operation: 'submit' as const };
  saveFamilyRecovery(s, a, token);
  saveFamilyRecovery(s, a, token);
  assert.deepEqual(listFamilyRecovery(s, a), [token]);
  assert.deepEqual(listFamilyRecovery(s, b), []);
  const raw = JSON.stringify([s.key(0), s.getItem(s.key(0)!)]);
  assert.doesNotMatch(
    raw,
    /synthetic-company|synthetic-user|synthetic-person|birthDate|reason|name/
  );
  assert.throws(() =>
    saveFamilyRecovery(s, a, {
      requestKey: token.requestKey,
      operation: 'cancel',
    })
  );
  assert.throws(() =>
    saveFamilyRecovery(s, a, { requestKey: randomUUID(), operation: 'cancel' })
  );
  assert.throws(() =>
    removeFamilyRecovery(s, a, {
      requestKey: token.requestKey,
      operation: 'cancel',
    })
  );
  removeFamilyRecovery(s, a, token);
  assert.deepEqual(listFamilyRecovery(s, a), []);
});
test('corrupt or unavailable storage fails closed', async () => {
  const scope = await familyRecoveryScope('c', 'u', 'p');
  const s = new MemoryStorage(),
    token = { requestKey: randomUUID(), operation: 'submit' as const };
  saveFamilyRecovery(s, scope, token);
  s.setItem(s.key(0)!, 'corrupt');
  assert.throws(() => listFamilyRecovery(s, scope));
  const broken = new MemoryStorage();
  broken.setItem = () => {
    throw new Error('quota');
  };
  assert.throws(() => saveFamilyRecovery(broken, scope, token));
});
