import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import {
  d1MigrationStatements,
  readD1Migration,
} from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('candidate preserves legacy single-day behaviour and binds future multi-segments to immutable proof', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-gated-segments-'));
  const url = `file:${join(dir, 'isolated.db')}`;
  const client = createClient({ url });
  let dispose: (() => Promise<void>) | undefined;
  try {
    await client.batch(
      [
        'create table hr_company(id text primary key not null)',
        'create table hr_person(id text primary key not null,company_id text not null)',
        'create table hr_leave_request(id text primary key not null,company_id text not null,person_id text not null,start_on text not null,end_on text not null)',
        'create table hr_leave_managed_request(request_id text primary key not null,company_id text not null,calculation_mode text not null,snapshot_json text not null)',
        'create table hr_leave_segment(id text primary key not null,request_id text not null,company_id text not null,date text not null,business_date text,start_minute integer not null,end_minute integer not null,charge_minutes integer not null)',
        'create unique index hr_leave_segment_request_date on hr_leave_segment(request_id,date)',
      ],
      'write'
    );
    const d1 = process.env.HR_GATED_SEGMENTS_D1 === '1';
    if (d1) dispose = await useLocalD1(dir, url);
    const db = d1 ? (globalThis as any).__CF_ENV__.DB : undefined;
    const batch = async (sqls: string[]) =>
      d1
        ? db.batch(sqls.map((s) => db.prepare(s)))
        : client.batch(sqls, 'write');
    const rows = async (sql: string) =>
      d1
        ? (await db.prepare(sql).all()).results
        : (await client.execute(sql)).rows;
    await batch([
      "insert into hr_company values('c')",
      "insert into hr_person values('p','c')",
      "insert into hr_leave_request values('old','c','p','2030-01-07','2030-01-08'),('new','c','p','2030-01-07','2030-01-08')",
      "insert into hr_leave_segment values('legacy','old','c','2030-01-07',null,540,660,120)",
    ]);
    await batch(await readD1Migration('0051_leave_roster_source_proof.sql'));
    await batch(await readD1Migration('0052_leave_segment_integrity.sql'));
    await batch(
      d1MigrationStatements(
        await readFile(
          'tests/fixtures/roster-leave-multi-segment-gated-candidate.sql',
          'utf8'
        )
      )
    );
    assert.equal(
      (await rows("select * from hr_leave_segment where id='legacy'")).length,
      1
    );
    await assert.rejects(() =>
      batch([
        "insert into hr_leave_segment values('old2','old','c','2030-01-07',null,720,780,60)",
      ])
    );
    await batch([
      "insert into hr_leave_segment values('old2','old','c','2030-01-08',null,720,780,60)",
    ]);
    const intervals = [
      {
        date: '2030-01-07',
        businessDate: '2030-01-07',
        startMinute: 540,
        endMinute: 660,
        chargeMinutes: 120,
      },
      {
        date: '2030-01-07',
        businessDate: '2030-01-07',
        startMinute: 720,
        endMinute: 780,
        chargeMinutes: 60,
      },
    ];
    const snapshot = JSON.stringify({
      segmentSnapshot: { version: 2, source: 'roster', intervals },
    });
    const literal = snapshot.replaceAll("'", "''");
    await batch([
      `insert into hr_leave_managed_request values('new','c','roster','${literal}')`,
      `insert into hr_leave_roster_source_proof values('new','c','${literal}')`,
    ]);
    await batch([
      "insert into hr_leave_segment values('n1','new','c','2030-01-07','2030-01-07',540,660,120)",
      "insert into hr_leave_segment values('n2','new','c','2030-01-07','2030-01-07',720,780,60)",
    ]);
    for (const sql of [
      "insert into hr_leave_segment values('forged','new','c','2030-01-07','2030-01-07',800,860,60)",
      "insert into hr_leave_segment values('overlap','new','c','2030-01-07','2030-01-07',600,750,150)",
      "update hr_leave_segment set request_id='old',business_date=null,date='2030-01-08',start_minute=800,end_minute=860,charge_minutes=60 where id='n1'",
      "delete from hr_leave_segment where id='n1'",
      "update hr_leave_roster_source_proof set snapshot_json='{}' where request_id='new'",
    ])
      await assert.rejects(() => batch([sql]));
    assert.equal(
      (await rows("select id from hr_leave_segment where request_id='new'"))
        .length,
      2
    );
  } finally {
    await dispose?.();
    await cleanupHrTest(dir, { $client: client });
  }
});
