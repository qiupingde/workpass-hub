import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0047 preserves legacy hashes and atomically creates the tenant fingerprint index', async () => {
  const dir = await mkdtemp(
    join(tmpdir(), 'workpass-face-canonical-migration-')
  );
  const url = `file:${dir}/test.db`,
    sqlite = createClient({ url });
  await sqlite.executeMultiple(`create table hr_face_attempt(id text primary key, company_id text not null, image_hash text);
    create table failure_guard(value text not null);`);
  const dispose = await (
    await import('./helpers/local-d1')
  ).useLocalD1(dir, url);
  const d1 = (globalThis as any).__CF_ENV__.DB;
  try {
    const insert =
      "insert into hr_face_attempt values('legacy','tenant-a','old-byte-hash')";
    await sqlite.execute(insert);
    await d1.prepare(insert).run();
    const migration = (
      await readFile(
        'migrations/d1/0047_face_canonical_fingerprint.sql',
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
    const sqliteColumns = await sqlite.execute(
      'pragma table_info(hr_face_attempt)'
    );
    const d1Columns = await d1
      .prepare('pragma table_info(hr_face_attempt)')
      .all();
    assert.ok(
      !sqliteColumns.rows.some((r) => r.name === 'canonical_image_hash')
    );
    assert.ok(
      !d1Columns.results.some((r: any) => r.name === 'canonical_image_hash')
    );
    await sqlite.batch(migration, 'write');
    await d1.batch(migration.map((sql) => d1.prepare(sql)));
    await assert.rejects(sqlite.batch(migration, 'write'));
    await assert.rejects(d1.batch(migration.map((sql) => d1.prepare(sql))));
    const query =
      'select id,company_id,image_hash,canonical_image_hash from hr_face_attempt';
    for (const row of [
      (await sqlite.execute(query)).rows[0],
      (await d1.prepare(query).all()).results[0],
    ])
      assert.deepEqual(
        [row.id, row.company_id, row.image_hash, row.canonical_image_hash],
        ['legacy', 'tenant-a', 'old-byte-hash', null]
      );
    const indexSql =
      "select sql from sqlite_master where type='index' and name='hr_face_attempt_canonical_image'";
    for (const row of [
      (await sqlite.execute(indexSql)).rows[0],
      (await d1.prepare(indexSql).all()).results[0],
    ])
      assert.match(String(row.sql), /company_id\s*,\s*canonical_image_hash/i);
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
