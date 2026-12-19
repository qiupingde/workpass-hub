import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0028 preserves existing data and enforces receipt upload uniqueness', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-claim-migration-'));
  const db = createClient({ url: `file:${dir}/test.db` });
  try {
    for (const name of (await readdir('migrations/d1'))
      .filter((n) => /^\d{4}.*\.sql$/.test(n) && n < '0028_claims.sql')
      .sort())
      await db.executeMultiple(await readFile(`migrations/d1/${name}`, 'utf8'));
    await db.execute(
      "INSERT INTO hr_company(id,name,created_at,updated_at) VALUES('company','Synthetic',1,1)"
    );
    const before = (
      await db.execute("SELECT * FROM hr_company WHERE id='company'")
    ).rows;
    const statements = (await readFile('migrations/d1/0028_claims.sql', 'utf8'))
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    await db.batch(statements, 'write');
    assert.deepEqual(
      (await db.execute("SELECT * FROM hr_company WHERE id='company'")).rows,
      before
    );
    await db.execute(
      "INSERT INTO hr_claim_upload VALUES('one','company','request','user','upload','key','hash','image/png',1,1)"
    );
    await assert.rejects(
      db.execute(
        "INSERT INTO hr_claim_upload VALUES('two','company','request','user','upload','key2','hash','image/png',1,1)"
      )
    );
    await db.execute(
      "INSERT INTO hr_claim_attachment VALUES('one','company','request','user','key','hash','image/png',1,'active',1)"
    );
    await assert.rejects(
      db.execute(
        "INSERT INTO hr_claim_attachment VALUES('two','company','request2','user','key','hash','image/png',1,'active',1)"
      )
    );
  } finally {
    db.close();
    await cleanupHrTest(dir);
  }
});
