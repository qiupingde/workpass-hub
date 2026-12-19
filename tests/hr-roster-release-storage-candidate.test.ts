import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import {
  applyD1Migrations,
  d1MigrationFiles,
  d1MigrationStatements,
} from './helpers/d1-migrations';
import { cleanupHrTest } from './helpers/hr-test-cleanup';
import { useLocalD1 } from './helpers/local-d1';

test('candidate preserves fixed history and current personnel data on SQLite and local D1', async () => {
  const dir = await mkdtemp(
    join(tmpdir(), 'workpass-roster-migration-experiment-')
  );
  const url = `file:${join(dir, 'test.db')}`;
  const sqlite = createClient({ url });
  const shipped = await d1MigrationFiles();
  const candidates = [
    '0075_roster_storage_review.sql',
    '0076_leave_year_allocation.sql',
    '0077_roster_cross_year_review.sql',
  ];
  const publishedNumbers = new Set(shipped.map((name) => name.slice(0, 4)));
  for (const candidate of candidates) {
    assert.ok(
      !publishedNumbers.has(candidate.slice(0, 4)),
      `${candidate} conflicts with a published migration; rebase for review`
    );
  }
  assert.ok(
    candidates[0].slice(0, 4) > shipped.at(-1)!.slice(0, 4),
    'candidate numbering must follow the current published chain'
  );
  for (const name of [
    '0054_organization_name_translations.sql',
    '0055_attendance_face_policy.sql',
    '0056_payroll_batch.sql',
    '0057_profile_change.sql',
    '0058_member_self_payslip.sql',
    '0059_person_self_access.sql',
    '0060_family_records.sql',
    '0061_person_payslip_locale.sql',
    '0062_person_home_region.sql',
    '0063_payroll_import_batch.sql',
    '0064_face_session_evidence.sql',
    '0065_bank_beneficiary_slots.sql',
    '0066_payroll_split_rules.sql',
    '0067_payroll_split_plan_drafts.sql',
    '0073_family_correction.sql',
    '0074_project_salary_allocation.sql',
  ])
    assert.ok(shipped.includes(name), `required shipped migration ${name}`);
  await applyD1Migrations(sqlite);
  const dispose = await useLocalD1(dir, url);
  const binding = (globalThis as any).__CF_ENV__.DB;
  const migration = d1MigrationStatements(
    await readFile(
      'migrations/candidates/0075_roster_storage_review.sql',
      'utf8'
    )
  );
  try {
    for (const [label, batch, rows] of [
      [
        'sqlite',
        (s: string[]) => sqlite.batch(s, 'write'),
        async (s: string) => (await sqlite.execute(s)).rows,
      ],
      [
        'd1',
        (s: string[]) =>
          binding.batch(s.map((v: string) => binding.prepare(v))),
        async (s: string) => (await binding.prepare(s).all()).results,
      ],
    ] as const) {
      await batch([
        "insert into hr_company(id,name,created_at,updated_at) values('c','Synthetic',1,1)",
        "insert into hr_payroll_claim_setting(company_id,enabled,version,updated_at,updated_by) values('c',1,1,1,'test')",
        "insert into hr_person(id,company_id,full_name,nationality,payslip_locale,home_region,created_by,created_at,updated_at) values('p','c','Synthetic','India','ta','Tamil Nadu','test',1,1)",
        "insert into hr_bank_beneficiary(id,company_id,person_id,bank_bic,account_masked,details_encrypted,slot,created_by,created_at,updated_at) values('bank1','c','p','TESTSGSG','****1111','synthetic',1,'test',1,1)",
        "insert into hr_bank_beneficiary(id,company_id,person_id,bank_bic,account_masked,details_encrypted,slot,created_by,created_at,updated_at) values('bank2','c','p','TESTSGSG','****2222','synthetic',2,'test',1,1)",
        "insert into hr_payroll(id,company_id,person_id,period,gross_cents,status,created_by,created_at,updated_at) values('payroll','c','p','2030-01',10000,'draft','test',1,1)",
        "insert into hr_payroll_split_rule(id,company_id,person_id,rule_key,revision,is_current,starts_on,lines_json,accounts_json,created_by,created_at,updated_at) values('rule','c','p','key',1,1,'2030-01-01','[]','[]','test',1,1)",
        "insert into hr_payroll_split_plan(id,company_id,person_id,payroll_id,payroll_version,rule_id,rule_version,rule_revision,payment_on,amount_cents,snapshot_json,status,created_by,created_at,updated_at) values('plan','c','p','payroll',1,'rule',1,1,'2030-01-31',10000,'{}','draft','test',1,1)",
        "insert into hr_family_policy(company_id,enabled,version,updated_by,updated_at) values('c',1,1,'test',1)",
        "insert into hr_family_member(id,company_id,person_id,payload_cipher,status,version,created_by,created_at,updated_at) values('family','c','p','enc:v1:synthetic-test','active',1,'test',1,1)",
        "insert into hr_family_correction(id,company_id,person_id,member_id,member_version,before_cipher,proposal_cipher,applicant_id,created_at) values('family-correction','c','p','family',1,'enc:v1:before','enc:v1:proposal','u',1)",
        `insert into hr_payroll_calculation(id,company_id,person_id,payroll_id,revision,source_fingerprint,intent_fingerprint,input_json,source_json,result_json,created_at,created_by) values('calc','c','p','payroll',1,'${'a'.repeat(64)}','${'b'.repeat(64)}','{}','{}','{}',1,'test')`,
        "insert into hr_payroll_calculation_line(id,company_id,calculation_id,ordinal,component_key,type,category,amount_cents,line_json,source_keys_json) values('line','c','calc',0,'salary','earning','monthly_salary',10000,'{}','[]')",
        "insert into hr_project_salary_allocation(id,company_id,payroll_id,calculation_id,line_id,revision,source_json,allocations_json,created_by,created_at) values('salary-allocation','c','payroll','calc','line',1,'{}','[]','test',1)",
        "insert into hr_membership(id,company_id,user_id,person_id,role,active,self_payslip_enabled,created_at,updated_at) values('m','c','u','p','employee',1,0,1,1)",
        "insert into hr_person_self_access(company_id,person_id,payslip_enabled,version,updated_at) values('c','p',0,1,1)",
        `insert into hr_profile_change(id,company_id,person_id,applicant_id,person_version,before_json,changes_json,reason,status,version,created_at) values('profile-change','c','p','u',1,'{}','{"phone":"+6500000000"}','Synthetic request','pending',1,1)`,
        "insert into hr_attendance_face_policy(company_id,mode,updated_by,version,created_at,updated_at) values('c','review','test',1,1,1)",
        "insert into hr_face_session(id,company_id,person_id,user_id,purpose,created_at,expires_at,attendance_evidence_required) values('face-session','c','p','u','clock_in',1,2,1)",
        "insert into hr_payroll_import_batch(id,company_id,created_by,request_key,file_hash,request_hash,state,created_at) values('import','c','u','request-key','" +
          'd'.repeat(64) +
          "','" +
          'e'.repeat(64) +
          "','reserved',1)",
        "insert into hr_payroll_batch(id,company_id,created_by,create_key,input_hash,window_json,item_count,status,version,created_at,updated_at) values('batch','c','test','create-key','" +
          'a'.repeat(64) +
          "','{}',1,'active',1,1,1)",
        "insert into hr_payroll_batch_item(id,company_id,batch_id,person_id,ordinal,source_fingerprint,intent_fingerprint,pending_time_json,pending_acknowledged,save_key,created_at) values('item','c','batch','p',0,'" +
          'b'.repeat(64) +
          "','" +
          'c'.repeat(64) +
          "','[]',0,'save-key',1)",
        "insert into hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,created_at,updated_at) values('r','c','p','u','annual','2030-01-07','2030-01-07','Synthetic','pending',1,1)",
        "insert into hr_leave_policy(id,company_id,key,code,revision,status,is_current,definition_json,created_by,created_at,updated_at) values('policy','c','annual','annual',1,'published',1,'{}','test',1,1)",
        "insert into hr_leave_balance(id,company_id,person_id,policy_key,year,updated_at) values('balance','c','p','annual',2030,1)",
        "insert into hr_leave_managed_request(request_id,company_id,policy_id,policy_key,policy_name,balance_id,current_step,step_count,duration_minutes,unit,year,snapshot_json) values('r','c','policy','annual','Synthetic','balance',0,1,120,'day',2030,'{}')",
        "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('s','r','c','2030-01-07',540,660,120)",
      ]);
      const otherTables = [
        'hr_person',
        'hr_family_policy',
        'hr_family_member',
        'hr_family_correction',
        'hr_payroll_calculation',
        'hr_payroll_calculation_line',
        'hr_project_salary_allocation',
        'hr_attendance_face_policy',
        'hr_face_session',
        'hr_payroll_import_batch',
        'hr_bank_beneficiary',
        'hr_payroll',
        'hr_payroll_split_rule',
        'hr_payroll_split_plan',
        'hr_payroll_batch',
        'hr_payroll_batch_item',
        'hr_membership',
        'hr_person_self_access',
        'hr_profile_change',
      ];
      const otherBefore = await Promise.all(
        otherTables.map(async (table) =>
          JSON.stringify(await rows(`select * from ${table}`))
        )
      );
      const before = JSON.stringify(
        await rows(
          "select * from hr_leave_segment where request_id='r' order by id"
        )
      );
      const managedBefore = JSON.stringify(
        await rows('select * from hr_leave_managed_request order by request_id')
      );
      const readTriggers = async () =>
        (
          await rows(
            "select name,sql from sqlite_master where type='trigger' and (sql like '%hr_leave_segment%' or sql like '%hr_leave_managed_request%' or tbl_name='hr_leave_roster_source_proof') order by name"
          )
        ).map((row: any) => ({
          name: String(row.name),
          sql: String(row.sql).replaceAll('\r', ''),
        }));
      const triggersBefore = await readTriggers();
      await batch([
        "update hr_leave_managed_request set policy_key='corrupt' where request_id='r'",
      ]);
      await assert.rejects(() => batch(migration));
      assert.equal(
        (
          await rows(
            "select policy_key from hr_leave_managed_request where request_id='r'"
          )
        )[0].policy_key,
        'corrupt'
      );
      await batch([
        "update hr_leave_managed_request set policy_key='annual' where request_id='r'",
      ]);
      await assert.rejects(() =>
        batch(['drop trigger hr_leave_segment_multi_insert', ...migration])
      );
      assert.deepEqual(await readTriggers(), triggersBefore);
      await assert.rejects(() =>
        batch([
          'drop trigger hr_leave_segment_multi_insert',
          'CREATE TRIGGER hr_leave_segment_multi_insert BEFORE INSERT ON hr_leave_segment BEGIN SELECT 1; END',
          ...migration,
        ])
      );
      assert.deepEqual(await readTriggers(), triggersBefore);
      await assert.rejects(() =>
        batch([...migration, 'insert into synthetic_missing_table values (1)'])
      );
      assert.equal(
        JSON.stringify(
          await rows(
            "select * from hr_leave_segment where request_id='r' order by id"
          )
        ),
        before
      );
      assert.equal(
        JSON.stringify(
          await rows(
            'select * from hr_leave_managed_request order by request_id'
          )
        ),
        managedBefore
      );
      assert.deepEqual(await readTriggers(), triggersBefore);
      // A later migration may add a table that refers to either rebuilt table.
      // Rebuilding without understanding that dependency must fail atomically.
      for (const target of ['hr_leave_segment', 'hr_leave_managed_request']) {
        await assert.rejects(() =>
          batch([
            `create table new_unreviewed_dependency (source_id text references ${target}(${target === 'hr_leave_segment' ? 'id' : 'request_id'}))`,
            ...migration,
          ])
        );
        assert.equal(
          (
            await rows(
              "select name from sqlite_master where name='new_unreviewed_dependency'"
            )
          ).length,
          0
        );
        assert.deepEqual(await readTriggers(), triggersBefore);
        assert.equal((await rows('pragma foreign_key_check')).length, 0);
      }
      // A concurrent old-client fixed write must serialize safely with the
      // migration, regardless of which complete transaction commits first.
      await Promise.all([
        batch(migration),
        batch([
          "insert into hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,created_at,updated_at) values('r3','c','p','u','annual','2030-01-10','2030-01-10','Synthetic','pending',1,1)",
          "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes) values('s3','r3','c','2030-01-10',540,600,60)",
        ]),
      ]);
      // The cross-year relaxation is unsafe without the allocation schema.
      // Its prerequisite must fail atomically and preserve both triggers.
      const crossYear = d1MigrationStatements(
        await readFile(
          'migrations/candidates/0077_roster_cross_year_review.sql',
          'utf8'
        )
      );
      const beforeCrossYear = await readTriggers();
      await assert.rejects(() => batch(crossYear));
      await assert.rejects(() =>
        batch([
          'create table hr_leave_year_candidate (id text)',
          'create table hr_leave_year_candidate_allocation (id text)',
          ...crossYear,
        ])
      );
      assert.deepEqual(await readTriggers(), beforeCrossYear);
      assert.equal(
        (
          await rows(
            "select name from sqlite_master where name='_roster_year_prerequisite'"
          )
        ).length,
        0
      );
      assert.equal(
        (
          await rows(
            "select id from hr_leave_segment where id='s3' and business_date is null"
          )
        ).length,
        1
      );
      assert.equal(
        JSON.stringify(
          await rows(
            "select * from hr_leave_segment where request_id='r' order by id"
          )
        ),
        before
      );
      assert.equal(
        JSON.stringify(
          await rows(
            'select * from hr_leave_managed_request order by request_id'
          )
        ),
        managedBefore
      );
      assert.deepEqual(await readTriggers(), triggersBefore);
      assert.deepEqual(
        await Promise.all(
          otherTables.map(async (table) =>
            JSON.stringify(await rows(`select * from ${table}`))
          )
        ),
        otherBefore
      );
      // The unrelated recent access/profile constraints must remain enforced.
      await assert.rejects(() =>
        batch([
          "update hr_payroll_claim_setting set enabled=2 where company_id='c'",
        ])
      );
      await assert.rejects(() =>
        batch([
          "update hr_payroll_claim_setting set version=0 where company_id='c'",
        ])
      );
      assert.equal(
        (
          await rows(
            "select company_id from hr_payroll_claim_setting where company_id='c' and enabled=1 and version=1"
          )
        ).length,
        1
      );
      await assert.rejects(() =>
        batch([
          "update hr_face_session set attendance_evidence_required=2 where id='face-session'",
        ])
      );
      await assert.rejects(() =>
        batch([
          "update hr_payroll_import_batch set state='completed' where id='import'",
        ])
      );
      await assert.rejects(() =>
        batch(["update hr_membership set self_payslip_enabled=2 where id='m'"])
      );
      await assert.rejects(() =>
        batch([
          "update hr_person_self_access set payslip_enabled=2 where person_id='p'",
        ])
      );
      await assert.rejects(() =>
        batch([
          "update hr_profile_change set changes_json='not-json' where id='profile-change'",
        ])
      );
      await assert.rejects(() =>
        batch(["update hr_person set payslip_locale='invalid' where id='p'"])
      );
      await assert.rejects(() =>
        batch(["update hr_person set home_region=null where id='p'"])
      );
      await assert.rejects(() =>
        batch(["update hr_bank_beneficiary set slot=3 where id='bank2'"])
      );
      await assert.rejects(() =>
        batch(["update hr_bank_beneficiary set slot=1 where id='bank2'"])
      );
      await assert.rejects(() =>
        batch([
          "update hr_payroll_split_rule set ends_on='2029-12-31' where id='rule'",
        ])
      );
      await assert.rejects(() =>
        batch([
          "update hr_payroll_split_plan set amount_cents=0 where id='plan'",
        ])
      );
      await assert.rejects(() =>
        batch([
          "insert into hr_payroll_split_plan(id,company_id,person_id,payroll_id,payroll_version,rule_id,rule_version,rule_revision,payment_on,amount_cents,snapshot_json,status,created_by,created_at,updated_at) values('duplicate-plan','c','p','payroll',1,'rule',1,1,'2030-01-31',10000,'{}','draft','test',1,1)",
        ])
      );
      await assert.rejects(() =>
        batch(["update hr_family_policy set enabled=2 where company_id='c'"])
      );
      await assert.rejects(() =>
        batch([
          "update hr_family_member set payload_cipher='plaintext' where id='family'",
        ])
      );
      await assert.rejects(() =>
        batch([
          "update hr_family_correction set proposal_cipher='plaintext' where id='family-correction'",
        ])
      );
      await assert.rejects(() =>
        batch([
          "delete from hr_project_salary_allocation where id='salary-allocation'",
        ])
      );
      assert.deepEqual(
        await Promise.all(
          otherTables.map(async (table) =>
            JSON.stringify(await rows(`select * from ${table}`))
          )
        ),
        otherBefore
      );
      assert.equal((await rows('pragma foreign_key_check')).length, 0);
      const snapshot = JSON.stringify({
        segmentSnapshot: {
          version: 2,
          source: 'roster',
          sourceFingerprint: 'a'.repeat(64),
          intervals: [
            {
              date: '2030-01-08',
              businessDate: '2030-01-08',
              startMinute: 540,
              endMinute: 600,
              chargeMinutes: 60,
            },
          ],
        },
      }).replaceAll("'", "''");
      await batch([
        "insert into hr_leave_request(id,company_id,person_id,user_id,leave_type,start_on,end_on,reason,status,created_at,updated_at) values('r2','c','p','u','annual','2030-01-08','2030-01-08','Synthetic','pending',1,1)",
        `insert into hr_leave_managed_request(request_id,company_id,policy_id,policy_key,policy_name,balance_id,current_step,step_count,duration_minutes,unit,year,snapshot_json,calculation_mode) values('r2','c','policy','annual','Synthetic','balance',0,1,60,'day',2030,'${snapshot}','roster')`,
        `insert into hr_leave_roster_source_proof(request_id,company_id,snapshot_json) values('r2','c','${snapshot}')`,
        "insert into hr_leave_segment(id,request_id,company_id,date,start_minute,end_minute,charge_minutes,business_date) values('s2','r2','c','2030-01-08',540,600,60,'2030-01-08')",
      ]);
      await assert.rejects(() =>
        batch([
          `insert or replace into hr_leave_roster_source_proof values('r2','c','${snapshot}')`,
        ])
      );
      await assert.rejects(() =>
        batch([
          "update hr_leave_managed_request set calculation_mode='fixed' where request_id='r2'",
        ])
      );
      await assert.rejects(() =>
        batch(["delete from hr_leave_segment where id='s2'"])
      );
      await assert.rejects(() =>
        batch([
          "update hr_leave_segment set business_date='2030-01-09' where id='s2'",
        ])
      );
      await batch(
        d1MigrationStatements(
          await readFile(
            'migrations/candidates/0076_leave_year_allocation.sql',
            'utf8'
          )
        )
      );
      const completeTriggers = await readTriggers();
      await assert.rejects(() =>
        batch([
          'drop trigger hr_leave_year_candidate_no_delete',
          'create trigger hr_leave_year_candidate_no_delete before delete on hr_leave_year_candidate begin select 1; end',
          ...crossYear,
        ])
      );
      assert.deepEqual(await readTriggers(), completeTriggers);
      await batch(crossYear);
      await assert.rejects(() =>
        batch([
          "update hr_leave_segment set business_date='2030-01-09' where id='s2'",
        ])
      );
      assert.deepEqual(
        await Promise.all(
          otherTables.map(async (table) =>
            JSON.stringify(await rows(`select * from ${table}`))
          )
        ),
        otherBefore
      );
      await assert.rejects(() =>
        batch(["update hr_bank_beneficiary set slot=1 where id='bank2'"])
      );
      await assert.rejects(() =>
        batch([
          "update hr_payroll_split_plan set amount_cents=0 where id='plan'",
        ])
      );
      assert.equal((await rows('pragma foreign_key_check')).length, 0);
      console.log(
        `${label}: rollback, fixed segment, triggers and foreign_key_check passed`
      );
    }
  } finally {
    sqlite.close();
    await dispose();
    await cleanupHrTest(dir);
  }
});
