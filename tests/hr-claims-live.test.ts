import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const root = process.cwd();
const dir = await mkdtemp(join(tmpdir(), 'workpass-claims-live-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-claims-secret',
  CONFIG_ENCRYPTION_KEY: 'isolated-claims-encryption-secret-32',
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
const useD1 = process.env.HR_CLAIMS_D1 === '1';
const dispose = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { createCompany, getContext, coreCommand, singaporeToday } =
  await import('../src/modules/hr/core');
const { ClaimService } = await import('../src/modules/hr/claims/service');
const { claimAuthority } = await import('../src/modules/hr/claims/authority');
const { uploadClaimReceipt, downloadClaimReceipt, unlinkedClaimUploads } =
  await import('../src/server/hr/claim-receipts');
const { filePath } = await import('../src/server/hr/private-files');
for (const id of ['owner', 'worker', 'other', 'foreign', 'finance'])
  await db()
    .insert(user)
    .values({ id, name: id, email: `${id}@claim.example` });
const company = await createCompany('owner', { name: 'Synthetic Company' }),
  foreignCompany = await createCompany('foreign', { name: 'Other Company' });
const admin = await getContext('owner', company.id),
  foreign = await getContext('foreign', foreignCompany.id);
const { savePayrollClaimSetting } =
  await import('../src/modules/hr/payroll-settlement/claim-tenant-setting');
await savePayrollClaimSetting(admin, {
  enabled: true,
  version: 0,
  reason: 'Synthetic test setup',
  idempotencyKey: randomUUID(),
});
const person = await coreCommand(admin, 'person.save', {
  fullName: 'Worker',
  status: 'active',
});
await coreCommand(admin, 'employment.save', {
  personId: person.id,
  employerName: 'Synthetic',
  jobTitle: 'Worker',
  startOn: '2020-01-01',
  status: 'active',
});
await coreCommand(admin, 'member.save', {
  email: 'worker@claim.example',
  role: 'employee',
  personId: person.id,
});
const otherPerson = await coreCommand(admin, 'person.save', {
  fullName: 'Other',
  status: 'active',
});
await coreCommand(admin, 'member.save', {
  email: 'other@claim.example',
  role: 'employee',
  personId: otherPerson.id,
});
await coreCommand(admin, 'member.save', {
  email: 'finance@claim.example',
  role: 'finance',
});
const worker = await getContext('worker', company.id),
  other = await getContext('other', company.id);
const wa = { companyId: company.id, userId: 'worker' },
  aa = { companyId: company.id, userId: 'owner' };
const ws = new ClaimService(claimAuthority(worker)),
  as = new ClaimService(claimAuthority(admin));
process.chdir(dir);
after(async () => {
  process.chdir(root);
  await dispose?.();
  await cleanupHrTest(dir, useD1 ? undefined : db());
});
const op = () => randomUUID();
// Several independently selectable attachment tests use the same policy.
// Keep the baseline outside the first test so filtering does not skip setup.
await as.publishPolicy(aa, {
  category: 'travel',
  expectedVersion: 0,
  definition: {
    name: 'Travel',
    currency: 'SGD',
    perClaim: { mode: 'limited', cents: 5000 },
    monthly: { mode: 'limited', cents: 10000 },
    yearly: { mode: 'unlimited' },
    prorate: false,
    receiptRequired: true,
    mode: 'receipt',
  },
  nameTranslations: { zh: '交通' },
  operationKey: op(),
});
let approvedClaim: { id: string; version: number };
test('policy, encrypted receipt, tenant access, quota and independent approval', async () => {
  const config = await ws.configuration(wa, { locale: 'zh' });
  assert.equal(config.categories.length, 1);
  assert.equal(config.categories[0].display.nameResolution.text, '交通');
  const draft = {
    purpose: 'Travel to site',
    receipts: [
      {
        occurredOn: singaporeToday(),
        merchant: 'Synthetic',
        receiptNumber: '001',
        originalCurrency: 'SGD',
        originalCents: 2000,
        entryMode: 'manual',
        confirmedFields: true,
        attachmentIds: [] as string[],
      },
    ],
  };
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'travel',
    draft,
    operationKey: op(),
  });
  await assert.rejects(
    ws.submit(wa, {
      id: created.id,
      version: created.version,
      operationKey: op(),
    })
  );
  const data = new FormData(),
    uploadId = op(),
    document = '%PDF-1.7\nSynthetic receipt\n%%EOF';
  data.set('companyId', company.id);
  data.set('requestId', created.id);
  data.set('clientUploadId', uploadId);
  data.set(
    'file',
    new File([document], 'receipt.pdf', { type: 'application/pdf' })
  );
  await assert.rejects(uploadClaimReceipt(other, data));
  await assert.rejects(uploadClaimReceipt(foreign, data));
  const received = await uploadClaimReceipt(worker, data);
  assert.deepEqual(await uploadClaimReceipt(worker, data), received);
  const pending = await unlinkedClaimUploads(worker, created.id);
  assert.equal(pending.items.length, 1);
  assert.equal(pending.items[0].uploadToken, received.uploadToken);
  assert.deepEqual(Object.keys(pending.items[0]).sort(), [
    'bytes',
    'createdAt',
    'mimeType',
    'uploadToken',
  ]);
  await assert.rejects(unlinkedClaimUploads(other, created.id));
  await assert.rejects(unlinkedClaimUploads(foreign, created.id));
  const bad = new FormData();
  for (const [k, v] of data) bad.set(k, v);
  bad.set(
    'file',
    new File(['%PDF-1.7\nchanged'], 'other.pdf', { type: 'application/pdf' })
  );
  await assert.rejects(uploadClaimReceipt(worker, bad));
  const added: any = await ws.addAttachment(wa, {
    id: created.id,
    version: created.version,
    uploadToken: received.uploadToken,
    operationKey: op(),
  });
  assert.deepEqual((await unlinkedClaimUploads(worker, created.id)).items, []);
  const detail: any = await ws.detail(wa, created.id);
  const attachment = detail.attachments[0];
  const raw = await db()
    .select()
    .from((await import('../src/config/db/hr-claim-schema')).claimUpload);
  assert.ok(
    !(await readFile(filePath(raw[0].storageKey))).includes(
      Buffer.from(document)
    )
  );
  assert.equal(
    await (
      await downloadClaimReceipt(worker, created.id, attachment.id)
    ).text(),
    document
  );
  await assert.rejects(downloadClaimReceipt(other, created.id, attachment.id));
  await assert.rejects(
    downloadClaimReceipt(foreign, created.id, attachment.id)
  );
  draft.receipts[0].attachmentIds.push(attachment.id);
  const edited: any = await ws.edit(wa, {
    id: created.id,
    version: added.version,
    draft,
    operationKey: op(),
  });
  const submitted: any = await ws.submit(wa, {
    id: created.id,
    version: edited.version,
    operationKey: op(),
  });
  await assert.rejects(unlinkedClaimUploads(worker, created.id));
  const financeContext = await getContext('finance', company.id);
  const financeActor = { companyId: company.id, userId: 'finance' };
  const financeService = new ClaimService(claimAuthority(financeContext));
  const financeConfig = await financeService.configuration(financeActor, {});
  assert.equal(financeConfig.capabilities.readPending, true);
  assert.equal(financeConfig.capabilities.review, false);
  const { ClaimError: ConfigClaimError } =
    await import('../src/modules/hr/claims/types');
  const restrictedBase = claimAuthority(financeContext);
  const restrictedAuthority = {
    ...restrictedBase,
    async authorize(actor: any, permission: any, subject?: string) {
      if (permission === 'claim.submit')
        throw new ConfigClaimError('PERMISSION_DENIED', 403);
      const value = await restrictedBase.authorize(actor, permission, subject);
      return { ...value, personId: person.id };
    },
  };
  const restrictedConfig = await new ClaimService(
    restrictedAuthority
  ).configuration(financeActor, {});
  assert.equal(restrictedConfig.capabilities.readOwn, false);
  assert.equal(restrictedConfig.capabilities.pay, true);

  assert.ok(
    (await financeService.list(financeActor, { view: 'review' })).some(
      (row: any) => row.id === created.id
    )
  );
  // More than the legacy 30-row cap, with equal timestamps to exercise the ID tie-breaker.
  const { claimRequest } = await import('../src/config/db/hr-claim-schema');
  const { eq, inArray } = await import('drizzle-orm');
  const [template] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, created.id));
  // A finance member can lose self access after creating a claim, yet retain
  // finance.read. Its own record and receipt must remain readable without
  // restoring any owner mutation or self-approval capability.
  try {
    await db()
      .update(claimRequest)
      .set({
        applicantUserId: 'finance',
        createdBy: 'finance',
        status: 'draft',
      })
      .where(eq(claimRequest.id, created.id));
    const readOnly = await financeService.detail(financeActor, created.id);
    assert.equal(readOnly.id, created.id);
    assert.equal(readOnly.capabilities.edit, false);
    assert.equal(readOnly.capabilities.submit, false);
    assert.equal(readOnly.capabilities.review, false);
    assert.equal(readOnly.capabilities.refreshPolicy, false);
    assert.equal(
      (
        await financeService.attachmentForDownload(
          financeActor,
          created.id,
          attachment.id
        )
      ).sha256,
      raw[0].sha256
    );
    await assert.rejects(
      financeService.edit(financeActor, {
        id: created.id,
        version: template!.version,
        draft,
        operationKey: op(),
      }),
      (error: any) => error.status === 403
    );
    const denyRead = {
      ...restrictedAuthority,
      async authorize(actor: any, permission: any, subject?: string) {
        if (permission === 'claim.read')
          throw new ConfigClaimError('PERMISSION_DENIED', 403);
        return restrictedAuthority.authorize(actor, permission, subject);
      },
    };
    await assert.rejects(
      new ClaimService(denyRead).detail(financeActor, created.id),
      (error: any) => error.status === 403
    );
    await assert.rejects(
      new ClaimService(denyRead).attachmentForDownload(
        financeActor,
        created.id,
        attachment.id
      ),
      (error: any) => error.status === 403
    );
    await db()
      .update(claimRequest)
      .set({ status: 'submitted' })
      .where(eq(claimRequest.id, created.id));
    const submittedReadOnly = await financeService.detail(
      financeActor,
      created.id
    );
    assert.equal(submittedReadOnly.capabilities.withdraw, false);
    assert.equal(submittedReadOnly.capabilities.review, false);
    await db()
      .update(claimRequest)
      .set({ applicantUserId: template!.applicantUserId })
      .where(eq(claimRequest.id, created.id));
    const formerProxyReadOnly = await financeService.detail(
      financeActor,
      created.id
    );
    assert.equal(formerProxyReadOnly.capabilities.withdraw, false);
    assert.equal(formerProxyReadOnly.capabilities.review, false);
    assert.equal(
      (
        await financeService.attachmentForDownload(
          financeActor,
          created.id,
          attachment.id
        )
      ).sha256,
      raw[0].sha256
    );
  } finally {
    await db()
      .update(claimRequest)
      .set({
        applicantUserId: template!.applicantUserId,
        createdBy: template!.createdBy,
        status: template!.status,
      })
      .where(eq(claimRequest.id, created.id));
  }
  const madeIds = Array.from({ length: 41 }, () => op());
  const noiseId = op();
  const newerIds = Array.from({ length: 35 }, () => op());
  const outsideId = op();
  const ownStatusId = op();
  const financeIds = Array.from({ length: 43 }, () => op());
  for (let i = 0; i < madeIds.length; i += 4)
    await db()
      .insert(claimRequest)
      .values(
        madeIds
          .slice(i, i + 4)
          .map((id) => ({ ...template!, id, createdAt: template!.createdAt }))
      );
  await db()
    .insert(claimRequest)
    .values({ ...template!, id: noiseId, personId: otherPerson.id });
  for (let i = 0; i < newerIds.length; i += 4)
    await db()
      .insert(claimRequest)
      .values(
        newerIds.slice(i, i + 4).map((id) => ({
          ...template!,
          id,
          personId: otherPerson.id,
          createdAt: template!.createdAt + 1000,
        }))
      );

  await db()
    .insert(claimRequest)
    .values({
      ...template!,
      id: outsideId,
      bucketMonth: template!.bucketMonth === '2026-01' ? '2026-02' : '2026-01',
    });
  await db()
    .insert(claimRequest)
    .values({ ...template!, id: ownStatusId, status: 'rejected' });
  for (let i = 0; i < financeIds.length; i += 4)
    await db()
      .insert(claimRequest)
      .values(
        financeIds.slice(i, i + 4).map((id, index) => {
          const status = ['approved', 'partially_paid', 'paid'][
            (i + index) % 3
          ]!;
          return {
            ...template!,
            id,
            applicantUserId: 'other',
            personId: otherPerson.id,
            status,
            paidCents:
              status === 'paid'
                ? template!.amountCents
                : status === 'partially_paid'
                  ? 1
                  : 0,
            allocatedCents: 0,
          };
        })
      );

  try {
    const focus = {
      personId: person.id,
      startMonth: template!.bucketMonth,
      endMonth: template!.bucketMonth,
    };
    const all = [] as string[];
    let cursor: { createdAt: number; id: string } | undefined;
    do {
      const page = await financeService.payrollPending(financeActor, {
        ...focus,
        ...(cursor ? { cursor } : {}),
      });
      all.push(...page.items.map((row: any) => row.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    assert.equal(all.length, 42);
    assert.equal(new Set(all).size, 42);
    assert.ok(all.includes(created.id));
    assert.ok(!all.includes(noiseId));
    assert.ok(!all.includes(outsideId));

    assert.equal(financeConfig.capabilities.financePagination, true);
    const [financeBefore] = await db()
      .select()
      .from(claimRequest)
      .where(eq(claimRequest.id, financeIds[0]));
    const { hrPayment } = await import('../src/config/db/hr-operations-schema');
    const paymentsBefore = await db()
      .select()
      .from(hrPayment)
      .where(eq(hrPayment.companyId, company.id));
    const financialIds: string[] = [];
    let financeCursor: { createdAt: number; id: string } | undefined;
    do {
      const page = await financeService.financePage(
        financeActor,
        financeCursor ? { cursor: financeCursor } : {}
      );
      assert.equal(page.companyId, company.id);
      assert.ok(
        page.items.every((row: any) =>
          ['approved', 'partially_paid', 'paid'].includes(row.status)
        )
      );
      financialIds.push(...page.items.map((row: any) => row.id));
      financeCursor = page.nextCursor ?? undefined;
    } while (financeCursor);
    assert.equal(financialIds.length, 43);
    assert.equal(new Set(financialIds).size, 43);
    assert.ok(financeIds.every((id) => financialIds.includes(id)));
    assert.ok(!financialIds.includes(created.id));
    const legacyFinance = await financeService.list(financeActor, {
      view: 'finance',
    });
    assert.equal(legacyFinance.length, 30);
    assert.ok(legacyFinance.every((row: any) => financeIds.includes(row.id)));
    const [financeAfter] = await db()
      .select()
      .from(claimRequest)
      .where(eq(claimRequest.id, financeIds[0]));
    assert.deepEqual(financeAfter, financeBefore);
    assert.deepEqual(
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.companyId, company.id)),
      paymentsBefore
    );
    await assert.rejects(
      ws.financePage(wa, {}),
      (error: any) => error.status === 403
    );
    await assert.rejects(
      as.financePage(aa, {}),
      (error: any) => error.status === 403
    );
    const { hrMembership: financeMembership } =
      await import('../src/config/db/hr-core-schema');
    const financeAuthority = claimAuthority(financeContext);
    const { ClaimError } = await import('../src/modules/hr/claims/types');
    for (const denied of ['claim.pay', 'claim.read'] as const) {
      const authority = {
        ...financeAuthority,
        async authorize(actor: any, permission: any, subject?: string) {
          if (permission === denied)
            throw new ClaimError('PERMISSION_DENIED', 403);
          return financeAuthority.authorize(actor, permission, subject);
        },
      };
      await assert.rejects(
        new ClaimService(authority).financePage(financeActor, {}),
        (error: any) => error.status === 403
      );
      await assert.rejects(
        new ClaimService(authority).list(financeActor, { view: 'finance' }),
        (error: any) => error.status === 403
      );
    }
    let financeRevoked = false;
    const revokedFinanceAuthority = {
      ...financeAuthority,
      async authorize(actor: any, permission: any, subject?: string) {
        const access = await financeAuthority.authorize(
          actor,
          permission,
          subject
        );
        if (permission === 'claim.read' && !financeRevoked) {
          financeRevoked = true;
          await db()
            .update(financeMembership)
            .set({ active: false })
            .where(eq(financeMembership.id, financeContext.membershipId));
        }
        return access;
      },
    };
    try {
      const { AtomicGuardError } = await import('../src/core/db/atomic');
      await assert.rejects(
        new ClaimService(revokedFinanceAuthority).financePage(financeActor, {}),
        (error: unknown) => error instanceof AtomicGuardError
      );
      assert.equal(financeRevoked, true);
    } finally {
      await db()
        .update(financeMembership)
        .set({ active: true })
        .where(eq(financeMembership.id, financeContext.membershipId));
    }
    financeRevoked = false;
    try {
      const { AtomicGuardError } = await import('../src/core/db/atomic');
      await assert.rejects(
        new ClaimService(revokedFinanceAuthority).list(financeActor, {
          view: 'finance',
        }),
        (error: unknown) =>
          error instanceof AtomicGuardError ||
          (error instanceof Error && 'status' in error && error.status === 403)
      );
      assert.equal(financeRevoked, true);
    } finally {
      await db()
        .update(financeMembership)
        .set({ active: true })
        .where(eq(financeMembership.id, financeContext.membershipId));
    }
    const ownConfig = await ws.configuration(wa, {});
    assert.equal(ownConfig.capabilities.ownPagination, true);
    assert.equal(ownConfig.capabilities.readOwn, true);
    let ownCursor: { createdAt: number; id: string } | undefined;
    const ownIds: string[] = [];
    do {
      const ownPage = await ws.ownPage(
        wa,
        ownCursor ? { cursor: ownCursor } : {}
      );
      assert.equal(ownPage.companyId, company.id);
      assert.equal(ownPage.personId, person.id);
      assert.ok(
        ownPage.items.every(
          (row: any) =>
            row.personId === person.id && row.applicantUserId === 'worker'
        )
      );
      ownIds.push(...ownPage.items.map((row: any) => row.id));
      ownCursor = ownPage.nextCursor ?? undefined;
    } while (ownCursor);
    assert.equal(ownIds.length, 44);
    assert.equal(new Set(ownIds).size, 44);
    assert.ok(ownIds.includes(ownStatusId));
    assert.ok(
      !ownIds.includes(noiseId) && newerIds.every((id) => !ownIds.includes(id))
    );
    const otherSvc = new ClaimService(claimAuthority(other));
    assert.ok(
      !(
        await otherSvc.ownPage({ companyId: company.id, userId: 'other' }, {})
      ).items.some((row: any) => ownIds.includes(row.id))
    );
    await assert.rejects(
      financeService.ownPage(financeActor, {}),
      (error: any) => error.status === 403
    );
    const unboundPerson = await coreCommand(admin, 'person.save', {
      fullName: 'Synthetic rebound employee',
      status: 'active',
    });
    const workerAuthority = claimAuthority(worker);
    const { hrMembership } = await import('../src/config/db/hr-core-schema');
    let rebound = false;
    const rebindAuthority = {
      ...workerAuthority,
      async authorize(actor: any, permission: any, subject?: string) {
        const result = await workerAuthority.authorize(
          actor,
          permission,
          subject
        );
        if (subject && !rebound) {
          rebound = true;
          await db()
            .update(hrMembership)
            .set({ personId: unboundPerson.id })
            .where(eq(hrMembership.id, worker.membershipId));
        }
        return result;
      },
    };
    try {
      const { AtomicGuardError } = await import('../src/core/db/atomic');
      await assert.rejects(
        new ClaimService(rebindAuthority).ownPage(wa, {}),
        (error: unknown) => error instanceof AtomicGuardError
      );
      assert.equal(rebound, true);
    } finally {
      await db()
        .update(hrMembership)
        .set({ personId: person.id })
        .where(eq(hrMembership.id, worker.membershipId));
    }
    await assert.rejects(
      ws.payrollPending(wa, focus),
      (error: any) => error.status === 403
    );
    const supervisorId = op();
    const supervisorEmail = `${supervisorId}@claim.example`;
    await db().insert(user).values({
      id: supervisorId,
      name: 'Synthetic supervisor',
      email: supervisorEmail,
    });
    await coreCommand(admin, 'member.save', {
      email: supervisorEmail,
      role: 'foreman',
    });
    const site = await coreCommand(admin, 'site.save', {
      name: 'Synthetic assignment site',
    });
    const assignment = await coreCommand(admin, 'assignment.save', {
      personId: person.id,
      siteId: site.id,
      foremanUserId: supervisorId,
      startOn: singaporeToday(),
    });
    const supervisorCtx = await getContext(supervisorId, company.id);
    const supervisorAuthority = claimAuthority(supervisorCtx);
    const supervisor = new ClaimService(supervisorAuthority);
    const supervisorActor = { companyId: company.id, userId: supervisorId };
    assert.equal(
      (await supervisor.payrollPending(supervisorActor, focus)).items.length,
      20
    );
    await assert.rejects(
      supervisor.payrollPending(supervisorActor, {
        ...focus,
        personId: otherPerson.id,
      }),
      (error: any) => error.status === 403
    );
    assert.equal(
      (await supervisor.list(supervisorActor, { view: 'review' })).length,
      0
    );
    let pageCursor: { createdAt: number; id: string } | undefined;
    const scopedIds: string[] = [];
    do {
      const page = await supervisor.pendingPage(
        supervisorActor,
        pageCursor ? { cursor: pageCursor } : {}
      );
      scopedIds.push(...page.items.map((row: any) => row.id));
      pageCursor = page.nextCursor ?? undefined;
    } while (pageCursor);
    assert.equal(scopedIds.length, 43);
    assert.equal(new Set(scopedIds).size, 43);
    assert.ok(scopedIds.includes(created.id) && scopedIds.includes(outsideId));
    assert.ok(newerIds.every((id) => !scopedIds.includes(id)));
    await assert.rejects(
      ws.pendingPage(wa, {}),
      (error: any) => error.status === 403
    );
    const { hrAssignment } = await import('../src/config/db/hr-core-schema');
    let revoked = false;
    const racedAuthority = {
      ...supervisorAuthority,
      async authorize(actor: any, permission: any, subject?: string) {
        const access = await supervisorAuthority.authorize(
          actor,
          permission,
          subject
        );
        if (subject && !revoked) {
          revoked = true;
          await db()
            .update(hrAssignment)
            .set({ endOn: '2000-01-01' })
            .where(eq(hrAssignment.id, assignment.id));
        }
        return access;
      },
    };
    await assert.rejects(
      new ClaimService(racedAuthority).pendingPage(supervisorActor, {})
    );
    assert.equal(revoked, true);
    await db()
      .update(hrAssignment)
      .set({ endOn: null })
      .where(eq(hrAssignment.id, assignment.id));

    await assert.rejects(
      financeService.payrollPending(financeActor, {
        ...focus,
        endMonth: '9999-12',
      })
    );
    const foreignSvc = new ClaimService(claimAuthority(foreign));
    const foreignPage = await foreignSvc.payrollPending(
      { companyId: foreignCompany.id, userId: 'foreign' },
      focus
    );
    assert.equal(foreignPage.items.length, 0);
    const { session } = await import('../src/config/db/schema');
    const { getAuth } = await import('../src/core/auth');
    const { createHmac } = await import('node:crypto');
    const { GET } = await import('../src/routes/api/hr/claims');
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    const cookieFor = async (userId: string) => {
      const token = op();
      await db()
        .insert(session)
        .values({
          id: token,
          token,
          userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
      return `${cookieName}=${encodeURIComponent(token + '.' + createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64'))}`;
    };
    const financeCookie = await cookieFor('finance');
    const workerCookie = await cookieFor('worker');
    const supervisorCookie = await cookieFor(supervisorId);
    const params = new URLSearchParams({
      companyId: company.id,
      view: 'payroll-pending',
      ...focus,
    });
    const call = (params: URLSearchParams, cookie?: string) =>
      GET({
        request: new Request(`http://localhost:3000/api/hr/claims?${params}`, {
          headers: cookie ? { cookie } : {},
        }),
      });
    assert.equal((await call(params)).status, 401);
    assert.equal((await call(params, workerCookie)).status, 403);
    const httpFirst = await call(params, financeCookie);
    assert.equal(httpFirst.status, 200);
    assert.match(httpFirst.headers.get('cache-control') || '', /no-store/);
    const body = (await httpFirst.json()).data;
    assert.equal(body.items.length, 20);
    assert.ok(body.nextCursor);
    const second = new URLSearchParams(params);
    second.set('cursorAt', String(body.nextCursor.createdAt));
    second.set('cursorId', body.nextCursor.id);
    const httpSecond = await call(second, financeCookie);
    assert.equal(httpSecond.status, 200);
    assert.equal((await httpSecond.json()).data.items.length, 20);
    const badCursor = new URLSearchParams(params);
    badCursor.set('cursorAt', '1');
    assert.equal((await call(badCursor, financeCookie)).status, 400);
    const financeParams = new URLSearchParams({
      companyId: company.id,
      view: 'finance-page',
    });
    assert.equal((await call(financeParams)).status, 401);
    assert.equal((await call(financeParams, workerCookie)).status, 403);
    const financeResponse = await call(financeParams, financeCookie);
    assert.equal(financeResponse.status, 200);
    assert.match(
      financeResponse.headers.get('cache-control') || '',
      /no-store/
    );
    const financeBody = (await financeResponse.json()).data;
    assert.equal(financeBody.companyId, company.id);
    assert.equal(financeBody.items.length, 20);
    assert.ok(financeBody.nextCursor);
    const financeNext = new URLSearchParams(financeParams);
    financeNext.set('cursorAt', String(financeBody.nextCursor.createdAt));
    financeNext.set('cursorId', financeBody.nextCursor.id);
    const financeNextResponse = await call(financeNext, financeCookie);
    assert.equal(financeNextResponse.status, 200);
    assert.ok(
      (await financeNextResponse.json()).data.items.every(
        (row: any) =>
          !financeBody.items.some((first: any) => first.id === row.id)
      )
    );
    const badFinanceCursor = new URLSearchParams(financeParams);
    badFinanceCursor.set('cursorAt', '5');
    assert.equal((await call(badFinanceCursor, financeCookie)).status, 400);
    const financeWrongTenant = new URLSearchParams(financeParams);
    financeWrongTenant.set('companyId', foreignCompany.id);
    assert.equal((await call(financeWrongTenant, financeCookie)).status, 403);
    const ownParams = new URLSearchParams({
      companyId: company.id,
      view: 'own-page',
    });
    assert.equal((await call(ownParams)).status, 401);
    assert.equal((await call(ownParams, financeCookie)).status, 403);
    const ownResponse = await call(ownParams, workerCookie);
    assert.equal(ownResponse.status, 200);
    const ownBody = (await ownResponse.json()).data;
    assert.equal(ownBody.personId, person.id);
    assert.equal(ownBody.items.length, 20);
    assert.ok(ownBody.nextCursor);
    const ownNext = new URLSearchParams(ownParams);
    ownNext.set('cursorAt', String(ownBody.nextCursor.createdAt));
    ownNext.set('cursorId', ownBody.nextCursor.id);
    const ownNextResponse = await call(ownNext, workerCookie);
    assert.equal(ownNextResponse.status, 200);
    assert.ok(
      (await ownNextResponse.json()).data.items.every(
        (row: any) => row.personId === person.id
      )
    );
    const ownWrongTenant = new URLSearchParams(ownParams);
    ownWrongTenant.set('companyId', foreignCompany.id);
    assert.equal((await call(ownWrongTenant, workerCookie)).status, 403);
    const generalParams = new URLSearchParams({
      companyId: company.id,
      view: 'pending-page',
    });
    assert.equal((await call(generalParams)).status, 401);
    assert.equal((await call(generalParams, workerCookie)).status, 403);
    const generalResponse = await call(generalParams, financeCookie);
    assert.equal(generalResponse.status, 200);
    const generalBody = (await generalResponse.json()).data;
    assert.equal(generalBody.items.length, 20);
    assert.equal(generalBody.companyId, company.id);
    assert.ok(generalBody.nextCursor);
    const supervisorResponse = await call(generalParams, supervisorCookie);
    assert.equal(supervisorResponse.status, 200);
    const supervisorBody = (await supervisorResponse.json()).data;
    assert.equal(supervisorBody.items.length, 20);
    assert.ok(
      supervisorBody.items.every((row: any) => row.personId === person.id)
    );
    assert.ok(supervisorBody.nextCursor);
    const supervisorNext = new URLSearchParams(generalParams);
    supervisorNext.set('cursorAt', String(supervisorBody.nextCursor.createdAt));
    supervisorNext.set('cursorId', supervisorBody.nextCursor.id);
    const nextResponse = await call(supervisorNext, supervisorCookie);
    assert.equal(nextResponse.status, 200);
    assert.ok(
      (await nextResponse.json()).data.items.every(
        (row: any) => row.personId === person.id
      )
    );
    const malformedGeneral = new URLSearchParams(generalParams);
    malformedGeneral.set('cursorId', 'missing-time');
    assert.equal((await call(malformedGeneral, financeCookie)).status, 400);
    const wrongTenant = new URLSearchParams(params);
    wrongTenant.set('companyId', foreignCompany.id);
    assert.equal((await call(wrongTenant, financeCookie)).status, 403);

    // One full page of different assigned people exercises the per-person guard budget.
    const diverseIds: string[] = [];
    const diversePeople: string[] = [];
    const diverseAssignments: string[] = [];
    try {
      for (let i = 0; i < 21; i++) {
        const employee = await coreCommand(admin, 'person.save', {
          fullName: `Synthetic page worker ${i}`,
          status: 'active',
        });
        const diverseAssignment = await coreCommand(admin, 'assignment.save', {
          personId: employee.id,
          siteId: site.id,
          foremanUserId: supervisorId,
          startOn: singaporeToday(),
        });
        diversePeople.push(employee.id);
        diverseAssignments.push(diverseAssignment.id);
        const id = op();
        diverseIds.push(id);
        await db()
          .insert(claimRequest)
          .values({
            ...template!,
            id,
            personId: employee.id,
            createdAt: template!.createdAt + 5000 + i,
          });
      }
      const mixed = await supervisor.pendingPage(supervisorActor, {});
      assert.equal(mixed.items.length, 20);
      assert.equal(
        new Set(mixed.items.map((row: any) => row.personId)).size,
        20
      );
      assert.ok(mixed.nextCursor);
      let lookaheadRevoked = false;
      const lookaheadAuthority = {
        ...supervisorAuthority,
        async authorize(actor: any, permission: any, subject?: string) {
          const access = await supervisorAuthority.authorize(
            actor,
            permission,
            subject
          );
          if (subject === diversePeople[0] && !lookaheadRevoked) {
            lookaheadRevoked = true;
            await db()
              .update(hrAssignment)
              .set({ endOn: '2000-01-01' })
              .where(eq(hrAssignment.id, diverseAssignments[0]));
          }
          return access;
        },
      };
      const { AtomicGuardError } = await import('../src/core/db/atomic');
      await assert.rejects(
        new ClaimService(lookaheadAuthority).pendingPage(supervisorActor, {}),
        (error: unknown) => error instanceof AtomicGuardError
      );
      assert.equal(lookaheadRevoked, true);
    } finally {
      if (diverseIds.length)
        await db()
          .delete(claimRequest)
          .where(inArray(claimRequest.id, diverseIds));
    }
  } finally {
    const cleanupIds = [
      ...madeIds,
      ...newerIds,
      noiseId,
      outsideId,
      ownStatusId,
      ...financeIds,
    ];
    for (let i = 0; i < cleanupIds.length; i += 40)
      await db()
        .delete(claimRequest)
        .where(inArray(claimRequest.id, cleanupIds.slice(i, i + 40)));
  }
  const financeDetail = await financeService.detail(financeActor, created.id);
  assert.equal(financeDetail.capabilities.review, false);
  await assert.rejects(
    financeService.decide(financeActor, {
      id: created.id,
      version: submitted.version,
      decision: 'approve',
      reason: 'Not permitted',
      operationKey: op(),
    }),
    (error: any) => error.status === 403
  );
  assert.equal((await as.detail(aa, created.id)).status, 'submitted');
  const employeeConfig = await ws.configuration(wa, {});
  assert.equal(employeeConfig.capabilities.readPending, false);
  await assert.rejects(ws.list(wa, { view: 'review' }));
  const foreignService = new ClaimService(claimAuthority(foreign));
  assert.ok(
    !(
      await foreignService.list(
        { companyId: foreignCompany.id, userId: 'foreign' },
        { view: 'review' }
      )
    ).some((row: any) => row.id === created.id)
  );
  await assert.rejects(
    foreignService.detail(
      { companyId: foreignCompany.id, userId: 'foreign' },
      created.id
    )
  );
  const inbox = await as.list(aa, { view: 'review' });
  assert.equal(
    inbox.find((r: any) => r.id === created.id)?.personName,
    'Worker'
  );
  await assert.rejects(
    ws.decide(wa, {
      id: created.id,
      version: submitted.version,
      decision: 'approve',
      reason: 'approved',
      operationKey: op(),
    })
  );
  const approved: any = await as.decide(aa, {
    id: created.id,
    version: submitted.version,
    decision: 'approve',
    reason: 'approved',
    operationKey: op(),
  });
  assert.equal((await as.detail(aa, created.id)).status, 'approved');
  assert.equal(approved.version, submitted.version + 1);
  approvedClaim = { id: created.id, version: approved.version };
});

test('removed attachments never reappear as recoverable uploads', async () => {
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'travel',
    operationKey: op(),
    draft: {
      purpose: 'Synthetic recovery',
      receipts: [
        {
          occurredOn: singaporeToday(),
          merchant: 'Recovery',
          receiptNumber: 'recovery-unique',
          originalCurrency: 'SGD',
          originalCents: 100,
          entryMode: 'manual',
          confirmedFields: true,
          attachmentIds: [],
        },
      ],
    },
  });
  const data = new FormData();
  data.set('companyId', company.id);
  data.set('requestId', created.id);
  data.set('clientUploadId', op());
  data.set(
    'file',
    new File(['%PDF-1.7\nRecovery fixture\n%%EOF'], 'recovery.pdf', {
      type: 'application/pdf',
    })
  );
  const upload = await uploadClaimReceipt(worker, data);
  assert.equal(
    (await unlinkedClaimUploads(worker, created.id)).items.length,
    1
  );
  const added: any = await ws.addAttachment(wa, {
    id: created.id,
    version: created.version,
    uploadToken: upload.uploadToken,
    operationKey: op(),
  });
  await ws.removeAttachment(wa, {
    id: created.id,
    version: added.version,
    attachmentId: added.attachmentId,
    operationKey: op(),
  });
  assert.deepEqual((await unlinkedClaimUploads(worker, created.id)).items, []);
});
test('discarding unlinked uploads is auditable, preserves storage and avoids the ten-attachment deadlock', async () => {
  const { claimUpload, claimAttachment, claimAudit } =
    await import('../src/config/db/hr-claim-schema');
  const { eq, and } = await import('drizzle-orm');
  await as.publishPolicy(aa, {
    category: 'recovery-limit',
    expectedVersion: 0,
    definition: {
      name: 'Recovery limit',
      currency: 'SGD',
      perClaim: { mode: 'unlimited' },
      monthly: { mode: 'unlimited' },
      yearly: { mode: 'unlimited' },
      prorate: false,
      receiptRequired: false,
      mode: 'receipt',
    },
    operationKey: op(),
  });
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'recovery-limit',
    operationKey: op(),
    draft: {
      purpose: 'Limit recovery',
      receipts: [
        {
          occurredOn: singaporeToday(),
          merchant: 'Synthetic',
          receiptNumber: 'LIMIT-TEST',
          originalCurrency: 'SGD',
          originalCents: 100,
          entryMode: 'manual',
          confirmedFields: true,
          attachmentIds: [],
        },
      ],
    },
  });
  const form = new FormData();
  form.set('companyId', company.id);
  form.set('requestId', created.id);
  form.set('clientUploadId', op());
  form.set(
    'file',
    new File(['%PDF-1.7\nSynthetic pending\n%%EOF'], 'pending.pdf', {
      type: 'application/pdf',
    })
  );
  const upload = await uploadClaimReceipt(worker, form);
  assert.equal(
    (await ws.detail(wa, created.id)).capabilities.discardUpload,
    true
  );
  assert.equal(
    (await as.detail(aa, created.id)).capabilities.discardUpload,
    false
  );
  // Populate only the isolated synthetic database to reproduce the existing
  // active-attachment cap; no physical files are needed for these fixtures.
  for (let i = 0; i < 10; i++)
    await db()
      .insert(claimAttachment)
      .values({
        id: op(),
        companyId: company.id,
        requestId: created.id,
        ownerUserId: 'worker',
        storageKey: op(),
        sha256: 'a'.repeat(64),
        mimeType: 'application/pdf',
        bytes: 100,
        state: 'active',
        createdAt: Date.now(),
      });
  await assert.rejects(
    ws.addAttachment(wa, {
      id: created.id,
      version: created.version,
      uploadToken: upload.uploadToken,
      operationKey: op(),
    }),
    /ATTACHMENT_LIMIT/
  );
  const input = {
    id: created.id,
    version: created.version,
    uploadToken: upload.uploadToken,
    operationKey: op(),
  };
  const otherService = new ClaimService(claimAuthority(other));
  await assert.rejects(
    otherService.discardUpload(
      { companyId: company.id, userId: 'other' },
      input
    )
  );
  await assert.rejects(
    ws.discardUpload({ companyId: foreignCompany.id, userId: 'worker' }, input)
  );
  const [stored] = await db()
    .select()
    .from(claimUpload)
    .where(eq(claimUpload.id, upload.uploadToken));
  const encrypted = await readFile(filePath(stored.storageKey));
  const result = await ws.discardUpload(wa, input);
  assert.deepEqual(await ws.discardUpload(wa, input), result);
  assert.deepEqual(await uploadClaimReceipt(worker, form), upload);
  assert.deepEqual(await readFile(filePath(stored.storageKey)), encrypted);
  assert.equal(
    (
      await db()
        .select()
        .from(claimUpload)
        .where(eq(claimUpload.id, upload.uploadToken))
    ).length,
    1
  );
  const refs = await db()
    .select()
    .from(claimAttachment)
    .where(
      and(
        eq(claimAttachment.companyId, company.id),
        eq(claimAttachment.storageKey, stored.storageKey)
      )
    );
  assert.equal(refs.length, 1);
  assert.equal(refs[0].state, 'removed');
  assert.equal(
    (
      await db()
        .select()
        .from(claimAudit)
        .where(
          and(
            eq(claimAudit.requestId, created.id),
            eq(claimAudit.action, 'attachment.discardUpload')
          )
        )
    ).length,
    1
  );
  assert.deepEqual((await unlinkedClaimUploads(worker, created.id)).items, []);
  await assert.rejects(ws.discardUpload(wa, { ...input, operationKey: op() }));
});

test('adding and discarding one upload concurrently can produce only one attachment reference', async () => {
  const { claimUpload, claimAttachment } =
    await import('../src/config/db/hr-claim-schema');
  const { eq, and } = await import('drizzle-orm');
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'recovery-limit',
    operationKey: op(),
    draft: {
      purpose: 'Concurrent recovery',
      receipts: [
        {
          occurredOn: singaporeToday(),
          merchant: 'Synthetic',
          receiptNumber: 'RACE-TEST',
          originalCurrency: 'SGD',
          originalCents: 100,
          entryMode: 'manual',
          confirmedFields: true,
          attachmentIds: [],
        },
      ],
    },
  });
  const form = new FormData();
  form.set('companyId', company.id);
  form.set('requestId', created.id);
  form.set('clientUploadId', op());
  form.set(
    'file',
    new File(['%PDF-1.7\nRace\n%%EOF'], 'race.pdf', { type: 'application/pdf' })
  );
  const upload = await uploadClaimReceipt(worker, form);
  const common = {
    id: created.id,
    version: created.version,
    uploadToken: upload.uploadToken,
  };
  const attempts = await Promise.allSettled([
    ws.addAttachment(wa, { ...common, operationKey: op() }),
    ws.discardUpload(wa, { ...common, operationKey: op() }),
  ]);
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  const [stored] = await db()
    .select()
    .from(claimUpload)
    .where(eq(claimUpload.id, upload.uploadToken));
  const refs = await db()
    .select()
    .from(claimAttachment)
    .where(
      and(
        eq(claimAttachment.companyId, company.id),
        eq(claimAttachment.storageKey, stored.storageKey)
      )
    );
  assert.equal(refs.length, 1);
  assert.ok(['active', 'removed'].includes(refs[0].state));
  assert.deepEqual((await unlinkedClaimUploads(worker, created.id)).items, []);
});
test('discarding unlinked uploads fails atomically when upload metadata changes after authorization', async () => {
  const { claimUpload, claimAttachment } =
    await import('../src/config/db/hr-claim-schema');
  const { eq } = await import('drizzle-orm');
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'recovery-limit',
    operationKey: op(),
    draft: {
      purpose: 'Concurrent metadata',
      receipts: [
        {
          occurredOn: singaporeToday(),
          merchant: 'Synthetic',
          receiptNumber: 'METADATA',
          originalCurrency: 'SGD',
          originalCents: 100,
          entryMode: 'manual',
          confirmedFields: true,
          attachmentIds: [],
        },
      ],
    },
  });
  const form = new FormData();
  form.set('companyId', company.id);
  form.set('requestId', created.id);
  form.set('clientUploadId', op());
  form.set(
    'file',
    new File(['%PDF-1.7\nMetadata\n%%EOF'], 'metadata.pdf', {
      type: 'application/pdf',
    })
  );
  const upload = await uploadClaimReceipt(worker, form);
  const original = claimAuthority(worker);
  const wrapped = {
    ...original,
    attachment: async (actor: any, token: string, requestId: string) => {
      const value = await original.attachment(actor, token, requestId);
      await db()
        .update(claimUpload)
        .set({ sha256: 'b'.repeat(64) })
        .where(eq(claimUpload.id, token));
      return value;
    },
  };
  const before = (await ws.detail(wa, created.id)).version;
  await assert.rejects(
    new ClaimService(wrapped).discardUpload(wa, {
      id: created.id,
      version: created.version,
      uploadToken: upload.uploadToken,
      operationKey: op(),
    })
  );
  assert.equal(
    (
      await db()
        .select()
        .from(claimAttachment)
        .where(eq(claimAttachment.requestId, created.id))
    ).length,
    0
  );
  assert.equal((await ws.detail(wa, created.id)).version, before);
});
test('discarding unlinked uploads through HTTP checks session and tenant', async () => {
  const { createHmac } = await import('node:crypto');
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const claims = await import('../src/routes/api/hr/claims');
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
  async function cookie(userId: string) {
    const token = op();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    return `${name}=${encodeURIComponent(token + '.' + createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64'))}`;
  }
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'recovery-limit',
    operationKey: op(),
    draft: {
      purpose: 'HTTP recovery',
      receipts: [
        {
          occurredOn: singaporeToday(),
          merchant: 'Synthetic',
          receiptNumber: 'HTTP-DISCARD',
          originalCurrency: 'SGD',
          originalCents: 100,
          entryMode: 'manual',
          confirmedFields: true,
          attachmentIds: [],
        },
      ],
    },
  });
  const form = new FormData();
  form.set('companyId', company.id);
  form.set('requestId', created.id);
  form.set('clientUploadId', op());
  form.set(
    'file',
    new File(['%PDF-1.7\nHTTP\n%%EOF'], 'http.pdf', { type: 'application/pdf' })
  );
  const upload = await uploadClaimReceipt(worker, form);
  const input = {
    id: created.id,
    version: created.version,
    uploadToken: upload.uploadToken,
    operationKey: op(),
  };
  const request = (cookieValue?: string, companyId = company.id) =>
    new Request('http://localhost:3000/api/hr/claims', {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        ...(cookieValue ? { cookie: cookieValue } : {}),
      },
      body: JSON.stringify({
        companyId,
        action: 'attachment.discardUpload',
        input,
      }),
    });
  const workerCookie = await cookie('worker'),
    otherCookie = await cookie('other'),
    foreignCookie = await cookie('foreign');
  assert.equal((await claims.POST({ request: request() })).status, 401);
  assert.equal(
    (await claims.POST({ request: request(otherCookie) })).status,
    403
  );
  assert.equal(
    (await claims.POST({ request: request(foreignCookie, foreignCompany.id) }))
      .status,
    404
  );
  const first = await claims.POST({ request: request(workerCookie) });
  assert.equal(first.status, 200);
  const result = await first.json();
  const replay = await claims.POST({ request: request(workerCookie) });
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), result);
  assert.deepEqual((await unlinkedClaimUploads(worker, created.id)).items, []);
});
test('removed receipt attachment does not create a false duplicate after another claim is submitted', async () => {
  await as.publishPolicy(aa, {
    category: 'removed-duplicate',
    expectedVersion: 0,
    definition: {
      name: 'Removed duplicate fixture',
      currency: 'SGD',
      perClaim: { mode: 'unlimited' },
      monthly: { mode: 'unlimited' },
      yearly: { mode: 'unlimited' },
      prorate: false,
      receiptRequired: false,
      mode: 'receipt',
    },
    operationKey: op(),
  });
  async function draft(number: string, cents: number) {
    const content = {
      purpose: 'Synthetic duplicate',
      receipts: [
        {
          occurredOn: singaporeToday(),
          merchant: 'Synthetic',
          receiptNumber: number,
          originalCurrency: 'SGD',
          originalCents: cents,
          entryMode: 'manual',
          confirmedFields: true,
          attachmentIds: [] as string[],
        },
      ],
    };
    const created: any = await ws.create(wa, {
      personId: person.id,
      category: 'removed-duplicate',
      draft: content,
      operationKey: op(),
    });
    const form = new FormData();
    form.set('companyId', company.id);
    form.set('requestId', created.id);
    form.set('clientUploadId', op());
    form.set(
      'file',
      new File(['%PDF-1.7\nSame synthetic file\n%%EOF'], 'same.pdf', {
        type: 'application/pdf',
      })
    );
    const upload = await uploadClaimReceipt(worker, form);
    const added: any = await ws.addAttachment(wa, {
      id: created.id,
      version: created.version,
      uploadToken: upload.uploadToken,
      operationKey: op(),
    });
    return { created, added, content };
  }
  const old = await draft('REMOVED-OLD', 101);
  const removed: any = await ws.removeAttachment(wa, {
    id: old.created.id,
    version: old.added.version,
    attachmentId: old.added.attachmentId,
    operationKey: op(),
  });
  await ws.submit(wa, {
    id: old.created.id,
    version: removed.version,
    operationKey: op(),
  });
  const next = await draft('REMOVED-NEW', 202);
  const edited: any = await ws.edit(wa, {
    id: next.created.id,
    version: next.added.version,
    draft: {
      ...next.content,
      receipts: [
        {
          ...next.content.receipts[0],
          attachmentIds: [next.added.attachmentId],
        },
      ],
    },
    operationKey: op(),
  });
  assert.equal(
    (await ws.duplicateSignals(wa, next.created.id)).hasPossibleDuplicate,
    false
  );
  const { claimAttachment, claimRequest } =
    await import('../src/config/db/hr-claim-schema');
  const { eq } = await import('drizzle-orm');
  // Older clients could submit with an active file that was not linked to any
  // receipt. It must not trigger a false warning for a later claim.
  await db()
    .update(claimAttachment)
    .set({ state: 'active' })
    .where(eq(claimAttachment.id, old.added.attachmentId));
  assert.equal(
    (await ws.duplicateSignals(wa, next.created.id)).hasPossibleDuplicate,
    false
  );
  for (const malformed of [
    '{',
    '{"receipts":[{}]}',
    '{"receipts":[{"attachmentIds":[7]}]}',
    '{"receipts":["bad"]}',
    '{"receipts":[{"attachmentIds":["bad/file"]}]}',
    '{"receipts":[{"attachmentIds":[""]}]}',
    JSON.stringify({ receipts: [{ attachmentIds: Array(6).fill('id') }] }),
    JSON.stringify({ receipts: Array(11).fill({ attachmentIds: [] }) }),
  ]) {
    await db()
      .update(claimRequest)
      .set({ draftJson: malformed })
      .where(eq(claimRequest.id, old.created.id));
    assert.equal(
      (await ws.duplicateSignals(wa, next.created.id)).hasPossibleDuplicate,
      true
    );
  }
  await db()
    .update(claimRequest)
    .set({ draftJson: JSON.stringify(old.content) })
    .where(eq(claimRequest.id, old.created.id));
  // A concurrent corrupt snapshot must not bypass the transaction guard.
  const malformedRace = new ClaimService(claimAuthority(worker));
  const inspectMalformed = malformedRace.duplicateSignals.bind(malformedRace);
  malformedRace.duplicateSignals = async (actor, rid) => {
    const value = await inspectMalformed(actor, rid);
    await db()
      .update(claimRequest)
      .set({ draftJson: '{' })
      .where(eq(claimRequest.id, old.created.id));
    return value;
  };
  await assert.rejects(
    malformedRace.submit(wa, {
      id: next.created.id,
      version: edited.version,
      operationKey: op(),
    })
  );
  assert.equal((await ws.detail(wa, next.created.id)).status, 'draft');
  await db()
    .update(claimRequest)
    .set({ draftJson: JSON.stringify(old.content) })
    .where(eq(claimRequest.id, old.created.id));
  // Simulate a concurrent/corrupt state change after the ordinary precheck.
  // Transaction guard must still reject and roll back all submission effects.
  const raced = new ClaimService(claimAuthority(worker));
  const inspect = raced.duplicateSignals.bind(raced);
  raced.duplicateSignals = async (actor, rid) => {
    const value = await inspect(actor, rid);
    await db()
      .update(claimAttachment)
      .set({ state: 'active' })
      .where(eq(claimAttachment.id, old.added.attachmentId));
    await db()
      .update(claimRequest)
      .set({
        draftJson: JSON.stringify({
          ...old.content,
          receipts: [
            {
              ...old.content.receipts[0],
              attachmentIds: [old.added.attachmentId],
            },
          ],
        }),
      })
      .where(eq(claimRequest.id, old.created.id));
    return value;
  };
  await assert.rejects(
    raced.submit(wa, {
      id: next.created.id,
      version: edited.version,
      operationKey: op(),
    })
  );
  assert.equal((await ws.detail(wa, next.created.id)).status, 'draft');
  await db()
    .update(claimAttachment)
    .set({ state: 'removed' })
    .where(eq(claimAttachment.id, old.added.attachmentId));
  await db()
    .update(claimRequest)
    .set({ draftJson: JSON.stringify(old.content) })
    .where(eq(claimRequest.id, old.created.id));
  const submitted: any = await ws.submit(wa, {
    id: next.created.id,
    version: edited.version,
    operationKey: op(),
  });
  assert.equal((await ws.detail(wa, submitted.id)).status, 'submitted');
  // The same active file on the newly submitted claim remains a real warning.
  const third = await draft('REMOVED-THIRD', 303);
  const thirdEdit: any = await ws.edit(wa, {
    id: third.created.id,
    version: third.added.version,
    draft: {
      ...third.content,
      receipts: [
        {
          ...third.content.receipts[0],
          attachmentIds: [third.added.attachmentId],
        },
      ],
    },
    operationKey: op(),
  });
  assert.equal(
    (await ws.duplicateSignals(wa, third.created.id)).hasPossibleDuplicate,
    true
  );
  await assert.rejects(
    ws.submit(wa, {
      id: third.created.id,
      version: thirdEdit.version,
      operationKey: op(),
    }),
    /DUPLICATE_ACKNOWLEDGMENT_REQUIRED/
  );
});
test('payroll claim source snapshots are tenant scoped and become stale on version change', async () => {
  const { eq } = await import('drizzle-orm');
  const { atomic } = await import('../src/core/db/atomic');
  const { claimRequest } = await import('../src/config/db/hr-claim-schema');
  const { preparePayrollClaimSources } =
    await import('../src/modules/hr/payroll-settlement/claim-sources');
  const finance = await getContext('finance', company.id);
  const plan = await preparePayrollClaimSources(finance, person.id, [
    approvedClaim.id,
  ]);
  assert.equal(plan.snapshots.length, 1);
  assert.equal(plan.snapshots[0].amountCents, 2000);
  assert.equal(plan.snapshots[0].version, approvedClaim.version);
  await atomic(() => plan.guards());
  await assert.rejects(
    preparePayrollClaimSources(worker, person.id, [approvedClaim.id])
  );
  await assert.rejects(
    preparePayrollClaimSources(foreign, person.id, [approvedClaim.id])
  );
  await assert.rejects(
    preparePayrollClaimSources(finance, otherPerson.id, [approvedClaim.id])
  );
  await assert.rejects(
    preparePayrollClaimSources(finance, person.id, [
      approvedClaim.id,
      approvedClaim.id,
    ])
  );
  await db()
    .update(claimRequest)
    .set({ version: approvedClaim.version + 1 })
    .where(eq(claimRequest.id, approvedClaim.id));
  await assert.rejects(atomic(() => plan.guards()));
  approvedClaim.version += 1;
});
test('payroll candidate search requires feature and finance authority and returns only eligible minimal fields', async () => {
  const { getPayrollSettlement } =
    await import('../src/modules/hr/payroll-settlement');
  const finance = await getContext('finance', company.id);
  const query = {
    view: 'claimCandidates',
    personId: person.id,
    locale: 'zh',
    page: '1',
    pageSize: '20',
  };
  delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
  await assert.rejects(getPayrollSettlement(finance, query));
  process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = 'true';
  try {
    await assert.rejects(getPayrollSettlement(worker, query));
    await assert.rejects(getPayrollSettlement(admin, query));
    await assert.rejects(getPayrollSettlement(foreign, query));
    const result: any = await getPayrollSettlement(finance, query);
    assert.equal(result.total, 1);
    assert.equal(result.items[0].id, approvedClaim.id);
    assert.equal(result.items[0].display.nameResolution.text, '交通');
    assert.deepEqual(Object.keys(result.items[0]).sort(), [
      'amountCents',
      'currency',
      'display',
      'id',
      'version',
    ]);
    assert.deepEqual(Object.keys(result.items[0].display), ['nameResolution']);
    assert.deepEqual(Object.keys(result.items[0].display.nameResolution), [
      'text',
    ]);
    const otherResult: any = await getPayrollSettlement(finance, {
      ...query,
      personId: otherPerson.id,
    });
    assert.equal(otherResult.total, 0);
  } finally {
    delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
  }
});
test('unconnected payment sources fail closed without allocations or ledger mutations', async () => {
  const { eq } = await import('drizzle-orm');
  const { claimRequest, claimPaymentAllocation, claimOperation } =
    await import('../src/config/db/hr-claim-schema');
  const financeContext = await getContext('finance', company.id);
  const finance = new ClaimService(claimAuthority(financeContext));
  const financeActor = { companyId: company.id, userId: 'finance' };
  const original = (
    await db()
      .select()
      .from(claimRequest)
      .where(eq(claimRequest.id, approvedClaim.id))
  )[0];
  const operationsBefore = await db()
    .select()
    .from(claimOperation)
    .where(eq(claimOperation.requestId, approvedClaim.id));
  const input = (sourceKind: 'payroll' | 'expense') => ({
    id: approvedClaim.id,
    version: approvedClaim.version,
    sourceKind,
    sourceId: op(),
    sourceVersion: 1,
    amountCents: 500,
    operationKey: op(),
  });
  const attempts = await Promise.allSettled([
    finance.reservePayment(financeActor, input('payroll')),
    finance.reservePayment(financeActor, input('expense')),
  ]);
  for (const result of attempts) {
    assert.equal(result.status, 'rejected');
    if (result.status === 'rejected')
      assert.equal(result.reason.code, 'PAYMENT_SOURCE_NOT_CONNECTED');
  }
  await assert.rejects(
    ws.reservePayment(wa, input('expense')),
    (error: any) => error.code === 'PERMISSION_DENIED'
  );
  const foreignService = new ClaimService(claimAuthority(foreign));
  await assert.rejects(
    foreignService.reservePayment(
      { companyId: foreignCompany.id, userId: 'foreign' },
      input('expense')
    )
  );
  const after = (
    await db()
      .select()
      .from(claimRequest)
      .where(eq(claimRequest.id, approvedClaim.id))
  )[0];
  assert.deepEqual(after, original);
  assert.equal(
    (
      await db()
        .select()
        .from(claimPaymentAllocation)
        .where(eq(claimPaymentAllocation.requestId, approvedClaim.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(claimOperation)
        .where(eq(claimOperation.requestId, approvedClaim.id))
    ).length,
    operationsBefore.length
  );
});
test('real expense ledger records only attested external payments and corrects false entries atomically', async () => {
  const { eq } = await import('drizzle-orm');
  const { claimRequest, claimPaymentAllocation, claimExpensePayment } =
    await import('../src/config/db/hr-claim-schema');
  const context = await getContext('finance', company.id);
  const finance = new ClaimService(claimAuthority(context)),
    actor = { companyId: company.id, userId: 'finance' };
  const { preparePayrollClaimSources } =
    await import('../src/modules/hr/payroll-settlement/claim-sources');
  const { atomic } = await import('../src/core/db/atomic');
  const prePaymentPlan = await preparePayrollClaimSources(context, person.id, [
    approvedClaim.id,
  ]);
  const input = {
    id: approvedClaim.id,
    version: approvedClaim.version,
    amountCents: 500,
    paidOn: singaporeToday(),
    method: 'bank_transfer',
    reference: 'synthetic-transfer-ref',
    evidence: 'Synthetic bank-statement reference',
    reason: 'Synthetic payment registration',
    confirmedExternalPayment: true,
    operationKey: op(),
  };
  await assert.rejects(
    finance.recordExpensePayment(actor, {
      ...input,
      confirmedExternalPayment: false,
    })
  );
  await assert.rejects(
    finance.recordExpensePayment(actor, { ...input, evidence: '' })
  );
  await assert.rejects(
    finance.recordExpensePayment(actor, { ...input, reason: '' })
  );
  await assert.rejects(
    ws.recordExpensePayment(wa, input),
    (error: any) => error.code === 'PERMISSION_DENIED'
  );
  const foreignService = new ClaimService(claimAuthority(foreign));
  await assert.rejects(
    foreignService.recordExpensePayment(
      { companyId: foreignCompany.id, userId: 'foreign' },
      input
    )
  );
  const competing = {
    ...input,
    reference: 'synthetic-transfer-ref-2',
    operationKey: op(),
  };
  const attempts = await Promise.allSettled([
    finance.recordExpensePayment(actor, input),
    finance.recordExpensePayment(actor, competing),
  ]);
  assert.equal(
    attempts.filter((item) => item.status === 'fulfilled').length,
    1
  );
  const winner = attempts[0].status === 'fulfilled' ? input : competing;
  const result: any =
    attempts[0].status === 'fulfilled'
      ? attempts[0].value
      : (attempts[1] as PromiseFulfilledResult<any>).value;
  assert.deepEqual(await finance.recordExpensePayment(actor, winner), result);
  const [payment] = await db()
    .select()
    .from(claimExpensePayment)
    .where(eq(claimExpensePayment.id, result.paymentId));
  const [allocation] = await db()
    .select()
    .from(claimPaymentAllocation)
    .where(eq(claimPaymentAllocation.id, result.allocationId));
  const [claim] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, approvedClaim.id));
  assert.equal(payment.status, 'recorded');
  assert.equal(allocation.sourceId, payment.id);
  assert.equal(allocation.state, 'paid');
  assert.equal(claim.paidCents, 500);
  assert.equal(claim.status, 'partially_paid');
  await assert.rejects(
    preparePayrollClaimSources(context, person.id, [approvedClaim.id])
  );
  await assert.rejects(atomic(() => prePaymentPlan.guards()));
  process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = 'true';
  try {
    const { getPayrollSettlement } =
      await import('../src/modules/hr/payroll-settlement');
    const candidates: any = await getPayrollSettlement(context, {
      view: 'claimCandidates',
      personId: person.id,
    });
    assert.equal(candidates.total, 0);
  } finally {
    delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
  }

  await assert.rejects(
    finance.recordExpensePayment(actor, {
      ...input,
      version: claim.version,
      amountCents: claim.amountCents,
      operationKey: op(),
    }),
    (error: any) => error.code === 'CLAIM_PAYMENT_EXCEEDS_BALANCE'
  );
  const correction = {
    id: approvedClaim.id,
    version: claim.version,
    paymentId: payment.id,
    paymentVersion: payment.version,
    reason: 'Synthetic entry: transfer did not occur',
    confirmedNoPaymentOccurred: true,
    operationKey: op(),
  };
  await assert.rejects(
    finance.voidExpensePayment(actor, {
      ...correction,
      confirmedNoPaymentOccurred: false,
    })
  );
  const corrected: any = await finance.voidExpensePayment(actor, correction);
  assert.deepEqual(
    await finance.voidExpensePayment(actor, correction),
    corrected
  );
  const [voided] = await db()
    .select()
    .from(claimExpensePayment)
    .where(eq(claimExpensePayment.id, payment.id));
  const [after] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, approvedClaim.id));
  assert.equal(voided.status, 'void');
  assert.equal(after.paidCents, 0);
  assert.equal(after.status, 'approved');
  assert.equal(
    (
      await db()
        .select()
        .from(claimPaymentAllocation)
        .where(eq(claimPaymentAllocation.id, allocation.id))
    )[0].state,
    'released'
  );
  await assert.rejects(
    finance.recordExpensePayment(actor, {
      ...winner,
      version: corrected.version,
      operationKey: op(),
    }),
    (error: any) =>
      error.code === 'PAYMENT_REFERENCE_USED' && error.status === 409
  );
  approvedClaim.version = corrected.version;
});
test('payment route and balance guards hold under parallel attempts using a test-only source', async () => {
  const { eq } = await import('drizzle-orm');
  const { claimRequest, claimPaymentAllocation } =
    await import('../src/config/db/hr-claim-schema');
  const context = await getContext('finance', company.id);
  const authority = claimAuthority(context);
  // Test-only source; production's adapter remains disconnected and rejects these calls.
  authority.payment = async () => ({ guards: [], steps: () => [] });
  const finance = new ClaimService(authority),
    actor = { companyId: company.id, userId: 'finance' };
  const input = (sourceKind: 'payroll' | 'expense') => ({
    id: approvedClaim.id,
    version: approvedClaim.version,
    sourceKind,
    sourceId: op(),
    sourceVersion: 1,
    amountCents: 500,
    operationKey: op(),
  });
  const payroll = input('payroll'),
    expense = input('expense');
  const results = await Promise.allSettled([
    finance.reservePayment(actor, payroll),
    finance.reservePayment(actor, expense),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const winner = results[0].status === 'fulfilled' ? payroll : expense;
  const receipt: any =
    results[0].status === 'fulfilled'
      ? results[0].value
      : (results[1] as PromiseFulfilledResult<any>).value;
  assert.deepEqual(await finance.reservePayment(actor, winner), receipt);
  const [record] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, approvedClaim.id));
  assert.equal(record.allocatedCents, 500);
  const opposite = winner.sourceKind === 'payroll' ? 'expense' : 'payroll';
  await assert.rejects(
    finance.reservePayment(actor, {
      ...input(opposite),
      version: record.version,
    })
  );
  await assert.rejects(
    finance.reservePayment(actor, {
      ...input(winner.sourceKind),
      version: record.version,
      amountCents: record.amountCents,
    }),
    (e: any) => e.code === 'CLAIM_PAYMENT_EXCEEDS_BALANCE'
  );
  const allocations = await db()
    .select()
    .from(claimPaymentAllocation)
    .where(eq(claimPaymentAllocation.requestId, approvedClaim.id));
  const activeAllocations = allocations.filter(
    (item: { state: string }) => item.state !== 'released'
  );
  assert.equal(activeAllocations.length, 1);
  assert.equal(activeAllocations[0].sourceKind, winner.sourceKind);
  if (winner.sourceKind === 'payroll')
    await assert.rejects(
      finance.recordExpensePayment(actor, {
        id: approvedClaim.id,
        version: record.version,
        amountCents: 100,
        paidOn: singaporeToday(),
        method: 'cash',
        reference: op(),
        evidence: 'Synthetic evidence',
        reason: 'Synthetic registration',
        confirmedExternalPayment: true,
        operationKey: op(),
      })
    );
  const released: any = await finance.settlePayment(actor, {
    id: approvedClaim.id,
    version: record.version,
    allocationId: receipt.allocationId,
    allocationVersion: 1,
    decision: 'release',
    reason: 'Test-only source release',
    operationKey: op(),
  });
  const next = { ...input(opposite), version: released.version };
  const switched: any = await finance.reservePayment(actor, next);
  if (opposite === 'payroll')
    await assert.rejects(
      finance.recordExpensePayment(actor, {
        id: approvedClaim.id,
        version: switched.version,
        amountCents: 100,
        paidOn: singaporeToday(),
        method: 'cash',
        reference: op(),
        evidence: 'Synthetic evidence',
        reason: 'Synthetic registration',
        confirmedExternalPayment: true,
        operationKey: op(),
      })
    );
  const confirmed: any = await finance.settlePayment(actor, {
    id: approvedClaim.id,
    version: switched.version,
    allocationId: switched.allocationId,
    allocationVersion: 1,
    decision: 'confirm',
    evidenceId: op(),
    reason: 'Test-only evidence',
    operationKey: op(),
  });
  await assert.rejects(
    finance.reservePayment(actor, {
      ...input(winner.sourceKind),
      version: confirmed.version,
    })
  );
  const [final] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, approvedClaim.id));
  assert.equal(final.paidCents, 500);
  assert.equal(final.allocatedCents, 0);
  approvedClaim.version = final.version;
});
test('HTTP route enforces real session, tenant and reviewer authorization', async () => {
  const { createHmac } = await import('node:crypto');
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const claims = await import('../src/routes/api/hr/claims');
  const receipts = await import('../src/routes/api/hr/claim-receipts');
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
  async function cookie(userId: string) {
    const token = op();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    return `${name}=${encodeURIComponent(token + '.' + createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64'))}`;
  }
  const ownerCookie = await cookie('owner'),
    workerCookie = await cookie('worker'),
    foreignCookie = await cookie('foreign'),
    financeCookie = await cookie('finance');
  const payrollRoute = await import('../src/routes/api/hr/payroll-settlement');
  const settingRead = (cookieValue?: string, selectedCompany = company.id) =>
    new Request(
      `http://localhost:3000/api/hr/payroll-settlement?view=claimSetting&companyId=${selectedCompany}`,
      { headers: cookieValue ? { cookie: cookieValue } : {} }
    );
  assert.equal(
    (await payrollRoute.GET({ request: settingRead() })).status,
    401
  );
  assert.equal(
    (await payrollRoute.GET({ request: settingRead(workerCookie) })).status,
    403
  );
  assert.equal(
    (await payrollRoute.GET({ request: settingRead(financeCookie) })).status,
    403
  );
  assert.equal(
    (await payrollRoute.GET({ request: settingRead(foreignCookie) })).status,
    403
  );
  const settingWrite = (
    cookieValue: string,
    selectedCompany: string,
    origin = 'http://localhost:3000'
  ) =>
    new Request('http://localhost:3000/api/hr/payroll-settlement', {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        cookie: cookieValue,
      },
      body: JSON.stringify({
        companyId: selectedCompany,
        action: 'claimSetting.save',
        data: {
          enabled: true,
          version: 0,
          reason: 'Synthetic setting',
          idempotencyKey: 'synthetic-http-setting-key',
        },
      }),
    });
  assert.equal(
    (
      await payrollRoute.POST({
        request: settingWrite(workerCookie, company.id),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await payrollRoute.POST({
        request: settingWrite(foreignCookie, company.id),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await payrollRoute.POST({
        request: settingWrite(
          foreignCookie,
          foreignCompany.id,
          'https://other.example'
        ),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await payrollRoute.POST({
        request: settingWrite(foreignCookie, foreignCompany.id),
      })
    ).status,
    200
  );
  assert.equal(
    (
      await payrollRoute.POST({
        request: settingWrite(foreignCookie, foreignCompany.id),
      })
    ).status,
    200
  );
  const paymentInput = {
    id: approvedClaim.id,
    version: approvedClaim.version,
    amountCents: 100,
    paidOn: singaporeToday(),
    method: 'cash',
    reference: 'synthetic-http-cash',
    evidence: 'Synthetic receipt evidence',
    reason: 'Synthetic payment registration',
    confirmedExternalPayment: true,
    operationKey: op(),
  };
  const paymentRequest = (cookieValue?: string, selectedCompany = company.id) =>
    new Request('http://localhost:3000/api/hr/claims', {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        ...(cookieValue ? { cookie: cookieValue } : {}),
      },
      body: JSON.stringify({
        companyId: selectedCompany,
        action: 'payment.expense.record',
        input: paymentInput,
      }),
    });
  assert.equal((await claims.POST({ request: paymentRequest() })).status, 401);
  assert.equal(
    (await claims.POST({ request: paymentRequest(workerCookie) })).status,
    403
  );
  assert.equal(
    (
      await claims.POST({
        request: paymentRequest(financeCookie, foreignCompany.id),
      })
    ).status,
    403
  );
  const recordedResponse = await claims.POST({
    request: paymentRequest(financeCookie),
  });
  assert.equal(recordedResponse.status, 200);
  const recorded = (await recordedResponse.json()).data;
  const replayedResponse = await claims.POST({
    request: paymentRequest(financeCookie),
  });
  assert.equal(replayedResponse.status, 200);
  assert.deepEqual((await replayedResponse.json()).data, recorded);
  const duplicateResponse = await claims.POST({
    request: new Request('http://localhost:3000/api/hr/claims', {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        cookie: financeCookie,
      },
      body: JSON.stringify({
        companyId: company.id,
        action: 'payment.expense.record',
        input: {
          ...paymentInput,
          version: recorded.version,
          operationKey: op(),
        },
      }),
    }),
  });
  assert.equal(duplicateResponse.status, 409);
  assert.equal(
    (await duplicateResponse.json()).message,
    'PAYMENT_REFERENCE_USED'
  );

  const factRequest = (cookieValue: string, selectedCompany = company.id) =>
    new Request(
      `http://localhost:3000/api/hr/claims?${new URLSearchParams({ companyId: selectedCompany, view: 'expense-payments', id: approvedClaim.id })}`,
      { headers: { origin: 'http://localhost:3000', cookie: cookieValue } }
    );
  assert.equal(
    (await claims.GET({ request: factRequest(workerCookie) })).status,
    403
  );
  assert.equal(
    (
      await claims.GET({
        request: factRequest(financeCookie, foreignCompany.id),
      })
    ).status,
    403
  );
  const factsResponse = await claims.GET({
    request: factRequest(financeCookie),
  });
  assert.equal(factsResponse.status, 200);
  assert.ok(
    (await factsResponse.json()).data.some(
      (fact: any) => fact.id === recorded.paymentId
    )
  );
  const listRequest = (cookieValue: string) =>
    new Request(
      `http://localhost:3000/api/hr/claims?${new URLSearchParams({ companyId: company.id, view: 'finance' })}`,
      { headers: { origin: 'http://localhost:3000', cookie: cookieValue } }
    );
  assert.equal(
    (await claims.GET({ request: listRequest(workerCookie) })).status,
    403
  );
  const financeList = await claims.GET({ request: listRequest(financeCookie) });
  assert.equal(financeList.status, 200);
  assert.ok(
    (await financeList.json()).data.some(
      (row: any) => row.id === approvedClaim.id
    )
  );

  const get = (companyId: string, cookieValue?: string) =>
    new Request(
      `http://localhost:3000/api/hr/claims?companyId=${companyId}&view=configuration`,
      {
        headers: {
          origin: 'http://localhost:3000',
          ...(cookieValue ? { cookie: cookieValue } : {}),
        },
      }
    );
  assert.equal((await claims.GET({ request: get(company.id) })).status, 401);
  assert.equal(
    (await claims.GET({ request: get(company.id, foreignCookie) })).status,
    403
  );
  const good = await claims.GET({ request: get(company.id, workerCookie) });
  assert.equal(good.status, 200);
  assert.deepEqual(
    (await good.json()).data.categories.map((c: any) => c.category).sort(),
    ['recovery-limit', 'removed-duplicate', 'travel']
  );
  const definition = {
    name: 'Food',
    currency: 'SGD',
    perClaim: { mode: 'unlimited' },
    monthly: { mode: 'unlimited' },
    yearly: { mode: 'unlimited' },
    prorate: false,
    receiptRequired: false,
    mode: 'receipt',
  };
  const post = (cookieValue: string) =>
    new Request('http://localhost:3000/api/hr/claims', {
      method: 'POST',
      headers: {
        cookie: cookieValue,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        companyId: company.id,
        action: 'policy.publish',
        input: {
          category: 'food',
          expectedVersion: 0,
          definition,
          operationKey: op(),
        },
      }),
    });
  assert.equal(
    (await claims.POST({ request: post(workerCookie) })).status,
    403
  );
  assert.equal((await claims.POST({ request: post(ownerCookie) })).status, 200);
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'food',
    draft: {
      purpose: 'Synthetic HTTP receipt',
      receipts: [
        {
          occurredOn: singaporeToday(),
          merchant: 'Example',
          receiptNumber: 'HTTP',
          originalCurrency: 'SGD',
          originalCents: 500,
          entryMode: 'manual',
          confirmedFields: true,
          attachmentIds: [],
        },
      ],
    },
    operationKey: op(),
  });
  const form = new FormData();
  form.set('companyId', company.id);
  form.set('requestId', created.id);
  form.set('clientUploadId', op());
  form.set(
    'file',
    new File(['%PDF-1.7\nHTTP receipt\n%%EOF'], 'test.pdf', {
      type: 'application/pdf',
    })
  );
  const upload = await receipts.POST({
    request: new Request('http://localhost:3000/api/hr/claim-receipts', {
      method: 'POST',
      headers: { cookie: workerCookie, origin: 'http://localhost:3000' },
      body: form,
    }),
  });
  assert.equal(upload.status, 200);
  const token = (await upload.json()).data.uploadToken;
  const add = await claims.POST({
    request: new Request('http://localhost:3000/api/hr/claims', {
      method: 'POST',
      headers: {
        cookie: workerCookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        companyId: company.id,
        action: 'attachment.add',
        input: {
          id: created.id,
          version: created.version,
          uploadToken: token,
          operationKey: op(),
        },
      }),
    }),
  });
  assert.equal(add.status, 200);
  const detail: any = await ws.detail(wa, created.id);
  const receiptUrl = `http://localhost:3000/api/hr/claim-receipts?companyId=${company.id}&requestId=${created.id}&id=${detail.attachments[0].id}`;
  const download = await receipts.GET({
    request: new Request(receiptUrl, {
      headers: { cookie: workerCookie, origin: 'http://localhost:3000' },
    }),
  });
  assert.equal(download.status, 200);
  assert.equal(await download.text(), '%PDF-1.7\nHTTP receipt\n%%EOF');
  assert.equal(
    (
      await receipts.GET({
        request: new Request(receiptUrl, {
          headers: { cookie: ownerCookie, origin: 'http://localhost:3000' },
        }),
      })
    ).status,
    200
  );
  assert.equal(
    (
      await receipts.GET({
        request: new Request(
          `http://localhost:3000/api/hr/claim-receipts?companyId=${company.id}&requestId=missing&id=missing`,
          {
            headers: { cookie: foreignCookie, origin: 'http://localhost:3000' },
          }
        ),
      })
    ).status,
    403
  );
});

test('possible duplicate is tenant-scoped and requires an explicit explanation before submission', async () => {
  const draft = {
    purpose: 'Duplicate review fixture',
    receipts: [
      {
        occurredOn: singaporeToday(),
        merchant: 'Synthetic',
        receiptNumber: '001',
        originalCurrency: 'SGD',
        originalCents: 2000,
        entryMode: 'manual',
        confirmedFields: true,
        attachmentIds: [] as string[],
      },
    ],
  };
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'food',
    draft,
    operationKey: op(),
  });
  const signals = await ws.duplicateSignals(wa, created.id);
  assert.equal(signals.hasPossibleDuplicate, true);
  assert.deepEqual(signals.receiptIndices, [0]);
  assert.deepEqual(Object.keys(signals).sort(), [
    'attachmentIds',
    'hasPossibleDuplicate',
    'receiptIndices',
  ]);
  await assert.rejects(
    ws.duplicateSignals({ companyId: company.id, userId: 'other' }, created.id)
  );
  await assert.rejects(
    ws.duplicateSignals(
      { companyId: foreignCompany.id, userId: 'foreign' },
      created.id
    )
  );
  await assert.rejects(
    ws.submit(wa, {
      id: created.id,
      version: created.version,
      operationKey: op(),
    }),
    /DUPLICATE_ACKNOWLEDGMENT_REQUIRED/
  );
  const edited: any = await ws.edit(wa, {
    id: created.id,
    version: created.version,
    draft: { ...draft, duplicateAcknowledgment: 'Reviewed: separate expense' },
    operationKey: op(),
  });
  await ws.submit(wa, {
    id: created.id,
    version: edited.version,
    operationKey: op(),
  });
  assert.equal((await ws.detail(wa, created.id)).status, 'submitted');
});

test('changed receipt evidence invalidates the earlier duplicate explanation', async () => {
  const receipt = {
    occurredOn: singaporeToday(),
    merchant: 'Synthetic',
    receiptNumber: 'UNIQUE-OLD',
    originalCurrency: 'SGD',
    originalCents: 1379,
    entryMode: 'manual' as const,
    confirmedFields: true,
    attachmentIds: [] as string[],
  };
  const draft = { purpose: 'Review changed receipt', receipts: [receipt] };
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'food',
    draft,
    operationKey: op(),
  });
  const explained: any = await ws.edit(wa, {
    id: created.id,
    version: created.version,
    draft: { ...draft, duplicateAcknowledgment: 'Reviewed old receipt' },
    operationKey: op(),
  });
  const purposeOnly: any = await ws.edit(wa, {
    id: created.id,
    version: explained.version,
    draft: {
      ...draft,
      purpose: 'Updated explanation',
      duplicateAcknowledgment: 'Reviewed old receipt',
    },
    operationKey: op(),
  });
  assert.equal(
    (await ws.detail(wa, created.id)).draft.duplicateAcknowledgment,
    'Reviewed old receipt'
  );
  const changed: any = await ws.edit(wa, {
    id: created.id,
    version: purposeOnly.version,
    draft: {
      ...draft,
      receipts: [{ ...receipt, receiptNumber: '001', originalCents: 2000 }],
      duplicateAcknowledgment: 'Reviewed old receipt',
    },
    operationKey: op(),
  });
  const detail = await ws.detail(wa, created.id);
  assert.equal(detail.draft.duplicateAcknowledgment, undefined);
  assert.equal(
    (await ws.duplicateSignals(wa, created.id)).hasPossibleDuplicate,
    true
  );
  await assert.rejects(
    ws.submit(wa, {
      id: created.id,
      version: changed.version,
      operationKey: op(),
    }),
    /DUPLICATE_ACKNOWLEDGMENT_REQUIRED/
  );
  const confirmed: any = await ws.edit(wa, {
    id: created.id,
    version: changed.version,
    draft: {
      ...detail.draft,
      duplicateAcknowledgment: 'Reviewed the new receipt',
    },
    operationKey: op(),
  });
  await ws.submit(wa, {
    id: created.id,
    version: confirmed.version,
    operationKey: op(),
  });
  assert.equal((await ws.detail(wa, created.id)).status, 'submitted');
});

test('employee allowance distinguishes unlimited, zero and unset with tenant privacy', async () => {
  const definition = {
    name: 'Synthetic allowance states',
    currency: 'SGD',
    perClaim: { mode: 'limited', cents: 0 },
    monthly: { mode: 'unset' },
    yearly: { mode: 'unlimited' },
    prorate: false,
    receiptRequired: false,
    mode: 'receipt',
  };
  await as.publishPolicy(aa, {
    category: 'state-check',
    expectedVersion: 0,
    definition,
    operationKey: op(),
  });
  const input = {
    personId: person.id,
    category: 'state-check',
    occurredOn: singaporeToday(),
  };
  const result = await ws.eligibility(wa, input);
  assert.equal(result.eligible, true);
  assert.deepEqual(result.perClaim, { mode: 'limited', cents: 0 });
  assert.equal(result.buckets[0].mode, 'unset');
  assert.equal(result.buckets[0].availableCents, null);
  assert.equal(result.buckets[1].mode, 'unlimited');
  assert.equal(result.buckets[1].availableCents, null);
  const otherService = new ClaimService(claimAuthority(other));
  await assert.rejects(
    otherService.eligibility({ companyId: company.id, userId: 'other' }, input),
    /PERMISSION_DENIED/
  );
  await assert.rejects(
    ws.eligibility({ companyId: foreignCompany.id, userId: 'worker' }, input)
  );
});

test('allowance preview rejects concurrent policy or quota changes and succeeds on retry', async () => {
  const definition = {
    name: 'Synthetic allowance race',
    currency: 'SGD',
    perClaim: { mode: 'limited', cents: 10000 },
    monthly: { mode: 'limited', cents: 20000 },
    yearly: { mode: 'limited', cents: 30000 },
    prorate: false,
    receiptRequired: false,
    mode: 'receipt',
  };
  await as.publishPolicy(aa, {
    category: 'allowance-race',
    expectedVersion: 0,
    definition,
    operationKey: op(),
  });
  const input = {
    personId: person.id,
    category: 'allowance-race',
    occurredOn: singaporeToday(),
  };
  const original = claimAuthority(worker);
  let reads = 0;
  const changedPolicy = new ClaimService({
    ...original,
    subject: async (...args) => {
      if (++reads === 2)
        await as.publishPolicy(aa, {
          category: input.category,
          expectedVersion: 1,
          definition: {
            ...definition,
            monthly: { mode: 'limited', cents: 18000 },
          },
          operationKey: op(),
        });
      return original.subject(...args);
    },
  });
  await assert.rejects(
    changedPolicy.eligibility(wa, input),
    (e: any) => e.code === 'CLAIM_ELIGIBILITY_CHANGED' && e.status === 409
  );
  const retry = await ws.eligibility(wa, input);
  assert.equal(retry.buckets[0].availableCents, 18000);
  const draft = {
    purpose: 'Synthetic race',
    receipts: [
      {
        occurredOn: input.occurredOn,
        merchant: 'Synthetic',
        receiptNumber: 'race',
        originalCurrency: 'SGD',
        originalCents: 500,
        entryMode: 'manual',
        confirmedFields: true,
        attachmentIds: [],
      },
    ],
  };
  const created = await ws.create(wa, {
    personId: person.id,
    category: input.category,
    draft,
    operationKey: op(),
  });
  reads = 0;
  const changedQuota = new ClaimService({
    ...original,
    subject: async (...args) => {
      if (++reads === 2)
        await ws.submit(wa, {
          id: created.id,
          version: created.version,
          operationKey: op(),
        });
      return original.subject(...args);
    },
  });
  await assert.rejects(
    changedQuota.eligibility(wa, input),
    (e: any) => e.code === 'CLAIM_ELIGIBILITY_CHANGED' && e.status === 409
  );
  const after = await ws.eligibility(wa, input);
  assert.equal(after.buckets[0].availableCents, 17500);
  assert.equal(after.buckets[1].reservedCents, 500);
});

test('quota corruption blocks a submitted claim decision without altering audit or other quotas', async () => {
  const { claimQuota, claimLedger, claimRequest } =
    await import('../src/config/db/hr-claim-schema');
  const { and, eq } = await import('drizzle-orm');
  await as.publishPolicy(aa, {
    category: 'quota-integrity',
    expectedVersion: 0,
    definition: {
      name: 'Quota integrity',
      currency: 'SGD',
      perClaim: { mode: 'unlimited' },
      monthly: { mode: 'unlimited' },
      yearly: { mode: 'unlimited' },
      prorate: false,
      receiptRequired: false,
      mode: 'receipt',
    },
    operationKey: op(),
  });
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'quota-integrity',
    operationKey: op(),
    draft: {
      purpose: 'Synthetic quota integrity',
      receipts: [
        {
          occurredOn: singaporeToday(),
          merchant: 'Quota',
          receiptNumber: 'QUOTA-INTEGRITY',
          originalCurrency: 'SGD',
          originalCents: 100,
          entryMode: 'manual',
          confirmedFields: true,
          attachmentIds: [],
        },
      ],
    },
  });
  const submitted: any = await ws.submit(wa, {
    id: created.id,
    version: created.version,
    operationKey: op(),
  });
  const [before] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, created.id));
  const reservations = JSON.parse(before.reservationJson);
  assert.equal(reservations.length, 2);
  await db()
    .delete(claimQuota)
    .where(
      and(
        eq(claimQuota.companyId, company.id),
        eq(claimQuota.id, reservations[0].quotaId)
      )
    );
  const untouched = (
    await db()
      .select()
      .from(claimQuota)
      .where(eq(claimQuota.id, reservations[1].quotaId))
  )[0];
  const ledgerBefore = await db()
    .select()
    .from(claimLedger)
    .where(eq(claimLedger.requestId, created.id));
  await assert.rejects(
    as.decide(aa, {
      id: created.id,
      version: submitted.version,
      decision: 'approve',
      reason: 'Synthetic review',
      operationKey: op(),
    }),
    /CLAIM_QUOTA_CORRUPT/
  );
  const { createHmac } = await import('node:crypto');
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const claims = await import('../src/routes/api/hr/claims');
  const token = op();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: 'owner',
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const cookieValue = `${cookieName}=${encodeURIComponent(token + '.' + createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64'))}`;
  const response = await claims.POST({
    request: new Request('http://localhost:3000/api/hr/claims', {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        cookie: cookieValue,
      },
      body: JSON.stringify({
        companyId: company.id,
        action: 'decide',
        input: {
          id: created.id,
          version: submitted.version,
          decision: 'approve',
          reason: 'Synthetic review',
          operationKey: op(),
        },
      }),
    }),
  });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).message, 'CLAIM_QUOTA_CORRUPT');
  assert.equal((await ws.detail(wa, created.id)).status, 'submitted');
  assert.deepEqual(
    (
      await db()
        .select()
        .from(claimQuota)
        .where(eq(claimQuota.id, reservations[1].quotaId))
    )[0],
    untouched
  );
  assert.equal(
    (
      await db()
        .select()
        .from(claimLedger)
        .where(eq(claimLedger.requestId, created.id))
    ).length,
    ledgerBefore.length
  );
});

async function quotaFixture(
  category: string,
  suffix: string,
  cents = 100,
  monthly: any = { mode: 'unlimited' }
) {
  await as.publishPolicy(aa, {
    category,
    expectedVersion: 0,
    definition: {
      name: 'Synthetic ' + category,
      currency: 'SGD',
      perClaim: { mode: 'unlimited' },
      monthly,
      yearly: { mode: 'unlimited' },
      prorate: false,
      receiptRequired: false,
      mode: 'receipt',
    },
    operationKey: op(),
  });
  const make = async (number: string, amount: number) =>
    ws.create(wa, {
      personId: person.id,
      category,
      operationKey: op(),
      draft: {
        purpose: 'Synthetic quota ' + suffix,
        receipts: [
          {
            occurredOn: singaporeToday(),
            merchant: 'Synthetic ' + suffix,
            receiptNumber: number,
            originalCurrency: 'SGD',
            originalCents: amount,
            entryMode: 'manual',
            confirmedFields: true,
            attachmentIds: [],
          },
        ],
      },
    });
  const created: any = await make('Q-' + suffix, cents);
  return { created, make };
}

test('quota snapshot corruption fails closed and unlimited withdrawal releases its two reservations', async () => {
  const { claimRequest, claimQuota, claimLedger } =
    await import('../src/config/db/hr-claim-schema');
  const { eq } = await import('drizzle-orm');
  const { created } = await quotaFixture('quota-snapshot', 'snapshot', 111);
  const submitted: any = await ws.submit(wa, {
    id: created.id,
    version: created.version,
    operationKey: op(),
  });
  const [row] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, created.id));
  const valid = JSON.parse(row.reservationJson);
  for (const corrupt of [
    '[]',
    '{',
    JSON.stringify([{ ...valid[0], amountCents: 101 }, valid[1]]),
    JSON.stringify([{ ...valid[0], quotaId: 'wrong' }, valid[1]]),
    JSON.stringify([valid[0], valid[0]]),
  ]) {
    await db()
      .update(claimRequest)
      .set({ reservationJson: corrupt })
      .where(eq(claimRequest.id, created.id));
    await assert.rejects(
      as.decide(aa, {
        id: created.id,
        version: submitted.version,
        decision: 'approve',
        reason: 'Review',
        operationKey: op(),
      }),
      /CLAIM_QUOTA_CORRUPT/
    );
    await assert.rejects(
      as.decide(aa, {
        id: created.id,
        version: submitted.version,
        decision: 'reject',
        reason: 'Review',
        operationKey: op(),
      }),
      /CLAIM_QUOTA_CORRUPT/
    );
    await assert.rejects(
      ws.decide(wa, {
        id: created.id,
        version: submitted.version,
        decision: 'withdraw',
        reason: 'Withdraw',
        operationKey: op(),
      }),
      /CLAIM_QUOTA_CORRUPT/
    );
    assert.equal((await ws.detail(wa, created.id)).status, 'submitted');
  }
  await db()
    .update(claimRequest)
    .set({ reservationJson: row.reservationJson })
    .where(eq(claimRequest.id, created.id));
  const withdrawn: any = await ws.decide(wa, {
    id: created.id,
    version: submitted.version,
    decision: 'withdraw',
    reason: 'Withdraw',
    operationKey: op(),
  });
  assert.equal((await ws.detail(wa, withdrawn.id)).status, 'withdrawn');
  for (const reservation of valid) {
    const [quota] = await db()
      .select()
      .from(claimQuota)
      .where(eq(claimQuota.id, reservation.quotaId));
    assert.equal(quota.reservedCents, 0);
    assert.equal(quota.spentCents, 0);
  }
  assert.equal(
    (
      await db()
        .select()
        .from(claimLedger)
        .where(eq(claimLedger.requestId, created.id))
    ).filter((x: any) => x.action === 'release').length,
    2
  );
});

test('quota ledger corruption blocks approval reversal and restored evidence permits one atomic reversal', async () => {
  const { claimRequest, claimQuota, claimLedger } =
    await import('../src/config/db/hr-claim-schema');
  const { eq, and } = await import('drizzle-orm');
  const { created } = await quotaFixture('quota-void', 'void', 122);
  const submitted: any = await ws.submit(wa, {
    id: created.id,
    version: created.version,
    operationKey: op(),
  });
  const approved: any = await as.decide(aa, {
    id: created.id,
    version: submitted.version,
    decision: 'approve',
    reason: 'Review',
    operationKey: op(),
  });
  const [row] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, created.id));
  const reservations = JSON.parse(row.reservationJson);
  const [entry] = await db()
    .select()
    .from(claimLedger)
    .where(
      and(
        eq(claimLedger.requestId, created.id),
        eq(claimLedger.quotaId, reservations[0].quotaId),
        eq(claimLedger.action, 'consume')
      )
    );
  await db().delete(claimLedger).where(eq(claimLedger.id, entry.id));
  await assert.rejects(
    as.voidUnpaidApproval(aa, {
      id: created.id,
      version: approved.version,
      reason: 'Reverse',
      operationKey: op(),
    }),
    /CLAIM_QUOTA_CORRUPT/
  );
  assert.equal((await ws.detail(wa, created.id)).status, 'approved');
  for (const reservation of reservations) {
    const [quota] = await db()
      .select()
      .from(claimQuota)
      .where(eq(claimQuota.id, reservation.quotaId));
    assert.equal(quota.spentCents, 122);
  }
  await db().insert(claimLedger).values(entry);
  const attempts = await Promise.allSettled([
    as.voidUnpaidApproval(aa, {
      id: created.id,
      version: approved.version,
      reason: 'Reverse',
      operationKey: op(),
    }),
    as.voidUnpaidApproval(aa, {
      id: created.id,
      version: approved.version,
      reason: 'Reverse',
      operationKey: op(),
    }),
  ]);
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal((await ws.detail(wa, created.id)).status, 'withdrawn');
  for (const reservation of reservations) {
    const [quota] = await db()
      .select()
      .from(claimQuota)
      .where(eq(claimQuota.id, reservation.quotaId));
    assert.equal(quota.reservedCents, 0);
    assert.equal(quota.spentCents, 0);
  }
  assert.equal(
    (
      await db()
        .select()
        .from(claimLedger)
        .where(eq(claimLedger.requestId, created.id))
    ).filter((x: any) => x.action === 'reverse_consumption').length,
    2
  );
});

test('concurrent claims cannot exceed configured monthly quota', async () => {
  const { claimQuota } = await import('../src/config/db/hr-claim-schema');
  const { eq, and } = await import('drizzle-orm');
  const { created, make } = await quotaFixture(
    'quota-concurrent',
    'concurrent',
    127,
    { mode: 'limited', cents: 150 }
  );
  const second: any = await make('Q-concurrent-2', 83);
  const attempts = await Promise.allSettled([
    ws.submit(wa, {
      id: created.id,
      version: created.version,
      operationKey: op(),
    }),
    ws.submit(wa, {
      id: second.id,
      version: second.version,
      operationKey: op(),
    }),
  ]);
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  const failed = attempts.find(
    (x) => x.status === 'rejected'
  ) as PromiseRejectedResult;
  assert.match(String(failed.reason), /QUOTA_EXCEEDED/);
  const rows = await db()
    .select()
    .from(claimQuota)
    .where(
      and(
        eq(claimQuota.companyId, company.id),
        eq(claimQuota.personId, person.id),
        eq(claimQuota.category, 'quota-concurrent')
      )
    );
  assert.equal(rows.length, 2);
  assert.ok([83, 127].includes(rows[0].reservedCents));
  assert.equal(rows[0].reservedCents, rows[1].reservedCents);
  assert.equal(rows[0].spentCents, 0);
});

test('quota missing reserve ledger blocks review and withdrawal until evidence is restored', async () => {
  const { claimRequest, claimQuota, claimLedger } =
    await import('../src/config/db/hr-claim-schema');
  const { eq, and } = await import('drizzle-orm');
  const { created } = await quotaFixture('quota-ledger', 'ledger', 131);
  const submitted: any = await ws.submit(wa, {
    id: created.id,
    version: created.version,
    operationKey: op(),
  });
  const [row] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, created.id));
  const reservations = JSON.parse(row.reservationJson);
  const [entry] = await db()
    .select()
    .from(claimLedger)
    .where(
      and(
        eq(claimLedger.requestId, created.id),
        eq(claimLedger.quotaId, reservations[0].quotaId),
        eq(claimLedger.action, 'reserve')
      )
    );
  await db().delete(claimLedger).where(eq(claimLedger.id, entry.id));
  for (const decision of ['approve', 'reject'] as const)
    await assert.rejects(
      as.decide(aa, {
        id: created.id,
        version: submitted.version,
        decision,
        reason: 'Review',
        operationKey: op(),
      }),
      /CLAIM_QUOTA_CORRUPT/
    );
  await assert.rejects(
    ws.decide(wa, {
      id: created.id,
      version: submitted.version,
      decision: 'withdraw',
      reason: 'Withdraw',
      operationKey: op(),
    }),
    /CLAIM_QUOTA_CORRUPT/
  );
  assert.equal((await ws.detail(wa, created.id)).status, 'submitted');
  await db().insert(claimLedger).values(entry);
  const rejected: any = await as.decide(aa, {
    id: created.id,
    version: submitted.version,
    decision: 'reject',
    reason: 'Review',
    operationKey: op(),
  });
  assert.equal((await ws.detail(wa, rejected.id)).status, 'rejected');
  for (const r of reservations) {
    const [quota] = await db()
      .select()
      .from(claimQuota)
      .where(eq(claimQuota.id, r.quotaId));
    assert.equal(quota.reservedCents, 0);
    assert.equal(quota.spentCents, 0);
  }
});

test('quota changed after approval authorization fails atomically', async () => {
  const { claimRequest, claimQuota, claimLedger } =
    await import('../src/config/db/hr-claim-schema');
  const { eq } = await import('drizzle-orm');
  const { created } = await quotaFixture('quota-race', 'race', 137);
  const submitted: any = await ws.submit(wa, {
    id: created.id,
    version: created.version,
    operationKey: op(),
  });
  const [row] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, created.id));
  const reservations = JSON.parse(row.reservationJson);
  const before = await db()
    .select()
    .from(claimLedger)
    .where(eq(claimLedger.requestId, created.id));
  const authority = claimAuthority(admin);
  const raced = new ClaimService({
    ...authority,
    subject: async (actor, pid) => {
      const value = await authority.subject(actor, pid);
      await db()
        .delete(claimQuota)
        .where(eq(claimQuota.id, reservations[0].quotaId));
      return value;
    },
  });
  await assert.rejects(
    raced.decide(aa, {
      id: created.id,
      version: submitted.version,
      decision: 'approve',
      reason: 'Review',
      operationKey: op(),
    }),
    /CLAIM_QUOTA_CORRUPT/
  );
  assert.equal((await ws.detail(wa, created.id)).status, 'submitted');
  assert.equal(
    (
      await db()
        .select()
        .from(claimLedger)
        .where(eq(claimLedger.requestId, created.id))
    ).length,
    before.length
  );
  const [remaining] = await db()
    .select()
    .from(claimQuota)
    .where(eq(claimQuota.id, reservations[1].quotaId));
  assert.equal(remaining.reservedCents, 137);
  assert.equal(remaining.spentCents, 0);
});

test('quota terminal ledger contradicting submitted state blocks decision', async () => {
  const { claimRequest, claimQuota, claimLedger } =
    await import('../src/config/db/hr-claim-schema');
  const { eq } = await import('drizzle-orm');
  const { created } = await quotaFixture('quota-terminal', 'terminal', 149);
  const submitted: any = await ws.submit(wa, {
    id: created.id,
    version: created.version,
    operationKey: op(),
  });
  const [row] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, created.id));
  const reservations = JSON.parse(row.reservationJson);
  const fake = {
    id: op(),
    companyId: company.id,
    requestId: created.id,
    quotaId: reservations[0].quotaId,
    action: 'release',
    reservedDelta: -149,
    spentDelta: 0,
    createdAt: Date.now(),
  };
  await db().insert(claimLedger).values(fake);
  await assert.rejects(
    as.decide(aa, {
      id: created.id,
      version: submitted.version,
      decision: 'approve',
      reason: 'Review',
      operationKey: op(),
    }),
    /CLAIM_QUOTA_CORRUPT/
  );
  assert.equal((await ws.detail(wa, created.id)).status, 'submitted');
  const [quota] = await db()
    .select()
    .from(claimQuota)
    .where(eq(claimQuota.id, reservations[0].quotaId));
  assert.equal(quota.reservedCents, 149);
  assert.equal(quota.spentCents, 0);
  await db().delete(claimLedger).where(eq(claimLedger.id, fake.id));
  const result: any = await as.decide(aa, {
    id: created.id,
    version: submitted.version,
    decision: 'reject',
    reason: 'Review',
    operationKey: op(),
  });
  assert.equal((await ws.detail(wa, result.id)).status, 'rejected');
});

test('mileage uses frozen server rates and refuses inconsistent drafts before reserving quota', async () => {
  const { eq } = await import('drizzle-orm');
  const { claimRequest, claimLedger } =
    await import('../src/config/db/hr-claim-schema');
  const definition = {
    name: 'Mileage',
    currency: 'SGD',
    mode: 'mileage',
    mileageRateCentsPerKm: 57,
    perClaim: { mode: 'unlimited' },
    monthly: { mode: 'unlimited' },
    yearly: { mode: 'unlimited' },
    prorate: false,
    receiptRequired: false,
  };
  await as.publishPolicy(aa, {
    category: 'mileage_test',
    expectedVersion: 0,
    definition,
    operationKey: op(),
  });
  const draft = {
    purpose: 'Customer visit',
    receipts: [],
    mileage: {
      meters: 12500,
      occurredOn: singaporeToday(),
      route: 'Office to site',
    },
  };
  await assert.rejects(
    ws.create(wa, {
      personId: person.id,
      category: 'mileage_test',
      draft,
      amountCents: 1,
      operationKey: op(),
    })
  );
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'mileage_test',
    draft,
    operationKey: op(),
  });
  let [row] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, created.id));
  assert.equal(row.amountCents, 713); // 12.5 km × 57 cents, half up
  for (const changed of [
    { amountCents: 1 },
    { currency: 'USD' },
    { bucketMonth: '2025-01' },
  ]) {
    await db()
      .update(claimRequest)
      .set(changed)
      .where(eq(claimRequest.id, created.id));
    await assert.rejects(
      ws.submit(wa, {
        id: created.id,
        version: created.version,
        operationKey: op(),
      }),
      /CLAIM_DRAFT_INCONSISTENT/
    );
    assert.equal(
      (
        await db()
          .select()
          .from(claimLedger)
          .where(eq(claimLedger.requestId, created.id))
      ).length,
      0
    );
    await db()
      .update(claimRequest)
      .set({
        amountCents: 713,
        currency: 'SGD',
        bucketMonth: singaporeToday().slice(0, 7),
      })
      .where(eq(claimRequest.id, created.id));
  }
  await as.publishPolicy(aa, {
    category: 'mileage_test',
    expectedVersion: 1,
    definition: { ...definition, mileageRateCentsPerKm: 80 },
    operationKey: op(),
  });
  await assert.rejects(
    ws.submit(wa, {
      id: created.id,
      version: created.version,
      operationKey: op(),
    }),
    /POLICY_UPDATED_REVIEW_REQUIRED/
  );
  const refreshed: any = await ws.refreshPolicy(wa, {
    id: created.id,
    version: created.version,
    operationKey: op(),
  });
  [row] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, created.id));
  assert.equal(row.amountCents, 1000);
  // Simulate a stale writer changing the stored amount between calculation and commit.
  const raced: any = new ClaimService(claimAuthority(worker));
  const getSnapshot = raced.policySnapshot.bind(raced);
  raced.policySnapshot = async (...args: any[]) => {
    const value = await getSnapshot(...args);
    await db()
      .update(claimRequest)
      .set({ amountCents: 999 })
      .where(eq(claimRequest.id, created.id));
    return value;
  };
  await assert.rejects(
    raced.submit(wa, {
      id: created.id,
      version: refreshed.version,
      operationKey: op(),
    }),
    /CLAIM_DRAFT_INCONSISTENT/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(claimLedger)
        .where(eq(claimLedger.requestId, created.id))
    ).length,
    0
  );
  await db()
    .update(claimRequest)
    .set({ amountCents: 1000 })
    .where(eq(claimRequest.id, created.id));
  const submitted: any = await ws.submit(wa, {
    id: created.id,
    version: refreshed.version,
    operationKey: op(),
  });
  await as.publishPolicy(aa, {
    category: 'mileage_test',
    expectedVersion: 2,
    definition: { ...definition, mileageRateCentsPerKm: 90 },
    operationKey: op(),
  });
  const approved: any = await as.decide(aa, {
    id: created.id,
    version: submitted.version,
    decision: 'approve',
    reason: 'Reviewed',
    operationKey: op(),
  });
  [row] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, created.id));
  assert.equal(row.status, 'approved');
  assert.equal(row.amountCents, 1000);
  assert.equal(row.version, approved.version);
  const finance = await getContext('finance', company.id);
  const { preparePayrollClaimSources } =
    await import('../src/modules/hr/payroll-settlement/claim-sources');
  const payroll = await preparePayrollClaimSources(finance, person.id, [
    created.id,
  ]);
  assert.equal(payroll.snapshots[0].amountCents, 1000);
});

test('foreign receipt retains the confirmed minor-unit conversion for independent review', async () => {
  await as.publishPolicy(aa, {
    category: 'synthetic-fx',
    expectedVersion: 0,
    definition: {
      name: 'Foreign receipt',
      currency: 'SGD',
      perClaim: { mode: 'unlimited' },
      monthly: { mode: 'unlimited' },
      yearly: { mode: 'unlimited' },
      prorate: false,
      receiptRequired: false,
      mode: 'receipt',
    },
    operationKey: op(),
  });
  const { editedDraft } = await import('../src/blocks/hr/claims/edit-draft');
  const entry = {
    occurredOn: singaporeToday(),
    merchant: 'Synthetic foreign receipt',
    receiptNumber: 'FX-SYNTHETIC',
    originalCurrency: 'JPY',
    originalCents: 0,
    entryMode: 'manual' as const,
    confirmedFields: true,
    attachmentIds: [],
  };
  const draft = editedDraft(
    { purpose: 'Foreign expense', receipts: [] },
    'Foreign expense',
    [
      {
        receipt: entry,
        amount: '1500',
        fxSource: '100',
        fxTarget: '0.90',
        fxReference: 'Synthetic rate',
        fxConfirmed: true,
      },
    ],
    'SGD'
  );
  assert.ok(draft);
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'synthetic-fx',
    draft,
    operationKey: op(),
  });
  const submitted: any = await ws.submit(wa, {
    id: created.id,
    version: created.version,
    operationKey: op(),
  });
  const detail: any = await as.detail(aa, created.id);
  assert.equal(detail.amountCents, 1350);
  assert.equal(detail.currency, 'SGD');
  assert.deepEqual(detail.draft.receipts[0], draft.receipts[0]);
  await assert.rejects(() =>
    ws.decide(wa, {
      id: created.id,
      version: submitted.version,
      decision: 'approve',
      reason: 'No self review',
      operationKey: op(),
    })
  );
  await assert.rejects(() =>
    new ClaimService(claimAuthority(foreign)).detail(
      { companyId: foreignCompany.id, userId: 'foreign' },
      created.id
    )
  );
  await as.decide(aa, {
    id: created.id,
    version: submitted.version,
    decision: 'approve',
    reason: 'Synthetic review',
    operationKey: op(),
  });
  assert.equal((await ws.detail(wa, created.id)).status, 'approved');

  // Exercise the existing gated payroll path using this actual approved FX claim.
  const priorGate = process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
  process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = 'true';
  try {
    const { eq } = await import('drizzle-orm');
    const { monthlyPayrollPolicy } =
      await import('./helpers/hr-payroll-policy-fixture');
    const { payrollSettlementCommand: payroll, getPayrollSettlement } =
      await import('../src/modules/hr/payroll-settlement');
    const { operationsCommand } = await import('../src/modules/hr/operations');
    const { claimRequest, claimPaymentAllocation } =
      await import('../src/config/db/hr-claim-schema');
    const maker = await getContext('finance', company.id);
    await db().insert(user).values({
      id: 'fx-payroll-checker',
      name: 'Synthetic payroll checker',
      email: 'fx-payroll-checker@claim.example',
    });
    await coreCommand(admin, 'member.save', {
      email: 'fx-payroll-checker@claim.example',
      role: 'finance',
      active: true,
    });
    const checker = await getContext('fx-payroll-checker', company.id);
    const definition = monthlyPayrollPolicy();
    definition.effectiveFrom = '2020-01-01';
    const policy: any = await payroll(admin, 'policy.save', {
      personId: person.id,
      definition,
      idempotencyKey: op(),
    });
    await payroll(admin, 'policy.publish', {
      id: policy.id,
      version: policy.version,
      expectedLatestPublishedId: null,
      confirmedApplicable: true,
      idempotencyKey: op(),
    });
    const intent = {
      personId: person.id,
      period: singaporeToday().slice(0, 7),
      timeSelection: 'all_approved_in_period',
      quantityStatementIds: [],
      absenceDays: [],
      manualLines: [],
      claimRequestIds: [created.id],
      employeeNote: 'Synthetic FX payroll',
      managementNote: 'Synthetic private note',
    };
    const preview: any = await payroll(maker, 'preview', { intent });
    assert.equal(preview.status, 'ready', JSON.stringify(preview.issues));
    assert.equal(
      preview.lines.items.filter(
        (x: any) => x.category === 'reimbursement' && x.amountCents === 1350
      ).length,
      1
    );
    const draft: any = await payroll(maker, 'draft.create', {
      intent,
      expectedSourceFingerprint: preview.sourceFingerprint,
      expectedIntentFingerprint: preview.intentFingerprint,
      idempotencyKey: op(),
    });
    const draftDetail: any = await getPayrollSettlement(maker, {
      view: 'payroll',
      id: draft.id,
      scope: 'management',
    });
    const approval = {
      id: draft.id,
      version: draftDetail.version,
      calculationId: draftDetail.calculationId,
      expectedSourceFingerprint: draftDetail.sourceFingerprint,
      reason: 'Synthetic independent review',
      idempotencyKey: op(),
    };
    await assert.rejects(() => payroll(maker, 'approve', approval));
    await payroll(checker, 'approve', approval);
    const approved: any = await getPayrollSettlement(maker, {
      view: 'payroll',
      id: draft.id,
      scope: 'management',
    });
    const [reserved] = await db()
      .select()
      .from(claimRequest)
      .where(eq(claimRequest.id, created.id));
    assert.equal(reserved.allocatedCents, 1350);
    assert.equal(reserved.paidCents, 0);
    await assert.rejects(() => payroll(maker, 'preview', { intent }));
    const mine = {
      id: draft.id,
      scope: 'mine',
      settlementRepresentation: 'published_financial_v4',
    };
    await assert.rejects(() =>
      getPayrollSettlement(worker, { ...mine, view: 'payroll' })
    );
    await payroll(admin, 'publication.publish', {
      id: draft.id,
      version: approved.version,
      calculationId: approved.calculationId,
      expectedLatestPublicationId: null,
      confirmedRelease: true,
      idempotencyKey: op(),
    });
    const ownLines: any = await getPayrollSettlement(worker, {
      ...mine,
      view: 'lines',
    });
    assert.equal(
      ownLines.items.filter(
        (x: any) => x.category === 'reimbursement' && x.amountCents === 1350
      ).length,
      1
    );
    assert.ok(ownLines.items.every((x: any) => x.managementReason === null));
    const current: any = await getPayrollSettlement(maker, {
      view: 'payroll',
      id: draft.id,
      scope: 'management',
    });
    const pay = {
      payrollId: draft.id,
      version: current.version,
      amountCents: preview.totals.netCents,
      paidOn: singaporeToday(),
      method: 'cash',
      reference: 'Synthetic only',
      idempotencyKey: op(),
    };
    const payment: any = await operationsCommand(maker, 'payment.create', pay);
    assert.deepEqual(
      await operationsCommand(maker, 'payment.create', pay),
      payment
    );
    const [paid] = await db()
      .select()
      .from(claimRequest)
      .where(eq(claimRequest.id, created.id));
    const allocations = await db()
      .select()
      .from(claimPaymentAllocation)
      .where(eq(claimPaymentAllocation.requestId, created.id));
    assert.equal(paid.status, 'paid');
    assert.equal(paid.paidCents, 1350);
    assert.equal(paid.allocatedCents, 0);
    assert.equal(
      allocations.filter(
        (x: any) => x.state === 'paid' && x.evidenceId === payment.id
      ).length,
      1
    );
  } finally {
    if (priorGate === undefined)
      delete process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED;
    else process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED = priorGate;
  }
});

test('multiple receipts retain multiple distinct attachments through independent approval', async () => {
  await as.publishPolicy(aa, {
    category: 'multi-receipt-evidence',
    expectedVersion: 0,
    definition: {
      name: 'Multiple receipt evidence',
      currency: 'SGD',
      perClaim: { mode: 'unlimited' },
      monthly: { mode: 'unlimited' },
      yearly: { mode: 'unlimited' },
      prorate: false,
      receiptRequired: true,
      mode: 'receipt',
    },
    operationKey: op(),
  });
  const documents = [
    ['%PDF-1.7\nSynthetic A1\n%%EOF', '%PDF-1.7\nSynthetic A2\n%%EOF'],
    ['%PDF-1.7\nSynthetic B1\n%%EOF', '%PDF-1.7\nSynthetic B2\n%%EOF'],
  ];
  const draft = {
    purpose: 'Multiple synthetic receipts',
    receipts: documents.map((_, i) => ({
      occurredOn: singaporeToday(),
      merchant: `Synthetic ${i}`,
      receiptNumber: `MULTI-${i}`,
      originalCurrency: 'SGD',
      originalCents: 773197 + i,
      entryMode: 'manual',
      confirmedFields: true,
      attachmentIds: [] as string[],
    })),
  };
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'multi-receipt-evidence',
    draft,
    operationKey: op(),
  });
  let version = created.version;
  for (const [i, receiptDocuments] of documents.entries()) {
    for (const [j, document] of receiptDocuments.entries()) {
      const form = new FormData();
      form.set('companyId', company.id);
      form.set('requestId', created.id);
      form.set('clientUploadId', op());
      form.set(
        'file',
        new File([document], `receipt-${i}-${j}.pdf`, {
          type: 'application/pdf',
        })
      );
      const upload = await uploadClaimReceipt(worker, form);
      const added: any = await ws.addAttachment(wa, {
        id: created.id,
        version,
        uploadToken: upload.uploadToken,
        operationKey: op(),
      });
      version = added.version;
      draft.receipts[i].attachmentIds.push(added.attachmentId);
    }
  }
  const edited: any = await ws.edit(wa, {
    id: created.id,
    version,
    draft,
    operationKey: op(),
  });
  const submitted: any = await ws.submit(wa, {
    id: created.id,
    version: edited.version,
    operationKey: op(),
  });
  await assert.rejects(
    ws.decide(wa, {
      id: created.id,
      version: submitted.version,
      decision: 'approve',
      reason: 'Synthetic',
      operationKey: op(),
    })
  );
  await as.decide(aa, {
    id: created.id,
    version: submitted.version,
    decision: 'approve',
    reason: 'Synthetic',
    operationKey: op(),
  });
  const detail: any = await ws.detail(wa, created.id);
  assert.equal(detail.status, 'approved');
  assert.deepEqual(
    detail.draft.receipts.map((r: any) => r.attachmentIds),
    draft.receipts.map((r) => r.attachmentIds)
  );
  for (const [i, receipt] of draft.receipts.entries()) {
    assert.equal(receipt.attachmentIds.length, 2);
    for (const [j, attachmentId] of receipt.attachmentIds.entries()) {
      assert.equal(
        await (
          await downloadClaimReceipt(worker, created.id, attachmentId)
        ).text(),
        documents[i][j]
      );
      await assert.rejects(
        downloadClaimReceipt(other, created.id, attachmentId)
      );
      await assert.rejects(
        downloadClaimReceipt(foreign, created.id, attachmentId)
      );
    }
  }
});

test('proxy draft submission rejects a changed employee account and a concurrent rebind', async () => {
  const { hrMembership } = await import('../src/config/db/hr-core-schema');
  const { claimRequest, claimLedger } =
    await import('../src/config/db/hr-claim-schema');
  const { eq } = await import('drizzle-orm');
  for (const id of ['proxy-original', 'proxy-replacement', 'proxy-reviewer'])
    await db()
      .insert(user)
      .values({ id, name: id, email: `${id}@claim.example` });
  const subject = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic proxy employee',
    status: 'active',
  });
  await coreCommand(admin, 'employment.save', {
    personId: subject.id,
    employerName: 'Synthetic',
    jobTitle: 'Worker',
    startOn: '2020-01-01',
    status: 'active',
  });
  await coreCommand(admin, 'member.save', {
    email: 'proxy-original@claim.example',
    role: 'employee',
    personId: subject.id,
  });
  await coreCommand(admin, 'member.save', {
    email: 'proxy-reviewer@claim.example',
    role: 'hr',
  });
  await as.publishPolicy(aa, {
    category: 'proxy-rebind',
    expectedVersion: 0,
    definition: {
      name: 'Proxy rebind fixture',
      currency: 'SGD',
      perClaim: { mode: 'unlimited' },
      monthly: { mode: 'unlimited' },
      yearly: { mode: 'unlimited' },
      prorate: false,
      receiptRequired: false,
      mode: 'receipt',
    },
    operationKey: op(),
  });
  const draft = {
    purpose: 'Synthetic proxy claim',
    receipts: [
      {
        occurredOn: singaporeToday(),
        merchant: 'Proxy synthetic',
        receiptNumber: 'PROXY-REBIND',
        originalCurrency: 'SGD',
        originalCents: 397121,
        entryMode: 'manual',
        confirmedFields: true,
        attachmentIds: [],
      },
    ],
  };
  const created: any = await as.create(aa, {
    personId: subject.id,
    category: 'proxy-rebind',
    draft,
    operationKey: op(),
  });
  const [membership] = await db()
    .select()
    .from(hrMembership)
    .where(eq(hrMembership.personId, subject.id));
  const rebind = async (userId: string, version: number) =>
    db()
      .update(hrMembership)
      .set({ userId, version })
      .where(eq(hrMembership.id, membership.id));
  await rebind('proxy-replacement', membership.version + 1);
  await assert.rejects(
    as.submit(aa, {
      id: created.id,
      version: created.version,
      operationKey: op(),
    }),
    (e: any) => e.message === 'CLAIM_APPLICANT_CHANGED'
  );
  await rebind('proxy-original', membership.version + 2);
  const authority = claimAuthority(admin);
  const raced = new ClaimService({
    ...authority,
    async subject(actor, personId) {
      const result = await authority.subject(actor, personId);
      // Detect even a corrupted or legacy writer that fails to advance the version.
      await rebind('proxy-replacement', membership.version + 2);
      return result;
    },
  });
  const { AtomicGuardError } = await import('../src/core/db/atomic');
  const { claimErrorResponse } =
    await import('../src/server/hr/claim-error-response');
  let raceError: unknown;
  try {
    await raced.submit(aa, {
      id: created.id,
      version: created.version,
      operationKey: op(),
    });
    assert.fail('Concurrent account change must reject the submission');
  } catch (error) {
    raceError = error;
  }
  assert.ok(raceError instanceof AtomicGuardError);
  const response = claimErrorResponse(
    raceError,
    new Request('http://localhost/api/hr/claims')
  );
  assert.equal(response.status, 409);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await response.json(), {
    code: -1,
    message: 'CLAIM_STATE_CHANGED',
  });
  const [row] = await db()
    .select()
    .from(claimRequest)
    .where(eq(claimRequest.id, created.id));
  assert.equal(row.status, 'draft');
  assert.equal(row.applicantUserId, 'proxy-original');
  assert.equal(
    (
      await db()
        .select()
        .from(claimLedger)
        .where(eq(claimLedger.requestId, created.id))
    ).length,
    0
  );
  assert.equal(
    (await as.detail(aa, created.id)).capabilities.discardDraft,
    true
  );
  assert.equal((await as.detail(aa, created.id)).capabilities.submit, false);
  const form = new FormData();
  form.set('companyId', company.id);
  form.set('requestId', created.id);
  form.set('clientUploadId', op());
  form.set(
    'file',
    new File(['%PDF-1.7\nProxy synthetic\n%%EOF'], 'proxy.pdf', {
      type: 'application/pdf',
    })
  );
  const uploaded = await uploadClaimReceipt(admin, form);
  const input = {
    id: created.id,
    version: created.version,
    reason: 'Employee account changed',
    operationKey: op(),
  };
  await assert.rejects(as.discardDraft(aa, input));
  await assert.rejects(
    new ClaimService(claimAuthority(other)).discardDraft(
      { companyId: company.id, userId: 'other' },
      input
    )
  );
  await assert.rejects(
    new ClaimService(claimAuthority(foreign)).discardDraft(
      { companyId: foreignCompany.id, userId: 'foreign' },
      input
    )
  );
  const removed: any = await as.discardUpload(aa, {
    id: created.id,
    version: created.version,
    uploadToken: uploaded.uploadToken,
    operationKey: op(),
  });
  const finalInput = { ...input, version: removed.version, operationKey: op() };
  const discarded: any = await as.discardDraft(aa, finalInput);
  assert.deepEqual(await as.discardDraft(aa, finalInput), discarded);
  const history: any = await as.detail(aa, created.id);
  assert.equal(history.status, 'withdrawn');
  assert.equal(history.capabilities.discardDraft, false);
  assert.equal(
    history.history.some(
      (entry: any) =>
        entry.action === 'draft.discard' && entry.reason === input.reason
    ),
    true
  );
  const replacement: any = await as.create(aa, {
    personId: subject.id,
    category: 'proxy-rebind',
    draft,
    predecessorId: created.id,
    operationKey: op(),
  });
  assert.equal(
    (await as.detail(aa, replacement.id)).applicantUserId,
    'proxy-replacement'
  );
  const submitted: any = await as.submit(aa, {
    id: replacement.id,
    version: replacement.version,
    operationKey: op(),
  });
  const reviewer = await getContext('proxy-reviewer', company.id);
  const independent = new ClaimService(claimAuthority(reviewer));
  await independent.decide(
    { companyId: company.id, userId: 'proxy-reviewer' },
    {
      id: replacement.id,
      version: submitted.version,
      decision: 'approve',
      reason: 'Reviewed',
      operationKey: op(),
    }
  );
  assert.equal((await as.detail(aa, replacement.id)).status, 'approved');
});

test('linked receipt cannot be removed until an audited draft edit unlinks it', async () => {
  const { claimAttachment } = await import('../src/config/db/hr-claim-schema');
  const { eq } = await import('drizzle-orm');
  await as.publishPolicy(aa, {
    category: 'unlink-fixture',
    expectedVersion: 0,
    definition: {
      name: 'Synthetic unlink',
      currency: 'SGD',
      perClaim: { mode: 'unlimited' },
      monthly: { mode: 'unlimited' },
      yearly: { mode: 'unlimited' },
      prorate: false,
      receiptRequired: false,
      mode: 'receipt',
    },
    operationKey: op(),
  });
  const content = {
    purpose: 'Unlink synthetic file',
    receipts: [
      {
        occurredOn: singaporeToday(),
        merchant: 'Synthetic unlink vendor',
        receiptNumber: 'UNLINK-001',
        originalCurrency: 'SGD',
        originalCents: 712321,
        entryMode: 'manual' as const,
        confirmedFields: true,
        attachmentIds: [] as string[],
      },
    ],
  };
  const created: any = await ws.create(wa, {
    personId: person.id,
    category: 'unlink-fixture',
    draft: content,
    operationKey: op(),
  });
  const form = new FormData();
  form.set('companyId', company.id);
  form.set('requestId', created.id);
  form.set('clientUploadId', op());
  form.set(
    'file',
    new File(['%PDF-1.7\nUnlink synthetic\n%%EOF'], 'unlink.pdf', {
      type: 'application/pdf',
    })
  );
  const upload = await uploadClaimReceipt(worker, form);
  const added: any = await ws.addAttachment(wa, {
    id: created.id,
    version: created.version,
    uploadToken: upload.uploadToken,
    operationKey: op(),
  });
  content.receipts[0].attachmentIds.push(added.attachmentId);
  const linked: any = await ws.edit(wa, {
    id: created.id,
    version: added.version,
    draft: content,
    operationKey: op(),
  });
  await assert.rejects(
    ws.removeAttachment(wa, {
      id: created.id,
      version: linked.version,
      attachmentId: added.attachmentId,
      operationKey: op(),
    }),
    (e: any) => e.code === 'ATTACHMENT_IN_USE'
  );
  const { unlinkClaimAttachment } =
    await import('../src/blocks/hr/claims/unlink');
  const updated = unlinkClaimAttachment(content, added.attachmentId)!;
  const unlinked: any = await ws.edit(wa, {
    id: created.id,
    version: linked.version,
    draft: updated,
    operationKey: op(),
  });
  assert.equal(
    (await ws.detail(wa, created.id)).attachments[0].state,
    'active'
  );
  const removed: any = await ws.removeAttachment(wa, {
    id: created.id,
    version: unlinked.version,
    attachmentId: added.attachmentId,
    operationKey: op(),
  });
  assert.ok(removed.version > linked.version);
  const [file] = await db()
    .select()
    .from(claimAttachment)
    .where(eq(claimAttachment.id, added.attachmentId));
  assert.equal(file.state, 'removed');
  assert.ok((await readFile(filePath(file.storageKey))).length > 0);
});
