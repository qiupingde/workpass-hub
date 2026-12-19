import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  forgetProjectSalaryRecovery,
  listProjectSalaryRecovery,
  projectSalaryRecoveryScope,
  projectSalaryRecoveryVersion,
  rememberProjectSalaryRecovery,
} from '../src/blocks/hr/payroll-settlement/project-salary-recovery-storage';

class MemoryStorage implements Storage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  clear() {
    this.items.clear();
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
}

test('recovery stores only an opaque scope and random key; unknown saves block another save', async () => {
  const storage = new MemoryStorage();
  const scope = await projectSalaryRecoveryScope(
    'synthetic-company',
    'synthetic-actor'
  );
  const other = await projectSalaryRecoveryScope(
    'synthetic-company',
    'other-actor'
  );
  const first = crypto.randomUUID(),
    second = crypto.randomUUID();
  rememberProjectSalaryRecovery(storage, scope, first);
  rememberProjectSalaryRecovery(storage, scope, first);
  assert.deepEqual(listProjectSalaryRecovery(storage, scope), [first]);
  assert.deepEqual(listProjectSalaryRecovery(storage, other), []);
  assert.throws(() => rememberProjectSalaryRecovery(storage, scope, second));
  assert.ok(
    !storage.key(0)!.includes('synthetic-company') &&
      !storage.key(0)!.includes('synthetic-actor')
  );
  assert.equal(storage.getItem(storage.key(0)!), '1');
  forgetProjectSalaryRecovery(storage, scope, first);
  forgetProjectSalaryRecovery(storage, scope, first);
  assert.deepEqual(listProjectSalaryRecovery(storage, scope), []);
  storage.setItem = () => {
    throw new Error('storage denied');
  };
  assert.throws(() => rememberProjectSalaryRecovery(storage, scope, second));
});

test('legacy and v2 markers remain distinguishable and cannot silently change version', async () => {
  const storage = new MemoryStorage(),
    scope = await projectSalaryRecoveryScope('company', 'user'),
    key = crypto.randomUUID();
  rememberProjectSalaryRecovery(storage, scope, key);
  assert.equal(projectSalaryRecoveryVersion(storage, scope, key), 1);
  assert.throws(
    () => rememberProjectSalaryRecovery(storage, scope, key, 2),
    /version changed/
  );
  forgetProjectSalaryRecovery(storage, scope, key);
  rememberProjectSalaryRecovery(storage, scope, key, 2);
  assert.equal(projectSalaryRecoveryVersion(storage, scope, key), 2);
  assert.deepEqual(listProjectSalaryRecovery(storage, scope), [key]);
  assert.throws(
    () => rememberProjectSalaryRecovery(storage, scope, key, 1),
    /version changed/
  );
  forgetProjectSalaryRecovery(storage, scope, key);
  assert.throws(
    () => projectSalaryRecoveryVersion(storage, scope, key),
    /changed/
  );
});
