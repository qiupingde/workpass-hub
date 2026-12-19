import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { hashPassword } from 'better-auth/crypto';

const withAttachment = process.env.QA_WITH_ATTACHMENT === '1';
const withPending = process.env.QA_WITH_PENDING === '1';
if (withAttachment && withPending) throw new Error('Choose one fixture mode');
const runName = process.env.QA_FIXTURE_NAME;
if (runName && !/^claim-withdraw-ui-\d{8}(?:-[a-z0-9]{1,12})?$/.test(runName))
  throw new Error('Invalid isolated fixture name');
const directory = resolve(
  'work/business-journey-20261029',
  runName ??
    (withPending
      ? 'claim-discard-upload-v2-live'
      : withAttachment
        ? 'claim-withdraw-attachment-v3-live'
        : 'claim-withdraw-live')
);
await mkdir(directory, { recursive: true });
const database = resolve(directory, 'synthetic.db').replaceAll('\\', '/');
try {
  await access(database);
  throw new Error('Refusing to overwrite test database');
} catch (error: any) {
  if (error.code !== 'ENOENT') throw error;
}
const origin = 'http://127.0.0.1:3108';
const environment = {
  NODE_ENV: 'test',
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file:' + database,
  AUTH_SECRET: randomBytes(32).toString('hex'),
  AUTH_URL: origin,
  VITE_APP_URL: origin,
  CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  AUTH_TRUSTED_ORIGINS: origin,
  BETTER_CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  HR_TEST_PRIVATE_FILES_DIR: resolve(directory, 'private-files'),
};
Object.assign(process.env, environment);
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=src/config/db/schema.sqlite.ts',
    '--url=' + environment.DATABASE_URL,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const { db } = await import('../../../../src/core/db');
const { user, account } = await import('../../../../src/config/db/schema');
const { createCompany, coreCommand, getContext, singaporeToday } =
  await import('../../../../src/modules/hr/core');
const { issueEmployeeLogin } =
  await import('../../../../src/modules/hr/core/employee-login');
const { ClaimService } =
  await import('../../../../src/modules/hr/claims/service');
const { claimAuthority } =
  await import('../../../../src/modules/hr/claims/authority');
const { uploadClaimReceipt } =
  await import('../../../../src/server/hr/claim-receipts');
const password = randomBytes(24).toString('base64url');
const hashed = await hashPassword(password);
for (const id of ['withdraw-admin', 'withdraw-worker']) {
  await db()
    .insert(user)
    .values({
      id,
      name: id,
      email: `${id}@synthetic.example.test`,
      emailVerified: true,
    });
  await db()
    .insert(account)
    .values({
      id: id + '-credential',
      accountId: id,
      userId: id,
      providerId: 'credential',
      password: hashed,
    });
}
const company = await createCompany('withdraw-admin', {
  name: 'Synthetic withdrawal company',
  publicCode: 'WITHDRAWQA',
  directoryEnabled: true,
});
const admin = await getContext('withdraw-admin', company.id);
const person = await coreCommand(admin, 'person.save', {
  fullName: 'Synthetic worker',
  status: 'active',
  personnelCode: 'WK-3101',
});
await coreCommand(admin, 'member.save', {
  email: 'withdraw-worker@synthetic.example.test',
  role: 'employee',
  personId: person.id,
  active: true,
});
await coreCommand(admin, 'employment.save', {
  personId: person.id,
  employerName: 'Synthetic',
  jobTitle: 'Worker',
  startOn: '2020-01-01',
  status: 'active',
});
await issueEmployeeLogin(admin, {
  personId: person.id,
  version: person.version,
  employeeNumber: 'WK-3101',
});
const actor = { companyId: company.id, userId: 'withdraw-admin' };
const manager = new ClaimService(claimAuthority(admin));
await manager.publishPolicy(actor, {
  category: 'qa-withdraw',
  expectedVersion: 0,
  definition: {
    name: 'Synthetic travel',
    currency: 'SGD',
    perClaim: { mode: 'unlimited' },
    monthly: { mode: 'unlimited' },
    yearly: { mode: 'unlimited' },
    prorate: false,
    receiptRequired: false,
    mode: 'receipt',
  },
  operationKey: randomUUID(),
});
const worker = await getContext('withdraw-worker', company.id);
const claims = new ClaimService(claimAuthority(worker));
const draft: any = await claims.create(
  { companyId: company.id, userId: 'withdraw-worker' },
  {
    personId: person.id,
    category: 'qa-withdraw',
    draft: {
      purpose: 'Synthetic withdrawal flow',
      receipts: [
        {
          occurredOn: singaporeToday(),
          merchant: 'Synthetic vendor',
          receiptNumber: 'WD-QA-001',
          originalCurrency: 'SGD',
          originalCents: 1267,
          entryMode: 'manual',
          confirmedFields: true,
          attachmentIds: [],
        },
      ],
    },
    operationKey: randomUUID(),
  }
);
let attachmentId: string | null = null;
let pendingUploadId: string | null = null;
if (withAttachment || withPending) {
  const form = new FormData();
  form.set('companyId', company.id);
  form.set('requestId', draft.id);
  form.set('clientUploadId', randomUUID());
  form.set(
    'file',
    new File(['%PDF-1.7\nSynthetic retained receipt\n%%EOF'], 'receipt.pdf', {
      type: 'application/pdf',
    })
  );
  const uploaded = await uploadClaimReceipt(worker, form);
  if (withPending) pendingUploadId = uploaded.uploadToken;
  else {
    const added: any = await claims.addAttachment(
      { companyId: company.id, userId: 'withdraw-worker' },
      {
        id: draft.id,
        version: draft.version,
        uploadToken: uploaded.uploadToken,
        operationKey: randomUUID(),
      }
    );
    const detail: any = await claims.detail(
      { companyId: company.id, userId: 'withdraw-worker' },
      draft.id
    );
    detail.draft.receipts[0].attachmentIds.push(added.attachmentId);
    await claims.edit(
      { companyId: company.id, userId: 'withdraw-worker' },
      {
        id: draft.id,
        version: added.version,
        draft: detail.draft,
        operationKey: randomUUID(),
      }
    );
    attachmentId = added.attachmentId;
  }
}
await writeFile(
  resolve(directory, 'private-fixture.json'),
  JSON.stringify(
    {
      environment,
      companyId: company.id,
      personId: person.id,
      claimId: draft.id,
      attachmentId,
      pendingUploadId,
      companyCode: 'WITHDRAWQA',
      employeeNumber: 'WK-3101',
      password,
    },
    null,
    2
  )
);
console.log('Synthetic withdrawal fixture prepared.');
process.exit(0);
