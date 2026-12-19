import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('0050 preserves legacy leave and keeps roster source disabled on SQLite and D1', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-leave-source-migration-'));
  const url = `file:${join(dir, 'test.db')}`;
  const sqlite = createClient({ url });
  await sqlite.execute('create table hr_company (id text primary key)');
  await sqlite.execute(
    'create table hr_leave_managed_request (request_id text primary key, snapshot_json text not null, company_id text not null)'
  );
  await sqlite.execute(
    'create table hr_leave_segment (id text primary key, request_id text not null, date text not null)'
  );
  const dispose = await useLocalD1(dir, url);
  const d1 = (globalThis as any).__CF_ENV__.DB;
  const statements = (
    await readFile(
      'migrations/d1/0050_leave_calculation_source_reservations.sql',
      'utf8'
    )
  )
    .split('--> statement-breakpoint')
    .map((v) => v.trim())
    .filter(Boolean);
  const proofMigration = (
    await readFile('migrations/d1/0051_leave_roster_source_proof.sql', 'utf8')
  )
    .split('--> statement-breakpoint')
    .map((v) => v.trim())
    .filter(Boolean);
  try {
    for (const [run, rows] of [
      [
        (s: string) => sqlite.execute(s),
        (s: string) => sqlite.execute(s).then((r) => r.rows),
      ],
      [
        (s: string) => d1.prepare(s).run(),
        (s: string) =>
          d1
            .prepare(s)
            .all()
            .then((r: any) => r.results),
      ],
    ] as const) {
      await run("insert into hr_company values ('c')");
      await run(
        `insert into hr_leave_managed_request values ('old', '{"unchanged":true}', 'c')`
      );
      await run(
        "insert into hr_leave_segment values ('old-segment','old','2030-01-07')"
      );
      for (const statement of statements) await run(statement);
      for (const statement of proofMigration) await run(statement);
      assert.deepEqual(
        (
          await rows(
            'select request_id,snapshot_json,calculation_mode from hr_leave_managed_request'
          )
        ).map((r: any) => [r.request_id, r.snapshot_json, r.calculation_mode]),
        [['old', '{"unchanged":true}', 'fixed']]
      );
      assert.deepEqual(
        (await rows('select date,business_date from hr_leave_segment')).map(
          (r: any) => [r.date, r.business_date]
        ),
        [['2030-01-07', null]]
      );
      // Old clients omit both new fields and retain fixed semantics.
      await run(
        `insert into hr_leave_managed_request(request_id,snapshot_json,company_id) values ('new','{}','c')`
      );
      await run(
        "insert into hr_leave_segment(id,request_id,date) values ('new-segment','new','2030-01-08')"
      );
      for (const invalid of [
        "update hr_leave_managed_request set calculation_mode='roster' where request_id='old'",
        "update hr_leave_managed_request set calculation_mode='unknown' where request_id='old'",
        "insert into hr_leave_managed_request(request_id,snapshot_json,company_id,calculation_mode) values ('bad','{}','c','roster')",
        "insert into hr_leave_roster_source_proof values ('old','c','{\"unchanged\":true}')",
        "update hr_leave_segment set business_date='2030-01-07' where id='old-segment'",
        "insert into hr_leave_segment values ('bad','new','2030-01-08','2030-01-08')",
      ])
        await assert.rejects(() => run(invalid));
      assert.equal(
        (
          await rows(
            "select calculation_mode from hr_leave_managed_request where request_id='new'"
          )
        )[0].calculation_mode,
        'fixed'
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
