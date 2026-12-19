import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

function releaseNativeHandles() {
  if (process.platform !== 'win32') return;
  // libsql's native Statement handles are finalized by V8. Windows cannot
  // unlink their database until finalization, even after Client.close().
  setFlagsFromString('--expose_gc');
  const collect = runInNewContext('gc') as () => void;
  setFlagsFromString('--no-expose_gc');
  collect();
}

/** Close the actual libsql client before removing this suite's isolated directory. */
export async function cleanupHrTest(
  directory: string,
  database?: { $client: { close(): void | Promise<void> } }
) {
  const target = resolve(directory);
  if (
    dirname(target) !== resolve(tmpdir()) ||
    !/^(workpass-|qa-codex-bounds-|shipany-[a-z-]+-test-)[\w-]+$/.test(
      basename(target)
    )
  )
    throw new Error('Refusing cleanup outside an isolated test directory');
  await database?.$client.close();
  await new Promise<void>((done) => setImmediate(done));
  releaseNativeHandles();
  // Antivirus/indexers can briefly hold files after the native client closes.
  // Cleanup errors still fail the suite; no assertion failures are suppressed.
  await rm(target, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
}
