import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFile,
  mkdtemp,
  readdir,
  readFile,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { createClient, type Client } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

async function snapshot(client: Client) {
  const tables = (
    await client.execute(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
  ).rows;
  const result: Record<string, unknown> = {};
  for (const table of tables) {
    const name = String(table.name);
    assert.match(name, /^[A-Za-z_][A-Za-z0-9_]*$/);
    result[name] = (
      await client.execute(`SELECT * FROM "${name}" ORDER BY rowid`)
    ).rows;
  }
  return result;
}

test('site access migration is additive, atomic, repeat-protected and matches its current table schema', async () => {
  const directory = await mkdtemp(
    join(tmpdir(), 'workpass-attendance-site-migration-')
  );
  const databasePath = join(directory, 'test.db');
  let client = createClient({ url: `file:${databasePath}` });
  let backup: Client | undefined;
  try {
    const files = (await readdir('migrations/d1'))
      .filter((name) => /^\d{4}_.*\.sql$/.test(name) && name < '0017_')
      .sort();
    assert.equal(files.at(-1), '0016_employee_login.sql');
    for (const file of files)
      await client.executeMultiple(
        await readFile(join('migrations/d1', file), 'utf8')
      );
    await client.executeMultiple(`
      INSERT INTO hr_company(id,name,created_at,updated_at) VALUES('c','Synthetic preserved company',1,1);
      INSERT INTO hr_person(id,company_id,full_name,status,created_by,created_at,updated_at) VALUES('p','c','Synthetic preserved employee','active','u',1,1);
      INSERT INTO hr_site(id,company_id,name,created_at,updated_at) VALUES('s','c','Synthetic preserved site',1,1);
      INSERT INTO hr_face_session(id,company_id,person_id,user_id,purpose,site_id,status,created_at,expires_at) VALUES('face','c','p','u','clock_in','s','completed',1,2);
      INSERT INTO hr_clock_session(id,company_id,person_id,user_id,site_id,started_at,status) VALUES('clock','c','p','u','s',1,'open');
      INSERT INTO hr_face_punch(id,company_id,person_id,user_id,site_id,clock_session_id,verification_session_id,action,occurred_at,score,liveness_status,model_version) VALUES('punch','c','p','u','s','clock','face','clock_in',1,0.9,'not_available','synthetic');
      INSERT INTO hr_timesheet(id,company_id,person_id,site_id,date,normal_minutes,created_at,updated_at,created_by) VALUES('time','c','p','s','2026-10-28',60,1,1,'u');
    `);
    const before = await snapshot(client);
    // Only this newly created synthetic DB is backed up or migrated.
    await client.execute('PRAGMA wal_checkpoint(TRUNCATE)');
    client.close();
    const backupPath = join(directory, 'before-site-access.backup.db');
    await copyFile(databasePath, backupPath);
    assert.ok((await stat(backupPath)).size > 0);
    backup = createClient({ url: `file:${backupPath}` });
    assert.deepEqual(await snapshot(backup), before);
    client = createClient({ url: `file:${databasePath}` });
    const migration = await readFile(
      'migrations/d1/0017_attendance_site_access.sql',
      'utf8'
    );
    assert.doesNotMatch(
      migration,
      /\b(?:DROP|ALTER|UPDATE|DELETE)\s+(?:TABLE|FROM|hr_)/i
    );
    const statements = migration
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    const schemaBefore = (
      await client.execute(
        'SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name'
      )
    ).rows;
    await assert.rejects(
      client.batch(
        [
          ...statements,
          'INSERT INTO synthetic_missing_migration_table VALUES (1)',
        ],
        'write'
      ),
      /no such table/i
    );
    assert.deepEqual(
      await snapshot(client),
      before,
      'a failure after all DDL rolls the entire migration back'
    );
    assert.deepEqual(
      (
        await client.execute(
          'SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name'
        )
      ).rows,
      schemaBefore,
      'no new table or index is left behind by a failed migration'
    );
    await client.batch(statements, 'write');
    const migrated = await snapshot(client);
    await assert.rejects(client.batch(statements, 'write'), /already exists/i);
    assert.deepEqual(
      await snapshot(client),
      migrated,
      'a repeated migration fails without changing data'
    );
    const after = await snapshot(client);
    assert.deepEqual(after.hr_attendance_site_access, []);
    delete after.hr_attendance_site_access;
    assert.deepEqual(
      after,
      before,
      'every pre-existing table remains byte-equivalent at the value level'
    );
    assert.deepEqual(
      (await client.execute('PRAGMA foreign_key_check')).rows,
      []
    );
    // Check only this disposable test URL; never read the configured runtime URL.
    // This bypasses env-file loaders and checks the table introduced by 0017.
    // Later feature migrations may be concurrently exported in the application
    // schema; they must not be applied implicitly by this migration's drift test.
    const scopedSchema = join(directory, 'attendance-site-schema.ts');
    await writeFile(
      scopedSchema,
      `export { hrAttendanceSiteAccess } from ${JSON.stringify(resolve('src/config/db/hr-attendance-schema.ts').replaceAll('\\', '/'))};\n`
    );
    const schemaCheck = execFileSync(
      process.execPath,
      [
        'node_modules/drizzle-kit/bin.cjs',
        'push',
        '--dialect=sqlite',
        `--schema=${scopedSchema.replaceAll('\\', '/')}`,
        '--tablesFilter=hr_attendance_site_access',
        `--url=file:${databasePath}`,
        '--force',
      ],
      {
        encoding: 'utf8',
        stdio: 'pipe',
        env: {
          ...process.env,
          DATABASE_PROVIDER: 'sqlite',
          DATABASE_URL: `file:${databasePath}`,
        },
      }
    );
    assert.match(schemaCheck, /No changes detected/i, schemaCheck);
    assert.deepEqual(
      await snapshot(client),
      migrated,
      'schema verification must not alter existing data'
    );
    const insert = (id: string, mode: string, siteIds: string, version = 1) =>
      client.execute({
        sql: 'INSERT INTO hr_attendance_site_access(id,company_id,person_id,mode,site_ids_json,updated_by,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
        args: [id, 'c', 'p', mode, siteIds, 'u', version, 1, 1],
      });
    await insert('a', 'selected', '[]');
    assert.deepEqual(
      (
        await client.execute(
          'SELECT mode,site_ids_json FROM hr_attendance_site_access'
        )
      ).rows.map((r) => ({ mode: r.mode, siteIds: r.site_ids_json })),
      [{ mode: 'selected', siteIds: '[]' }]
    );
    await assert.rejects(insert('duplicate', 'company_all', '[]'), /UNIQUE/i);
    await client.execute('DELETE FROM hr_attendance_site_access');
    for (const [mode, sites, version] of [
      ['unknown', '[]', 1],
      ['selected', '{}', 1],
      ['selected', 'bad json', 1],
      ['company_all', '["s"]', 1],
      ['selected', '[]', 0],
    ] as const) {
      await assert.rejects(insert('invalid', mode, sites, version));
    }
    await insert('all', 'company_all', '[]');
    await assert.rejects(
      client.execute("DELETE FROM hr_site WHERE id='s'"),
      /FOREIGN KEY/i,
      'old open clocks remain protected from deletion'
    );
    assert.deepEqual(
      await snapshot(backup),
      before,
      'the pre-migration backup is unchanged'
    );
  } finally {
    backup?.close();
    client.close();
    await cleanupHrTest(directory);
  }
});
