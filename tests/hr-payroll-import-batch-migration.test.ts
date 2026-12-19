import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('import reservation migration isolates file and request keys per tenant and rolls back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-import-batch-'));
  const url = `file:${join(dir, 'test.db')}`;
  const sqlite = createClient({ url });
  await applyD1Migrations(sqlite, { until: '0063_' });
  const dispose = await useLocalD1(dir, url);
  const binding = (globalThis as any).__CF_ENV__.DB;
  const migration = await readD1Migration('0063_payroll_import_batch.sql');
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
        "insert into hr_company(id,name,created_at,updated_at) values('c1','One',1,1)",
        "insert into hr_company(id,name,created_at,updated_at) values('c2','Two',1,1)",
      ]);
      await assert.rejects(() =>
        batch([...migration, 'insert into no_such_table values (1)'])
      );
      assert.equal(
        (
          await query(
            "select name from sqlite_master where name='hr_payroll_import_batch'"
          )
        ).length,
        0
      );
      await batch(migration);
      const insert = (
        id: string,
        company: string,
        request: string,
        file: string
      ) =>
        `insert into hr_payroll_import_batch(id,company_id,created_by,request_key,file_hash,request_hash,created_at) values('${id}','${company}','actor','${request}','${file}','${'b'.repeat(64)}',1)`;
      await batch([
        insert('a', 'c1', 'request-1', 'a'.repeat(64)),
        insert('b', 'c2', 'request-1', 'a'.repeat(64)),
      ]);
      await assert.rejects(() =>
        batch([insert('c', 'c1', 'request-2', 'a'.repeat(64))])
      );
      await assert.rejects(() =>
        batch([insert('d', 'c1', 'request-1', 'c'.repeat(64))])
      );
      await assert.rejects(() =>
        batch([insert('e', 'c1', 'request-3', 'z'.repeat(64))])
      );
      assert.equal(
        (await query('select id from hr_payroll_import_batch')).length,
        2
      );
      console.log(
        `${label}: migration rollback, tenant isolation and unique constraints verified`
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
