import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0044 preserves existing advances and makes independent review proof immutable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-advance-approval-'));
  const url = `file:${join(dir, 'test.db')}`,
    sqlite = createClient({ url });
  for (const name of ['hr_company', 'hr_person', 'hr_advance'])
    await sqlite.execute(
      `create table ${name} (id text primary key, status text)`
    );
  const dispose = await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, url),
    d1 = (globalThis as any).__CF_ENV__.DB;
  const migration = await readFile(
    'migrations/d1/0044_advance_approval.sql',
    'utf8'
  );
  const statements = migration.trim().split(/(?<=;)\s*(?=CREATE\s)/i);
  assert.equal(statements.length, 4);
  try {
    for (const [label, run, rows] of [
      [
        'sqlite',
        (s: string) => sqlite.execute(s),
        (s: string) => sqlite.execute(s).then((r) => r.rows),
      ],
      [
        'd1',
        (s: string) => d1.prepare(s).run(),
        (s: string) =>
          d1
            .prepare(s)
            .all()
            .then((r: any) => r.results),
      ],
    ] as const) {
      for (const s of [
        "insert into hr_company values('c',null)",
        "insert into hr_person values('p',null)",
        "insert into hr_advance values('legacy','disbursed')",
        "insert into hr_advance values('draft','draft')",
        ...statements,
      ])
        await run(s);
      assert.deepEqual(
        (await rows('select id,status from hr_advance order by id')).map(
          (r: any) => [r.id, r.status]
        ),
        [
          ['draft', 'draft'],
          ['legacy', 'disbursed'],
        ],
        label
      );
      await run(
        "insert into hr_advance_approval(id,company_id,advance_id,person_id,amount_cents,currency,occurred_on,advance_reason,advance_version,approved_by,approved_at,reason) values('a','c','draft','p',100,'SGD','2030-01-01','travel',1,'reviewer',1,'checked')"
      );
      await assert.rejects(() =>
        run("update hr_advance_approval set amount_cents=200 where id='a'")
      );
      await assert.rejects(() =>
        run("delete from hr_advance_approval where id='a'")
      );
      await assert.rejects(() =>
        run(
          "insert into hr_advance_approval(id,company_id,advance_id,person_id,amount_cents,currency,occurred_on,advance_reason,advance_version,approved_by,approved_at,reason) values('b','c','draft','p',100,'SGD','2030-01-01','travel',1,'other',2,'checked')"
        )
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
