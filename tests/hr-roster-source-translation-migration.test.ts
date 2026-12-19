import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0049 preserves legacy plan source snapshots and rolls back atomically', async () => {
  const dir = await mkdtemp(
    join(tmpdir(), 'workpass-roster-plan-name-migration-')
  );
  const url = `file:${dir}/test.db`,
    sqlite = createClient({ url });
  await sqlite.executeMultiple(
    'create table hr_schedule_plan(id text primary key, company_id text not null, source_label text not null); create table failure_guard(value text not null);'
  );
  const dispose = await (
    await import('./helpers/local-d1')
  ).useLocalD1(dir, url);
  const d1 = (globalThis as any).__CF_ENV__.DB;
  try {
    const insert =
      "insert into hr_schedule_plan values('old','tenant-a','Original')";
    await sqlite.execute(insert);
    await d1.prepare(insert).run();
    const migration = (
      await readFile(
        'migrations/d1/0049_roster_plan_source_translations.sql',
        'utf8'
      )
    )
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean);
    const fail = 'insert into failure_guard values (null)';
    await assert.rejects(sqlite.batch([...migration, fail], 'write'));
    await assert.rejects(
      d1.batch([...migration, fail].map((sql) => d1.prepare(sql)))
    );
    await sqlite.batch(migration, 'write');
    await d1.batch(migration.map((sql) => d1.prepare(sql)));
    await assert.rejects(sqlite.batch(migration, 'write'));
    await assert.rejects(d1.batch(migration.map((sql) => d1.prepare(sql))));
    const query =
      'select id,company_id,source_label,source_label_translations_json from hr_schedule_plan';
    for (const row of [
      (await sqlite.execute(query)).rows[0],
      (await d1.prepare(query).all()).results[0],
    ])
      assert.deepEqual(
        [
          row.id,
          row.company_id,
          row.source_label,
          row.source_label_translations_json,
        ],
        ['old', 'tenant-a', 'Original', null]
      );
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
