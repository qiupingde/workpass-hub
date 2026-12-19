import assert from 'node:assert/strict';
import { test } from 'node:test';

import { projectTimeRecoveryText } from '../src/blocks/hr/workspace/project-time-recovery-panel';
import {
  forgetProjectTimeRecovery,
  listProjectTimeRecovery,
  projectTimeRecoveryScope,
  rememberProjectTimeRecovery,
} from '../src/blocks/hr/workspace/project-time-recovery-storage';
import { supportedLocales } from '../src/config/locale';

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

test('every supported language has recovery actions and uncertainty warnings', () => {
  for (const locale of supportedLocales)
    for (let i = 0; i < 10; i++)
      assert.ok(projectTimeRecoveryText(locale, i)?.trim(), `${locale}:${i}`);
});

test('recovery stores only an opaque scope and random key; unknown saves block another save', async () => {
  const storage = new MemoryStorage();
  const scope = await projectTimeRecoveryScope(
    'synthetic-company',
    'synthetic-actor'
  );
  const other = await projectTimeRecoveryScope(
    'synthetic-company',
    'other-actor'
  );
  const first = crypto.randomUUID(),
    second = crypto.randomUUID();
  rememberProjectTimeRecovery(storage, scope, first);
  rememberProjectTimeRecovery(storage, scope, first);
  assert.deepEqual(listProjectTimeRecovery(storage, scope), [first]);
  assert.deepEqual(listProjectTimeRecovery(storage, other), []);
  assert.throws(() => rememberProjectTimeRecovery(storage, scope, second));
  assert.ok(
    !storage.key(0)!.includes('synthetic-company') &&
      !storage.key(0)!.includes('synthetic-actor')
  );
  assert.equal(storage.getItem(storage.key(0)!), '1');
  forgetProjectTimeRecovery(storage, scope, first);
  forgetProjectTimeRecovery(storage, scope, first);
  assert.deepEqual(listProjectTimeRecovery(storage, scope), []);
  storage.setItem = () => {
    throw new Error('storage denied');
  };
  assert.throws(() => rememberProjectTimeRecovery(storage, scope, second));
});
