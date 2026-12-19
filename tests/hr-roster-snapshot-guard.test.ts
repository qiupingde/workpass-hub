import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';
import { sql } from 'drizzle-orm';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';

import {
  parseRosterSnapshot,
  rosterSnapshotMatchesSegments,
} from '../src/modules/hr/leave-management/roster-snapshot';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('future roster snapshot binds tenant, business dates and exact persisted intervals atomically', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-roster-proof-'));
  const url = `file:${join(dir, 'test.db')}`,
    sqlite = createClient({ url });
  for (const s of [
    'create table hr_company(id text primary key, name text not null)',
    "create table hr_leave_managed_request(request_id text primary key, company_id text not null, calculation_mode text not null check(calculation_mode in ('fixed','roster')), snapshot_json text not null, duration_minutes integer not null check(duration_minutes>0), status text not null)",
    'create table hr_leave_segment(id text primary key, request_id text not null, company_id text not null, date text not null, business_date text not null, start_minute integer not null, end_minute integer not null, charge_minutes integer not null, check(start_minute>=0 and end_minute<=1440 and end_minute>start_minute and charge_minutes=end_minute-start_minute), unique(request_id,date,start_minute))',
  ])
    await sqlite.execute(s);
  const migration = (
    await readFile('migrations/d1/0051_leave_roster_source_proof.sql', 'utf8')
  )
    .split('--> statement-breakpoint')
    .map((v) => v.trim())
    .filter(Boolean);
  for (const statement of migration) await sqlite.execute(statement);
  const dispose = await useLocalD1(dir, url),
    d1 = (globalThis as any).__CF_ENV__.DB;
  const snapshot = {
    version: 2,
    source: 'roster',
    sourceFingerprint: 'a'.repeat(64),
    intervals: [
      {
        date: '2035-01-01',
        businessDate: '2035-01-01',
        startMinute: 1320,
        endMinute: 1440,
        chargeMinutes: 120,
      },
      {
        date: '2035-01-02',
        businessDate: '2035-01-01',
        startMinute: 0,
        endMinute: 120,
        chargeMinutes: 120,
      },
    ],
  };
  const captured = JSON.stringify({ segmentSnapshot: snapshot });
  const dialect = new SQLiteSyncDialect();
  const compile = (statement: ReturnType<typeof sql>) =>
    dialect.sqlToQuery(statement);
  try {
    assert.deepEqual(parseRosterSnapshot(snapshot), snapshot);
    assert.throws(() =>
      parseRosterSnapshot({
        ...snapshot,
        intervals: [{ ...snapshot.intervals[1], businessDate: '2034-12-31' }],
      })
    );
    assert.throws(() =>
      parseRosterSnapshot({
        ...snapshot,
        intervals: [snapshot.intervals[0], snapshot.intervals[0]],
      })
    );
    for (const [exec, query, batch] of [
      [
        (s: string, args: any[] = []) => sqlite.execute({ sql: s, args }),
        (s: string, args: any[] = []) =>
          sqlite.execute({ sql: s, args }).then((r) => r.rows),
        (items: Array<{ sql: string; args: any[] }>) =>
          sqlite.batch(items, 'write'),
      ],
      [
        (s: string, args: any[] = []) =>
          d1
            .prepare(s)
            .bind(...args)
            .run(),
        (s: string, args: any[] = []) =>
          d1
            .prepare(s)
            .bind(...args)
            .all()
            .then((r: any) => r.results),
        (items: Array<{ sql: string; args: any[] }>) =>
          d1.batch(items.map((v) => d1.prepare(v.sql).bind(...v.args))),
      ],
    ] as const) {
      await exec("insert into hr_company values('c','Synthetic')");
      await assert.rejects(() =>
        batch([
          {
            sql: "insert into hr_leave_managed_request values('bad','c','roster',?,240,'pending')",
            args: [captured],
          },
          {
            sql: "insert into hr_leave_roster_source_proof values('bad','other',?)",
            args: [captured],
          },
        ])
      );
      assert.equal(
        (
          await query(
            "select request_id from hr_leave_managed_request where request_id='bad'"
          )
        ).length,
        0
      );
      await batch([
        {
          sql: "insert into hr_leave_managed_request values('r','c','roster',?,240,'pending')",
          args: [captured],
        },
        {
          sql: "insert into hr_leave_roster_source_proof values('r','c',?)",
          args: [captured],
        },
        {
          sql: "insert into hr_leave_segment values('a','r','c','2035-01-01','2035-01-01',1320,1440,120)",
          args: [],
        },
        {
          sql: "insert into hr_leave_segment values('b','r','c','2035-01-02','2035-01-01',0,120,120)",
          args: [],
        },
      ]);
      await assert.rejects(() =>
        exec(
          "update hr_leave_roster_source_proof set snapshot_json='{}' where request_id='r'"
        )
      );
      await assert.rejects(() =>
        exec("delete from hr_leave_roster_source_proof where request_id='r'")
      );
      const predicate = rosterSnapshotMatchesSegments('c', 'r', captured);
      const select = compile(sql`select ${predicate} as ok`);
      assert.equal(Number((await query(select.sql, select.params))[0].ok), 1);
      const wrongTenant = compile(
        sql`select ${rosterSnapshotMatchesSegments('other', 'r', captured)} as ok`
      );
      assert.equal(
        Number((await query(wrongTenant.sql, wrongTenant.params))[0].ok),
        0
      );
      const guard = compile(
        sql`update hr_company set name=case when ${predicate} then name else null end where id='c'`
      );
      // A changed business date between preflight and write aborts the whole
      // batch, including the attempted approval state transition.
      await assert.rejects(() =>
        batch([
          {
            sql: "update hr_leave_segment set business_date='2035-01-02' where id='b'",
            args: [],
          },
          { sql: guard.sql, args: guard.params },
          {
            sql: "update hr_leave_managed_request set status='approved' where request_id='r'",
            args: [],
          },
        ])
      );
      assert.equal(
        (
          await query("select business_date from hr_leave_segment where id='b'")
        )[0].business_date,
        '2035-01-01'
      );
      assert.equal(
        (
          await query(
            "select status from hr_leave_managed_request where request_id='r'"
          )
        )[0].status,
        'pending'
      );
      await batch([
        { sql: guard.sql, args: guard.params },
        {
          sql: "update hr_leave_managed_request set status='approved' where request_id='r'",
          args: [],
        },
      ]);
      assert.equal(
        (
          await query(
            "select status from hr_leave_managed_request where request_id='r'"
          )
        )[0].status,
        'approved'
      );
      const tampered = JSON.stringify({
        segmentSnapshot: { ...snapshot, sourceFingerprint: 'b'.repeat(64) },
      });
      await assert.rejects(() =>
        exec(
          "update hr_leave_managed_request set snapshot_json=? where request_id='r'",
          [tampered]
        )
      );
      await assert.rejects(() =>
        exec(
          "update hr_leave_managed_request set calculation_mode='fixed' where request_id='r'"
        )
      );
      await assert.rejects(() =>
        exec(
          "update hr_leave_managed_request set company_id='other' where request_id='r'"
        )
      );
      await assert.rejects(() =>
        exec("delete from hr_leave_managed_request where request_id='r'")
      );
      await assert.rejects(() =>
        exec(
          "insert or replace into hr_leave_managed_request values('r','c','fixed',?,240,'pending')",
          [tampered]
        )
      );
      await assert.rejects(() =>
        exec(
          "insert into hr_leave_managed_request values('r','c','fixed',?,240,'pending') on conflict(request_id) do update set calculation_mode='fixed'",
          [tampered]
        )
      );
      await assert.rejects(() =>
        exec(
          "insert or replace into hr_leave_roster_source_proof values('r','c',?)",
          [captured]
        )
      );
      await assert.rejects(() =>
        exec(
          "insert into hr_leave_roster_source_proof values('r','c',?) on conflict(request_id) do update set snapshot_json=excluded.snapshot_json",
          [captured]
        )
      );
      assert.equal(Number((await query(select.sql, select.params))[0].ok), 1);
      const alteredPreflight = compile(
        sql`select ${rosterSnapshotMatchesSegments('c', 'r', tampered)} as ok`
      );
      assert.equal(
        Number(
          (await query(alteredPreflight.sql, alteredPreflight.params))[0].ok
        ),
        0
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
