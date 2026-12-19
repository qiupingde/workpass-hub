import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-ipa-import-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-ipa-import-test-secret-not-real',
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
const useD1 = process.env.HR_IPA_IMPORT_D1 === '1';
const dispose = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { setAtomicModeForTests } = await import('../src/core/db/atomic');
const { user } = await import('../src/config/db/schema');
const {
  hrApplication,
  hrApplicationSnapshot,
  hrAuditLog,
  hrDocument,
  hrPerson,
  hrRecord,
} = await import('../src/config/db/hr-core-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { importIpa } = await import('../src/server/hr/ipa-import');
setAtomicModeForTests('batch');
for (const id of ['owner', 'other', 'finance'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const company = await createCompany('owner', { name: 'IPA Import Co' });
const otherCompany = await createCompany('other', { name: 'Other Co' });
const admin = await getContext('owner', company.id);
const other = await getContext('other', otherCompany.id);
await coreCommand(admin, 'member.save', {
  email: 'finance@example.test',
  role: 'finance',
});
const finance = await getContext('finance', company.id);
after(async () => {
  await dispose?.();
  await cleanupHrTest(directory, useD1 ? undefined : db());
});

const escape = (s: string) => s.replace(/[()\\]/g, (c) => '\\' + c);
function pdf(lines: string[]) {
  const stream = `BT /F1 10 Tf 40 800 Td ${lines.map((line, i) => `${i ? '0 -14 Td ' : ''}(${escape(line)}) Tj`).join('\n')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const [i, object] of objects.entries()) {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets
    .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
    .join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return out;
}
type Worker = {
  name: string;
  passport: string;
  fin: string;
  dob?: string;
  expiry?: string;
  copy?: 'EMPLOYEE' | 'EMPLOYER';
  levy?: string;
  allowance?: string;
};
function ipaPdf(w: Worker) {
  return pdf([
    `${w.copy ?? 'EMPLOYEE'}'S COPY`,
    `Your employer must request issuance by ${w.expiry ?? '21 Oct 2026'}.`,
    `Your name ${w.name}`,
    `Date of birth / Sex ${w.dob ?? '26 JUL 1990'} / MALE`,
    'Nationality / Citizenship INDIAN',
    `Passport number ${w.passport}`,
    `Work Permit number / FIN 0 12345678 / ${w.fin}`,
    'Date of application 15 SEP 2026',
    'Name of employer IPA IMPORT CO PTE. LTD.',
    'Industry CONSTRUCTION',
    'Occupation CONSTRUCTION WORKER',
    "S'pore employment agency (EA) N.A.",
    'Rate of pay overtime work S$ 12.59',
    'Daily basic rate of pay (for work on rest day/public holiday) S$ 61.54',
    'Monthly salary [Basic monthly salary + Fixed allowances - All monthly deductions] S$ 1700',
    'Basic monthly salary S$ 1600',
    `Fixed monthly allowances ${w.allowance ?? 'S$ 200'}`,
    'Monthly housing, amenities and services deductions S$ 100',
    'Monthly deduction for others S$ 0',
    `MONTHLY LEVY RATE ${w.levy ?? 'S$ 450'}`,
  ]);
}
function form(
  ctx: any,
  w: Worker,
  payload: Record<string, unknown>,
  name = 'ipa.pdf'
) {
  const data = new FormData();
  data.set('companyId', ctx.companyId);
  data.set('file', new File([ipaPdf(w)], name, { type: 'application/pdf' }));
  data.set('payload', JSON.stringify(payload));
  return data;
}
const worker: Worker = {
  name: 'ALPHA WORKER',
  passport: 'P1234567',
  fin: 'G1234567X',
};
const reviewed = (w: Worker, extra: Record<string, unknown> = {}) => ({
  person: {
    fullName: w.name,
    passportNumber: w.passport,
    nationality: 'INDIAN',
    dob: '1990-07-26',
    gender: 'male',
    fin: w.fin,
    wpNumber: '012345678',
    occupation: 'CONSTRUCTION WORKER',
  },
  application: {
    employerName: 'IPA IMPORT CO PTE. LTD.',
    reference: 'IPA-REF-1',
    submittedOn: '2026-09-15',
    ipaExpiry: '2026-10-21',
    officialStatus: 'IPA approved',
  },
  salary: {
    basicSalaryCents: 160000,
    fixedAllowanceCents: 20000,
    monthlySalaryCents: 170000,
    housingDeductionCents: 10000,
    otherDeductionCents: 0,
    otRateCents: 1259,
    dailyRateCents: 6154,
    levyCents: 45000,
  },
  ...extra,
});
async function personRow(id: string) {
  const [row] = await db().select().from(hrPerson).where(eq(hrPerson.id, id));
  return row;
}
async function newPerson(fields: Record<string, unknown>) {
  return (await coreCommand(admin, 'person.save', fields)) as any;
}
async function counts(personId: string) {
  const [apps, records, docs] = await Promise.all([
    db()
      .select()
      .from(hrApplication)
      .where(eq(hrApplication.personId, personId)),
    db().select().from(hrRecord).where(eq(hrRecord.personId, personId)),
    db().select().from(hrDocument).where(eq(hrDocument.personId, personId)),
  ]);
  return { apps, records, docs };
}

test('an IPA for another worker cannot silently replace the selected person', async () => {
  const a = await newPerson({
    fullName: 'BRAVO EXISTING',
    passportNumber: 'B7654321',
    fin: 'G7654321Q',
    dob: '1985-01-02',
  });
  const payload = {
    personId: a.id,
    personVersion: a.version,
    ...reviewed(worker),
  };
  await assert.rejects(
    importIpa(admin, form(admin, worker, payload)),
    /does not match the selected person/
  );
  // Even with explicit confirmation, each changed field must be accepted.
  await assert.rejects(
    importIpa(
      admin,
      form(admin, worker, {
        ...payload,
        confirmIdentity: true,
        changeReason: 'Wrong profile picked',
      })
    ),
    /explicitly accept each change/
  );
  const after = await personRow(a.id);
  assert.equal(after.fullName, 'BRAVO EXISTING');
  assert.equal(after.passportNumber, 'B7654321');
  assert.equal(after.fin, 'G7654321Q');
  assert.equal(after.version, a.version);
  const left = await counts(a.id);
  assert.equal(left.apps.length + left.records.length + left.docs.length, 0);
});

test('first IPA import creates application, salary terms and document atomically with provenance', async () => {
  const p = await newPerson({
    fullName: 'ALPHA WORKER',
    passportNumber: 'P1234567',
  });
  const result = await importIpa(
    admin,
    form(admin, worker, {
      personId: p.id,
      personVersion: p.version,
      ...reviewed(worker, {
        salary: { ...reviewed(worker).salary, levyCents: 40000 },
      }),
    })
  );
  assert.equal(result.identity, 'match');
  assert.equal(result.provenance['person.fin'], 'extracted');
  assert.equal(result.provenance['salary.basicSalaryCents'], 'extracted');
  assert.equal(result.provenance['salary.levyCents'], 'typed');
  assert.equal(result.provenance['application.reference'], 'typed');
  const row = await personRow(p.id);
  assert.equal(row.fin, 'G1234567X');
  assert.equal(row.dob, '1990-07-26');
  const { apps, records, docs } = await counts(p.id);
  assert.equal(apps.length, 1);
  assert.equal(apps[0].status, 'ipa_approved');
  assert.ok(apps[0].snapshotJson);
  assert.equal(records.length, 1);
  const captured = JSON.parse(apps[0].snapshotJson!);
  assert.equal(captured.records[0].id, records[0].id);
  assert.equal(JSON.parse(captured.records[0].detailsJson).levyCents, 40000);
  const details = JSON.parse(records[0].detailsJson);
  assert.equal(details.levyCents, 40000);
  assert.deepEqual(details.sources[0].typed, ['levyCents']);
  assert.ok(details.sources[0].extracted.includes('monthlySalaryCents'));
  assert.equal(docs.length, 1);
  assert.equal(docs[0].kind, 'ipa_worker');
  assert.equal(docs[0].expiresOn, '2026-10-21');
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(eq(hrAuditLog.personId, p.id), eq(hrAuditLog.action, 'ipa.import'))
    );
  assert.equal(audits.length, 3); // person, application, salary terms
  assert.ok(audits.every((a: any) => a.afterJson));
});

test('a second IPA copy keeps reviewed values, reports conflicts and updates the one salary record', async () => {
  const p = await newPerson({
    fullName: 'CHARLIE WORKER',
    passportNumber: 'C1234567',
  });
  const charlie = {
    ...worker,
    name: 'CHARLIE WORKER',
    passport: 'C1234567',
    fin: 'G2345678N',
  };
  await importIpa(
    admin,
    form(admin, charlie, {
      personId: p.id,
      personVersion: p.version,
      ...reviewed(charlie),
    })
  );
  const [app] = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.personId, p.id));
  // The reviewer corrected the name after the first copy.
  const fixed = await coreCommand(admin, 'person.save', {
    ...(await personRow(p.id)),
    fullName: 'CHARLIE WORKER KUMAR',
  });
  const employerCopy = {
    ...charlie,
    copy: 'EMPLOYER' as const,
    levy: 'S$ 300',
  };
  const second = {
    personId: p.id,
    personVersion: fixed.version,
    applicationId: app.id,
    applicationVersion: app.version,
    ...reviewed(employerCopy, {
      salary: { ...reviewed(charlie).salary, levyCents: 30000 },
    }),
  };
  await assert.rejects(
    importIpa(admin, form(admin, employerCopy, second, 'employer.pdf')),
    /person\.fullName: CHARLIE WORKER KUMAR → CHARLIE WORKER.*salary\.levyCents: 45000 → 30000/
  );
  // Keeping the stored name and explicitly accepting the levy change succeeds.
  const ok = await importIpa(
    admin,
    form(
      admin,
      employerCopy,
      {
        ...second,
        person: { ...second.person, fullName: 'CHARLIE WORKER KUMAR' },
        acceptChanges: ['salary.levyCents'],
      },
      'employer.pdf'
    )
  );
  assert.equal(ok.applicationId, app.id);
  assert.equal((await personRow(p.id)).fullName, 'CHARLIE WORKER KUMAR');
  const { apps, records, docs } = await counts(p.id);
  assert.equal(apps.length, 1);
  assert.equal(records.length, 1, 'no duplicate salary_terms');
  assert.equal(apps[0].snapshotJson, app.snapshotJson);
  const frozen = JSON.parse(apps[0].snapshotJson!);
  assert.equal(JSON.parse(frozen.records[0].detailsJson).levyCents, 45000);
  const details = JSON.parse(records[0].detailsJson);
  assert.equal(details.levyCents, 30000);
  assert.equal(details.sources.length, 2);
  assert.deepEqual(
    details.sources.map((s: any) => s.kind),
    ['ipa_worker', 'ipa_employer']
  );
  assert.equal(docs.length, 2);
});

test('a predictable application rejection leaves the person untouched', async () => {
  const p = await newPerson({
    fullName: 'DELTA WORKER',
    passportNumber: 'D1234567',
  });
  const delta = {
    ...worker,
    name: 'DELTA WORKER',
    passport: 'D1234567',
    fin: 'G3456789K',
  };
  await importIpa(
    admin,
    form(admin, delta, {
      personId: p.id,
      personVersion: p.version,
      ...reviewed(delta),
    })
  );
  const [app] = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.personId, p.id));
  const before = await personRow(p.id);
  const later = { ...delta, expiry: '30 Nov 2026', copy: 'EMPLOYER' as const };
  const r = reviewed(later);
  await assert.rejects(
    importIpa(
      admin,
      form(admin, later, {
        personId: p.id,
        personVersion: before.version,
        applicationId: app.id,
        applicationVersion: app.version,
        ...r,
        person: { ...r.person, occupation: 'NEW OCCUPATION' },
        application: { ...r.application, ipaExpiry: '2026-11-30' },
      })
    ),
    /Use IPA extension/
  );
  assert.deepEqual(await personRow(p.id), before);
  assert.equal((await counts(p.id)).docs.length, 1);
});

test('importing onto a draft application moves it to ipa_approved and freezes a snapshot', async () => {
  const p = await newPerson({
    fullName: 'ECHO WORKER',
    passportNumber: 'E1234567',
  });
  const draft = (await coreCommand(admin, 'application.save', {
    personId: p.id,
    employerName: 'IPA Import Co',
  })) as any;
  assert.equal(draft.status, 'draft');
  const echo = {
    ...worker,
    name: 'ECHO WORKER',
    passport: 'E1234567',
    fin: 'G4567890L',
  };
  await importIpa(
    admin,
    form(admin, echo, {
      personId: p.id,
      personVersion: p.version,
      applicationId: draft.id,
      applicationVersion: draft.version,
      ...reviewed(echo),
      acceptChanges: ['application.employerName'],
    })
  );
  const [app] = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.id, draft.id));
  assert.equal(app.status, 'ipa_approved');
  assert.equal(app.ipaExpiry, '2026-10-21');
  const snapshots = await db()
    .select()
    .from(hrApplicationSnapshot)
    .where(eq(hrApplicationSnapshot.applicationId, draft.id));
  assert.equal(snapshots.length, 1);
  assert.equal(
    JSON.parse(snapshots[0].snapshotJson).source,
    'ipa_import_review'
  );
});

test('a renewed passport with matching name and date of birth needs only field acceptance', async () => {
  const p = await newPerson({
    fullName: 'FOXTROT WORKER',
    passportNumber: 'F0000001',
    dob: '1990-07-26',
  });
  const renewed = {
    ...worker,
    name: 'FOXTROT WORKER',
    passport: 'F9999999',
    fin: 'G5678901M',
  };
  const payload = {
    personId: p.id,
    personVersion: p.version,
    ...reviewed(renewed),
  };
  await assert.rejects(
    importIpa(admin, form(admin, renewed, payload)),
    /person\.passportNumber: F0000001 → F9999999/
  );
  await importIpa(
    admin,
    form(admin, renewed, {
      ...payload,
      acceptChanges: ['person.passportNumber'],
    })
  );
  assert.equal((await personRow(p.id)).passportNumber, 'F9999999');
});

test('salary terms reject negative cents and contradictory totals on every entry path', async () => {
  const p = await newPerson({
    fullName: 'GOLF WORKER',
    passportNumber: 'H1234567',
  });
  const golf = {
    ...worker,
    name: 'GOLF WORKER',
    passport: 'H1234567',
    fin: 'G6789012P',
  };
  const r = reviewed(golf);
  await assert.rejects(
    importIpa(
      admin,
      form(admin, golf, {
        personId: p.id,
        personVersion: p.version,
        ...r,
        salary: { ...r.salary, levyCents: -65000 },
      })
    )
  );
  await assert.rejects(
    importIpa(
      admin,
      form(admin, golf, {
        personId: p.id,
        personVersion: p.version,
        ...r,
        salary: { ...r.salary, monthlySalaryCents: 50000 },
      })
    ),
    /Monthly salary must equal/
  );
  assert.equal((await counts(p.id)).apps.length, 0);
  const app = (await coreCommand(admin, 'application.save', {
    personId: p.id,
    employerName: 'IPA Import Co',
  })) as any;
  const base = {
    personId: p.id,
    applicationId: app.id,
    kind: 'salary_terms',
    title: 'Declared',
  };
  await assert.rejects(
    coreCommand(admin, 'record.save', {
      ...base,
      detailsJson: { fixedAllowanceCents: -10000 },
    })
  );
  await assert.rejects(
    coreCommand(admin, 'record.save', {
      ...base,
      detailsJson: {
        basicSalaryCents: 60000,
        fixedAllowanceCents: 5000,
        otherDeductionCents: 0,
        monthlySalaryCents: 50000,
      },
    }),
    /Monthly salary must equal/
  );
  const saved = (await coreCommand(admin, 'record.save', {
    ...base,
    detailsJson: {
      basicSalaryCents: 60000,
      fixedAllowanceCents: 5000,
      monthlySalaryCents: 65000,
      workingDays: 5.5,
    },
  })) as any;
  assert.equal(JSON.parse(saved.detailsJson).workingDays, 5.5);
});

test('IPA import enforces permissions and company scope', async () => {
  const p = await newPerson({ fullName: 'HOTEL WORKER' });
  const payload = {
    personId: p.id,
    personVersion: p.version,
    ...reviewed(worker),
  };
  await assert.rejects(
    importIpa(finance, form(finance, worker, payload)),
    /permission|Forbidden|not allowed/i
  );
  await assert.rejects(
    importIpa(other, form(other, worker, payload)),
    /not found/i
  );
});

test('a passport scan onto an existing profile is compared with the stored identity', async () => {
  const p = await newPerson({
    fullName: 'INDIA WORKER',
    passportNumber: 'J1234567',
    dob: '1991-03-04',
  });
  const scan = (fields: Record<string, string>, extra = {}) =>
    coreCommand(admin, 'person.save', {
      ...p,
      ...fields,
      identityEvidence: fields,
      changeReason: 'Passport reviewed',
      ...extra,
    });
  await assert.rejects(
    scan({
      fullName: 'JULIET OTHER',
      passportNumber: 'K7654321',
      dob: '1980-01-01',
    }),
    /does not match this person/
  );
  assert.equal((await personRow(p.id)).fullName, 'INDIA WORKER');
  // Renewal: same name and date of birth, new passport number.
  const renewed = (await scan({
    fullName: 'INDIA WORKER',
    passportNumber: 'J7654321',
    dob: '1991-03-04',
  })) as any;
  assert.equal(renewed.passportNumber, 'J7654321');
  // A deliberate correction needs an explicit confirmation.
  const confirmed = (await coreCommand(admin, 'person.save', {
    ...renewed,
    fullName: 'INDIA WORKER KUMAR',
    identityEvidence: { fullName: 'INDIA WORKER KUMAR', dob: '1991-03-05' },
    confirmIdentity: true,
    changeReason: 'Birth date corrected from passport',
  })) as any;
  assert.equal(confirmed.fullName, 'INDIA WORKER KUMAR');
});
