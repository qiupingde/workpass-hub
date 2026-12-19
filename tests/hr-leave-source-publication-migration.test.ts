import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0039 preserves historical records and requires explicit valid disclosure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-source-pub-')),
    url = `file:${join(dir, 'test.db')}`,
    sqlite = createClient({ url });
  for (const name of [
    'hr_company',
    'hr_person',
    'hr_payroll',
    'hr_leave_source_posting',
    'hr_leave_source_correction',
  ])
    await sqlite.execute(`create table ${name}(id text primary key)`);
  const d1 = process.env.HR_PUBLIC_FINANCIAL_MIGRATION_D1 === '1';
  const dispose = d1
    ? await (await import('./helpers/local-d1')).useLocalD1(dir, url)
    : undefined;
  const driver: any = d1 ? (globalThis as any).__CF_ENV__.DB : null;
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
      ['hr_leave_source_posting', 'posting'],
      ['hr_leave_source_correction', 'correction'],
    ])
      await run(`insert into ${table} values('${id}')`);
    const migration = await readFile(
      'migrations/d1/0039_leave_source_publication.sql',
      'utf8'
    );
    for (const statement of migration
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean))
      await run(statement);
    assert.equal(
      (await rows('select * from hr_leave_source_posting')).length,
      1
    );
    assert.equal(
      (await rows('select * from hr_leave_source_publication')).length,
      0
    );
    const values =
      "('p','c','person','wage','posting','correction','" +
      'a'.repeat(64) +
      "',1,1,'published',1,'actor',null,null,null)";
    await run('insert into hr_leave_source_publication values' + values);
    await assert.rejects(() =>
      run(
        'insert into hr_leave_source_publication values' +
          values.replace("'p'", "'q'").replace(',1,1,', ',2,1,')
      )
    );
    await assert.rejects(() =>
      run(
        "update hr_leave_source_publication set status='withdrawn',withdrawn_at=2,withdrawn_by='actor' where id='p'"
      )
    );
  } finally {
    await dispose?.();
    sqlite.close();
    await cleanupHrTest(dir);
  }
});
