import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0032 migrates an existing person without changing legacy fields', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-profile-migration-'));
  const db = createClient({ url: `file:${dir}/test.db` });
  try {
    for (const name of (await readdir('migrations/d1'))
      .filter(
        (n) => /^\d{4}.*\.sql$/.test(n) && n < '0032_person_profile_fields.sql'
      )
      .sort())
      await db.executeMultiple(await readFile(`migrations/d1/${name}`, 'utf8'));
    await db.execute(
      "insert into hr_company(id,name,created_at,updated_at) values('company','Synthetic',1,1)"
    );
    await db.execute(
      "insert into hr_person(id,company_id,full_name,created_by,created_at,updated_at,details_json) values('person','company','Old person','user',1,1,'{\"legacy\":true}')"
    );
    const before = (
      await db.execute(
        "select full_name,details_json,version from hr_person where id='person'"
      )
    ).rows;
    const statements = (
      await readFile('migrations/d1/0032_person_profile_fields.sql', 'utf8')
    )
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    await db.batch(statements, 'write');
    assert.deepEqual(
      (
        await db.execute(
          "select full_name,details_json,version from hr_person where id='person'"
        )
      ).rows,
      before
    );
    const result = (
      await db.execute(
        "select chinese_name,profile_email,father_name,mother_name from hr_person where id='person'"
      )
    ).rows[0];
    assert.deepEqual(Object.values(result), ['', '', '', '']);
  } finally {
    db.close();
    await cleanupHrTest(dir);
  }
});
