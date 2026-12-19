import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { applyD1Migrations } from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0022 keeps existing face profiles, backfills the operator and allows history but only one current reference', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-face-migration-'));
  const client = createClient({ url: `file:${join(dir, 'chain.db')}` });
  try {
    await applyD1Migrations(client, {
      until: '0022_face_enrollment_history.sql',
    });
    await client.execute('PRAGMA foreign_keys = OFF');
    await client.execute(`INSERT INTO hr_face_profile (id,company_id,person_id,user_id,status,template_cipher,model_version,consent_version,enrolled_at,version)
      VALUES ('legacy','company','person','account','active','enc:v1:x','model','face-attendance-2026-10-26',1,2)`);
    await applyD1Migrations(client, {
      from: '0022_face_enrollment_history.sql',
    });
    const [row] = (
      await client.execute("SELECT * FROM hr_face_profile WHERE id='legacy'")
    ).rows;
    assert.equal(row.status, 'active');
    assert.equal(row.template_cipher, 'enc:v1:x');
    assert.equal(row.enrolled_by, 'account');
    assert.equal(row.enrollment_method, 'self');
    assert.equal(row.consent_json, '{}');
    const insert = (id: string, status: string) =>
      client.execute(`INSERT INTO hr_face_profile (id,company_id,person_id,user_id,status,template_cipher,model_version,consent_version,enrolled_at,version)
        VALUES ('${id}','company','person','','${status}','','model','v',2,3)`);
    // History rows coexist with the current reference...
    await insert('old', 'superseded');
    await insert('older', 'revoked');
    // ...but a second current (pending/active) reference is rejected.
    await assert.rejects(insert('second', 'pending'), /UNIQUE/);
    const [session] = (
      await client.execute("PRAGMA table_info('hr_face_session')")
    ).rows.filter((c) => c.name === 'mode');
    assert.equal(session.dflt_value, "'self'");
  } finally {
    client.close();
    await cleanupHrTest(dir);
  }
});
