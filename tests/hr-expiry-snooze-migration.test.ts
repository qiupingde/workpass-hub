import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('expiry snooze storage is additive and separates tenants, users and deadline identities', async () => {
  for (const mode of ['sqlite', 'd1']) {
    const dir = await mkdtemp(join(tmpdir(), 'workpass-snooze-migration-'));
    const url = `file:${join(dir, 'test.db')}`;
    const client = createClient({ url });
    await applyD1Migrations(client, { until: '0070_' });
    const dispose = mode === 'd1' ? await useLocalD1(dir, url) : undefined;
    const binding = (globalThis as any).__CF_ENV__?.DB;
    const batch =
      mode === 'd1'
        ? (statements: string[]) =>
            binding.batch(statements.map((sql) => binding.prepare(sql)))
        : (statements: string[]) => client.batch(statements, 'write');
    const rows =
      mode === 'd1'
        ? async (sql: string) => (await binding.prepare(sql).all()).results
        : async (sql: string) => (await client.execute(sql)).rows;
    try {
      await batch([
        "insert into hr_company(id,name,created_at,updated_at) values('a','Synthetic',1,1)",
      ]);
      const before = JSON.stringify(await rows('select * from hr_company'));
      await batch(await readD1Migration('0070_expiry_snooze_foundation.sql'));
      assert.equal(
        JSON.stringify(await rows('select * from hr_company')),
        before
      );
      const insert = (
        id: string,
        company: string,
        user: string,
        due = '2030-01-01',
        reason = 'Review'
      ) =>
        `insert into hr_expiry_snooze(id,company_id,user_id,person_id,source_type,source_id,deadline_kind,due_on,until_at,reason,created_at,updated_at) values('${id}','${company}','${user}','p','document','d','insurance','${due}',100,'${reason}',1,1)`;
      await batch([
        insert('a1', 'a', 'u'),
        insert('a2', 'a', 'v'),
        insert('b1', 'b', 'u'),
        insert('a3', 'a', 'u', '2030-02-01'),
      ]);
      await assert.rejects(batch([insert('duplicate', 'a', 'u')]));
      await assert.rejects(
        batch([insert('blank', 'a', 'u', '2030-03-01', ' ')])
      );
      await assert.rejects(
        batch([
          "update hr_expiry_snooze set source_type='unknown' where id='a1'",
        ])
      );
      assert.equal((await rows('select * from hr_expiry_snooze')).length, 4);
    } finally {
      await dispose?.();
      client.close();
      await cleanupHrTest(dir);
    }
  }
});
