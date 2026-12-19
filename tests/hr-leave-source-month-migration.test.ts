import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0042 migration preserves history and makes approved assignment immutable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-source-month-')),
    url = `file:${join(dir, 'test.db')}`,
    sqlite = createClient({ url });
  for (const name of [
    'hr_company',
    'hr_person',
    'hr_payroll',
    'hr_leave_source_correction',
    'hr_payroll_lineage',
  ])
    await sqlite.execute(`create table ${name}(id text primary key)`);
  await sqlite.execute(
    'create table hr_leave_source_posting(id text primary key, company_id text, person_id text, payroll_id text, correction_id text, lineage_id text, target_fingerprint text)'
  );
  const d1 = process.env.HR_PUBLIC_FINANCIAL_MIGRATION_D1 === '1',
    dispose = d1
      ? await (await import('./helpers/local-d1')).useLocalD1(dir, url)
      : undefined,
    driver: any = d1 ? (globalThis as any).__CF_ENV__.DB : null;
  const run = async (sql: string) =>
    d1 ? driver.prepare(sql).run() : sqlite.execute(sql);
  const rows = async (sql: string) =>
    d1
      ? (await driver.prepare(sql).all()).results
      : (await sqlite.execute(sql)).rows;
  try {
    for (const [table, id] of [
      ['hr_company', 'c'],
      ['hr_person', 'person'],
      ['hr_payroll', 'wage'],
      ['hr_leave_source_correction', 'correction'],
      ['hr_payroll_lineage', 'lineage'],
    ])
      await run(`insert into ${table} values('${id}')`);
    await run(
      "insert into hr_leave_source_posting values('posting','c','person','wage','correction','lineage','" +
        'a'.repeat(64) +
        "')"
    );
    const migration = await readFile(
      'migrations/d1/0042_leave_source_month_assignment.sql',
      'utf8'
    );
    for (const statement of migration
      .split(/;\s*(?=CREATE\s|$)/i)
      .map((x) => x.trim())
      .filter(Boolean))
      await run(statement);
    assert.equal(
      (await rows('select * from hr_leave_source_posting')).length,
      1
    );
    assert.equal(
      (await rows('select * from hr_leave_source_month_assignment')).length,
      0
    );
    const fp = 'a'.repeat(64),
      insert = `insert into hr_leave_source_month_assignment(id,company_id,person_id,payroll_id,posting_id,correction_id,lineage_id,source_fingerprint,posting_month,reason,status,version,created_by,created_at,proposer_period_confirmed) values('x','c','person','wage','posting','correction','lineage','${fp}','2035-01','reviewed','draft',1,'maker',1,1)`;
    await assert.rejects(() => run(insert.replace('2035-01', '2035-99')));
    await run(insert);
    await assert.rejects(() => run(insert.replace("'x'", "'y'")));
    await assert.rejects(() =>
      run(
        "update hr_leave_source_month_assignment set status='approved',version=2,reviewed_by='reviewer',reviewed_at=2,review_reason='reviewed' where id='x'"
      )
    );
    await assert.rejects(() =>
      run(
        "update hr_leave_source_month_assignment set status='approved',version=2,reviewer_period_confirmed=1,reviewed_by='maker',reviewed_at=2,review_reason='reviewed' where id='x'"
      )
    );
    await run(
      "update hr_leave_source_month_assignment set status='approved',version=2,reviewer_period_confirmed=1,reviewed_by='reviewer',reviewed_at=2,review_reason='reviewed' where id='x'"
    );
    await assert.rejects(() =>
      run(
        "update hr_leave_source_month_assignment set posting_month='2035-02' where id='x'"
      )
    );
    await assert.rejects(() =>
      run("delete from hr_leave_source_month_assignment where id='x'")
    );
    await run(
      "insert into hr_leave_source_month_active values('posting','c','x',2)"
    );
    await assert.rejects(() =>
      run(
        "insert into hr_leave_source_month_active values('posting','c','x',3)"
      )
    );
    await assert.rejects(() =>
      run("delete from hr_leave_source_month_active where posting_id='posting'")
    );
    await run(
      "insert into hr_leave_source_month_revocation(id,company_id,person_id,posting_id,assignment_id,reason,status,version,created_by,created_at,proposer_period_confirmed) values('r','c','person','posting','x','wrong month','draft',1,'maker',3,1)"
    );
    await assert.rejects(() =>
      run(
        "update hr_leave_source_month_revocation set status='approved',version=2,reviewer_period_confirmed=1,reviewed_by='maker',reviewed_at=4,review_reason='reviewed' where id='r'"
      )
    );
    await run(
      "update hr_leave_source_month_revocation set status='approved',version=2,reviewer_period_confirmed=1,reviewed_by='reviewer',reviewed_at=4,review_reason='reviewed' where id='r'"
    );
    await assert.rejects(() =>
      run(
        "update hr_leave_source_month_revocation set reason='rewritten' where id='r'"
      )
    );
    await assert.rejects(() =>
      run("delete from hr_leave_source_month_revocation where id='r'")
    );
    await run(
      "delete from hr_leave_source_month_active where posting_id='posting'"
    );
    await assert.rejects(() =>
      run(
        "insert into hr_leave_source_month_active values('posting','c','x',5)"
      )
    );
    assert.equal(
      (
        await rows(
          "select * from hr_leave_source_month_assignment where posting_month='2035-01'"
        )
      ).length,
      1
    );
  } finally {
    await dispose?.();
    sqlite.close();
    await cleanupHrTest(dir);
  }
});
