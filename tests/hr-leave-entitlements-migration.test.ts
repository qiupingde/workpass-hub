import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

const target = '0011_leave_entitlements.sql';
const newTables = [
  'hr_leave_entitlement_account',
  'hr_leave_entitlement_cycle',
  'hr_leave_entitlement_lot',
  'hr_leave_entitlement_allocation',
  'hr_leave_entitlement_event',
  'hr_leave_revocation',
].sort();
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const quote = (id: string) => {
  assert.match(id, /^[a-zA-Z_][a-zA-Z0-9_]*$/);
  return `"${id}"`;
};
test('C3D migration preserves all legacy columns and FK history, rolls back on failure, and enforces funding invariants', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'workpass-c3d-migration-'));
  const url = `file:${directory}/baseline.db`,
    client = createClient({ url });
  const useD1 = process.env.HR_ENTITLEMENT_MIGRATION_D1 === '1';
  let dispose: (() => Promise<void>) | undefined;
  let failure: string | undefined;
  try {
    for (const name of (await readdir('migrations/d1'))
      .filter((name) => /^\d{4}.*\.sql$/.test(name) && name < target)
      .sort())
      await client.executeMultiple(
        await readFile(`migrations/d1/${name}`, 'utf8')
      );
    if (useD1) dispose = await useLocalD1(directory, url);
    const binding = useD1 ? (globalThis as any).__CF_ENV__.DB : null;
    const rows = async (sql: string): Promise<Record<string, any>[]> =>
      useD1
        ? (await binding.prepare(sql).all()).results
        : ((await client.execute(sql)).rows as any);
    const run = async (sql: string) =>
      useD1 ? binding.prepare(sql).run() : client.execute(sql);
    const batch = async (sql: string[]) =>
      useD1
        ? binding.batch(sql.map((s) => binding.prepare(s)))
        : client.batch(sql, 'write');
    await run('PRAGMA foreign_keys=ON');
    const snapshotJson =
      ' { "policy": {"revision":1}, "coverageMinutes":330, "history":["原审批", "unchanged"] } ';
    const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;
    await batch([
      "INSERT INTO hr_company(id,name,created_at,updated_at) VALUES('c','Synthetic migration company',1,1)",
      "INSERT INTO hr_person(id,company_id,full_name,created_by,created_at,updated_at) VALUES('p','c','Synthetic employee','actor',1,1)",
      "INSERT INTO hr_leave_policy(id,company_id,key,revision,status,is_current,definition_json,created_at,updated_at,created_by,code) VALUES('policy','c','old-policy',1,'published',1,'{}',1,1,'actor','OLD')",
      "INSERT INTO hr_leave_workflow(id,company_id,key,revision,status,is_current,definition_json,created_at,updated_at,created_by) VALUES('flow','c','old-flow',1,'published',1,'{}',1,1,'actor')",
      "INSERT INTO hr_leave_balance(id,company_id,person_id,policy_key,year,granted_minutes,accrued_minutes,adjusted_minutes,reserved_minutes,used_minutes,accrued_through,annual_granted,version,updated_at) VALUES('balance','c','p','old-policy',2026,1440,720,-120,330,660,3,1,7,1)",
      "INSERT INTO hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,review_reason,reviewed_by,reviewed_at,version,created_at,updated_at) VALUES('request','c','p','applicant','annual','2026-10-26','2026-10-26','Synthetic leave','approved','Original reason','reviewer',1,4,1,1)",
      `INSERT INTO hr_leave_managed_request(request_id,company_id,policy_id,policy_key,policy_name,workflow_id,balance_id,current_step,step_count,duration_minutes,unit,year,snapshot_json) VALUES('request','c','policy','old-policy','Old policy','flow','balance',1,2,330,'half_day',2026,${literal(snapshotJson)})`,
      "INSERT INTO hr_leave_ledger(id,company_id,balance_id,event_key,kind,minutes,reason,request_id,actor_id,created_at) VALUES('ledger','c','balance','old-consume','consume',330,'Preserve history','request','reviewer',1)",
      "INSERT INTO hr_leave_approval_task(id,company_id,request_id,step_index,user_id,user_name,selector_kind,decision,reason,decided_at) VALUES('task','c','request',0,'reviewer','Reviewer','user','approved','Original approval',1)",
      "INSERT INTO hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) VALUES('segment','request','c','2026-10-26',480,810,330)",
    ]);
    const tableNames = async () =>
      (
        await rows(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name"
        )
      ).map((row) => String(row.name));
    const oldTables = await tableNames(),
      columns: Record<string, string[]> = {};
    for (const table of oldTables)
      columns[table] = (await rows(`PRAGMA table_info(${quote(table)})`)).map(
        (row) => String(row.name)
      );
    const snapshot = async () => {
      const result: Record<string, { count: number; sha256: string }> = {};
      for (const table of oldTables) {
        const data = (
          await rows(
            `SELECT ${columns[table].map(quote).join(',')} FROM ${quote(table)}`
          )
        )
          .map((row) =>
            JSON.stringify(row, (_, value) =>
              typeof value === 'bigint' ? value.toString() : value
            )
          )
          .sort();
        result[table] = { count: data.length, sha256: hash(data.join('\n')) };
      }
      return result;
    };
    const before = await snapshot();
    assert.deepEqual(await rows('PRAGMA foreign_key_check'), []);
    const migration = await readFile(`migrations/d1/${target}`, 'utf8');
    const statements = migration
      .split('--> statement-breakpoint')
      .map((s) => s.replace(/^--.*$/gm, '').trim())
      .filter(Boolean);
    // Exact rollback must restore the old schema as well as its data, even after
    // the copy/drop/rename steps have executed inside the unsuccessful batch.
    await assert.rejects(
      batch([
        ...statements,
        "UPDATE hr_leave_request SET status='not-a-state' WHERE id='request'",
      ]),
      /CHECK/i
    );
    assert.deepEqual(await tableNames(), oldTables);
    assert.deepEqual(await snapshot(), before);
    assert.equal(
      (await rows('PRAGMA table_info(hr_leave_managed_request)')).some(
        (row) => row.name === 'funding_kind'
      ),
      false
    );
    await batch(statements);
    assert.deepEqual(
      (await tableNames()).filter((name) => !oldTables.includes(name)),
      newTables
    );
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(await rows('PRAGMA foreign_key_check'), []);
    for (const table of newTables)
      assert.equal(
        Number((await rows(`SELECT count(*) n FROM ${quote(table)}`))[0].n),
        0
      );
    assert.deepEqual(
      await rows(
        'SELECT funding_kind,balance_id,entitlement_account_id,funding_quantity_ticks,funding_unit,funding_scale,snapshot_json FROM hr_leave_managed_request'
      ),
      [
        {
          funding_kind: 'legacy_aggregate',
          balance_id: 'balance',
          entitlement_account_id: null,
          funding_quantity_ticks: null,
          funding_unit: null,
          funding_scale: null,
          snapshot_json: snapshotJson,
        },
      ]
    );
    assert.deepEqual(
      await rows(
        'SELECT closed_at,closed_to_account_id,closure_snapshot_json FROM hr_leave_balance'
      ),
      [
        {
          closed_at: null,
          closed_to_account_id: null,
          closure_snapshot_json: null,
        },
      ]
    );
    const constraints: string[] = [];
    const reject = async (
      name: string,
      sql: string,
      pattern = /CHECK|UNIQUE|FOREIGN KEY|NOT NULL/i
    ) => {
      await assert.rejects(run(sql), pattern);
      constraints.push(name);
    };
    await run(
      "INSERT INTO hr_leave_entitlement_account(id,company_id,person_id,policy_key,unit,ticks_per_unit,automatic_grant_start_on,created_at,updated_at) VALUES('account','c','p','new-policy','day',2,'2026-01-01',1,1)"
    );
    await reject(
      'account unit and scale must agree',
      "UPDATE hr_leave_entitlement_account SET ticks_per_unit=1 WHERE id='account'"
    );
    await reject(
      'legacy closure requires permanent metadata',
      "UPDATE hr_leave_entitlement_account SET legacy_policy_key='old-policy' WHERE id='account'"
    );
    await reject(
      'legacy balance closure requires target and snapshot',
      "UPDATE hr_leave_balance SET closed_at=1 WHERE id='balance'"
    );
    await reject(
      'legacy managed row must retain real balance',
      "UPDATE hr_leave_managed_request SET balance_id=NULL WHERE request_id='request'"
    );
    await reject(
      'managed funding cannot reference both accounts',
      "UPDATE hr_leave_managed_request SET entitlement_account_id='account' WHERE request_id='request'"
    );
    await reject(
      'old ledger still requires its real balance',
      "UPDATE hr_leave_ledger SET balance_id=NULL WHERE id='ledger'"
    );
    await run(
      "INSERT INTO hr_leave_entitlement_cycle(id,company_id,account_id,year,policy_id,policy_revision,carry_rule_json) VALUES('cycle','c','account',2026,'policy',1,'{}')"
    );
    await reject(
      'one account/year cycle',
      "INSERT INTO hr_leave_entitlement_cycle(id,company_id,account_id,year,policy_id,policy_revision,carry_rule_json) VALUES('cycle2','c','account',2026,'policy',2,'{}')"
    );
    await reject(
      'settlement requires complete frozen result',
      "UPDATE hr_leave_entitlement_cycle SET status='settled' WHERE id='cycle'"
    );
    await run(
      "UPDATE hr_leave_entitlement_cycle SET status='settled',eligible_ticks=3,carried_ticks=2,expired_ticks=10,settled_at=1,settlement_event_key='settle' WHERE id='cycle'"
    );
    constraints.push(
      'ineligible generation expiry does not equal eligible-minus-carried'
    );
    await reject(
      'carry cannot exceed eligible amount',
      "UPDATE hr_leave_entitlement_cycle SET carried_ticks=4 WHERE id='cycle'"
    );
    const grant =
      "INSERT INTO hr_leave_entitlement_lot(id,company_id,account_id,person_id,valid_from,expires_on,granted_ticks,cycle_id,policy_id,policy_revision,source_kind,source_claim_key,source_json,policy_snapshot_json,applicability_basis,reason,created_by,created_at,updated_at) VALUES('lot','c','account','p','2026-01-01','2026-12-31',4,'cycle','policy',1,'manual_confirmation','claim','{}','{}','Synthetic basis','Synthetic reason','actor',1,1)";
    await run(grant);
    await reject(
      'no zero grant placeholder',
      "UPDATE hr_leave_entitlement_lot SET granted_ticks=0 WHERE id='lot'"
    );
    await reject(
      'quantity stays within exact integer budget',
      "UPDATE hr_leave_entitlement_lot SET granted_ticks=2147483648 WHERE id='lot'"
    );
    await reject(
      'lot buckets conserve grant',
      "UPDATE hr_leave_entitlement_lot SET reserved_ticks=3,used_ticks=2 WHERE id='lot'"
    );
    await reject(
      'reversal requires complete amount',
      "UPDATE hr_leave_entitlement_lot SET status='reversed' WHERE id='lot'"
    );
    await reject(
      'source claim cannot be reused',
      grant.replace("('lot'", "('lot2'")
    );
    await run(
      "INSERT INTO hr_leave_entitlement_allocation(id,company_id,account_id,lot_id,request_id,date,ticks,created_at,updated_at) VALUES('allocation','c','account','lot','request','2026-10-26',1,1,1)"
    );
    await reject(
      'allocation positive tick count',
      "UPDATE hr_leave_entitlement_allocation SET ticks=0 WHERE id='allocation'"
    );
    await reject(
      'allocation explicit lifecycle',
      "UPDATE hr_leave_entitlement_allocation SET status='cancelled' WHERE id='allocation'"
    );
    await run(
      "INSERT INTO hr_leave_revocation(id,company_id,request_id,person_id,request_version,requested_by,requested_at,reason,snapshot_json,updated_at) VALUES('revocation','c','request','p',4,'applicant',1,'Synthetic revoke','{}',1)"
    );
    await reject(
      'one pending revocation per leave',
      "INSERT INTO hr_leave_revocation(id,company_id,request_id,person_id,request_version,requested_by,requested_at,reason,snapshot_json,updated_at) VALUES('revocation2','c','request','p',4,'applicant',1,'Synthetic revoke','{}',1)"
    );
    await reject(
      'reviewed revocation requires reviewer and timestamp',
      "UPDATE hr_leave_revocation SET status='approved' WHERE id='revocation'"
    );
    await assert.rejects(batch(statements), /already exists/i);
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(await rows('PRAGMA foreign_key_check'), []);
    const report = {
      passed: true,
      provider: useD1 ? 'isolated-local-workerd-d1' : 'isolated-libsql-sqlite',
      migration: `migrations/d1/${target}`,
      migrationSha256: hash(migration),
      scriptSha256: hash(
        await readFile('tests/hr-leave-entitlements-migration.test.ts', 'utf8')
      ),
      statements: statements.length,
      oldTableCount: oldTables.length,
      newTables,
      originalColumnValuesUnchanged: true,
      jsonBytesUnchanged: true,
      rollbackRestoredSchemaAndData: true,
      repeatMigrationRejected: true,
      foreignKeyViolations: 0,
      constraints,
    };
    if (process.env.HR_ENTITLEMENT_MIGRATION_REPORT)
      await writeFile(
        process.env.HR_ENTITLEMENT_MIGRATION_REPORT,
        JSON.stringify(report, null, 2) + '\n'
      );
    console.log(JSON.stringify(report));
  } catch (error) {
    // Detach native libsql error/statement handles before Windows cleanup.
    failure =
      error instanceof Error
        ? `${error.name}: ${error.message}\n${error.stack ?? ''}`
        : String(error);
    console.error(failure);
  } finally {
    await dispose?.();
    client.close();
    await cleanupHrTest(directory);
  }
  if (failure) throw new Error(failure);
});
