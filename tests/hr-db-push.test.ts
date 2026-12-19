import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const require = createRequire(import.meta.url);

test('incremental HR migrations preserve existing data and enforce identity, open-clock and leave-ledger constraints', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-mobile-migration-'));
  const url = `file:${join(dir, 'test.db')}`;
  const client = createClient({ url });
  try {
    await client.executeMultiple(
      await readFile('migrations/d1/0000_lazy_sentinel.sql', 'utf8')
    );
    await client.executeMultiple(`
      INSERT INTO hr_company (id, name, created_at, updated_at) VALUES ('company', 'Existing company', 1, 1);
      INSERT INTO hr_person (id, company_id, full_name, created_by, created_at, updated_at) VALUES ('person', 'company', 'Existing worker', 'owner', 1, 1);
      INSERT INTO hr_site (id, company_id, name, created_at, updated_at) VALUES ('site', 'company', 'Existing site', 1, 1);
      INSERT INTO hr_membership (id, company_id, user_id, role, created_at, updated_at) VALUES ('owner', 'company', 'owner', 'admin', 1, 1), ('second', 'company', 'second', 'hr', 1, 1);
    `);
    const before = (
      await client.execute('SELECT * FROM hr_membership ORDER BY id')
    ).rows;
    await client.executeMultiple(
      await readFile('migrations/d1/0001_mobile_face.sql', 'utf8')
    );
    await client.executeMultiple(
      await readFile('migrations/d1/0002_bank_payroll_exports.sql', 'utf8')
    );
    await client.execute(`INSERT INTO hr_leave_request
      (id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,review_reason,reviewed_by,reviewed_at,version,created_at,updated_at)
      VALUES ('legacy-leave','company','person','owner','annual','2026-10-01','2026-10-02','Existing approved request','approved','Existing review','second',3,2,1,3)`);
    const legacyLeave = (await client.execute('SELECT * FROM hr_leave_request'))
      .rows;
    await client.executeMultiple(
      await readFile('migrations/d1/0003_leave_management.sql', 'utf8')
    );
    await client.executeMultiple(
      await readFile('migrations/d1/0004_scheduling.sql', 'utf8')
    );
    await client.executeMultiple(
      await readFile('migrations/d1/0005_attendance.sql', 'utf8')
    );
    await client.executeMultiple(
      await readFile('migrations/d1/0006_time_batches.sql', 'utf8')
    );
    await client.executeMultiple(
      await readFile('migrations/d1/0007_roster.sql', 'utf8')
    );
    await client.executeMultiple(
      await readFile('migrations/d1/0008_work_limits.sql', 'utf8')
    );
    await client.executeMultiple(
      await readFile('migrations/d1/0009_work_quantities.sql', 'utf8')
    );
    await client.executeMultiple(
      await readFile('migrations/d1/0010_roster_planning.sql', 'utf8')
    );
    await client.batch(
      (await readFile('migrations/d1/0011_leave_entitlements.sql', 'utf8'))
        .split('--> statement-breakpoint')
        .map((statement) => statement.replace(/^--.*$/gm, '').trim())
        .filter(Boolean),
      'write'
    );
    await client.batch(
      (await readFile('migrations/d1/0012_holiday_observances.sql', 'utf8'))
        .split('--> statement-breakpoint')
        .map((statement) => statement.replace(/^--.*$/gm, '').trim())
        .filter(Boolean),
      'write'
    );
    await client.batch(
      (await readFile('migrations/d1/0013_payroll_settlement.sql', 'utf8'))
        .split('--> statement-breakpoint')
        .map((statement) => statement.replace(/^--.*$/gm, '').trim())
        .filter(Boolean),
      'write'
    );
    await client.batch(
      (await readFile('migrations/d1/0014_payroll_windows.sql', 'utf8'))
        .split('--> statement-breakpoint')
        .map((statement) => statement.replace(/^--.*$/gm, '').trim())
        .filter(Boolean),
      'write'
    );
    await client.batch(
      (await readFile('migrations/d1/0015_payroll_adjustments.sql', 'utf8'))
        .split('--> statement-breakpoint')
        .map((statement) => statement.replace(/^--.*$/gm, '').trim())
        .filter(Boolean),
      'write'
    );
    await client.batch(
      (await readFile('migrations/d1/0016_employee_login.sql', 'utf8'))
        .split('--> statement-breakpoint')
        .map((statement) => statement.trim())
        .filter(Boolean),
      'write'
    );
    for (const migration of [
      '0017_attendance_site_access.sql',
      '0019_hr_tenant_domains.sql',
      '0020_tenant_templates.sql',
      '0021_company_organization.sql',
      '0022_face_enrollment_history.sql',
      '0023_site_location.sql',
      '0024_bank_payment_controls.sql',
    ]) {
      await client.executeMultiple(
        await readFile(`migrations/d1/${migration}`, 'utf8')
      );
    }
    assert.deepEqual(
      (await client.execute('SELECT * FROM hr_leave_request')).rows,
      legacyLeave
    );
    for (const table of [
      'hr_leave_managed_request',
      'hr_leave_balance',
      'hr_leave_ledger',
      'hr_leave_approval_task',
      'hr_schedule_shift',
      'hr_schedule_assignment',
      'hr_schedule_snapshot',
      'hr_attendance_event',
      'hr_attendance_event_outcome',
      'hr_attendance_correction',
      'hr_attendance_attachment',
      'hr_time_batch',
      'hr_time_batch_item',
      'hr_schedule_team',
      'hr_schedule_team_member',
      'hr_schedule_plan',
      'hr_schedule_plan_item',
      'hr_schedule_day_control',
      'hr_work_limit_policy',
      'hr_work_limit_evaluation',
      'hr_work_limit_exception',
      'hr_work_limit_day_revision',
      'hr_work_adjustment_policy',
      'hr_work_allowance_policy',
      'hr_work_quantity_statement',
      'hr_work_quantity_line',
      'hr_work_quantity_claim',
      'hr_leave_entitlement_account',
      'hr_leave_entitlement_cycle',
      'hr_leave_entitlement_lot',
      'hr_leave_entitlement_allocation',
      'hr_leave_entitlement_event',
      'hr_leave_revocation',
      'hr_holiday_occurrence',
      'hr_personal_holiday_observance',
      'hr_personal_calendar_day_revision',
      'hr_holiday_component_election',
      'hr_payroll_acknowledgement',
      'hr_payroll_calculation',
      'hr_payroll_calculation_line',
      'hr_payroll_period',
      'hr_payroll_policy',
      'hr_payroll_publication',
      'hr_payroll_source_claim',
      'hr_payroll_component_allocation',
      'hr_payroll_month_component',
      'hr_payroll_window',
      'hr_payroll_window_month',
      'hr_payroll_lineage',
      'hr_payroll_adjustment',
      'hr_payroll_adjustment_calculation',
      'hr_payroll_obligation',
      'hr_payroll_obligation_event',
      'hr_payroll_cash_return',
      'hr_payroll_adjustment_publication',
      'hr_payroll_adjustment_acknowledgement',
      'hr_payroll_valuation_event',
      'hr_attendance_site_access',
      'hr_tenant_domain',
      'hr_tenant_role_policy',
      'hr_tenant_template_application',
      'hr_tenant_template_request_receipt',
      'hr_company_creation_request',
      'hr_organization_unit',
      'hr_person_organization',
      'hr_face_attempt',
    ]) {
      assert.equal(
        (await client.execute(`SELECT COUNT(*) AS count FROM ${table}`)).rows[0]
          .count,
        0,
        'Migration must not invent a historical workflow, retrospectively charge leave or adopt/publish an existing payroll'
      );
    }
    await client.execute(`INSERT INTO hr_leave_balance (id,company_id,person_id,policy_key,year,updated_at)
      VALUES ('balance','company','person','annual',2026,1)`);
    await client.execute(`INSERT INTO hr_time_batch (id,company_id,site_id,date,created_by,selection_json,selection_hash,selected_count,created_at,updated_at)
      VALUES ('batch','company','site','2026-10-01','owner','{}','synthetic',1,1,1)`);
    await client.execute(`INSERT INTO hr_time_batch_item (id,company_id,batch_id,person_id,ordinal,planned_timesheet_id,updated_at)
      VALUES ('batch-item','company','batch','person',0,'planned-time',1)`);
    await assert.rejects(
      client.execute(
        "UPDATE hr_time_batch_item SET stage='saved' WHERE id='batch-item'"
      ),
      /CHECK/
    );
    await assert.rejects(
      client.execute(
        "UPDATE hr_time_batch_item SET excluded=2 WHERE id='batch-item'"
      ),
      /CHECK/
    );
    await assert.rejects(
      client.execute(`INSERT INTO hr_time_batch_item (id,company_id,batch_id,person_id,ordinal,planned_timesheet_id,updated_at)
      VALUES ('duplicate-item','company','batch','person',1,'planned-other',1)`),
      /UNIQUE/
    );
    await assert.rejects(
      client.execute(`INSERT INTO hr_leave_balance (id,company_id,person_id,policy_key,year,updated_at)
      VALUES ('duplicate-balance','company','person','annual',2026,1)`),
      /UNIQUE/
    );
    await assert.rejects(
      client.execute(
        "UPDATE hr_leave_balance SET reserved_minutes = -1 WHERE id = 'balance'"
      ),
      /CHECK/
    );
    await client.execute(`INSERT INTO hr_leave_ledger (id,company_id,balance_id,event_key,kind,minutes,reason,actor_id,created_at)
      VALUES ('ledger','company','balance','adjust:test','adjust',60,'Synthetic adjustment','owner',1)`);
    await assert.rejects(
      client.execute(`INSERT INTO hr_leave_ledger (id,company_id,balance_id,event_key,kind,minutes,reason,actor_id,created_at)
      VALUES ('duplicate-ledger','company','balance','adjust:test','adjust',60,'Duplicate event','owner',1)`),
      /UNIQUE/
    );
    await assert.rejects(
      client.execute(`INSERT INTO hr_leave_segment (id,request_id,company_id,date,start_minute,end_minute,charge_minutes)
      VALUES ('invalid-segment','legacy-leave','company','2026-10-01',720,540,180)`),
      /CHECK/
    );
    await client.execute(
      `INSERT INTO hr_schedule_shift (id,company_id,key,code,revision,definition_json,created_by,created_at,updated_at) VALUES ('shift','company','shift-key','DAY',1,'{}','owner',1,1)`
    );
    await assert.rejects(
      client.execute(
        `INSERT INTO hr_schedule_shift (id,company_id,key,code,revision,definition_json,created_by,created_at,updated_at) VALUES ('shift-dup','company','shift-key','DAY',1,'{}','owner',1,1)`
      ),
      /UNIQUE/
    );
    await assert.rejects(
      client.execute(
        `INSERT INTO hr_schedule_assignment (id,company_id,person_id,shift_id,start_on,end_on,created_by,created_at,updated_at) VALUES ('schedule-invalid','company','person','shift','2026-11-02','2026-11-01','owner',1,1)`
      ),
      /CHECK/
    );
    await assert.rejects(
      client.execute(
        `UPDATE hr_schedule_shift SET definition_json='not-json' WHERE id='shift'`
      ),
      /CHECK/
    );
    assert.deepEqual(
      (
        await client.execute(
          'SELECT id, company_id, version, created_at, updated_at, user_id, role, active FROM hr_membership ORDER BY id'
        )
      ).rows,
      before
    );
    assert.equal(
      (
        await client.execute(
          'SELECT COUNT(*) AS count FROM hr_membership WHERE person_id IS NULL'
        )
      ).rows[0].count,
      2
    );
    assert.equal(
      (
        await client.execute(
          "SELECT full_name FROM hr_person WHERE id = 'person'"
        )
      ).rows[0].full_name,
      'Existing worker'
    );
    await client.execute(
      "UPDATE hr_membership SET person_id = 'person' WHERE id = 'owner'"
    );
    await assert.rejects(
      client.execute(
        "UPDATE hr_membership SET person_id = 'person' WHERE id = 'second'"
      ),
      /UNIQUE/
    );
    const clock = (id: string) =>
      client.execute({
        sql: "INSERT INTO hr_clock_session (id, company_id, person_id, user_id, site_id, started_at) VALUES (?, 'company', 'person', 'owner', 'site', 1)",
        args: [id],
      });
    await clock('first');
    await assert.rejects(clock('second'), /UNIQUE/);
    await client.execute(
      "UPDATE hr_clock_session SET ended_at = 2, status = 'closed' WHERE id = 'first'"
    );
    await clock('second');
    assert.equal(
      (await client.execute('SELECT COUNT(*) AS count FROM hr_clock_session'))
        .rows[0].count,
      2
    );
    assert.deepEqual(
      (await client.execute('PRAGMA foreign_key_check')).rows,
      []
    );
    // A pushed canonical schema must see no further changes after the reviewed increment.
    assert.match(
      push('src/config/db/schema.sqlite.ts', url),
      /No changes detected/
    );
  } finally {
    await cleanupHrTest(dir, { $client: client });
  }
});

function push(schema: string, url: string) {
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/drizzle-kit/bin.cjs',
      'push',
      '--dialect=sqlite',
      `--schema=${schema.replaceAll('\\', '/')}`,
      `--url=${url}`,
      '--force',
      '--verbose',
    ],
    { encoding: 'utf8', stdio: 'pipe' }
  );
  const output = result.stdout + result.stderr;
  assert.equal(result.status, 0, output);
  // drizzle-kit can print an application error yet exit with status zero.
  assert.doesNotMatch(output, /Error:|SQLITE_ERROR|already exists/);
  return output;
}

test('repeated SQLite push preserves the complete HR schema, CHECKs and existing records', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-push-'));
  const url = `file:${join(dir, 'test.db')}`;
  const client = createClient({ url });
  try {
    push('src/config/db/schema.sqlite.ts', url);
    await client.execute({
      sql: 'INSERT INTO hr_company (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)',
      args: ['unchanged-company', 'Keep existing records', 1, 1],
    });
    const schemaBefore = (
      await client.execute(
        'SELECT type, name, sql FROM sqlite_master ORDER BY type, name'
      )
    ).rows;
    const versionBefore = (await client.execute('PRAGMA schema_version')).rows;
    for (let i = 0; i < 2; i++) {
      assert.match(
        push('src/config/db/schema.sqlite.ts', url),
        /No changes detected/
      );
    }
    assert.deepEqual(
      (
        await client.execute(
          'SELECT type, name, sql FROM sqlite_master ORDER BY type, name'
        )
      ).rows,
      schemaBefore
    );
    assert.deepEqual(
      (await client.execute('PRAGMA schema_version')).rows,
      versionBefore
    );
    assert.equal(
      (
        await client.execute(
          "SELECT name FROM hr_company WHERE id = 'unchanged-company'"
        )
      ).rows[0].name,
      'Keep existing records'
    );
    const paymentSql = schemaBefore.find(
      (row) => row.name === 'hr_payment'
    )?.sql;
    assert.match(
      String(paymentSql),
      /hr_payment_parent.*IS NOT NULL.*IS NULL.*OR.*IS NULL.*IS NOT NULL/
    );
  } finally {
    await cleanupHrTest(dir, { $client: client });
  }
});

test('SQLite push preserves records when adding columns and rebuilding CHECKs with DEFAULT 0', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workpass-checks-'));
  const schema = join(dir, 'schema.ts');
  const url = `file:${join(dir, 'test.db')}`;
  const client = createClient({ url });
  const fixture = (extra = '', extraCheck = '') => `
    import { sqliteTable, integer, text, check, index } from ${JSON.stringify(require.resolve('drizzle-orm/sqlite-core'))};
    import { sql } from ${JSON.stringify(require.resolve('drizzle-orm'))};
    export const balances = sqliteTable('balances', {
      id: integer('id').primaryKey(),
      balance: integer('balance').notNull(),
      note: text('note').notNull(),
      ${extra}
    }, t => [
      index('balances_note_idx').on(t.note),
      check('balance_check', sql.raw('("balances"."balance" >= 1 AND ("balances"."balance" + 1) > 0)')),
      check('note_check', sql.raw(\`"balances"."note" != 'CHECK)(' AND length("balances"."note") >= 1\`)),
      ${extraCheck}
    ]);
    export const unrelated = sqliteTable('unrelated', { id: integer('id').primaryKey() });
  `;
  try {
    await writeFile(schema, fixture());
    push(schema, url);
    await client.execute(
      "INSERT INTO balances (id, balance, note) VALUES (1, 5, 'keep')"
    );
    assert.match(push(schema, url), /No changes detected/);
    await assert.rejects(
      client.execute(
        "INSERT INTO balances (id, balance, note) VALUES (2, -1, 'invalid')"
      ),
      /CHECK constraint failed/
    );
    await assert.rejects(
      client.execute(
        "INSERT INTO balances (id, balance, note) VALUES (3, 1, 'CHECK)(')"
      ),
      /CHECK constraint failed/
    );
    const unrelated = (
      await client.execute(
        "SELECT sql FROM sqlite_master WHERE name = 'unrelated'"
      )
    ).rows[0].sql;
    assert.doesNotMatch(String(unrelated), /CHECK/);
    await writeFile(schema, fixture("externalRef: text('external_ref'),"));
    assert.match(push(schema, url), /Changes applied/);
    assert.deepEqual(
      (
        await client.execute(
          'SELECT id, balance, note, external_ref FROM balances'
        )
      ).rows,
      [{ id: 1, balance: 5, note: 'keep', external_ref: null }]
    );
    assert.match(push(schema, url), /No changes detected/);
    // Adding a CHECK requires SQLite to rebuild the table and recreate its index.
    await writeFile(
      schema,
      fixture(
        "externalRef: text('external_ref'), breakMinutes: integer('break_minutes').notNull().default(0),",
        'check(\'balance_ceiling\', sql.raw(\'"balances"."balance" <= 10\')),'
      )
    );
    assert.match(push(schema, url), /Changes applied/);
    assert.deepEqual(
      (
        await client.execute(
          'SELECT id, balance, note, external_ref FROM balances'
        )
      ).rows,
      [{ id: 1, balance: 5, note: 'keep', external_ref: null }]
    );
    assert.equal(
      (
        await client.execute(
          "SELECT COUNT(*) AS total FROM sqlite_master WHERE type = 'index' AND name = 'balances_note_idx'"
        )
      ).rows[0].total,
      1
    );
    assert.equal(
      (await client.execute('SELECT break_minutes FROM balances WHERE id = 1'))
        .rows[0].break_minutes,
      0
    );
    await assert.rejects(
      client.execute(
        "INSERT INTO balances (id, balance, note) VALUES (4, 20, 'excess')"
      ),
      /CHECK constraint failed/
    );
    assert.match(push(schema, url), /No changes detected/);
  } finally {
    await cleanupHrTest(dir, { $client: client });
  }
});
