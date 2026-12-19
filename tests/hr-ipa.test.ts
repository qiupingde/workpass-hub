import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ipaDate, parseIpaText } from '../src/modules/hr/ipa-parser';

const sample = `EMPLOYEE'S COPY
NAME OF FOREIGN WORKER
SAMPLE WORKER
WORK PERMIT NO.
0 12345678
Your employer must request issuance by 21 Oct 2026.
Your name 姓名 SAMPLE WORKER
Date of birth / Sex 出生日期 / 性别 26 JUL 1979 / MALE
Nationality / Citizenship 国籍 / 公民身份 CHINESE
Passport number 护照号码 TEST12345
Work Permit number / FIN 工作准证号码 / FIN 0 12345678 / M1234567A
Date of application 申请日期 15 SEP 2026
Name of employer 雇主名称 SAMPLE CONSTRUCTION PTE. LTD.
Industry 行业 CONSTRUCTION
Occupation 职业 CONSTRUCTION WORKER
S'pore employment agency (EA) N.A.
Housing provided YES
Normal hours of work per week (excluding breaks) 44
Number of working days per week 6
Rate of pay overtime work S$ 12.59
Daily basic rate of pay (for work on rest day/public holiday) S$ 61.54
Monthly salary [Basic monthly salary + Fixed allowances – All monthly deductions] S$ 1700
Basic monthly salary 基本月薪 S$ 1600
Fixed monthly allowances 每月固定补贴 S$ 200
Monthly housing, amenities and services deductions S$ 100
Monthly deduction for others S$ 0
SB Transmission Ref No:REF123`;
test('worker IPA returns proposed identity and distinct base and net monthly salary', () => {
  const r = parseIpaText(sample);
  assert.equal(r.kind, 'ipa_worker');
  assert.equal(r.fields.fullName, 'SAMPLE WORKER');
  assert.equal(r.fields.passportNumber, 'TEST12345');
  assert.equal(r.fields.dob, '1979-07-26');
  assert.equal(r.fields.fin, 'M1234567A');
  assert.equal(r.fields.wpNumber, '012345678');
  assert.equal(r.fields.salaryCents, 160000);
  assert.equal(r.fields.monthlySalaryCents, 170000);
  assert.equal(r.fields.housingDeductionCents, 10000);
  assert.equal(r.fields.fixedDeductionCents, 10000);
  assert.equal(r.fields.ipaExpiry, '2026-10-21');
  assert.equal(r.fields.weeklyHours, 44);
  assert.equal(r.fields.otRateCents, 1259);
  assert.ok(r.warnings.includes('review_required'));
});
test('employer body mentioning employee copy does not misclassify document or invent salary', () => {
  const r = parseIpaText(
    `EMPLOYER'S COPY NAME OF FOREIGN WORKER SAMPLE WORKER WORK PERMIT NO. 0 12345678 PASSPORT NO. TEST12345 DATE OF APPLICATION 15 SEP 2026 CPF SUBMISSION NO 202600000A - PTE - 02 MONTHLY LEVY RATE S$300 SB TRANSMISSION REF NO REF123 Send them the Employee's Copy of the in-principle approval letter. This contract must state their basic monthly salary and terms. Buy a $5,000 security bond.`
  );
  assert.equal(r.kind, 'ipa_employer');
  assert.equal(r.fields.salaryCents, undefined);
  assert.equal(r.fields.levyCents, 30000);
  assert.ok(r.warnings.includes('worker_copy_recommended'));
});
test('unrecognised files and impossible dates require correction', () => {
  assert.equal(ipaDate('31 FEB 2026'), undefined);
  assert.equal(ipaDate('1 Oct 2026'), '2026-10-01');
  const r = parseIpaText('Unrelated PDF');
  assert.equal(r.kind, 'ipa_unknown');
  assert.ok(r.warnings.includes('missing_identity'));
  assert.deepEqual(r.fields, {});
});

test('copy detection accepts typographic apostrophes from PDF font extraction', () => {
  assert.equal(
    parseIpaText(sample.replace("EMPLOYEE'S COPY", 'EMPLOYEE’S COPY')).kind,
    'ipa_worker'
  );
  assert.equal(
    parseIpaText(
      'EMPLOYER’S COPY NAME OF FOREIGN WORKER DEMO WORKER WORK PERMIT NO. 012345678'
    ).kind,
    'ipa_employer'
  );
});

test('blank IPA money rows stay empty instead of borrowing the next row amount', () => {
  const blank = sample
    .replace('Rate of pay overtime work S$ 12.59', 'Rate of pay overtime work')
    .replace(
      'Daily basic rate of pay (for work on rest day/public holiday) S$ 61.54',
      'Daily basic rate of pay (for work on rest day/public holiday) -'
    )
    .replace(
      'Fixed monthly allowances 每月固定补贴 S$ 200',
      'Fixed monthly allowances 每月固定补贴 NIL'
    )
    .replace(
      'Monthly deduction for others S$ 0',
      'Monthly deduction for others'
    );
  const r = parseIpaText(blank + '\nRate of pay overtime work S$ 8.00');
  // The later OT row is found for the OT rate itself, never for the blank deduction.
  assert.equal(r.fields.deductionsCents, undefined);
  assert.equal(r.fields.fixedAllowanceCents, undefined);
  assert.equal(r.fields.dailyRateCents, undefined);
  assert.equal(r.fields.housingDeductionCents, 10000);
  assert.equal(r.fields.monthlySalaryCents, 170000);
  assert.equal(r.fields.salaryCents, 160000);
  const noOt = parseIpaText(
    sample.replace(
      'Rate of pay overtime work S$ 12.59',
      'Rate of pay overtime work'
    )
  );
  assert.equal(noOt.fields.otRateCents, undefined);
  assert.equal(noOt.fields.dailyRateCents, 6154);
  const employer = parseIpaText(
    `EMPLOYER'S COPY NAME OF FOREIGN WORKER SAMPLE WORKER WORK PERMIT NO. 0 12345678 MONTHLY LEVY RATE - SB TRANSMISSION REF NO REF123 Buy a $5,000 security bond.`
  );
  assert.equal(employer.fields.levyCents, undefined);
});

test('a 5.5-day working week is kept instead of truncated to 5', () => {
  const r = parseIpaText(
    sample.replace(
      'Number of working days per week 6',
      'Number of working days per week 5.5'
    )
  );
  assert.equal(r.fields.workingDays, 5.5);
  assert.equal(parseIpaText(sample).fields.workingDays, 6);
  assert.equal(
    parseIpaText('Normal hours of work per week (excluding breaks) 44.5').fields
      .weeklyHours,
    44.5
  );
  assert.equal(
    parseIpaText('Normal hours of work per week (excluding breaks) 0').fields
      .weeklyHours,
    0
  );
  assert.equal(
    parseIpaText('Number of working days per week 0').fields.workingDays,
    0
  );
  assert.equal(
    parseIpaText('Number of working days per week 5.25').fields.workingDays,
    undefined
  );
  assert.equal(
    parseIpaText('Normal hours of work per week (excluding breaks) -44').fields
      .weeklyHours,
    undefined
  );
});

test('identity assessment separates renewals from a different worker', async () => {
  const { assessIdentity } = await import('../src/modules/hr/ipa-identity');
  const stored = {
    fullName: 'Sample  Worker',
    passportNumber: 'test12345',
    fin: 'M1234567A',
    dob: '1979-07-26',
  };
  assert.equal(
    assessIdentity(stored, {
      fullName: 'SAMPLE WORKER',
      passportNumber: 'TEST12345',
      fin: 'M1234567A',
    }).status,
    'match'
  );
  assert.equal(
    assessIdentity(stored, { fin: 'M7654321B', fullName: 'SAMPLE WORKER' })
      .status,
    'mismatch'
  );
  assert.equal(
    assessIdentity(stored, {
      fullName: 'SAMPLE WORKER',
      passportNumber: 'NEW99999',
      dob: '1979-07-26',
    }).status,
    'review'
  );
  assert.equal(
    assessIdentity(
      { fullName: 'SAMPLE WORKER' },
      { fullName: 'OTHER PERSON', passportNumber: 'X1' }
    ).status,
    'mismatch'
  );
});
