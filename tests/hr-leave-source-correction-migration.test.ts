import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('source correction migration is additive, transactional and preserves paid payroll', async () => {
  const dir = await mkdtemp(
    join(tmpdir(), 'workpass-leave-correction-migration-')
  );
  const client = createClient({ url: `file:${dir}/baseline.db` });
  let disposeD1: (() => Promise<void>) | undefined;
  try {
    const target = '0025_leave_source_corrections.sql';
    for (const name of (await readdir('migrations/d1'))
      .filter((n) => /^\d{4}.*\.sql$/.test(n) && n < target)
      .sort())
      await client.executeMultiple(
        await readFile(`migrations/d1/${name}`, 'utf8')
      );
    await client.execute(
      "INSERT INTO hr_company(id,name,created_at,updated_at) VALUES('company','Synthetic',1,1)"
    );
    await client.execute(
      "INSERT INTO hr_person(id,company_id,full_name,personnel_code,created_by,created_at,updated_at) VALUES('person','company','Synthetic','E001','actor',1,1)"
    );
    await client.execute(
      "INSERT INTO hr_payroll(id,company_id,person_id,period,gross_cents,paid_cents,status,created_at,updated_at,created_by) VALUES('p','company','person','2026-10',300000,300000,'approved',1,1,'actor')"
    );
    const before = (
      await client.execute("SELECT * FROM hr_payroll WHERE id='p'")
    ).rows;
    const statements = (await readFile(`migrations/d1/${target}`, 'utf8'))
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    const { useLocalD1 } = await import('./helpers/local-d1');
    disposeD1 = await useLocalD1(dir, `file:${dir}/baseline.db`);
    const d1 = (globalThis as any).__CF_ENV__.DB;
    await d1.batch([
      d1.prepare(
        "INSERT INTO hr_company(id,name,created_at,updated_at) VALUES('company','Synthetic',1,1)"
      ),
      d1.prepare(
        "INSERT INTO hr_person(id,company_id,full_name,personnel_code,created_by,created_at,updated_at) VALUES('person','company','Synthetic','E001','actor',1,1)"
      ),
      d1.prepare(
        "INSERT INTO hr_payroll(id,company_id,person_id,period,gross_cents,paid_cents,status,created_at,updated_at,created_by) VALUES('p','company','person','2026-10',300000,300000,'approved',1,1,'actor')"
      ),
    ]);
    await assert.rejects(
      d1.batch([
        ...statements.map((s) => d1.prepare(s)),
        d1.prepare('INSERT INTO absent_table(id) VALUES(1)'),
      ])
    );
    assert.equal(
      (
        await d1
          .prepare(
            "SELECT name FROM sqlite_master WHERE name='hr_leave_source_correction'"
          )
          .all()
      ).results.length,
      0
    );
    await d1.batch(statements.map((s) => d1.prepare(s)));
    const d1Payroll = await d1
      .prepare(
        "SELECT gross_cents,paid_cents,status FROM hr_payroll WHERE id='p'"
      )
      .first();
    assert.deepEqual(d1Payroll, {
      gross_cents: 300000,
      paid_cents: 300000,
      status: 'approved',
    });
    await assert.rejects(d1.batch(statements.map((s) => d1.prepare(s))));
    await assert.rejects(
      client.batch(
        [...statements, 'INSERT INTO absent_table(id) VALUES(1)'],
        'write'
      )
    );
    assert.equal(
      (
        await client.execute(
          "SELECT name FROM sqlite_master WHERE name='hr_leave_source_correction'"
        )
      ).rows.length,
      0
    );
    await client.batch(statements, 'write');
    assert.deepEqual(
      (await client.execute("SELECT * FROM hr_payroll WHERE id='p'")).rows,
      before
    );
    assert.equal(
      (await client.execute('SELECT * FROM hr_leave_source_correction')).rows
        .length,
      0
    );
    const scopedSchema = join(dir, 'scoped-schema.ts');
    await writeFile(
      scopedSchema,
      `export { hrLeaveSourceCorrection } from ${JSON.stringify(resolve('src/config/db/hr-leave-source-correction-schema.ts').replaceAll('\\', '/'))};\n`
    );
    const beforeDdl = (
      await client.execute(
        "SELECT sql FROM sqlite_master WHERE name='hr_leave_source_correction'"
      )
    ).rows[0]?.sql;
    const beforeIndexes = (
      await client.execute(
        "SELECT name,sql FROM sqlite_master WHERE type='index' AND tbl_name='hr_leave_source_correction' ORDER BY name"
      )
    ).rows;
    const schemaCheck = execFileSync(
      process.execPath,
      [
        'node_modules/drizzle-kit/bin.cjs',
        'push',
        '--dialect=sqlite',
        `--schema=${scopedSchema.replaceAll('\\', '/')}`,
        '--tablesFilter=hr_leave_source_correction',
        `--url=file:${join(dir, 'baseline.db')}`,
        '--force',
      ],
      {
        encoding: 'utf8',
        stdio: 'pipe',
        env: {
          ...process.env,
          DATABASE_PROVIDER: 'sqlite',
          DATABASE_URL: `file:${join(dir, 'baseline.db')}`,
        },
      }
    );
    const afterDdl = (
      await client.execute(
        "SELECT sql FROM sqlite_master WHERE name='hr_leave_source_correction'"
      )
    ).rows[0]?.sql;
    assert.equal(afterDdl, beforeDdl, schemaCheck);
    const afterIndexes = (
      await client.execute(
        "SELECT name,sql FROM sqlite_master WHERE type='index' AND tbl_name='hr_leave_source_correction' ORDER BY name"
      )
    ).rows;
    assert.deepEqual(afterIndexes, beforeIndexes, schemaCheck);
    assert.match(schemaCheck, /No changes detected/i);
    await assert.rejects(client.batch(statements, 'write'));
  } finally {
    await disposeD1?.();
    await cleanupHrTest(dir, { $client: client });
  }
});
