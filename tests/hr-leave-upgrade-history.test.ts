import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { d1MigrationFiles, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('leave upgrades preserve existing segments and stop on invalid history', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-leave-upgrade-'));
  const sqlite = createClient({ url: `file:${join(dir, 'db.sqlite')}` });
  const useD1 = process.env.HR_LEAVE_UPGRADE_D1 === '1';
  let proxy: any;
  try {
    if (useD1) {
      const configPath = join(dir, 'wrangler.json');
      await writeFile(
        configPath,
        JSON.stringify({
          name: 'isolated-leave-upgrade',
          compatibility_date: '2025-01-01',
          d1_databases: [
            {
              binding: 'DB',
              database_name: 'isolated-leave-upgrade',
              database_id: '00000000-0000-0000-0000-000000000014',
            },
          ],
        })
      );
      const { getPlatformProxy } = await import('wrangler');
      proxy = await getPlatformProxy<{ DB: any }>({
        configPath,
        persist: { path: join(dir, 'd1') },
      });
    }
    const db = proxy?.env.DB;
    const batch = (sqls: string[]) =>
      useD1
        ? db.batch(sqls.map((sql) => db.prepare(sql)))
        : sqlite.batch(sqls, 'write');
    const rows = async (sql: string) =>
      useD1
        ? (await db.prepare(sql).all()).results
        : (await sqlite.execute(sql)).rows;
    const files = await d1MigrationFiles();
    for (const file of files.filter((f) => f < '0050_'))
      await batch(await readD1Migration(file));
    await batch([
      "insert into hr_company(id,name,created_at,updated_at) values('c','Synthetic',1,1)",
      "insert into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','c','Synthetic','test',1,1)",
      "insert into hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,created_at,updated_at) values('r','c','p','u','annual','2030-01-07','2030-01-08','Synthetic','pending',1,1)",
      "insert into hr_leave_policy(id,company_id,key,revision,definition_json,created_at,updated_at,created_by,code) values('policy','c','annual',1,'{}',1,1,'test','ANNUAL')",
      "insert into hr_leave_balance(id,company_id,person_id,policy_key,year,granted_minutes,reserved_minutes,updated_at) values('balance','c','p','annual',2030,480,120,1)",
      `insert into hr_leave_managed_request(request_id,company_id,policy_id,policy_key,policy_name,balance_id,step_count,duration_minutes,unit,year,snapshot_json) values('r','c','policy','annual','Annual','balance',1,120,'minute',2030,'{"synthetic":true}')`,
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('s','r','c','2030-01-07',540,660,120)",
    ]);
    const before = JSON.stringify(
      await rows(
        "select id,request_id,company_id,date,start_minute,end_minute,charge_minutes from hr_leave_segment where id='s'"
      )
    );
    for (const file of files.filter((f) => f >= '0050_' && f < '0052_'))
      await batch(await readD1Migration(file));
    await batch([
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('bad','r','c','2030-01-08',540,600,30)",
    ]);
    const audit = await readD1Migration('0052_leave_segment_integrity.sql');
    await assert.rejects(() => batch(audit));
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where name='_hr_leave_segment_0052_audit' or name='hr_leave_segment_integrity_insert'"
        )
      ).length,
      0
    );
    await batch(["delete from hr_leave_segment where id='bad'"]);
    await batch(audit);
    await batch(await readD1Migration('0053_leave_segment_multi_storage.sql'));
    assert.equal(
      JSON.stringify(
        await rows(
          "select id,request_id,company_id,date,start_minute,end_minute,charge_minutes from hr_leave_segment where id='s'"
        )
      ),
      before
    );
    assert.equal(
      (await rows("select business_date from hr_leave_segment where id='s'"))[0]
        .business_date,
      null
    );
    const managed = (
      await rows(
        "select calculation_mode,snapshot_json,duration_minutes,balance_id from hr_leave_managed_request where request_id='r'"
      )
    )[0];
    assert.deepEqual(
      [
        managed.calculation_mode,
        managed.snapshot_json,
        managed.duration_minutes,
        managed.balance_id,
      ],
      ['fixed', '{"synthetic":true}', 120, 'balance']
    );
    assert.equal(
      (
        await rows(
          "select reserved_minutes from hr_leave_balance where id='balance'"
        )
      )[0].reserved_minutes,
      120
    );
    await assert.rejects(() =>
      batch([
        "update hr_leave_managed_request set calculation_mode='roster' where request_id='r'",
      ])
    );
    await assert.rejects(() =>
      batch([
        "update hr_leave_segment set business_date='2030-01-07' where id='s'",
      ])
    );
  } finally {
    sqlite.close();
    await proxy?.dispose();
    await cleanupHrTest(dir);
  }
});
