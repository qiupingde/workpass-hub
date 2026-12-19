import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('catalog migration preserves existing companies and enforces tenant and immutable identities on SQLite and D1', async () => {
  for (const mode of ['sqlite', 'd1']) {
    const dir = await mkdtemp(
        join(tmpdir(), 'workpass-cost-catalog-migration-')
      ),
      url = `file:${join(dir, 'test.db')}`,
      client = createClient({ url });
    await applyD1Migrations(client, { until: '0068_' });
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
        "insert into hr_person(id,company_id,full_name,status,created_by,created_at,updated_at) values('person','a','Synthetic person','active','actor',1,1)",
      ]);
      const before = JSON.stringify(
        await rows('select * from hr_company order by id')
      );
      const peopleBefore = JSON.stringify(
        await rows('select * from hr_person order by id')
      );
      await batch(await readD1Migration('0068_project_cost_catalog.sql'));
      assert.equal(
        JSON.stringify(await rows('select * from hr_company order by id')),
        before
      );
      assert.equal(
        JSON.stringify(await rows('select * from hr_person order by id')),
        peopleBefore
      );
      await batch([
        "insert into hr_project_cost_project(id,company_id,code,name,created_at,updated_at) values('p','a','P','Project',1,1)",
        "insert into hr_project_cost_group(id,company_id,code,name,created_at,updated_at) values('g','b','G','Other tenant',1,1)",
      ]);
      await assert.rejects(
        batch([
          "insert into hr_project_cost_project_group(id,company_id,project_id,group_id,created_at,updated_at) values('x','a','p','g',1,1)",
        ])
      );
      await assert.rejects(
        batch([
          "update hr_project_cost_project set code='NEW',version=2 where id='p'",
        ])
      );
      await assert.rejects(
        batch(["delete from hr_project_cost_project where id='p'"])
      );
      assert.equal((await rows('pragma foreign_key_check')).length, 0);
    } finally {
      await dispose?.();
      client.close();
      await cleanupHrTest(dir);
    }
  }
});
