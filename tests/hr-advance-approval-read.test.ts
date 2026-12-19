import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-advance-proof-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  AUTH_SECRET: 'synthetic-test-only-key',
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
const useD1 = process.env.HR_APPROVAL_READ_D1 === '1';
const dispose = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user } = await import('../src/config/db/schema');
const { hrMembership } = await import('../src/config/db/hr-core-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const { operationsCommand } = await import('../src/modules/hr/operations');
const { readAdvanceApproval } =
  await import('../src/modules/hr/advance-approval-read');
const { hrDictionary, hrTextKey } =
  await import('../src/server/hr/localized-text');
const { localizeHrError } = await import('../src/server/hr/error-localization');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, useD1 ? undefined : db());
});

test('approval history labels and missing-advance error are localized', () => {
  const labels = [
    'title',
    'note',
    'reviewer',
    'time',
    'amount',
    'reason',
    'none',
    'loading',
    'error',
    'retry',
  ];
  const error = 'Advance not found in this company.';
  for (const locale of [
    'en',
    'zh',
    'bn',
    'ms',
    'th',
    'hi',
    'ta',
    'my',
  ] as const) {
    const dictionary = hrDictionary(locale);
    for (const label of labels)
      assert.ok(
        dictionary[`hr.advanceApprovalHistory.${label}`]?.trim(),
        `${locale} ${label}`
      );
    const expected = dictionary[hrTextKey(error)];
    assert.ok(expected?.trim(), locale);
    assert.equal(localizeHrError(new Error(error), locale), expected);
    if (locale !== 'en') assert.notEqual(expected, error);
  }
});

test('approval history is company-scoped and finance-only, and distinguishes no approval', async () => {
  for (const id of ['owner', 'other', 'reviewer', 'employee'])
    await db()
      .insert(user)
      .values({ id, name: `Synthetic ${id}`, email: `${id}@example.test` });
  const company = await createCompany('owner', { name: 'Synthetic company' });
  const another = await createCompany('other', { name: 'Other company' });
  const admin = await getContext('owner', company.id);
  const other = await getContext('other', another.id);
  const person: any = await coreCommand(admin, 'person.save', {
    fullName: 'Synthetic worker',
  });
  const time = Date.now();
  for (const [id, role, personId] of [
    ['reviewer', 'finance', null],
    ['employee', 'employee', person.id],
  ] as const)
    await db()
      .insert(hrMembership)
      .values({
        id: `member-${id}`,
        companyId: company.id,
        userId: id,
        personId,
        role,
        active: true,
        version: 1,
        createdAt: time,
        updatedAt: time,
      });
  const reviewer = await getContext('reviewer', company.id);
  const employee = await getContext('employee', company.id);
  const a = await operationsCommand(admin, 'advance.create', {
    personId: person.id,
    amountCents: 12345,
    occurredOn: '2035-01-01',
    reason: 'Synthetic advance',
    idempotencyKey: 'proof-create-1',
  });
  assert.equal((await readAdvanceApproval(admin, a.id)).approval, null);
  await operationsCommand(reviewer, 'advance.approve', {
    id: a.id,
    version: 1,
    reason: 'Reviewed synthetic evidence',
    idempotencyKey: 'proof-approve-1',
  });
  const proof = (await readAdvanceApproval(admin, a.id)).approval!;
  assert.equal(proof.amountCents, 12345);
  assert.equal(proof.currency, 'SGD');
  assert.equal(proof.reviewerName, 'Synthetic reviewer');
  assert.equal(proof.reason, 'Reviewed synthetic evidence');
  assert.ok(proof.approvedAt > 0);
  assert.equal(
    (await readAdvanceApproval(reviewer, a.id)).approval?.approvedBy,
    'reviewer'
  );
  await assert.rejects(
    readAdvanceApproval(employee, a.id),
    /Permission denied/
  );
  await assert.rejects(
    readAdvanceApproval(other, a.id),
    /not found in this company/
  );
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, reviewer.membershipId));
  await assert.rejects(readAdvanceApproval(reviewer, a.id), /access denied/i);
});
