import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

/** Experimental fixture only; never deploy without downstream safety gates. */
test('candidate migration rejects corrupt history atomically and preserves valid segments', async () => {
  const dir = await mkdtemp(
    join(tmpdir(), 'workpass-multi-segment-migration-')
  );
  const url = `file:${dir}/isolated.db`;
  execFileSync(
    process.execPath,
    [
      'node_modules/drizzle-kit/bin.cjs',
      'push',
      '--dialect=sqlite',
      '--schema=src/config/db/schema.sqlite.ts',
      `--url=${url}`,
      '--force',
    ],
    {
      stdio: 'pipe',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_PROVIDER: 'sqlite',
        DATABASE_URL: url,
      },
    }
  );
  const client = createClient({ url });
  const isD1 = process.env.HR_MULTI_SEGMENT_MIGRATION_D1 === '1';
  let dispose: (() => Promise<void>) | undefined;
  try {
    if (isD1) dispose = await useLocalD1(dir, url);
    const binding = isD1 ? (globalThis as any).__CF_ENV__.DB : undefined;
    const rows = async (statement: string) =>
      isD1
        ? (await binding.prepare(statement).all()).results
        : (await client.execute(statement)).rows;
    const batch = async (statements: string[]) =>
      isD1
        ? binding.batch(statements.map((v) => binding.prepare(v)))
        : client.batch(statements, 'write');
    await batch([
      "insert into hr_company(id,name,created_at,updated_at) values('c','Synthetic C',1,1),('d','Synthetic D',1,1)",
      "insert into hr_person(id,company_id,full_name,created_by,created_at,updated_at) values('p','c','Synthetic','test',1,1)",
      "insert into hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,created_at,updated_at) values('r','c','p','u','annual','2030-01-07','2030-01-07','Synthetic','pending',1,1)",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('s','r','c','2030-01-07',540,660,120)",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('bad','r','d','2030-01-08',540,600,600)",
    ]);
    const candidate = (
      await readFile(
        'tests/fixtures/roster-leave-multi-segment-candidate.sql',
        'utf8'
      )
    )
      .split('--> statement-breakpoint')
      .map((v) => v.trim())
      .filter(Boolean);
    const audit = `update hr_company set name=case when exists(select 1 from hr_leave_segment s left join hr_leave_request r on r.id=s.request_id where r.id is null or r.company_id<>s.company_id or length(s.date)<>10 or date(s.date,'+0 days') is not s.date or s.start_minute<0 or s.end_minute>1440 or s.end_minute<=s.start_minute or s.charge_minutes<>s.end_minute-s.start_minute or exists(select 1 from hr_leave_segment t where t.request_id=s.request_id and t.date=s.date and t.id<>s.id and t.start_minute<s.end_minute and t.end_minute>s.start_minute)) then null else name end where id=(select company_id from hr_leave_segment limit 1)`;
    await assert.rejects(() => batch([audit, ...candidate]));
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where type='index' and name='hr_leave_segment_request_date'"
        )
      ).length,
      1
    );
    assert.equal(
      (await rows("select id from hr_leave_segment where id='bad'")).length,
      1
    );
    await batch(["delete from hr_leave_segment where id='bad'"]);
    await batch([audit, ...candidate]);
    assert.equal(
      (
        await rows(
          "select id from hr_leave_segment where id='s' and start_minute=540 and end_minute=660 and charge_minutes=120"
        )
      ).length,
      1
    );
    await batch([
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('s2','r','c','2030-01-07',720,840,120)",
    ]);
    for (const statement of [
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('overlap','r','c','2030-01-07',650,750,100)",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('cross','r','d','2030-01-08',540,600,60)",
      "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('badminutes','r','c','2030-01-08',540,600,600)",
      "update hr_leave_segment set start_minute=600,end_minute=720,charge_minutes=120 where id='s2'",
    ])
      await assert.rejects(() => batch([statement]));
    await assert.rejects(() => batch([audit, ...candidate]));
    assert.equal(
      (await rows("select id from hr_leave_segment where request_id='r'"))
        .length,
      2
    );
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where type='index' and name='hr_leave_segment_request_date_start'"
        )
      ).length,
      1
    );
  } finally {
    client.close();
    await dispose?.();
    await cleanupHrTest(dir);
  }
});
