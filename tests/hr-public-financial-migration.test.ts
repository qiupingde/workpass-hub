import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

test('0037 preserves historic publications without fabricating disclosures', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-financial-migration-')),
    url = `file:${join(dir, 'test.db')}`,
    sqlite = createClient({ url });
  for (const name of [
    'hr_company',
    'hr_person',
    'hr_payroll',
    'hr_payroll_publication',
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
    await run("insert into hr_company values('co')");
    await run("insert into hr_person values('person')");
    await run("insert into hr_payroll values('payroll')");
    await run("insert into hr_payroll_publication values('old')");
    const migration = await readFile(
      'migrations/d1/0037_payroll_public_financial_snapshot.sql',
      'utf8'
    );
    for (const statement of migration
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean))
      await run(statement);
    assert.equal(
      (await rows('select * from hr_payroll_publication')).length,
      1
    );
    assert.equal(
      (await rows('select * from hr_payroll_public_financial_snapshot')).length,
      0
    );
    const insert =
      "insert into hr_payroll_public_financial_snapshot values('s1','co','person','payroll','old',1,1,'{}','actor',1)";
    await run(insert);
    await assert.rejects(() => run(insert.replace("'s1'", "'s2'")));
  } finally {
    await dispose?.();
    sqlite.close();
    await cleanupHrTest(dir);
  }
});
