import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from '../../../tests/helpers/hr-test-cleanup';
import { useLocalD1 } from '../../../tests/helpers/local-d1';

const dir = await mkdtemp(join(tmpdir(), 'workpass-scheduling-migration-d1-'));
const url = `file:${join(dir, 'baseline.db')}`;
const client = createClient({ url });
let dispose: (() => Promise<void>) | undefined;
const checks: Array<{ check: string; status: 'passed' }> = [];
try {
  for (const file of [
    '0000_lazy_sentinel.sql',
    '0001_mobile_face.sql',
    '0002_bank_payroll_exports.sql',
    '0003_leave_management.sql',
  ])
    await client.executeMultiple(
      await readFile(`migrations/d1/${file}`, 'utf8')
    );
  dispose = await useLocalD1(dir, url);
  const db = (globalThis as any).__CF_ENV__.DB;
  for (const sql of [
    "INSERT INTO hr_company(id,name,created_at,updated_at) VALUES('company','Synthetic D1 migration company',1,1)",
    "INSERT INTO hr_person(id,company_id,full_name,created_by,created_at,updated_at) VALUES('person','company','Synthetic worker','owner',1,1)",
    "INSERT INTO hr_membership(id,company_id,user_id,role,person_id,created_at,updated_at) VALUES('owner','company','owner','admin','person',1,1)",
    "INSERT INTO hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,version,created_at,updated_at) VALUES('legacy','company','person','owner','annual','2035-06-01','2035-06-01','Synthetic prior leave','approved',2,1,1)",
  ])
    await db.prepare(sql).run();
  const legacyTables = [
    'hr_company',
    'hr_person',
    'hr_membership',
    'hr_leave_request',
  ];
  const before = await Promise.all(
    legacyTables.map((t) => db.prepare(`SELECT * FROM ${t}`).all())
  );
  const statements = (
    await readFile('migrations/d1/0004_scheduling.sql', 'utf8')
  )
    .split('--> statement-breakpoint')
    .map((v) => v.trim())
    .filter(Boolean);
  await db.batch(statements.map((sql) => db.prepare(sql)));
  const after = await Promise.all(
    legacyTables.map((t) => db.prepare(`SELECT * FROM ${t}`).all())
  );
  assert.deepEqual(
    after.map((r) => r.results),
    before.map((r) => r.results)
  );
  checks.push({
    check:
      '0004 applies as a real local D1 batch and preserves four populated legacy tables',
    status: 'passed',
  });
  for (const table of [
    'hr_schedule_shift',
    'hr_schedule_assignment',
    'hr_schedule_snapshot',
  ]) {
    assert.equal(
      (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n,
      0
    );
  }
  assert.deepEqual(
    (await db.prepare('PRAGMA foreign_key_check').all()).results,
    []
  );
  checks.push({
    check: 'three new tables start empty and foreign_key_check is empty',
    status: 'passed',
  });
  const shift = (id: string, key: string, rev: number, current = 0) =>
    db
      .prepare(
        "INSERT INTO hr_schedule_shift(id,company_id,key,code,revision,is_current,definition_json,created_by,created_at,updated_at) VALUES(?,'company',?,'DAY',?,?,'{}','owner',1,1)"
      )
      .bind(id, key, rev, current);
  await shift('shift', 'chain', 1, 1).run();
  await assert.rejects(shift('duplicate', 'chain', 1).run(), /UNIQUE/);
  await assert.rejects(
    shift('current-duplicate', 'other-chain', 1, 1).run(),
    /UNIQUE/
  );
  checks.push({
    check: 'revision and current-code unique indexes reject duplicates',
    status: 'passed',
  });
  await assert.rejects(
    db
      .prepare(
        "UPDATE hr_schedule_shift SET definition_json='broken' WHERE id='shift'"
      )
      .run(),
    /CHECK/
  );
  await assert.rejects(
    db
      .prepare(
        "INSERT INTO hr_schedule_assignment(id,company_id,person_id,shift_id,start_on,end_on,created_by,created_at,updated_at) VALUES('bad','company','person','shift','2035-06-02','2035-06-01','owner',1,1)"
      )
      .run(),
    /CHECK/
  );
  checks.push({
    check: 'JSON and effective-date CHECKs reject invalid values',
    status: 'passed',
  });
  await assert.rejects(
    db.batch([
      shift('rolled-back', 'other-chain', 1),
      shift('dup-revision', 'chain', 1),
    ]),
    /UNIQUE/
  );
  assert.equal(
    (
      await db
        .prepare(
          "SELECT COUNT(*) AS n FROM hr_schedule_shift WHERE id='rolled-back'"
        )
        .first()
    ).n,
    0
  );
  checks.push({
    check: 'failed D1 batch rolls back its preceding successful insert',
    status: 'passed',
  });
  console.log(
    JSON.stringify(
      {
        status: 'passed',
        engine: 'real local workerd/D1',
        baseline: '0000..0003 schema; synthetic legacy rows',
        migration: '0004_scheduling.sql',
        checks,
        remoteServicesUsed: false,
      },
      null,
      2
    )
  );
} finally {
  await dispose?.();
  await cleanupHrTest(dir, { $client: client });
}
