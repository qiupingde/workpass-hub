import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('reassignment foundation preserves existing requests and constrains duplicate history', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-leave-reassignment-'));
  const url = `file:${join(dir, 'test.db')}`;
  const sqlite = createClient({ url });
  await applyD1Migrations(sqlite, { until: '0071_' });
  const dispose = await useLocalD1(dir, url);
  const binding = (globalThis as any).__CF_ENV__.DB;
  const migration = await readD1Migration(
    '0071_leave_reassignment_foundation.sql'
  );
  try {
    for (const [label, batch, query] of [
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
        "insert into hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,version,created_at,updated_at) values('r','c','p','applicant','annual','2030-01-07','2030-01-07','test','pending',1,1,1)",
        ...['a', 'b', 'd'].map(
          (id) =>
            `insert into hr_leave_approval_task(id,company_id,request_id,step_index,user_id,user_name,selector_kind) values('${id}','c','r',0,'user-${id}','Synthetic','users')`
        ),
      ]);
      await assert.rejects(() =>
        batch([...migration, 'insert into no_such_table values(1)'])
      );
      assert.equal(
        (
          await query(
            "select name from sqlite_master where name='hr_leave_task_reassignment'"
          )
        ).length,
        0
      );
      await batch(migration);
      assert.equal(
        (await query("select status from hr_leave_request where id='r'"))[0]
          .status,
        'pending'
      );
      assert.equal(
        (
          await query(
            "select id from hr_leave_approval_task where request_id='r'"
          )
        ).length,
        3
      );
      const insert = (
        id: string,
        from: string,
        to: string,
        version: number,
        key: string,
        reason = 'Unavailable'
      ) =>
        `insert into hr_leave_task_reassignment(id,company_id,request_id,step_index,from_task_id,to_task_id,actor_id,reason,request_version,request_key,created_at) values('${id}','c','r',0,'${from}','${to}','manager','${reason}',${version},'${key}',1)`;
      await batch([insert('one', 'a', 'b', 1, 'request-key-one')]);
      for (const statement of [
        insert('duplicate-from', 'a', 'd', 2, 'request-key-two'),
        insert('duplicate-to', 'd', 'b', 2, 'request-key-two'),
        insert('duplicate-version', 'b', 'd', 1, 'request-key-two'),
        insert('duplicate-key', 'b', 'd', 2, 'request-key-one'),
        insert('same-task', 'b', 'b', 2, 'request-key-two'),
        insert('empty-reason', 'b', 'd', 2, 'request-key-two', ' '),
      ])
        await assert.rejects(() => batch([statement]));
      await batch([insert('two', 'b', 'd', 2, 'request-key-two')]);
      assert.equal(
        (await query('select id from hr_leave_task_reassignment')).length,
        2
      );
      console.log(
        `${label}: migration rollback, preserved request and chain constraints verified`
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
