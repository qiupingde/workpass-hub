import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0040 retains historic person fields on SQLite and local D1', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'workpass-shoe-migration-'));
  const url = `file:${directory}/test.db`,
    sqlite = createClient({ url });
  await sqlite.execute(
    'CREATE TABLE hr_person (id TEXT PRIMARY KEY, company_id TEXT NOT NULL, full_name TEXT NOT NULL, version INTEGER NOT NULL)'
  );
  const dispose = await (
    await import('./helpers/local-d1')
  ).useLocalD1(directory, url);
  const d1 = (globalThis as any).__CF_ENV__.DB;
  try {
    const insert =
      "INSERT INTO hr_person VALUES ('synthetic', 'company', 'Synthetic', 7)";
    await sqlite.execute(insert);
    await d1.prepare(insert).run();
    const migration = await readFile(
      'migrations/d1/0040_person_shoe_size.sql',
      'utf8'
    );
    await sqlite.batch([migration], 'write');
    await d1.batch([d1.prepare(migration)]);
    const sql =
      'SELECT id, company_id, full_name, version, shoe_size FROM hr_person';
    const a = (await sqlite.execute(sql)).rows[0],
      b = (await d1.prepare(sql).all()).results[0];
    for (const row of [a, b])
      assert.deepEqual(
        [row.id, row.company_id, row.full_name, row.version, row.shoe_size],
        ['synthetic', 'company', 'Synthetic', 7, '']
      );
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(directory);
  }
});
