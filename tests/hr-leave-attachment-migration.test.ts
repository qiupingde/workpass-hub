import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('leave attachment migration is additive and leaves existing leave records intact', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-leave-proof-migration-'));
  const db = createClient({ url: `file:${dir}/baseline.db` });
  try {
    const target = '0026_leave_attachments.sql';
    for (const name of (await readdir('migrations/d1'))
      .filter((n) => /^\d{4}.*\.sql$/.test(n) && n < target)
      .sort())
      await db.executeMultiple(await readFile(`migrations/d1/${name}`, 'utf8'));
    await db.execute(
      "INSERT INTO hr_company(id,name,created_at,updated_at) VALUES('company','Synthetic',1,1)"
    );
    await db.execute(
      "INSERT INTO hr_person(id,company_id,full_name,created_by,created_at,updated_at) VALUES('person','company','Synthetic','actor',1,1)"
    );
    await db.execute(
      "INSERT INTO hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,created_at,updated_at) VALUES('leave','company','person','actor','sick','2030-01-01','2030-01-01','synthetic','pending',1,1)"
    );
    const before = (
      await db.execute("SELECT * FROM hr_leave_request WHERE id='leave'")
    ).rows;
    const migration = (await readFile(`migrations/d1/${target}`, 'utf8'))
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    await db.batch(migration, 'write');
    assert.deepEqual(
      (await db.execute("SELECT * FROM hr_leave_request WHERE id='leave'"))
        .rows,
      before
    );
    await db.execute(
      "INSERT INTO hr_leave_attachment(id,company_id,request_id,person_id,uploaded_by,client_upload_id,filename,mime,size,sha256,storage_key,created_at) VALUES('a','company','leave','person','actor','upload','proof.pdf','application/pdf',1,'hash','key',1)"
    );
    await assert.rejects(
      db.execute(
        "INSERT INTO hr_leave_attachment(id,company_id,request_id,person_id,uploaded_by,client_upload_id,filename,mime,size,sha256,storage_key,created_at) VALUES('b','company','leave','person','actor','upload','proof.pdf','application/pdf',1,'hash','key2',2)"
      )
    );
  } finally {
    db.close();
    await cleanupHrTest(dir);
  }
});

test('local workerd D1 migration is atomic and preserves synthetic leave data', async () => {
  const dir = await mkdtemp(
    join(tmpdir(), 'workpass-leave-proof-d1-migration-')
  );
  const baseline = createClient({ url: `file:${dir}/baseline.db` });
  let dispose: (() => Promise<void>) | undefined;
  try {
    const target = '0026_leave_attachments.sql';
    for (const name of (await readdir('migrations/d1'))
      .filter((n) => /^\d{4}.*\.sql$/.test(n) && n < target)
      .sort())
      await baseline.executeMultiple(
        await readFile(`migrations/d1/${name}`, 'utf8')
      );
    const statements = (await readFile(`migrations/d1/${target}`, 'utf8'))
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    dispose = await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, `file:${dir}/baseline.db`);
    const d1 = (globalThis as any).__CF_ENV__.DB;
    await d1.batch([
      d1.prepare(
        "INSERT INTO hr_company(id,name,created_at,updated_at) VALUES('company','Synthetic',1,1)"
      ),
      d1.prepare(
        "INSERT INTO hr_person(id,company_id,full_name,created_by,created_at,updated_at) VALUES('person','company','Synthetic','actor',1,1)"
      ),
      d1.prepare(
        "INSERT INTO hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,created_at,updated_at) VALUES('leave','company','person','actor','sick','2030-01-01','2030-01-01','synthetic','pending',1,1)"
      ),
    ]);
    const before = await d1
      .prepare("SELECT * FROM hr_leave_request WHERE id='leave'")
      .first();
    await assert.rejects(
      d1.batch([
        ...statements.map((s) => d1.prepare(s)),
        d1.prepare('INSERT INTO absent_table(id) VALUES(1)'),
      ])
    );
    assert.equal(
      await d1
        .prepare(
          "SELECT name FROM sqlite_master WHERE name='hr_leave_attachment'"
        )
        .first(),
      null
    );
    await d1.batch(statements.map((s) => d1.prepare(s)));
    assert.deepEqual(
      await d1
        .prepare("SELECT * FROM hr_leave_request WHERE id='leave'")
        .first(),
      before
    );
    const insert = (id: string, key: string) =>
      d1
        .prepare(
          "INSERT INTO hr_leave_attachment(id,company_id,request_id,person_id,uploaded_by,client_upload_id,filename,mime,size,sha256,storage_key,created_at) VALUES(?,'company','leave','person','actor','upload','proof.pdf','application/pdf',1,'hash',?,1)"
        )
        .bind(id, key);
    await insert('a', 'key').run();
    await assert.rejects(insert('b', 'key2').run());
    await assert.rejects(d1.batch(statements.map((s) => d1.prepare(s))));
  } finally {
    baseline.close();
    await dispose?.();
    await cleanupHrTest(dir);
  }
});
