import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { eq } from 'drizzle-orm';

const dir = resolve('work/business-journey-20261029/onboarding-link-http-qa');
const f = JSON.parse(
  await readFile(resolve(dir, 'private-fixture.json'), 'utf8')
);
if (
  !f.environment.DATABASE_URL.replaceAll('\\', '/').includes(
    '/onboarding-link-http-qa/synthetic.db'
  )
)
  throw Error('Wrong isolated database');
Object.assign(process.env, f.environment, {
  HR_TEST_PRIVATE_FILES_DIR: resolve(dir, 'data/hr-files'),
});
const { db } = await import('../../src/core/db');
const { getContext, coreCommand } = await import('../../src/modules/hr/core');
const { onboardingCommand } = await import('../../src/modules/hr/onboarding');
const { writePrivateFile } = await import('../../src/server/hr/private-files');
const { hrOnboardingDraft } =
  await import('../../src/config/db/hr-onboarding-schema');
const { hrOnboardingFile } =
  await import('../../src/config/db/hr-onboarding-file-schema');
const admin = await getContext('journey-admin', f.companyId);
const passport = 'SYNTH-LINK-381';
const person = await coreCommand(admin, 'person.save', {
  fullName: 'Existing Synthetic Person',
  passportNumber: passport,
  passportExpiry: '2029-01-01',
});
let draft = await onboardingCommand(admin, 'onboarding.save', {
  origin: 'ipa',
  step: 'checklist',
  data: {
    person: {
      fullName: 'Reviewed Synthetic Worker',
      passportNumber: passport,
      nationality: 'IND',
      gender: 'M',
      dob: '1990-02-03',
      passportExpiry: '2030-04-05',
    },
    application: {
      employerName: 'Synthetic Company',
      employerUen: 'TEST-UEN',
      reference: 'SYNTH-REFERENCE',
      ipaExpiry: '2035-01-01',
    },
    source: { kind: 'manual' },
    checklist: [
      {
        key: 'education',
        title: 'Education review',
        status: 'deferred',
        notes: 'Awaiting synthetic document',
      },
      {
        key: 'sourceDocument',
        title: 'Archive original',
        status: 'deferred',
        notes: 'Synthetic file',
      },
    ],
    review: {
      identityConfirmed: true,
      applicationConfirmed: true,
      checklistConfirmed: true,
    },
    salaryTerms: { basicSalaryCents: 110000, fixedAllowanceCents: 25000 },
  },
});
const key = randomUUID(),
  fileId = randomUUID(),
  bytes = new TextEncoder().encode(
    '%PDF-1.7\nSynthetic reviewed original\n%%EOF'
  );
await writePrivateFile(key, bytes);
await db()
  .insert(hrOnboardingFile)
  .values({
    id: fileId,
    companyId: f.companyId,
    draftId: draft.id,
    filename: 'synthetic.pdf',
    mime: 'application/pdf',
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    storageKey: key,
    kind: 'ipa_employer',
    createdBy: 'journey-admin',
    createdAt: Date.now(),
  });
await db()
  .update(hrOnboardingDraft)
  .set({ sourceFileId: fileId, version: draft.version + 1 })
  .where(eq(hrOnboardingDraft.id, draft.id));
draft = await onboardingCommand(admin, 'onboarding.get', { id: draft.id });
await writeFile(
  resolve(dir, 'link-fixture.json'),
  JSON.stringify(
    {
      personId: person.id,
      draftId: draft.id,
      passport,
      version: person.version,
      companyId: f.companyId,
    },
    null,
    2
  )
);
console.log(
  JSON.stringify({
    synthetic: true,
    ready: draft.readiness.ready,
    issues: draft.readiness.issues,
  })
);
process.exit(0);
