import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('real local D1 applies attendance increment atomically, preserves old clock/punch rows and enforces new evidence constraints', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-attendance-migration-')),
    url = `file:${dir}/test.db`,
    client = createClient({ url });
  let dispose: (() => Promise<void>) | undefined;
  try {
    for (const name of [
      '0000_lazy_sentinel',
      '0001_mobile_face',
      '0002_bank_payroll_exports',
      '0003_leave_management',
      '0004_scheduling',
    ])
      await client.executeMultiple(
        await readFile(`migrations/d1/${name}.sql`, 'utf8')
      );
    client.close();
    dispose = await useLocalD1(dir, url);
    const d1 = (globalThis as any).__CF_ENV__.DB;
    const seed = [
      "INSERT INTO hr_company(id,name,created_at,updated_at) VALUES('c','Preserved company',1,1)",
      "INSERT INTO hr_person(id,company_id,full_name,created_by,created_at,updated_at) VALUES('p','c','Preserved person','u',1,1)",
      "INSERT INTO hr_site(id,company_id,name,created_at,updated_at) VALUES('s','c','Preserved site',1,1)",
      "INSERT INTO hr_face_session(id,company_id,person_id,user_id,purpose,site_id,status,created_at,expires_at) VALUES('f','c','p','u','clock_in','s','completed',1,2)",
      "INSERT INTO hr_clock_session(id,company_id,person_id,user_id,site_id,started_at,status) VALUES('clock','c','p','u','s',1,'open')",
      "INSERT INTO hr_face_punch(id,company_id,person_id,user_id,site_id,clock_session_id,verification_session_id,action,occurred_at,score,liveness_status,model_version) VALUES('punch','c','p','u','s','clock','f','clock_in',1,0.9,'not_available','synthetic')",
    ];
    await d1.batch(seed.map((s) => d1.prepare(s)));
    const before = await d1.prepare('SELECT * FROM hr_face_punch').all(),
      clock = await d1.prepare('SELECT * FROM hr_clock_session').all();
    const sql = await readFile('migrations/d1/0005_attendance.sql', 'utf8'),
      statements = sql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean);
    await d1.batch(statements.map((s) => d1.prepare(s)));
    assert.deepEqual(
      (await d1.prepare('SELECT * FROM hr_face_punch').all()).results,
      before.results
    );
    assert.deepEqual(
      (await d1.prepare('SELECT * FROM hr_clock_session').all()).results,
      clock.results
    );
    const tables = await d1
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'hr_attendance_%'"
      )
      .all();
    assert.equal(tables.results.length, 9);
    assert.equal(
      (
        await d1
          .prepare('SELECT COUNT(*) AS n FROM hr_attendance_event')
          .first()
      ).n,
      0
    );
    await d1
      .prepare(
        "INSERT INTO hr_attendance_stream(id,company_id,person_id,created_at,updated_at) VALUES('stream','c','p',1,1)"
      )
      .run();
    await assert.rejects(
      d1
        .prepare(
          "INSERT INTO hr_attendance_stream(id,company_id,person_id,created_at,updated_at) VALUES('duplicate','c','p',1,1)"
        )
        .run(),
      /UNIQUE/
    );
    await assert.rejects(
      d1
        .prepare(
          "INSERT INTO hr_attendance_attachment(id,company_id,person_id,business_date,uploaded_by,client_upload_id,purpose,filename,mime,size,sha256,storage_key,created_at) VALUES('a','c','p','2026-10-26','u','upload','correction','a.pdf','application/pdf',3145729,'hash','private',1)"
        )
        .run(),
      /CHECK/
    );
    assert.deepEqual(
      (await d1.prepare('PRAGMA foreign_key_check').all()).results,
      []
    );
  } finally {
    client.close();
    await dispose?.();
    await cleanupHrTest(dir);
  }
});
