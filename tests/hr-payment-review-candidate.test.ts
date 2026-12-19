import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createClient } from '@libsql/client';
import { and, eq, sql } from 'drizzle-orm';

import { cleanupHrTest } from './helpers/hr-test-cleanup';

const dir = await mkdtemp(join(tmpdir(), 'workpass-payment-review-candidate-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${dir}/test.db`,
  NODE_ENV: 'test',
  HR_PAYMENT_REVIEW_CANDIDATE: '1',
  AUTH_SECRET: 'synthetic-test-only-payment-review-secret',
  AUTH_URL: 'http://localhost:3000',
  VITE_APP_URL: 'http://localhost:3000',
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
const client = createClient({ url: process.env.DATABASE_URL! });
for (const path of [
  'migrations/candidates/0056_payment_review_candidate.sql',
  'migrations/candidates/0057_bank_inflight_review_candidate.sql',
])
  for (const statement of (await readFile(path, 'utf8')).split(
    '--> statement-breakpoint'
  ))
    if (statement.trim()) await client.execute(statement.trim());
client.close();
const d1 = process.env.HR_PAYMENT_REVIEW_D1 === '1';
const dispose = d1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(dir, process.env.DATABASE_URL!)
  : undefined;
const { db } = await import('../src/core/db');
const { user, session } = await import('../src/config/db/schema');
const { hrPayment, hrPayroll, hrOperationReceipt } =
  await import('../src/config/db/hr-operations-schema');
const { hrAuditLog } = await import('../src/config/db/hr-core-schema');
const { createCompany, getContext, coreCommand } =
  await import('../src/modules/hr/core');
const {
  createPaymentReviewCandidate: create,
  approvePaymentReviewCandidate: approve,
  closePaymentReviewCandidate: close,
  listPaymentReviewCandidate: list,
} = await import('../src/modules/hr/operations/payment-review-candidate');
const { capturePaymentReviewMode, savePaymentReviewModeCandidate: saveMode } =
  await import('../src/modules/hr/operations/payment-review-mode-candidate');
const { operationsCommand } = await import('../src/modules/hr/operations');
const { today: singaporeToday } =
  await import('../src/modules/hr/operations/shared');
after(async () => {
  await dispose?.();
  await cleanupHrTest(dir, d1 ? undefined : db());
});
const key = () => randomUUID();
async function fixture() {
  const ids = Array.from({ length: 6 }, () => key());
  for (const id of ids)
    await db()
      .insert(user)
      .values({ id, name: 'Synthetic', email: `${id}@example.test` });
  const company = await createCompany(ids[0], { name: 'Synthetic' });
  const maker = await getContext(ids[0], company.id);
  const person = await coreCommand(maker, 'person.save', {
    fullName: 'Synthetic',
    status: 'active',
  });
  for (const [id, role, personId] of [
    [ids[1], 'finance', null],
    [ids[2], 'finance', null],
    [ids[3], 'finance', person.id],
    [ids[4], 'hr', null],
  ] as const)
    await coreCommand(maker, 'member.save', {
      email: `${id}@example.test`,
      role,
      personId,
    });
  const checker = await getContext(ids[1], company.id),
    checker2 = await getContext(ids[2], company.id),
    beneficiary = await getContext(ids[3], company.id),
    unauthorized = await getContext(ids[4], company.id);
  const otherCompany = await createCompany(ids[5], { name: 'Other synthetic' });
  const foreign = await getContext(ids[5], otherCompany.id);
  const payroll = await operationsCommand(maker, 'payroll.create', {
    personId: person.id,
    period: '2020-01',
    grossCents: 10000,
    otherDeductionsCents: 0,
    notes: 'Synthetic fixture',
    idempotencyKey: key(),
  });
  await operationsCommand(checker, 'payroll.approve', {
    id: payroll.id,
    version: 1,
    ruleReviewNote: 'Synthetic independent review',
    idempotencyKey: key(),
  });
  const payrollId = payroll.id;
  const input = {
    payrollId,
    version: 2,
    amountCents: 6000,
    paidOn: '2020-02-01',
    method: 'bank',
    reference: 'Synthetic',
    idempotencyKey: key(),
  };
  await saveMode(maker, {
    enabled: true,
    version: 0,
    reason: 'Synthetic configuration',
    idempotencyKey: key(),
  });
  return {
    company,
    maker,
    checker,
    checker2,
    beneficiary,
    unauthorized,
    foreign,
    payrollId,
    input,
  };
}

test('tenant candidate mode defaults off, requires admin, prevents direct manual payments and cannot close with pending drafts', async () => {
  const f = await fixture();
  assert.equal(
    (await capturePaymentReviewMode(f.foreign.companyId))?.enabled,
    false
  );
  assert.equal(
    (await capturePaymentReviewMode(f.maker.companyId))?.enabled,
    true
  );
  await assert.rejects(() =>
    saveMode(f.checker, {
      enabled: false,
      version: 1,
      reason: 'Synthetic',
      idempotencyKey: key(),
    })
  );
  await assert.rejects(
    () => operationsCommand(f.maker, 'payment.create', f.input),
    /review is required/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    0
  );
  const item = await create(f.maker, f.input);
  const disable = {
    enabled: false,
    version: 1,
    reason: 'Synthetic stop',
    idempotencyKey: key(),
  };
  await assert.rejects(() => saveMode(f.maker, disable));
  await close(f.maker, {
    id: item.id,
    version: 1,
    decision: 'cancel',
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  assert.deepEqual(await saveMode(f.maker, disable), { id: f.maker.companyId });
  assert.deepEqual(await saveMode(f.maker, disable), { id: f.maker.companyId });
  await assert.rejects(() =>
    create(f.maker, { ...f.input, idempotencyKey: key() })
  );
  const payment = await operationsCommand(f.maker, 'payment.create', {
    ...f.input,
    idempotencyKey: key(),
  });
  assert.ok(payment.id);
  assert.equal(
    (
      await db().select().from(hrPayroll).where(eq(hrPayroll.id, f.payrollId))
    )[0].paidCents,
    6000
  );
});

test('enabling candidate mode between legacy preflight and write blocks direct payment atomically', async () => {
  const f = await fixture();
  await saveMode(f.maker, {
    enabled: false,
    version: 1,
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  const q = db(),
    original = q.batch;
  let changed = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    changed = true;
    await saveMode(f.maker, {
      enabled: true,
      version: 2,
      reason: 'Synthetic concurrent enable',
      idempotencyKey: key(),
    });
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() =>
      operationsCommand(f.maker, 'payment.create', f.input)
    );
  } finally {
    q.batch = original;
  }
  assert.ok(changed);
  assert.equal(
    (await capturePaymentReviewMode(f.maker.companyId))?.enabled,
    true
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    0
  );
  assert.equal(
    (
      await db().select().from(hrPayroll).where(eq(hrPayroll.id, f.payrollId))
    )[0].paidCents,
    0
  );
  await assert.rejects(
    () => operationsCommand(f.maker, 'payment.create', f.input),
    /review is required/i
  );
  const item = await create(f.maker, { ...f.input, idempotencyKey: key() });
  await approve(f.checker, { id: item.id, version: 1, idempotencyKey: key() });
  assert.equal(
    (
      await db().select().from(hrPayroll).where(eq(hrPayroll.id, f.payrollId))
    )[0].paidCents,
    6000
  );
});

test('a pre-existing manual payment receipt remains replayable after enabling candidate review', async () => {
  const f = await fixture();
  await saveMode(f.maker, {
    enabled: false,
    version: 1,
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  const payment = await operationsCommand(f.maker, 'payment.create', f.input);
  await saveMode(f.maker, {
    enabled: true,
    version: 2,
    reason: 'Synthetic',
    idempotencyKey: key(),
  });
  assert.deepEqual(
    await operationsCommand(f.maker, 'payment.create', f.input),
    payment
  );
  await assert.rejects(
    () =>
      operationsCommand(f.maker, 'payment.create', {
        ...f.input,
        idempotencyKey: key(),
      }),
    /review is required/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    1
  );
});

test('candidate holds an unposted draft, excludes maker and beneficiary, and posts once on independent approval', async () => {
  const f = await fixture();
  const item = await create(f.maker, f.input);
  assert.deepEqual(await create(f.maker, f.input), item);
  const [before] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, f.payrollId));
  assert.equal(before.paidCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    0
  );
  const review = { id: item.id, version: 1, idempotencyKey: key() };
  for (const actor of [f.maker, f.beneficiary, f.unauthorized, f.foreign])
    await assert.rejects(() => approve(actor, review));
  const secondReview = { ...review, idempotencyKey: key() };
  const results = await Promise.allSettled([
    approve(f.checker, review),
    approve(f.checker2, secondReview),
  ]);
  assert.equal(
    results.filter((result) => result.status === 'fulfilled').length,
    1
  );
  const [after] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, f.payrollId));
  assert.equal(after.paidCents, 6000);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(
          and(
            eq(hrPayment.payrollId, f.payrollId),
            eq(hrPayment.status, 'posted')
          )
        )
    ).length,
    1
  );
  const winner = results[0].status === 'fulfilled' ? f.checker : f.checker2;
  const winningReview =
    results[0].status === 'fulfilled' ? review : secondReview;
  const winningResult =
    results[0].status === 'fulfilled'
      ? results[0].value
      : (results[1] as PromiseFulfilledResult<{ id: string }>).value;
  assert.deepEqual(await approve(winner, winningReview), winningResult);
  await assert.rejects(() => approve(winner, { ...winningReview, version: 2 }));
});

test('candidate rolls back if a bank reservation arrives after the preview and before posting', async () => {
  const f = await fixture();
  const item = await create(f.maker, f.input);
  const q = db();
  const original = q.batch;
  let changed = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    changed = true;
    await q
      .update(hrPayroll)
      .set({ bankReservedCents: 5000 })
      .where(eq(hrPayroll.id, f.payrollId));
    return original.apply(this, args);
  };
  const review = { id: item.id, version: 1, idempotencyKey: key() };
  try {
    await assert.rejects(() => approve(f.checker, review));
  } finally {
    q.batch = original;
  }
  assert.ok(changed);
  const [p] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, f.payrollId));
  assert.equal(p.paidCents, 0);
  assert.equal(p.bankReservedCents, 5000);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ bankReservedCents: 0 })
    .where(eq(hrPayroll.id, f.payrollId));
  await approve(f.checker, review);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    1
  );
});

test('candidate refuses missing legacy approval evidence without posting', async () => {
  const f = await fixture();
  const item = await create(f.maker, f.input);
  const [before] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, f.payrollId));
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: null })
    .where(eq(hrPayroll.id, f.payrollId));
  const input = { id: item.id, version: 1, idempotencyKey: key() };
  await assert.rejects(
    approve(f.checker, input),
    /approval evidence is unavailable or inconsistent/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ snapshotJson: before.snapshotJson })
    .where(eq(hrPayroll.id, f.payrollId));
  await approve(f.checker, input);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    1
  );
});

test('candidate blocks changed payroll and bank reservation and fails closed outside test gate', async () => {
  const f = await fixture();
  const item = await create(f.maker, f.input);
  await db()
    .update(hrPayroll)
    .set({ bankReservedCents: 5000 })
    .where(eq(hrPayroll.id, f.payrollId));
  const review = { id: item.id, version: 1, idempotencyKey: key() };
  await assert.rejects(() => approve(f.checker, review));
  const [p] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, f.payrollId));
  assert.equal(p.paidCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ bankReservedCents: 0, version: 3 })
    .where(eq(hrPayroll.id, f.payrollId));
  await assert.rejects(() => approve(f.checker, review));
  process.env.HR_PAYMENT_REVIEW_CANDIDATE = '0';
  try {
    await assert.rejects(() => create(f.maker, f.input));
  } finally {
    process.env.HR_PAYMENT_REVIEW_CANDIDATE = '1';
  }
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(() => create(f.maker, f.input));
  } finally {
    process.env.NODE_ENV = 'test';
  }
});

test('identical drafts cannot share an approval receipt', async () => {
  const f = await fixture();
  const first = await create(f.maker, f.input);
  const second = await create(f.maker, { ...f.input, idempotencyKey: key() });
  const sharedKey = key();
  const results = await Promise.allSettled([
    approve(f.checker, { id: first.id, version: 1, idempotencyKey: sharedKey }),
    approve(f.checker, {
      id: second.id,
      version: 1,
      idempotencyKey: sharedKey,
    }),
  ]);
  assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    1
  );
  const losing = results[0].status === 'rejected' ? first : second;
  await assert.rejects(() =>
    approve(f.checker, { id: losing.id, version: 1, idempotencyKey: sharedKey })
  );
});

test('candidate cannot mark a future-dated payment as posted', async () => {
  const f = await fixture();
  const date = new Date(`${singaporeToday()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  const item = await create(f.maker, {
    ...f.input,
    paidOn: date.toISOString().slice(0, 10),
  });
  await assert.rejects(
    () =>
      approve(f.checker, { id: item.id, version: 1, idempotencyKey: key() }),
    /future/
  );
  const [payroll] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, f.payrollId));
  assert.equal(payroll.paidCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    0
  );
});

test('candidate refuses non-SGD payrolls and guards currency changes before posting', async () => {
  const f = await fixture();
  await db()
    .update(hrPayroll)
    .set({ currency: 'USD' })
    .where(eq(hrPayroll.id, f.payrollId));
  await assert.rejects(() => create(f.maker, f.input));
  await db()
    .update(hrPayroll)
    .set({ currency: 'SGD' })
    .where(eq(hrPayroll.id, f.payrollId));
  const item = await create(f.maker, f.input);
  await db()
    .update(hrPayroll)
    .set({ currency: 'USD' })
    .where(eq(hrPayroll.id, f.payrollId));
  const review = { id: item.id, version: 1, idempotencyKey: key() };
  await assert.rejects(() => approve(f.checker, review));
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ currency: 'SGD' })
    .where(eq(hrPayroll.id, f.payrollId));
  await approve(f.checker, review);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    )[0].currency,
    'SGD'
  );
});

test('test-gated HTTP queue enforces tenant, roles, maker separation and disabled production gate', async () => {
  const f = await fixture();
  const { Route } = await import('../src/routes/api/hr/command');
  const post = (Route.options as any).server.handlers.POST;
  const { getAuth } = await import('../src/core/auth');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const sessionIds = new Map<string, string>();
  async function cookieFor(userId: string) {
    const token = key();
    await db()
      .insert(session)
      .values({
        id: token,
        token,
        userId,
        expiresAt: new Date(Date.now() + 3600000),
      });
    const sig = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    const cookie = `${cookieName}=${encodeURIComponent(`${token}.${sig}`)}`;
    sessionIds.set(cookie, token);
    return cookie;
  }
  const makerCookie = await cookieFor(f.maker.userId),
    checkerCookie = await cookieFor(f.checker.userId),
    beneficiaryCookie = await cookieFor(f.beneficiary.userId),
    hrCookie = await cookieFor(f.unauthorized.userId),
    foreignCookie = await cookieFor(f.foreign.userId);
  const call = (
    cookie: string,
    action: string,
    data: unknown,
    companyId = f.company.id,
    expectedSession = sessionIds.get(cookie)!,
    bindKey = true
  ) => {
    const bodyData =
      data && typeof data === 'object' && 'idempotencyKey' in data && bindKey
        ? {
            ...data,
            idempotencyKey:
              createHash('sha256')
                .update(expectedSession)
                .digest('hex')
                .slice(0, 32) +
              '.' +
              String(data.idempotencyKey),
          }
        : data;
    return post({
      request: new Request('http://localhost:3000/api/hr/command', {
        method: 'POST',
        headers: {
          cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/json',
          'X-WorkPass-Session-Id': expectedSession,
        },
        body: JSON.stringify({ companyId, action, data: bodyData }),
      }),
    });
  };
  const made = await call(makerCookie, 'payment.review.draft', f.input);
  assert.equal(made.status, 200);
  assert.match(made.headers.get('cache-control') ?? '', /no-store/);
  const item = ((await made.json()) as any).data;
  const retriedDraft = await call(makerCookie, 'payment.review.draft', f.input);
  assert.equal(retriedDraft.status, 200);
  assert.deepEqual(((await retriedDraft.json()) as any).data, item);
  const replacementCookie = await cookieFor(f.maker.userId);
  assert.equal(
    (
      await call(
        replacementCookie,
        'payment.review.list',
        {},
        f.company.id,
        sessionIds.get(makerCookie)!
      )
    ).status,
    403
  );
  const oldBoundKey =
    createHash('sha256')
      .update(sessionIds.get(makerCookie)!)
      .digest('hex')
      .slice(0, 32) +
    '.' +
    f.input.idempotencyKey;
  assert.equal(
    (
      await call(
        replacementCookie,
        'payment.review.draft',
        { ...f.input, idempotencyKey: oldBoundKey },
        f.company.id,
        sessionIds.get(replacementCookie)!,
        false
      )
    ).status,
    403
  );
  const makerQueue = await call(makerCookie, 'payment.review.list', {});
  assert.equal(makerQueue.status, 200);
  const makerData = ((await makerQueue.json()) as any).data;
  assert.equal(makerData.canManageSettings, true);
  const makerItem = makerData.items.find((r: any) => r.id === item.id);
  assert.equal(makerItem.identityEligibleToCancel, true);
  assert.equal(makerItem.identityEligibleToApprove, false);
  assert.equal(makerItem.personName, 'Synthetic');
  const checkerQueue = await call(checkerCookie, 'payment.review.list', {});
  const checkerData = ((await checkerQueue.json()) as any).data;
  assert.equal(checkerData.canManageSettings, false);
  assert.equal(
    checkerData.items.find((r: any) => r.id === item.id)
      .identityEligibleToApprove,
    true
  );
  const queueAudits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.entityId, f.company.id),
        eq(hrAuditLog.action, 'paymentReview.list')
      )
    );
  assert.ok(
    queueAudits.some(
      (row: typeof hrAuditLog.$inferSelect) =>
        row.actorUserId === f.checker.userId
    )
  );
  assert.ok(!JSON.stringify(queueAudits).includes(f.input.reference));
  assert.ok(
    !JSON.stringify(queueAudits).includes(sessionIds.get(checkerCookie)!)
  );
  const beneficiaryQueue = await call(
    beneficiaryCookie,
    'payment.review.list',
    {}
  );
  assert.equal(
    ((await beneficiaryQueue.json()) as any).data.items.find(
      (r: any) => r.id === item.id
    ).identityEligibleToApprove,
    false
  );
  assert.equal((await call(hrCookie, 'payment.review.list', {})).status, 403);
  assert.ok(
    [403, 404].includes(
      (await call(foreignCookie, 'payment.review.list', {})).status
    )
  );
  assert.equal(
    (
      await call(makerCookie, 'payment.review.approve', {
        id: item.id,
        version: 1,
        idempotencyKey: key(),
      })
    ).status,
    400
  );
  await db()
    .update(hrPayroll)
    .set({ bankReservedCents: 5000 })
    .where(eq(hrPayroll.id, f.payrollId));
  const staleQueue = await call(checkerCookie, 'payment.review.list', {});
  assert.equal(
    ((await staleQueue.json()) as any).data.items.find(
      (r: any) => r.id === item.id
    ).identityEligibleToApprove,
    true
  );
  const approvalInput = {
    id: item.id,
    version: 1,
    idempotencyKey: key(),
  };
  assert.ok(
    [400, 409].includes(
      (await call(checkerCookie, 'payment.review.approve', approvalInput))
        .status
    )
  );
  assert.equal(
    (
      await db().select().from(hrPayroll).where(eq(hrPayroll.id, f.payrollId))
    )[0].paidCents,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ bankReservedCents: 0 })
    .where(eq(hrPayroll.id, f.payrollId));
  const approved = await call(
    checkerCookie,
    'payment.review.approve',
    approvalInput
  );
  assert.equal(approved.status, 200);
  const approvalResult = ((await approved.json()) as any).data;
  const retryApproval = await call(
    checkerCookie,
    'payment.review.approve',
    approvalInput
  );
  assert.equal(retryApproval.status, 200);
  assert.deepEqual(((await retryApproval.json()) as any).data, approvalResult);
  assert.equal(
    (
      await db().select().from(hrPayroll).where(eq(hrPayroll.id, f.payrollId))
    )[0].paidCents,
    6000
  );
  const nextInput = {
    ...f.input,
    version: 3,
    amountCents: 1000,
    idempotencyKey: key(),
  };
  const rejectDraft = (
    (await (
      await call(makerCookie, 'payment.review.draft', nextInput)
    ).json()) as any
  ).data;
  assert.ok(rejectDraft.id);
  assert.equal(
    (
      await call(checkerCookie, 'payment.review.close', {
        id: rejectDraft.id,
        version: 1,
        decision: 'reject',
        reason: 'Synthetic',
        idempotencyKey: key(),
      })
    ).status,
    200
  );
  const cancelDraft = (
    (await (
      await call(makerCookie, 'payment.review.draft', {
        ...nextInput,
        idempotencyKey: key(),
      })
    ).json()) as any
  ).data;
  assert.equal(
    (
      await call(makerCookie, 'payment.review.close', {
        id: cancelDraft.id,
        version: 1,
        decision: 'cancel',
        reason: 'Synthetic',
        idempotencyKey: key(),
      })
    ).status,
    200
  );
  const setting = {
    enabled: false,
    version: 1,
    reason: 'Synthetic',
    idempotencyKey: key(),
  };
  assert.equal(
    (await call(checkerCookie, 'payment.review.settings', setting)).status,
    403
  );
  assert.equal(
    (await call(makerCookie, 'payment.review.settings', setting)).status,
    200
  );
  const allAudits = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.company.id));
  for (const id of sessionIds.values())
    assert.ok(!JSON.stringify(allAudits).includes(id));
  process.env.HR_PAYMENT_REVIEW_CANDIDATE = '0';
  try {
    assert.equal(
      (await call(checkerCookie, 'payment.review.list', {})).status,
      404
    );
  } finally {
    process.env.HR_PAYMENT_REVIEW_CANDIDATE = '1';
  }
});

test('candidate cancellation and rejection require the correct actor, reason and an immutable audit', async () => {
  const f = await fixture();
  const cancelled = await create(f.maker, f.input);
  const cancel = {
    id: cancelled.id,
    version: 1,
    decision: 'cancel',
    reason: 'Duplicate draft',
    idempotencyKey: key(),
  };
  await assert.rejects(() => close(f.checker, cancel));
  await assert.rejects(() => close(f.foreign, cancel));
  await assert.rejects(() => close(f.maker, { ...cancel, reason: ' ' }));
  assert.deepEqual(await close(f.maker, cancel), cancelled);
  assert.deepEqual(await close(f.maker, cancel), cancelled);
  await assert.rejects(() =>
    approve(f.checker, { id: cancelled.id, version: 1, idempotencyKey: key() })
  );
  const cancellationAudit = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.entityId, cancelled.id),
        eq(hrAuditLog.action, 'paymentReview.cancel')
      )
    );
  assert.equal(cancellationAudit.length, 1);
  assert.equal(cancellationAudit[0].reason, 'Duplicate draft');
  await assert.rejects(() =>
    db().run(
      sql`delete from hr_payment_review_candidate where id=${cancelled.id}`
    )
  );
  await assert.rejects(() =>
    db().run(
      sql`update hr_payment_review_candidate set status='pending',version=3,decision_reason=null where id=${cancelled.id}`
    )
  );

  const rejected = await create(f.maker, { ...f.input, idempotencyKey: key() });
  const reject = {
    id: rejected.id,
    version: 1,
    decision: 'reject',
    reason: 'Incorrect reference',
    idempotencyKey: key(),
  };
  for (const actor of [f.maker, f.beneficiary, f.unauthorized, f.foreign])
    await assert.rejects(() => close(actor, reject));
  assert.deepEqual(await close(f.checker, reject), rejected);
  assert.deepEqual(await close(f.checker, reject), rejected);
  await assert.rejects(() =>
    approve(f.checker2, { id: rejected.id, version: 1, idempotencyKey: key() })
  );
  const rejectionAudit = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.entityId, rejected.id),
        eq(hrAuditLog.action, 'paymentReview.reject')
      )
    );
  assert.equal(rejectionAudit.length, 1);
  assert.equal(rejectionAudit[0].reason, 'Incorrect reference');
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    0
  );
  assert.equal(
    (
      await db().select().from(hrPayroll).where(eq(hrPayroll.id, f.payrollId))
    )[0].paidCents,
    0
  );
});

test('revoking the authenticated session before atomic draft and approval prevents writes', async () => {
  const f = await fixture();
  async function addSession(userId: string, expiresAt: Date) {
    const id = key();
    await db().insert(session).values({ id, token: id, userId, expiresAt });
    return id;
  }
  const expired = await addSession(f.maker.userId, new Date(Date.now() - 5000));
  await assert.rejects(() => list(f.maker, expired));
  const makerSession = await addSession(
    f.maker.userId,
    new Date(Date.now() + 3600000)
  );
  const q = db(),
    original = q.batch;
  let intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    intercepted = true;
    await q.delete(session).where(eq(session.id, makerSession));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() => create(f.maker, f.input, makerSession));
  } finally {
    q.batch = original;
  }
  assert.ok(intercepted);
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, f.input.idempotencyKey))
    ).length,
    0
  );
  assert.equal((await list(f.maker)).items.length, 0);
  const freshMaker = await addSession(
    f.maker.userId,
    new Date(Date.now() + 3600000)
  );
  const draft = await create(f.maker, f.input, freshMaker);
  const readSession = await addSession(
    f.checker.userId,
    new Date(Date.now() + 3600000)
  );
  intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    intercepted = true;
    await q.delete(session).where(eq(session.id, readSession));
    return original.apply(this, args);
  };
  try {
    await assert.rejects(() => list(f.checker, readSession));
  } finally {
    q.batch = original;
  }
  assert.ok(intercepted);
  const closeSession = await addSession(
    f.maker.userId,
    new Date(Date.now() + 3600000)
  );
  intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    intercepted = true;
    await q.delete(session).where(eq(session.id, closeSession));
    return original.apply(this, args);
  };
  const cancellation = {
    id: draft.id,
    version: 1,
    decision: 'cancel',
    reason: 'Synthetic',
    idempotencyKey: key(),
  };
  try {
    await assert.rejects(() => close(f.maker, cancellation, closeSession));
  } finally {
    q.batch = original;
  }
  assert.ok(intercepted);
  assert.equal(
    (await list(f.maker)).items.find((row) => row.id === draft.id)?.status,
    'pending'
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, cancellation.idempotencyKey))
    ).length,
    0
  );
  const checkerSession = await addSession(
    f.checker.userId,
    new Date(Date.now() + 3600000)
  );
  intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    intercepted = true;
    await q.delete(session).where(eq(session.id, checkerSession));
    return original.apply(this, args);
  };
  const approval = { id: draft.id, version: 1, idempotencyKey: key() };
  try {
    await assert.rejects(() => approve(f.checker, approval, checkerSession));
  } finally {
    q.batch = original;
  }
  assert.ok(intercepted);
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, approval.idempotencyKey))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    0
  );
  assert.equal(
    (
      await db().select().from(hrPayroll).where(eq(hrPayroll.id, f.payrollId))
    )[0].paidCents,
    0
  );
  const freshChecker = await addSession(
    f.checker.userId,
    new Date(Date.now() + 3600000)
  );
  await approve(f.checker, approval, freshChecker);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, f.payrollId))
    ).length,
    1
  );
  const audits = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.company.id));
  assert.ok(!JSON.stringify(audits).includes(makerSession));
  assert.ok(!JSON.stringify(audits).includes(checkerSession));
});

test('revoking the administrator session before settings write preserves the previous mode', async () => {
  const f = await fixture(),
    id = key();
  await db()
    .insert(session)
    .values({
      id,
      token: id,
      userId: f.maker.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const q = db(),
    original = q.batch;
  let intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    intercepted = true;
    await q.delete(session).where(eq(session.id, id));
    return original.apply(this, args);
  };
  const setting = {
    enabled: false,
    version: 1,
    reason: 'Synthetic',
    idempotencyKey: key(),
  };
  try {
    await assert.rejects(() => saveMode(f.maker, setting, id));
  } finally {
    q.batch = original;
  }
  assert.ok(intercepted);
  assert.equal((await capturePaymentReviewMode(f.company.id))?.enabled, true);
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, setting.idempotencyKey))
    ).length,
    0
  );
});

test('cancellation and independent approval race without partial posting', async () => {
  const f = await fixture();
  const item = await create(f.maker, f.input);
  const results = await Promise.allSettled([
    close(f.maker, {
      id: item.id,
      version: 1,
      decision: 'cancel',
      reason: 'Synthetic cancellation',
      idempotencyKey: key(),
    }),
    approve(f.checker, { id: item.id, version: 1, idempotencyKey: key() }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const payments = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.payrollId, f.payrollId));
  const [p] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, f.payrollId));
  assert.equal(payments.length, results[1].status === 'fulfilled' ? 1 : 0);
  assert.equal(p.paidCents, results[1].status === 'fulfilled' ? 6000 : 0);
});
