import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0036 preserves existing attachments without inventing medical information', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-medical-migration-'));
  const url = `file:${join(dir, 'test.db')}`,
    sqlite = createClient({ url });
  await sqlite.execute(
    'create table hr_leave_attachment(id text primary key, filename text not null)'
  );
  const d1 = process.env.HR_LEAVE_MEDICAL_MIGRATION_D1 === '1';
  const dispose = d1
    ? await (await import('./helpers/local-d1')).useLocalD1(dir, url)
    : undefined;
  const driver: any = d1 ? (globalThis as any).__CF_ENV__.DB : null;
  const run = async (sql: string) =>
    d1 ? driver.prepare(sql).run() : sqlite.execute(sql);
  const rows = async (sql: string) =>
    d1
      ? (await driver.prepare(sql).all()).results
      : (await sqlite.execute(sql)).rows;
  try {
    await run(
      "insert into hr_leave_attachment(id,filename) values('old','old.pdf')"
    );
    await run(
      await readFile(
        'migrations/d1/0036_leave_attachment_medical_metadata.sql',
        'utf8'
      )
    );
    const [row] = await rows(
      "select * from hr_leave_attachment where id='old'"
    );
    assert.equal(row.filename, 'old.pdf');
    assert.equal(row.medical_metadata_cipher, null);
  } finally {
    await dispose?.();
    sqlite.close();
    await cleanupHrTest(dir);
  }
});
