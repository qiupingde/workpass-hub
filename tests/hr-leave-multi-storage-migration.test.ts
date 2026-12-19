import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import {
  applyD1Migrations,
  d1MigrationFiles,
  d1MigrationStatements,
  readD1Migration,
} from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0053 preserves fixed history, refuses unsafe upgrades and supports atomic rollback', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-multi-storage-'));
  const sqlite = createClient({ url: `file:${join(dir, 'db.sqlite')}` });
  const d1 = process.env.HR_MULTI_STORAGE_D1 === '1';
  let proxy: any;
  try {
    if (d1) {
      const config = join(dir, 'wrangler.json');
      await writeFile(
        config,
        JSON.stringify({
          name: 'isolated-multi-storage',
          compatibility_date: '2025-01-01',
          d1_databases: [
            {
              binding: 'DB',
              database_name: 'isolated-multi-storage',
              database_id: '00000000-0000-0000-0000-000000000013',
            },
          ],
        })
      );
      const { getPlatformProxy } = await import('wrangler');
      proxy = await getPlatformProxy<{ DB: any }>({
        configPath: config,
        persist: { path: join(dir, 'd1') },
      });
      for (const file of await d1MigrationFiles()) {
        if (file >= '0053_leave_segment_multi_storage.sql') break;
        await proxy.env.DB.batch(
          (await readD1Migration(file)).map((s) => proxy.env.DB.prepare(s))
        );
      }
    } else
      await applyD1Migrations(sqlite, {
        until: '0053_leave_segment_multi_storage.sql',
      });
    const binding = proxy?.env.DB;
    const batch = async (sqls: string[]) =>
      d1
        ? binding.batch(sqls.map((s) => binding.prepare(s)))
        : sqlite.batch(sqls, 'write');
    const rows = async (sql: string) =>
      d1
        ? (await binding.prepare(sql).all()).results
        : (await sqlite.execute(sql)).rows;
    await batch([
      "insert into hr_company(id,name,created_at,updated_at) values('c','Synthetic',1,1)",
      "insert into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','c','Synthetic','test',1,1)",
      "insert into hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,created_at,updated_at) values('r','c','p','u','annual','2030-01-07','2030-01-08','Synthetic','pending',1,1)",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('s','r','c','2030-01-07',540,660,120)",
    ]);
    const initial = JSON.stringify(
      await rows(
        "select * from hr_leave_segment where request_id='r' order by id"
      )
    );
    const m = await readD1Migration('0053_leave_segment_multi_storage.sql');
    const guard = (
      await readD1Migration('0052_leave_segment_integrity.sql')
    ).find((s) =>
      /^CREATE TRIGGER hr_leave_segment_integrity_insert/i.test(s)
    )!;
    await batch(['DROP TRIGGER hr_leave_segment_integrity_insert']);
    await assert.rejects(() => batch(m));
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where name='_hr_leave_segment_0053_audit' or name='hr_leave_segment_request_date_start'"
        )
      ).length,
      0
    );
    await batch([
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('bad','r','c','2030-01-08',540,600,600)",
      guard,
    ]);
    await assert.rejects(() => batch(m));
    assert.equal(
      (await rows("select id from hr_leave_segment where id='bad'")).length,
      1
    );
    await batch(["delete from hr_leave_segment where id='bad'"]);
    await assert.rejects(() =>
      batch([...m, 'INSERT INTO synthetic_missing_table VALUES (1)'])
    );
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where name='_hr_leave_segment_0053_audit' or name='hr_leave_segment_request_date_start'"
        )
      ).length,
      0
    );
    await batch(m);
    assert.equal(
      JSON.stringify(
        await rows(
          "select * from hr_leave_segment where request_id='r' order by id"
        )
      ),
      initial
    );
    const indexes = await rows(
      "select name,sql from sqlite_master where type='index' and name in ('hr_leave_segment_request_date','hr_leave_segment_request_date_start') order by name"
    );
    assert.equal(indexes.length, 2);
    assert.match(String(indexes[0].sql), /where\s+business_date\s+is\s+null/i);
    for (const sql of [
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('same','r','c','2030-01-07',720,780,60)",
      "insert or replace into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('same','r','c','2030-01-07',720,780,60)",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('s','r','c','2030-01-07',540,660,120) on conflict(id) do update set charge_minutes=excluded.charge_minutes",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('s','r','c','2030-01-07',540,660,120) on conflict do nothing",
      "update hr_leave_segment set business_date='2030-01-07' where id='s'",
    ])
      await assert.rejects(() => batch([sql]));
    // A partial unique index does not satisfy the old unqualified SQL conflict
    // target. The shipped API uses plain INSERT; external direct-SQL clients
    // must be inventoried before deploying this migration.
    await assert.rejects(() =>
      batch([
        "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('external','r','c','2030-01-08',540,600,60) on conflict(request_id,date) do nothing",
      ])
    );
    await batch([
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('s2','r','c','2030-01-08',540,600,60)",
    ]);
    await assert.rejects(() =>
      batch([
        "update hr_leave_segment set date='2030-01-07',start_minute=720,end_minute=780,charge_minutes=60 where id='s2'",
      ])
    );
    const saved = JSON.stringify(
      await rows(
        "select * from hr_leave_segment where request_id='r' order by id"
      )
    );
    const rollback = d1MigrationStatements(
      await readFile(
        'migrations/rollback/0053_leave_segment_multi_storage.sql',
        'utf8'
      )
    );
    await assert.rejects(() =>
      batch([...rollback, 'INSERT INTO synthetic_missing_table VALUES (1)'])
    );
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where name='hr_leave_segment_request_date_start'"
        )
      ).length,
      1
    );
    await batch(rollback);
    assert.equal(
      JSON.stringify(
        await rows(
          "select * from hr_leave_segment where request_id='r' order by id"
        )
      ),
      saved
    );
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where name='hr_leave_segment_request_date_start'"
        )
      ).length,
      0
    );
    await batch(m);
    assert.equal(
      JSON.stringify(
        await rows(
          "select * from hr_leave_segment where request_id='r' order by id"
        )
      ),
      saved
    );
  } finally {
    await proxy?.dispose();
    await cleanupHrTest(dir, { $client: sqlite });
  }
});
