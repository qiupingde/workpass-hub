import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('split rule migration retains existing people and enforces immutable revision head', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-split-rules-'));
  const url = `file:${join(dir, 'test.db')}`;
  const sqlite = createClient({ url });
  await applyD1Migrations(sqlite, { until: '0066_' });
  const dispose = await useLocalD1(dir, url),
    binding = (globalThis as any).__CF_ENV__.DB;
  const migration = await readD1Migration('0066_payroll_split_rules.sql');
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
      ]);
      await assert.rejects(() =>
        batch([...migration, 'insert into nonexistent_table values (1)'])
      );
      assert.equal(
        (
          await query(
            "select name from sqlite_master where type='table' and name='hr_payroll_split_rule'"
          )
        ).length,
        0
      );
      await batch(migration);
      await batch([
        "insert into hr_payroll_split_rule(id,company_id,person_id,rule_key,revision,starts_on,lines_json,accounts_json,created_by,created_at,updated_at) values('r1','c','p','k',1,'2031-01-01','[]','[]','test',1,1)",
      ]);
      await assert.rejects(() =>
        batch([
          "insert into hr_payroll_split_rule(id,company_id,person_id,rule_key,revision,starts_on,lines_json,accounts_json,created_by,created_at,updated_at) values('r2','c','p','k',2,'2031-01-01','[]','[]','test',1,1)",
        ])
      );
      await assert.rejects(() =>
        batch(["update hr_payroll_split_rule set is_current=2 where id='r1'"])
      );
      await batch([
        "update hr_payroll_split_rule set is_current=0 where id='r1'",
        "insert into hr_payroll_split_rule(id,company_id,person_id,rule_key,revision,starts_on,lines_json,accounts_json,created_by,created_at,updated_at) values('r2','c','p','k',2,'2031-01-01','[]','[]','test',1,1)",
      ]);
      assert.equal(
        (await query('select id from hr_payroll_split_rule')).length,
        2
      );
      assert.equal(
        (await query("select id from hr_person where id='p'")).length,
        1
      );
      await batch([
        'drop table hr_payroll_split_rule',
        "delete from hr_person where id='p'",
        "delete from hr_company where id='c'",
      ]);
      console.log(
        `${name}: existing person preserved; migration rollback and unique revision head verified`
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
