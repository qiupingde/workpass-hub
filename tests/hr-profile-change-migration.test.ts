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

test('profile change migration preserves existing personnel and constrains pending state on SQLite and D1', async () => {
  const dir = await mkdtemp(
      join(tmpdir(), 'workpass-profile-change-migration-')
    ),
    url = `file:${join(dir, 'test.db')}`,
    client = createClient({ url });
  await applyD1Migrations(client, { until: '0057_' });
  const dispose = await useLocalD1(dir, url),
    binding = (globalThis as any).__CF_ENV__.DB;
  const migration = d1MigrationStatements(
    await readFile('migrations/d1/0057_profile_change.sql', 'utf8')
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
        "insert into hr_company(id,name,created_at,updated_at) values('c','Synthetic',1,1)",
        "insert into hr_person(id,company_id,full_name,phone,created_by,created_at,updated_at) values('p','c','Synthetic','111','a',1,1)",
      ]);
      const before = JSON.stringify(
        await rows("select * from hr_person where id='p'")
      );
      await batch(migration);
      assert.equal(
        JSON.stringify(await rows("select * from hr_person where id='p'")),
        before
      );
      const pending =
        "insert into hr_profile_change(id,company_id,person_id,applicant_id,person_version,before_json,changes_json,reason,status,version,created_at) values('r','c','p','u',1,'{\"phone\":\"111\"}','{\"phone\":\"222\"}','Synthetic','pending',1,1)";
      await batch([pending]);
      await assert.rejects(() =>
        batch([pending.replace("'r','c'", "'r2','c'")])
      );
      await assert.rejects(() =>
        batch(["update hr_profile_change set status='approved' where id='r'"])
      );
      assert.equal(
        (await rows("select status from hr_profile_change where id='r'"))[0]
          .status,
        'pending'
      );
      await batch([
        "update hr_profile_change set status='approved',reviewer_id='h',review_reason='Checked',decided_at=2 where id='r'",
      ]);
      assert.equal((await rows('pragma foreign_key_check')).length, 0);
    }
  } finally {
    client.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
