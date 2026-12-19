import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-fixes-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'only-local-isolated-test-key-not-credential',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=src/config/db/schema.sqlite.ts',
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrAuditLog, hrCompany, hrRecord } =
  await import('../src/config/db/hr-core-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { onboardingCommand } = await import('../src/modules/hr/onboarding');
const { parseIpaText } = await import('../src/modules/hr/ipa-parser');
const { collectDeadlines } = await import('../src/lib/hr-deadlines');
for (const id of ['owner', 'hr', 'other'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const company = await createCompany('owner', { name: 'Fix Company' });
const otherCompany = await createCompany('other', { name: 'Other Company' });
const admin = await getContext('owner', company.id);
await coreCommand(admin, 'member.save', {
  email: 'hr@example.test',
  role: 'hr',
  active: true,
});
const hr = await getContext('hr', company.id);
after(() => cleanupHrTest(dir, db()));

test('company administrators can correct employer name, UEN and CPF number with audit', async () => {
  const [before] = await db()
    .select()
    .from(hrCompany)
    .where(eq(hrCompany.id, company.id));
  assert.equal(before.cpfNumber, '');
  await assert.rejects(
    coreCommand(hr, 'company.save', {
      name: 'Changed by HR',
      version: before.version,
    }),
    /permission/i
  );
  await assert.rejects(
    coreCommand(admin, 'company.save', {
      name: 'Stale',
      version: before.version - 1,
    }),
    /Record changed/
  );
  const saved = await coreCommand(admin, 'company.save', {
    name: 'Fix Company Pte. Ltd.',
    uen: 'TEST-UEN-1',
    cpfNumber: 'TEST-CPF-1',
    version: before.version,
    changeReason: 'Entered after ACRA check',
  });
  assert.equal((saved as any).cpfNumber, 'TEST-CPF-1');
  assert.equal((saved as any).version, before.version + 1);
  const [log] = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, company.id),
        eq(hrAuditLog.action, 'company.save')
      )
    );
  assert.equal(JSON.parse(log.beforeJson!).cpfNumber, '');
  assert.equal(JSON.parse(log.afterJson!).cpfNumber, 'TEST-CPF-1');
  assert.equal(log.reason, 'Entered after ACRA check');
  const [untouched] = await db()
    .select()
    .from(hrCompany)
    .where(eq(hrCompany.id, otherCompany.id));
  assert.equal(untouched.name, 'Other Company');
});

test('onboarding keeps every reviewed IPA term, with housing and other deductions separate', async () => {
  const salaryTerms = {
    basicSalaryCents: 120000,
    fixedAllowanceCents: 10000,
    // Basic + fixed allowances − housing − other deductions, as the IPA states.
    monthlySalaryCents: 100000,
    housingDeductionCents: 25000,
    otherDeductionCents: 5000,
    otRateCents: 1000,
    dailyRateCents: 5538,
    levyCents: 45000,
    weeklyHours: 44,
    workingDays: 6,
    industry: 'CONSTRUCTION',
    sbReference: 'TESTSB001',
    housingProvided: 'yes',
  };
  let draft = (await onboardingCommand(admin, 'onboarding.save', {
    origin: 'passport',
    step: 'checklist',
    data: {
      person: {
        fullName: 'Fictional Terms Worker',
        passportNumber: 'TEST-TERMS-1',
        nationality: 'BGD',
        gender: 'M',
        dob: '1992-01-01',
        passportExpiry: '2031-01-01',
      },
      application: { employerName: 'Fix Company Pte. Ltd.' },
      source: { kind: 'manual' },
      salaryTerms,
      checklist: [
        {
          key: 'education',
          title: 'Education review',
          status: 'deferred',
          notes: 'Pending',
        },
        {
          key: 'sourceDocument',
          title: 'Archive original',
          status: 'deferred',
          notes: 'Pending',
        },
      ],
      review: {
        identityConfirmed: true,
        applicationConfirmed: true,
        checklistConfirmed: true,
      },
    },
  })) as any;
  // Reopening the draft returns the same reviewed terms.
  draft = await onboardingCommand(admin, 'onboarding.get', { id: draft.id });
  assert.deepEqual(draft.data.salaryTerms, salaryTerms);
  const result = (await onboardingCommand(admin, 'onboarding.commit', {
    id: draft.id,
    version: draft.version,
  })) as any;
  const [terms] = await db()
    .select()
    .from(hrRecord)
    .where(
      and(
        eq(hrRecord.personId, result.personId),
        eq(hrRecord.kind, 'salary_terms')
      )
    );
  const details = JSON.parse(terms.detailsJson);
  for (const [key, value] of Object.entries(salaryTerms))
    assert.equal(details[key], value, key);
  assert.equal(terms.amountCents, 120000);
});

test('IPA parser keeps a single deduction instead of dropping it', () => {
  const parsed = parseIpaText(
    "EMPLOYEE'S COPY Monthly housing, amenities and services deductions S$ 250.00"
  );
  assert.equal(parsed.fields.housingDeductionCents, 25000);
  assert.equal(parsed.fields.deductionsCents, undefined);
  assert.equal(parsed.fields.fixedDeductionCents, 25000);
});

test('an issued WP supersedes an older IPA reminder but not a later application', () => {
  const person = { id: 'p1', status: 'active', passportExpiry: null } as any;
  const app = (over: Record<string, unknown>) =>
    ({
      personId: 'p1',
      issuedOn: null,
      permitExpiry: null,
      ipaExpiry: null,
      ...over,
    }) as any;
  const kinds = (applications: any[]) =>
    collectDeadlines([person], applications, []).map((d) => [
      d.kind,
      d.source.id,
    ]);
  assert.deepEqual(
    kinds([
      app({
        id: 'old-ipa',
        status: 'ipa_approved',
        ipaExpiry: '2026-11-01',
        createdAt: 1,
      }),
      app({
        id: 'issued',
        status: 'issued',
        issuedOn: '2026-09-01',
        permitExpiry: '2028-09-01',
        createdAt: 2,
      }),
    ]),
    [['work_permit', 'issued']]
  );
  assert.deepEqual(
    kinds([
      app({
        id: 'issued',
        status: 'issued',
        issuedOn: '2026-09-01',
        permitExpiry: '2028-09-01',
        createdAt: 1,
      }),
      app({
        id: 'change-ipa',
        status: 'ipa_approved',
        ipaExpiry: '2026-11-01',
        createdAt: 2,
      }),
    ]),
    [
      ['ipa', 'change-ipa'],
      ['work_permit', 'issued'],
    ]
  );
});
