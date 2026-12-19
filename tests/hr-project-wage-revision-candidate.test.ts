import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import {
  applyD1Migrations,
  d1MigrationStatements,
} from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

const sources = [
  'hr_payroll',
  'hr_payroll_calculation',
  'hr_payroll_calculation_line',
  'hr_payroll_source_claim',
  'hr_payroll_lineage',
  'hr_payroll_window',
  'hr_project_salary_allocation',
  'hr_timesheet',
  'hr_project_time_allocation',
  'hr_payroll_component_allocation',
  'hr_payroll_month_component',
  'hr_assignment',
  'hr_person',
  'hr_employee_login',
  'hr_person_self_access',
  'hr_membership',
  'hr_tenant_role_policy',
  'hr_project_cost_project',
  'hr_project_cost_group',
  'hr_project_cost_project_group',
  'hr_project_cost_job',
  'hr_site',
];

test('review-only revision triggers track source changes and rollback by tenant on SQLite and D1', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-wage-revision-'));
  const url = `file:${join(dir, 'test.db')}`;
  const client = createClient({ url });
  await client.batch(
    [
      `create table hr_company(id text primary key not null, name text not null, uen text not null, cpf_number text not null, timezone text not null, currency text not null, version integer not null, updated_at integer not null)`,
      ...sources.map((name) =>
        name === 'hr_payroll_calculation_line'
          ? `create table ${name}(id text primary key not null, company_id text not null, value text not null default '', calculation_id text, ordinal integer, component_key text)`
          : `create table ${name}(id text primary key not null, company_id text not null, value text not null default '')`
      ),
      'create unique index test_line_ordinal on hr_payroll_calculation_line(calculation_id,ordinal)',
      'create unique index test_line_component on hr_payroll_calculation_line(calculation_id,component_key)',
    ],
    'write'
  );
  const dispose = await useLocalD1(dir, url);
  const binding = (globalThis as any).__CF_ENV__.DB;
  const migration = d1MigrationStatements(
    await readFile(
      'migrations/candidates/project_wage_revision_review.sql',
      'utf8'
    )
  );
  try {
    for (const [batch, rows] of [
      [
        (s: string[]) => client.batch(s, 'write'),
        async (s: string) => (await client.execute(s)).rows,
      ],
      [
        (s: string[]) =>
          binding.batch(s.map((v: string) => binding.prepare(v))),
        async (s: string) => (await binding.prepare(s).all()).results,
      ],
    ] as const) {
      await batch([
        "insert into hr_company values('a','Synthetic A','','','Asia/Singapore','SGD',1,1)",
        "insert into hr_company values('b','Synthetic B','','','Asia/Singapore','SGD',1,1)",
      ]);
      await batch(migration);
      await batch([
        "insert into hr_project_wage_revision(company_id,revision) values('a',0)",
      ]);
      const originalEpoch = String(
        (
          await rows(
            "select epoch from hr_project_wage_revision where company_id='a'"
          )
        )[0]?.epoch
      );
      assert.match(originalEpoch, /^[0-9a-f]{32}$/);
      const version = async (id: string) =>
        Number(
          (
            await rows(
              `select coalesce((select revision from hr_project_wage_revision where company_id='${id}'),0) as v`
            )
          )[0]?.v
        );
      let a = 0,
        b = 0;
      assert.equal(await version('a'), a);
      assert.equal(await version('b'), b);
      for (const name of sources) {
        await batch([`insert into ${name}(id,company_id) values('row','a')`]);
        assert.equal(await version('a'), ++a, `${name}:insert`);
        assert.equal(await version('b'), b, `${name}:unrelated`);
        if (name !== 'hr_person_self_access') {
          await assert.rejects(() =>
            batch([
              `insert or replace into ${name}(id,company_id) values('row','b')`,
            ])
          );
          assert.equal(await version('a'), a, `${name}:replace-old`);
          assert.equal(await version('b'), b, `${name}:replace-new`);
          assert.equal(
            (await rows(`select company_id from ${name} where id='row'`))[0]
              ?.company_id,
            'a'
          );
        }
        await batch([`update ${name} set value='changed' where id='row'`]);
        assert.equal(await version('a'), ++a, `${name}:update`);
        await batch([`update ${name} set company_id='b' where id='row'`]);
        assert.equal(await version('a'), ++a, `${name}:move-old`);
        assert.equal(await version('b'), ++b, `${name}:move-new`);
        await batch([`delete from ${name} where id='row'`]);
        assert.equal(await version('b'), ++b, `${name}:delete`);
      }
      // REPLACE silently deletes conflicting rows without DELETE triggers on
      // ordinary SQLite connections. Neither id nor global line-key clashes
      // may move a previously read source into another tenant.
      await batch([
        "insert into hr_person(id,company_id) values('replace-person','a')",
      ]);
      const beforeReplace = await version('a');
      await assert.rejects(
        () =>
          batch([
            "insert or replace into hr_person(id,company_id) values('replace-person','b')",
          ]),
        /cross-company replacement/i
      );
      assert.equal(await version('a'), beforeReplace);
      assert.equal(
        (
          await rows(
            "select company_id from hr_person where id='replace-person'"
          )
        )[0]?.company_id,
        'a'
      );
      await batch([
        "insert into hr_payroll_calculation_line(id,company_id,calculation_id,ordinal,component_key) values('line-a','a','calc-a',0,'base')",
      ]);
      const beforeLineReplace = await version('a');
      await assert.rejects(
        () =>
          batch([
            "insert or replace into hr_payroll_calculation_line(id,company_id,calculation_id,ordinal,component_key) values('line-b','b','calc-a',0,'other')",
          ]),
        /cross-company replacement/i
      );
      await assert.rejects(
        () =>
          batch([
            "insert or replace into hr_payroll_calculation_line(id,company_id,calculation_id,ordinal,component_key) values('line-c','b','calc-a',1,'base')",
          ]),
        /cross-company replacement/i
      );
      assert.equal(await version('a'), beforeLineReplace);
      assert.equal(
        (
          await rows(
            "select company_id from hr_payroll_calculation_line where id='line-a'"
          )
        )[0]?.company_id,
        'a'
      );
      await batch([
        "delete from hr_person where id='replace-person'",
        "delete from hr_payroll_calculation_line where id='line-a'",
      ]);
      a += 4;
      await batch([
        "insert into hr_person(id,company_id,value) values('same-person','a','before')",
      ]);
      assert.equal(await version('a'), ++a);
      await batch([
        "insert or replace into hr_person(id,company_id,value) values('same-person','a','after')",
      ]);
      assert.ok((await version('a')) > a);
      a = await version('a');
      assert.equal(
        (await rows("select value from hr_person where id='same-person'"))[0]
          ?.value,
        'after'
      );
      await batch(["delete from hr_person where id='same-person'"]);
      assert.equal(await version('a'), ++a);
      await batch(["update hr_company set id=id,uen=uen where id='a'"]);
      assert.equal(
        await version('a'),
        a,
        'no-op company guards must not invalidate'
      );
      await batch([
        "update hr_company set timezone='UTC',version=version+1 where id='a'",
      ]);
      assert.equal(await version('a'), ++a, 'company settings update');
      await assert.rejects(() =>
        batch([
          "insert into hr_payroll(id,company_id) values('rollback','a')",
          "insert into hr_company values('b','Duplicate','','','UTC','SGD',1,1)",
        ])
      );
      assert.equal(await version('a'), a, 'rollback must revert marker');
      assert.equal(
        (await rows("select id from hr_payroll where id='rollback'")).length,
        0
      );
      assert.equal(
        String(
          (
            await rows(
              "select epoch from hr_project_wage_revision where company_id='a'"
            )
          )[0]?.epoch
        ),
        originalEpoch
      );
      await batch([
        "delete from hr_project_wage_revision where company_id='a'",
        "insert into hr_project_wage_revision(company_id,revision) values('a',0)",
      ]);
      assert.notEqual(
        String(
          (
            await rows(
              "select epoch from hr_project_wage_revision where company_id='a'"
            )
          )[0]?.epoch
        ),
        originalEpoch
      );
      const triggers = await rows(
        "select name from sqlite_master where type='trigger' and name like 'hr_wage_rev_%'"
      );
      assert.equal(triggers.length, sources.length * 3 + 1);
      assert.equal(
        (
          await rows(
            "select name from sqlite_master where type='trigger' and name like 'hr_wage_cross_tenant_%'"
          )
        ).length,
        sources.length - 1
      );
    }
  } finally {
    await dispose();
    client.close();
    await cleanupHrTest(dir);
  }
});

test('review-only revision triggers install on the migrated schema and follow actual payroll and time writes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-wage-revision-real-'));
  const url = `file:${join(dir, 'test.db')}`;
  const client = createClient({ url });
  await applyD1Migrations(client);
  const dispose = await useLocalD1(dir, url);
  const binding = (globalThis as any).__CF_ENV__.DB;
  const migration = d1MigrationStatements(
    await readFile(
      'migrations/candidates/project_wage_revision_review.sql',
      'utf8'
    )
  );
  try {
    for (const [batch, rows] of [
      [
        (s: string[]) => client.batch(s, 'write'),
        async (s: string) => (await client.execute(s)).rows,
      ],
      [
        (s: string[]) =>
          binding.batch(s.map((v: string) => binding.prepare(v))),
        async (s: string) => (await binding.prepare(s).all()).results,
      ],
    ] as const) {
      for (const name of sources) {
        const columns = await rows(`pragma table_info(${name})`);
        assert.ok(
          columns.some(
            (c: any) => c.name === 'company_id' && Number(c.notnull) === 1
          ),
          name
        );
      }
      await batch(migration);
      await batch([
        "insert into hr_company(id,name,created_at,updated_at) values('a','Synthetic A',1,1)",
        "insert into hr_company(id,name,created_at,updated_at) values('b','Synthetic B',1,1)",
        "insert into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','a','Synthetic person','qa',1,1)",
        "insert into hr_site(id,company_id,name,created_at,updated_at) values('s','a','Synthetic site',1,1)",
        "insert into hr_payroll(id,company_id,person_id,period,gross_cents,status,created_by,created_at,updated_at) values('pay','a','p','2030-03',0,'draft','qa',1,1)",
        "insert into hr_timesheet(id,company_id,person_id,site_id,date,normal_minutes,created_by,created_at,updated_at) values('time','a','p','s','2030-03-01',60,'qa',1,1)",
      ]);
      const version = async (id: string) =>
        Number(
          (
            await rows(
              `select coalesce((select revision from hr_project_wage_revision where company_id='${id}'),0) as v`
            )
          )[0]?.v
        );
      const initial = await version('a');
      assert.equal(initial, 4);
      assert.equal(await version('b'), 0);
      await assert.rejects(() =>
        batch([
          "insert or replace into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','b','Synthetic replacement','qa',1,1)",
        ])
      );
      assert.equal(await version('a'), initial);
      assert.equal(await version('b'), 0);
      assert.equal(
        (await rows("select company_id from hr_person where id='p'"))[0]
          ?.company_id,
        'a'
      );
      await batch(["update hr_company set id=id,uen=uen where id='a'"]);
      assert.equal(await version('a'), initial);
      await batch([
        "update hr_timesheet set normal_minutes=61 where id='time'",
      ]);
      await batch(["update hr_payroll set status='approved' where id='pay'"]);
      assert.equal(await version('a'), initial + 2);
      assert.equal(await version('b'), 0);
      await assert.rejects(() =>
        batch([
          "update hr_timesheet set normal_minutes=62 where id='time'",
          "insert into hr_payroll(id,company_id,person_id,period,gross_cents,created_by,created_at,updated_at) values('pay','a','p','2030-03',0,'qa',1,1)",
        ])
      );
      assert.equal(await version('a'), initial + 2);
      assert.equal(
        Number(
          (
            await rows(
              "select normal_minutes from hr_timesheet where id='time'"
            )
          )[0]?.normal_minutes
        ),
        61
      );
      // hr_site has no company foreign key in the migrated schema. Removing
      // such an orphan after its company is gone must not recreate a marker.
      await batch([
        "insert into hr_company(id,name,created_at,updated_at) values('orphan-company','Synthetic orphan company',1,1)",
        "insert into hr_site(id,company_id,name,created_at,updated_at) values('orphan-site','orphan-company','Synthetic orphan site',1,1)",
        "insert into hr_site(id,company_id,name,created_at,updated_at) values('orphan-move','orphan-company','Synthetic orphan move',1,1)",
        "delete from hr_company where id='orphan-company'",
      ]);
      await batch(["delete from hr_site where id='orphan-site'"]);
      assert.equal(
        (await rows("select id from hr_site where id='orphan-site'")).length,
        0
      );
      assert.equal(
        (
          await rows(
            "select company_id from hr_project_wage_revision where company_id='orphan-company'"
          )
        ).length,
        0
      );
      const beforeMove = await version('b');
      await batch(["update hr_site set company_id='b' where id='orphan-move'"]);
      assert.equal(await version('b'), beforeMove + 1);
      await assert.rejects(() =>
        batch([
          "update hr_site set company_id='missing' where id='orphan-move'",
        ])
      );
      assert.equal(
        (await rows("select company_id from hr_site where id='orphan-move'"))[0]
          ?.company_id,
        'b'
      );
      await batch(["delete from hr_site where id='orphan-move'"]);
      assert.equal(await version('b'), beforeMove + 2);
      await batch([
        "insert into hr_payroll_calculation(id,company_id,person_id,payroll_id,revision,source_fingerprint,intent_fingerprint,input_json,source_json,result_json,created_at,created_by) values('calc-a','a','p','pay',1,printf('%064d',0),printf('%064d',0),'{}','{}','{}',1,'qa')",
        "insert into hr_payroll_calculation_line(id,company_id,calculation_id,ordinal,component_key,type,category,amount_cents,line_json,source_keys_json) values('line-a','a','calc-a',0,'base','earning','normal_time',100,'{}','[]')",
      ]);
      const beforeCrossLine = await version('a');
      await assert.rejects(() =>
        batch([
          "insert or replace into hr_payroll_calculation_line(id,company_id,calculation_id,ordinal,component_key,type,category,amount_cents,line_json,source_keys_json) values('line-b','b','calc-a',0,'different','earning','normal_time',100,'{}','[]')",
        ])
      );
      assert.equal(await version('a'), beforeCrossLine);
      assert.equal(
        (
          await rows(
            "select company_id from hr_payroll_calculation_line where id='line-a'"
          )
        )[0]?.company_id,
        'a'
      );
    }
  } finally {
    await dispose();
    client.close();
    await cleanupHrTest(dir);
  }
});
