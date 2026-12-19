import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('payslip language migration preserves existing people and defaults to nationality-based selection', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-payslip-language-'));
  const url = `file:${join(dir, 'test.db')}`;
  const sqlite = createClient({ url });
  await applyD1Migrations(sqlite, { until: '0061_' });
  const dispose = await useLocalD1(dir, url),
    binding = (globalThis as any).__CF_ENV__.DB;
  const migration = await readD1Migration('0061_person_payslip_locale.sql');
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
        "insert into hr_person(id,company_id,full_name,nationality,created_by,created_at,updated_at) values('p','c','Synthetic','BGD','test',1,1)",
      ]);
      await assert.rejects(() =>
        batch([...migration, 'insert into no_such_table values (1)'])
      );
      assert.ok(
        !(await query('pragma table_info(hr_person)')).some(
          (v: any) => v.name === 'payslip_locale'
        )
      );
      await batch(migration);
      const [person] = await query(
        "select full_name,nationality,payslip_locale from hr_person where id='p'"
      );
      assert.equal(person.full_name, 'Synthetic');
      assert.equal(person.nationality, 'BGD');
      assert.equal(person.payslip_locale, 'auto');
      await assert.rejects(() =>
        batch(["update hr_person set payslip_locale='invalid' where id='p'"])
      );
      await batch(["update hr_person set payslip_locale='ta' where id='p'"]);
      assert.equal(
        (await query("select payslip_locale from hr_person where id='p'"))[0]
          .payslip_locale,
        'ta'
      );
      console.log(
        `${label}: preserved, automatic default, constraint and rollback verified`
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
