import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import {
  applyD1Migrations,
  d1MigrationFiles,
  readD1Migration,
} from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('person self-access migration preserves bound settings and fails closed for previously unbound people', async () => {
  const dir = await mkdtemp(
    join(tmpdir(), 'workpass-person-self-access-migration-')
  );
  const client = createClient({ url: `file:${join(dir, 'test.db')}` });
  try {
    await applyD1Migrations(client, { until: '0059_' });
    await client.execute(
      "INSERT INTO hr_person(id,company_id,full_name,created_by,created_at,updated_at) VALUES ('on','a','On','u',1,1),('off','a','Off','u',1,1),('unknown','a','Unknown','u',1,1),('other','b','Other','u',1,1)"
    );
    await client.execute(
      "INSERT INTO hr_membership(id,company_id,user_id,person_id,role,active,version,self_payslip_enabled,created_at,updated_at) VALUES ('m1','a','u1','on','employee',1,2,1,1,1),('m2','a','u2','off','employee',0,3,0,1,1),('m3','b','u2','other','employee',1,4,1,1,1)"
    );
    const original = (
      await client.execute(
        'SELECT id,company_id,person_id,self_payslip_enabled,version FROM hr_membership ORDER BY id'
      )
    ).rows.map((r) => Array.from(r));
    await client.executeMultiple(
      await readFile('migrations/d1/0059_person_self_access.sql', 'utf8')
    );
    const values = (
      await client.execute(
        'SELECT company_id,person_id,payslip_enabled,version FROM hr_person_self_access ORDER BY company_id,person_id'
      )
    ).rows.map((r) => Array.from(r));
    assert.deepEqual(values, [
      ['a', 'off', 0, 1],
      ['a', 'on', 1, 1],
      ['a', 'unknown', 0, 1],
      ['b', 'other', 1, 1],
    ]);
    assert.deepEqual(
      (
        await client.execute(
          'SELECT id,company_id,person_id,self_payslip_enabled,version FROM hr_membership ORDER BY id'
        )
      ).rows.map((r) => Array.from(r)),
      original
    );
    await assert.rejects(
      client.execute(
        "UPDATE hr_person_self_access SET payslip_enabled=2 WHERE person_id='on'"
      )
    );
    await assert.rejects(
      client.execute(
        "UPDATE hr_person_self_access SET version=0 WHERE person_id='on'"
      )
    );
  } finally {
    client.close();
    await cleanupHrTest(dir);
  }
});

test('local D1 upgrades existing person policies without opening unknown unbound users', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-person-self-access-d1-'));
  const configPath = join(dir, 'wrangler.json');
  await writeFile(
    configPath,
    JSON.stringify({
      name: 'isolated-person-policy',
      compatibility_date: '2025-01-01',
      d1_databases: [
        {
          binding: 'DB',
          database_name: 'isolated-person-policy',
          database_id: '00000000-0000-0000-0000-000000000002',
        },
      ],
    })
  );
  const { getPlatformProxy } = await import('wrangler');
  const proxy = await getPlatformProxy<{ DB: any }>({
    configPath,
    persist: { path: join(dir, 'd1') },
  });
  try {
    const db = proxy.env.DB;
    for (const name of await d1MigrationFiles()) {
      if (name >= '0059_') break;
      await db.batch(
        (await readD1Migration(name)).map((statement) => db.prepare(statement))
      );
    }
    await db
      .prepare(
        "INSERT INTO hr_person(id,company_id,full_name,created_by,created_at,updated_at) VALUES ('on','a','On','u',1,1),('off','a','Off','u',1,1),('unknown','a','Unknown','u',1,1),('other','b','Other','u',1,1)"
      )
      .run();
    await db
      .prepare(
        "INSERT INTO hr_membership(id,company_id,user_id,person_id,role,active,version,self_payslip_enabled,created_at,updated_at) VALUES ('m1','a','u1','on','employee',1,2,1,1,1),('m2','a','u2','off','employee',0,3,0,1,1),('m3','b','u2','other','employee',1,4,1,1,1)"
      )
      .run();
    await db.batch(
      (await readD1Migration('0059_person_self_access.sql')).map((statement) =>
        db.prepare(statement)
      )
    );
    const rows = (
      await db
        .prepare(
          'SELECT company_id,person_id,payslip_enabled,version FROM hr_person_self_access ORDER BY company_id,person_id'
        )
        .all()
    ).results;
    assert.deepEqual(
      rows.map((r: any) => [
        r.company_id,
        r.person_id,
        r.payslip_enabled,
        r.version,
      ]),
      [
        ['a', 'off', 0, 1],
        ['a', 'on', 1, 1],
        ['a', 'unknown', 0, 1],
        ['b', 'other', 1, 1],
      ]
    );
    await assert.rejects(
      db
        .prepare(
          "UPDATE hr_person_self_access SET payslip_enabled=2 WHERE person_id='on'"
        )
        .run()
    );
  } finally {
    await proxy.dispose();
    await cleanupHrTest(dir);
  }
});
