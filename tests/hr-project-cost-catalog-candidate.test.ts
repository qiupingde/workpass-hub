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

test('review candidate keeps project hierarchy tenant-scoped and identity immutable on SQLite and D1', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-project-catalog-'));
  const url = `file:${join(dir, 'test.db')}`;
  const client = createClient({ url });
  await applyD1Migrations(client, { until: '0068_' });
  const dispose = await useLocalD1(dir, url);
  const binding = (globalThis as any).__CF_ENV__.DB;
  const migration = d1MigrationStatements(
    await readFile(
      'migrations/candidates/project_cost_catalog_review.sql',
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
        "insert into hr_company(id,name,created_at,updated_at) values('a','Synthetic A',1,1)",
        "insert into hr_company(id,name,created_at,updated_at) values('b','Synthetic B',1,1)",
      ]);
      const before = JSON.stringify(
        await rows('select * from hr_company order by id')
      );
      await batch(migration);
      assert.equal(
        JSON.stringify(await rows('select * from hr_company order by id')),
        before
      );
      await batch([
        `insert into hr_project_cost_project(id,company_id,code,name,name_translations_json,created_at,updated_at) values('p1','a','P1','Project','{"zh":"项目"}',1,1)`,
        "insert into hr_project_cost_project(id,company_id,code,name,created_at,updated_at) values('p2','b','P1','Other project',1,1)",
        "insert into hr_project_cost_project(id,company_id,code,name,created_at,updated_at) values('p3','a','P3','Second project',1,1)",
        "insert into hr_project_cost_group(id,company_id,code,name,created_at,updated_at) values('g1','a','G1','Group',1,1)",
        "insert into hr_project_cost_group(id,company_id,code,name,created_at,updated_at) values('g2','b','G1','Other group',1,1)",
        "insert into hr_project_cost_project_group(id,company_id,project_id,group_id,created_at,updated_at) values('l1','a','p1','g1',1,1)",
        "insert into hr_project_cost_project_group(id,company_id,project_id,group_id,created_at,updated_at) values('l2','a','p3','g1',1,1)",
        "insert into hr_project_cost_job(id,company_id,project_group_id,code,name,created_at,updated_at) values('j1','a','l1','J1','Job',1,1)",
        "insert into hr_project_cost_job(id,company_id,project_group_id,code,name,created_at,updated_at) values('j2','a','l2','J1','Second project job',1,1)",
      ]);
      await assert.rejects(() =>
        batch([
          "insert into hr_project_cost_project_group(id,company_id,project_id,group_id,created_at,updated_at) values('l3','b','p1','g2',1,1)",
        ])
      );
      await assert.rejects(() =>
        batch([
          "insert into hr_project_cost_project_group(id,company_id,project_id,group_id,created_at,updated_at) values('l4','a','p1','g2',1,1)",
        ])
      );
      await assert.rejects(() =>
        batch([
          "insert into hr_project_cost_job(id,company_id,project_group_id,code,name,created_at,updated_at) values('j3','b','l1','J2','Wrong tenant',1,1)",
        ])
      );
      await assert.rejects(() =>
        batch([
          "insert into hr_project_cost_project(id,company_id,code,name,created_at,updated_at) values('p4','a','P1','Duplicate',1,1)",
        ])
      );
      await assert.rejects(() =>
        batch([
          "insert into hr_project_cost_job(id,company_id,project_group_id,code,name,created_at,updated_at) values('j3','a','l1','bad code','Bad',1,1)",
        ])
      );
      await assert.rejects(() =>
        batch([
          "update hr_project_cost_project_group set project_id='p3',version=version+1 where id='l1'",
        ])
      );
      await assert.rejects(() =>
        batch([
          "update hr_project_cost_job set project_group_id='l2',version=version+1 where id='j1'",
        ])
      );
      await assert.rejects(() =>
        batch([
          "insert or replace into hr_project_cost_project_group(id,company_id,project_id,group_id,created_at,updated_at) values('l9','a','p1','g1',1,1)",
        ])
      );
      await assert.rejects(() =>
        batch([
          "update hr_project_cost_project set name_translations_json='[]',version=version+1 where id='p1'",
        ])
      );
      await assert.rejects(() =>
        batch([
          "update hr_project_cost_project set name='Changed' where id='p1'",
        ])
      );
      await assert.rejects(() =>
        batch(["delete from hr_project_cost_job where id='j1'"])
      );
      await assert.rejects(() =>
        batch([
          "insert or replace into hr_project_cost_job(id,company_id,project_group_id,code,name,created_at,updated_at) values('j9','a','l1','J1','Replacement',1,1)",
        ])
      );
      await batch([
        "update hr_project_cost_job set name='Renamed',version=version+1 where id='j1'",
      ]);
      assert.equal(
        (await rows("select version from hr_project_cost_job where id='j1'"))[0]
          .version,
        2
      );
      await batch([
        "update hr_project_cost_job set status='archived',version=version+1 where id='j1'",
      ]);
      await assert.rejects(() =>
        batch([
          "insert or replace into hr_project_cost_job(id,company_id,project_group_id,code,name,created_at,updated_at) values('j9','a','l1','J1','Replacement',1,1)",
        ])
      );
      assert.equal(
        (await rows("select status from hr_project_cost_job where id='j1'"))[0]
          .status,
        'archived'
      );
      assert.equal((await rows('pragma foreign_key_check')).length, 0);
      assert.equal(
        (
          await rows(
            "select count(*) as n from hr_project_cost_job where company_id='a'"
          )
        )[0].n,
        2
      );
    }
  } finally {
    client.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
