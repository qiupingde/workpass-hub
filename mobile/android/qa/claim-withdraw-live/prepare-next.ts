import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Only advance the explicitly isolated attachment fixture, never production.
const name = process.env.QA_FIXTURE_NAME ?? 'claim-withdraw-attachment-v3-live';
if (
  name !== 'claim-withdraw-attachment-v3-live' &&
  !/^claim-withdraw-ui-\d{8}(?:-[a-z0-9]{1,12})?$/.test(name)
)
  throw Error('Invalid isolated fixture name');
const folder = resolve('work/business-journey-20261029', name);
const path = resolve(folder, 'private-fixture.json');
const fixture = JSON.parse(await readFile(path, 'utf8'));
if (
  !fixture.environment.DATABASE_URL.endsWith(`/${name}/synthetic.db`) ||
  fixture.environment.NODE_ENV !== 'test'
)
  throw Error('Wrong fixture');
Object.assign(process.env, fixture.environment);
const { getContext, singaporeToday } =
  await import('../../../../src/modules/hr/core');
const { ClaimService } =
  await import('../../../../src/modules/hr/claims/service');
const { claimAuthority } =
  await import('../../../../src/modules/hr/claims/authority');
const { uploadClaimReceipt } =
  await import('../../../../src/server/hr/claim-receipts');
const ctx = await getContext('withdraw-worker', fixture.companyId);
const actor = { companyId: fixture.companyId, userId: 'withdraw-worker' };
const service = new ClaimService(claimAuthority(ctx));
const previous: any = await service.detail(actor, fixture.claimId);
if (previous.status !== 'withdrawn')
  throw Error('Prior fixture must already be withdrawn');
const draft: any = await service.create(actor, {
  personId: fixture.personId,
  category: 'qa-withdraw',
  draft: {
    purpose: 'Synthetic withdrawal repeat',
    receipts: [
      {
        occurredOn: singaporeToday(),
        merchant: 'Synthetic vendor',
        receiptNumber: randomUUID(),
        originalCurrency: 'SGD',
        originalCents: 1267,
        entryMode: 'manual',
        confirmedFields: true,
        attachmentIds: [],
      },
    ],
  },
  operationKey: randomUUID(),
});
const form = new FormData();
form.set('companyId', fixture.companyId);
form.set('requestId', draft.id);
form.set('clientUploadId', randomUUID());
form.set(
  'file',
  new File(['%PDF-1.7\nSynthetic retained receipt\n%%EOF'], 'receipt.pdf', {
    type: 'application/pdf',
  })
);
const uploaded = await uploadClaimReceipt(ctx, form);
const added: any = await service.addAttachment(actor, {
  id: draft.id,
  version: draft.version,
  uploadToken: uploaded.uploadToken,
  operationKey: randomUUID(),
});
const detail: any = await service.detail(actor, draft.id);
detail.draft.receipts[0].attachmentIds.push(added.attachmentId);
await service.edit(actor, {
  id: draft.id,
  version: added.version,
  draft: detail.draft,
  operationKey: randomUUID(),
});
fixture.completedClaimIds = [
  ...(fixture.completedClaimIds ?? []),
  fixture.claimId,
];
fixture.claimId = draft.id;
fixture.attachmentId = added.attachmentId;
await writeFile(path, JSON.stringify(fixture, null, 2));
console.log('Next synthetic attachment draft prepared.');
process.exit(0);
