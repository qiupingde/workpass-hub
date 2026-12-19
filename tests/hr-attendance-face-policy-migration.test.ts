import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('face policy migration preserves existing company data and enforces valid per-company policies', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-face-policy-migration-'));
  const client = createClient({ url: `file:${join(dir, 'test.db')}` });
  try {
    await applyD1Migrations(client, { until: '0055_' });
    await client.execute(
      "INSERT INTO hr_company(id,name,created_at,updated_at) VALUES('one','Existing',1,1),('two','Other',1,1)"
    );
    const before = (
      await client.execute('SELECT * FROM hr_company ORDER BY id')
    ).rows;
    const migration = await readFile(
      'migrations/d1/0055_attendance_face_policy.sql',
      'utf8'
    );
    assert.doesNotMatch(migration, /\b(?:DROP|ALTER|UPDATE|DELETE)\b/i);
    await client.executeMultiple(migration);
    assert.deepEqual(
      (await client.execute('SELECT * FROM hr_company ORDER BY id')).rows,
      before
    );
    assert.deepEqual(
      (await client.execute('SELECT * FROM hr_attendance_face_policy')).rows,
      []
    );
    await client.execute(
      "INSERT INTO hr_attendance_face_policy(company_id,mode,updated_by,created_at,updated_at) VALUES('one','review','u',1,1)"
    );
    await assert.rejects(
      client.execute(
        "INSERT INTO hr_attendance_face_policy(company_id,mode,updated_by,created_at,updated_at) VALUES('two','invalid','u',1,1)"
      )
    );
    await assert.rejects(
      client.execute(
        "INSERT INTO hr_attendance_face_policy(company_id,mode,updated_by,created_at,updated_at) VALUES('one','automatic','u',1,1)"
      )
    );
  } finally {
    client.close();
    await cleanupHrTest(dir);
  }
});
