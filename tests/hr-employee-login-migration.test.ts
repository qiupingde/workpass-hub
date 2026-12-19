import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('employee login migration preserves old records, rolls back completely and rejects replay', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-employee-migration-'));
  const client = createClient({ url: `file:${dir}/baseline.db` });
  try {
    for (const name of (await readdir('migrations/d1'))
      .filter((n) => /^\d{4}.*\.sql$/.test(n) && n < '0016_employee_login.sql')
      .sort())
      await client.executeMultiple(
        await readFile(`migrations/d1/${name}`, 'utf8')
      );
    await client.execute(
      "INSERT INTO hr_company(id,name,created_at,updated_at) VALUES('company','Legacy company',1,1)"
    );
    await client.execute(
      "INSERT INTO hr_person(id,company_id,full_name,personnel_code,created_by,created_at,updated_at) VALUES('person','company','Legacy employee','中文旧工号','actor',1,1)"
    );
    const tables = (
      await client.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      )
    ).rows.map((r) => String(r.name));
    const snapshot = async () => {
      const data = [];
      for (const table of tables) {
        assert.match(table, /^[a-zA-Z_0-9]+$/);
        const rows = (await client.execute(`SELECT * FROM "${table}"`)).rows;
        data.push([table, rows]);
      }
      return createHash('sha256')
        .update(
          JSON.stringify(data, (_, v) =>
            typeof v === 'bigint' ? v.toString() : v
          )
        )
        .digest('hex');
    };
    const before = await snapshot();
    const statements = (
      await readFile('migrations/d1/0016_employee_login.sql', 'utf8')
    )
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    await assert.rejects(
      client.batch(
        [...statements, 'INSERT INTO definitely_absent_table(id) VALUES(1)'],
        'write'
      )
    );
    assert.equal(
      (
        await client.execute(
          "SELECT name FROM sqlite_master WHERE name='hr_employee_login'"
        )
      ).rows.length,
      0
    );
    assert.equal(await snapshot(), before);
    await client.batch(statements, 'write');
    assert.equal(await snapshot(), before);
    assert.equal(
      (await client.execute('SELECT * FROM hr_company_login')).rows.length,
      0
    );
    await assert.rejects(client.batch(statements, 'write'));
    assert.equal(await snapshot(), before);
  } finally {
    await cleanupHrTest(dir, { $client: client });
  }
});
