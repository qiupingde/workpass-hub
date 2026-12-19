import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import {
  applyD1Migrations,
  comparableChecks,
  extractCheckExpressions,
} from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

type Value = string | number | null;
type Row = Record<string, Value>;
const basic: Row = {
  source_fingerprint: 'a'.repeat(64),
  posting_month: '2035-01',
  reason: 'reason',
  status: 'draft',
  version: 1,
  proposer_period_confirmed: 1,
  reviewer_period_confirmed: null,
  reviewed_by: null,
  reviewed_at: null,
  review_reason: null,
  created_by: 'maker',
};
function scenarios(table: string): Row[] {
  if (table === 'hr_bank_beneficiary')
    return [null, -1, 0, 1, 2, 3].map((slot) => ({ slot }));
  if (table === 'hr_face_session')
    return [null, -1, 0, 1, 2].map((attendance_evidence_required) => ({
      attendance_evidence_required,
    }));
  if (table === 'hr_payroll_public_financial_snapshot')
    return [1, 0, -1, null].flatMap((revision) =>
      ['{}', '[]', '{"a":1}', 'bad', '', null].map((payload_json) => ({
        revision,
        payload_json,
      }))
    );
  if (table === 'hr_leave_source_publication') {
    const rows: Row[] = [];
    for (const status of ['published', 'withdrawn', 'invalid', null])
      for (const withdrawn_at of [null, 1])
        for (const withdrawn_by of [null, 'reviewer'])
          for (const withdrawal_reason of [null, '', 'reason'])
            rows.push({
              source_fingerprint: 'a'.repeat(64),
              revision: 1,
              version: 1,
              status,
              withdrawn_at,
              withdrawn_by,
              withdrawal_reason,
            });
    const variants: Row[] = [
      { source_fingerprint: 'a'.repeat(63) },
      { revision: 0 },
      { version: 0 },
      { source_fingerprint: null },
    ];
    return [...rows, ...variants.map((x) => ({ ...rows[0], ...x }))];
  }
  const rows: Row[] = [];
  for (const status of ['draft', 'approved', 'cancelled', 'invalid', null])
    for (const reviewer_period_confirmed of [null, 0, 1])
      for (const reviewed_by of [null, 'maker', 'reviewer'])
        for (const reviewed_at of [null, 1])
          for (const review_reason of [null, '', 'reason'])
            rows.push({
              ...basic,
              status,
              reviewer_period_confirmed,
              reviewed_by,
              reviewed_at,
              review_reason,
            });
  const variants: Row[] = [
    { source_fingerprint: 'a'.repeat(63) },
    { posting_month: '2035-99' },
    { posting_month: '1999-12' },
    { posting_month: '2200-01' },
    { reason: '' },
    { version: 0 },
    { proposer_period_confirmed: 0 },
    { posting_month: null },
  ];
  return [...rows, ...variants.map((x) => ({ ...basic, ...x }))];
}
const literal = (v: Value) =>
  v === null
    ? 'NULL'
    : typeof v === 'number'
      ? String(v)
      : `'${v.replaceAll("'", "''")}'`;
function query(table: string, checks: string[], rows: Row[]) {
  const columns = Object.keys(rows[0]);
  const values = rows
    .map(
      (r, i) => `(${i},${columns.map((c) => literal(r[c] ?? null)).join(',')})`
    )
    .join(',');
  const names = ['n', ...columns].map((x) => `"${x}"`).join(',');
  const accepted = checks.map((c) => `((${c}) IS NOT 0)`).join(' AND ');
  return `WITH input(${names}) AS (VALUES ${values}) SELECT n,(${accepted}) AS accepted FROM input AS "${table}" ORDER BY n`;
}

test('published anonymous and schema named constraints remain behaviourally equivalent on SQLite and D1', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-check-equivalence-'));
  const migrated = createClient({ url: `file:${join(dir, 'migrated.db')}` });
  const pushed = createClient({ url: `file:${join(dir, 'pushed.db')}` });
  let proxy: any;
  try {
    await applyD1Migrations(migrated);
    const p = spawnSync(
      process.execPath,
      [
        'node_modules/drizzle-kit/bin.cjs',
        'push',
        '--dialect=sqlite',
        '--schema=src/config/db/schema.sqlite.ts',
        `--url=file:${join(dir, 'pushed.db')}`,
        '--force',
      ],
      { encoding: 'utf8' }
    );
    assert.equal(p.status, 0, p.stdout + p.stderr);
    const configPath = join(dir, 'wrangler.json');
    await writeFile(
      configPath,
      JSON.stringify({
        name: 'isolated-check-equivalence',
        compatibility_date: '2025-01-01',
        d1_databases: [
          {
            binding: 'DB',
            database_name: 'isolated-check-equivalence',
            database_id: '00000000-0000-0000-0000-000000000011',
          },
        ],
      })
    );
    const { getPlatformProxy } = await import('wrangler');
    proxy = await getPlatformProxy<{ DB: any }>({
      configPath,
      persist: { path: join(dir, 'd1') },
    });
    for (const table of [
      'hr_bank_beneficiary',
      'hr_face_session',
      'hr_leave_source_month_assignment',
      'hr_leave_source_month_revocation',
      'hr_leave_source_publication',
      'hr_payroll_public_financial_snapshot',
    ]) {
      const read = async (c: any) =>
        String(
          (
            await c.execute({
              sql: 'SELECT sql FROM sqlite_master WHERE type=? AND name=?',
              args: ['table', table],
            })
          ).rows[0].sql
        );
      const a = await read(migrated),
        b = await read(pushed);
      assert.deepEqual(comparableChecks(table, a), comparableChecks(table, b));
      assert.notDeepEqual(
        comparableChecks(table, a.replace(/CHECK\s*\(/i, 'CHECK (0 AND ')),
        comparableChecks(table, b),
        'changed checks must not be hidden'
      );
      const rows = scenarios(table),
        qa = query(table, extractCheckExpressions(a), rows),
        qb = query(table, extractCheckExpressions(b), rows);
      const sqliteA = (await migrated.execute(qa)).rows.map((r) =>
          Number(r.accepted)
        ),
        sqliteB = (await pushed.execute(qb)).rows.map((r) =>
          Number(r.accepted)
        );
      assert.deepEqual(sqliteA, sqliteB, `${table}: SQLite`);
      assert.ok(
        sqliteA.includes(0) && sqliteA.includes(1),
        `${table}: positive and negative cases`
      );
      for (const [label, sql] of [
        ['migration', qa],
        ['schema', qb],
      ] as const) {
        const result = await proxy.env.DB.prepare(sql).all();
        assert.deepEqual(
          result.results.map((r: any) => Number(r.accepted)),
          sqliteA,
          `${table}: D1 ${label}`
        );
      }
    }
  } finally {
    await proxy?.dispose();
    pushed.close();
    await cleanupHrTest(dir, { $client: migrated });
  }
});
