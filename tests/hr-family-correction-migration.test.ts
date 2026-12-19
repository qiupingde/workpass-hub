import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('family correction migration preserves records, enforces tenant binding, encryption and independent decisions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-family-correction-'));
  const url = `file:${join(dir, 'test.db')}`,
    sqlite = createClient({ url });
  await applyD1Migrations(sqlite, { until: '0073_' });
  const dispose = await useLocalD1(dir, url),
    binding = (globalThis as any).__CF_ENV__.DB;
  const migration = await readD1Migration('0073_family_correction.sql');
  try {
    for (const [label, batch, rows] of [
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
        "insert into hr_company(id,name,created_at,updated_at) values('a','A',1,1),('b','B',1,1)",
        "insert into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','a','Synthetic','u',1,1),('q','b','Other','u',1,1)",
        "insert into hr_family_member(id,company_id,person_id,payload_cipher,created_by,created_at,updated_at) values('f','a','p','enc:v1:test','u',1,1)",
      ]);
      await assert.rejects(() =>
        batch([...migration, 'insert into missing_table values (1)'])
      );
      assert.equal(
        (
          await rows(
            "select name from sqlite_master where name='hr_family_correction'"
          )
        ).length,
        0
      );
      await batch(migration);
      assert.equal(
        (await rows("select id from hr_family_member where id='f'")).length,
        1
      );
      const insert = (
        id: string,
        company: string,
        person: string,
        member: string,
        before: string,
        proposal: string
      ) =>
        `insert into hr_family_correction(id,company_id,person_id,member_id,member_version,before_cipher,proposal_cipher,applicant_id,created_at) values('${id}','${company}','${person}','${member}',1,'${before}','${proposal}','applicant',1)`;
      await assert.rejects(() =>
        batch([insert('bad', 'a', 'p', 'f', 'plaintext', 'enc:v1:test')])
      );
      await assert.rejects(() =>
        batch([insert('cross', 'b', 'q', 'f', 'enc:v1:test', 'enc:v1:test')])
      );
      await batch([insert('r', 'a', 'p', 'f', 'enc:v1:test', 'enc:v1:test')]);
      await assert.rejects(() =>
        batch([insert('dup', 'a', 'p', 'f', 'enc:v1:test', 'enc:v1:test')])
      );
      await assert.rejects(() =>
        batch([
          "update hr_family_correction set status='approved',reviewer_id='applicant',review_cipher='enc:v1:test',decided_at=2 where id='r'",
        ])
      );
      await assert.rejects(() =>
        batch([
          "update hr_family_correction set status='cancelled',reviewer_id=null,review_cipher='enc:v1:test',decided_at=2 where id='r'",
        ])
      );
      await batch([
        "update hr_family_correction set status='rejected',reviewer_id='reviewer',review_cipher='enc:v1:test',decided_at=2 where id='r'",
      ]);
      await batch([
        insert('next', 'a', 'p', 'f', 'enc:v1:test', 'enc:v1:test'),
      ]);
      assert.equal((await rows('pragma foreign_key_check')).length, 0);
      console.log(`${label}: migration and constraints passed`);
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
