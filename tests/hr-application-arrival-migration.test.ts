import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0043 preserves old application and snapshot in SQLite and local D1', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-arrival-migration-')),
    url = `file:${dir}/test.db`,
    sqlite = createClient({ url });
  await sqlite.execute(
    'create table hr_application (id text primary key, snapshot_json text, version integer not null)'
  );
  const dispose = await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, url),
    d1 = (globalThis as any).__CF_ENV__.DB;
  try {
    const insert = `insert into hr_application values ('synthetic','{"application":{}}',7)`;
    await sqlite.execute(insert);
    await d1.prepare(insert).run();
    const migration = await readFile(
      'migrations/d1/0043_application_arrival.sql',
      'utf8'
    );
    await sqlite.batch([migration], 'write');
    await d1.batch([d1.prepare(migration)]);
    const query =
      'select id,snapshot_json,version,arrival_on from hr_application';
    for (const row of [
      (await sqlite.execute(query)).rows[0],
      (await d1.prepare(query).all()).results[0],
    ])
      assert.deepEqual(
        [row.id, row.snapshot_json, row.version, row.arrival_on],
        ['synthetic', '{"application":{}}', 7, null]
      );
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
