import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0048 retains old team names and does not backfill translations', async () => {
  const dir = await mkdtemp(
    join(tmpdir(), 'workpass-team-translation-migration-')
  );
  const url = `file:${dir}/test.db`,
    sqlite = createClient({ url });
  await sqlite.executeMultiple(
    `create table hr_schedule_team(id text primary key, company_id text not null, name text not null); create table failure_guard(value text not null);`
  );
  const dispose = await (
    await import('./helpers/local-d1')
  ).useLocalD1(dir, url);
  const d1 = (globalThis as any).__CF_ENV__.DB;
  try {
    const insert =
      "insert into hr_schedule_team values('old','tenant-a','Original')";
    await sqlite.execute(insert);
    await d1.prepare(insert).run();
    const migration = (
      await readFile(
        'migrations/d1/0048_roster_team_name_translations.sql',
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
      'select id,company_id,name,name_translations_json from hr_schedule_team';
    for (const row of [
      (await sqlite.execute(query)).rows[0],
      (await d1.prepare(query).all()).results[0],
    ])
      assert.deepEqual(
        [row.id, row.company_id, row.name, row.name_translations_json],
        ['old', 'tenant-a', 'Original', null]
      );
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
