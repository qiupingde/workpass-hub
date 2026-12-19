import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('fixed-salary allocation migration preserves records and enforces source tenant and immutable history', async () => {
  for (const mode of ['sqlite', 'd1']) {
    const dir = await mkdtemp(join(tmpdir(), 'workpass-salary-allocation-'));
    const url = `file:${join(dir, 'test.db')}`;
    const client = createClient({ url });
    await applyD1Migrations(client, { until: '0074_' });
    const dispose = mode === 'd1' ? await useLocalD1(dir, url) : undefined;
    const binding = (globalThis as any).__CF_ENV__?.DB;
    const batch =
      mode === 'd1'
        ? (s: string[]) =>
            binding.batch(s.map((v: string) => binding.prepare(v)))
        : (s: string[]) => client.batch(s, 'write');
    const rows =
      mode === 'd1'
        ? async (s: string) => (await binding.prepare(s).all()).results
        : async (s: string) => (await client.execute(s)).rows;
    try {
      await batch([
        "insert into hr_company(id,name,created_at,updated_at) values('a','Synthetic A',1,1)",
        "insert into hr_company(id,name,created_at,updated_at) values('b','Synthetic B',1,1)",
        "insert into hr_person(id,company_id,full_name,status,created_by,created_at,updated_at) values('person','a','Synthetic employee','active','actor',1,1)",
        "insert into hr_payroll(id,company_id,person_id,period,gross_cents,status,created_by,created_at,updated_at) values('pay','a','person','2030-01',100,'draft','actor',1,1)",
        "insert into hr_payroll_calculation(id,company_id,person_id,payroll_id,revision,source_fingerprint,intent_fingerprint,input_json,source_json,result_json,created_by,created_at) values('calc','a','person','pay',1,printf('%064d',0),printf('%064d',0),'{}','{}','{}','actor',1)",
        "insert into hr_payroll_calculation_line(id,company_id,calculation_id,ordinal,component_key,type,category,amount_cents,line_json,source_keys_json) values('line','a','calc',0,'salary','earning','monthly_salary',100,'{}','[]')",
        "insert into hr_payroll_calculation_line(id,company_id,calculation_id,ordinal,component_key,type,category,amount_cents,line_json,source_keys_json) values('reimbursement','a','calc',1,'claim','earning','reimbursement',50,'{}','[]')",
      ]);
      const before = JSON.stringify(await rows('select * from hr_payroll'));
      await batch(await readD1Migration('0074_project_salary_allocation.sql'));
      assert.equal(
        JSON.stringify(await rows('select * from hr_payroll')),
        before
      );
      const insert = (
        id: string,
        company: string,
        line: string,
        revision: number
      ) =>
        `insert into hr_project_salary_allocation(id,company_id,payroll_id,calculation_id,line_id,revision,status,source_json,allocations_json,created_by,created_at) values('${id}','${company}','pay','calc','${line}',${revision},'active','{}','[]','actor',1)`;
      await assert.rejects(batch([insert('bad-tenant', 'b', 'line', 1)]));
      await assert.rejects(
        batch([insert('bad-category', 'a', 'reimbursement', 1)])
      );
      await batch([insert('one', 'a', 'line', 1)]);
      await assert.rejects(batch([insert('duplicate', 'a', 'line', 2)]));
      await assert.rejects(
        batch(["delete from hr_project_salary_allocation where id='one'"])
      );
      await assert.rejects(
        batch([
          "update hr_project_salary_allocation set allocations_json='[1]' where id='one'",
        ])
      );
      await batch([
        "update hr_project_salary_allocation set status='superseded' where id='one'",
        insert('two', 'a', 'line', 2),
      ]);
      assert.equal(
        (
          await rows(
            "select id from hr_project_salary_allocation where status='active'"
          )
        )[0].id,
        'two'
      );
      assert.equal((await rows('pragma foreign_key_check')).length, 0);
    } finally {
      await dispose?.();
      client.close();
      await cleanupHrTest(dir);
    }
  }
});
