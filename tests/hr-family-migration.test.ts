import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('family migration preserves prior people and rolls back failures on SQLite and local D1', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-family-migration-')),
    url = `file:${join(dir, 'test.db')}`;
  const sqlite = createClient({ url });
  await applyD1Migrations(sqlite, { until: '0060_' });
  const dispose = await useLocalD1(dir, url),
    binding = (globalThis as any).__CF_ENV__.DB,
    migration = await readD1Migration('0060_family_records.sql');
  try {
    for (const [label, batch, rows] of [
      [
        'sqlite',
        (s: string[]) => sqlite.batch(s, 'write'),
        async (s: string) => (await sqlite.execute(s)).rows,
      ],
      [
        'd1',
        (s: string[]) =>
          binding.batch(s.map((v: string) => binding.prepare(v))),
        async (s: string) => (await binding.prepare(s).all()).results,
      ],
    ] as const) {
      await batch([
        "insert into hr_company(id,name,created_at,updated_at) values('c','Synthetic',1,1)",
        "insert into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','c','Synthetic','test',1,1)",
      ]);
      await assert.rejects(() =>
        batch([...migration, 'insert into no_such_table values (1)'])
      );
      assert.equal(
        (
          await rows(
            "select name from sqlite_master where name='hr_family_member'"
          )
        ).length,
        0
      );
      await batch(migration);
      assert.equal(
        (await rows("select id from hr_person where id='p'")).length,
        1
      );
      assert.equal((await rows('select * from hr_family_policy')).length, 0);
      await assert.rejects(() =>
        batch([
          "insert into hr_family_policy(company_id,enabled,version,updated_by,updated_at) values('c',2,1,'u',1)",
        ])
      );
      await assert.rejects(() =>
        batch([
          "insert into hr_family_member(id,company_id,person_id,payload_cipher,status,version,created_by,created_at,updated_at) values('f','c','p','enc:v1:test','unknown',1,'u',1,1)",
        ])
      );
      await assert.rejects(() =>
        batch([
          "insert into hr_family_member(id,company_id,person_id,payload_cipher,status,version,created_by,created_at,updated_at) values('f','c','p','plaintext','active',1,'u',1,1)",
        ])
      );
      assert.equal((await rows('pragma foreign_key_check')).length, 0);
      console.log(
        `${label}: legacy rows, default off, constraints and rollback verified`
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
