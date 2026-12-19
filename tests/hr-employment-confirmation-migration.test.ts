import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0038 preserves an existing employment row on SQLite and local D1', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'workpass-employment-0038-'));
  const url = `file:${directory}/test.db`;
  const sqlite = createClient({ url });
  await sqlite.execute(
    'CREATE TABLE hr_employment (id TEXT PRIMARY KEY, company_id TEXT NOT NULL, start_on TEXT NOT NULL, version INTEGER NOT NULL)'
  );
  const dispose = await (
    await import('./helpers/local-d1')
  ).useLocalD1(directory, url);
  const d1 = (globalThis as any).__CF_ENV__.DB;
  try {
    const insert =
      "INSERT INTO hr_employment VALUES ('synthetic', 'company', '2029-01-01', 7)";
    await sqlite.execute(insert);
    await d1.prepare(insert).run();
    const migration = await readFile(
      'migrations/d1/0038_employment_confirmation.sql',
      'utf8'
    );
    await sqlite.batch([migration], 'write');
    await d1.batch([d1.prepare(migration)]);
    const sql =
      'SELECT id, company_id, start_on, version, confirmation_on FROM hr_employment';
    const a = (await sqlite.execute(sql)).rows[0];
    const b = (await d1.prepare(sql).all()).results[0];
    for (const row of [a, b])
      assert.deepEqual(
        [
          row.id,
          row.company_id,
          row.start_on,
          row.version,
          row.confirmation_on,
        ],
        ['synthetic', 'company', '2029-01-01', 7, null]
      );
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(directory);
  }
});
