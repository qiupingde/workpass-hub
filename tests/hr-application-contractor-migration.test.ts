import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0041 preserves historic application and snapshot on SQLite and local D1', async () => {
  const directory = await mkdtemp(
    join(tmpdir(), 'workpass-contractor-migration-')
  );
  const url = `file:${directory}/test.db`,
    sqlite = createClient({ url });
  await sqlite.execute(
    'CREATE TABLE hr_application (id TEXT PRIMARY KEY, company_id TEXT NOT NULL, snapshot_json TEXT, version INTEGER NOT NULL)'
  );
  const dispose = await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, url),
    d1 = (globalThis as any).__CF_ENV__.DB;
  try {
    const insert = `INSERT INTO hr_application VALUES ('synthetic','company','{"application":{"employerName":"Before"}}',7)`;
    await sqlite.execute(insert);
    await d1.prepare(insert).run();
    const sql = await readFile(
      'migrations/d1/0041_application_main_contractor.sql',
      'utf8'
    );
    await sqlite.batch([sql], 'write');
    await d1.batch([d1.prepare(sql)]);
    const query =
      'SELECT id,company_id,snapshot_json,version,main_contractor FROM hr_application';
    const rows = [
      (await sqlite.execute(query)).rows[0],
      (await d1.prepare(query).all()).results[0],
    ];
    for (const row of rows)
      assert.deepEqual(
        [
          row.id,
          row.company_id,
          row.snapshot_json,
          row.version,
          row.main_contractor,
        ],
        [
          'synthetic',
          'company',
          '{"application":{"employerName":"Before"}}',
          7,
          '',
        ]
      );
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(directory);
  }
});
