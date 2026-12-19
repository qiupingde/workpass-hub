import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('home-region migration preserves employee records and defaults to empty', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-home-region-'));
  const url = `file:${join(dir, 'test.db')}`;
  const sqlite = createClient({ url });
  await applyD1Migrations(sqlite, { until: '0062_' });
  const dispose = await useLocalD1(dir, url);
  const binding = (globalThis as any).__CF_ENV__.DB;
  const migration = await readD1Migration('0062_person_home_region.sql');
  try {
    for (const [batch, query] of [
      [
        (s: string[]) => sqlite.batch(s, 'write'),
        async (s: string) => (await sqlite.execute(s)).rows,
      ],
      [
        (s: string[]) =>
          binding.batch(s.map((v: string) => binding.prepare(v))),
        async (s: string) => (await binding.prepare(s).all()).results,
      ],
    ] as const) {
      await batch([
        "insert into hr_company(id,name,created_at,updated_at) values('c','Synthetic',1,1)",
        "insert into hr_person(id,company_id,full_name,nationality,created_by,created_at,updated_at) values('p','c','Synthetic','IND','test',1,1)",
      ]);
      await assert.rejects(() =>
        batch([...migration, 'insert into no_such_table values (1)'])
      );
      assert.ok(
        !(await query('pragma table_info(hr_person)')).some(
          (v: any) => v.name === 'home_region'
        )
      );
      await batch(migration);
      const [row] = await query(
        "select full_name,nationality,home_region from hr_person where id='p'"
      );
      assert.equal(row.full_name, 'Synthetic');
      assert.equal(row.nationality, 'IND');
      assert.equal(row.home_region, '');
      await batch([
        "update hr_person set home_region='Tamil Nadu' where id='p'",
      ]);
      assert.equal(
        (await query("select home_region from hr_person where id='p'"))[0]
          .home_region,
        'Tamil Nadu'
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
