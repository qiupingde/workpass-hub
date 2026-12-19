import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('beneficiary slot migration preserves primary IDs and enforces two unique slots atomically', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-beneficiary-slots-'));
  const url = `file:${join(dir, 'test.db')}`;
  const sqlite = createClient({ url });
  await applyD1Migrations(sqlite, { until: '0065_' });
  const dispose = await useLocalD1(dir, url),
    binding = (globalThis as any).__CF_ENV__.DB;
  const migration = await readD1Migration('0065_bank_beneficiary_slots.sql');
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
        "insert into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','c','Synthetic','test',1,1)",
        "insert into hr_bank_beneficiary(id,company_id,person_id,bank_bic,account_masked,details_encrypted,version,created_at,updated_at,created_by) values('primary','c','p','OCBCSGSG','****1234','synthetic-cipher',1,1,1,'test')",
      ]);
      await assert.rejects(() =>
        batch([...migration, 'insert into missing_table values(1)'])
      );
      assert.ok(
        !(await query('pragma table_info(hr_bank_beneficiary)')).some(
          (x: any) => x.name === 'slot'
        )
      );
      await batch(migration);
      const primary = (
        await query(
          "select id,slot,details_encrypted from hr_bank_beneficiary where id='primary'"
        )
      )[0];
      assert.equal(primary.slot, 1);
      assert.equal(primary.details_encrypted, 'synthetic-cipher');
      await batch([
        "insert into hr_bank_beneficiary(id,company_id,person_id,slot,bank_bic,account_masked,details_encrypted,version,created_at,updated_at,created_by) values('secondary','c','p',2,'DBSSSGSG','****5678','synthetic-cipher2',1,1,1,'test')",
      ]);
      await assert.rejects(() =>
        batch([
          "insert into hr_bank_beneficiary(id,company_id,person_id,slot,bank_bic,account_masked,details_encrypted,version,created_at,updated_at,created_by) values('duplicate','c','p',2,'DBSSSGSG','****9999','x',1,1,1,'test')",
        ])
      );
      await assert.rejects(() =>
        batch(["update hr_bank_beneficiary set slot=3 where id='secondary'"])
      );
      assert.equal(
        (await query('select id from hr_bank_beneficiary')).length,
        2
      );
      console.log(
        `${label}: preserved existing primary, unique slots and transactional rollback`
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
