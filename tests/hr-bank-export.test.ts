import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';
import { and, eq } from 'drizzle-orm';

import type { HrContext } from '../src/config/hr/types';
import {
  checkerFor,
  independentChecker,
} from './helpers/hr-independent-checker';
import { cleanupHrTest } from './helpers/hr-test-cleanup';

const directory = await mkdtemp(join(tmpdir(), 'workpass-bank-export-'));
const isolatedDatabaseUrl = `file:${directory}/test.db`;
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: isolatedDatabaseUrl,
  AUTH_SECRET: 'isolated-bank-export-auth-secret',
  CONFIG_ENCRYPTION_KEY:
    'isolated-bank-export-encryption-key-not-for-production',
  NODE_ENV: 'test',
  VITE_APP_URL: 'http://localhost:3000',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=./src/config/db/schema.sqlite.ts',
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
const reviewGate = process.env.HR_PAYMENT_REVIEW_CANDIDATE === '1';
if (reviewGate) {
  const { createClient } = await import('@libsql/client');
  const client = createClient({ url: isolatedDatabaseUrl });
  for (const path of [
    'migrations/candidates/0056_payment_review_candidate.sql',
    'migrations/candidates/0057_bank_inflight_review_candidate.sql',
  ]) {
    const migration = await readFile(path, 'utf8');
    for (const statement of migration.split('--> statement-breakpoint'))
      if (statement.trim()) await client.execute(statement.trim());
  }
  client.close();
}
const useD1 = process.env.HR_BANK_EXPORT_D1 === '1';
const disposeD1 = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, isolatedDatabaseUrl)
  : undefined;
const { envConfigs } = await import('../src/config');
assert.equal(envConfigs.database_url, isolatedDatabaseUrl);
assert.equal(envConfigs.database_provider, useD1 ? 'd1' : 'sqlite');
const { db } = await import('../src/core/db');
const { user, session } = await import('../src/config/db/schema');
const { setAtomicModeForTests } = await import('../src/core/db/atomic');
const { getContext, singaporeToday } = await import('../src/modules/hr/core');
const { operationsCommand } = await import('../src/modules/hr/operations');
const { previewPayrollSplitCandidate } =
  await import('../src/modules/hr/bank-export/payment-split-candidate');
const {
  bankExportCommand: command,
  getBankExports,
  downloadBankExport,
  previewBankComparison,
  listBankComparisonReferences,
} = await import('../src/modules/hr/bank-export');
const { hrCompany, hrMembership, hrPerson, hrAuditLog } =
  await import('../src/config/db/hr-core-schema');
const { hrPayroll, hrPayment, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const {
  hrBankProfile,
  hrBankBeneficiary,
  hrPayrollSplitRule,
  hrPayrollSplitPlan,
  hrPayrollPaymentBatch,
  hrPayrollPaymentItem,
  hrBankExportArtifact,
} = await import('../src/config/db/hr-bank-export-schema');
setAtomicModeForTests('batch');
let seq = 0;
const id = (prefix = 'id') => `${prefix}-${++seq}`;
const requestKey = () => id('bank-test-request');
const meta = (createdBy: string) => ({
  version: 1,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  createdBy,
});

// Deliberately synthetic company test format. It is not any bank's format.
function template(bankId = 'DBS') {
  return {
    templateId: 'synthetic-qa-only',
    specVersion: 'TEST-1',
    bankId,
    companyApproved: true,
    approval: {
      approvedBy: 'Fictional QA Finance',
      approvedAt: '2026-10-26T00:00:00.000Z',
      source: 'Synthetic integration fixture; not bank compatible',
    },
    format: {
      kind: 'csv',
      encoding: 'ascii',
      lineEnding: 'CRLF',
      bom: false,
      finalNewline: true,
      fileNamePattern: 'QA_{batchId}.csv',
      delimiter: ',',
      quote: 'rfc4180',
      itemFields: [
        { source: 'item.instructionId' },
        { source: 'item.bankBic' },
        { source: 'item.bankAccount' },
        { source: 'item.amountCents', format: 'amount-decimal' },
        { source: 'item.employeeName' },
      ],
    },
  };
}
function profileInput() {
  return {
    bankId: 'DBS',
    label: 'Fictional payroll account',
    debitAccount: '001234567890',
    debitAccountName: 'Fictional Employer',
    debitBankBic: 'DBSSSGSGXXX',
    organisationId: 'TESTCO',
    formatProfile: template(),
    companyConfirmed: true,
    confirmationReference: 'QA-only format evidence',
    enabled: true,
    idempotencyKey: requestKey(),
  };
}
async function row(table: any, target: string) {
  const [r] = await db().select().from(table).where(eq(table.id, target));
  return r;
}
async function fixture() {
  const companyId = id('co'),
    userId = id('admin'),
    personId = id('person');
  await db().insert(hrCompany).values({
    id: companyId,
    name: 'Fictional Employer',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  await db()
    .insert(hrMembership)
    .values({
      id: id('member'),
      companyId,
      userId,
      role: 'admin',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  await db()
    .insert(hrPerson)
    .values({
      id: personId,
      companyId,
      fullName: 'Fictional Worker',
      ...meta(userId),
    });
  return { ctx: await getContext(userId, companyId), personId };
}
async function payroll(
  ctx: HrContext,
  personId: string,
  approved = true,
  period = '2026-10'
) {
  const p = await operationsCommand(ctx, 'payroll.create', {
    personId,
    period,
    grossCents: 100000,
    otherDeductionsCents: 10000,
    idempotencyKey: requestKey(),
  });
  if (approved)
    await operationsCommand(await checkerFor(ctx), 'payroll.approve', {
      id: p.id,
      version: 1,
      ruleReviewNote: 'QA synthetic payroll approved',
    });
  return row(hrPayroll, p.id);
}
async function setup() {
  const f = await fixture();
  const p = await payroll(f.ctx, f.personId);
  const profile = await command(f.ctx, 'profile.save', profileInput());
  const beneficiary = await command(f.ctx, 'beneficiary.save', {
    personId: f.personId,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '009876543210',
    accountName: 'Fictional Worker',
    idempotencyKey: requestKey(),
  });
  // Maker-checker: a second user confirms the account before it can be paid.
  await command(await checkerFor(f.ctx), 'beneficiary.confirm', {
    id: beneficiary.id,
    version: 1,
    idempotencyKey: requestKey(),
  });
  return { ...f, p, profile, beneficiary };
}
async function create(
  f: Awaited<ReturnType<typeof setup>>,
  payrollIds = [f.p.id]
) {
  return command(f.ctx, 'batch.create', {
    profileId: f.profile.id,
    payrollIds,
    paymentDate: singaporeToday(),
    reference: 'QA-PAYROLL',
    idempotencyKey: requestKey(),
  });
}
for (const scenario of [
  'splitRule.save',
  'splitPlan.draft',
  'splitPlan.cancel',
] as const)
  test(`bank ${scenario} HTTP refuses a revoked session before saving`, async () => {
    const f = await setup();
    await db()
      .insert(user)
      .values({
        id: f.ctx.userId,
        name: 'Synthetic',
        email: `${f.ctx.userId}@split-session.test`,
      });
    const ruleInput = {
      personId: f.personId,
      startsOn: '2031-01-01',
      lines: [
        {
          key: 'cash',
          method: 'cash',
          basisPoints: 10000,
          remainderPriority: 0,
        },
      ],
      expectedAccounts: [],
      idempotencyKey: requestKey(),
    };
    const rule =
      scenario === 'splitRule.save'
        ? undefined
        : await command(f.ctx, 'splitRule.save', ruleInput);
    const planInput = rule && {
      ruleId: rule.id,
      ruleVersion: 1,
      payrollId: f.p.id,
      payrollVersion: f.p.version,
      amountCents: 10001,
      paymentOn: '2031-06-01',
      idempotencyKey: requestKey(),
    };
    const plan =
      scenario === 'splitPlan.cancel'
        ? await command(f.ctx, 'splitPlan.draft', planInput!)
        : undefined;
    const data =
      scenario === 'splitRule.save'
        ? ruleInput
        : scenario === 'splitPlan.draft'
          ? planInput!
          : {
              id: plan!.id,
              version: 1,
              reason: 'Synthetic cancellation',
              idempotencyKey: requestKey(),
            };
    const { getAuth } = await import('../src/core/auth');
    const { POST } = await import('../src/routes/api/hr/bank-exports');
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    const token = randomUUID(),
      q = db();
    await q.insert(session).values({
      id: token,
      token,
      userId: f.ctx.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    const post = (v: string) =>
      POST({
        request: new Request('http://localhost:3000/api/hr/bank-exports', {
          method: 'POST',
          headers: {
            cookie: `${cookieName}=${encodeURIComponent(`${v}.${createHmac('sha256', process.env.AUTH_SECRET!).update(v).digest('base64')}`)}`,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            companyId: f.ctx.companyId,
            action: scenario,
            ...data,
          }),
        }),
      });
    const beforeRule = await q
      .select()
      .from(hrPayrollSplitRule)
      .where(eq(hrPayrollSplitRule.companyId, f.ctx.companyId));
    const beforePlan = await q
      .select()
      .from(hrPayrollSplitPlan)
      .where(eq(hrPayrollSplitPlan.companyId, f.ctx.companyId));
    const beforePayroll = await row(hrPayroll, f.p.id);
    const beforeAudit = await q
      .select()
      .from(hrAuditLog)
      .where(eq(hrAuditLog.companyId, f.ctx.companyId));
    const beforePayments = await q
      .select()
      .from(hrPayment)
      .where(eq(hrPayment.payrollId, f.p.id));
    const original = q.batch;
    let injected = false;
    q.batch = async function (statements: any[]) {
      if (
        !injected &&
        statements.some((s: any) =>
          /insert\s+into\s+["`]?hr_operation_receipt/i.test(
            s.toSQL?.().sql ?? ''
          )
        )
      ) {
        injected = true;
        await q.delete(session).where(eq(session.id, token));
      }
      return original.call(q, statements);
    };
    try {
      const response = await post(token);
      assert.equal(injected, true);
      assert.equal(response.ok, false);
    } finally {
      q.batch = original;
    }
    assert.deepEqual(
      await q
        .select()
        .from(hrPayrollSplitRule)
        .where(eq(hrPayrollSplitRule.companyId, f.ctx.companyId)),
      beforeRule
    );
    assert.deepEqual(
      await q
        .select()
        .from(hrPayrollSplitPlan)
        .where(eq(hrPayrollSplitPlan.companyId, f.ctx.companyId)),
      beforePlan
    );
    assert.equal(
      (await row(hrPayroll, f.p.id)).bankReservedCents,
      beforePayroll.bankReservedCents
    );
    assert.equal(
      (
        await q
          .select()
          .from(hrOperationReceipt)
          .where(
            and(
              eq(hrOperationReceipt.companyId, f.ctx.companyId),
              eq(hrOperationReceipt.requestKey, data.idempotencyKey)
            )
          )
      ).length,
      0
    );
    assert.deepEqual(
      await q
        .select()
        .from(hrAuditLog)
        .where(eq(hrAuditLog.companyId, f.ctx.companyId)),
      beforeAudit
    );
    assert.deepEqual(
      await q.select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)),
      beforePayments
    );
    const fresh = randomUUID();
    await q.insert(session).values({
      id: fresh,
      token: fresh,
      userId: f.ctx.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    const first = await post(fresh);
    assert.equal(first.status, 200);
    const result = (await first.json()).data;
    const retry = await post(fresh);
    assert.equal(retry.status, 200);
    assert.deepEqual((await retry.json()).data, result);
    const replayToken = randomUUID();
    await q.insert(session).values({
      id: replayToken,
      token: replayToken,
      userId: f.ctx.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
    let replayRevoked = false;
    q.batch = async function (statements: any[]) {
      if (
        !replayRevoked &&
        statements.some((s: any) => /hr_company/i.test(s.toSQL?.().sql ?? ''))
      ) {
        replayRevoked = true;
        await q.delete(session).where(eq(session.id, replayToken));
      }
      return original.call(q, statements);
    };
    try {
      const revokedReplay = await post(replayToken);
      assert.equal(replayRevoked, true);
      assert.equal(revokedReplay.ok, false);
    } finally {
      q.batch = original;
    }
    const safeReplay = await post(fresh);
    assert.equal(safeReplay.status, 200);
    assert.deepEqual((await safeReplay.json()).data, result);
  });

test('saved split rules retain revisions, enforce dates and remain tenant scoped without paying', async () => {
  const { listSplitRules } =
    await import('../src/modules/hr/bank-export/split-rule');
  const f = await setup();
  const g = await setup();
  const input = {
    personId: f.personId,
    startsOn: '2031-01-01',
    endsOn: '2031-06-30',
    lines: [
      {
        key: 'bank',
        method: 'bank',
        beneficiaryId: f.beneficiary.id,
        basisPoints: 6000,
        remainderPriority: 0,
      },
      { key: 'cash', method: 'cash', basisPoints: 4000, remainderPriority: 1 },
    ],
    expectedAccounts: [{ id: f.beneficiary.id, version: 2 }],
    idempotencyKey: requestKey(),
  };
  const first = await command(f.ctx, 'splitRule.save', input);
  assert.deepEqual(await command(f.ctx, 'splitRule.save', input), first);
  await assert.rejects(() =>
    command(f.ctx, 'splitRule.save', {
      ...input,
      startsOn: '2031-06-30',
      endsOn: '2031-12-31',
      idempotencyKey: requestKey(),
    })
  );
  await assert.rejects(
    () =>
      command(f.ctx, 'splitRule.save', {
        ...input,
        lines: [{ ...input.lines[0], basisPoints: 5000 }, input.lines[1]],
        idempotencyKey: requestKey(),
      }),
    /Invalid payroll payment split/i
  );
  await assert.rejects(
    () =>
      command(f.ctx, 'splitRule.save', {
        ...input,
        lines: [
          { ...input.lines[0], beneficiaryId: g.beneficiary.id },
          input.lines[1],
        ],
        expectedAccounts: [{ id: g.beneficiary.id, version: 2 }],
        idempotencyKey: requestKey(),
      }),
    /Confirm employee bank details/i
  );
  await assert.rejects(() => listSplitRules(g.ctx, { personId: f.personId }));
  const updated = await command(f.ctx, 'splitRule.save', {
    ...input,
    id: first.id,
    version: 1,
    endsOn: '2031-05-31',
    idempotencyKey: requestKey(),
  });
  await assert.rejects(
    () =>
      command(f.ctx, 'splitRule.save', {
        ...input,
        id: first.id,
        version: 1,
        idempotencyKey: requestKey(),
      }),
    /changed/i
  );
  const next = await command(f.ctx, 'splitRule.save', {
    ...input,
    startsOn: '2031-06-01',
    endsOn: '2031-12-31',
    idempotencyKey: requestKey(),
  });
  const rules = await listSplitRules(f.ctx, { personId: f.personId });
  assert.equal(rules.length, 3);
  assert.equal(rules.find((x) => x.id === first.id)?.isCurrent, false);
  assert.equal(rules.find((x) => x.id === updated.id)?.revision, 2);
  assert.equal(rules.find((x) => x.id === next.id)?.isCurrent, true);
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)))
      .length,
    0
  );
});

test('concurrent overlapping split rules cannot both be saved', async () => {
  const f = await setup();
  const input = () => ({
    personId: f.personId,
    startsOn: '2031-01-01',
    lines: [
      { key: 'cash', method: 'cash', basisPoints: 10000, remainderPriority: 0 },
    ],
    expectedAccounts: [],
    idempotencyKey: requestKey(),
  });
  const results = await Promise.allSettled([
    command(f.ctx, 'splitRule.save', input()),
    command(f.ctx, 'splitRule.save', input()),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollSplitRule)
        .where(eq(hrPayrollSplitRule.companyId, f.ctx.companyId))
    ).length,
    1
  );
});

test('split rule retains reviewed bank version and rejects an account change during save', async () => {
  const { listSplitRules } =
    await import('../src/modules/hr/bank-export/split-rule');
  const f = await setup();
  const input = {
    personId: f.personId,
    startsOn: '2031-01-01',
    lines: [
      {
        key: 'bank',
        method: 'bank',
        beneficiaryId: f.beneficiary.id,
        basisPoints: 10000,
        remainderPriority: 0,
      },
    ],
    expectedAccounts: [{ id: f.beneficiary.id, version: 2 }],
    idempotencyKey: requestKey(),
  };
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    injected = true;
    await database
      .update(hrBankBeneficiary)
      .set({ version: 3 })
      .where(eq(hrBankBeneficiary.id, f.beneficiary.id));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(() => command(f.ctx, 'splitRule.save', input));
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(injected, true);
  assert.equal(
    (await listSplitRules(f.ctx, { personId: f.personId })).length,
    0
  );
  const saved = await command(f.ctx, 'splitRule.save', {
    ...input,
    expectedAccounts: [{ id: f.beneficiary.id, version: 3 }],
    idempotencyKey: requestKey(),
  });
  const rules = await listSplitRules(f.ctx, { personId: f.personId });
  assert.deepEqual(rules.find((r) => r.id === saved.id)?.expectedAccounts, [
    { id: f.beneficiary.id, version: 3 },
  ]);
  await db()
    .update(hrPayrollSplitRule)
    .set({ accountsJson: '{}' })
    .where(eq(hrPayrollSplitRule.id, saved.id));
  await assert.rejects(
    () => listSplitRules(f.ctx, { personId: f.personId }),
    /changed/i
  );
});
test('saved rule preview honors frozen priorities and rejects stale rule, account, date and tenant', async () => {
  const { previewSavedSplitRule } =
    await import('../src/modules/hr/bank-export/saved-split-preview');
  const f = await setup(),
    foreign = await setup();
  const ruleInput = {
    personId: f.personId,
    startsOn: '2031-01-01',
    endsOn: '2031-12-31',
    lines: [
      {
        key: 'bank-custom',
        method: 'bank',
        beneficiaryId: f.beneficiary.id,
        basisPoints: 5000,
        remainderPriority: 1,
      },
      {
        key: 'cash-custom',
        method: 'cash',
        basisPoints: 5000,
        remainderPriority: 0,
      },
    ],
    expectedAccounts: [{ id: f.beneficiary.id, version: 2 }],
    idempotencyKey: requestKey(),
  };
  const saved = await command(f.ctx, 'splitRule.save', ruleInput);
  const input = {
    ruleId: saved.id,
    ruleVersion: 1,
    payrollId: f.p.id,
    payrollVersion: f.p.version,
    amountCents: 10001,
    paymentOn: '2031-06-01',
  };
  const result = await previewSavedSplitRule(f.ctx, input);
  assert.equal(result.advisory, true);
  assert.equal(result.ruleRevision, 1);
  assert.deepEqual(
    result.lines.map((x) => x.amountCents),
    [5000, 5001]
  );
  await assert.rejects(
    () => previewSavedSplitRule(f.ctx, { ...input, paymentOn: '2032-01-01' }),
    /Invalid payroll payment split/i
  );
  await assert.rejects(
    () => previewSavedSplitRule(foreign.ctx, input),
    /changed/i
  );
  await assert.rejects(
    () => previewSavedSplitRule(f.ctx, { ...input, ruleVersion: 2 }),
    /changed/i
  );
  const updated = await command(f.ctx, 'splitRule.save', {
    ...ruleInput,
    id: saved.id,
    version: 1,
    idempotencyKey: requestKey(),
  });
  await assert.rejects(() => previewSavedSplitRule(f.ctx, input), /changed/i);
  assert.equal(
    (await previewSavedSplitRule(f.ctx, { ...input, ruleId: updated.id }))
      .ruleRevision,
    2
  );
  await command(f.ctx, 'beneficiary.save', {
    id: f.beneficiary.id,
    version: 2,
    personId: f.personId,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '111111111111',
    accountName: 'Changed Account',
    idempotencyKey: requestKey(),
  });
  await command(await checkerFor(f.ctx), 'beneficiary.confirm', {
    id: f.beneficiary.id,
    version: 3,
    idempotencyKey: requestKey(),
  });
  await assert.rejects(
    () => previewSavedSplitRule(f.ctx, { ...input, ruleId: updated.id }),
    /Beneficiary changed/i
  );
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)))
      .length,
    0
  );
});

test('saved rule preview rejects a rule changed while its payroll is being read', async () => {
  const { previewSavedSplitRule } =
    await import('../src/modules/hr/bank-export/saved-split-preview');
  const f = await setup();
  const saved = await command(f.ctx, 'splitRule.save', {
    personId: f.personId,
    startsOn: '2031-01-01',
    lines: [
      { key: 'cash', method: 'cash', basisPoints: 10000, remainderPriority: 0 },
    ],
    expectedAccounts: [],
    idempotencyKey: requestKey(),
  });
  const database = db(),
    original = database.select;
  let reads = 0,
    injected = false;
  database.select = function (...args: any[]) {
    const builder = original.apply(this, args),
      from = builder.from;
    builder.from = function (table: any) {
      const query = from.call(this, table);
      if (table === hrPayrollSplitRule) {
        const limit = query.limit;
        query.limit = function (...limitArgs: any[]) {
          const result = limit.apply(this, limitArgs);
          reads++;
          if (reads !== 2) return result;
          return (async () => {
            injected = true;
            await database
              .update(hrPayrollSplitRule)
              .set({ isCurrent: false, version: 2 })
              .where(eq(hrPayrollSplitRule.id, saved.id));
            return await result;
          })();
        };
      }
      return query;
    };
    return builder;
  };
  try {
    await assert.rejects(
      () =>
        previewSavedSplitRule(f.ctx, {
          ruleId: saved.id,
          ruleVersion: 1,
          payrollId: f.p.id,
          payrollVersion: f.p.version,
          amountCents: 10001,
          paymentOn: '2031-06-01',
        }),
      /changed/i
    );
  } finally {
    database.select = original;
  }
  assert.equal(injected, true);
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
});

test('saved split plan draft is durable, tenant scoped, cancellable and never reserves or pays', async () => {
  const { listSplitPlanDrafts, listOpenSplitPlanDrafts } =
    await import('../src/modules/hr/bank-export/split-plan-draft');
  const f = await setup(),
    other = await setup();
  const rule = await command(f.ctx, 'splitRule.save', {
    personId: f.personId,
    startsOn: '2031-01-01',
    lines: [
      {
        key: 'bank',
        method: 'bank',
        beneficiaryId: f.beneficiary.id,
        basisPoints: 6000,
        remainderPriority: 0,
      },
      { key: 'cash', method: 'cash', basisPoints: 4000, remainderPriority: 1 },
    ],
    expectedAccounts: [{ id: f.beneficiary.id, version: 2 }],
    idempotencyKey: requestKey(),
  });
  const data = {
    ruleId: rule.id,
    ruleVersion: 1,
    payrollId: f.p.id,
    payrollVersion: f.p.version,
    amountCents: 10001,
    paymentOn: '2031-06-01',
    idempotencyKey: requestKey(),
  };
  const draft = await command(f.ctx, 'splitPlan.draft', data);
  assert.deepEqual(await command(f.ctx, 'splitPlan.draft', data), draft);
  await assert.rejects(() =>
    command(f.ctx, 'splitPlan.draft', { ...data, idempotencyKey: requestKey() })
  );
  await assert.rejects(() =>
    listSplitPlanDrafts(other.ctx, { payrollId: f.p.id })
  );
  const plans = await listSplitPlanDrafts(f.ctx, { payrollId: f.p.id });
  assert.equal(plans.length, 1);
  assert.deepEqual(
    plans[0].snapshot.allocations.map((x) => x.amountCents),
    [6001, 4000]
  );
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)))
      .length,
    0
  );
  await assert.rejects(() =>
    command(other.ctx, 'splitPlan.cancel', {
      id: draft.id,
      version: 1,
      reason: 'Synthetic',
      idempotencyKey: requestKey(),
    })
  );
  const cancel = {
    id: draft.id,
    version: 1,
    reason: 'Synthetic correction',
    idempotencyKey: requestKey(),
  };
  assert.deepEqual(await command(f.ctx, 'splitPlan.cancel', cancel), {
    id: draft.id,
  });
  assert.deepEqual(await command(f.ctx, 'splitPlan.cancel', cancel), {
    id: draft.id,
  });
  const replacement = await command(f.ctx, 'splitPlan.draft', {
    ...data,
    idempotencyKey: requestKey(),
  });
  assert.notEqual(replacement.id, draft.id);
  assert.equal(
    (await listSplitPlanDrafts(f.ctx, { payrollId: f.p.id })).length,
    2
  );
  await operationsCommand(f.ctx, 'payroll.void', {
    id: f.p.id,
    version: (await row(hrPayroll, f.p.id)).version,
    reason: 'Superseded synthetic payroll',
    idempotencyKey: requestKey(),
  });
  assert.equal((await row(hrPayroll, f.p.id)).status, 'void');
  await assert.rejects(() =>
    command(f.ctx, 'splitPlan.draft', { ...data, idempotencyKey: requestKey() })
  );
  const open = await listOpenSplitPlanDrafts(f.ctx, {});
  assert.equal(
    open.find((p) => p.id === replacement.id)?.payrollStatus,
    'void'
  );
  assert.ok(
    !(await listOpenSplitPlanDrafts(other.ctx, {})).some(
      (p) => p.id === replacement.id
    )
  );
  await assert.rejects(() =>
    listOpenSplitPlanDrafts(f.ctx, { companyId: other.ctx.companyId })
  );
  await command(f.ctx, 'splitPlan.cancel', {
    id: replacement.id,
    version: 1,
    reason: 'Voided payroll',
    idempotencyKey: requestKey(),
  });
  assert.ok(
    !(await listOpenSplitPlanDrafts(f.ctx, {})).some(
      (p) => p.id === replacement.id
    )
  );
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
});

test('payroll split history pages independently of its current draft', async () => {
  const { listSplitPlanPage } =
    await import('../src/modules/hr/bank-export/split-plan-draft');
  const f = await setup(),
    other = await setup();
  const rule = await command(f.ctx, 'splitRule.save', {
    personId: f.personId,
    startsOn: '2031-01-01',
    lines: [
      { key: 'cash', method: 'cash', basisPoints: 10000, remainderPriority: 0 },
    ],
    expectedAccounts: [],
    idempotencyKey: requestKey(),
  });
  const draft = await command(f.ctx, 'splitPlan.draft', {
    ruleId: rule.id,
    ruleVersion: 1,
    payrollId: f.p.id,
    payrollVersion: f.p.version,
    amountCents: 10001,
    paymentOn: '2031-06-01',
    idempotencyKey: requestKey(),
  });
  const current = await row(hrPayrollSplitPlan, draft.id);
  const history = Array.from({ length: 101 }, () => ({
    ...current,
    id: id('history-plan'),
    status: 'cancelled' as const,
    createdAt: 1000,
  }));
  for (let offset = 0; offset < history.length; offset += 4)
    await db()
      .insert(hrPayrollSplitPlan)
      .values(history.slice(offset, offset + 4));
  const first = await listSplitPlanPage(f.ctx, { payrollId: f.p.id });
  assert.equal(first.active?.id, draft.id);
  assert.equal(first.items.length, 50);
  assert.ok(first.nextCursor);
  const second = await listSplitPlanPage(f.ctx, {
    payrollId: f.p.id,
    cursor: first.nextCursor,
  });
  assert.equal(second.active?.id, draft.id);
  assert.equal(second.items.length, 50);
  assert.ok(second.nextCursor);
  const third = await listSplitPlanPage(f.ctx, {
    payrollId: f.p.id,
    cursor: second.nextCursor,
  });
  assert.equal(third.items.length, 1);
  assert.equal(third.nextCursor, null);
  assert.equal(
    new Set([...first.items, ...second.items, ...third.items].map((p) => p.id))
      .size,
    101
  );
  await assert.rejects(() =>
    listSplitPlanPage(other.ctx, { payrollId: f.p.id })
  );
  await assert.rejects(() =>
    listSplitPlanPage(f.ctx, {
      payrollId: f.p.id,
      cursor: { createdAt: -1, id: 'bad' },
    })
  );
  await command(f.ctx, 'splitPlan.cancel', {
    id: draft.id,
    version: 1,
    reason: 'Synthetic cancellation',
    idempotencyKey: requestKey(),
  });
  const after = await listSplitPlanPage(f.ctx, { payrollId: f.p.id });
  assert.equal(after.active, null);
  assert.equal(after.items[0].id, draft.id);
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)))
      .length,
    0
  );
});

test('open split plans paginate tied timestamps without cross-tenant leakage or cancellation skips', async () => {
  const { listOpenSplitPlanPage } =
    await import('../src/modules/hr/bank-export/split-plan-draft');
  const f = await fixture(),
    other = await fixture();
  const rule = await command(f.ctx, 'splitRule.save', {
    personId: f.personId,
    startsOn: '2031-01-01',
    lines: [
      { key: 'cash', method: 'cash', basisPoints: 10000, remainderPriority: 0 },
    ],
    expectedAccounts: [],
    idempotencyKey: requestKey(),
  });
  const payrolls = Array.from({ length: 101 }, (_, n) => ({
    id: id('paged-payroll'),
    companyId: f.ctx.companyId,
    personId: f.personId,
    period: `2031-${String((n % 12) + 1).padStart(2, '0')}`,
    grossCents: 10001,
    status: 'approved',
    ...meta(f.ctx.userId),
  }));
  for (let offset = 0; offset < payrolls.length; offset += 4)
    await db()
      .insert(hrPayroll)
      .values(payrolls.slice(offset, offset + 4));
  const plans = payrolls.map((p) => ({
    id: id('paged-plan'),
    companyId: f.ctx.companyId,
    personId: f.personId,
    payrollId: p.id,
    payrollVersion: 1,
    ruleId: rule.id,
    ruleVersion: 1,
    ruleRevision: 1,
    paymentOn: '2031-06-01',
    amountCents: 10001,
    snapshotJson: '{}',
    ...meta(f.ctx.userId),
    createdAt: 1000,
  }));
  for (let offset = 0; offset < plans.length; offset += 4)
    await db()
      .insert(hrPayrollSplitPlan)
      .values(plans.slice(offset, offset + 4));
  const first = await listOpenSplitPlanPage(f.ctx, {});
  assert.equal(first.items.length, 50);
  assert.ok(first.nextCursor);
  await command(f.ctx, 'splitPlan.cancel', {
    id: first.items[0].id,
    version: 1,
    reason: 'Synthetic paging test',
    idempotencyKey: requestKey(),
  });
  const second = await listOpenSplitPlanPage(f.ctx, {
    cursor: first.nextCursor,
  });
  assert.equal(second.items.length, 50);
  assert.ok(second.nextCursor);
  const third = await listOpenSplitPlanPage(f.ctx, {
    cursor: second.nextCursor,
  });
  assert.equal(third.items.length, 1);
  assert.equal(third.nextCursor, null);
  assert.equal(
    new Set([...first.items, ...second.items, ...third.items].map((x) => x.id))
      .size,
    101
  );
  assert.deepEqual((await listOpenSplitPlanPage(other.ctx, {})).items, []);
  await assert.rejects(() =>
    listOpenSplitPlanPage(f.ctx, { cursor: { createdAt: -1, id: 'bad' } })
  );
});

test('draft creation racing a real payroll void cannot create a draft after void', async () => {
  const { listOpenSplitPlanDrafts } =
    await import('../src/modules/hr/bank-export/split-plan-draft');
  const f = await setup();
  const rule = await command(f.ctx, 'splitRule.save', {
    personId: f.personId,
    startsOn: '2031-01-01',
    lines: [
      { key: 'cash', method: 'cash', basisPoints: 10000, remainderPriority: 0 },
    ],
    expectedAccounts: [],
    idempotencyKey: requestKey(),
  });
  const result = await Promise.allSettled([
    command(f.ctx, 'splitPlan.draft', {
      ruleId: rule.id,
      ruleVersion: 1,
      payrollId: f.p.id,
      payrollVersion: f.p.version,
      amountCents: 10001,
      paymentOn: '2031-06-01',
      idempotencyKey: requestKey(),
    }),
    operationsCommand(f.ctx, 'payroll.void', {
      id: f.p.id,
      version: f.p.version,
      reason: 'Synthetic void race',
      idempotencyKey: requestKey(),
    }),
  ]);
  assert.equal(result[1].status, 'fulfilled');
  assert.equal((await row(hrPayroll, f.p.id)).status, 'void');
  const plans = await listOpenSplitPlanDrafts(f.ctx, {});
  const matching = plans.filter((plan) => plan.payrollId === f.p.id);
  assert.equal(matching.length, result[0].status === 'fulfilled' ? 1 : 0);
  if (matching.length) {
    assert.equal(matching[0].payrollStatus, 'void');
    await command(f.ctx, 'splitPlan.cancel', {
      id: matching[0].id,
      version: matching[0].version,
      reason: 'Synthetic cleanup',
      idempotencyKey: requestKey(),
    });
  }
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)))
      .length,
    0
  );
});

test('draft plan creation guards concurrent payroll changes and duplicate draft races', async () => {
  const f = await setup();
  const rule = await command(f.ctx, 'splitRule.save', {
    personId: f.personId,
    startsOn: '2031-01-01',
    lines: [
      { key: 'cash', method: 'cash', basisPoints: 10000, remainderPriority: 0 },
    ],
    expectedAccounts: [],
    idempotencyKey: requestKey(),
  });
  const input = () => ({
    ruleId: rule.id,
    ruleVersion: 1,
    payrollId: f.p.id,
    payrollVersion: f.p.version,
    amountCents: 10001,
    paymentOn: '2031-06-01',
    idempotencyKey: requestKey(),
  });
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    injected = true;
    await database
      .update(hrPayroll)
      .set({ version: f.p.version + 1 })
      .where(eq(hrPayroll.id, f.p.id));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(() => command(f.ctx, 'splitPlan.draft', input()));
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(injected, true);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollSplitPlan)
        .where(eq(hrPayrollSplitPlan.payrollId, f.p.id))
    ).length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ version: f.p.version })
    .where(eq(hrPayroll.id, f.p.id));
  const results = await Promise.allSettled([
    command(f.ctx, 'splitPlan.draft', input()),
    command(f.ctx, 'splitPlan.draft', input()),
  ]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollSplitPlan)
        .where(eq(hrPayrollSplitPlan.payrollId, f.p.id))
    ).length,
    1
  );
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
});

test('an unreserved draft does not block payment and membership revocation blocks draft creation', async () => {
  const f = await setup();
  const rule = await command(f.ctx, 'splitRule.save', {
    personId: f.personId,
    startsOn: '2031-01-01',
    lines: [
      { key: 'cash', method: 'cash', basisPoints: 10000, remainderPriority: 0 },
    ],
    expectedAccounts: [],
    idempotencyKey: requestKey(),
  });
  const input = {
    ruleId: rule.id,
    ruleVersion: 1,
    payrollId: f.p.id,
    payrollVersion: f.p.version,
    amountCents: 10001,
    paymentOn: '2031-06-01',
    idempotencyKey: requestKey(),
  };
  const draft = await command(f.ctx, 'splitPlan.draft', input);
  await create(f);
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 90000);
  assert.equal((await row(hrPayrollSplitPlan, draft.id)).status, 'draft');
  const { previewSavedSplitRule } =
    await import('../src/modules/hr/bank-export/saved-split-preview');
  const { idempotencyKey: _key, ...preview } = input;
  await assert.rejects(() => previewSavedSplitRule(f.ctx, preview), /changed/i);
  const g = await setup();
  const gRule = await command(g.ctx, 'splitRule.save', {
    personId: g.personId,
    startsOn: '2031-01-01',
    lines: [
      { key: 'cash', method: 'cash', basisPoints: 10000, remainderPriority: 0 },
    ],
    expectedAccounts: [],
    idempotencyKey: requestKey(),
  });
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    injected = true;
    await database
      .update(hrMembership)
      .set({ active: false })
      .where(eq(hrMembership.id, g.ctx.membershipId));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(() =>
      command(g.ctx, 'splitPlan.draft', {
        ruleId: gRule.id,
        ruleVersion: 1,
        payrollId: g.p.id,
        payrollVersion: g.p.version,
        amountCents: 10001,
        paymentOn: '2031-06-01',
        idempotencyKey: requestKey(),
      })
    );
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(injected, true);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollSplitPlan)
        .where(eq(hrPayrollSplitPlan.payrollId, g.p.id))
    ).length,
    0
  );
});

test('internal split preview uses the tenant payroll balance and confirmed employee account without creating payments', async () => {
  const f = await setup();
  const rule = {
    startsOn: '2026-01-01',
    endsOn: '2026-12-31',
    lines: [
      {
        key: 'bank',
        method: 'bank',
        beneficiaryId: f.beneficiary.id,
        basisPoints: 6000,
        remainderPriority: 0,
      },
      { key: 'cash', method: 'cash', basisPoints: 4000, remainderPriority: 1 },
    ],
  };
  const input = {
    payrollId: f.p.id,
    payrollVersion: f.p.version,
    amountCents: 50001,
    paymentOn: '2026-10-30',
    rule,
  };
  const result = await previewPayrollSplitCandidate(f.ctx, input);
  assert.equal(result.advisory, true);
  assert.equal(result.unreservedCents, 90000);
  assert.deepEqual(
    result.lines.map((v) => v.amountCents),
    [30001, 20000]
  );
  assert.equal((await row(hrPayroll, f.p.id)).version, f.p.version);
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)))
      .length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollPaymentItem)
        .where(eq(hrPayrollPaymentItem.payrollId, f.p.id))
    ).length,
    0
  );
  await assert.rejects(
    () => previewPayrollSplitCandidate(f.ctx, { ...input, amountCents: 90001 }),
    /insufficient/i
  );
  await assert.rejects(
    () =>
      previewPayrollSplitCandidate(f.ctx, {
        ...input,
        payrollVersion: f.p.version + 1,
      }),
    /changed/i
  );
  const unprivilegedId = id('split-employee');
  await db()
    .insert(hrMembership)
    .values({
      id: id('split-member'),
      companyId: f.ctx.companyId,
      userId: unprivilegedId,
      role: 'employee',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  const unprivileged = await getContext(unprivilegedId, f.ctx.companyId);
  await assert.rejects(
    () => previewPayrollSplitCandidate(unprivileged, input),
    /permission/i
  );
  const other = await setup();
  await assert.rejects(
    () => previewPayrollSplitCandidate(other.ctx, input),
    /not found/i
  );
  await assert.rejects(
    () =>
      previewPayrollSplitCandidate(f.ctx, {
        ...input,
        rule: {
          ...rule,
          lines: [
            { ...rule.lines[0], beneficiaryId: other.beneficiary.id },
            rule.lines[1],
          ],
        },
      }),
    /Confirm employee bank details/i
  );
  await db()
    .update(hrBankBeneficiary)
    .set({ confirmedAt: null })
    .where(eq(hrBankBeneficiary.id, f.beneficiary.id));
  await assert.rejects(
    () => previewPayrollSplitCandidate(f.ctx, input),
    /Confirm employee bank details/i
  );
  assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
});

test('internal split preview is advisory during a concurrent bank reservation', async () => {
  const f = await setup();
  const input = {
    payrollId: f.p.id,
    payrollVersion: f.p.version,
    amountCents: 10000,
    paymentOn: '2026-10-30',
    rule: {
      startsOn: '2026-01-01',
      lines: [
        {
          key: 'bank',
          method: 'bank',
          beneficiaryId: f.beneficiary.id,
          basisPoints: 10000,
          remainderPriority: 0,
        },
      ],
    },
  };
  const [previewResult, reservation] = await Promise.allSettled([
    previewPayrollSplitCandidate(f.ctx, input),
    create(f),
  ]);
  assert.equal(reservation.status, 'fulfilled');
  if (previewResult.status === 'fulfilled') {
    assert.equal(previewResult.value.advisory, true);
    assert.equal(previewResult.value.amountCents, 10000);
  } else assert.match(String(previewResult.reason), /changed|insufficient/i);
  const latest = await row(hrPayroll, f.p.id);
  assert.equal(latest.bankReservedCents, 90000);
  assert.equal(latest.paidCents, 0);
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)))
      .length,
    0
  );
  await assert.rejects(
    () => previewPayrollSplitCandidate(f.ctx, input),
    /changed/i
  );
});

test('split preview HTTP requires session, CSRF, finance authority and tenant-local payroll', async () => {
  const { POST } = await import('../src/routes/api/hr/bank-exports');
  const { getAuth } = await import('../src/core/auth');
  const f = await setup();
  const foreign = await setup();
  const staff = id('split-http-staff');
  await db()
    .insert(user)
    .values([
      {
        id: f.ctx.userId,
        name: 'Synthetic admin',
        email: `${f.ctx.userId}@split-http.test`,
      },
      {
        id: staff,
        name: 'Synthetic employee',
        email: `${staff}@split-http.test`,
      },
    ]);
  await db()
    .insert(hrMembership)
    .values({
      id: id('member'),
      companyId: f.ctx.companyId,
      userId: staff,
      role: 'employee',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  const name = (await (await getAuth()).$context).authCookies.sessionToken.name;
  async function cookie(userId: string) {
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    return `${name}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  }
  const adminCookie = await cookie(f.ctx.userId),
    staffCookie = await cookie(staff);
  const input = {
    companyId: f.ctx.companyId,
    action: 'split.preview',
    payrollId: f.p.id,
    payrollVersion: f.p.version,
    amountCents: 50001,
    paymentOn: '2026-10-30',
    rule: {
      startsOn: '2026-10-30',
      endsOn: '2026-10-30',
      lines: [
        {
          key: 'bank',
          method: 'bank',
          beneficiaryId: f.beneficiary.id,
          basisPoints: 6000,
          remainderPriority: 0,
        },
        {
          key: 'cash',
          method: 'cash',
          basisPoints: 4000,
          remainderPriority: 1,
        },
      ],
    },
  };
  const call = (
    body: unknown,
    auth: string,
    origin = 'http://localhost:3000'
  ) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/bank-exports', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin,
          cookie: auth,
          'x-hr-locale': 'zh',
        },
        body: JSON.stringify(body),
      }),
    });
  const ok = await call(input, adminCookie);
  assert.equal(ok.status, 200);
  const result = (await ok.json()).data;
  assert.equal(result.advisory, true);
  assert.deepEqual(
    result.lines.map((x: any) => x.amountCents),
    [30001, 20000]
  );
  assert.equal((await call(input, '')).status, 401);
  assert.equal(
    (await call(input, adminCookie, 'https://invalid.example.test')).status,
    403
  );
  assert.equal((await call(input, staffCookie)).status, 403);
  assert.equal(
    (await call({ ...input, payrollId: foreign.p.id }, adminCookie)).status,
    404
  );
  const bad = await call({ ...input, amountCents: 90001 }, adminCookie);
  assert.equal(bad.status, 409);
  assert.match((await bad.json()).message, /余额/);
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)))
      .length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollPaymentItem)
        .where(eq(hrPayrollPaymentItem.payrollId, f.p.id))
    ).length,
    0
  );
  const batchInput = {
    companyId: f.ctx.companyId,
    action: 'batch.create',
    profileId: f.profile.id,
    payrollIds: [f.p.id],
    paymentDate: singaporeToday(),
    reference: 'SYNTHETIC-HTTP',
    idempotencyKey: requestKey(),
  };
  assert.equal((await call(batchInput, adminCookie)).status, 409);
  assert.equal(
    (await call({ ...batchInput, expectedRecipients: {} }, adminCookie)).status,
    409
  );
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
  const expectedRecipients = [
    {
      payrollId: f.p.id,
      payrollVersion: f.p.version,
      beneficiaryId: f.beneficiary.id,
      beneficiaryVersion: 2,
    },
  ];
  assert.equal(
    (await call({ ...batchInput, expectedRecipients }, staffCookie)).status,
    403
  );
  assert.equal(
    (
      await call(
        {
          ...batchInput,
          expectedRecipients: [
            { ...expectedRecipients[0], beneficiaryVersion: 1 },
          ],
        },
        adminCookie
      )
    ).status,
    409
  );
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
  assert.equal(
    (await call({ ...batchInput, expectedRecipients }, adminCookie)).status,
    200
  );
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 90000);
  assert.equal((await call(batchInput, adminCookie)).status, 409);
  const secondPayroll = await payroll(f.ctx, f.personId, true, '2026-11');
  const partial = {
    ...batchInput,
    action: 'batch.createPartial',
    payrollIds: [secondPayroll.id],
    idempotencyKey: requestKey(),
    expectedRecipients: [
      {
        payrollId: secondPayroll.id,
        payrollVersion: secondPayroll.version,
        beneficiaryId: f.beneficiary.id,
        beneficiaryVersion: 2,
        amountCents: 25000,
      },
    ],
  };
  assert.equal(
    (await call({ ...partial, expectedRecipients: undefined }, adminCookie))
      .status,
    409
  );
  assert.equal((await call(partial, staffCookie)).status, 403);
  assert.equal(
    (await call(partial, adminCookie, 'https://invalid.example.test')).status,
    403
  );
  assert.equal((await call(partial, adminCookie)).status, 200);
  assert.equal(
    (await row(hrPayroll, secondPayroll.id)).bankReservedCents,
    25000
  );
  const ruleRequest = {
    companyId: f.ctx.companyId,
    action: 'splitRule.save',
    personId: f.personId,
    startsOn: '2032-01-01',
    lines: [
      { key: 'cash', method: 'cash', basisPoints: 10000, remainderPriority: 0 },
    ],
    expectedAccounts: [],
    idempotencyKey: requestKey(),
  };
  assert.equal((await call(ruleRequest, staffCookie)).status, 403);
  assert.equal(
    (await call(ruleRequest, adminCookie, 'https://invalid.example.test'))
      .status,
    403
  );
  const savedRuleResponse = await call(ruleRequest, adminCookie);
  assert.equal(savedRuleResponse.status, 200);
  const savedRuleId = (await savedRuleResponse.json()).data.id;
  const listed = await call(
    {
      companyId: f.ctx.companyId,
      action: 'splitRule.list',
      personId: f.personId,
    },
    adminCookie
  );
  assert.equal(listed.status, 200);
  assert.equal((await listed.json()).data.length, 1);
  assert.equal(
    (
      await call(
        {
          companyId: f.ctx.companyId,
          action: 'splitRule.list',
          personId: f.personId,
        },
        staffCookie
      )
    ).status,
    403
  );
  const savedPreview = {
    companyId: f.ctx.companyId,
    action: 'splitRule.preview',
    ruleId: savedRuleId,
    ruleVersion: 1,
    payrollId: secondPayroll.id,
    payrollVersion: (await row(hrPayroll, secondPayroll.id)).version,
    amountCents: 10001,
    paymentOn: '2032-06-01',
  };
  assert.equal((await call(savedPreview, staffCookie)).status, 403);
  assert.equal(
    (await call(savedPreview, adminCookie, 'https://invalid.example.test'))
      .status,
    403
  );
  const savedPreviewResult = await call(savedPreview, adminCookie);
  assert.equal(savedPreviewResult.status, 200);
  assert.deepEqual(
    (await savedPreviewResult.json()).data.lines.map(
      (line: any) => line.amountCents
    ),
    [10001]
  );
  assert.equal(
    (await row(hrPayroll, secondPayroll.id)).bankReservedCents,
    25000
  );
  const draftRequest = {
    ...savedPreview,
    action: 'splitPlan.draft',
    idempotencyKey: requestKey(),
  };
  assert.equal((await call(draftRequest, staffCookie)).status, 403);
  assert.equal(
    (await call(draftRequest, adminCookie, 'https://invalid.example.test'))
      .status,
    403
  );
  const draftResponse = await call(draftRequest, adminCookie);
  assert.equal(draftResponse.status, 200);
  const draftId = (await draftResponse.json()).data.id;
  const listedDrafts = await call(
    {
      companyId: f.ctx.companyId,
      action: 'splitPlan.list',
      payrollId: secondPayroll.id,
    },
    adminCookie
  );
  assert.equal(listedDrafts.status, 200);
  assert.equal((await listedDrafts.json()).data[0].status, 'draft');
  const historyRequest = {
    companyId: f.ctx.companyId,
    action: 'splitPlan.page',
    payrollId: secondPayroll.id,
  };
  assert.equal((await call(historyRequest, staffCookie)).status, 403);
  assert.equal(
    (await call(historyRequest, adminCookie, 'https://invalid.example.test'))
      .status,
    403
  );
  const historyResponse = await call(historyRequest, adminCookie);
  assert.equal(historyResponse.status, 200);
  assert.equal((await historyResponse.json()).data.active.id, draftId);
  const openRequest = { companyId: f.ctx.companyId, action: 'splitPlan.open' };
  assert.equal((await call(openRequest, staffCookie)).status, 403);
  assert.equal(
    (await call(openRequest, adminCookie, 'https://invalid.example.test'))
      .status,
    403
  );
  const openResponse = await call(openRequest, adminCookie);
  assert.equal(openResponse.status, 200);
  assert.ok(
    (await openResponse.json()).data.some((plan: any) => plan.id === draftId)
  );
  const pageRequest = { ...openRequest, action: 'splitPlan.openPage' };
  assert.equal((await call(pageRequest, staffCookie)).status, 403);
  assert.equal(
    (await call(pageRequest, adminCookie, 'https://invalid.example.test'))
      .status,
    403
  );
  const pageResponse = await call(pageRequest, adminCookie);
  assert.equal(pageResponse.status, 200);
  assert.ok(
    (await pageResponse.json()).data.items.some(
      (plan: any) => plan.id === draftId
    )
  );
  assert.equal(
    (
      await call(
        {
          companyId: f.ctx.companyId,
          action: 'splitPlan.list',
          payrollId: secondPayroll.id,
        },
        staffCookie
      )
    ).status,
    403
  );
  assert.equal(
    (
      await call(
        {
          companyId: f.ctx.companyId,
          action: 'splitPlan.cancel',
          id: draftId,
          version: 1,
          reason: 'Synthetic QA',
          idempotencyKey: requestKey(),
        },
        adminCookie
      )
    ).status,
    200
  );
  assert.equal(
    (await row(hrPayroll, secondPayroll.id)).bankReservedCents,
    25000
  );
});

test('two account slots require independent confirmation and legacy bank batches keep the primary account', async () => {
  const f = await setup();
  const duplicate = {
    personId: f.personId,
    slot: 2,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '009876543210',
    accountName: 'Synthetic',
    idempotencyKey: requestKey(),
  };
  await assert.rejects(
    () => command(f.ctx, 'beneficiary.save', duplicate),
    /must be different/i
  );
  await assert.rejects(
    () =>
      command(f.ctx, 'beneficiary.save', {
        ...duplicate,
        bankBic: 'OCBCSGSG',
        idempotencyKey: requestKey(),
      }),
    /must be different/i
  );
  const secondary = await command(f.ctx, 'beneficiary.save', {
    ...duplicate,
    bankAccount: '001234567891',
    idempotencyKey: requestKey(),
  });
  const saved = await row(hrBankBeneficiary, secondary.id);
  assert.equal(saved.slot, 2);
  assert.equal(saved.confirmedAt, null);
  assert.ok(!saved.detailsEncrypted.includes('001234567891'));
  await assert.rejects(
    () =>
      command(f.ctx, 'beneficiary.confirm', {
        id: secondary.id,
        version: 1,
        idempotencyKey: requestKey(),
      }),
    /cannot confirm/i
  );
  const split = {
    payrollId: f.p.id,
    payrollVersion: f.p.version,
    amountCents: 10001,
    paymentOn: '2026-10-30',
    rule: {
      startsOn: '2026-01-01',
      lines: [
        {
          key: 'primary',
          method: 'bank',
          beneficiaryId: f.beneficiary.id,
          basisPoints: 5000,
          remainderPriority: 0,
        },
        {
          key: 'secondary',
          method: 'bank',
          beneficiaryId: secondary.id,
          basisPoints: 5000,
          remainderPriority: 1,
        },
      ],
    },
  };
  await assert.rejects(
    () => previewPayrollSplitCandidate(f.ctx, split),
    /Confirm employee bank details/i
  );
  await command(await checkerFor(f.ctx), 'beneficiary.confirm', {
    id: secondary.id,
    version: 1,
    idempotencyKey: requestKey(),
  });
  const view = await getBankExports(f.ctx);
  assert.doesNotMatch(JSON.stringify(view), /001234567891|009876543210/);
  assert.equal(
    view.beneficiaries.find((x: any) => x.id === secondary.id)?.slot,
    2
  );
  assert.equal(
    view.eligiblePayrolls.find((x: any) => x.id === f.p.id)?.beneficiaryId,
    f.beneficiary.id
  );
  const preview = await previewPayrollSplitCandidate(f.ctx, split);
  assert.deepEqual(
    preview.lines.map((x) => x.amountCents),
    [5001, 5000]
  );
  const batch = await create(f);
  const items = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  assert.equal(items.length, 1);
  assert.equal(items[0].beneficiaryId, f.beneficiary.id);
  assert.equal(items[0].amountCents, 90000);
});

test('concurrent creation of identical primary and secondary bank accounts cannot both commit', async () => {
  const f = await fixture();
  const createSlot = (slot: number) =>
    command(f.ctx, 'beneficiary.save', {
      personId: f.personId,
      slot,
      bankBic: 'OCBCSGSGXXX',
      bankAccount: '001234567890',
      accountName: 'Synthetic',
      idempotencyKey: requestKey(),
    });
  const results = await Promise.allSettled([createSlot(1), createSlot(2)]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(hrBankBeneficiary)
        .where(eq(hrBankBeneficiary.personId, f.personId))
    ).length,
    1
  );
});

async function exported(f: Awaited<ReturnType<typeof setup>>) {
  const batch = await create(f);
  const artifact = await command(f.ctx, 'batch.export', {
    id: batch.id,
    version: 1,
    idempotencyKey: requestKey(),
  });
  return { batch, artifact };
}
async function submitted(f: Awaited<ReturnType<typeof setup>>) {
  const result = await exported(f);
  await command(f.ctx, 'batch.recordSubmission', {
    id: result.batch.id,
    version: 2,
    bankReference: 'FICTIONAL-BANK-REF',
    evidenceReference: 'QA upload receipt only',
    idempotencyKey: requestKey(),
  });
  return result;
}

for (const changed of ['session', 'role policy'] as const)
  for (const scenario of [
    'profile.save',
    'profile.new',
    'beneficiary.save',
    'beneficiary.new',
    'beneficiary.confirm',
  ] as const)
    test(`bank ${scenario} HTTP rolls back when ${changed} changes before saving`, async () => {
      const f = await setup();
      const action =
        scenario === 'profile.new'
          ? 'profile.save'
          : scenario === 'beneficiary.new'
            ? 'beneficiary.save'
            : scenario;
      let actor: HrContext = f.ctx;
      if (action === 'beneficiary.confirm') {
        await command(f.ctx, 'beneficiary.save', {
          id: f.beneficiary.id,
          version: 2,
          personId: f.personId,
          bankBic: 'OCBCSGSGXXX',
          bankAccount: '001112223333',
          accountName: 'Synthetic changed',
          idempotencyKey: requestKey(),
        });
        actor = await checkerFor(f.ctx);
      }
      await db()
        .insert(user)
        .values({
          id: actor.userId,
          name: 'Synthetic',
          email: `${actor.userId}@bank-config-session.test`,
        });
      const token = randomUUID();
      await db()
        .insert(session)
        .values({
          id: token,
          token,
          userId: actor.userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
      const { getAuth } = await import('../src/core/auth');
      const { POST } = await import('../src/routes/api/hr/bank-exports');
      const { hrTenantRolePolicy } =
        await import('../src/config/db/hr-tenant-templates-schema');
      const cookieName = (await (await getAuth()).$context).authCookies
        .sessionToken.name;
      const cookieFor = (v: string) =>
        `${cookieName}=${encodeURIComponent(`${v}.${createHmac('sha256', process.env.AUTH_SECRET!).update(v).digest('base64')}`)}`;
      const requestId = requestKey();
      const data =
        scenario === 'profile.new'
          ? {
              ...profileInput(),
              label: 'Synthetic new',
              idempotencyKey: requestId,
            }
          : scenario === 'beneficiary.new'
            ? {
                personId: f.personId,
                slot: 2,
                bankBic: 'OCBCSGSGXXX',
                bankAccount: '001112223333',
                accountName: 'Synthetic new',
                idempotencyKey: requestId,
              }
            : action === 'profile.save'
              ? {
                  ...profileInput(),
                  id: f.profile.id,
                  version: 1,
                  label: 'Synthetic revision',
                  idempotencyKey: requestId,
                }
              : action === 'beneficiary.save'
                ? {
                    id: f.beneficiary.id,
                    version: 2,
                    personId: f.personId,
                    bankBic: 'OCBCSGSGXXX',
                    bankAccount: '001112223333',
                    accountName: 'Synthetic changed',
                    idempotencyKey: requestId,
                  }
                : {
                    id: f.beneficiary.id,
                    version: 3,
                    idempotencyKey: requestId,
                  };
      const payload = { companyId: f.ctx.companyId, action, ...data };
      const post = (cookie: string) =>
        POST({
          request: new Request('http://localhost:3000/api/hr/bank-exports', {
            method: 'POST',
            headers: {
              cookie,
              origin: 'http://localhost:3000',
              'content-type': 'application/json',
            },
            body: JSON.stringify(payload),
          }),
        });
      const q = db(),
        original = q.batch;
      const auditBefore = await q
        .select()
        .from(hrAuditLog)
        .where(
          and(
            eq(hrAuditLog.companyId, f.ctx.companyId),
            eq(hrAuditLog.action, `bankExport.${action}`)
          )
        );
      const before =
        action === 'profile.save'
          ? await row(hrBankProfile, f.profile.id)
          : await row(hrBankBeneficiary, f.beneficiary.id);
      let injected = false;
      q.batch = async function (statements: any[]) {
        if (!injected) {
          injected = true;
          if (changed === 'session')
            await q.delete(session).where(eq(session.id, token));
          else
            await q.insert(hrTenantRolePolicy).values({
              id: randomUUID(),
              companyId: actor.companyId,
              role: actor.role,
              permissionsJson: '[]',
              version: 1,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
        }
        return original.call(q, statements);
      };
      try {
        const response = await post(cookieFor(token));
        assert.equal(injected, true);
        assert.equal(response.ok, false);
      } finally {
        q.batch = original;
      }
      const after =
        action === 'profile.save'
          ? await row(hrBankProfile, f.profile.id)
          : await row(hrBankBeneficiary, f.beneficiary.id);
      assert.deepEqual(after, before);
      assert.equal(
        (
          await q
            .select()
            .from(hrAuditLog)
            .where(
              and(
                eq(hrAuditLog.companyId, f.ctx.companyId),
                eq(hrAuditLog.action, `bankExport.${action}`)
              )
            )
        ).length,
        auditBefore.length
      );
      assert.equal(
        (
          await q
            .select()
            .from(hrOperationReceipt)
            .where(eq(hrOperationReceipt.requestKey, requestId))
        ).length,
        0
      );
      if (action === 'profile.save')
        assert.equal(
          (
            await q
              .select()
              .from(hrBankProfile)
              .where(eq(hrBankProfile.companyId, f.ctx.companyId))
          ).length,
          1
        );
      if (scenario === 'beneficiary.new')
        assert.equal(
          (
            await q
              .select()
              .from(hrBankBeneficiary)
              .where(eq(hrBankBeneficiary.companyId, f.ctx.companyId))
          ).length,
          1
        );
      if (changed === 'session') {
        const replacement = randomUUID();
        await q.insert(session).values({
          id: replacement,
          token: replacement,
          userId: actor.userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
        const first = await post(cookieFor(replacement));
        assert.equal(first.status, 200);
        const result = ((await first.json()) as any).data;
        const replay = await post(cookieFor(replacement));
        assert.equal(replay.status, 200);
        assert.deepEqual(((await replay.json()) as any).data, result);
        if (action === 'beneficiary.confirm')
          assert.equal(
            (await row(hrBankBeneficiary, f.beneficiary.id)).confirmedBy,
            actor.userId
          );
        if (scenario === 'beneficiary.save')
          assert.equal(
            (await row(hrBankBeneficiary, f.beneficiary.id)).confirmedAt,
            null
          );
        if (scenario === 'beneficiary.new')
          assert.equal(
            (
              await q
                .select()
                .from(hrBankBeneficiary)
                .where(eq(hrBankBeneficiary.companyId, f.ctx.companyId))
            ).length,
            2
          );
        if (action === 'profile.save')
          assert.equal(
            (
              await q
                .select()
                .from(hrBankProfile)
                .where(eq(hrBankProfile.companyId, f.ctx.companyId))
            ).length,
            2
          );
      }
    });

for (const changed of ['session', 'role policy'] as const)
  for (const kind of [
    'cancel',
    'reopen',
    'bank_rejected',
    'bank_returned',
  ] as const)
    test(`bank ${kind} HTTP rolls back when ${changed} changes before correction`, async () => {
      const f = await setup();
      const { batch } = await submitted(f);
      const [item] = await db()
        .select()
        .from(hrPayrollPaymentItem)
        .where(eq(hrPayrollPaymentItem.batchId, batch.id));
      if (kind === 'reopen' || kind === 'bank_returned')
        await command(f.ctx, 'batch.reconcileItem', {
          id: batch.id,
          version: 3,
          itemId: item.id,
          itemVersion: 1,
          paidOn: singaporeToday(),
          bankReference: 'Synthetic paid',
          evidenceReference: 'Synthetic evidence',
          idempotencyKey: requestKey(),
        });
      await db()
        .insert(user)
        .values({
          id: f.ctx.userId,
          name: 'Synthetic',
          email: `${f.ctx.userId}@outcome-session.test`,
        });
      const token = randomUUID();
      await db()
        .insert(session)
        .values({
          id: token,
          token,
          userId: f.ctx.userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
      const { getAuth } = await import('../src/core/auth');
      const { POST } = await import('../src/routes/api/hr/bank-exports');
      const { hrTenantRolePolicy } =
        await import('../src/config/db/hr-tenant-templates-schema');
      const cookieName = (await (await getAuth()).$context).authCookies
        .sessionToken.name;
      const cookieFor = (v: string) =>
        `${cookieName}=${encodeURIComponent(`${v}.${createHmac('sha256', process.env.AUTH_SECRET!).update(v).digest('base64')}`)}`;
      const requestId = requestKey(),
        posted = kind === 'reopen' || kind === 'bank_returned';
      const action =
        kind === 'cancel'
          ? 'batch.cancel'
          : kind === 'reopen'
            ? 'batch.reopenReconciliation'
            : 'batch.releaseItem';
      const payload = {
        companyId: f.ctx.companyId,
        action,
        id: batch.id,
        version: posted ? 4 : 3,
        reason: 'Synthetic reason',
        evidenceReference: 'Synthetic evidence',
        idempotencyKey: requestId,
        ...(kind === 'cancel'
          ? { bankDisposition: 'bank_cancelled' }
          : {
              itemId: item.id,
              itemVersion: posted ? 2 : 1,
              occurredOn: singaporeToday(),
              ...(kind === 'reopen' ? {} : { outcome: kind }),
            }),
      };
      const post = (cookie: string) =>
        POST({
          request: new Request('http://localhost:3000/api/hr/bank-exports', {
            method: 'POST',
            headers: {
              cookie,
              origin: 'http://localhost:3000',
              'content-type': 'application/json',
            },
            body: JSON.stringify(payload),
          }),
        });
      const q = db(),
        original = q.batch;
      let injected = false;
      q.batch = async function (statements: any[]) {
        if (!injected) {
          injected = true;
          if (changed === 'session')
            await q.delete(session).where(eq(session.id, token));
          else
            await q.insert(hrTenantRolePolicy).values({
              id: randomUUID(),
              companyId: f.ctx.companyId,
              role: f.ctx.role,
              permissionsJson: '[]',
              version: 1,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
        }
        return original.call(q, statements);
      };
      try {
        const response = await post(cookieFor(token));
        assert.equal(injected, true);
        assert.equal(response.ok, false);
      } finally {
        q.batch = original;
      }
      assert.equal(
        (await row(hrPayrollPaymentBatch, batch.id)).status,
        'submitted'
      );
      assert.equal(
        (await row(hrPayrollPaymentItem, item.id)).status,
        posted ? 'posted' : 'reserved'
      );
      assert.equal(
        (await row(hrPayroll, f.p.id)).paidCents,
        posted ? 90000 : 0
      );
      assert.equal(
        (await row(hrPayroll, f.p.id)).bankReservedCents,
        posted ? 0 : 90000
      );
      assert.equal(
        (
          await q
            .select()
            .from(hrPayment)
            .where(eq(hrPayment.payrollId, f.p.id))
        ).length,
        posted ? 1 : 0
      );
      if (posted) {
        const originalPayment = await row(
          hrPayment,
          (await row(hrPayrollPaymentItem, item.id)).paymentId
        );
        assert.equal(originalPayment.status, 'posted');
      }
      assert.equal(
        (
          await q
            .select()
            .from(hrOperationReceipt)
            .where(eq(hrOperationReceipt.requestKey, requestId))
        ).length,
        0
      );
      if (changed === 'session') {
        const replacement = randomUUID();
        await q.insert(session).values({
          id: replacement,
          token: replacement,
          userId: f.ctx.userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
        const first = await post(cookieFor(replacement));
        assert.equal(first.status, 200);
        const result = ((await first.json()) as any).data;
        const replay = await post(cookieFor(replacement));
        assert.equal(replay.status, 200);
        assert.deepEqual(((await replay.json()) as any).data, result);
        assert.equal(
          (await row(hrPayrollPaymentItem, item.id)).status,
          kind === 'reopen' ? 'reserved' : 'released'
        );
        assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
        assert.equal(
          (await row(hrPayroll, f.p.id)).bankReservedCents,
          kind === 'reopen' ? 90000 : 0
        );
        assert.equal(
          (
            await q
              .select()
              .from(hrPayment)
              .where(eq(hrPayment.payrollId, f.p.id))
          ).length,
          posted ? 2 : 0
        );
      }
    });

for (const changed of ['session', 'role policy'] as const)
  test(`bank reconciliation HTTP rolls back when ${changed} changes before posting`, async () => {
    const f = await setup();
    const { batch } = await submitted(f);
    const [item] = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.batchId, batch.id));
    await db()
      .insert(user)
      .values({
        id: f.ctx.userId,
        name: 'Synthetic',
        email: `${f.ctx.userId}@reconcile-session.test`,
      });
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.ctx.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const { getAuth } = await import('../src/core/auth');
    const { POST } = await import('../src/routes/api/hr/bank-exports');
    const { hrTenantRolePolicy } =
      await import('../src/config/db/hr-tenant-templates-schema');
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    const cookieFor = (v: string) =>
      `${cookieName}=${encodeURIComponent(`${v}.${createHmac('sha256', process.env.AUTH_SECRET!).update(v).digest('base64')}`)}`;
    const requestId = requestKey();
    const payload = {
      companyId: f.ctx.companyId,
      action: 'batch.reconcileItem',
      id: batch.id,
      version: 3,
      itemId: item.id,
      itemVersion: item.version,
      paidOn: singaporeToday(),
      bankReference: 'Synthetic result',
      evidenceReference: 'Synthetic evidence',
      idempotencyKey: requestId,
    };
    const post = (cookie: string) =>
      POST({
        request: new Request('http://localhost:3000/api/hr/bank-exports', {
          method: 'POST',
          headers: {
            cookie,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify(payload),
        }),
      });
    const q = db(),
      original = q.batch;
    let injected = false;
    q.batch = async function (statements: any[]) {
      if (!injected) {
        injected = true;
        if (changed === 'session')
          await q.delete(session).where(eq(session.id, token));
        else
          await q.insert(hrTenantRolePolicy).values({
            id: randomUUID(),
            companyId: f.ctx.companyId,
            role: f.ctx.role,
            permissionsJson: '[]',
            version: 1,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
      }
      return original.call(q, statements);
    };
    try {
      const response = await post(cookieFor(token));
      assert.equal(injected, true);
      assert.equal(response.ok, false);
    } finally {
      q.batch = original;
    }
    assert.equal((await row(hrPayrollPaymentItem, item.id)).status, 'reserved');
    assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
    assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 90000);
    assert.equal(
      (await q.select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)))
        .length,
      0
    );
    assert.equal(
      (
        await q
          .select()
          .from(hrOperationReceipt)
          .where(eq(hrOperationReceipt.requestKey, requestId))
      ).length,
      0
    );
    if (changed === 'session') {
      const replacement = randomUUID();
      await q.insert(session).values({
        id: replacement,
        token: replacement,
        userId: f.ctx.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
      const first = await post(cookieFor(replacement));
      assert.equal(first.status, 200);
      const result = ((await first.json()) as any).data;
      const replay = await post(cookieFor(replacement));
      assert.equal(replay.status, 200);
      assert.deepEqual(((await replay.json()) as any).data, result);
      assert.equal(
        (
          await q
            .select()
            .from(hrPayment)
            .where(eq(hrPayment.payrollId, f.p.id))
        ).length,
        1
      );
      assert.equal((await row(hrPayroll, f.p.id)).paidCents, 90000);
      assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
      let replayRevoked = false;
      q.batch = async function (statements: any[]) {
        if (!replayRevoked) {
          replayRevoked = true;
          await q.delete(session).where(eq(session.id, replacement));
        }
        return original.call(q, statements);
      };
      try {
        const refused = await post(cookieFor(replacement));
        assert.equal(replayRevoked, true);
        assert.equal(refused.ok, false);
        assert.doesNotMatch(await refused.text(), new RegExp(result.paymentId));
      } finally {
        q.batch = original;
      }
      assert.equal(
        (
          await q
            .select()
            .from(hrPayment)
            .where(eq(hrPayment.payrollId, f.p.id))
        ).length,
        1
      );
    }
  });

test('bank export and submission HTTP replay once with a valid session', async () => {
  const f = await setup();
  const batch = await create(f);
  await db()
    .insert(user)
    .values({
      id: f.ctx.userId,
      name: 'Synthetic',
      email: `${f.ctx.userId}@export-replay.test`,
    });
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.ctx.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const { getAuth } = await import('../src/core/auth');
  const { POST } = await import('../src/routes/api/hr/bank-exports');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const signed = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const post = (data: object) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/bank-exports', {
        method: 'POST',
        headers: {
          cookie: signed,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ companyId: f.ctx.companyId, ...data }),
      }),
    });
  const exportInput = {
    action: 'batch.export',
    id: batch.id,
    version: 1,
    idempotencyKey: requestKey(),
  };
  const firstExport = await post(exportInput);
  assert.equal(firstExport.status, 200);
  const result = ((await firstExport.json()) as any).data;
  const replayExport = await post(exportInput);
  assert.equal(replayExport.status, 200);
  assert.deepEqual(((await replayExport.json()) as any).data, result);
  const submission = {
    action: 'batch.recordSubmission',
    id: batch.id,
    version: 2,
    bankReference: 'Synthetic reference',
    evidenceReference: 'Synthetic evidence',
    idempotencyKey: requestKey(),
  };
  const firstSubmission = await post(submission);
  assert.equal(firstSubmission.status, 200);
  const submitted = ((await firstSubmission.json()) as any).data;
  const replaySubmission = await post(submission);
  assert.equal(replaySubmission.status, 200);
  assert.deepEqual(((await replaySubmission.json()) as any).data, submitted);
  assert.equal(
    (
      await db()
        .select()
        .from(hrBankExportArtifact)
        .where(eq(hrBankExportArtifact.batchId, batch.id))
    ).length,
    1
  );
  assert.equal(
    (await row(hrPayrollPaymentBatch, batch.id)).status,
    'submitted'
  );
  assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
});

for (const changed of ['session', 'role policy'] as const)
  for (const step of [
    'new export',
    'reuse export',
    'concurrent export',
    'record submission',
  ] as const)
    test(`bank ${step} HTTP rolls back when ${changed} changes before commit`, async () => {
      const f = await setup();
      const batch = await create(f);
      if (step !== 'new export' && step !== 'concurrent export')
        await command(f.ctx, 'batch.export', {
          id: batch.id,
          version: 1,
          idempotencyKey: requestKey(),
        });
      await db()
        .insert(user)
        .values({
          id: f.ctx.userId,
          name: 'Synthetic',
          email: `${f.ctx.userId}@export-session.test`,
        });
      const token = randomUUID();
      await db()
        .insert(session)
        .values({
          id: token,
          token,
          userId: f.ctx.userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
      const { getAuth } = await import('../src/core/auth');
      const { POST } = await import('../src/routes/api/hr/bank-exports');
      const { hrTenantRolePolicy } =
        await import('../src/config/db/hr-tenant-templates-schema');
      const cookieName = (await (await getAuth()).$context).authCookies
        .sessionToken.name;
      const signed = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
      const requestId = requestKey();
      const action =
        step === 'record submission'
          ? 'batch.recordSubmission'
          : 'batch.export';
      const payload = {
        companyId: f.ctx.companyId,
        action,
        id: batch.id,
        version: step === 'new export' || step === 'concurrent export' ? 1 : 2,
        idempotencyKey: requestId,
        ...(step === 'record submission'
          ? {
              bankReference: 'Synthetic bank reference',
              evidenceReference: 'Synthetic evidence',
            }
          : {}),
      };
      const q = db(),
        original = q.batch;
      let injected = false;
      const intercept = async function (statements: any[]) {
        if (!injected) {
          injected = true;
          if (step === 'concurrent export') {
            q.batch = original;
            try {
              await command(f.ctx, 'batch.export', {
                id: batch.id,
                version: 1,
                idempotencyKey: requestKey(),
              });
            } finally {
              q.batch = intercept;
            }
          }
          if (changed === 'session')
            await q.delete(session).where(eq(session.id, token));
          else
            await q.insert(hrTenantRolePolicy).values({
              id: randomUUID(),
              companyId: f.ctx.companyId,
              role: f.ctx.role,
              permissionsJson: '[]',
              version: 1,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
        }
        return original.call(q, statements);
      };
      q.batch = intercept;
      try {
        const response = await POST({
          request: new Request('http://localhost:3000/api/hr/bank-exports', {
            method: 'POST',
            headers: {
              cookie: signed,
              origin: 'http://localhost:3000',
              'content-type': 'application/json',
            },
            body: JSON.stringify(payload),
          }),
        });
        assert.equal(injected, true);
        assert.equal(response.ok, false);
      } finally {
        q.batch = original;
      }
      assert.equal(
        (await row(hrPayrollPaymentBatch, batch.id)).status,
        step === 'new export' ? 'prepared' : 'exported'
      );
      assert.equal(
        (
          await q
            .select()
            .from(hrBankExportArtifact)
            .where(eq(hrBankExportArtifact.batchId, batch.id))
        ).length,
        step === 'new export' ? 0 : 1
      );
      assert.equal(
        (
          await q
            .select()
            .from(hrOperationReceipt)
            .where(eq(hrOperationReceipt.requestKey, requestId))
        ).length,
        0
      );
      assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 90000);
      assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
    });

for (const changed of ['session', 'role policy'] as const)
  for (const action of ['batch.create', 'batch.createPartial'] as const)
    test(`bank ${action} HTTP rolls back when ${changed} changes before reservation`, async () => {
      const f = await setup();
      await db()
        .insert(user)
        .values({
          id: f.ctx.userId,
          name: 'Synthetic',
          email: `${f.ctx.userId}@reserve-http.test`,
        });
      const token = randomUUID();
      await db()
        .insert(session)
        .values({
          id: token,
          token,
          userId: f.ctx.userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
      const { getAuth } = await import('../src/core/auth');
      const { POST } = await import('../src/routes/api/hr/bank-exports');
      const { hrTenantRolePolicy } =
        await import('../src/config/db/hr-tenant-templates-schema');
      const cookieName = (await (await getAuth()).$context).authCookies
        .sessionToken.name;
      const signed = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
      const requestId = requestKey();
      const payload = {
        companyId: f.ctx.companyId,
        action,
        profileId: f.profile.id,
        payrollIds: [f.p.id],
        paymentDate: singaporeToday(),
        reference: 'Synthetic reservation',
        idempotencyKey: requestId,
        expectedRecipients: [
          {
            payrollId: f.p.id,
            payrollVersion: f.p.version,
            beneficiaryId: f.beneficiary.id,
            beneficiaryVersion: 2,
            ...(action === 'batch.createPartial' ? { amountCents: 10000 } : {}),
          },
        ],
      };
      const q = db(),
        original = q.batch;
      let injected = false;
      q.batch = async function (statements: any[]) {
        if (!injected) {
          injected = true;
          if (changed === 'session')
            await q.delete(session).where(eq(session.id, token));
          else
            await q.insert(hrTenantRolePolicy).values({
              id: randomUUID(),
              companyId: f.ctx.companyId,
              role: f.ctx.role,
              permissionsJson: '[]',
              version: 1,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
        }
        return original.call(q, statements);
      };
      try {
        const response = await POST({
          request: new Request('http://localhost:3000/api/hr/bank-exports', {
            method: 'POST',
            headers: {
              cookie: signed,
              origin: 'http://localhost:3000',
              'content-type': 'application/json',
            },
            body: JSON.stringify(payload),
          }),
        });
        assert.equal(injected, true);
        assert.equal(response.ok, false);
      } finally {
        q.batch = original;
      }
      assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
      assert.equal(
        (
          await q
            .select()
            .from(hrPayrollPaymentBatch)
            .where(eq(hrPayrollPaymentBatch.companyId, f.ctx.companyId))
        ).length,
        0
      );
      assert.equal(
        (
          await q
            .select()
            .from(hrOperationReceipt)
            .where(eq(hrOperationReceipt.requestKey, requestId))
        ).length,
        0
      );
      if (changed === 'session') {
        const replacement = randomUUID();
        await q.insert(session).values({
          id: replacement,
          token: replacement,
          userId: f.ctx.userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
        const cookie = `${cookieName}=${encodeURIComponent(`${replacement}.${createHmac('sha256', process.env.AUTH_SECRET!).update(replacement).digest('base64')}`)}`;
        const retry = () =>
          POST({
            request: new Request('http://localhost:3000/api/hr/bank-exports', {
              method: 'POST',
              headers: {
                cookie,
                origin: 'http://localhost:3000',
                'content-type': 'application/json',
              },
              body: JSON.stringify(payload),
            }),
          });
        const first = await retry();
        assert.equal(first.status, 200);
        const result = (await first.json()) as any;
        const second = await retry();
        assert.equal(second.status, 200);
        assert.deepEqual(((await second.json()) as any).data, result.data);
        assert.equal(
          (
            await q
              .select()
              .from(hrPayrollPaymentBatch)
              .where(eq(hrPayrollPaymentBatch.companyId, f.ctx.companyId))
          ).length,
          1
        );
        assert.equal(
          (await row(hrPayroll, f.p.id)).bankReservedCents,
          action === 'batch.createPartial' ? 10000 : 90000
        );
        let replayRevoked = false;
        q.batch = async function (statements: any[]) {
          if (!replayRevoked) {
            replayRevoked = true;
            await q.delete(session).where(eq(session.id, replacement));
          }
          return original.call(q, statements);
        };
        try {
          const revokedReplay = await retry();
          assert.equal(replayRevoked, true);
          assert.equal(revokedReplay.ok, false);
          assert.doesNotMatch(
            await revokedReplay.text(),
            new RegExp(result.data.id)
          );
        } finally {
          q.batch = original;
        }
        assert.equal(
          (
            await q
              .select()
              .from(hrPayrollPaymentBatch)
              .where(eq(hrPayrollPaymentBatch.companyId, f.ctx.companyId))
          ).length,
          1
        );
      }
    });

for (const changed of ['session', 'role policy'] as const)
  for (const view of ['download', 'list'] as const)
    test(`bank ${view} HTTP rejects ${changed} changes before disclosure`, async () => {
      const f = await setup();
      const { artifact } = await exported(f);
      await db()
        .insert(user)
        .values({
          id: f.ctx.userId,
          name: 'Synthetic',
          email: `${f.ctx.userId}@download-http.test`,
        });
      const token = randomUUID();
      await db()
        .insert(session)
        .values({
          id: token,
          token,
          userId: f.ctx.userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
      const { getAuth } = await import('../src/core/auth');
      const { GET } = await import('../src/routes/api/hr/bank-exports');
      const { hrTenantRolePolicy } =
        await import('../src/config/db/hr-tenant-templates-schema');
      const cookieName = (await (await getAuth()).$context).authCookies
        .sessionToken.name;
      const signed = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
      const url = new URL('http://localhost:3000/api/hr/bank-exports');
      url.searchParams.set('companyId', f.ctx.companyId);
      if (view === 'download')
        url.searchParams.set('artifactId', artifact.artifactId!);
      const valid = await GET({
        request: new Request(url, { headers: { cookie: signed } }),
      });
      assert.equal(valid.status, 200);
      const validData = ((await valid.json()) as any).data;
      if (view === 'download') assert.ok(validData.contentBase64);
      else assert.ok(validData.batches.length > 0);
      const q = db(),
        original = q.batch;
      const before = await q
        .select()
        .from(hrAuditLog)
        .where(
          and(
            eq(hrAuditLog.entityId, artifact.artifactId!),
            eq(hrAuditLog.action, 'bankExport.download')
          )
        );
      let revoked = false;
      q.batch = async function (statements: any[]) {
        if (!revoked) {
          revoked = true;
          if (changed === 'session') {
            await q.delete(session).where(eq(session.id, token));
          } else {
            await q.insert(hrTenantRolePolicy).values({
              id: randomUUID(),
              companyId: f.ctx.companyId,
              role: f.ctx.role,
              permissionsJson: '[]',
              version: 1,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
          }
        }
        return original.call(q, statements);
      };
      try {
        const response = await GET({
          request: new Request(url, { headers: { cookie: signed } }),
        });
        assert.equal(revoked, true);
        assert.equal(response.ok, false);
        assert.doesNotMatch(
          await response.text(),
          /contentBase64|Fictional Worker/
        );
      } finally {
        q.batch = original;
      }
      const after = await q
        .select()
        .from(hrAuditLog)
        .where(
          and(
            eq(hrAuditLog.entityId, artifact.artifactId!),
            eq(hrAuditLog.action, 'bankExport.download')
          )
        );
      assert.equal(after.length, before.length);
    });

test(
  'test-only bank recovery actions are never exposed through HTTP',
  { skip: !reviewGate },
  async () => {
    const { savePaymentReviewModeCandidate: saveMode } =
      await import('../src/modules/hr/operations/payment-review-mode-candidate');
    const { hrBankRecoveryReviewCandidate } =
      await import('../src/config/db/hr-bank-recovery-candidate-schema');
    const { POST } = await import('../src/routes/api/hr/bank-exports');
    const { getAuth } = await import('../src/core/auth');
    const f = await setup();
    const { batch } = await submitted(f);
    const [item] = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.batchId, batch.id));
    await saveMode(f.ctx, {
      enabled: true,
      version: 0,
      reason: 'Synthetic review',
      idempotencyKey: requestKey(),
    });
    await db()
      .insert(user)
      .values({
        id: f.ctx.userId,
        name: 'Synthetic',
        email: `${f.ctx.userId}@recovery-http.test`,
      });
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId: f.ctx.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const cookieName = (await (await getAuth()).$context).authCookies
      .sessionToken.name;
    const signed = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
    const createDraft = {
      batchId: batch.id,
      itemId: item.id,
      paidOn: singaporeToday(),
      bankReference: 'Synthetic result',
      evidenceReference: 'Synthetic evidence',
      idempotencyKey: requestKey(),
    };
    const receiptsBefore = (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.companyId, f.ctx.companyId))
    ).length;
    const data = [
      ['batch.recoveryDraft.create', createDraft],
      [
        'batch.recoveryDraft.close',
        {
          recoveryId: 'synthetic-draft',
          version: 1,
          decision: 'cancel',
          reason: 'Synthetic',
          idempotencyKey: requestKey(),
        },
      ],
      [
        'batch.reconcileReviewedCandidate',
        {
          recoveryId: 'synthetic-draft',
          version: 1,
          idempotencyKey: requestKey(),
        },
      ],
    ] as const;
    for (const [action, payload] of data) {
      const response = await POST({
        request: new Request('http://localhost:3000/api/hr/bank-exports', {
          method: 'POST',
          headers: {
            cookie: signed,
            origin: 'http://localhost:3000',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            companyId: f.ctx.companyId,
            action,
            ...payload,
          }),
        }),
      });
      assert.equal(response.status, 404, action);
    }
    assert.equal(
      (
        await db()
          .select()
          .from(hrBankRecoveryReviewCandidate)
          .where(eq(hrBankRecoveryReviewCandidate.companyId, f.ctx.companyId))
      ).length,
      0
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrOperationReceipt)
          .where(eq(hrOperationReceipt.companyId, f.ctx.companyId))
      ).length,
      receiptsBefore
    );
    assert.equal((await row(hrPayrollPaymentItem, item.id)).status, 'reserved');
    assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayment)
          .where(eq(hrPayment.payrollId, f.p.id))
      ).length,
      0
    );
    // The isolated service remains available to its existing tests; this proves
    // the HTTP create was denied at the boundary, not by a bad fixture.
    const draft = await command(
      f.ctx,
      'batch.recoveryDraft.create',
      createDraft
    );
    assert.ok(draft.id);
  }
);

test('bank cash operations reject non-SGD historical data and concurrent currency changes', async () => {
  for (const phase of [
    'create',
    'reconcile',
    'reopen',
    'bank_rejected',
    'bank_returned',
  ] as const) {
    const f = await setup();
    let batchId: string | undefined,
      itemId: string | undefined,
      paymentId: string | undefined;
    if (phase !== 'create') {
      batchId = (await submitted(f)).batch.id;
      const [item] = await db()
        .select()
        .from(hrPayrollPaymentItem)
        .where(eq(hrPayrollPaymentItem.batchId, batchId));
      itemId = item.id;
      if (phase !== 'reconcile' && phase !== 'bank_rejected') {
        const posted = await command(f.ctx, 'batch.reconcileItem', {
          id: batchId,
          version: 3,
          itemId,
          itemVersion: 1,
          paidOn: singaporeToday(),
          bankReference: 'Synthetic posted payment',
          evidenceReference: 'Synthetic',
          idempotencyKey: requestKey(),
        });
        paymentId = posted.paymentId;
      }
    }
    const cash = {
      id: batchId,
      version: phase === 'bank_rejected' ? 3 : 4,
      itemId,
      itemVersion: phase === 'bank_rejected' ? 1 : 2,
      occurredOn: singaporeToday(),
      reason: 'Synthetic',
      evidenceReference: 'Synthetic',
      idempotencyKey: requestKey(),
    };
    const action = () =>
      phase === 'create'
        ? command(f.ctx, 'batch.create', {
            profileId: f.profile.id,
            payrollIds: [f.p.id],
            paymentDate: singaporeToday(),
            reference: 'Synthetic',
            idempotencyKey: requestKey(),
          })
        : phase === 'reconcile'
          ? command(f.ctx, 'batch.reconcileItem', {
              id: batchId,
              version: 3,
              itemId,
              itemVersion: 1,
              paidOn: singaporeToday(),
              bankReference: 'Synthetic',
              evidenceReference: 'Synthetic',
              idempotencyKey: requestKey(),
            })
          : command(
              f.ctx,
              phase === 'reopen'
                ? 'batch.reopenReconciliation'
                : 'batch.releaseItem',
              {
                ...cash,
                ...(phase === 'bank_returned' || phase === 'bank_rejected'
                  ? { outcome: phase }
                  : {}),
              }
            );
    for (const target of paymentId
      ? (['payroll', 'payment'] as const)
      : (['payroll'] as const)) {
      const table = target === 'payroll' ? hrPayroll : hrPayment,
        targetId = target === 'payroll' ? f.p.id : paymentId!;
      await db()
        .update(table)
        .set({ currency: 'USD' })
        .where(eq(table.id, targetId));
      await assert.rejects(action());
      await db()
        .update(table)
        .set({ currency: 'SGD' })
        .where(eq(table.id, targetId));
      const database = db(),
        originalBatch = database.batch;
      let injected = false;
      database.batch = async function (...args: any[]) {
        database.batch = originalBatch;
        injected = true;
        await database
          .update(table)
          .set({ currency: 'USD' })
          .where(eq(table.id, targetId));
        return originalBatch.apply(this, args);
      };
      try {
        await assert.rejects(action());
      } finally {
        database.batch = originalBatch;
      }
      assert.ok(injected, `${phase}/${target}`);
      assert.equal(
        (await row(hrPayroll, f.p.id)).paidCents,
        paymentId ? 90000 : 0
      );
      if (paymentId) {
        assert.equal((await row(hrPayment, paymentId)).status, 'posted');
        assert.equal(
          (
            await db()
              .select()
              .from(hrPayment)
              .where(eq(hrPayment.reversesPaymentId, paymentId))
          ).length,
          0
        );
      }
      await db()
        .update(table)
        .set({ currency: 'SGD' })
        .where(eq(table.id, targetId));
    }
  }
});

test(
  'test-only payment review gate blocks bank payment pathways without affecting other tenants',
  { skip: !reviewGate },
  async () => {
    const { savePaymentReviewModeCandidate: saveMode } =
      await import('../src/modules/hr/operations/payment-review-mode-candidate');
    const f = await setup(),
      g = await setup();
    const { batch, artifact } = await submitted(f);
    const [item] = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.batchId, batch.id));
    const enabled = {
      enabled: true,
      version: 0,
      reason: 'Synthetic review mode',
      idempotencyKey: requestKey(),
    };
    await saveMode(f.ctx, enabled);
    await assert.rejects(
      command(f.ctx, 'batch.create', {
        profileId: f.profile.id,
        payrollIds: [f.p.id],
        paymentDate: singaporeToday(),
        reference: 'Synthetic',
        idempotencyKey: requestKey(),
      }),
      /unavailable while test payment review/
    );
    await assert.rejects(
      command(f.ctx, 'batch.createPartial', {
        profileId: f.profile.id,
        payrollIds: [f.p.id],
        paymentDate: singaporeToday(),
        reference: 'Synthetic',
        expectedRecipients: [
          {
            payrollId: f.p.id,
            payrollVersion: f.p.version,
            beneficiaryId: f.beneficiary.id,
            beneficiaryVersion: 2,
            amountCents: 100,
          },
        ],
        idempotencyKey: requestKey(),
      }),
      /unavailable while test payment review/
    );
    await assert.rejects(
      command(f.ctx, 'batch.export', {
        id: batch.id,
        version: 3,
        idempotencyKey: requestKey(),
      }),
      /unavailable while test payment review/
    );
    await assert.rejects(
      downloadBankExport(f.ctx, artifact.artifactId!),
      /unavailable while test payment review/
    );
    const reconcile = {
      id: batch.id,
      version: 3,
      itemId: item.id,
      itemVersion: 1,
      paidOn: singaporeToday(),
      bankReference: 'Synthetic',
      evidenceReference: 'Synthetic',
      idempotencyKey: requestKey(),
    };
    await assert.rejects(
      command(f.ctx, 'batch.reconcileItem', reconcile),
      /unavailable while test payment review/
    );
    assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
    assert.equal((await row(hrPayrollPaymentItem, item.id)).status, 'reserved');
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayment)
          .where(eq(hrPayment.payrollId, f.p.id))
      ).length,
      0
    );
    const allowed = await create(g);
    assert.ok(allowed.id);
    const prior = await setup();
    const priorBatch = (await submitted(prior)).batch;
    const [priorItem] = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.batchId, priorBatch.id));
    const earlier = {
      id: priorBatch.id,
      version: 3,
      itemId: priorItem.id,
      itemVersion: 1,
      paidOn: singaporeToday(),
      bankReference: 'Earlier recorded result',
      evidenceReference: 'Synthetic',
      idempotencyKey: requestKey(),
    };
    const oldReceipt = await command(prior.ctx, 'batch.reconcileItem', earlier);
    await saveMode(prior.ctx, { ...enabled, idempotencyKey: requestKey() });
    assert.deepEqual(
      await command(prior.ctx, 'batch.reconcileItem', earlier),
      oldReceipt
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayment)
          .where(eq(hrPayment.payrollId, prior.p.id))
      ).length,
      1
    );
  }
);

test(
  'in-flight recovery candidate requires prior artifact, submission and an independent checker',
  { skip: !reviewGate },
  async () => {
    const { savePaymentReviewModeCandidate: saveMode } =
      await import('../src/modules/hr/operations/payment-review-mode-candidate');
    const f = await setup(),
      foreign = await setup();
    const batch = await create(f);
    const exporter = await independentChecker(f.ctx);
    const artifact = await command(exporter, 'batch.export', {
      id: batch.id,
      version: 1,
      idempotencyKey: requestKey(),
    });
    const delivered = await downloadBankExport(exporter, artifact.artifactId);
    assert.ok(delivered.contentBase64);
    const [item] = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.batchId, batch.id));
    const checker = await checkerFor(f.ctx);
    const submitter = await independentChecker(f.ctx);
    await saveMode(f.ctx, {
      enabled: true,
      version: 0,
      reason: 'Synthetic',
      idempotencyKey: requestKey(),
    });
    const createDraft = {
      batchId: batch.id,
      itemId: item.id,
      paidOn: singaporeToday(),
      bankReference: 'Synthetic bank result',
      evidenceReference: 'Synthetic evidence',
      idempotencyKey: requestKey(),
    };
    await assert.rejects(
      command(f.ctx, 'batch.recoveryDraft.create', createDraft),
      /submission evidence/
    );
    await command(submitter, 'batch.recordSubmission', {
      id: batch.id,
      version: 2,
      bankReference: 'Synthetic submission',
      evidenceReference: 'Synthetic upload',
      idempotencyKey: requestKey(),
    });
    await db()
      .update(hrPayrollPaymentBatch)
      .set({ submittedBy: null })
      .where(eq(hrPayrollPaymentBatch.id, batch.id));
    await assert.rejects(
      command(f.ctx, 'batch.recoveryDraft.create', createDraft),
      /submission evidence/
    );
    await db()
      .update(hrPayrollPaymentBatch)
      .set({ submittedBy: submitter.userId })
      .where(eq(hrPayrollPaymentBatch.id, batch.id));
    await assert.rejects(
      command(f.ctx, 'batch.reconcileItem', {
        id: batch.id,
        version: 3,
        itemId: item.id,
        itemVersion: 1,
        paidOn: singaporeToday(),
        bankReference: 'Synthetic',
        evidenceReference: 'Synthetic',
        idempotencyKey: requestKey(),
      }),
      /unavailable while test payment review/
    );
    const draft = await command(
      f.ctx,
      'batch.recoveryDraft.create',
      createDraft
    );
    assert.deepEqual(
      await command(f.ctx, 'batch.recoveryDraft.create', createDraft),
      draft
    );
    await assert.rejects(
      saveMode(f.ctx, {
        enabled: false,
        version: 1,
        reason: 'Synthetic',
        idempotencyKey: requestKey(),
      })
    );
    const { capturePaymentReviewMode } =
      await import('../src/modules/hr/core/payment-review-mode-candidate');
    assert.equal(
      (await capturePaymentReviewMode(f.ctx.companyId))?.enabled,
      true
    );
    const approve = {
      recoveryId: draft.id,
      version: 1,
      idempotencyKey: requestKey(),
    };
    await assert.rejects(
      command(f.ctx, 'batch.reconcileReviewedCandidate', approve),
      /independent/
    );
    await assert.rejects(
      command(submitter, 'batch.reconcileReviewedCandidate', approve),
      /independent/
    );
    await assert.rejects(
      command(exporter, 'batch.reconcileReviewedCandidate', approve),
      /independent/
    );
    await assert.rejects(
      command(foreign.ctx, 'batch.reconcileReviewedCandidate', approve)
    );
    await assert.rejects(
      command(checker, 'batch.reconcileReviewedCandidate', {
        ...approve,
        bankReference: 'tampered',
      })
    );
    const database = db(),
      originalBatch = database.batch;
    let injected = false;
    database.batch = async function (...args: any[]) {
      database.batch = originalBatch;
      injected = true;
      await database
        .update(hrPayrollPaymentBatch)
        .set({ submittedBy: checker.userId })
        .where(eq(hrPayrollPaymentBatch.id, batch.id));
      return originalBatch.apply(this, args);
    };
    try {
      await assert.rejects(
        command(checker, 'batch.reconcileReviewedCandidate', approve)
      );
    } finally {
      database.batch = originalBatch;
    }
    assert.ok(injected);
    assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
    await db()
      .update(hrPayrollPaymentBatch)
      .set({ submittedBy: submitter.userId })
      .where(eq(hrPayrollPaymentBatch.id, batch.id));
    for (const revoked of [f.ctx, checker]) {
      let interrupted = false;
      database.batch = async function (...args: any[]) {
        database.batch = originalBatch;
        interrupted = true;
        await database
          .update(hrMembership)
          .set({ active: false })
          .where(eq(hrMembership.id, revoked.membershipId));
        return originalBatch.apply(this, args);
      };
      try {
        await assert.rejects(
          command(checker, 'batch.reconcileReviewedCandidate', approve)
        );
      } finally {
        database.batch = originalBatch;
        await database
          .update(hrMembership)
          .set({ active: true })
          .where(eq(hrMembership.id, revoked.membershipId));
      }
      assert.ok(interrupted);
      assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
    }
    const [posted, concurrentReplay] = await Promise.all([
      command(checker, 'batch.reconcileReviewedCandidate', approve),
      command(checker, 'batch.reconcileReviewedCandidate', approve),
    ]);
    assert.deepEqual(concurrentReplay, posted);
    assert.deepEqual(
      await command(checker, 'batch.reconcileReviewedCandidate', approve),
      posted
    );
    assert.equal((await row(hrPayroll, f.p.id)).paidCents, 90000);
    assert.equal((await row(hrPayrollPaymentItem, item.id)).status, 'posted');
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayment)
          .where(eq(hrPayment.payrollId, f.p.id))
      ).length,
      1
    );
  }
);

test(
  'in-flight recovery drafts reject beneficiaries and can be independently closed',
  { skip: !reviewGate },
  async () => {
    const { savePaymentReviewModeCandidate: saveMode } =
      await import('../src/modules/hr/operations/payment-review-mode-candidate');
    const f = await setup(),
      { batch } = await submitted(f),
      checker = await checkerFor(f.ctx);
    const [item] = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.batchId, batch.id));
    const beneficiaryId = id('beneficiary');
    await db()
      .insert(hrMembership)
      .values({
        id: id('member'),
        companyId: f.ctx.companyId,
        userId: beneficiaryId,
        role: 'finance',
        personId: f.personId,
        ...meta(beneficiaryId),
      });
    const beneficiary = await getContext(beneficiaryId, f.ctx.companyId);
    await saveMode(f.ctx, {
      enabled: true,
      version: 0,
      reason: 'Synthetic',
      idempotencyKey: requestKey(),
    });
    const create = () => ({
      batchId: batch.id,
      itemId: item.id,
      paidOn: singaporeToday(),
      bankReference: 'Synthetic',
      evidenceReference: 'Synthetic',
      idempotencyKey: requestKey(),
    });
    await assert.rejects(
      command(beneficiary, 'batch.recoveryDraft.create', create()),
      /beneficiary/
    );
    const first = await command(f.ctx, 'batch.recoveryDraft.create', create());
    await assert.rejects(
      command(beneficiary, 'batch.reconcileReviewedCandidate', {
        recoveryId: first.id,
        version: 1,
        idempotencyKey: requestKey(),
      }),
      /independent/
    );
    await assert.rejects(
      command(f.ctx, 'batch.recoveryDraft.close', {
        recoveryId: first.id,
        version: 1,
        decision: 'reject',
        reason: 'Synthetic',
        idempotencyKey: requestKey(),
      }),
      /eligible/
    );
    const cancel = {
      recoveryId: first.id,
      version: 1,
      decision: 'cancel',
      reason: 'Synthetic cancellation',
      idempotencyKey: requestKey(),
    };
    const closed = await command(f.ctx, 'batch.recoveryDraft.close', cancel);
    assert.deepEqual(
      await command(f.ctx, 'batch.recoveryDraft.close', cancel),
      closed
    );
    const second = await command(f.ctx, 'batch.recoveryDraft.create', create());
    await command(checker, 'batch.recoveryDraft.close', {
      recoveryId: second.id,
      version: 1,
      decision: 'reject',
      reason: 'Synthetic rejection',
      idempotencyKey: requestKey(),
    });
    await saveMode(f.ctx, {
      enabled: false,
      version: 1,
      reason: 'Synthetic disabled',
      idempotencyKey: requestKey(),
    });
    assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
    assert.equal((await row(hrPayrollPaymentItem, item.id)).status, 'reserved');
  }
);

test(
  'in-flight recovery rejects damage to another frozen item even after preflight',
  { skip: !reviewGate },
  async () => {
    const { savePaymentReviewModeCandidate: saveMode } =
      await import('../src/modules/hr/operations/payment-review-mode-candidate');
    const f = await setup(),
      second = await payroll(f.ctx, f.personId, true, '2026-11');
    const batch = await create(f, [f.p.id, second.id]);
    await command(f.ctx, 'batch.export', {
      id: batch.id,
      version: 1,
      idempotencyKey: requestKey(),
    });
    await command(f.ctx, 'batch.recordSubmission', {
      id: batch.id,
      version: 2,
      bankReference: 'Synthetic submission',
      evidenceReference: 'Synthetic',
      idempotencyKey: requestKey(),
    });
    const items = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.batchId, batch.id));
    assert.equal(items.length, 2);
    await saveMode(f.ctx, {
      enabled: true,
      version: 0,
      reason: 'Synthetic',
      idempotencyKey: requestKey(),
    });
    const createDraft = {
      batchId: batch.id,
      itemId: items[0].id,
      paidOn: singaporeToday(),
      bankReference: 'Synthetic bank result',
      evidenceReference: 'Synthetic',
      idempotencyKey: requestKey(),
    };
    await db()
      .update(hrPayrollPaymentItem)
      .set({ employeeName: 'Tampered other item' })
      .where(eq(hrPayrollPaymentItem.id, items[1].id));
    await assert.rejects(
      command(f.ctx, 'batch.recoveryDraft.create', createDraft),
      /inconsistent/
    );
    await db()
      .update(hrPayrollPaymentItem)
      .set({ employeeName: items[1].employeeName })
      .where(eq(hrPayrollPaymentItem.id, items[1].id));
    const draft = await command(
      f.ctx,
      'batch.recoveryDraft.create',
      createDraft
    );
    const checker = await checkerFor(f.ctx),
      approve = {
        recoveryId: draft.id,
        version: 1,
        idempotencyKey: requestKey(),
      };
    const database = db(),
      originalBatch = database.batch;
    let injected = false;
    database.batch = async function (...args: any[]) {
      database.batch = originalBatch;
      injected = true;
      await database
        .update(hrPayrollPaymentItem)
        .set({ employeeName: 'Concurrent tampering' })
        .where(eq(hrPayrollPaymentItem.id, items[1].id));
      return originalBatch.apply(this, args);
    };
    try {
      await assert.rejects(
        command(checker, 'batch.reconcileReviewedCandidate', approve)
      );
    } finally {
      database.batch = originalBatch;
    }
    assert.ok(injected);
    assert.equal(
      (await row(hrPayrollPaymentItem, items[0].id)).status,
      'reserved'
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayment)
          .where(eq(hrPayment.payrollId, items[0].payrollId))
      ).length,
      0
    );
    await db()
      .update(hrPayrollPaymentItem)
      .set({ employeeName: items[1].employeeName })
      .where(eq(hrPayrollPaymentItem.id, items[1].id));
    const otherCompany = await fixture();
    let deletedItem = false,
      deletionError: unknown;
    database.batch = async function (...args: any[]) {
      database.batch = originalBatch;
      await database
        .delete(hrPayrollPaymentItem)
        .where(eq(hrPayrollPaymentItem.id, items[1].id));
      deletedItem = true;
      try {
        await database
          .delete(hrPayroll)
          .where(eq(hrPayroll.id, items[1].payrollId));
      } catch (error) {
        deletionError = error;
        throw error;
      }
      return originalBatch.apply(this, args);
    };
    try {
      await assert.rejects(
        command(checker, 'batch.reconcileReviewedCandidate', approve)
      );
    } finally {
      database.batch = originalBatch;
    }
    assert.ok(deletedItem);
    const errorChain: string[] = [];
    let errorCause: unknown = deletionError;
    for (let depth = 0; depth < 5 && errorCause; depth++) {
      errorChain.push(String(errorCause));
      errorCause = errorCause instanceof Error ? errorCause.cause : undefined;
    }
    assert.match(errorChain.join(' '), /foreign key/i);
    assert.equal(
      (await row(hrPayrollPaymentItem, items[0].id)).status,
      'reserved'
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayment)
          .where(eq(hrPayment.payrollId, items[0].payrollId))
      ).length,
      0
    );
    await db().insert(hrPayrollPaymentItem).values(items[1]);
    for (const missing of ['item', 'payroll'] as const) {
      let reachedGuard = false;
      database.batch = async function (...args: any[]) {
        database.batch = originalBatch;
        if (missing === 'item')
          await database
            .delete(hrPayrollPaymentItem)
            .where(eq(hrPayrollPaymentItem.id, items[1].id));
        else
          await database
            .update(hrPayroll)
            .set({ companyId: otherCompany.ctx.companyId })
            .where(eq(hrPayroll.id, items[1].payrollId));
        reachedGuard = true;
        return originalBatch.apply(this, args);
      };
      try {
        await assert.rejects(
          command(checker, 'batch.reconcileReviewedCandidate', approve)
        );
      } finally {
        database.batch = originalBatch;
      }
      assert.ok(reachedGuard, missing);
      assert.equal(
        (await row(hrPayrollPaymentItem, items[0].id)).status,
        'reserved'
      );
      assert.equal(
        (
          await db()
            .select()
            .from(hrPayment)
            .where(eq(hrPayment.payrollId, items[0].payrollId))
        ).length,
        0
      );
      if (missing === 'item')
        await db().insert(hrPayrollPaymentItem).values(items[1]);
      else
        await db()
          .update(hrPayroll)
          .set({ companyId: f.ctx.companyId })
          .where(eq(hrPayroll.id, items[1].payrollId));
    }
    await command(checker, 'batch.reconcileReviewedCandidate', approve);
    assert.equal(
      (await row(hrPayrollPaymentItem, items[0].id)).status,
      'posted'
    );
  }
);

test(
  'in-flight freeze captures export that commits immediately before the enable transaction',
  { skip: !reviewGate },
  async () => {
    const { savePaymentReviewModeCandidate: saveMode } =
      await import('../src/modules/hr/operations/payment-review-mode-candidate');
    const { hrBankInflightReviewCandidate: frozen } =
      await import('../src/config/db/hr-bank-recovery-candidate-schema');
    const f = await setup(),
      batch = await create(f),
      other = await setup();
    const database = db(),
      originalBatch = database.batch;
    let injected = false;
    database.batch = async function (...args: any[]) {
      database.batch = originalBatch;
      injected = true;
      await command(f.ctx, 'batch.export', {
        id: batch.id,
        version: 1,
        idempotencyKey: requestKey(),
      });
      return originalBatch.apply(this, args);
    };
    try {
      await saveMode(f.ctx, {
        enabled: true,
        version: 0,
        reason: 'Synthetic race',
        idempotencyKey: requestKey(),
      });
    } finally {
      database.batch = originalBatch;
    }
    assert.ok(injected);
    const rows = await db()
      .select()
      .from(frozen)
      .where(eq(frozen.companyId, f.ctx.companyId));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].batchId, batch.id);
    assert.equal(
      (
        await db()
          .select()
          .from(frozen)
          .where(eq(frozen.companyId, other.ctx.companyId))
      ).length,
      0
    );
    const item = await row(hrPayrollPaymentItem, rows[0].itemId);
    await command(f.ctx, 'batch.recordSubmission', {
      id: batch.id,
      version: 2,
      bankReference: 'Synthetic submission',
      evidenceReference: 'Synthetic',
      idempotencyKey: requestKey(),
    });
    const draft = await command(f.ctx, 'batch.recoveryDraft.create', {
      batchId: batch.id,
      itemId: item.id,
      paidOn: singaporeToday(),
      bankReference: 'Synthetic payment',
      evidenceReference: 'Synthetic',
      idempotencyKey: requestKey(),
    });
    await command(await checkerFor(f.ctx), 'batch.reconcileReviewedCandidate', {
      recoveryId: draft.id,
      version: 1,
      idempotencyKey: requestKey(),
    });
    assert.equal((await row(hrPayrollPaymentItem, item.id)).status, 'posted');
  }
);

test(
  'in-flight freeze retains a submission racing either side of enabling review',
  { skip: !reviewGate },
  async () => {
    const { savePaymentReviewModeCandidate: saveMode } =
      await import('../src/modules/hr/operations/payment-review-mode-candidate');
    const { hrBankInflightReviewCandidate: frozen } =
      await import('../src/config/db/hr-bank-recovery-candidate-schema');
    for (const first of ['submission', 'enable'] as const) {
      const f = await setup(),
        { batch } = await exported(f);
      const enable = {
        enabled: true,
        version: 0,
        reason: 'Synthetic enable race',
        idempotencyKey: requestKey(),
      };
      const submission = {
        id: batch.id,
        version: 2,
        bankReference: 'Synthetic submission',
        evidenceReference: 'Synthetic',
        idempotencyKey: requestKey(),
      };
      const database = db(),
        originalBatch = database.batch;
      let injected = false;
      database.batch = async function (...args: any[]) {
        database.batch = originalBatch;
        injected = true;
        if (first === 'submission')
          await command(f.ctx, 'batch.recordSubmission', submission);
        else await saveMode(f.ctx, enable);
        return originalBatch.apply(this, args);
      };
      try {
        if (first === 'submission') await saveMode(f.ctx, enable);
        else await command(f.ctx, 'batch.recordSubmission', submission);
      } finally {
        database.batch = originalBatch;
      }
      assert.ok(injected);
      const rows = await db()
        .select()
        .from(frozen)
        .where(eq(frozen.companyId, f.ctx.companyId));
      assert.equal(rows.length, 1);
      const item = await row(hrPayrollPaymentItem, rows[0].itemId);
      const draft = await command(f.ctx, 'batch.recoveryDraft.create', {
        batchId: batch.id,
        itemId: item.id,
        paidOn: singaporeToday(),
        bankReference: 'Synthetic payment',
        evidenceReference: 'Synthetic',
        idempotencyKey: requestKey(),
      });
      await command(
        await checkerFor(f.ctx),
        'batch.reconcileReviewedCandidate',
        { recoveryId: draft.id, version: 1, idempotencyKey: requestKey() }
      );
      assert.equal((await row(hrPayrollPaymentItem, item.id)).status, 'posted');
    }
  }
);

test('payment review gate never queries candidate storage outside its test-only switch', async () => {
  const { capturePaymentReviewMode } =
    await import('../src/modules/hr/core/payment-review-mode-candidate');
  const database = db(),
    oldSelect = database.select;
  const oldEnv = process.env.NODE_ENV,
    oldGate = process.env.HR_PAYMENT_REVIEW_CANDIDATE;
  database.select = () => {
    throw new Error('Unexpected database query');
  };
  try {
    process.env.NODE_ENV = 'production';
    process.env.HR_PAYMENT_REVIEW_CANDIDATE = '1';
    assert.equal(await capturePaymentReviewMode('synthetic'), null);
    process.env.NODE_ENV = 'test';
    delete process.env.HR_PAYMENT_REVIEW_CANDIDATE;
    assert.equal(await capturePaymentReviewMode('synthetic'), null);
  } finally {
    database.select = oldSelect;
    if (oldEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = oldEnv;
    if (oldGate === undefined) delete process.env.HR_PAYMENT_REVIEW_CANDIDATE;
    else process.env.HR_PAYMENT_REVIEW_CANDIDATE = oldGate;
  }
});

test(
  'test-only review mode races fail closed for bank creation, export, download and reconciliation',
  { skip: !reviewGate },
  async () => {
    const { savePaymentReviewModeCandidate: saveMode } =
      await import('../src/modules/hr/operations/payment-review-mode-candidate');
    for (const phase of [
      'create',
      'export',
      'download',
      'reconcile',
    ] as const) {
      const f = await setup();
      let batchId: string | undefined,
        artifactId: string | undefined,
        itemId: string | undefined;
      if (phase === 'export') batchId = (await create(f)).id;
      if (phase === 'download') {
        const result = await exported(f);
        batchId = result.batch.id;
        artifactId = result.artifact.artifactId;
      }
      if (phase === 'reconcile') {
        batchId = (await submitted(f)).batch.id;
        const [item] = await db()
          .select()
          .from(hrPayrollPaymentItem)
          .where(eq(hrPayrollPaymentItem.batchId, batchId));
        itemId = item.id;
        // Exercise an existing disabled setting as well as the no-row case.
        await saveMode(f.ctx, {
          enabled: false,
          version: 0,
          reason: 'Synthetic existing disabled setting',
          idempotencyKey: requestKey(),
        });
      }
      const operations = {
        create: () =>
          command(f.ctx, 'batch.create', {
            profileId: f.profile.id,
            payrollIds: [f.p.id],
            paymentDate: singaporeToday(),
            reference: 'Synthetic',
            idempotencyKey: requestKey(),
          }),
        export: () =>
          command(f.ctx, 'batch.export', {
            id: batchId!,
            version: 1,
            idempotencyKey: requestKey(),
          }),
        download: () => downloadBankExport(f.ctx, artifactId!),
        reconcile: () =>
          command(f.ctx, 'batch.reconcileItem', {
            id: batchId!,
            version: 3,
            itemId,
            itemVersion: 1,
            paidOn: singaporeToday(),
            bankReference: 'Synthetic',
            evidenceReference: 'Synthetic',
            idempotencyKey: requestKey(),
          }),
      };
      const database = db(),
        originalBatch = database.batch;
      let injected = false;
      database.batch = async function (...args: any[]) {
        database.batch = originalBatch;
        injected = true;
        await saveMode(f.ctx, {
          enabled: true,
          version: phase === 'reconcile' ? 1 : 0,
          reason: 'Synthetic race',
          idempotencyKey: requestKey(),
        });
        return originalBatch.apply(this, args);
      };
      try {
        await assert.rejects(operations[phase]());
      } finally {
        database.batch = originalBatch;
      }
      assert.ok(injected, phase);
      assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0, phase);
      assert.equal(
        (
          await db()
            .select()
            .from(hrPayment)
            .where(eq(hrPayment.payrollId, f.p.id))
        ).length,
        0,
        phase
      );
      if (phase === 'create')
        assert.equal(
          (
            await db()
              .select()
              .from(hrPayrollPaymentBatch)
              .where(eq(hrPayrollPaymentBatch.companyId, f.ctx.companyId))
          ).length,
          0
        );
      if (phase === 'export')
        assert.equal(
          (
            await db()
              .select()
              .from(hrBankExportArtifact)
              .where(eq(hrBankExportArtifact.batchId, batchId!))
          ).length,
          0
        );
      if (phase === 'download')
        assert.equal(
          (
            await db()
              .select()
              .from(hrAuditLog)
              .where(
                and(
                  eq(hrAuditLog.entityId, artifactId!),
                  eq(hrAuditLog.action, 'bankExport.download')
                )
              )
          ).length,
          0
        );
      if (phase === 'reconcile')
        assert.equal(
          (await row(hrPayrollPaymentItem, itemId!)).status,
          'reserved'
        );
    }
  }
);

test('bank reconciliation uses each tenant civil day and guards time zone changes', async () => {
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-01T05:00:00Z') });
  try {
    const sg = await setup(),
      ny = await setup();
    const sgBatch = (await submitted(sg)).batch;
    const nyBatch = (await submitted(ny)).batch;
    const [sgItem] = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.batchId, sgBatch.id));
    const [nyItem] = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.batchId, nyBatch.id));
    await db()
      .update(hrCompany)
      .set({ timezone: 'Asia/Singapore' })
      .where(eq(hrCompany.id, sg.ctx.companyId));
    await db()
      .update(hrCompany)
      .set({ timezone: 'America/New_York' })
      .where(eq(hrCompany.id, ny.ctx.companyId));
    const input = (batchId: string, itemId: string, paidOn: string) => ({
      id: batchId,
      version: 3,
      itemId,
      itemVersion: 1,
      paidOn,
      bankReference: 'SYNTHETIC-RESULT',
      evidenceReference: 'Synthetic recorded evidence',
      idempotencyKey: requestKey(),
    });
    const sgInput = input(sgBatch.id, sgItem.id, '2026-11-02');
    const nyFuture = input(nyBatch.id, nyItem.id, '2026-11-02');
    const nyInput = input(nyBatch.id, nyItem.id, '2026-11-01');
    mock.timers.setTime(new Date('2026-11-01T16:00:00Z').getTime());
    // Export planning is a Singapore channel date, independently of tenant zone.
    await assert.rejects(
      command(ny.ctx, 'batch.create', {
        profileId: ny.profile.id,
        payrollIds: [ny.p.id],
        paymentDate: '2026-11-01',
        reference: 'Synthetic',
        idempotencyKey: requestKey(),
      }),
      /Payment date cannot be in the past/
    );
    const settled = await command(sg.ctx, 'batch.reconcileItem', sgInput);
    assert.equal((await row(hrPayroll, sg.p.id)).paidCents, 90000);
    await assert.rejects(
      command(ny.ctx, 'batch.reconcileItem', nyFuture),
      /cannot be in the future/
    );
    assert.equal((await row(hrPayroll, ny.p.id)).paidCents, 0);
    assert.equal(
      (await row(hrPayrollPaymentItem, nyItem.id)).status,
      'reserved'
    );
    await db()
      .update(hrCompany)
      .set({ timezone: 'Invalid/Timezone' })
      .where(eq(hrCompany.id, ny.ctx.companyId));
    await assert.rejects(
      command(ny.ctx, 'batch.reconcileItem', nyInput),
      /time zone is invalid/i
    );
    assert.equal((await row(hrPayroll, ny.p.id)).paidCents, 0);
    // A committed receipt remains replayable if configuration later changes.
    await db()
      .update(hrCompany)
      .set({ timezone: 'Invalid/Timezone' })
      .where(eq(hrCompany.id, sg.ctx.companyId));
    assert.deepEqual(
      await command(sg.ctx, 'batch.reconcileItem', sgInput),
      settled
    );
    await db()
      .update(hrCompany)
      .set({ timezone: 'America/New_York' })
      .where(eq(hrCompany.id, ny.ctx.companyId));
    const database = db(),
      originalBatch = database.batch;
    let injected = false;
    database.batch = async function (...args: any[]) {
      database.batch = originalBatch;
      injected = true;
      await database
        .update(hrCompany)
        .set({ timezone: 'Asia/Singapore' })
        .where(eq(hrCompany.id, ny.ctx.companyId));
      return originalBatch.apply(this, args);
    };
    try {
      await assert.rejects(command(ny.ctx, 'batch.reconcileItem', nyInput));
    } finally {
      database.batch = originalBatch;
    }
    assert.ok(injected);
    assert.equal((await row(hrPayroll, ny.p.id)).paidCents, 0);
    assert.equal(
      (await row(hrPayrollPaymentItem, nyItem.id)).status,
      'reserved'
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayment)
          .where(eq(hrPayment.payrollId, ny.p.id))
      ).length,
      0
    );
    await db()
      .update(hrCompany)
      .set({ timezone: 'America/New_York' })
      .where(eq(hrCompany.id, ny.ctx.companyId));
    await command(ny.ctx, 'batch.reconcileItem', nyInput);
    assert.equal((await row(hrPayroll, ny.p.id)).paidCents, 90000);
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayment)
          .where(eq(hrPayment.payrollId, ny.p.id))
      ).length,
      1
    );
  } finally {
    mock.timers.reset();
  }
});

for (const kind of ['reopen', 'bank_rejected', 'bank_returned'] as const)
  test(`bank ${kind} uses tenant civil date and rechecks original facts`, async () => {
    const prepare = async () => {
      const f = await setup();
      const batch = (await submitted(f)).batch;
      const [item] = await db()
        .select()
        .from(hrPayrollPaymentItem)
        .where(eq(hrPayrollPaymentItem.batchId, batch.id));
      if (kind !== 'bank_rejected')
        await command(f.ctx, 'batch.reconcileItem', {
          id: batch.id,
          version: 3,
          itemId: item.id,
          itemVersion: 1,
          paidOn: '2026-11-01',
          bankReference: 'SYNTHETIC-PAID',
          evidenceReference: 'Synthetic',
          idempotencyKey: requestKey(),
        });
      const action =
        kind === 'reopen' ? 'batch.reopenReconciliation' : 'batch.releaseItem';
      const input = {
        id: batch.id,
        version: kind === 'bank_rejected' ? 3 : 4,
        itemId: item.id,
        itemVersion: kind === 'bank_rejected' ? 1 : 2,
        ...(kind === 'reopen' ? {} : { outcome: kind }),
        occurredOn: '2026-11-01',
        reason: 'Synthetic',
        evidenceReference: 'Synthetic',
        idempotencyKey: requestKey(),
      };
      return { ...f, batch, item, action, input };
    };
    mock.timers.enable({
      apis: ['Date'],
      now: new Date('2026-11-01T05:00:00Z'),
    });
    try {
      const sg = await prepare(),
        ny = await prepare();
      await db()
        .update(hrCompany)
        .set({ timezone: 'America/New_York' })
        .where(eq(hrCompany.id, ny.ctx.companyId));
      await db()
        .update(hrCompany)
        .set({ timezone: 'Asia/Singapore' })
        .where(eq(hrCompany.id, sg.ctx.companyId));
      const payment =
        kind === 'bank_rejected'
          ? undefined
          : await row(
              hrPayment,
              (await row(hrPayrollPaymentItem, ny.item.id)).paymentId
            );
      mock.timers.setTime(new Date('2026-11-01T16:00:00Z').getTime());
      const sgInput = { ...sg.input, occurredOn: '2026-11-02' };
      const done = await command(sg.ctx, sg.action, sgInput);
      await assert.rejects(
        command(ny.ctx, ny.action, { ...ny.input, occurredOn: '2026-11-02' }),
        /cannot be in the future/
      );
      if (payment)
        await assert.rejects(
          command(ny.ctx, ny.action, { ...ny.input, occurredOn: '2026-10-31' }),
          /before the original payment date/
        );
      await db()
        .update(hrCompany)
        .set({ timezone: 'Invalid/Timezone' })
        .where(eq(hrCompany.id, ny.ctx.companyId));
      await assert.rejects(
        command(ny.ctx, ny.action, ny.input),
        /time zone is invalid/i
      );
      await db()
        .update(hrCompany)
        .set({ timezone: 'Invalid/Timezone' })
        .where(eq(hrCompany.id, sg.ctx.companyId));
      assert.deepEqual(await command(sg.ctx, sg.action, sgInput), done);
      await db()
        .update(hrCompany)
        .set({ timezone: 'America/New_York' })
        .where(eq(hrCompany.id, ny.ctx.companyId));
      const database = db(),
        originalBatch = database.batch;
      for (const race of payment
        ? (['timezone', 'paidOn'] as const)
        : (['timezone'] as const)) {
        let injected = false;
        database.batch = async function (...args: any[]) {
          database.batch = originalBatch;
          injected = true;
          if (race === 'timezone')
            await database
              .update(hrCompany)
              .set({ timezone: 'Asia/Singapore' })
              .where(eq(hrCompany.id, ny.ctx.companyId));
          else
            await database
              .update(hrPayment)
              .set({ paidOn: '2026-11-02' })
              .where(eq(hrPayment.id, payment!.id));
          return originalBatch.apply(this, args);
        };
        try {
          await assert.rejects(command(ny.ctx, ny.action, ny.input));
        } finally {
          database.batch = originalBatch;
        }
        assert.ok(injected);
        assert.equal(
          (await row(hrPayrollPaymentItem, ny.item.id)).status,
          kind === 'bank_rejected' ? 'reserved' : 'posted'
        );
        assert.equal(
          (await row(hrPayroll, ny.p.id)).paidCents,
          kind === 'bank_rejected' ? 0 : 90000
        );
        if (payment)
          assert.equal(
            (
              await db()
                .select()
                .from(hrPayment)
                .where(eq(hrPayment.reversesPaymentId, payment.id))
            ).length,
            0
          );
        if (race === 'timezone')
          await db()
            .update(hrCompany)
            .set({ timezone: 'America/New_York' })
            .where(eq(hrCompany.id, ny.ctx.companyId));
        else
          await db()
            .update(hrPayment)
            .set({ paidOn: '2026-11-01' })
            .where(eq(hrPayment.id, payment!.id));
      }
      await command(ny.ctx, ny.action, ny.input);
      const final = await row(hrPayroll, ny.p.id);
      assert.equal(final.paidCents, 0);
      assert.equal(final.bankReservedCents, kind === 'reopen' ? 90000 : 0);
      assert.equal(
        (await row(hrPayrollPaymentItem, ny.item.id)).status,
        kind === 'reopen' ? 'reserved' : 'released'
      );
    } finally {
      mock.timers.reset();
    }
  });

test('normalized comparison is tenant scoped, detects mismatches and never changes payment state', async () => {
  const f = await setup(),
    other = await fixture();
  const { batch } = await submitted(f);
  const [item] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  const header =
    'batch_reference,instruction_reference,account,currency,amount_cents';
  const sample = `FICTIONAL-BANK-REF,WP${item.id.replaceAll('-', '')},009876543210,SGD,90000`;
  const input = { batchId: batch.id, csv: `${header}\r\n${sample}\r\n` };
  const beforeBatch = await rowOfBatch(batch.id);
  const beforeItem = await row(hrPayrollPaymentItem, item.id);
  const referenceInput = { batchId: batch.id };
  const references = await listBankComparisonReferences(f.ctx, referenceInput);
  assert.deepEqual(references.rows, [
    {
      reference: `WP${item.id.replaceAll('-', '')}`,
      employeeName: item.employeeName,
      accountMasked: item.accountMasked,
      amountCents: item.amountCents,
    },
  ]);
  assert.ok(!JSON.stringify(references).includes('009876543210'));
  await db()
    .update(hrPayrollPaymentItem)
    .set({ employeeName: 'Tampered synthetic name' })
    .where(eq(hrPayrollPaymentItem.id, item.id));
  await assert.rejects(
    listBankComparisonReferences(f.ctx, referenceInput),
    /snapshot is inconsistent/
  );
  await db()
    .update(hrPayrollPaymentItem)
    .set({ employeeName: item.employeeName })
    .where(eq(hrPayrollPaymentItem.id, item.id));
  await assert.rejects(listBankComparisonReferences(other.ctx, referenceInput));
  await assert.rejects(
    listBankComparisonReferences(
      {
        ...f.ctx,
        permissions: f.ctx.permissions.filter(
          (permission) => permission !== 'bankExport.download'
        ),
      },
      referenceInput
    )
  );
  await assert.rejects(
    listBankComparisonReferences(
      {
        ...f.ctx,
        permissions: f.ctx.permissions.filter(
          (permission) => permission !== 'bankExport.reconcile'
        ),
      },
      referenceInput
    )
  );
  const matched = await previewBankComparison(f.ctx, input);
  assert.deepEqual(matched, {
    rows: [{ line: 2, result: 'matched' }],
    matchedCount: 1,
    expectedCount: 1,
    missingCount: 0,
  });
  assert.ok(!JSON.stringify(matched).includes('009876543210'));
  assert.ok(!JSON.stringify(matched).includes('FICTIONAL-BANK-REF'));
  assert.deepEqual(
    await previewBankComparison(f.ctx, {
      ...input,
      csv: `${header}\n${sample}\n${sample}`,
    }),
    {
      rows: [
        { line: 2, result: 'duplicate' },
        { line: 3, result: 'duplicate' },
      ],
      matchedCount: 0,
      expectedCount: 1,
      missingCount: 1,
    }
  );
  for (const bad of [
    sample.replace('009876543210', '9876543210'),
    sample.replace('SGD', 'USD'),
    sample.replace('90000', '90001'),
    sample.replace('FICTIONAL-BANK-REF', 'OTHER'),
    sample.replace('WP' + item.id.replaceAll('-', ''), 'UNKNOWN'),
  ])
    assert.equal(
      (
        await previewBankComparison(f.ctx, {
          ...input,
          csv: `${header}\n${bad}`,
        })
      ).rows[0].result,
      'mismatch'
    );
  await assert.rejects(previewBankComparison(other.ctx, input));
  await assert.rejects(
    previewBankComparison(
      {
        ...f.ctx,
        permissions: f.ctx.permissions.filter(
          (permission) => permission !== 'bankExport.download'
        ),
      },
      input
    )
  );
  const employeeId = id('employee');
  await db()
    .insert(hrMembership)
    .values({
      id: id('member'),
      companyId: f.ctx.companyId,
      userId: employeeId,
      role: 'employee',
      ...meta(employeeId),
    });
  await assert.rejects(
    previewBankComparison(await getContext(employeeId, f.ctx.companyId), input)
  );
  const { POST } = await import('../src/routes/api/hr/bank-exports');
  const { getAuth } = await import('../src/core/auth');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  async function cookieFor(userId: string) {
    await db()
      .insert(user)
      .values({
        id: userId,
        name: 'Synthetic',
        email: `${userId}@comparison.test`,
      });
    const token = randomUUID();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    return `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  }
  const http = (cookie: string) =>
    POST({
      request: new Request('http://localhost:3000/api/hr/bank-exports', {
        method: 'POST',
        headers: {
          cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          companyId: f.ctx.companyId,
          action: 'receipt.preview',
          ...input,
        }),
      }),
    });
  const ownerCookie = await cookieFor(f.ctx.userId);
  const response = await http(ownerCookie);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  assert.deepEqual(((await response.json()) as any).data, matched);
  const referencesHttp = await POST({
    request: new Request('http://localhost:3000/api/hr/bank-exports', {
      method: 'POST',
      headers: {
        cookie: ownerCookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        companyId: f.ctx.companyId,
        action: 'receipt.references',
        ...referenceInput,
      }),
    }),
  });
  assert.equal(referencesHttp.status, 200);
  assert.match(referencesHttp.headers.get('cache-control') ?? '', /no-store/);
  assert.deepEqual(((await referencesHttp.json()) as any).data, references);
  assert.equal((await http(await cookieFor(employeeId))).status, 403);
  for (const action of ['receipt.preview', 'receipt.references'] as const) {
    for (const race of ['item', 'session', 'membership', 'batch'] as const) {
      const token = randomUUID();
      await db()
        .insert(session)
        .values({
          id: token,
          token,
          userId: f.ctx.userId,
          expiresAt: new Date(Date.now() + 3600000),
        });
      const signed = `${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`;
      const q = db(),
        batchCall = q.batch;
      let injected = false;
      q.batch = async function (statements: any[]) {
        if (!injected) {
          injected = true;
          if (race === 'item')
            await q
              .update(hrPayrollPaymentItem)
              .set({ employeeName: 'Changed synthetic name' })
              .where(eq(hrPayrollPaymentItem.id, item.id));
          else if (race === 'session')
            await q.delete(session).where(eq(session.id, token));
          else if (race === 'membership')
            await q
              .update(hrMembership)
              .set({ active: false })
              .where(eq(hrMembership.id, f.ctx.membershipId));
          else
            await q
              .update(hrPayrollPaymentBatch)
              .set({ totalAmountCents: beforeBatch.totalAmountCents + 1 })
              .where(eq(hrPayrollPaymentBatch.id, batch.id));
        }
        return batchCall.call(q, statements);
      };
      try {
        const response = await POST({
          request: new Request('http://localhost:3000/api/hr/bank-exports', {
            method: 'POST',
            headers: {
              cookie: `${cookieName}=${encodeURIComponent(signed)}`,
              origin: 'http://localhost:3000',
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              companyId: f.ctx.companyId,
              action,
              ...(action === 'receipt.preview' ? input : referenceInput),
            }),
          }),
        });
        assert.equal(injected, true);
        assert.notEqual(response.status, 200, `${action} ${race}`);
        const body = await response.text();
        assert.doesNotMatch(
          body,
          /FICTIONAL-BANK-REF|009876543210|Changed synthetic name/
        );
        assert.equal((JSON.parse(body) as any).data, undefined);
      } finally {
        q.batch = batchCall;
        if (race === 'item')
          await q
            .update(hrPayrollPaymentItem)
            .set({ employeeName: item.employeeName })
            .where(eq(hrPayrollPaymentItem.id, item.id));
        else if (race === 'membership')
          await q
            .update(hrMembership)
            .set({ active: true })
            .where(eq(hrMembership.id, f.ctx.membershipId));
        else if (race === 'batch')
          await q
            .update(hrPayrollPaymentBatch)
            .set({ totalAmountCents: beforeBatch.totalAmountCents })
            .where(eq(hrPayrollPaymentBatch.id, batch.id));
      }
    }
  }
  const subtle = crypto.subtle;
  const decrypt = subtle.decrypt.bind(subtle);
  for (const [operation, race] of [
    ['preview', 'membership'],
    ['preview', 'batch'],
    ['references', 'membership'],
    ['references', 'batch'],
  ] as const) {
    let injected = false;
    Object.defineProperty(subtle, 'decrypt', {
      configurable: true,
      value: async (...args: Parameters<SubtleCrypto['decrypt']>) => {
        const result = await decrypt(...args);
        if (!injected) {
          injected = true;
          if (race === 'membership')
            await db()
              .update(hrMembership)
              .set({ active: false })
              .where(eq(hrMembership.id, f.ctx.membershipId));
          else
            await db()
              .update(hrPayrollPaymentBatch)
              .set({ version: beforeBatch.version + 1 })
              .where(eq(hrPayrollPaymentBatch.id, batch.id));
        }
        return result;
      },
    });
    try {
      await assert.rejects(
        operation === 'preview'
          ? previewBankComparison(f.ctx, input)
          : listBankComparisonReferences(f.ctx, referenceInput)
      );
      assert.ok(injected);
    } finally {
      delete (subtle as any).decrypt;
      if (race === 'membership')
        await db()
          .update(hrMembership)
          .set({ active: true })
          .where(eq(hrMembership.id, f.ctx.membershipId));
      else
        await db()
          .update(hrPayrollPaymentBatch)
          .set({ version: beforeBatch.version })
          .where(eq(hrPayrollPaymentBatch.id, batch.id));
    }
  }
  assert.deepEqual(await rowOfBatch(batch.id), beforeBatch);
  assert.deepEqual(await row(hrPayrollPaymentItem, item.id), beforeItem);
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)))
      .length,
    0
  );
});
async function rowOfBatch(batchId: string) {
  return row(hrPayrollPaymentBatch, batchId);
}

test('normalized comparison rejects malformed CSV, embedded newlines and excessive rows', async () => {
  const { parseComparisonCsv } =
    await import('../src/modules/hr/bank-export/receipt-preview');
  const header =
    'batch_reference,instruction_reference,account,currency,amount_cents';
  assert.deepEqual(
    parseComparisonCsv(`\ufeff${header}\r\n"ref","id","001","SGD","100"\r\n`),
    [['ref', 'id', '001', 'SGD', '100']]
  );
  for (const input of [
    '',
    `${header}\n"unterminated,id,1,SGD,100`,
    `${header}\n"bad\nline",id,1,SGD,100`,
    `${header}\na,b,c,d,e\n\n`,
    `${header}\n${'a,b,1,SGD,100\n'.repeat(501)}`,
    `${header}\n${'x'.repeat(100001)}`,
  ])
    assert.throws(() => parseComparisonCsv(input));
});

test('normalized comparison rejects a damaged snapshot that aliases two instructions to one item', async () => {
  const f = await setup();
  const secondPayroll = await payroll(f.ctx, f.personId, true, '2026-11');
  const batch = await create(f, [f.p.id, secondPayroll.id]);
  await command(f.ctx, 'batch.export', {
    id: batch.id,
    version: 1,
    idempotencyKey: requestKey(),
  });
  await command(f.ctx, 'batch.recordSubmission', {
    id: batch.id,
    version: 2,
    bankReference: 'SYNTHETIC-REF',
    evidenceReference: 'Synthetic',
    idempotencyKey: requestKey(),
  });
  const stored = await row(hrPayrollPaymentBatch, batch.id);
  const { open, seal } =
    await import('../src/modules/hr/bank-export/persistence');
  const snapshot = await open<any>(stored.snapshotEncrypted);
  snapshot.snapshot.items[1].instructionId =
    snapshot.snapshot.items[0].instructionId;
  await db()
    .update(hrPayrollPaymentBatch)
    .set({ snapshotEncrypted: await seal(snapshot) })
    .where(eq(hrPayrollPaymentBatch.id, batch.id));
  const header =
    'batch_reference,instruction_reference,account,currency,amount_cents';
  await assert.rejects(
    previewBankComparison(f.ctx, {
      batchId: batch.id,
      csv: `${header}\nSYNTHETIC-REF,UNKNOWN,009876543210,SGD,90000`,
    }),
    /snapshot is inconsistent/
  );
  await assert.rejects(
    listBankComparisonReferences(f.ctx, { batchId: batch.id }),
    /snapshot is inconsistent/
  );
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)))
      .length,
    0
  );
});

test('bank exports require explicit authority and encryption without plaintext fallback', async () => {
  const f = await fixture();
  const input = profileInput();
  const secret = process.env.CONFIG_ENCRYPTION_KEY;
  delete process.env.CONFIG_ENCRYPTION_KEY;
  await assert.rejects(
    command(f.ctx, 'profile.save', input),
    /CONFIG_ENCRYPTION_KEY/
  );
  process.env.CONFIG_ENCRYPTION_KEY = secret;
  assert.equal(
    (
      await db()
        .select()
        .from(hrBankProfile)
        .where(eq(hrBankProfile.companyId, f.ctx.companyId))
    ).length,
    0
  );
  for (const role of ['hr', 'foreman', 'employee'] as const) {
    const userId = id(role);
    await db()
      .insert(hrMembership)
      .values({
        id: id('member'),
        companyId: f.ctx.companyId,
        userId,
        role,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    const ctx = await getContext(userId, f.ctx.companyId);
    await assert.rejects(getBankExports(ctx), /Permission denied/);
    await assert.rejects(
      command(ctx, 'profile.save', profileInput()),
      /Permission denied/
    );
  }
  const stale = { ...f.ctx };
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, f.ctx.membershipId));
  await assert.rejects(getBankExports(stale), /access denied/);
  await assert.rejects(
    command(stale, 'profile.save', profileInput()),
    /access denied/
  );
});

test('bank audit workspace redacts old short masks without changing stored records', async () => {
  const f = await fixture(),
    other = await fixture();
  const { getWorkspace } = await import('../src/modules/hr/core');
  const finance = await independentChecker(f.ctx, 'finance');
  const employee = await independentChecker(f.ctx, 'employee');
  const entryId = randomUUID(),
    badId = randomUUID(),
    foreignId = randomUUID();
  const old = JSON.stringify({
    accountMasked: '****1234',
    nested: { debitAccountMasked: '****12' },
    note: 'Synthetic',
  });
  for (const [id, companyId, afterJson] of [
    [entryId, f.ctx.companyId, old],
    [badId, f.ctx.companyId, '{bad'],
    [foreignId, other.ctx.companyId, old],
  ]) {
    await db().insert(hrAuditLog).values({
      id,
      companyId,
      entityType: 'bankExport',
      entityId: 'synthetic',
      action: 'bankExport.beneficiary.save',
      actorUserId: f.ctx.userId,
      recordedAt: Date.now(),
      afterJson,
      sensitivity: 'finance',
    });
  }
  for (const ctx of [f.ctx, finance]) {
    const logs = (await getWorkspace(ctx)).auditLogs;
    const visible = logs.find((entry) => entry.id === entryId)!;
    assert.equal(JSON.parse(visible.afterJson!).accountMasked, '****234');
    assert.equal(
      JSON.parse(visible.afterJson!).nested.debitAccountMasked,
      '****'
    );
    assert.equal(logs.find((entry) => entry.id === badId)?.afterJson, null);
    assert.ok(!logs.some((entry) => entry.id === foreignId));
  }
  assert.ok(
    !(await getWorkspace(employee)).auditLogs.some(
      (entry) => entry.id === entryId
    )
  );
  assert.equal((await row(hrAuditLog, entryId)).afterJson, old);
});

test('short account masks never expose every digit and accept legacy masks for verification', async () => {
  const { maskAccount, accountMaskMatches, safeStoredAccountMask } =
    await import('../src/modules/hr/bank-export/persistence');
  for (const account of ['1', '12', '123', '1234']) {
    assert.equal(maskAccount(account), '****');
    assert.equal(accountMaskMatches('****', account), true);
    assert.equal(accountMaskMatches(`****${account}`, account), true);
  }
  assert.equal(maskAccount('12345'), '****2345');
  assert.equal(accountMaskMatches('****1234', '99991234'), true);
  assert.equal(accountMaskMatches('****9999', '99991234'), false);
  assert.equal(safeStoredAccountMask('****1234'), '****234');
  assert.equal(safeStoredAccountMask('****123'), '****');
});

test('short bank accounts stay hidden while legacy frozen masks remain usable', async () => {
  const f = await setup();
  const shortProfile = await command(f.ctx, 'profile.save', {
    ...profileInput(),
    debitAccount: '123',
  });
  assert.equal(
    (await row(hrBankProfile, shortProfile.id)).debitAccountMasked,
    '****'
  );
  await db()
    .update(hrBankProfile)
    .set({ debitAccountMasked: '****123' })
    .where(eq(hrBankProfile.id, shortProfile.id));
  const saved = await command(f.ctx, 'beneficiary.save', {
    id: f.beneficiary.id,
    version: 2,
    personId: f.personId,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '1234',
    accountName: 'Fictional Worker',
    idempotencyKey: requestKey(),
  });
  assert.equal((await row(hrBankBeneficiary, saved.id)).accountMasked, '****');
  // Simulate a pre-fix stored mask without modifying the encrypted account.
  await db()
    .update(hrBankBeneficiary)
    .set({ accountMasked: '****1234' })
    .where(eq(hrBankBeneficiary.id, saved.id));
  await command(await checkerFor(f.ctx), 'beneficiary.confirm', {
    id: saved.id,
    version: 3,
    idempotencyKey: requestKey(),
  });
  let view = await getBankExports(f.ctx);
  assert.equal(
    view.profiles.find((p: any) => p.id === shortProfile.id)
      ?.debitAccountMasked,
    '****'
  );
  assert.equal(
    view.beneficiaries.find((b: any) => b.id === saved.id)?.accountMasked,
    '****'
  );
  const { batch } = await submitted(f);
  const [item] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  assert.equal(item.accountMasked, '****');
  await db()
    .update(hrPayrollPaymentItem)
    .set({ accountMasked: '****1234' })
    .where(eq(hrPayrollPaymentItem.id, item.id));
  const references = await listBankComparisonReferences(f.ctx, {
    batchId: batch.id,
  });
  assert.equal(references.rows[0].accountMasked, '****');
  view = await getBankExports(f.ctx);
  assert.equal(
    view.batches.find((b: any) => b.id === batch.id)?.items[0].accountMasked,
    '****'
  );
  const csv = `batch_reference,instruction_reference,account,currency,amount_cents\nFICTIONAL-BANK-REF,WP${item.id.replaceAll('-', '')},1234,SGD,90000`;
  assert.equal(
    (await previewBankComparison(f.ctx, { batchId: batch.id, csv }))
      .matchedCount,
    1
  );
  assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
});

test('profiles and beneficiaries are company scoped, versioned, encrypted and masked; idempotency never leaks account text', async () => {
  const f = await setup();
  const g = await fixture();
  const p = await row(hrBankProfile, f.profile.id);
  assert.match(p.detailsEncrypted, /^enc:v1:/);
  assert.ok(!p.detailsEncrypted.includes('001234567890'));
  const b = await row(hrBankBeneficiary, f.beneficiary.id);
  assert.match(b.detailsEncrypted, /^enc:v1:/);
  const view = await getBankExports(f.ctx);
  assert.equal(view.profiles[0].debitAccountMasked, '****7890');
  assert.equal(view.beneficiaries[0].accountMasked, '****3210');
  assert.ok(!JSON.stringify(view).includes('009876543210'));
  const save = profileInput();
  const first = await command(f.ctx, 'profile.save', save);
  assert.deepEqual(await command(f.ctx, 'profile.save', save), first);
  await assert.rejects(
    command(f.ctx, 'profile.save', { ...save, label: 'Different' }),
    /Idempotency/
  );
  await assert.rejects(
    command(g.ctx, 'profile.save', {
      ...profileInput(),
      id: f.profile.id,
      version: 1,
    }),
    /not found/
  );
  await assert.rejects(
    command(g.ctx, 'beneficiary.save', {
      personId: f.personId,
      bankBic: 'OCBCSGSGXXX',
      bankAccount: '0001',
      accountName: 'Other',
      idempotencyKey: requestKey(),
    }),
    /not found/
  );
  const revision = await command(f.ctx, 'profile.save', {
    ...profileInput(),
    id: f.profile.id,
    version: 1,
    debitAccount: undefined,
  });
  assert.equal((await row(hrBankProfile, revision.id)).revision, 2);
  assert.equal((await row(hrBankProfile, f.profile.id)).isCurrent, false);
  const receipts = await db()
    .select()
    .from(hrOperationReceipt)
    .where(eq(hrOperationReceipt.companyId, f.ctx.companyId));
  assert.ok(
    receipts
      .filter((r: any) => r.action.startsWith('bankExport.'))
      .every((r: any) => /^[a-f0-9]{64}$/.test(r.fingerprint))
  );
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.ctx.companyId));
  assert.ok(!JSON.stringify(audits).includes('009876543210'));
});

test('revoking membership during an encrypted write rolls back the profile, receipt and audit together', async () => {
  const f = await fixture();
  const subtle = crypto.subtle as any;
  const encrypt = subtle.encrypt;
  let revoked = false;
  subtle.encrypt = async function (...args: unknown[]) {
    if (!revoked) {
      revoked = true;
      await db()
        .update(hrMembership)
        .set({ active: false })
        .where(eq(hrMembership.id, f.ctx.membershipId));
    }
    return encrypt.apply(this, args);
  };
  try {
    await assert.rejects(
      command(f.ctx, 'profile.save', profileInput()),
      /Membership changed/
    );
  } finally {
    subtle.encrypt = encrypt;
  }
  assert.equal(revoked, true);
  assert.equal(
    (
      await db()
        .select()
        .from(hrBankProfile)
        .where(eq(hrBankProfile.companyId, f.ctx.companyId))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.companyId, f.ctx.companyId))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAuditLog)
        .where(eq(hrAuditLog.companyId, f.ctx.companyId))
    ).length,
    0
  );
});

test('bank batch refuses legacy payroll with missing or inconsistent approval evidence', async () => {
  const f = await setup();
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: null })
    .where(eq(hrPayroll.id, f.p.id));
  const unavailable = (await getBankExports(f.ctx)) as any;
  assert.equal(unavailable.legacyPayrollsNeedReview, 1);
  assert.ok(
    unavailable.eligiblePayrolls.every((item: any) => item.id !== f.p.id)
  );
  await assert.rejects(
    () => create(f),
    (e: any) => e.status === 409
  );
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: f.p.snapshotJson, grossCents: f.p.grossCents + 10000 })
    .where(eq(hrPayroll.id, f.p.id));
  await assert.rejects(
    () => create(f),
    (e: any) => e.status === 409
  );
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollPaymentBatch)
        .where(eq(hrPayrollPaymentBatch.companyId, f.ctx.companyId))
    ).length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ grossCents: f.p.grossCents })
    .where(eq(hrPayroll.id, f.p.id));
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (queries: any[], ...rest: any[]) {
    if (
      !injected &&
      queries.some((query) =>
        /insert\s+into\s+"?hr_payroll_payment_batch"?/i.test(
          query.toSQL?.().sql ?? ''
        )
      )
    ) {
      injected = true;
      database.batch = originalBatch;
      await database
        .update(hrPayroll)
        .set({ snapshotJson: null })
        .where(eq(hrPayroll.id, f.p.id));
    }
    return originalBatch.call(this, queries, ...rest);
  };
  try {
    await assert.rejects(() => create(f));
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(injected, true);
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollPaymentBatch)
        .where(eq(hrPayrollPaymentBatch.companyId, f.ctx.companyId))
    ).length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: f.p.snapshotJson })
    .where(eq(hrPayroll.id, f.p.id));
  const restored = (await getBankExports(f.ctx)) as any;
  assert.equal(restored.legacyPayrollsNeedReview, 0);
  assert.ok(restored.eligiblePayrolls.some((item: any) => item.id === f.p.id));
  const batch = await create(f);
  assert.ok(batch.id);
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 90000);
});

test('unverified legacy evidence blocks a prepared export but permits safe cancellation', async () => {
  const f = await setup();
  const batch = await create(f);
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: null })
    .where(eq(hrPayroll.id, f.p.id));
  await assert.rejects(
    () =>
      command(f.ctx, 'batch.export', {
        id: batch.id,
        version: 1,
        idempotencyKey: requestKey(),
      }),
    (e: any) => e.status === 409
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrBankExportArtifact)
        .where(eq(hrBankExportArtifact.batchId, batch.id))
    ).length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: f.p.snapshotJson })
    .where(eq(hrPayroll.id, f.p.id));
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (queries: any[], ...rest: any[]) {
    if (
      !injected &&
      queries.some((query) =>
        /insert\s+into\s+"?hr_bank_export_artifact"?/i.test(
          query.toSQL?.().sql ?? ''
        )
      )
    ) {
      injected = true;
      database.batch = originalBatch;
      await database
        .update(hrPayroll)
        .set({ snapshotJson: null })
        .where(eq(hrPayroll.id, f.p.id));
    }
    return originalBatch.call(this, queries, ...rest);
  };
  try {
    await assert.rejects(() =>
      command(f.ctx, 'batch.export', {
        id: batch.id,
        version: 1,
        idempotencyKey: requestKey(),
      })
    );
  } finally {
    database.batch = originalBatch;
  }
  assert.equal(injected, true);
  assert.equal(
    (
      await db()
        .select()
        .from(hrBankExportArtifact)
        .where(eq(hrBankExportArtifact.batchId, batch.id))
    ).length,
    0
  );
  await command(f.ctx, 'batch.cancel', {
    id: batch.id,
    version: 1,
    reason: 'Synthetic cancellation',
    idempotencyKey: requestKey(),
  });
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
});

test('only approved SGD payroll and current confirmed profiles are accepted; client cannot pick amounts', async () => {
  const f = await setup();
  const draft = await payroll(f.ctx, f.personId, false, '2026-09');
  const base = {
    profileId: f.profile.id,
    payrollIds: [f.p.id],
    paymentDate: singaporeToday(),
    reference: 'QA',
    idempotencyKey: requestKey(),
  };
  await assert.rejects(
    command(f.ctx, 'batch.create', { ...base, amountCents: 1 }),
    /Unrecognized key/
  );
  await assert.rejects(
    command(f.ctx, 'batch.create', { ...base, payrollIds: [draft.id] }),
    /approved SGD/
  );
  await assert.rejects(
    command(f.ctx, 'batch.create', { ...base, payrollIds: [f.p.id, f.p.id] }),
    /unique/
  );
  await assert.rejects(
    command(f.ctx, 'profile.save', {
      ...profileInput(),
      companyConfirmed: false,
    }),
    /company-confirmed/
  );
  await assert.rejects(
    command(f.ctx, 'profile.save', {
      ...profileInput(),
      formatProfile: undefined,
    }),
    /specification/
  );
  const g = await setup();
  await assert.rejects(
    command(g.ctx, 'batch.create', { ...base, profileId: g.profile.id }),
    /not found/
  );
  await assert.rejects(
    command(f.ctx, 'profile.save', {
      ...profileInput(),
      bankId: 'UOB',
      formatProfile: undefined,
      uobV304: {},
      legacyUobAcknowledged: true,
    })
  );
  await assert.rejects(
    command(f.ctx, 'profile.save', {
      ...profileInput(),
      bankId: 'MAYBANK',
      formatProfile: undefined,
      maybankAps: {},
    })
  );
  await assert.rejects(
    command(f.ctx, 'profile.save', { ...profileInput(), uobV304: {} }),
    /does not match/
  );
  await assert.rejects(
    command(f.ctx, 'profile.save', {
      ...profileInput(),
      bankId: 'MAYBANK',
      formatProfile: template('MAYBANK'),
      maybankAps: {},
    }),
    /exactly one/
  );
});

test('freezing reserves exact server remainder and blocks manual payment and payroll void', async () => {
  const f = await setup();
  await operationsCommand(f.ctx, 'payment.create', {
    payrollId: f.p.id,
    version: 2,
    amountCents: 10000,
    paidOn: singaporeToday(),
    method: 'bank',
    reference: 'Earlier actual payment',
    idempotencyKey: requestKey(),
  });
  const input = {
    profileId: f.profile.id,
    payrollIds: [f.p.id],
    paymentDate: singaporeToday(),
    reference: 'QA',
    idempotencyKey: requestKey(),
  };
  const batch = await command(f.ctx, 'batch.create', input);
  assert.deepEqual(await command(f.ctx, 'batch.create', input), batch);
  const p = await row(hrPayroll, f.p.id);
  assert.equal(p.paidCents, 10000);
  assert.equal(p.bankReservedCents, 80000);
  assert.equal(
    (await row(hrPayrollPaymentBatch, batch.id)).totalAmountCents,
    80000
  );
  await assert.rejects(
    operationsCommand(f.ctx, 'payment.create', {
      payrollId: p.id,
      version: p.version,
      amountCents: 1,
      paidOn: singaporeToday(),
      method: 'cash',
      idempotencyKey: requestKey(),
    })
  );
  await assert.rejects(
    operationsCommand(f.ctx, 'payroll.void', {
      id: p.id,
      version: p.version,
      reason: 'Must not void reserved payroll',
    })
  );
  await assert.rejects(create(f), /no unreserved/);
  await command(f.ctx, 'batch.cancel', {
    id: batch.id,
    version: 1,
    reason: 'Prepared batch not exported',
    idempotencyKey: requestKey(),
  });
  assert.equal((await row(hrPayroll, p.id)).bankReservedCents, 0);
});

test('batch rejects a stale displayed beneficiary even after it is independently reconfirmed', async () => {
  const f = await setup();
  const expected = {
    payrollId: f.p.id,
    payrollVersion: f.p.version,
    beneficiaryId: f.beneficiary.id,
    beneficiaryVersion: 2,
  };
  const input = {
    profileId: f.profile.id,
    payrollIds: [f.p.id],
    paymentDate: singaporeToday(),
    reference: 'QA-PAYROLL',
    expectedRecipients: [expected],
    idempotencyKey: requestKey(),
  };
  await command(f.ctx, 'beneficiary.save', {
    id: f.beneficiary.id,
    version: 2,
    personId: f.personId,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '111111111111',
    accountName: 'Changed account',
    idempotencyKey: requestKey(),
  });
  await command(await checkerFor(f.ctx), 'beneficiary.confirm', {
    id: f.beneficiary.id,
    version: 3,
    idempotencyKey: requestKey(),
  });
  await assert.rejects(
    () => command(f.ctx, 'batch.create', input),
    /Beneficiary changed/i
  );
  await assert.rejects(
    () =>
      command(f.ctx, 'batch.create', {
        ...input,
        expectedRecipients: [{ ...expected, payrollId: 'other' }],
        idempotencyKey: requestKey(),
      }),
    /Payroll changed/i
  );
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayrollPaymentItem)
        .where(eq(hrPayrollPaymentItem.payrollId, f.p.id))
    ).length,
    0
  );
  const batch = await command(f.ctx, 'batch.create', {
    ...input,
    expectedRecipients: [{ ...expected, beneficiaryVersion: 4 }],
    idempotencyKey: requestKey(),
  });
  const items = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  assert.equal(items.length, 1);
  assert.equal(items[0].accountMasked, '****1111');
});

test('concurrent account edits cannot silently replace the recipient seen by the batch creator', async () => {
  const f = await setup();
  const results = await Promise.allSettled([
    command(f.ctx, 'batch.create', {
      profileId: f.profile.id,
      payrollIds: [f.p.id],
      paymentDate: singaporeToday(),
      reference: 'QA-PAYROLL',
      expectedRecipients: [
        {
          payrollId: f.p.id,
          payrollVersion: f.p.version,
          beneficiaryId: f.beneficiary.id,
          beneficiaryVersion: 2,
        },
      ],
      idempotencyKey: requestKey(),
    }),
    command(f.ctx, 'beneficiary.save', {
      id: f.beneficiary.id,
      version: 2,
      personId: f.personId,
      bankBic: 'OCBCSGSGXXX',
      bankAccount: '111111111111',
      accountName: 'Changed account',
      idempotencyKey: requestKey(),
    }),
  ]);
  const [created] = results;
  const items = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.payrollId, f.p.id));
  if (created.status === 'fulfilled') {
    assert.equal(items.length, 1);
    assert.equal(items[0].accountMasked, '****3210');
    assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 90000);
  } else {
    assert.equal(items.length, 0);
    assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
  }
});

test('partial bank instructions freeze each confirmed recipient and reconcile only its share', async () => {
  const f = await setup();
  const secondary = await command(f.ctx, 'beneficiary.save', {
    personId: f.personId,
    slot: 2,
    bankBic: 'DBSSSGSGXXX',
    bankAccount: '001122334455',
    accountName: 'Fictional Worker',
    idempotencyKey: requestKey(),
  });
  const input = (
    payrollVersion: number,
    beneficiaryId: string,
    beneficiaryVersion: number,
    amountCents: number
  ) => ({
    profileId: f.profile.id,
    payrollIds: [f.p.id],
    paymentDate: singaporeToday(),
    reference: 'PARTIAL-QA',
    expectedRecipients: [
      {
        payrollId: f.p.id,
        payrollVersion,
        beneficiaryId,
        beneficiaryVersion,
        amountCents,
      },
    ],
    idempotencyKey: requestKey(),
  });
  await assert.rejects(
    () =>
      command(
        f.ctx,
        'batch.createPartial',
        input(f.p.version, secondary.id, 1, 40000)
      ),
    /confirmed/i
  );
  await command(await checkerFor(f.ctx), 'beneficiary.confirm', {
    id: secondary.id,
    version: 1,
    idempotencyKey: requestKey(),
  });
  await assert.rejects(
    () =>
      command(
        f.ctx,
        'batch.createPartial',
        input(f.p.version, secondary.id, 2, 90001)
      ),
    /insufficient/i
  );
  const foreign = await setup();
  await assert.rejects(
    () =>
      command(
        f.ctx,
        'batch.createPartial',
        input(f.p.version, foreign.beneficiary.id, 2, 40000)
      ),
    /beneficiary/i
  );
  const firstInput = input(f.p.version, secondary.id, 2, 40000);
  const first = await command(f.ctx, 'batch.createPartial', firstInput);
  assert.deepEqual(
    await command(f.ctx, 'batch.createPartial', firstInput),
    first
  );
  const next = await row(hrPayroll, f.p.id);
  const second = await command(
    f.ctx,
    'batch.createPartial',
    input(next.version, f.beneficiary.id, 2, 30000)
  );
  const afterTwo = await row(hrPayroll, f.p.id);
  assert.equal(afterTwo.bankReservedCents, 70000);
  await operationsCommand(f.ctx, 'payment.create', {
    payrollId: f.p.id,
    version: afterTwo.version,
    amountCents: 20000,
    paidOn: singaporeToday(),
    method: 'cash',
    idempotencyKey: requestKey(),
  });
  const [item] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, first.id));
  assert.equal(item.beneficiaryId, secondary.id);
  assert.equal(item.amountCents, 40000);
  const file = await command(f.ctx, 'batch.export', {
    id: first.id,
    version: 1,
    idempotencyKey: requestKey(),
  });
  const download = await downloadBankExport(f.ctx, file.artifactId!);
  assert.match(
    Buffer.from(download.contentBase64, 'base64').toString('utf8'),
    /001122334455/
  );
  await command(f.ctx, 'batch.recordSubmission', {
    id: first.id,
    version: 2,
    bankReference: 'PARTIAL-QA-BANK',
    evidenceReference: 'Synthetic submission',
    idempotencyKey: requestKey(),
  });
  await command(f.ctx, 'batch.reconcileItem', {
    id: first.id,
    version: 3,
    itemId: item.id,
    itemVersion: 1,
    paidOn: singaporeToday(),
    bankReference: 'PARTIAL-QA-PAID',
    evidenceReference: 'Synthetic bank evidence',
    idempotencyKey: requestKey(),
  });
  const afterPaid = await row(hrPayroll, f.p.id);
  assert.equal(afterPaid.paidCents, 60000);
  assert.equal(afterPaid.bankReservedCents, 30000);
  await command(f.ctx, 'batch.cancel', {
    id: second.id,
    version: 1,
    reason: 'Synthetic cancellation',
    idempotencyKey: requestKey(),
  });
  const afterCancel = await row(hrPayroll, f.p.id);
  assert.equal(afterCancel.paidCents, 60000);
  assert.equal(afterCancel.bankReservedCents, 0);
});

test('partial bank instruction races cannot overreserve alongside a full batch or manual payment', async () => {
  for (const competitor of ['batch', 'cash'] as const) {
    const f = await setup();
    const partial = {
      profileId: f.profile.id,
      payrollIds: [f.p.id],
      paymentDate: singaporeToday(),
      reference: 'PARTIAL-RACE',
      expectedRecipients: [
        {
          payrollId: f.p.id,
          payrollVersion: f.p.version,
          beneficiaryId: f.beneficiary.id,
          beneficiaryVersion: 2,
          amountCents: 60000,
        },
      ],
      idempotencyKey: requestKey(),
    };
    const result = await Promise.allSettled([
      command(f.ctx, 'batch.createPartial', partial),
      competitor === 'batch'
        ? create(f)
        : operationsCommand(f.ctx, 'payment.create', {
            payrollId: f.p.id,
            version: f.p.version,
            amountCents: 90000,
            paidOn: singaporeToday(),
            method: 'cash',
            idempotencyKey: requestKey(),
          }),
    ]);
    assert.equal(result.filter((x) => x.status === 'fulfilled').length, 1);
    const payroll = await row(hrPayroll, f.p.id);
    assert.ok(payroll.bankReservedCents + payroll.paidCents <= 90000);
  }
});

test('concurrent batch creation and actual manual payments never overreserve or overpay', async () => {
  const f = await setup();
  const results = await Promise.allSettled([create(f), create(f)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const p = await row(hrPayroll, f.p.id);
  assert.equal(p.bankReservedCents, 90000);
  assert.equal(p.paidCents, 0);
  const g = await setup();
  const race = await Promise.allSettled([
    create(g),
    operationsCommand(g.ctx, 'payment.create', {
      payrollId: g.p.id,
      version: g.p.version,
      amountCents: 90000,
      paidOn: singaporeToday(),
      method: 'bank',
      idempotencyKey: requestKey(),
    }),
  ]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  const gp = await row(hrPayroll, g.p.id);
  assert.equal(gp.paidCents + gp.bankReservedCents, 90000);
});

test('concurrent exports create one immutable artifact; re-download uses frozen accounts and never records payment', async () => {
  const f = await setup();
  const batch = await create(f);
  await command(f.ctx, 'beneficiary.save', {
    id: f.beneficiary.id,
    version: 2, // after the checker's confirmation
    personId: f.personId,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '111111111111',
    accountName: 'Edited Later',
    idempotencyKey: requestKey(),
  });
  const results = await Promise.all([
    command(f.ctx, 'batch.export', {
      id: batch.id,
      version: 1,
      idempotencyKey: requestKey(),
    }),
    command(f.ctx, 'batch.export', {
      id: batch.id,
      version: 1,
      idempotencyKey: requestKey(),
    }),
  ]);
  assert.equal(results[0].artifactId, results[1].artifactId);
  const artifacts = await db()
    .select()
    .from(hrBankExportArtifact)
    .where(eq(hrBankExportArtifact.batchId, batch.id));
  assert.equal(artifacts.length, 1);
  assert.match(artifacts[0].contentEncrypted, /^enc:v1:/);
  const download = await downloadBankExport(f.ctx, results[0].artifactId!);
  const content = Buffer.from(download.contentBase64, 'base64').toString(
    'utf8'
  );
  assert.match(content, /009876543210/);
  assert.ok(!content.includes('111111111111'));
  const again = await command(f.ctx, 'batch.export', {
    id: batch.id,
    version: 1,
    idempotencyKey: requestKey(),
  });
  assert.equal(again.artifactId, results[0].artifactId);
  assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 90000);
  const other = await fixture();
  await assert.rejects(
    downloadBankExport(other.ctx, download.artifactId),
    /not found/
  );
  await assert.rejects(
    downloadBankExport(
      {
        ...f.ctx,
        permissions: f.ctx.permissions.filter(
          (p) => p !== 'bankExport.download'
        ),
      },
      download.artifactId
    ),
    /Permission/
  );
});

test('exported cancellation requires evidence; submitted status is not payment and needs bank cancellation', async () => {
  const f = await setup();
  const { batch } = await exported(f);
  await assert.rejects(
    command(f.ctx, 'batch.cancel', {
      id: batch.id,
      version: 2,
      reason: 'Unknown upload result',
      idempotencyKey: requestKey(),
    }),
    /evidence/
  );
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 90000);
  const submit = {
    id: batch.id,
    version: 2,
    bankReference: 'BANK-ACK',
    evidenceReference: 'Upload accepted, not bank payment success',
    idempotencyKey: requestKey(),
  };
  await command(f.ctx, 'batch.recordSubmission', submit);
  assert.deepEqual(await command(f.ctx, 'batch.recordSubmission', submit), {
    id: batch.id,
  });
  assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
  await assert.rejects(
    command(f.ctx, 'batch.cancel', {
      id: batch.id,
      version: 3,
      reason: 'Unknown status',
      bankDisposition: 'not_submitted',
      evidenceReference: 'No valid bank cancellation',
      idempotencyKey: requestKey(),
    }),
    /bank cancellation/
  );
  const cancel = {
    id: batch.id,
    version: 3,
    reason: 'Bank confirmed cancellation',
    bankDisposition: 'bank_cancelled',
    evidenceReference: 'Fictional bank cancellation receipt',
    idempotencyKey: requestKey(),
  };
  await command(f.ctx, 'batch.cancel', cancel);
  assert.deepEqual(await command(f.ctx, 'batch.cancel', cancel), {
    id: batch.id,
  });
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
  const [artifact] = await db()
    .select()
    .from(hrBankExportArtifact)
    .where(eq(hrBankExportArtifact.batchId, batch.id));
  await assert.rejects(downloadBankExport(f.ctx, artifact.id), /Cancelled/);
});

test('evidenced item reconciliation posts exactly once, consumes reservations and resists concurrent manual payment', async () => {
  const f = await setup();
  const { batch } = await submitted(f);
  const [item] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  const input = {
    id: batch.id,
    version: 3,
    itemId: item.id,
    itemVersion: 1,
    paidOn: singaporeToday(),
    bankReference: 'BANK-SETTLED-ITEM',
    evidenceReference: 'Fictional bank completed item result',
    idempotencyKey: requestKey(),
  };
  const p = await row(hrPayroll, f.p.id);
  const races = await Promise.allSettled([
    command(f.ctx, 'batch.reconcileItem', input),
    command(f.ctx, 'batch.reconcileItem', input),
    operationsCommand(f.ctx, 'payment.create', {
      payrollId: p.id,
      version: p.version,
      amountCents: 90000,
      paidOn: singaporeToday(),
      method: 'bank',
      idempotencyKey: requestKey(),
    }),
  ]);
  assert.equal(races[0].status, 'fulfilled');
  assert.equal(races[1].status, 'fulfilled');
  assert.equal(races[2].status, 'rejected');
  const updated = await row(hrPayroll, p.id);
  assert.equal(updated.paidCents, 90000);
  assert.equal(updated.bankReservedCents, 0);
  const payments = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.payrollId, p.id));
  assert.equal(payments.length, 1);
  const posted = await row(hrPayrollPaymentItem, item.id);
  assert.equal(posted.status, 'posted');
  assert.equal(posted.paymentId, payments[0].id);
  await assert.rejects(
    command(f.ctx, 'batch.reconcileItem', {
      ...input,
      idempotencyKey: requestKey(),
      version: 4,
      itemVersion: 2,
    }),
    /reserved item/
  );
  await assert.rejects(
    command(f.ctx, 'batch.cancel', {
      id: batch.id,
      version: 4,
      reason: 'Cannot remove actual ledger payment',
      bankDisposition: 'bank_cancelled',
      evidenceReference: 'Invalid cancellation attempt',
      idempotencyKey: requestKey(),
    }),
    /no unpaid/
  );
});

test('partial reconciliation retains posted ledger items when cancelling only unpaid remainder', async () => {
  const f = await setup();
  const second = await payroll(f.ctx, f.personId, true, '2026-09');
  const batch = await create(f, [f.p.id, second.id]);
  await command(f.ctx, 'batch.export', {
    id: batch.id,
    version: 1,
    idempotencyKey: requestKey(),
  });
  await command(f.ctx, 'batch.recordSubmission', {
    id: batch.id,
    version: 2,
    bankReference: 'ACK-MIXED',
    evidenceReference: 'Upload receipt',
    idempotencyKey: requestKey(),
  });
  const items = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  await command(f.ctx, 'batch.reconcileItem', {
    id: batch.id,
    version: 3,
    itemId: items[0].id,
    itemVersion: 1,
    paidOn: singaporeToday(),
    bankReference: 'ITEM-OK',
    evidenceReference: 'Confirmed bank item success',
    idempotencyKey: requestKey(),
  });
  await command(f.ctx, 'batch.cancel', {
    id: batch.id,
    version: 4,
    reason: 'Cancel only remaining unpaid instructions',
    bankDisposition: 'bank_cancelled',
    evidenceReference: 'Bank cancelled remaining item',
    idempotencyKey: requestKey(),
  });
  const afterItems = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  assert.equal(afterItems.filter((i: any) => i.status === 'posted').length, 1);
  assert.equal(
    afterItems.filter((i: any) => i.status === 'released').length,
    1
  );
  const view = await getBankExports(f.ctx);
  const summary = view.batches.find((b: any) => b.id === batch.id)!;
  assert.equal(summary.recordedCents, 90000);
  assert.equal(summary.reservedCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(
          and(
            eq(hrPayment.companyId, f.ctx.companyId),
            eq(hrPayment.kind, 'payroll_payment')
          )
        )
    ).length,
    1
  );
});

test('correcting an erroneous reconciliation restores in-flight pay and keeps reversal history without permitting another payment', async () => {
  const f = await setup();
  const { batch } = await submitted(f);
  const [item] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  await command(f.ctx, 'batch.reconcileItem', {
    id: batch.id,
    version: 3,
    itemId: item.id,
    itemVersion: 1,
    paidOn: singaporeToday(),
    bankReference: 'ERRONEOUS-RESULT',
    evidenceReference: 'Mistaken QA result entry',
    idempotencyKey: requestKey(),
  });
  const posted = await row(hrPayrollPaymentItem, item.id);
  const payment = await row(hrPayment, posted.paymentId);
  await assert.rejects(
    operationsCommand(f.ctx, 'payment.reverse', {
      id: payment.id,
      version: payment.version,
      occurredOn: singaporeToday(),
      reason: 'Generic reversal must not bypass reservations',
      idempotencyKey: requestKey(),
    }),
    /Bank-linked/
  );
  const correction = {
    id: batch.id,
    version: 4,
    itemId: item.id,
    itemVersion: 2,
    occurredOn: singaporeToday(),
    reason: 'Wrong bank row was selected',
    evidenceReference: 'QA correction review note',
    idempotencyKey: requestKey(),
  };
  const corrected = await command(
    f.ctx,
    'batch.reopenReconciliation',
    correction
  );
  assert.deepEqual(
    await command(f.ctx, 'batch.reopenReconciliation', correction),
    corrected
  );
  const p = await row(hrPayroll, f.p.id);
  assert.equal(p.paidCents, 0);
  assert.equal(p.bankReservedCents, 90000);
  assert.equal((await row(hrPayment, payment.id)).status, 'reversed');
  assert.equal(
    (await row(hrPayment, corrected.paymentId)).reversesPaymentId,
    payment.id
  );
  const reopened = await row(hrPayrollPaymentItem, item.id);
  assert.equal(reopened.status, 'reserved');
  assert.equal(reopened.paymentId, null);
  await assert.rejects(create(f), /no unreserved/);
  await assert.rejects(
    operationsCommand(f.ctx, 'payment.create', {
      payrollId: p.id,
      version: p.version,
      amountCents: 1,
      paidOn: singaporeToday(),
      method: 'cash',
      idempotencyKey: requestKey(),
    })
  );
  await command(f.ctx, 'batch.reconcileItem', {
    id: batch.id,
    version: 5,
    itemId: item.id,
    itemVersion: 3,
    paidOn: singaporeToday(),
    bankReference: 'CORRECT-BANK-RESULT',
    evidenceReference: 'Reviewed correct item result',
    idempotencyKey: requestKey(),
  });
  assert.equal((await row(hrPayroll, f.p.id)).paidCents, 90000);
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
});

test('UOB multi-item references are unique and payer file sequence is claimed atomically across batches', async () => {
  const f = await setup();
  const second = await payroll(f.ctx, f.personId, true, '2026-09');
  const third = await payroll(f.ctx, f.personId, true, '2026-08');
  const profile = await command(f.ctx, 'profile.save', {
    ...profileInput(),
    bankId: 'UOB',
    debitAccount: '0123456789',
    debitBankBic: 'UOVBSGSGXXX',
    formatProfile: undefined,
    legacyUobAcknowledged: true,
    uobV304: {
      formatId: 'uob-giro-payroll-v3.04-legacy',
      companyApproved: true,
      approval: {
        approvedBy: 'Fictional QA reviewer',
        approvedAt: '2026-10-26T00:00:00.000Z',
        source: 'Synthetic QA channel acceptance',
      },
      confirmation: {
        currentChannelAcceptsLegacy: true,
        recordPadding1055Confirmed: true,
        evidenceReference: 'QA fixture only',
      },
      creationDate: singaporeToday(),
      sequenceNumber: 1,
      serviceType: 'NORMAL',
      holidays: [],
    },
  });
  const date = new Date(`${singaporeToday()}T00:00:00Z`);
  while (![1, 2, 3, 4, 5].includes(date.getUTCDay()))
    date.setUTCDate(date.getUTCDate() + 1);
  const createInput = {
    profileId: profile.id,
    paymentDate: date.toISOString().slice(0, 10),
    reference: 'QA-PAYROLL',
  };
  const a = await command(f.ctx, 'batch.create', {
    ...createInput,
    payrollIds: [f.p.id, second.id],
    idempotencyKey: requestKey(),
  });
  const savedUob = (await getBankExports(f.ctx)).profiles.find(
    (p: any) => p.id === profile.id
  )!;
  const otherPayer = await command(f.ctx, 'profile.save', {
    ...profileInput(),
    bankId: 'UOB',
    debitAccount: '1123456789',
    debitBankBic: 'UOVBSGSGXXX',
    formatProfile: undefined,
    legacyUobAcknowledged: true,
    uobV304: savedUob.uobV304,
  });
  const b = await command(f.ctx, 'batch.create', {
    ...createInput,
    profileId: otherPayer.id,
    payrollIds: [third.id],
    idempotencyKey: requestKey(),
  });
  const results = await Promise.allSettled([
    command(f.ctx, 'batch.export', {
      id: a.id,
      version: 1,
      idempotencyKey: requestKey(),
    }),
    command(f.ctx, 'batch.export', {
      id: b.id,
      version: 1,
      idempotencyKey: requestKey(),
    }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter((r) => r.status === 'rejected').length, 1);
  const rejected = results.find(
    (r) => r.status === 'rejected'
  ) as PromiseRejectedResult;
  assert.match(rejected.reason.message, /UOB company/);
  const artifacts = await db()
    .select()
    .from(hrBankExportArtifact)
    .where(eq(hrBankExportArtifact.companyId, f.ctx.companyId));
  assert.equal(artifacts.length, 1);
  assert.match(artifacts[0].fileReservationKey, /^[a-f0-9]{64}$/);
  const prepared = (await getBankExports(f.ctx)).batches.find(
    (x: any) => x.status === 'prepared'
  )!;
  assert.equal(prepared.formatId, 'uob-giro-payroll-v3.04-legacy');
  assert.ok(Array.isArray(prepared.warnings));
});

test('a partially cancelled batch can correct and recheck an item while the old file remains quarantined', async () => {
  const f = await setup();
  const second = await payroll(f.ctx, f.personId, true, '2026-09');
  const batch = await create(f, [f.p.id, second.id]);
  const artifact = await command(f.ctx, 'batch.export', {
    id: batch.id,
    version: 1,
    idempotencyKey: requestKey(),
  });
  await command(f.ctx, 'batch.recordSubmission', {
    id: batch.id,
    version: 2,
    bankReference: 'ACK-PARTIAL',
    evidenceReference: 'Synthetic upload receipt',
    idempotencyKey: requestKey(),
  });
  const [item] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  const paid = {
    id: batch.id,
    version: 3,
    itemId: item.id,
    itemVersion: 1,
    paidOn: singaporeToday(),
    bankReference: 'MISTAKEN-ITEM',
    evidenceReference: 'Mistaken QA evidence',
    idempotencyKey: requestKey(),
  };
  await command(f.ctx, 'batch.reconcileItem', paid);
  await command(f.ctx, 'batch.cancel', {
    id: batch.id,
    version: 4,
    reason: 'Cancel only the other unpaid item',
    bankDisposition: 'bank_cancelled',
    evidenceReference: 'Bank cancellation for the unpaid item',
    idempotencyKey: requestKey(),
  });
  await command(f.ctx, 'batch.reopenReconciliation', {
    id: batch.id,
    version: 5,
    itemId: item.id,
    itemVersion: 2,
    occurredOn: singaporeToday(),
    reason: 'Correct mistaken item on a closed batch',
    evidenceReference: 'Reviewed QA correction',
    idempotencyKey: requestKey(),
  });
  assert.equal(
    (await row(hrPayrollPaymentBatch, batch.id)).status,
    'cancelled'
  );
  assert.equal((await row(hrPayroll, item.payrollId)).bankReservedCents, 90000);
  await assert.rejects(
    downloadBankExport(f.ctx, artifact.artifactId!),
    /Cancelled/
  );
  await assert.rejects(
    command(f.ctx, 'batch.export', {
      id: batch.id,
      version: 6,
      idempotencyKey: requestKey(),
    }),
    /Cancelled/
  );
  await command(f.ctx, 'batch.reconcileItem', {
    ...paid,
    version: 6,
    itemVersion: 3,
    bankReference: 'CONFIRMED-CORRECT-ITEM',
    evidenceReference: 'New bank completed item evidence',
    idempotencyKey: requestKey(),
  });
  assert.equal((await row(hrPayroll, item.payrollId)).paidCents, 90000);
  await command(f.ctx, 'batch.reopenReconciliation', {
    id: batch.id,
    version: 7,
    itemId: item.id,
    itemVersion: 4,
    occurredOn: singaporeToday(),
    reason: 'Recheck bank cancellation evidence',
    evidenceReference: 'Second reviewed correction',
    idempotencyKey: requestKey(),
  });
  await assert.rejects(
    command(f.ctx, 'batch.cancel', {
      id: batch.id,
      version: 8,
      reason: 'Insufficient disposition',
      bankDisposition: 'not_submitted',
      evidenceReference: 'Cannot claim a submitted file was never uploaded',
      idempotencyKey: requestKey(),
    }),
    /bank cancellation/
  );
  await command(f.ctx, 'batch.cancel', {
    id: batch.id,
    version: 8,
    reason: 'Bank confirms this corrected item was not paid',
    bankDisposition: 'bank_cancelled',
    evidenceReference: 'New bank cancellation evidence for corrected item',
    idempotencyKey: requestKey(),
  });
  assert.equal((await row(hrPayroll, item.payrollId)).paidCents, 0);
  assert.equal((await row(hrPayroll, item.payrollId)).bankReservedCents, 0);
  await assert.rejects(
    downloadBankExport(f.ctx, artifact.artifactId!),
    /Cancelled/
  );
});

test('competing cancellation and first export cannot release payroll and leave an active bank file together', async () => {
  const f = await setup();
  const batch = await create(f);
  const results = await Promise.allSettled([
    command(f.ctx, 'batch.export', {
      id: batch.id,
      version: 1,
      idempotencyKey: requestKey(),
    }),
    command(f.ctx, 'batch.cancel', {
      id: batch.id,
      version: 1,
      reason: 'Cancel before any file exists',
      idempotencyKey: requestKey(),
    }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const b = await row(hrPayrollPaymentBatch, batch.id);
  const p = await row(hrPayroll, f.p.id);
  const artifacts = await db()
    .select()
    .from(hrBankExportArtifact)
    .where(eq(hrBankExportArtifact.batchId, batch.id));
  assert.equal(p.paidCents, 0);
  if (b.status === 'cancelled') {
    assert.equal(p.bankReservedCents, 0);
    assert.equal(artifacts.length, 0);
  } else {
    assert.equal(b.status, 'exported');
    assert.equal(p.bankReservedCents, 90000);
    assert.equal(artifacts.length, 1);
  }
});

test('revocation while downloading an encrypted export prevents release of the file', async () => {
  const f = await setup();
  const { artifact } = await exported(f);
  const subtle = crypto.subtle as any;
  const decrypt = subtle.decrypt;
  let revoked = false;
  subtle.decrypt = async function (...args: unknown[]) {
    if (!revoked) {
      revoked = true;
      await db()
        .update(hrMembership)
        .set({ active: false })
        .where(eq(hrMembership.id, f.ctx.membershipId));
    }
    return decrypt.apply(this, args);
  };
  try {
    await assert.rejects(
      downloadBankExport(f.ctx, artifact.artifactId!),
      /Membership changed/
    );
  } finally {
    subtle.decrypt = decrypt;
  }
  assert.equal(revoked, true);
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, f.ctx.companyId),
        eq(hrAuditLog.action, 'bankExport.download')
      )
    );
  assert.equal(audits.length, 0);
});

test('different idempotency keys racing to reconcile one item create exactly one ledger payment', async () => {
  const f = await setup();
  const { batch } = await submitted(f);
  const [item] = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  const data = {
    id: batch.id,
    version: 3,
    itemId: item.id,
    itemVersion: 1,
    paidOn: singaporeToday(),
    bankReference: 'ONE-BANK-COMPLETED-ITEM',
    evidenceReference: 'Reviewed QA result',
  };
  const results = await Promise.allSettled([
    command(f.ctx, 'batch.reconcileItem', {
      ...data,
      idempotencyKey: requestKey(),
    }),
    command(f.ctx, 'batch.reconcileItem', {
      ...data,
      idempotencyKey: requestKey(),
    }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, f.p.id)))
      .length,
    1
  );
  const p = await row(hrPayroll, f.p.id);
  assert.equal(p.paidCents, 90000);
  assert.equal(p.bankReservedCents, 0);
});

after(async () => {
  setAtomicModeForTests(undefined);
  try {
    await disposeD1?.();
  } finally {
    await cleanupHrTest(directory, useD1 ? undefined : db());
  }
});

async function submittedBatch(
  f: Awaited<ReturnType<typeof setup>>,
  payrollIds: string[]
) {
  const batch = await create(f, payrollIds);
  await command(f.ctx, 'batch.export', {
    id: batch.id,
    version: 1,
    idempotencyKey: requestKey(),
  });
  await command(f.ctx, 'batch.recordSubmission', {
    id: batch.id,
    version: 2,
    bankReference: 'UPLOAD-' + batch.id,
    evidenceReference: 'Upload receipt',
    idempotencyKey: requestKey(),
  });
  const items = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  return {
    batch,
    items: payrollIds.map((id) => items.find((i: any) => i.payrollId === id)),
  };
}
const batchVersion = async (id: string) =>
  (await row(hrPayrollPaymentBatch, id)).version;
async function reconcile(
  f: Awaited<ReturnType<typeof setup>>,
  batchId: string,
  item: any,
  bankReference: string
) {
  return command(f.ctx, 'batch.reconcileItem', {
    id: batchId,
    version: await batchVersion(batchId),
    itemId: item.id,
    itemVersion: (await row(hrPayrollPaymentItem, item.id)).version,
    paidOn: singaporeToday(),
    bankReference,
    evidenceReference: 'Bank statement line',
    idempotencyKey: requestKey(),
  });
}

test('a changed beneficiary account cannot be paid until a different user confirms it', async () => {
  const f = await fixture();
  const checker = await checkerFor(f.ctx);
  const p = await payroll(f.ctx, f.personId);
  const profile = await command(f.ctx, 'profile.save', profileInput());
  const saved = await command(f.ctx, 'beneficiary.save', {
    personId: f.personId,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '009876543210',
    accountName: 'Fictional Worker',
    idempotencyKey: requestKey(),
  });
  const batchInput = () => ({
    profileId: profile.id,
    payrollIds: [p.id],
    paymentDate: singaporeToday(),
    reference: 'QA-PAYROLL',
    idempotencyKey: requestKey(),
  });
  await assert.rejects(
    command(f.ctx, 'batch.create', batchInput()),
    /confirmed by another authorised user/
  );
  assert.equal((await row(hrPayroll, p.id)).bankReservedCents, 0);
  const pending = (await getBankExports(f.ctx)).beneficiaries[0];
  assert.equal(pending.confirmed, false);
  assert.equal(pending.canConfirm, false);
  assert.equal(
    (await getBankExports(checker)).beneficiaries[0].canConfirm,
    true
  );
  // The maker cannot confirm their own change.
  await assert.rejects(
    command(f.ctx, 'beneficiary.confirm', {
      id: saved.id,
      version: 1,
      idempotencyKey: requestKey(),
    }),
    /cannot confirm/
  );
  // Neither can the employee who receives the money.
  const selfUser = id('self-admin');
  await db()
    .insert(hrMembership)
    .values({
      id: id('member'),
      companyId: f.ctx.companyId,
      userId: selfUser,
      personId: f.personId,
      role: 'admin',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  await assert.rejects(
    command(
      await getContext(selfUser, f.ctx.companyId),
      'beneficiary.confirm',
      {
        id: saved.id,
        version: 1,
        idempotencyKey: requestKey(),
      }
    ),
    /cannot confirm/
  );
  await command(checker, 'beneficiary.confirm', {
    id: saved.id,
    version: 1,
    idempotencyKey: requestKey(),
  });
  const confirmed = await row(hrBankBeneficiary, saved.id);
  assert.equal(confirmed.confirmedBy, checker.userId);
  const [audit] = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, f.ctx.companyId),
        eq(hrAuditLog.action, 'bankExport.beneficiary.confirm')
      )
    );
  assert.equal(JSON.parse(audit.beforeJson!).confirmed, false);
  assert.equal(JSON.parse(audit.afterJson!).confirmed, true);
  await command(f.ctx, 'batch.create', batchInput());

  // Changing the account again (even by the checker) resets confirmation.
  const second = await payroll(f.ctx, f.personId, true, '2026-09');
  await command(checker, 'beneficiary.save', {
    id: saved.id,
    version: 2,
    personId: f.personId,
    bankBic: 'OCBCSGSGXXX',
    bankAccount: '111122223333',
    accountName: 'Fictional Worker',
    idempotencyKey: requestKey(),
  });
  assert.equal((await row(hrBankBeneficiary, saved.id)).confirmedAt, null);
  await assert.rejects(
    command(checker, 'beneficiary.confirm', {
      id: saved.id,
      version: 3,
      idempotencyKey: requestKey(),
    }),
    /cannot confirm/
  );
  await assert.rejects(
    command(f.ctx, 'batch.create', {
      ...batchInput(),
      payrollIds: [second.id],
    }),
    /confirmed by another authorised user/
  );
});

test('one bank-rejected item is released alone; the paid items and submitted batch stay intact', async () => {
  const f = await setup();
  const second = await payroll(f.ctx, f.personId, true, '2026-09');
  const { batch, items } = await submittedBatch(f, [f.p.id, second.id]);
  await reconcile(f, batch.id, items[0], 'BANK-TXN-MIXED');
  await assert.rejects(
    command(f.ctx, 'batch.releaseItem', {
      id: batch.id,
      version: await batchVersion(batch.id),
      itemId: items[0]!.id,
      itemVersion: 2,
      outcome: 'bank_rejected',
      occurredOn: singaporeToday(),
      reason: 'Already paid item',
      evidenceReference: 'n/a',
      idempotencyKey: requestKey(),
    }),
    /unpaid item/
  );
  await command(f.ctx, 'batch.releaseItem', {
    id: batch.id,
    version: await batchVersion(batch.id),
    itemId: items[1]!.id,
    itemVersion: 1,
    outcome: 'bank_rejected',
    occurredOn: singaporeToday(),
    reason: 'Account closed',
    evidenceReference: 'Bank rejection report line 2',
    idempotencyKey: requestKey(),
  });
  const after = await row(hrPayrollPaymentBatch, batch.id);
  assert.equal(after.status, 'submitted');
  const rejected = await row(hrPayrollPaymentItem, items[1]!.id);
  assert.equal(rejected.status, 'released');
  assert.equal(rejected.releaseDisposition, 'bank_rejected');
  assert.equal(rejected.releaseEvidence, 'Bank rejection report line 2');
  assert.equal(
    (await row(hrPayrollPaymentItem, items[0]!.id)).status,
    'posted'
  );
  assert.equal((await row(hrPayroll, second.id)).bankReservedCents, 0);
  assert.equal((await row(hrPayroll, f.p.id)).paidCents, 90000);
  const summary = (await getBankExports(f.ctx)).batches.find(
    (b: any) => b.id === batch.id
  )!;
  assert.equal(summary.rejectedItemCount, 1);
  assert.equal(summary.recordedCents, 90000);
  // The original file is still the record of what was paid; it stays downloadable.
  const [artifact] = await db()
    .select()
    .from(hrBankExportArtifact)
    .where(eq(hrBankExportArtifact.batchId, batch.id));
  await downloadBankExport(f.ctx, artifact.id);
  // The rejected payroll is payable again in a new batch.
  await create(f, [second.id]);
  assert.equal((await row(hrPayroll, second.id)).bankReservedCents, 90000);
});

test('a bank return reverses only that posted payment and leaves a distinct returned state', async () => {
  const f = await setup();
  const { batch, items } = await submittedBatch(f, [f.p.id]);
  await assert.rejects(
    command(f.ctx, 'batch.releaseItem', {
      id: batch.id,
      version: await batchVersion(batch.id),
      itemId: items[0]!.id,
      itemVersion: 1,
      outcome: 'bank_returned',
      occurredOn: singaporeToday(),
      reason: 'Not paid yet',
      evidenceReference: 'n/a',
      idempotencyKey: requestKey(),
    }),
    /returned by the bank/
  );
  const posted = await reconcile(f, batch.id, items[0], 'BANK-TXN-RETURN');
  await command(f.ctx, 'batch.releaseItem', {
    id: batch.id,
    version: await batchVersion(batch.id),
    itemId: items[0]!.id,
    itemVersion: 2,
    outcome: 'bank_returned',
    occurredOn: singaporeToday(),
    reason: 'Beneficiary bank returned funds',
    evidenceReference: 'Return advice RTN-1',
    idempotencyKey: requestKey(),
  });
  const item = await row(hrPayrollPaymentItem, items[0]!.id);
  assert.equal(item.status, 'released');
  assert.equal(item.releaseDisposition, 'bank_returned');
  assert.equal(item.paymentId, posted.paymentId);
  assert.equal((await row(hrPayment, posted.paymentId)).status, 'reversed');
  const reversals = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.reversesPaymentId, posted.paymentId));
  assert.equal(reversals.length, 1);
  assert.equal(reversals[0].kind, 'payroll_reversal');
  const p = await row(hrPayroll, f.p.id);
  assert.equal(p.paidCents, 0);
  assert.equal(p.bankReservedCents, 0);
  assert.equal(
    (await row(hrPayrollPaymentBatch, batch.id)).status,
    'submitted'
  );
  const [audit] = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, f.ctx.companyId),
        eq(hrAuditLog.action, 'bankExport.batch.releaseItem')
      )
    );
  assert.equal(JSON.parse(audit.afterJson!).disposition, 'bank_returned');
  await create(f, [f.p.id]);
});

test('one bank transaction reference cannot settle items in two different batches', async () => {
  const f = await setup();
  const second = await payroll(f.ctx, f.personId, true, '2026-09');
  const third = await payroll(f.ctx, f.personId, true, '2026-08');
  const a = await submittedBatch(f, [f.p.id, second.id]);
  // A bulk file may share one bank reference across its own items.
  await reconcile(f, a.batch.id, a.items[0], 'TXN123');
  await reconcile(f, a.batch.id, a.items[1], 'TXN123');
  const b = await submittedBatch(f, [third.id]);
  await assert.rejects(
    reconcile(f, b.batch.id, b.items[0], 'TXN123'),
    /already recorded for another payment batch/
  );
  assert.equal((await row(hrPayroll, third.id)).paidCents, 0);
  await reconcile(f, b.batch.id, b.items[0], 'TXN456');
  assert.equal((await row(hrPayroll, third.id)).paidCents, 90000);
});

test('a file downloaded by someone else cannot be self-attested as never submitted', async () => {
  const f = await setup();
  const checker = await checkerFor(f.ctx);
  const { batch, artifact } = await exported(f);
  await downloadBankExport(f.ctx, artifact.artifactId);
  await downloadBankExport(checker, artifact.artifactId);
  const cancel = (disposition: string) => ({
    id: batch.id,
    version: 2,
    reason: 'Withdraw instruction',
    bankDisposition: disposition,
    evidenceReference: 'Operator statement',
    idempotencyKey: requestKey(),
  });
  await assert.rejects(
    command(f.ctx, 'batch.cancel', cancel('not_submitted')),
    /Another user downloaded/
  );
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 90000);
  await command(f.ctx, 'batch.cancel', cancel('bank_cancelled'));
  const released = await db()
    .select()
    .from(hrPayrollPaymentItem)
    .where(eq(hrPayrollPaymentItem.batchId, batch.id));
  assert.deepEqual(
    released.map((i: any) => i.releaseDisposition),
    ['batch_cancelled']
  );
});

test('only the downloader may attest that an exported file was never submitted', async () => {
  const f = await setup();
  const { batch, artifact } = await exported(f);
  await downloadBankExport(f.ctx, artifact.artifactId);
  await command(f.ctx, 'batch.cancel', {
    id: batch.id,
    version: 2,
    reason: 'File never uploaded',
    bankDisposition: 'not_submitted',
    evidenceReference: 'Only copy deleted by the downloader',
    idempotencyKey: requestKey(),
  });
  assert.equal((await row(hrPayroll, f.p.id)).bankReservedCents, 0);
});

test('payroll carrying reimbursement source cannot enter bank or manual payment while allocation is disabled', async () => {
  const f = await setup();
  const { hrPayrollCalculation, hrPayrollSourceClaim } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const calculationId = id('synthetic-calculation');
  await db()
    .insert(hrPayrollCalculation)
    .values({
      id: calculationId,
      companyId: f.ctx.companyId,
      personId: f.personId,
      payrollId: f.p.id,
      revision: 1,
      sourceFingerprint: 'a'.repeat(64),
      intentFingerprint: 'b'.repeat(64),
      inputJson: '{}',
      sourceJson: '{}',
      resultJson: '{}',
      createdAt: Date.now(),
      createdBy: f.ctx.userId,
    });
  await db()
    .insert(hrPayrollSourceClaim)
    .values({
      id: id('synthetic-source'),
      companyId: f.ctx.companyId,
      personId: f.personId,
      payrollId: f.p.id,
      calculationId,
      componentKey: 'expense-claim:synthetic',
      sourceKind: 'expense_claim',
      sourceId: id('synthetic-claim'),
      sourceVersion: 1,
      actualDate: '2026-10-01',
      snapshotJson: '{}',
      status: 'active',
      createdAt: Date.now(),
    });
  await assert.rejects(create(f), /Payroll reimbursement payment is disabled/);
  await assert.rejects(
    operationsCommand(f.ctx, 'payment.create', {
      payrollId: f.p.id,
      version: f.p.version,
      amountCents: 100,
      paidOn: singaporeToday(),
      method: 'cash',
      reference: 'SYNTHETIC',
      idempotencyKey: requestKey(),
    }),
    /Payroll reimbursement payment is disabled/
  );
  const after = await row(hrPayroll, f.p.id);
  assert.equal(after.paidCents, 0);
  assert.equal(after.bankReservedCents, 0);
});

test('bank read exposes only the tenant approved payables without any bank configuration or write', async () => {
  const first = await fixture();
  const second = await fixture();
  const approved = await payroll(first.ctx, first.personId);
  const draft = await payroll(first.ctx, first.personId, false, '2026-11');
  const other = await payroll(second.ctx, second.personId);
  const before = await row(hrPayroll, approved.id);
  const view = await getBankExports(first.ctx);
  assert.equal(view.profiles.length, 0);
  assert.ok(
    view.eligiblePayrolls.some(
      (p) => p.id === approved.id && p.payableCents === 90000
    )
  );
  assert.ok(
    !view.eligiblePayrolls.some((p) => p.id === draft.id || p.id === other.id)
  );
  assert.ok(!view.people.some((p: { id: string }) => p.id === second.personId));
  assert.deepEqual(await row(hrPayroll, approved.id), before);
  assert.equal(view.batches.length, 0);
});

test(
  'in-flight recovery candidate rechecks trusted sessions for writes and replay',
  { skip: !reviewGate },
  async () => {
    const { savePaymentReviewModeCandidate: saveMode } =
      await import('../src/modules/hr/operations/payment-review-mode-candidate');
    const { hrBankRecoveryReviewCandidate: draftTable } =
      await import('../src/config/db/hr-bank-recovery-candidate-schema');
    const f = await setup(),
      { batch } = await submitted(f),
      checker = await independentChecker(f.ctx);
    const [item] = await db()
      .select()
      .from(hrPayrollPaymentItem)
      .where(eq(hrPayrollPaymentItem.batchId, batch.id));
    await saveMode(f.ctx, {
      enabled: true,
      version: 0,
      reason: 'Synthetic',
      idempotencyKey: requestKey(),
    });
    const q = db();
    for (const ctx of [f.ctx, checker])
      await q.insert(user).values({
        id: ctx.userId,
        name: 'Synthetic',
        email: `${ctx.userId}@recovery-session.test`,
      });
    async function newSession(ctx: HrContext) {
      const token = randomUUID();
      await q.insert(session).values({
        id: token,
        token,
        userId: ctx.userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
      return token;
    }
    async function revokeBeforeCommit(
      ctx: HrContext,
      action: string,
      data: Record<string, unknown>
    ) {
      const token = await newSession(ctx),
        original = q.batch;
      let injected = false;
      q.batch = async function (statements: any[]) {
        if (
          !injected &&
          statements.some((s: any) =>
            /insert\s+into\s+["`]?hr_operation_receipt/i.test(
              s.toSQL?.().sql ?? ''
            )
          )
        ) {
          injected = true;
          await q.delete(session).where(eq(session.id, token));
        }
        return original.call(q, statements);
      };
      try {
        await assert.rejects(command(ctx, action, data, token));
      } finally {
        q.batch = original;
      }
      assert.equal(injected, true);
      assert.equal(
        (
          await q
            .select()
            .from(hrOperationReceipt)
            .where(
              and(
                eq(hrOperationReceipt.companyId, ctx.companyId),
                eq(hrOperationReceipt.requestKey, String(data.idempotencyKey))
              )
            )
        ).length,
        0
      );
      return token;
    }
    const createData = {
      batchId: batch.id,
      itemId: item.id,
      paidOn: singaporeToday(),
      bankReference: 'Synthetic result',
      evidenceReference: 'Synthetic evidence',
      idempotencyKey: requestKey(),
    };
    await revokeBeforeCommit(f.ctx, 'batch.recoveryDraft.create', createData);
    assert.equal(
      (
        await q
          .select()
          .from(draftTable)
          .where(eq(draftTable.companyId, f.ctx.companyId))
      ).length,
      0
    );
    // Another request wins after the first receipt lookup but before commit.
    // A revoked loser must not obtain the winner's receipt via the catch path.
    const slowToken = await newSession(f.ctx);
    let token = await newSession(f.ctx);
    const originalBatch = q.batch;
    let first: Awaited<ReturnType<typeof command>> | undefined;
    q.batch = async function (statements: any[]) {
      if (
        !first &&
        statements.some((s: any) =>
          /insert\s+into\s+["`]?hr_operation_receipt/i.test(
            s.toSQL?.().sql ?? ''
          )
        )
      ) {
        q.batch = originalBatch;
        first = await command(
          f.ctx,
          'batch.recoveryDraft.create',
          createData,
          token
        );
        await q.delete(session).where(eq(session.id, slowToken));
      }
      return originalBatch.call(q, statements);
    };
    try {
      await assert.rejects(
        command(f.ctx, 'batch.recoveryDraft.create', createData, slowToken)
      );
    } finally {
      q.batch = originalBatch;
    }
    assert.ok(first);
    assert.deepEqual(
      await command(f.ctx, 'batch.recoveryDraft.create', createData, token),
      first
    );
    await q.delete(session).where(eq(session.id, token));
    await assert.rejects(
      command(f.ctx, 'batch.recoveryDraft.create', createData, token)
    );
    const closeData = {
      recoveryId: first.id,
      version: 1,
      decision: 'cancel',
      reason: 'Synthetic',
      idempotencyKey: requestKey(),
    };
    await revokeBeforeCommit(f.ctx, 'batch.recoveryDraft.close', closeData);
    assert.equal((await row(draftTable, first.id)).status, 'pending');
    token = await newSession(f.ctx);
    await command(f.ctx, 'batch.recoveryDraft.close', closeData, token);
    const next = await command(
      f.ctx,
      'batch.recoveryDraft.create',
      { ...createData, idempotencyKey: requestKey() },
      token
    );
    const approve = {
      recoveryId: next.id,
      version: 1,
      idempotencyKey: requestKey(),
    };
    await revokeBeforeCommit(
      checker,
      'batch.reconcileReviewedCandidate',
      approve
    );
    assert.equal((await row(draftTable, next.id)).status, 'pending');
    assert.equal((await row(hrPayroll, f.p.id)).paidCents, 0);
    assert.equal((await row(hrPayrollPaymentItem, item.id)).status, 'reserved');
    token = await newSession(checker);
    const posted = await command(
      checker,
      'batch.reconcileReviewedCandidate',
      approve,
      token
    );
    assert.deepEqual(
      await command(
        checker,
        'batch.reconcileReviewedCandidate',
        approve,
        token
      ),
      posted
    );
    assert.equal((await row(hrPayroll, f.p.id)).paidCents, 90000);
    await q.delete(session).where(eq(session.id, token));
    await assert.rejects(
      command(checker, 'batch.reconcileReviewedCandidate', approve, token)
    );
  }
);
