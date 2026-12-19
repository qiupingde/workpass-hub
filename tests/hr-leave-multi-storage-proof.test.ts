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

test('0053 guards hypothetical roster writes, concurrency and irreversible rollback without enabling roster', async () => {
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
    const d1 = process.env.HR_MULTI_PROOF_D1 === '1';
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
    await batch(await readD1Migration('0053_leave_segment_multi_storage.sql'));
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
      segmentSnapshot: {
        version: 2,
        source: 'roster',
        sourceFingerprint: 'a'.repeat(64),
        intervals,
      },
    });
    const literal = snapshot.replaceAll("'", "''");
    await batch([
      `insert into hr_leave_managed_request values('new','c','roster','${literal}')`,
    ]);
    await assert.rejects(() =>
      batch([
        "insert into hr_leave_segment values('early','new','c','2030-01-07','2030-01-07',540,660,120)",
      ])
    );
    await batch([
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
      "insert or replace into hr_leave_roster_source_proof values('new','c','{}')",
      "insert or replace into hr_leave_managed_request values('new','c','roster','{}')",
      "insert or replace into hr_leave_segment values('n1','new','c','2030-01-07','2030-01-07',540,660,120)",
    ])
      await assert.rejects(() => batch([sql]));
    assert.equal(
      (await rows("select id from hr_leave_segment where request_id='new'"))
        .length,
      2
    );
    const rollback = d1MigrationStatements(
      await readFile(
        'migrations/rollback/0053_leave_segment_multi_storage.sql',
        'utf8'
      )
    );
    await assert.rejects(() => batch(rollback));
    assert.equal(
      (await rows("select id from hr_leave_segment where request_id='new'"))
        .length,
      2
    );
    assert.equal(
      (
        await rows(
          "select name from sqlite_master where name='hr_leave_segment_request_date_start'"
        )
      ).length,
      1
    );
    await batch([
      "insert into hr_leave_request values('race','c','p','2030-01-07','2030-01-08')",
    ]);
    const overlap = [
      {
        date: '2030-01-07',
        businessDate: '2030-01-07',
        startMinute: 500,
        endMinute: 600,
        chargeMinutes: 100,
      },
      {
        date: '2030-01-07',
        businessDate: '2030-01-07',
        startMinute: 550,
        endMinute: 650,
        chargeMinutes: 100,
      },
    ];
    const raceSnapshot = JSON.stringify({
      segmentSnapshot: {
        version: 2,
        source: 'roster',
        sourceFingerprint: 'b'.repeat(64),
        intervals: overlap,
      },
    }).replaceAll("'", "''");
    await batch([
      `insert into hr_leave_managed_request values('race','c','roster','${raceSnapshot}')`,
      `insert into hr_leave_roster_source_proof values('race','c','${raceSnapshot}')`,
    ]);
    {
      const secondClient = d1 ? undefined : createClient({ url });
      const raceTwo =
        "insert into hr_leave_segment values('race2','race','c','2030-01-07','2030-01-07',550,650,100)";
      let raced: PromiseSettledResult<unknown>[];
      try {
        raced = await Promise.allSettled([
          batch([
            "insert into hr_leave_segment values('race1','race','c','2030-01-07','2030-01-07',500,600,100)",
          ]),
          d1 ? batch([raceTwo]) : secondClient!.batch([raceTwo], 'write'),
        ]);
      } finally {
        secondClient?.close();
      }
      assert.equal(raced.filter((r) => r.status === 'fulfilled').length, 1);
      raced = [];
    }
    assert.equal(
      (await rows("select id from hr_leave_segment where request_id='race'"))
        .length,
      1
    );
    await batch([
      "insert into hr_leave_request values('badproof','c','p','2030-01-07','2030-01-08')",
    ]);
    const bad = JSON.stringify({
      segmentSnapshot: {
        version: 2,
        source: 'roster',
        sourceFingerprint: 'z'.repeat(64),
        intervals,
      },
    }).replaceAll("'", "''");
    await batch([
      `insert into hr_leave_managed_request values('badproof','c','roster','${bad}')`,
      `insert into hr_leave_roster_source_proof values('badproof','c','${bad}')`,
    ]);
    await assert.rejects(() =>
      batch([
        "insert into hr_leave_segment values('bad','badproof','c','2030-01-07','2030-01-07',540,660,120)",
      ])
    );
  } finally {
    await dispose?.();
    await cleanupHrTest(dir, { $client: client });
  }
});
