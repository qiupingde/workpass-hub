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

test('0052 audits history atomically and strengthens new segment writes without enabling multi-segment', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-segment-audit-'));
  const sqlite = createClient({ url: `file:${join(dir, 'db.sqlite')}` });
  const d1 = process.env.HR_SEGMENT_AUDIT_D1 === '1';
  let proxy: any;
  try {
    if (d1) {
      const configPath = join(dir, 'wrangler.json');
      await writeFile(
        configPath,
        JSON.stringify({
          name: 'isolated-segment-audit',
          compatibility_date: '2025-01-01',
          d1_databases: [
            {
              binding: 'DB',
              database_name: 'isolated-segment-audit',
              database_id: '00000000-0000-0000-0000-000000000012',
            },
          ],
        })
      );
      const { getPlatformProxy } = await import('wrangler');
      proxy = await getPlatformProxy<{ DB: any }>({
        configPath,
        persist: { path: join(dir, 'd1') },
      });
      for (const file of await d1MigrationFiles()) {
        if (file >= '0052_leave_segment_integrity.sql') break;
        await proxy.env.DB.batch(
          (await readD1Migration(file)).map((s: string) =>
            proxy.env.DB.prepare(s)
          )
        );
      }
    } else
      await applyD1Migrations(sqlite, {
        until: '0052_leave_segment_integrity.sql',
      });
    const db = proxy?.env.DB;
    const batch = async (sqls: string[]) =>
      d1
        ? db.batch(sqls.map((s) => db.prepare(s)))
        : sqlite.batch(sqls, 'write');
    const rows = async (sql: string) =>
      d1
        ? (await db.prepare(sql).all()).results
        : (await sqlite.execute(sql)).rows;
    await batch([
      "insert into hr_company(id,name,created_at,updated_at) values('c','Synthetic C',1,1),('d','Synthetic D',1,1)",
      "insert into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','c','Synthetic','test',1,1),('pd','d','Synthetic D','test',1,1)",
      "insert into hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,created_at,updated_at) values('r','c','p','u','annual','2030-01-07','2030-01-08','Synthetic','pending',1,1)",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('s','r','c','2030-01-07',540,660,120)",
    ]);
    await batch([
      "insert into hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,created_at,updated_at) values('r2','c','pd','u','annual','2030-01-08','2030-01-08','Synthetic','pending',1,1)",
    ]);
    const originalHistory = JSON.stringify(
      await rows(
        "select * from hr_leave_segment where request_id='r' order by id"
      )
    );
    const migration = await readD1Migration('0052_leave_segment_integrity.sql');
    const corrupt = [
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('bad','r2','c','2030-01-08',540,600,60)",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('bad','r','d','2030-01-08',540,600,60)",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('bad','r','c','2030-01-08',540,600,600)",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('bad','r','c','2030-02-30',540,600,60)",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('bad','r','c','2030-01-09',540,600,60)",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('bad','r','c','2030-01-08',0.5,60,59.5)",
    ];
    for (const bad of corrupt) {
      await batch([bad]);
      await assert.rejects(() => batch(migration));
      assert.equal(
        (await rows("select id from hr_leave_segment where id='bad'")).length,
        1
      );
      assert.equal(
        (
          await rows(
            "select name from sqlite_master where name='_hr_leave_segment_0052_audit' or (type='trigger' and name like 'hr_leave_segment_%')"
          )
        ).length,
        0
      );
      await batch(["delete from hr_leave_segment where id='bad'"]);
    }
    await assert.rejects(() =>
      batch([...migration, 'INSERT INTO synthetic_missing_table VALUES (1)'])
    );
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where name='_hr_leave_segment_0052_audit' or (type='trigger' and name like 'hr_leave_segment_%')"
        )
      ).length,
      0
    );
    await batch(migration);
    assert.equal(
      JSON.stringify(
        await rows(
          "select * from hr_leave_segment where request_id='r' order by id"
        )
      ),
      originalHistory
    );
    assert.equal(
      (
        await rows(
          "select id from hr_leave_segment where id='s' and date='2030-01-07' and start_minute=540 and end_minute=660 and charge_minutes=120"
        )
      ).length,
      1
    );
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where type='index' and name='hr_leave_segment_request_date'"
        )
      ).length,
      1
    );
    for (const bad of corrupt) await assert.rejects(() => batch([bad]));
    await assert.rejects(() =>
      batch([
        "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('same','r','c','2030-01-07',720,780,60)",
      ])
    );
    await assert.rejects(() =>
      batch(["update hr_leave_segment set charge_minutes=600 where id='s'"])
    );
    await assert.rejects(() =>
      batch([
        "insert or replace into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('s','r','c','2030-01-07',540,660,120)",
      ])
    );
    await assert.rejects(() =>
      batch([
        "insert or replace into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('new-id','r','c','2030-01-07',720,780,60)",
      ])
    );
    await assert.rejects(() =>
      batch([
        "update hr_leave_segment set business_date='2030-01-07' where id='s'",
      ])
    );
    await assert.rejects(() =>
      batch(["update hr_leave_request set start_on='2030-01-08' where id='r'"])
    );
    await assert.rejects(() =>
      batch(["update hr_leave_request set company_id='d' where id='r'"])
    );
    await assert.rejects(() =>
      batch(["update hr_leave_request set person_id='pd' where id='r'"])
    );
    await assert.rejects(() =>
      batch(["update hr_person set company_id='d' where id='p'"])
    );
    await assert.rejects(() => batch(["delete from hr_person where id='p'"]));
    await assert.rejects(() =>
      batch(["update hr_company set id='e' where id='c'"])
    );
    await assert.rejects(() => batch(["delete from hr_company where id='c'"]));
    await assert.rejects(() =>
      batch([
        "insert or replace into hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,created_at,updated_at) values('r','c','p','u','annual','2030-01-07','2030-01-08','Synthetic','pending',1,1)",
      ])
    );
    await assert.rejects(() =>
      batch([
        "insert or replace into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','c','Synthetic','test',1,1)",
      ])
    );
    await assert.rejects(() =>
      batch([
        "insert or replace into hr_company(id,name,created_at,updated_at) values('c','Synthetic C',1,1)",
      ])
    );
    await assert.rejects(() =>
      batch(["delete from hr_leave_request where id='r'"])
    );
    await batch([
      "update hr_leave_request set end_on='2030-01-09' where id='r'",
    ]);
    await batch([
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('s2','r','c','2030-01-08',540,600,60)",
    ]);
    await assert.rejects(() => batch(migration));
    assert.equal(
      (await rows("select id from hr_leave_segment where request_id='r'"))
        .length,
      2
    );
    const beforeRollback = JSON.stringify(
      await rows(
        "select * from hr_leave_segment where request_id='r' order by id"
      )
    );
    const rollback = d1MigrationStatements(
      await readFile(
        'migrations/rollback/0052_leave_segment_integrity.sql',
        'utf8'
      )
    );
    await assert.rejects(() =>
      batch([...rollback, 'INSERT INTO synthetic_missing_table VALUES (1)'])
    );
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where type='trigger' and name='hr_leave_segment_integrity_insert'"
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
      beforeRollback
    );
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where type='trigger' and name like 'hr_leave_segment_%'"
        )
      ).length,
      0
    );
    assert.equal(
      (await rows("select id from hr_leave_segment where request_id='r'"))
        .length,
      2
    );
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where type='index' and name='hr_leave_segment_request_date'"
        )
      ).length,
      1
    );
    await batch([corrupt[0]]);
    await assert.rejects(() => batch(migration));
    assert.equal(
      (await rows("select id from hr_leave_segment where id='bad'")).length,
      1
    );
    await batch(["delete from hr_leave_segment where id='bad'"]);
    await batch(migration);
    assert.equal(
      (await rows("select id from hr_leave_segment where request_id='r'"))
        .length,
      2
    );
  } finally {
    await proxy?.dispose();
    await cleanupHrTest(dir, { $client: sqlite });
  }
});
