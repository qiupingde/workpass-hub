import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('split plan draft migration preserves payroll and enforces one open draft', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-plan-draft-')),
    url = `file:${join(dir, 'test.db')}`,
    sqlite = createClient({ url });
  await applyD1Migrations(sqlite, { until: '0067_' });
  const dispose = await useLocalD1(dir, url),
    binding = (globalThis as any).__CF_ENV__.DB,
    migration = await readD1Migration('0067_payroll_split_plan_drafts.sql');
  try {
    for (const [name, batch, query] of [
      [
        'sqlite',
        (s: string[]) => sqlite.batch(s, 'write'),
        async (s: string) => (await sqlite.execute(s)).rows,
      ],
      [
        'd1',
        (s: string[]) =>
          binding.batch(s.map((x: string) => binding.prepare(x))),
        async (s: string) => (await binding.prepare(s).all()).results,
      ],
    ] as const) {
      await batch([
        "insert into hr_company(id,name,created_at,updated_at) values('c','Synthetic',1,1)",
        "insert into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','c','Synthetic','test',1,1)",
        "insert into hr_payroll(id,company_id,person_id,period,gross_cents,created_by,created_at,updated_at) values('pay','c','p','2031-01',10000,'test',1,1)",
        "insert into hr_payroll_split_rule(id,company_id,person_id,rule_key,revision,starts_on,lines_json,accounts_json,created_by,created_at,updated_at) values('rule','c','p','k',1,'2031-01-01','[]','[]','test',1,1)",
      ]);
      await assert.rejects(() =>
        batch([...migration, 'insert into nonexistent_table values(1)'])
      );
      assert.equal(
        (
          await query(
            "select name from sqlite_master where type='table' and name='hr_payroll_split_plan'"
          )
        ).length,
        0
      );
      await batch(migration);
      const insert = (id: string, amount: number) =>
        `insert into hr_payroll_split_plan(id,company_id,person_id,payroll_id,payroll_version,rule_id,rule_version,rule_revision,payment_on,amount_cents,snapshot_json,created_by,created_at,updated_at) values('${id}','c','p','pay',1,'rule',1,1,'2031-01-01',${amount},'{}','test',1,1)`;
      await batch([insert('a', 5000)]);
      await assert.rejects(() => batch([insert('b', 5000)]));
      await assert.rejects(() =>
        batch(["update hr_payroll_split_plan set amount_cents=0 where id='a'"])
      );
      await batch([
        "update hr_payroll_split_plan set status='cancelled' where id='a'",
        insert('b', 5000),
      ]);
      assert.equal(
        (await query('select id from hr_payroll_split_plan')).length,
        2
      );
      assert.equal(
        (await query("select id from hr_payroll where id='pay'")).length,
        1
      );
      await batch([
        'drop table hr_payroll_split_plan',
        "delete from hr_payroll_split_rule where id='rule'",
        "delete from hr_payroll where id='pay'",
        "delete from hr_person where id='p'",
        "delete from hr_company where id='c'",
      ]);
      console.log(
        `${name}: payroll preserved; migration rollback and one open draft verified`
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
