import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('project time migration preserves approved time and prevents cross-tenant or mutable history', async () => {
  for (const mode of ['sqlite', 'd1']) {
    const dir = await mkdtemp(
        join(tmpdir(), 'workpass-project-time-migration-')
      ),
      url = `file:${join(dir, 'test.db')}`,
      client = createClient({ url });
    await applyD1Migrations(client, { until: '0069_' });
    const dispose = mode === 'd1' ? await useLocalD1(dir, url) : undefined;
    const binding = (globalThis as any).__CF_ENV__?.DB;
    const batch =
      mode === 'd1'
        ? (s: string[]) =>
            binding.batch(s.map((x: string) => binding.prepare(x)))
        : (s: string[]) => client.batch(s, 'write');
    const rows =
      mode === 'd1'
        ? async (s: string) => (await binding.prepare(s).all()).results
        : async (s: string) => (await client.execute(s)).rows;
    try {
      await batch([
        "insert into hr_company(id,name,created_at,updated_at) values('a','Synthetic A',1,1)",
        "insert into hr_company(id,name,created_at,updated_at) values('b','Synthetic B',1,1)",
        "insert into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','a','Synthetic worker','test',1,1)",
        "insert into hr_site(id,company_id,name,created_at,updated_at) values('s','a','Synthetic site',1,1)",
        "insert into hr_timesheet(id,company_id,person_id,site_id,date,normal_minutes,ot_minutes,status,created_by,created_at,updated_at) values('t','a','p','s','2026-10-28',480,60,'approved','test',1,1)",
      ]);
      const before = JSON.stringify(await rows('select * from hr_timesheet'));
      await batch(await readD1Migration('0069_project_time_allocation.sql'));
      assert.equal(
        JSON.stringify(await rows('select * from hr_timesheet')),
        before
      );
      await assert.rejects(
        batch([
          "insert into hr_project_time_allocation(id,company_id,timesheet_id,timesheet_version,revision,source_json,allocations_json,created_by,created_at) values('x','b','t',1,1,'{}','[]','test',1)",
        ])
      );
      await batch([
        "insert into hr_project_time_allocation(id,company_id,timesheet_id,timesheet_version,revision,source_json,allocations_json,created_by,created_at) values('x','a','t',1,1,'{}','[]','test',1)",
      ]);
      await assert.rejects(
        batch([
          "update hr_project_time_allocation set source_json='{\"changed\":1}' where id='x'",
        ])
      );
      await assert.rejects(
        batch(["delete from hr_project_time_allocation where id='x'"])
      );
      await batch([
        "update hr_project_time_allocation set status='superseded' where id='x'",
        "insert into hr_project_time_allocation(id,company_id,timesheet_id,timesheet_version,revision,source_json,allocations_json,created_by,created_at) values('y','a','t',1,2,'{}','[]','test',2)",
      ]);
      assert.equal((await rows('pragma foreign_key_check')).length, 0);
      assert.equal(
        JSON.stringify(await rows('select * from hr_timesheet')),
        before
      );
    } finally {
      await dispose?.();
      client.close();
      await cleanupHrTest(dir);
    }
  }
});
