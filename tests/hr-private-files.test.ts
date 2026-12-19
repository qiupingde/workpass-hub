import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import type { R2PutOptions } from '@cloudflare/workers-types';

import {
  deletePrivateFile,
  readPrivateFile,
  writePrivateFile,
} from '../src/server/hr/private-files';

const objects = new Map<string, Uint8Array>();
const previous = Reflect.get(globalThis, '__CF_ENV__');
Reflect.set(globalThis, '__CF_ENV__', {
  HR_FILES: {
    async put(key: string, bytes: Uint8Array, options: R2PutOptions) {
      assert.deepEqual(options.onlyIf, { etagDoesNotMatch: '*' });
      assert.equal((options.httpMetadata as { contentType: string }).contentType, 'application/octet-stream');
      if (objects.has(key)) return null;
      objects.set(key, bytes.slice());
      return { key };
    },
    async get(key: string) {
      const bytes = objects.get(key);
      return bytes ? { arrayBuffer: async () => bytes.slice().buffer } : null;
    },
    async delete(key: string) { objects.delete(key); },
  },
});
after(() => {
  if (previous === undefined) Reflect.deleteProperty(globalThis, '__CF_ENV__');
  else Reflect.set(globalThis, '__CF_ENV__', previous);
});

test('private R2 bytes round-trip and deletion do not use local disk', async () => {
  const key = randomUUID(), bytes = new Uint8Array([0, 255, 12, 200]);
  await writePrivateFile(key, bytes);
  assert.deepEqual(await readPrivateFile(key), bytes);
  await deletePrivateFile(key);
  await assert.rejects(readPrivateFile(key), /unavailable/);
});

test('private R2 rejects key collisions without overwriting an original', async () => {
  const key = randomUUID();
  await writePrivateFile(key, new Uint8Array([1]));
  await assert.rejects(writePrivateFile(key, new Uint8Array([2])), /already exists/);
  assert.deepEqual(await readPrivateFile(key), new Uint8Array([1]));
});

test('all private storage operations reject traversal before contacting R2', async () => {
  for (const key of ['../../secret', '/tmp/file', '']) {
    await assert.rejects(readPrivateFile(key), /Invalid file key/);
    await assert.rejects(writePrivateFile(key, new Uint8Array([1])), /Invalid file key/);
    await assert.rejects(deletePrivateFile(key), /Invalid file key/);
  }
});
