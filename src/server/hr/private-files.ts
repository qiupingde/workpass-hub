import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { isCloudflareWorker } from '@/core/db/runtime';

import { HttpError } from './http';

function validatedKey(key: string) {
  if (!/^[a-f0-9-]{36}$/.test(key)) throw new HttpError('Invalid file key.');
  return key;
}

function bucket(): R2Bucket | undefined {
  const runtime = globalThis as typeof globalThis & {
    __CF_ENV__?: Cloudflare.Env;
    __env__?: Cloudflare.Env;
  };
  const binding = (runtime.__CF_ENV__ ?? runtime.__env__)?.HR_FILES;
  // A missing binding must never fall back to ephemeral Worker filesystem.
  if (isCloudflareWorker && !binding)
    throw new HttpError('Private file storage is not configured.', 503);
  return binding;
}

export const directory = () =>
  process.env.NODE_ENV === 'test' && process.env.HR_TEST_PRIVATE_FILES_DIR
    ? resolve(process.env.HR_TEST_PRIVATE_FILES_DIR)
    : resolve(process.cwd(), 'data', 'hr-files');
// Local maintenance/test compatibility; production callers use the byte APIs.
export const filePath = (key: string) =>
  resolve(directory(), validatedKey(key));

/** Callers enforce company, role and record permissions before accessing bytes. */
export async function writePrivateFile(key: string, bytes: Uint8Array) {
  validatedKey(key);
  const storage = bucket();
  if (storage) {
    const saved = await storage.put(key, bytes, {
      onlyIf: { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/octet-stream' },
    });
    if (!saved) throw new HttpError('File key already exists.', 409);
    return;
  }
  await mkdir(directory(), { recursive: true, mode: 0o700 });
  await writeFile(resolve(directory(), key), bytes, {
    flag: 'wx',
    mode: 0o600,
  });
}

export async function readPrivateFile(
  key: string
): Promise<Uint8Array<ArrayBuffer>> {
  validatedKey(key);
  const storage = bucket();
  if (storage) {
    const object = await storage.get(key);
    if (!object) throw new HttpError('Source file unavailable.', 404);
    return new Uint8Array(await object.arrayBuffer());
  }
  return new Uint8Array(await readFile(resolve(directory(), key)));
}

export async function deletePrivateFile(key: string) {
  validatedKey(key);
  const storage = bucket();
  if (storage) await storage.delete(key);
  else await unlink(resolve(directory(), key));
}
