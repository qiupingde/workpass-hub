import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations, readD1Migration } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('face evidence migration preserves old sessions and rejects invalid flags', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-face-evidence-'));
  const url = `file:${join(dir, 'test.db')}`;
  const sqlite = createClient({ url });
  await applyD1Migrations(sqlite, { until: '0064_' });
  const dispose = await useLocalD1(dir, url),
    binding = (globalThis as any).__CF_ENV__.DB;
  const migration = await readD1Migration('0064_face_session_evidence.sql');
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
        "insert into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','c','Synthetic','actor',1,1)",
        "insert into hr_face_session(id,company_id,person_id,user_id,purpose,created_at,expires_at) values('s','c','p','actor','clock_in',1,2)",
      ]);
      await assert.rejects(() =>
        batch([...migration, 'insert into no_such_table values (1)'])
      );
      assert.ok(
        !(await query('pragma table_info(hr_face_session)')).some(
          (v: any) => v.name === 'attendance_evidence_required'
        )
      );
      await batch(migration);
      assert.equal(
        (
          await query(
            "select attendance_evidence_required from hr_face_session where id='s'"
          )
        )[0].attendance_evidence_required,
        0
      );
      await assert.rejects(() =>
        batch([
          "update hr_face_session set attendance_evidence_required=2 where id='s'",
        ])
      );
      await batch([
        "update hr_face_session set attendance_evidence_required=1 where id='s'",
      ]);
      assert.equal(
        (
          await query(
            "select attendance_evidence_required from hr_face_session where id='s'"
          )
        )[0].attendance_evidence_required,
        1
      );
      console.log(
        `${label}: old session preserved, constraint and rollback verified`
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
