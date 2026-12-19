import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const project = process.cwd();
const directory = await mkdtemp(join(tmpdir(), 'workpass-draft-files-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-draft-test-not-a-real-credential',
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
const useD1 = process.env.HR_ONBOARDING_FILES_D1 === '1';
const dispose = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user, session } = await import('../src/config/db/schema');
const { createCompany, getContext, coreCommand, getWorkspace } =
  await import('../src/modules/hr/core');
const { onboardingCommand } = await import('../src/modules/hr/onboarding');
const { hrOnboardingFile } =
  await import('../src/config/db/hr-onboarding-file-schema');
const { hrOnboardingDraft } =
  await import('../src/config/db/hr-onboarding-schema');
const { hrDocument, hrPerson, hrApplication, hrRecord, hrCompany } =
  await import('../src/config/db/hr-core-schema');
const { retainedIpaProposal, verifyRetainedDualIpa } =
  await import('../src/server/hr/ipa-dual-proposals');
const {
  stageOnboardingFile,
  downloadOnboardingFile,
  reclassifyOnboardingFile,
} = await import('../src/server/hr/onboarding-files');
for (const id of ['owner', 'other', 'foreman'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.test` });
const a = await createCompany('owner', { name: 'A' }),
  b = await createCompany('other', { name: 'B' });
const admin = await getContext('owner', a.id),
  other = await getContext('other', b.id);
await coreCommand(admin, 'member.save', {
  email: 'foreman@example.test',
  role: 'foreman',
});
const foreman = await getContext('foreman', a.id);
process.chdir(directory);
after(async () => {
  process.chdir(project);
  await dispose?.();
  await cleanupHrTest(directory, useD1 ? undefined : db());
});
const fileText = '%PDF-1.7\nFictional draft attachment\n%%EOF';
function form(id: string, version: number) {
  const form = new FormData();
  form.set('draftId', id);
  form.set('version', String(version));
  form.set('kind', 'ipa_worker');
  form.set(
    'file',
    new File([fileText], 'fictional.pdf', { type: 'application/pdf' })
  );
  return form;
}

test('saved draft keeps private original across resume; replacement resets review and conflicts clean up', async () => {
  const d = await onboardingCommand(admin, 'onboarding.save', {
    origin: 'ipa',
    step: 'source',
    data: {
      review: {
        identityConfirmed: true,
        applicationConfirmed: true,
        checklistConfirmed: true,
      },
    },
  });
  assert.ok('id' in d);
  const file = await stageOnboardingFile(admin, form(d.id, d.version));
  assert.ok(!('storageKey' in file));
  const loaded = await onboardingCommand(admin, 'onboarding.get', { id: d.id });
  assert.ok('id' in loaded);
  assert.equal(loaded.sourceFileId, file.id);
  assert.equal(loaded.sourceFileRetained, true);
  assert.equal(loaded.version, d.version + 1);
  assert.equal(loaded.data.review.identityConfirmed, false);
  assert.equal(
    await (await downloadOnboardingFile(admin, d.id)).text(),
    fileText
  );
  await assert.rejects(downloadOnboardingFile(other, d.id), /not found/);
  await assert.rejects(
    downloadOnboardingFile(foreman, d.id),
    /Permission denied/
  );
  const attempts = await Promise.allSettled([
    stageOnboardingFile(admin, form(d.id, loaded.version)),
    stageOnboardingFile(admin, form(d.id, loaded.version)),
  ]);
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await readdir(join(directory, 'data/hr-files'))).length, 2);
  const after = await onboardingCommand(admin, 'onboarding.get', { id: d.id });
  assert.ok('id' in after);
  await assert.rejects(
    stageOnboardingFile(admin, form(d.id, loaded.version)),
    /changed/
  );
  assert.equal(after.version, loaded.version + 1);
});

test('original download rejects changed stored bytes', async () => {
  const { filePath } = await import('../src/server/hr/private-files');
  const draft = await onboardingCommand(admin, 'onboarding.save', {
    origin: 'ipa',
    step: 'source',
    data: {},
  });
  const source = await stageOnboardingFile(
    admin,
    form(draft.id, draft.version)
  );
  const [stored] = await db()
    .select()
    .from(hrOnboardingFile)
    .where(eq(hrOnboardingFile.id, source.id));
  assert.equal(
    Buffer.byteLength(fileText.replace('Fictional', 'Xictional')),
    Buffer.byteLength(fileText)
  );
  await writeFile(
    filePath(stored.storageKey),
    fileText.replace('Fictional', 'Xictional')
  );
  await assert.rejects(downloadOnboardingFile(admin, draft.id), /integrity/i);
});
for (const slot of ['primary', 'secondary'] as const)
  test(`original download rejects replacement of its ${slot} slot while reading`, async () => {
    const draft = await onboardingCommand(admin, 'onboarding.save', {
      origin: 'ipa',
      step: 'source',
      data: {},
    });
    const first = form(draft.id, draft.version);
    first.set('slot', slot);
    await stageOnboardingFile(admin, first);
    const database = db(),
      originalSelect = database.select;
    let injected = false;
    database.select = function (...args: any[]) {
      const builder = originalSelect.apply(database, args),
        originalFrom = builder.from;
      builder.from = function (table: unknown) {
        const query = originalFrom.call(builder, table);
        if (table === hrOnboardingFile) {
          const originalThen = query.then;
          query.then = function (resolve: any, reject: any) {
            return originalThen
              .call(
                query,
                async (rows: any[]) => {
                  if (!injected) {
                    injected = true;
                    const replacement = form(draft.id, draft.version + 1);
                    replacement.set('slot', slot);
                    replacement.set(
                      'file',
                      new File(
                        ['%PDF-1.7\nReplacement source\n%%EOF'],
                        'replacement.pdf',
                        { type: 'application/pdf' }
                      )
                    );
                    await stageOnboardingFile(admin, replacement);
                  }
                  return rows;
                },
                reject
              )
              .then(resolve, reject);
          };
        }
        return query;
      };
      return builder;
    };
    try {
      await assert.rejects(
        downloadOnboardingFile(admin, draft.id, slot),
        /changed/i
      );
      assert.equal(injected, true);
    } finally {
      database.select = originalSelect;
    }
    assert.equal(
      await (await downloadOnboardingFile(admin, draft.id, slot)).text(),
      '%PDF-1.7\nReplacement source\n%%EOF'
    );
  });

async function preparedSingleSource() {
  const personCode = `DOC-${randomUUID().slice(0, 12)}`;
  const d = await onboardingCommand(admin, 'onboarding.save', {
    origin: 'ipa',
    step: 'source',
    data: {},
  });
  const source = await stageOnboardingFile(admin, form(d.id, d.version));
  const data = {
    person: {
      fullName: 'Synthetic source owner',
      passportNumber: personCode,
      nationality: 'IND',
    },
    application: { employerName: 'Synthetic Co', ipaExpiry: '2030-01-01' },
    source: { kind: 'ipa' },
    checklist: ['dob', 'passportExpiry', 'education', 'reference'].map(
      (key) => ({
        key,
        title: 'Synthetic ' + key,
        status: 'deferred',
        notes: 'Provide later',
      })
    ),
    review: {
      identityConfirmed: true,
      applicationConfirmed: true,
      checklistConfirmed: true,
    },
  };
  const ready = await onboardingCommand(admin, 'onboarding.save', {
    id: d.id,
    version: d.version + 1,
    origin: 'ipa',
    step: 'checklist',
    data,
  });
  assert.equal(ready.readiness.ready, true);
  const [file] = await db()
    .select()
    .from(hrOnboardingFile)
    .where(eq(hrOnboardingFile.id, source.id));
  return { ready, file, personCode };
}
test('single source tampering blocks commit without partial records and recovered original can be retried', async () => {
  const { filePath } = await import('../src/server/hr/private-files');
  const { ready, file, personCode } = await preparedSingleSource();
  await writeFile(
    filePath(file.storageKey),
    fileText.replace('Fictional', 'Xictional')
  );
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: ready.id,
      version: ready.version,
    }),
    /integrity/i
  );
  const [after] = await db()
    .select()
    .from(hrOnboardingDraft)
    .where(eq(hrOnboardingDraft.id, ready.id));
  assert.equal(after.status, 'draft');
  assert.equal(after.version, ready.version);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPerson)
        .where(eq(hrPerson.passportNumber, personCode))
    ).length,
    0
  );
  await writeFile(filePath(file.storageKey), fileText);
  const result = await onboardingCommand(admin, 'onboarding.commit', {
    id: ready.id,
    version: ready.version,
  });
  assert.equal(result.status, 'committed');
  assert.ok(result.documentId);
});
test('onboarding source permission is checked before testing stored file integrity', async () => {
  const { hrTenantRolePolicy } =
    await import('../src/config/db/hr-tenant-templates-schema');
  const { filePath } = await import('../src/server/hr/private-files');
  const hrId = randomUUID();
  await db()
    .insert(user)
    .values({
      id: hrId,
      name: 'Synthetic limited HR',
      email: `${hrId}@example.test`,
    });
  await coreCommand(admin, 'member.save', {
    email: `${hrId}@example.test`,
    role: 'hr',
    active: true,
  });
  const now = Date.now();
  await db()
    .insert(hrTenantRolePolicy)
    .values({
      id: randomUUID(),
      companyId: a.id,
      role: 'hr',
      permissionsJson: JSON.stringify([
        'person.write',
        'application.write',
        'record.write',
        'task.write',
      ]),
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  const actor = await getContext(hrId, a.id),
    { ready, file } = await preparedSingleSource();
  await writeFile(
    filePath(file.storageKey),
    '%PDF-1.7\nAltered before permission check\n%%EOF'
  );
  await assert.rejects(
    onboardingCommand(actor, 'onboarding.commit', {
      id: ready.id,
      version: ready.version,
    }),
    /permission denied/i
  );
  assert.equal(
    (await onboardingCommand(admin, 'onboarding.get', { id: ready.id })).status,
    'draft'
  );
});

test('source metadata changed after verification blocks the atomic onboarding commit', async () => {
  const { ready, file, personCode } = await preparedSingleSource(),
    database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    if (!injected) {
      injected = true;
      await database
        .update(hrOnboardingFile)
        .set({ sha256: '0'.repeat(64) })
        .where(eq(hrOnboardingFile.id, file.id));
    }
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(
      onboardingCommand(admin, 'onboarding.commit', {
        id: ready.id,
        version: ready.version,
      }),
      /source document changed/i
    );
    assert.equal(injected, true);
  } finally {
    database.batch = originalBatch;
  }
  const [after] = await db()
    .select()
    .from(hrOnboardingDraft)
    .where(eq(hrOnboardingDraft.id, ready.id));
  assert.equal(after.status, 'draft');
  assert.equal(
    (
      await db()
        .select()
        .from(hrPerson)
        .where(eq(hrPerson.passportNumber, personCode))
    ).length,
    0
  );
  await db()
    .update(hrOnboardingFile)
    .set({ sha256: file.sha256 })
    .where(eq(hrOnboardingFile.id, file.id));
  assert.equal(
    (
      await onboardingCommand(admin, 'onboarding.commit', {
        id: ready.id,
        version: ready.version,
      })
    ).status,
    'committed'
  );
});

test('unclassified IPA stays unclassified and remains available for manual review', async () => {
  const draft = await onboardingCommand(admin, 'onboarding.save', {
    origin: 'ipa',
    step: 'source',
    data: {},
  });
  const upload = form(draft.id, draft.version);
  upload.set('kind', 'ipa_unknown');
  const file = await stageOnboardingFile(admin, upload);
  const loaded = await onboardingCommand(admin, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(file.kind, 'ipa_unknown');
  assert.equal(loaded.sourceFile?.kind, 'ipa_unknown');
  assert.equal(loaded.readiness.ready, false);
  assert.equal(
    await (await downloadOnboardingFile(admin, draft.id)).text(),
    fileText
  );
  const classify = new FormData();
  classify.set('draftId', draft.id);
  classify.set('version', String(loaded.version));
  classify.set('manualKind', 'ipa_worker');
  await assert.rejects(reclassifyOnboardingFile(admin, classify));
});

test('second IPA source remains separately authorized and cannot be silently omitted at commit', async () => {
  const draft = await onboardingCommand(admin, 'onboarding.save', {
    origin: 'ipa',
    step: 'source',
    data: {},
  });
  const first = await stageOnboardingFile(admin, form(draft.id, draft.version));
  const secondForm = form(draft.id, draft.version + 1);
  secondForm.set('slot', 'secondary');
  secondForm.set('kind', 'ipa_employer');
  secondForm.set(
    'file',
    new File(['%PDF-1.7\nSecond synthetic source\n%%EOF'], 'second.pdf', {
      type: 'application/pdf',
    })
  );
  const second = await stageOnboardingFile(admin, secondForm);
  const loaded = await onboardingCommand(admin, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(loaded.sourceFileId, first.id);
  assert.equal(loaded.secondarySourceFileId, second.id);
  assert.equal(
    await (await downloadOnboardingFile(admin, draft.id, 'secondary')).text(),
    '%PDF-1.7\nSecond synthetic source\n%%EOF'
  );
  await assert.rejects(
    downloadOnboardingFile(other, draft.id, 'secondary'),
    /not found/
  );
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: draft.id,
      version: loaded.version,
    }),
    /Two-source IPA review/
  );
});

test('reclassification uses retained PDF content, guards versions and preserves originals', async () => {
  const lines = [
    "EMPLOYER'S COPY",
    'NAME OF FOREIGN WORKER DEMO WORKER',
    'WORK PERMIT NO. 012345678',
    'PASSPORT NO. DEMO12345',
    'DATE OF APPLICATION 15 SEP 2026',
    'Industry CONSTRUCTION Occupation WORKER',
    'Normal hours of work per week (excluding breaks) 44',
    'Number of working days per week 5.5',
    'Housing provided YES',
    'SB TRANSMISSION REF NO: SB123',
    'CPF SUBMISSION NO CPF123 MONTHLY LEVY RATE S$ 300',
  ];
  const stream = `BT /F1 12 Tf 50 750 Td ${lines.map((line, i) => `${i ? '0 -20 Td ' : ''}(${line}) Tj`).join('\n')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [i, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
    .join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  // Exercise the real preview handler while another HR replaces the staged original.
  const previewDraft = await onboardingCommand(admin, 'onboarding.save', {
    origin: 'ipa',
    step: 'source',
    data: {},
  });
  const previewUpload = form(previewDraft.id, previewDraft.version);
  previewUpload.set(
    'file',
    new File([pdf], 'preview.pdf', { type: 'application/pdf' })
  );
  const previewSource = await stageOnboardingFile(admin, previewUpload);
  const { Route: previewRoute } =
    await import('../src/routes/api/hr/ipa/preview');
  const { getAuth } = await import('../src/core/auth');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: admin.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
      .name,
    signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  const requestPreview = () => {
    const body = new FormData();
    body.set('companyId', a.id);
    body.set('draftId', previewDraft.id);
    return (previewRoute.options as any).server.handlers.POST({
      request: new Request('http://localhost:3000/api/hr/ipa/preview', {
        method: 'POST',
        headers: {
          cookie,
          origin: 'http://localhost:3000',
          'x-hr-locale': 'zh',
        },
        body,
      }),
    });
  };
  assert.equal((await requestPreview()).status, 200);
  const { filePath: previewFilePath } =
    await import('../src/server/hr/private-files');
  const [previewMetadata] = await db()
    .select()
    .from(hrOnboardingFile)
    .where(eq(hrOnboardingFile.id, previewSource.id));
  await writeFile(
    previewFilePath(previewMetadata.storageKey),
    pdf.replace("EMPLOYER'S COPY", "EMPLOXER'S COPY")
  );
  const corruptPreview = await requestPreview();
  assert.equal(corruptPreview.status, 409);
  assert.equal(
    (await corruptPreview.json()).message,
    '原始文件完整性校验失败，请核对或恢复原件。'
  );
  await writeFile(previewFilePath(previewMetadata.storageKey), pdf);
  const database = db(),
    originalSelect = database.select;
  let draftReads = 0,
    injected = false;
  database.select = function (...args: any[]) {
    const builder = originalSelect.apply(database, args),
      originalFrom = builder.from;
    builder.from = function (table: unknown) {
      const query = originalFrom.call(builder, table);
      if (table === hrOnboardingDraft) {
        const originalThen = query.then;
        query.then = function (resolve: any, reject: any) {
          draftReads++;
          if (draftReads === 3 && !injected) {
            injected = true;
            return (async () => {
              const replacement = form(
                previewDraft.id,
                previewDraft.version + 1
              );
              replacement.set(
                'file',
                new File([pdf], 'replacement-preview.pdf', {
                  type: 'application/pdf',
                })
              );
              await stageOnboardingFile(admin, replacement);
              return originalThen.call(query, resolve, reject);
            })().then((x: any) => x);
          }
          return originalThen.call(query, resolve, reject);
        };
      }
      return query;
    };
    return builder;
  };
  try {
    const raced = await requestPreview();
    assert.equal(raced.status, 409);
    assert.equal(injected, true);
  } finally {
    database.select = originalSelect;
  }
  assert.equal((await requestPreview()).status, 200);
  const unknownDraft = await onboardingCommand(admin, 'onboarding.save', {
    origin: 'ipa',
    step: 'source',
    data: {},
  });
  const unknownFile = form(unknownDraft.id, unknownDraft.version);
  unknownFile.set('kind', 'ipa_unknown');
  unknownFile.set(
    'file',
    new File(
      [pdf.replace("EMPLOYER'S COPY", ' '.repeat("EMPLOYER'S COPY".length))],
      'unknown.pdf',
      { type: 'application/pdf' }
    )
  );
  await stageOnboardingFile(admin, unknownFile);
  const manualForm = new FormData();
  manualForm.set('draftId', unknownDraft.id);
  manualForm.set('version', String(unknownDraft.version + 1));
  manualForm.set('manualKind', 'ipa_worker');
  assert.equal(
    (await reclassifyOnboardingFile(admin, manualForm)).kind,
    'ipa_worker'
  );
  const draft = await onboardingCommand(admin, 'onboarding.save', {
    origin: 'ipa',
    step: 'source',
    data: {},
  });
  const upload = form(draft.id, draft.version);
  upload.set('kind', 'ipa_unknown');
  upload.set(
    'file',
    new File([pdf], 'fictional-employer.pdf', { type: 'application/pdf' })
  );
  const original = await stageOnboardingFile(admin, upload);
  const retry = new FormData();
  retry.set('draftId', draft.id);
  retry.set('version', String(draft.version + 1));
  retry.set('kind', 'ipa_worker'); // Must not override the PDF's actual type.
  retry.set('manualKind', 'ipa_worker');
  await assert.rejects(
    reclassifyOnboardingFile(admin, retry),
    /conflicts with the detected/
  );
  retry.delete('manualKind');
  const classified = await reclassifyOnboardingFile(admin, retry);
  assert.equal(classified.kind, 'ipa_employer');
  assert.notEqual(classified.id, original.id);
  assert.equal(classified.sha256, original.sha256);
  const [stored] = await db()
    .select()
    .from(hrOnboardingFile)
    .where(eq(hrOnboardingFile.id, classified.id));
  const proposal = await retainedIpaProposal(stored);
  assert.equal(proposal.kind, 'ipa_employer');
  assert.equal(proposal.fields.passportNumber, 'DEMO12345');
  await assert.rejects(
    retainedIpaProposal({ ...stored, sha256: '0'.repeat(64) }),
    /integrity/
  );
  const loaded = await onboardingCommand(admin, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(loaded.version, draft.version + 2);
  assert.equal(loaded.data.review.identityConfirmed, false);
  await assert.rejects(reclassifyOnboardingFile(admin, retry), /changed/);
  const secondForm = form(draft.id, loaded.version);
  secondForm.set('slot', 'secondary');
  secondForm.set('kind', 'ipa_worker');
  secondForm.set(
    'file',
    new File(
      [
        pdf
          .replace("EMPLOYER'S COPY", "EMPLOYEE'S COPY")
          .replace('DEMO12345', 'OTHER1234'),
      ],
      'fictional-worker.pdf',
      { type: 'application/pdf' }
    )
  );
  const second = await stageOnboardingFile(admin, secondForm);
  const [secondStored] = await db()
    .select()
    .from(hrOnboardingFile)
    .where(eq(hrOnboardingFile.id, second.id));
  const review = {
    primaryId: stored.id,
    secondaryId: secondStored.id,
    samePerson: true,
    identityConflictConfirmed: true,
    identityConflictReason: 'Compared both synthetic originals',
    choices: {
      fullName: 'manual',
      passportNumber: 'primary',
      fin: 'manual',
      basicSalaryCents: 'manual',
      fixedAllowanceCents: 'manual',
      monthlySalaryCents: 'manual',
      housingDeductionCents: 'manual',
      otherDeductionCents: 'manual',
      otRateCents: 'manual',
      dailyRateCents: 'manual',
      levyCents: 'manual',
      weeklyHours: 'secondary',
      workingDays: 'secondary',
      industry: 'manual',
      sbReference: 'secondary',
      housingProvided: 'manual',
      cpfNumber: 'primary',
    },
    confirmed: {
      fullName: 'Synthetic',
      passportNumber: 'DEMO12345',
      fin: null,
      basicSalaryCents: null,
      fixedAllowanceCents: null,
      monthlySalaryCents: null,
      housingDeductionCents: null,
      otherDeductionCents: null,
      otRateCents: null,
      dailyRateCents: null,
      levyCents: null,
      weeklyHours: 44,
      workingDays: 5.5,
      industry: 'MANUALLY REVIEWED',
      sbReference: 'SB123',
      housingProvided: 'no',
      cpfNumber: 'CPF123',
    },
  } as const;
  const final = {
    fullName: 'Synthetic',
    passportNumber: 'DEMO12345',
    weeklyHours: 44,
    workingDays: 5.5,
    industry: 'MANUALLY REVIEWED',
    sbReference: 'SB123',
    housingProvided: 'no',
    cpfNumber: 'CPF123',
  };
  assert.ok(
    (
      await verifyRetainedDualIpa({
        primary: stored,
        secondary: secondStored,
        review: { ...review, identityConflictConfirmed: false },
        final,
      })
    ).includes('identity_conflict_passportNumber')
  );
  assert.deepEqual(
    await verifyRetainedDualIpa({
      primary: stored,
      secondary: secondStored,
      review,
      final,
    }),
    []
  );
  assert.deepEqual(
    await verifyRetainedDualIpa({
      primary: stored,
      secondary: secondStored,
      review: {
        ...review,
        confirmed: { ...review.confirmed, housingProvided: null },
      },
      final: { ...final, housingProvided: undefined },
    }),
    []
  );
  assert.ok(
    (
      await verifyRetainedDualIpa({
        primary: stored,
        secondary: { ...secondStored, kind: 'ipa_employer' },
        review,
        final,
      })
    ).includes('source_classification')
  );
  assert.ok(
    (
      await verifyRetainedDualIpa({
        primary: stored,
        secondary: { ...stored, id: secondStored.id, kind: 'ipa_worker' },
        review,
        final,
      })
    ).includes('duplicate_original')
  );
  const readyData = {
    person: {
      fullName: 'Synthetic',
      passportNumber: 'DEMO12345',
      nationality: 'IND',
    },
    application: {
      employerName: 'Synthetic Co',
      ipaExpiry: '2030-01-01',
      cpfNumber: 'CPF123',
    },
    source: { kind: 'ipa' },
    salaryTerms: {
      weeklyHours: 44,
      workingDays: 5.5,
      industry: 'MANUALLY REVIEWED',
      sbReference: 'SB123',
      housingProvided: 'no',
    },
    ipaReview: review,
    checklist: ['dob', 'passportExpiry', 'education', 'reference'].map(
      (key) => ({
        key,
        title: 'Synthetic follow-up ' + key,
        status: 'deferred',
        notes: 'Provide later',
      })
    ),
    review: {
      identityConfirmed: true,
      applicationConfirmed: true,
      checklistConfirmed: true,
    },
  };
  const singleDraft = await onboardingCommand(admin, 'onboarding.save', {
    origin: 'ipa',
    step: 'source',
    data: {},
  });
  await stageOnboardingFile(admin, form(singleDraft.id, singleDraft.version));
  const forged = await onboardingCommand(admin, 'onboarding.save', {
    id: singleDraft.id,
    version: singleDraft.version + 1,
    origin: 'ipa',
    step: 'checklist',
    data: readyData,
  });
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: singleDraft.id,
      version: forged.version,
    }),
    /requires both retained originals/
  );
  const oldReview: any = {
    ...review,
    choices: { ...review.choices },
    confirmed: { ...review.confirmed },
  };
  for (const key of [
    'weeklyHours',
    'workingDays',
    'industry',
    'sbReference',
    'housingProvided',
    'cpfNumber',
  ]) {
    delete oldReview.choices[key];
    delete oldReview.confirmed[key];
  }
  const oldDraft = await onboardingCommand(admin, 'onboarding.save', {
    id: draft.id,
    version: loaded.version + 1,
    origin: 'ipa',
    step: 'checklist',
    data: { ...readyData, ipaReview: oldReview },
  });
  const oldRestored = await onboardingCommand(admin, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(oldRestored.data.ipaReview?.primaryId, review.primaryId);
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: draft.id,
      version: oldDraft.version,
    }),
    /review is incomplete/
  );
  const previous16: any = {
    ...review,
    choices: { ...review.choices },
    confirmed: { ...review.confirmed },
  };
  delete previous16.choices.cpfNumber;
  delete previous16.confirmed.cpfNumber;
  const prior = await onboardingCommand(admin, 'onboarding.save', {
    id: draft.id,
    version: oldDraft.version,
    origin: 'ipa',
    step: 'identity',
    data: { ...readyData, ipaReview: previous16 },
  });
  assert.equal(
    (await onboardingCommand(admin, 'onboarding.get', { id: draft.id })).data
      .ipaReview?.choices.weeklyHours,
    'secondary'
  );
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: draft.id,
      version: prior.version,
    }),
    /review is incomplete/
  );
  const partial = {
    ...oldReview,
    finalized: false,
    choices: { ...oldReview.choices, weeklyHours: 'secondary' },
    confirmed: { ...oldReview.confirmed, weeklyHours: 44 },
  };
  const progress = await onboardingCommand(admin, 'onboarding.save', {
    id: draft.id,
    version: prior.version,
    origin: 'ipa',
    step: 'identity',
    data: { ...readyData, ipaReview: partial },
  });
  const reopened = await onboardingCommand(admin, 'onboarding.get', {
    id: draft.id,
  });
  assert.equal(reopened.data.ipaReview?.finalized, false);
  assert.equal(
    reopened.data.ipaReview?.identityConflictReason,
    'Compared both synthetic originals'
  );
  assert.equal(reopened.data.ipaReview?.choices.weeklyHours, 'secondary');
  const savedAgain = await onboardingCommand(admin, 'onboarding.save', {
    id: draft.id,
    version: progress.version,
    origin: 'ipa',
    step: 'checklist',
    data: reopened.data,
  });
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: draft.id,
      version: savedAgain.version,
    }),
    /review is incomplete/
  );
  const allPending = await onboardingCommand(admin, 'onboarding.save', {
    id: draft.id,
    version: savedAgain.version,
    origin: 'ipa',
    step: 'checklist',
    data: { ...readyData, ipaReview: { ...review, finalized: false } },
  });
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: draft.id,
      version: allPending.version,
    }),
    /review is incomplete/
  );
  const unconfirmed = await onboardingCommand(admin, 'onboarding.save', {
    id: draft.id,
    version: allPending.version,
    origin: 'ipa',
    step: 'checklist',
    data: {
      ...readyData,
      ipaReview: { ...review, identityConflictConfirmed: false },
    },
  });
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: draft.id,
      version: unconfirmed.version,
    }),
    /review is incomplete/
  );
  const stale = await onboardingCommand(admin, 'onboarding.save', {
    id: draft.id,
    version: unconfirmed.version,
    origin: 'ipa',
    step: 'checklist',
    data: {
      ...readyData,
      person: { ...readyData.person, fin: 'SYNTHETIC-FIN' },
    },
  });
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: draft.id,
      version: stale.version,
    }),
    /review is incomplete/
  );
  const ready = await onboardingCommand(admin, 'onboarding.save', {
    id: draft.id,
    version: stale.version,
    origin: 'ipa',
    step: 'checklist',
    data: readyData,
  });
  await db().insert(hrDocument).values({
    id: 'synthetic-archive-conflict',
    companyId: admin.companyId,
    personId: 'synthetic-only',
    kind: 'ipa_worker',
    filename: 'synthetic.pdf',
    mime: 'application/pdf',
    size: secondStored.size,
    sha256: secondStored.sha256,
    storageKey: secondStored.storageKey,
    createdBy: admin.userId,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await assert.rejects(
    onboardingCommand(admin, 'onboarding.commit', {
      id: draft.id,
      version: ready.version,
    })
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPerson)
        .where(eq(hrPerson.passportNumber, 'DEMO12345'))
    ).length,
    0
  );
  assert.equal(
    (await onboardingCommand(admin, 'onboarding.get', { id: draft.id })).status,
    'draft'
  );
  await db()
    .delete(hrDocument)
    .where(eq(hrDocument.id, 'synthetic-archive-conflict'));
  const atomicDb = db(),
    originalBatch = atomicDb.batch;
  let secondaryInjected = false;
  atomicDb.batch = async function (...args: any[]) {
    if (!secondaryInjected) {
      secondaryInjected = true;
      await atomicDb
        .update(hrOnboardingFile)
        .set({ sha256: '0'.repeat(64) })
        .where(eq(hrOnboardingFile.id, secondStored.id));
    }
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(
      onboardingCommand(admin, 'onboarding.commit', {
        id: draft.id,
        version: ready.version,
      }),
      /second source document changed/i
    );
    assert.equal(secondaryInjected, true);
  } finally {
    atomicDb.batch = originalBatch;
  }
  assert.equal(
    (await onboardingCommand(admin, 'onboarding.get', { id: draft.id })).status,
    'draft'
  );
  await db()
    .update(hrOnboardingFile)
    .set({ sha256: secondStored.sha256 })
    .where(eq(hrOnboardingFile.id, secondStored.id));
  const committed = await onboardingCommand(admin, 'onboarding.commit', {
    id: draft.id,
    version: ready.version,
  });
  assert.equal(committed.status, 'committed');
  assert.ok(
    committed.documentId &&
      committed.secondaryDocumentId &&
      committed.documentId !== committed.secondaryDocumentId
  );
  const documents = await db()
    .select()
    .from(hrDocument)
    .where(eq(hrDocument.applicationId, committed.applicationId!));
  assert.equal(documents.length, 2);
  assert.deepEqual(
    documents.map((doc: any) => doc.sha256).sort(),
    [stored.sha256, secondStored.sha256].sort()
  );
  const [application] = await db()
    .select()
    .from(hrApplication)
    .where(eq(hrApplication.id, committed.applicationId!));
  const snapshot = JSON.parse(application.snapshotJson!);
  for (const key of [
    'weeklyHours',
    'workingDays',
    'industry',
    'sbReference',
    'housingProvided',
    'cpfNumber',
  ]) {
    assert.equal(
      snapshot.ipaReview.choices[key],
      review.choices[key as keyof typeof review.choices]
    );
    assert.equal(
      snapshot.ipaReview.confirmed[key],
      key === 'cpfNumber'
        ? readyData.application.cpfNumber
        : (readyData.salaryTerms as any)[key]
    );
  }
  const records = await db()
    .select()
    .from(hrRecord)
    .where(eq(hrRecord.applicationId, committed.applicationId!));
  const terms = JSON.parse(
    records.find((item: any) => item.kind === 'salary_terms')!.detailsJson!
  );
  assert.equal(terms.workingDays, 5.5);
  assert.equal(terms.housingProvided, 'no');
  assert.equal(snapshot.application.cpfNumber, 'CPF123');
  const [companyAfter] = await db()
    .select()
    .from(hrCompany)
    .where(eq(hrCompany.id, admin.companyId));
  assert.equal(companyAfter.cpfNumber, '');
  const ownWorkspace = await getWorkspace(admin);
  assert.ok(
    ownWorkspace.applications.some(
      (entry: any) =>
        entry.id === committed.applicationId &&
        JSON.parse(entry.snapshotJson).application.cpfNumber === 'CPF123'
    )
  );
  for (const restricted of [foreman, other]) {
    const workspace = await getWorkspace(restricted);
    assert.ok(
      !workspace.applications.some(
        (entry: any) => entry.id === committed.applicationId
      )
    );
  }
  const repeated = await onboardingCommand(admin, 'onboarding.commit', {
    id: draft.id,
    version: ready.version,
  });
  assert.equal(repeated.personId, committed.personId);
});
