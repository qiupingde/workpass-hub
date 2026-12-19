import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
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

const directory = await mkdtemp(join(tmpdir(), 'workpass-operations-'));
const isolatedDatabaseUrl = `file:${directory}/test.db`;
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: isolatedDatabaseUrl,
  AUTH_SECRET: 'isolated-operations-test-secret',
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
const useD1 = process.env.HR_OPERATIONS_D1 === '1';
const disposeD1 = useD1
  ? await (
      await import('./helpers/local-d1')
    ).useLocalD1(directory, isolatedDatabaseUrl)
  : undefined;
const { envConfigs } = await import('../src/config');
assert.equal(envConfigs.database_url, isolatedDatabaseUrl);
assert.equal(envConfigs.database_provider, useD1 ? 'd1' : 'sqlite');
const { db } = await import('../src/core/db');
const { setAtomicModeForTests } = await import('../src/core/db/atomic');
const { getContext } = await import('../src/modules/hr/core');
const { operationsCommand: command, getOperations } =
  await import('../src/modules/hr/operations');
const {
  hrCompany,
  hrMembership,
  hrPerson,
  hrSite,
  hrAssignment,
  hrTimeline,
  hrAuditLog,
} = await import('../src/config/db/hr-core-schema');
const {
  hrAdvance,
  hrPayroll,
  hrPayment,
  hrTimesheet,
  hrAllocation,
  hrOperationReceipt,
} = await import('../src/config/db/hr-operations-schema');
const { today: singaporeToday } =
  await import('../src/modules/hr/operations/shared');
const { paymentLocalDate } =
  await import('../src/modules/hr/operations/payment-clock');
const { stable: operationFingerprint } =
  await import('../src/modules/hr/operations/write');
setAtomicModeForTests('batch');
let seq = 0;
const id = (prefix = 'x') => `${prefix}-${++seq}`;
const key = () => id('request-key');
const now = () => ({ createdAt: Date.now(), updatedAt: Date.now() });

async function fixture() {
  const companyId = id('company'),
    userId = id('admin'),
    foremanId = id('foreman'),
    otherForemanId = id('other-foreman');
  await db()
    .insert(hrCompany)
    .values({ id: companyId, name: 'Fictional test employer', ...now() });
  for (const [uid, role] of [
    [userId, 'admin'],
    [foremanId, 'foreman'],
    [otherForemanId, 'foreman'],
  ])
    await db()
      .insert(hrMembership)
      .values({ id: id('member'), companyId, userId: uid, role, ...now() });
  const personId = id('person'),
    otherPersonId = id('person'),
    siteId = id('site'),
    otherSiteId = id('site');
  for (const pid of [personId, otherPersonId])
    await db()
      .insert(hrPerson)
      .values({
        id: pid,
        companyId,
        fullName: 'Fictional Worker',
        createdBy: userId,
        ...now(),
      });
  for (const sid of [siteId, otherSiteId])
    await db()
      .insert(hrSite)
      .values({
        id: sid,
        companyId,
        name: 'Test site',
        foremanUserId: foremanId,
        ...now(),
      });
  for (const sid of [siteId, otherSiteId])
    await db()
      .insert(hrAssignment)
      .values({
        id: id('assignment'),
        companyId,
        personId,
        siteId: sid,
        foremanUserId: foremanId,
        startOn: '2026-10-01',
        endOn: '2026-10-31',
        ...now(),
      });
  return {
    ctx: await getContext(userId, companyId),
    foreman: await getContext(foremanId, companyId),
    otherForeman: await getContext(otherForemanId, companyId),
    personId,
    otherPersonId,
    siteId,
    otherSiteId,
  };
}
async function get(table: any, target: string) {
  const [value] = await db().select().from(table).where(eq(table.id, target));
  return value;
}
async function advance(ctx: HrContext, personId: string, amountCents: number) {
  const result = await command(ctx, 'advance.create', {
    personId,
    amountCents,
    occurredOn: '2026-10-01',
    reason: 'Travel advance',
    idempotencyKey: key(),
  });
  await command(await checkerFor(ctx), 'advance.approve', {
    id: result.id,
    version: 1,
    reason: 'Independent review',
    idempotencyKey: key(),
  });
  await command(ctx, 'advance.disburse', {
    id: result.id,
    version: 2,
    occurredOn: '2026-10-02',
    method: 'bank',
    reference: 'TEST',
    idempotencyKey: key(),
  });
  return get(hrAdvance, result.id);
}
async function payroll(
  ctx: HrContext,
  personId: string,
  grossCents = 100000,
  period = '2026-10'
) {
  const result = await command(ctx, 'payroll.create', {
    personId,
    period,
    grossCents,
    otherDeductionsCents: 0,
    notes: 'Manually calculated test payroll',
    idempotencyKey: key(),
  });
  return get(hrPayroll, result.id);
}

test('legacy payroll translations persist through approval while old editors cannot erase them', async () => {
  const f = await fixture();
  const result = await command(f.ctx, 'payroll.create', {
    personId: f.personId,
    period: '2026-10',
    lines: [
      {
        type: 'earning',
        label: 'Bonus',
        amountCents: 10000,
        labelTranslations: { zh: '奖金', bn: 'বোনাস' },
      },
    ],
    idempotencyKey: key(),
  });
  let saved = await get(hrPayroll, result.id);
  await assert.rejects(
    () =>
      command(f.ctx, 'payroll.save', {
        id: saved.id,
        version: saved.version,
        lines: [{ type: 'earning', label: 'Bonus', amountCents: 10000 }],
      }),
    /Upgrade the payroll editor/
  );
  assert.equal((await get(hrPayroll, saved.id)).version, saved.version);
  await command(f.ctx, 'payroll.save', {
    id: saved.id,
    version: saved.version,
    labelTranslationFormat: 'v1',
    lines: [
      {
        type: 'earning',
        label: 'Bonus',
        amountCents: 10000,
        labelTranslations: {},
      },
    ],
  });
  saved = await get(hrPayroll, saved.id);
  assert.deepEqual(JSON.parse(saved.linesJson)[0].labelTranslations, {});
  await command(f.ctx, 'payroll.save', {
    id: saved.id,
    version: saved.version,
    labelTranslationFormat: 'v1',
    lines: [
      {
        type: 'earning',
        label: 'Bonus',
        amountCents: 12000,
        labelTranslations: { zh: '奖金', bn: 'বোনাস' },
      },
    ],
  });
  saved = await get(hrPayroll, saved.id);
  await command(await checkerFor(f.ctx), 'payroll.approve', {
    id: saved.id,
    version: saved.version,
    ruleReviewNote: 'Synthetic review',
    idempotencyKey: key(),
  });
  saved = await get(hrPayroll, saved.id);
  assert.deepEqual(JSON.parse(saved.snapshotJson).lines[0].labelTranslations, {
    zh: '奖金',
    bn: 'বোনাস',
  });
  const { readPayrollStatementInput } =
    await import('../src/server/hr/payslip-read');
  const { renderPayrollStatement } = await import('../src/server/hr/payslip');
  const statement = await readPayrollStatementInput(f.ctx, saved.id);
  assert.match(renderPayrollStatement(statement, 'bn'), /Bonus \/ বোনাস/);
  assert.match(renderPayrollStatement(statement, 'zh'), /Bonus \/ 奖金/);
});
async function allocate(
  ctx: HrContext,
  payrollId: string,
  advanceId: string,
  amountCents: number
) {
  const [p, a] = await Promise.all([
    get(hrPayroll, payrollId),
    get(hrAdvance, advanceId),
  ]);
  return command(ctx, 'payroll.allocate', {
    payrollId,
    advanceId,
    amountCents,
    version: p.version,
    advanceVersion: a.version,
    idempotencyKey: key(),
  });
}

test('Singapore business date changes at 16:00 UTC', () => {
  assert.equal(singaporeToday(new Date('2026-11-01T15:59:59Z')), '2026-11-01');
  assert.equal(singaporeToday(new Date('2026-11-01T16:00:00Z')), '2026-11-02');
});

test('payment civil date handles DST transitions and a 45-minute time-zone offset', () => {
  for (const instant of ['2026-03-08T06:59:59Z', '2026-03-08T07:00:00Z'])
    assert.equal(
      paymentLocalDate(new Date(instant), 'America/New_York'),
      '2026-03-08'
    );
  for (const instant of ['2026-11-01T05:59:59Z', '2026-11-01T06:00:00Z'])
    assert.equal(
      paymentLocalDate(new Date(instant), 'America/New_York'),
      '2026-11-01'
    );
  assert.equal(
    paymentLocalDate(new Date('2026-01-01T18:14:59Z'), 'Asia/Kathmandu'),
    '2026-01-01'
  );
  assert.equal(
    paymentLocalDate(new Date('2026-01-01T18:15:00Z'), 'Asia/Kathmandu'),
    '2026-01-02'
  );
});

test('tenant local date controls payment and reversal; invalid zones fail closed but old receipts replay', async () => {
  const sg = await fixture(),
    ny = await fixture();
  for (const [f, zone] of [
    [sg, 'Asia/Singapore'],
    [ny, 'America/New_York'],
  ] as const)
    await db()
      .update(hrCompany)
      .set({ timezone: zone })
      .where(eq(hrCompany.id, f.ctx.companyId));
  const sgPayroll = await payroll(sg.ctx, sg.personId, 10000),
    nyPayroll = await payroll(ny.ctx, ny.personId, 10000);
  for (const [f, p] of [
    [sg, sgPayroll],
    [ny, nyPayroll],
  ] as const)
    await command(await checkerFor(f.ctx), 'payroll.approve', {
      id: p.id,
      version: p.version,
      ruleReviewNote: 'Synthetic review',
    });
  const sgApproved = await get(hrPayroll, sgPayroll.id),
    nyApproved = await get(hrPayroll, nyPayroll.id);
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-01T16:00:00Z') });
  try {
    const sgInput = {
      payrollId: sgPayroll.id,
      version: sgApproved.version,
      amountCents: 1000,
      paidOn: '2026-11-02',
      method: 'cash',
      idempotencyKey: key(),
    };
    const sgPaid = await command(sg.ctx, 'payment.create', sgInput);
    const nyInput = {
      payrollId: nyPayroll.id,
      version: nyApproved.version,
      amountCents: 1000,
      paidOn: '2026-11-02',
      method: 'cash',
      idempotencyKey: key(),
    };
    await assert.rejects(
      () => command(ny.ctx, 'payment.create', nyInput),
      /future/
    );
    assert.equal((await get(hrPayroll, nyPayroll.id)).paidCents, 0);
    const nyPaid = await command(ny.ctx, 'payment.create', {
      ...nyInput,
      paidOn: '2026-11-01',
    });
    await assert.rejects(
      () =>
        command(ny.ctx, 'payment.reverse', {
          id: nyPaid.id,
          version: 1,
          occurredOn: '2026-11-02',
          reason: 'Synthetic',
          idempotencyKey: key(),
        }),
      /future/
    );
    assert.equal((await get(hrPayroll, nyPayroll.id)).paidCents, 1000);
    await db()
      .update(hrCompany)
      .set({ timezone: 'Invalid/Zone' })
      .where(eq(hrCompany.id, sg.ctx.companyId));
    assert.deepEqual(await command(sg.ctx, 'payment.create', sgInput), sgPaid);
    await assert.rejects(
      () =>
        command(sg.ctx, 'payment.create', {
          ...sgInput,
          idempotencyKey: key(),
        }),
      /time zone is invalid/
    );
    await assert.rejects(
      () =>
        command(sg.ctx, 'payment.reverse', {
          id: sgPaid.id,
          version: 1,
          occurredOn: '2026-11-02',
          reason: 'Synthetic',
          idempotencyKey: key(),
        }),
      /time zone is invalid/
    );
    assert.equal((await get(hrPayroll, sgPayroll.id)).paidCents, 1000);
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayment)
          .where(eq(hrPayment.payrollId, sgPayroll.id))
      ).length,
      1
    );
  } finally {
    mock.timers.reset();
  }
});

test('payment rejects a tenant timezone change between preflight and atomic write', async () => {
  const f = await fixture();
  await db()
    .update(hrCompany)
    .set({ timezone: 'Asia/Singapore' })
    .where(eq(hrCompany.id, f.ctx.companyId));
  const draft = await payroll(f.ctx, f.personId, 10000);
  await command(await checkerFor(f.ctx), 'payroll.approve', {
    id: draft.id,
    version: draft.version,
    ruleReviewNote: 'Synthetic review',
  });
  const approved = await get(hrPayroll, draft.id);
  const input = {
    payrollId: draft.id,
    version: approved.version,
    amountCents: 1000,
    paidOn: '2026-11-02',
    method: 'cash',
    idempotencyKey: key(),
  };
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-01T16:00:00Z') });
  const q = db(),
    original = q.batch;
  let intercepted = false;
  q.batch = async function (...args: any[]) {
    q.batch = original;
    intercepted = true;
    await q
      .update(hrCompany)
      .set({ timezone: 'America/New_York' })
      .where(eq(hrCompany.id, f.ctx.companyId));
    return original.apply(this, args);
  };
  try {
    try {
      await assert.rejects(
        () => command(f.ctx, 'payment.create', input),
        /time zone changed/i
      );
    } finally {
      q.batch = original;
    }
    assert.ok(intercepted);
    assert.equal((await get(hrPayroll, draft.id)).paidCents, 0);
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayment)
          .where(eq(hrPayment.payrollId, draft.id))
      ).length,
      0
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrOperationReceipt)
          .where(eq(hrOperationReceipt.requestKey, input.idempotencyKey))
      ).length,
      0
    );
    await db()
      .update(hrCompany)
      .set({ timezone: 'Asia/Singapore' })
      .where(eq(hrCompany.id, f.ctx.companyId));
    const paid = await command(f.ctx, 'payment.create', input);
    assert.equal((await get(hrPayroll, draft.id)).paidCents, 1000);
    const reversal = {
      id: paid.id,
      version: 1,
      occurredOn: '2026-11-02',
      reason: 'Synthetic',
      idempotencyKey: key(),
    };
    let reversalIntercepted = false;
    q.batch = async function (...args: any[]) {
      q.batch = original;
      reversalIntercepted = true;
      await q
        .update(hrCompany)
        .set({ timezone: 'America/New_York' })
        .where(eq(hrCompany.id, f.ctx.companyId));
      return original.apply(this, args);
    };
    try {
      await assert.rejects(
        () => command(f.ctx, 'payment.reverse', reversal),
        /time zone changed/i
      );
    } finally {
      q.batch = original;
    }
    assert.ok(reversalIntercepted);
    assert.equal((await get(hrPayroll, draft.id)).paidCents, 1000);
    assert.equal((await get(hrPayment, paid.id)).status, 'posted');
    await db()
      .update(hrCompany)
      .set({ timezone: 'Asia/Singapore' })
      .where(eq(hrCompany.id, f.ctx.companyId));
    await command(f.ctx, 'payment.reverse', reversal);
    assert.equal((await get(hrPayroll, draft.id)).paidCents, 0);
  } finally {
    mock.timers.reset();
  }
});

test('manual payroll payment and reversal reject future business dates while historical receipts still replay', async () => {
  const f = await fixture();
  const draft = await payroll(f.ctx, f.personId, 10000);
  await command(await checkerFor(f.ctx), 'payroll.approve', {
    id: draft.id,
    version: draft.version,
    ruleReviewNote: 'Synthetic review',
  });
  const approved = await get(hrPayroll, draft.id);
  const today = singaporeToday();
  const next = new Date(`${today}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const tomorrow = next.toISOString().slice(0, 10);
  const base = {
    payrollId: draft.id,
    version: approved.version,
    amountCents: 3000,
    paidOn: tomorrow,
    method: 'cash',
    reference: '',
    idempotencyKey: key(),
  };
  await assert.rejects(() => command(f.ctx, 'payment.create', base), /future/);
  assert.equal((await get(hrPayroll, draft.id)).paidCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, draft.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, base.idempotencyKey))
    ).length,
    0
  );
  const paid = await command(f.ctx, 'payment.create', {
    ...base,
    paidOn: today,
  });
  const reversal = {
    id: paid.id,
    version: 1,
    occurredOn: tomorrow,
    reason: 'Synthetic',
    idempotencyKey: key(),
  };
  await assert.rejects(
    () => command(f.ctx, 'payment.reverse', reversal),
    /future/
  );
  assert.equal((await get(hrPayroll, draft.id)).paidCents, 3000);
  assert.equal((await get(hrPayment, paid.id)).status, 'posted');
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.reversesPaymentId, paid.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, reversal.idempotencyKey))
    ).length,
    0
  );
  // Simulate a historical future-dated record produced before the guard.
  await db()
    .update(hrPayment)
    .set({ paidOn: tomorrow })
    .where(eq(hrPayment.id, paid.id));
  await db()
    .update(hrOperationReceipt)
    .set({
      fingerprint: operationFingerprint({ ...base, changeReason: undefined }),
    })
    .where(eq(hrOperationReceipt.requestKey, base.idempotencyKey));
  assert.deepEqual(await command(f.ctx, 'payment.create', base), paid);
  assert.equal((await get(hrPayroll, draft.id)).paidCents, 3000);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, draft.id))
    ).length,
    1
  );
  await db()
    .update(hrPayment)
    .set({ paidOn: today })
    .where(eq(hrPayment.id, paid.id));
  const reversed = await command(f.ctx, 'payment.reverse', {
    ...reversal,
    occurredOn: today,
  });
  await db()
    .update(hrPayment)
    .set({ paidOn: tomorrow })
    .where(eq(hrPayment.id, reversed.id));
  await db()
    .update(hrOperationReceipt)
    .set({
      fingerprint: operationFingerprint({
        ...reversal,
        changeReason: undefined,
      }),
    })
    .where(eq(hrOperationReceipt.requestKey, reversal.idempotencyKey));
  assert.deepEqual(await command(f.ctx, 'payment.reverse', reversal), reversed);
  assert.equal((await get(hrPayroll, draft.id)).paidCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.reversesPaymentId, paid.id))
    ).length,
    1
  );
});

test('payment creation cannot update a payroll moved to another company after its read', async () => {
  const f = await fixture();
  const other = await fixture();
  const draft = await payroll(f.ctx, f.personId, 10000);
  await command(await checkerFor(f.ctx), 'payroll.approve', {
    id: draft.id,
    version: draft.version,
    ruleReviewNote: 'Synthetic review',
  });
  const approved = await get(hrPayroll, draft.id);
  const requestKey = key();
  const input = {
    payrollId: draft.id,
    version: approved.version,
    amountCents: 6000,
    paidOn: '2026-10-31',
    method: 'bank',
    idempotencyKey: requestKey,
  };
  const database = db(),
    originalBatch = database.batch;
  let mutationApplied = false;
  database.batch = async function (...args: any[]) {
    database.batch = originalBatch;
    await database
      .update(hrPayroll)
      .set({ companyId: other.ctx.companyId })
      .where(eq(hrPayroll.id, draft.id));
    mutationApplied = true;
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(() => command(f.ctx, 'payment.create', input));
  } finally {
    database.batch = originalBatch;
  }
  assert.ok(mutationApplied);
  const moved = await get(hrPayroll, draft.id);
  assert.equal(moved.companyId, other.ctx.companyId);
  assert.equal(moved.paidCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, draft.id))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrOperationReceipt)
        .where(
          and(
            eq(hrOperationReceipt.companyId, f.ctx.companyId),
            eq(hrOperationReceipt.requestKey, requestKey)
          )
        )
    ).length,
    0
  );
});

test('manual payroll payment rejects unsupported or concurrently changed currency without changing cash', async () => {
  const f = await fixture();
  const draft = await payroll(f.ctx, f.personId, 10000);
  await command(await checkerFor(f.ctx), 'payroll.approve', {
    id: draft.id,
    version: draft.version,
    ruleReviewNote: 'Synthetic review',
  });
  const approved = await get(hrPayroll, draft.id);
  const input = {
    payrollId: draft.id,
    version: approved.version,
    amountCents: 6000,
    paidOn: '2026-10-31',
    method: 'bank',
    idempotencyKey: key(),
  };
  await db()
    .update(hrPayroll)
    .set({ currency: 'USD' })
    .where(eq(hrPayroll.id, draft.id));
  await assert.rejects(
    () => command(f.ctx, 'payment.create', input),
    /currency/i
  );
  assert.equal((await get(hrPayroll, draft.id)).paidCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, draft.id))
    ).length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ currency: 'SGD' })
    .where(eq(hrPayroll.id, draft.id));
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = originalBatch;
    injected = true;
    await database
      .update(hrPayroll)
      .set({ currency: 'USD' })
      .where(eq(hrPayroll.id, draft.id));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(() => command(f.ctx, 'payment.create', input));
  } finally {
    database.batch = originalBatch;
  }
  assert.ok(injected);
  assert.equal((await get(hrPayroll, draft.id)).paidCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, draft.id))
    ).length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ currency: 'SGD' })
    .where(eq(hrPayroll.id, draft.id));
  const payment = await command(f.ctx, 'payment.create', input);
  assert.equal((await get(hrPayment, payment.id)).currency, 'SGD');
  await db()
    .update(hrPayroll)
    .set({ currency: 'USD' })
    .where(eq(hrPayroll.id, draft.id));
  assert.deepEqual(await command(f.ctx, 'payment.create', input), payment);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.payrollId, draft.id))
    ).length,
    1
  );
});

test('manual reversal rejects mismatched or concurrently changed currencies', async () => {
  const f = await fixture();
  const draft = await payroll(f.ctx, f.personId, 10000);
  await command(await checkerFor(f.ctx), 'payroll.approve', {
    id: draft.id,
    version: draft.version,
    ruleReviewNote: 'Synthetic review',
  });
  const approved = await get(hrPayroll, draft.id);
  const payment = await command(f.ctx, 'payment.create', {
    payrollId: draft.id,
    version: approved.version,
    amountCents: 6000,
    paidOn: '2026-10-31',
    method: 'bank',
    idempotencyKey: key(),
  });
  const reverse = {
    id: payment.id,
    version: 1,
    occurredOn: '2026-11-01',
    reason: 'Synthetic return',
    idempotencyKey: key(),
  };
  await db()
    .update(hrPayment)
    .set({ currency: 'USD' })
    .where(eq(hrPayment.id, payment.id));
  await assert.rejects(
    () => command(f.ctx, 'payment.reverse', reverse),
    /currency/i
  );
  await db()
    .update(hrPayment)
    .set({ currency: 'SGD' })
    .where(eq(hrPayment.id, payment.id));
  await db()
    .update(hrPayroll)
    .set({ currency: 'USD' })
    .where(eq(hrPayroll.id, draft.id));
  await assert.rejects(
    () => command(f.ctx, 'payment.reverse', reverse),
    /currency/i
  );
  await db()
    .update(hrPayroll)
    .set({ currency: 'SGD' })
    .where(eq(hrPayroll.id, draft.id));
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = originalBatch;
    injected = true;
    await database
      .update(hrPayment)
      .set({ currency: 'USD' })
      .where(eq(hrPayment.id, payment.id));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(() => command(f.ctx, 'payment.reverse', reverse));
  } finally {
    database.batch = originalBatch;
  }
  assert.ok(injected);
  assert.equal((await get(hrPayment, payment.id)).status, 'posted');
  assert.equal((await get(hrPayroll, draft.id)).paidCents, 6000);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.reversesPaymentId, payment.id))
    ).length,
    0
  );
  await db()
    .update(hrPayment)
    .set({ currency: 'SGD' })
    .where(eq(hrPayment.id, payment.id));
  await command(f.ctx, 'payment.reverse', reverse);
  assert.equal((await get(hrPayroll, draft.id)).paidCents, 0);
});

test('advance reversal does not silently convert unsupported historic cash', async () => {
  const f = await fixture();
  const a = await advance(f.ctx, f.personId, 10000);
  const [payment] = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.advanceId, a.id));
  const reverse = {
    id: payment.id,
    version: payment.version,
    occurredOn: '2026-10-03',
    reason: 'Synthetic review',
    idempotencyKey: key(),
  };
  await db()
    .update(hrPayment)
    .set({ currency: 'USD' })
    .where(eq(hrPayment.id, payment.id));
  await assert.rejects(
    () => command(f.ctx, 'payment.reverse', reverse),
    /currency/i
  );
  await db()
    .update(hrPayment)
    .set({ currency: 'SGD' })
    .where(eq(hrPayment.id, payment.id));
  await db()
    .update(hrAdvance)
    .set({ currency: 'USD' })
    .where(eq(hrAdvance.id, a.id));
  await assert.rejects(
    () => command(f.ctx, 'payment.reverse', reverse),
    /currency/i
  );
  assert.equal((await get(hrPayment, payment.id)).status, 'posted');
  assert.equal((await get(hrAdvance, a.id)).status, 'disbursed');
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.reversesPaymentId, payment.id))
    ).length,
    0
  );
});

test('payment reversal rejects wrong beneficiary, parent kind and original pointer, including a concurrent parent change', async () => {
  const f = await fixture();
  const draft = await payroll(f.ctx, f.personId, 10000);
  await command(await checkerFor(f.ctx), 'payroll.approve', {
    id: draft.id,
    version: draft.version,
    ruleReviewNote: 'Synthetic review',
  });
  const approved = await get(hrPayroll, draft.id);
  const payment = await command(f.ctx, 'payment.create', {
    payrollId: draft.id,
    version: approved.version,
    amountCents: 6000,
    paidOn: '2026-10-31',
    method: 'bank',
    idempotencyKey: key(),
  });
  const reverse = {
    id: payment.id,
    version: 1,
    occurredOn: '2026-11-01',
    reason: 'Synthetic return',
    idempotencyKey: key(),
  };
  await db()
    .update(hrPayment)
    .set({ personId: f.otherPersonId })
    .where(eq(hrPayment.id, payment.id));
  await assert.rejects(
    () => command(f.ctx, 'payment.reverse', reverse),
    /inconsistent/i
  );
  await db()
    .update(hrPayment)
    .set({ personId: f.personId, kind: 'advance_refund' })
    .where(eq(hrPayment.id, payment.id));
  await assert.rejects(
    () => command(f.ctx, 'payment.reverse', reverse),
    /inconsistent/i
  );
  await db()
    .update(hrPayment)
    .set({ kind: 'payroll_payment', reversesPaymentId: 'synthetic-original' })
    .where(eq(hrPayment.id, payment.id));
  await assert.rejects(
    () => command(f.ctx, 'payment.reverse', reverse),
    /inconsistent/i
  );
  await db()
    .update(hrPayment)
    .set({ reversesPaymentId: null })
    .where(eq(hrPayment.id, payment.id));
  const database = db(),
    originalBatch = database.batch;
  let injected = false;
  database.batch = async function (...args: any[]) {
    database.batch = originalBatch;
    injected = true;
    await database
      .update(hrPayroll)
      .set({ personId: f.otherPersonId })
      .where(eq(hrPayroll.id, draft.id));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(() => command(f.ctx, 'payment.reverse', reverse));
  } finally {
    database.batch = originalBatch;
  }
  assert.ok(injected);
  assert.equal((await get(hrPayment, payment.id)).status, 'posted');
  assert.equal((await get(hrPayroll, draft.id)).paidCents, 6000);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.reversesPaymentId, payment.id))
    ).length,
    0
  );
  await db()
    .update(hrPayroll)
    .set({ personId: f.personId })
    .where(eq(hrPayroll.id, draft.id));
  await command(f.ctx, 'payment.reverse', reverse);
  assert.equal((await get(hrPayroll, draft.id)).paidCents, 0);
});

test('payment reversal cannot modify a deleted or transferred original after its read', async () => {
  for (const mutation of ['delete', 'transfer'] as const) {
    const f = await fixture();
    const other = await fixture();
    const draft = await payroll(f.ctx, f.personId, 10000);
    await command(await checkerFor(f.ctx), 'payroll.approve', {
      id: draft.id,
      version: draft.version,
      ruleReviewNote: 'Synthetic review',
    });
    const approved = await get(hrPayroll, draft.id);
    const payment = await command(f.ctx, 'payment.create', {
      payrollId: draft.id,
      version: approved.version,
      amountCents: 6000,
      paidOn: '2026-10-31',
      method: 'bank',
      idempotencyKey: key(),
    });
    const requestKey = key();
    const reverse = {
      id: payment.id,
      version: 1,
      occurredOn: '2026-11-01',
      reason: 'Synthetic return',
      idempotencyKey: requestKey,
    };
    const database = db(),
      originalBatch = database.batch;
    let injected = false;
    database.batch = async function (...args: any[]) {
      database.batch = originalBatch;
      injected = true;
      if (mutation === 'delete')
        await database.delete(hrPayment).where(eq(hrPayment.id, payment.id));
      else
        await database
          .update(hrPayment)
          .set({ companyId: other.ctx.companyId })
          .where(eq(hrPayment.id, payment.id));
      return originalBatch.apply(this, args);
    };
    try {
      await assert.rejects(() => command(f.ctx, 'payment.reverse', reverse));
    } finally {
      database.batch = originalBatch;
    }
    assert.ok(injected);
    assert.equal((await get(hrPayroll, draft.id)).paidCents, 6000);
    assert.equal(
      (
        await db()
          .select()
          .from(hrPayment)
          .where(eq(hrPayment.reversesPaymentId, payment.id))
      ).length,
      0
    );
    assert.equal(
      (
        await db()
          .select()
          .from(hrOperationReceipt)
          .where(
            and(
              eq(hrOperationReceipt.companyId, f.ctx.companyId),
              eq(hrOperationReceipt.requestKey, requestKey)
            )
          )
      ).length,
      0
    );
    if (mutation === 'transfer') {
      const moved = await get(hrPayment, payment.id);
      assert.equal(moved.companyId, other.ctx.companyId);
      assert.equal(moved.status, 'posted');
    } else assert.equal(await get(hrPayment, payment.id), undefined);
  }
});

test('payment reversal rechecks the original date inside the transaction', async () => {
  const f = await fixture();
  const draft = await payroll(f.ctx, f.personId, 10000);
  await command(await checkerFor(f.ctx), 'payroll.approve', {
    id: draft.id,
    version: draft.version,
    ruleReviewNote: 'Synthetic review',
  });
  const approved = await get(hrPayroll, draft.id);
  const payment = await command(f.ctx, 'payment.create', {
    payrollId: draft.id,
    version: approved.version,
    amountCents: 6000,
    paidOn: '2026-10-31',
    method: 'bank',
    idempotencyKey: key(),
  });
  const database = db();
  const originalBatch = database.batch;
  let intercepted = false;
  const reverse = {
    id: payment.id,
    version: 1,
    occurredOn: '2026-11-01',
    reason: 'Synthetic return',
    idempotencyKey: key(),
  };
  database.batch = async function (...args: any[]) {
    database.batch = originalBatch;
    intercepted = true;
    // Simulate a concurrent legacy import that changes the stored date
    // without changing the version between the read and atomic write.
    await database
      .update(hrPayment)
      .set({ paidOn: '2026-11-02' })
      .where(eq(hrPayment.id, payment.id));
    return originalBatch.apply(this, args);
  };
  try {
    await assert.rejects(() => command(f.ctx, 'payment.reverse', reverse));
  } finally {
    database.batch = originalBatch;
  }
  assert.ok(intercepted);
  assert.equal((await get(hrPayment, payment.id)).status, 'posted');
  assert.equal((await get(hrPayment, payment.id)).paidOn, '2026-11-02');
  assert.equal((await get(hrPayroll, draft.id)).paidCents, 6000);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.reversesPaymentId, payment.id))
    ).length,
    0
  );
  await db()
    .update(hrPayment)
    .set({ paidOn: '2026-10-31' })
    .where(eq(hrPayment.id, payment.id));
  await command(f.ctx, 'payment.reverse', reverse);
  assert.equal((await get(hrPayroll, draft.id)).paidCents, 0);
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.reversesPaymentId, payment.id))
    ).length,
    1
  );
});

test('an advance status cannot fund allocations or refunds without posted cash', async () => {
  const f = await fixture();
  const a = await advance(f.ctx, f.personId, 60000);
  const p = await payroll(f.ctx, f.personId);
  const initial = (
    await getOperations(f.ctx, { personId: f.personId })
  ).advances.find((row: { id: string }) => row.id === a.id);
  assert.equal(initial?.cashEvidenceStatus, 'verified');
  // Simulate an imported historical disbursed record with no cash evidence.
  await db()
    .delete(hrPayment)
    .where(
      and(
        eq(hrPayment.companyId, f.ctx.companyId),
        eq(hrPayment.advanceId, a.id),
        eq(hrPayment.kind, 'advance_disbursement')
      )
    );
  const missing = (
    await getOperations(f.ctx, { personId: f.personId })
  ).advances.find((row: { id: string }) => row.id === a.id);
  assert.equal(missing?.cashEvidenceStatus, 'review_required');
  assert.equal(missing?.availableCents, null);
  assert.equal(missing?.remainingCents, null);
  assert.equal(missing?.outstandingCents, null);
  await assert.rejects(
    allocate(f.ctx, p.id, a.id, 10000),
    /payment records do not match/i
  );
  await assert.rejects(
    command(f.ctx, 'advance.refund', {
      id: a.id,
      version: a.version,
      amountCents: 10000,
      occurredOn: '2026-10-03',
      method: 'cash',
      reason: 'Synthetic repayment',
      idempotencyKey: key(),
    }),
    /payment records do not match/i
  );
  const unchanged = await get(hrAdvance, a.id);
  assert.equal(unchanged.allocatedCents, 0);
  assert.equal(unchanged.refundedCents, 0);
  assert.equal((await get(hrPayroll, p.id)).allocatedCents, 0);
});

test('concurrent allocation and advance-disbursement reversal cannot both succeed', async () => {
  const f = await fixture();
  const a = await advance(f.ctx, f.personId, 60000);
  const p = await payroll(f.ctx, f.personId);
  const [paid] = await db()
    .select()
    .from(hrPayment)
    .where(
      and(
        eq(hrPayment.companyId, f.ctx.companyId),
        eq(hrPayment.advanceId, a.id),
        eq(hrPayment.kind, 'advance_disbursement'),
        eq(hrPayment.status, 'posted')
      )
    );
  assert.ok(paid);
  const outcomes = await Promise.allSettled([
    command(f.ctx, 'payroll.allocate', {
      payrollId: p.id,
      advanceId: a.id,
      amountCents: 10000,
      version: p.version,
      advanceVersion: a.version,
      idempotencyKey: key(),
    }),
    command(f.ctx, 'payment.reverse', {
      id: paid.id,
      version: paid.version,
      occurredOn: '2026-10-04',
      reason: 'Synthetic reversal',
      idempotencyKey: key(),
    }),
  ]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  const final = await get(hrAdvance, a.id);
  const payment = await get(hrPayment, paid.id);
  assert.ok(
    (final.allocatedCents === 10000 && payment.status === 'posted') ||
      (final.allocatedCents === 0 && payment.status === 'reversed')
  );
});

test('mismatched cash amount or beneficiary cannot fund an advance', async () => {
  const f = await fixture();
  const a = await advance(f.ctx, f.personId, 60000);
  const p = await payroll(f.ctx, f.personId);
  const [paid] = await db()
    .select()
    .from(hrPayment)
    .where(
      and(
        eq(hrPayment.companyId, f.ctx.companyId),
        eq(hrPayment.advanceId, a.id),
        eq(hrPayment.kind, 'advance_disbursement'),
        eq(hrPayment.status, 'posted')
      )
    );
  await db()
    .update(hrPayment)
    .set({ amountCents: 59999 })
    .where(eq(hrPayment.id, paid.id));
  await assert.rejects(
    allocate(f.ctx, p.id, a.id, 10000),
    /payment records do not match/i
  );
  await db()
    .update(hrPayment)
    .set({ amountCents: 60000, personId: f.otherPersonId })
    .where(eq(hrPayment.id, paid.id));
  const mismatched = (
    await getOperations(f.ctx, { personId: f.personId })
  ).advances.find((row: { id: string }) => row.id === a.id);
  assert.equal(mismatched?.cashEvidenceStatus, 'review_required');
  await assert.rejects(
    allocate(f.ctx, p.id, a.id, 10000),
    /payment records do not match/i
  );
  await db()
    .update(hrPayment)
    .set({ personId: f.personId, paidOn: '2026-10-10' })
    .where(eq(hrPayment.id, paid.id));
  await assert.rejects(
    command(f.ctx, 'advance.refund', {
      id: a.id,
      version: a.version,
      amountCents: 10000,
      occurredOn: '2026-10-03',
      method: 'cash',
      reason: 'Synthetic repayment',
      idempotencyKey: key(),
    }),
    /payment records do not match/i
  );
});

test('historical advance cash dates must match the full disbursement record', async () => {
  const f = await fixture();
  const a = await advance(f.ctx, f.personId, 60000);
  const p = await payroll(f.ctx, f.personId);
  const [paid] = await db()
    .select()
    .from(hrPayment)
    .where(
      and(
        eq(hrPayment.companyId, f.ctx.companyId),
        eq(hrPayment.advanceId, a.id),
        eq(hrPayment.kind, 'advance_disbursement'),
        eq(hrPayment.status, 'posted')
      )
    );
  assert.ok(paid);
  for (const scenario of [
    {
      label: 'payment before advance date',
      occurredOn: '2026-10-01',
      disbursedOn: '2026-10-02',
      paidOn: '2026-09-01',
    },
    {
      label: 'payment date differs from disbursement',
      occurredOn: '2026-10-01',
      disbursedOn: '2026-10-02',
      paidOn: '2026-10-03',
    },
    {
      label: 'missing disbursement date',
      occurredOn: '2026-10-01',
      disbursedOn: null,
      paidOn: '2026-10-02',
    },
    {
      label: 'invalid disbursement date',
      occurredOn: '2026-10-01',
      disbursedOn: '2026-02-30',
      paidOn: '2026-02-30',
    },
    {
      label: 'disbursement before advance date',
      occurredOn: '2026-10-01',
      disbursedOn: '2026-09-30',
      paidOn: '2026-09-30',
    },
  ]) {
    await db()
      .update(hrAdvance)
      .set({
        occurredOn: scenario.occurredOn,
        disbursedOn: scenario.disbursedOn,
      })
      .where(eq(hrAdvance.id, a.id));
    await db()
      .update(hrPayment)
      .set({ paidOn: scenario.paidOn })
      .where(eq(hrPayment.id, paid.id));
    await assert.rejects(
      allocate(f.ctx, p.id, a.id, 10000),
      /payment records do not match/i,
      scenario.label
    );
    await assert.rejects(
      command(f.ctx, 'advance.refund', {
        id: a.id,
        version: a.version,
        amountCents: 10000,
        occurredOn: '2026-10-04',
        method: 'cash',
        reason: 'Synthetic repayment',
        idempotencyKey: key(),
      }),
      /payment records do not match|disbursement date is missing/i,
      scenario.label
    );
  }
  assert.equal((await get(hrAdvance, a.id)).allocatedCents, 0);
  assert.equal((await get(hrAdvance, a.id)).refundedCents, 0);
  assert.equal((await get(hrPayroll, p.id)).allocatedCents, 0);
});

test('many advances across many payrolls retain reversals and actual partial payments', async () => {
  const { ctx, personId } = await fixture();
  const a = await advance(ctx, personId, 60000),
    b = await advance(ctx, personId, 10000);
  const p = await payroll(ctx, personId),
    p2 = await payroll(ctx, personId, 100000, '2026-11');
  await allocate(ctx, p.id, a.id, 20000);
  await allocate(ctx, p.id, b.id, 5000);
  await allocate(ctx, p2.id, a.id, 15000);
  const pBefore = await get(hrPayroll, p.id);
  await assert.rejects(
    command(ctx, 'payment.create', {
      payrollId: p.id,
      version: pBefore.version,
      amountCents: 1,
      paidOn: '2026-10-31',
      method: 'cash',
      idempotencyKey: key(),
    })
  );
  await command(await checkerFor(ctx), 'payroll.approve', {
    id: p.id,
    version: pBefore.version,
    ruleReviewNote: 'Reviewed all monthly deductions and supporting consent',
  });
  const approved = await get(hrPayroll, p.id);
  const pay1 = await command(ctx, 'payment.create', {
    payrollId: p.id,
    version: approved.version,
    amountCents: 30000,
    paidOn: '2026-10-31',
    method: 'bank',
    reference: 'SALARY-1',
    idempotencyKey: key(),
  });
  const afterFirst = await get(hrPayroll, p.id);
  await command(ctx, 'payment.create', {
    payrollId: p.id,
    version: afterFirst.version,
    amountCents: 45000,
    paidOn: '2026-11-01',
    method: 'bank',
    reference: 'SALARY-2',
    idempotencyKey: key(),
  });
  const paid = await get(hrPayroll, p.id);
  assert.equal(paid.paidCents, 75000);
  await assert.rejects(
    command(ctx, 'payment.create', {
      payrollId: p.id,
      version: paid.version,
      amountCents: 1,
      paidOn: '2026-11-01',
      method: 'cash',
      idempotencyKey: key(),
    })
  );
  await assert.rejects(
    command(ctx, 'payroll.void', {
      id: p.id,
      version: paid.version,
      reason: 'Must reverse payments first',
    })
  );
  await command(ctx, 'payment.reverse', {
    id: pay1.id,
    version: 1,
    occurredOn: '2026-11-02',
    reason: 'Returned transfer',
    idempotencyKey: key(),
  });
  assert.equal((await get(hrPayroll, p.id)).paidCents, 45000);
  assert.equal((await get(hrPayment, pay1.id)).status, 'reversed');
  assert.equal((await get(hrAdvance, a.id)).allocatedCents, 35000);
  const workspace = await getOperations(ctx);
  assert.equal(
    workspace.payrolls.find((x: any) => x.id === p.id).unpaidCents,
    30000
  );
  assert.equal(
    workspace.advances.find((x: any) => x.id === a.id).remainingCents,
    25000
  );
  assert.equal(
    workspace.advances.find((x: any) => x.id === a.id).outstandingCents,
    40000
  );
  assert.equal(
    workspace.advances.find((x: any) => x.id === a.id).reservedCents,
    15000
  );
  assert.equal(
    workspace.advances.find((x: any) => x.id === a.id).settledCents,
    20000
  );
  assert.equal(
    workspace.allocations.filter(
      (x: any) => x.payrollId === p.id && x.status === 'settled'
    ).length,
    2
  );
  const timeline = await db()
    .select()
    .from(hrTimeline)
    .where(eq(hrTimeline.personId, personId));
  assert(
    timeline.some(
      (e: any) =>
        e.eventType === 'payment.create' && e.occurredOn === '2026-11-01'
    )
  );
  assert(timeline.every((e: any) => e.sensitivity === 'finance' && e.sourceId));
});

test('concurrent allocation, payment retries and reversals cannot overspend', async () => {
  const { ctx, personId } = await fixture();
  const a = await advance(ctx, personId, 5000),
    p = await payroll(ctx, personId, 10000),
    p2 = await payroll(ctx, personId, 10000, '2026-09');
  const attempts = await Promise.allSettled(
    [p, p2].map((pay) =>
      command(ctx, 'payroll.allocate', {
        payrollId: pay.id,
        advanceId: a.id,
        amountCents: 4000,
        version: pay.version,
        advanceVersion: a.version,
        idempotencyKey: key(),
      })
    )
  );
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await get(hrAdvance, a.id)).allocatedCents, 4000);
  const allocationRows = await db()
    .select()
    .from(hrAllocation)
    .where(eq(hrAllocation.advanceId, a.id));
  assert.equal(allocationRows.length, 1);
  const target = await get(hrPayroll, allocationRows[0].payrollId);
  await command(await checkerFor(ctx), 'payroll.approve', {
    id: target.id,
    version: target.version,
    ruleReviewNote: 'Manual review complete',
  });
  const approved = await get(hrPayroll, target.id);
  const request = {
    payrollId: target.id,
    version: approved.version,
    amountCents: 6000,
    paidOn: '2026-10-31',
    method: 'bank',
    idempotencyKey: key(),
  };
  const results = await Promise.all([
    command(ctx, 'payment.create', request),
    command(ctx, 'payment.create', request),
  ]);
  assert.equal(results[0].id, results[1].id);
  assert.equal((await get(hrPayroll, target.id)).paidCents, 6000);
  const paymentAudit = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, ctx.companyId),
        eq(hrAuditLog.action, 'payment.create')
      )
    );
  assert.equal(paymentAudit.length, 1);
  assert.equal(paymentAudit[0].personId, personId);
  assert.equal(paymentAudit[0].actorUserId, ctx.userId);
  assert.equal(JSON.parse(paymentAudit[0].beforeJson).payrolls[0].paidCents, 0);
  assert.equal(
    JSON.parse(paymentAudit[0].afterJson).payrolls[0].paidCents,
    6000
  );
  assert.equal(JSON.parse(paymentAudit[0].beforeJson).payments.length, 0);
  assert.equal(JSON.parse(paymentAudit[0].afterJson).payments.length, 1);
  await assert.rejects(
    command(ctx, 'payment.create', { ...request, amountCents: 1 }),
    /Idempotency key/
  );
  const reverse = {
    id: results[0].id,
    version: 1,
    occurredOn: '2026-11-01',
    reason: 'Cash returned',
    idempotencyKey: key(),
  };
  const reversals = await Promise.all([
    command(ctx, 'payment.reverse', reverse),
    command(ctx, 'payment.reverse', reverse),
  ]);
  assert.equal(reversals[0].id, reversals[1].id);
  assert.equal((await get(hrPayroll, target.id)).paidCents, 0);
  const reversalAudit = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.companyId, ctx.companyId),
        eq(hrAuditLog.action, 'payment.reverse')
      )
    );
  assert.equal(reversalAudit.length, 1);
  assert.equal(reversalAudit[0].reason, 'Cash returned');
  assert.equal(
    JSON.parse(reversalAudit[0].beforeJson).payrolls[0].paidCents,
    6000
  );
  assert.equal(JSON.parse(reversalAudit[0].afterJson).payrolls[0].paidCents, 0);
});

test('competing payments with different request keys cannot overpay a settlement', async () => {
  const { ctx, personId } = await fixture();
  const p = await payroll(ctx, personId, 10000);
  await command(await checkerFor(ctx), 'payroll.approve', {
    id: p.id,
    version: 1,
    ruleReviewNote: 'Reviewed manually',
  });
  const results = await Promise.allSettled(
    [1, 2].map(() =>
      command(ctx, 'payment.create', {
        payrollId: p.id,
        version: 2,
        amountCents: 7000,
        paidOn: '2026-10-31',
        method: 'cash',
        idempotencyKey: key(),
      })
    )
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await get(hrPayroll, p.id)).paidCents, 7000);
  assert.equal(
    (await db().select().from(hrPayment).where(eq(hrPayment.payrollId, p.id)))
      .length,
    1
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrTimeline)
        .where(
          and(
            eq(hrTimeline.personId, personId),
            eq(hrTimeline.eventType, 'payment.create')
          )
        )
    ).length,
    1
  );
});

test('advance drafts can be corrected and disbursement reversal blocks settled money', async () => {
  const { ctx, personId } = await fixture();
  const result = await command(ctx, 'advance.create', {
    personId,
    amountCents: 10000,
    occurredOn: '2026-10-01',
    reason: 'Draft',
    idempotencyKey: key(),
  });
  await command(ctx, 'advance.save', {
    id: result.id,
    version: 1,
    amountCents: 12000,
    reason: 'Corrected request',
  });
  await command(await checkerFor(ctx), 'advance.approve', {
    id: result.id,
    version: 2,
    reason: 'Independent review',
    idempotencyKey: key(),
  });
  const paid = await command(ctx, 'advance.disburse', {
    id: result.id,
    version: 3,
    occurredOn: '2026-10-02',
    method: 'bank',
    idempotencyKey: key(),
  });
  const p = await payroll(ctx, personId);
  const allocation = await allocate(ctx, p.id, result.id, 500);
  await assert.rejects(
    command(ctx, 'payment.reverse', {
      id: paid.id,
      version: 1,
      occurredOn: '2026-10-03',
      reason: 'Incorrect bank transfer entry',
      idempotencyKey: key(),
    })
  );
  await command(ctx, 'payroll.unallocate', {
    id: allocation.id,
    version: 1,
    reason: 'Release allocation',
  });
  await command(ctx, 'payment.reverse', {
    id: paid.id,
    version: 1,
    occurredOn: '2026-10-03',
    reason: 'Incorrect bank transfer entry',
    idempotencyKey: key(),
  });
  const draft = await get(hrAdvance, result.id);
  assert.equal(draft.status, 'approved');
  assert.equal(draft.disbursedOn, null);
  await command(ctx, 'advance.void', {
    id: draft.id,
    version: draft.version,
    reason: 'Cancelled request',
  });
  assert.equal((await get(hrAdvance, result.id)).status, 'void');
  assert.equal((await get(hrPayment, paid.id)).status, 'reversed');
});

test('refund, release and void restore balances without deleting history', async () => {
  const { ctx, personId } = await fixture();
  const a = await advance(ctx, personId, 60000),
    p = await payroll(ctx, personId);
  const allocation = await allocate(ctx, p.id, a.id, 50000);
  const allocated = await get(hrAdvance, a.id);
  await assert.rejects(
    command(ctx, 'advance.refund', {
      id: a.id,
      version: allocated.version,
      amountCents: 10001,
      occurredOn: '2026-10-03',
      method: 'cash',
      reason: 'Return',
      idempotencyKey: key(),
    })
  );
  const refund = await command(ctx, 'advance.refund', {
    id: a.id,
    version: allocated.version,
    amountCents: 10000,
    occurredOn: '2026-10-03',
    method: 'cash',
    reason: 'Unused money returned',
    idempotencyKey: key(),
  });
  await command(ctx, 'payroll.unallocate', {
    id: allocation.id,
    version: 1,
    reason: 'Move to next month',
  });
  assert.equal((await get(hrAdvance, a.id)).allocatedCents, 0);
  assert.equal((await get(hrAllocation, allocation.id)).status, 'reversed');
  await command(ctx, 'payment.reverse', {
    id: refund.id,
    version: 1,
    occurredOn: '2026-10-04',
    reason: 'Refund was entered in error',
    idempotencyKey: key(),
  });
  assert.equal((await get(hrAdvance, a.id)).refundedCents, 0);
  await allocate(ctx, p.id, a.id, 20000);
  const draft = await get(hrPayroll, p.id);
  await command(await checkerFor(ctx), 'payroll.approve', {
    id: p.id,
    version: draft.version,
    ruleReviewNote: 'Checked deductions',
  });
  const approved = await get(hrPayroll, p.id);
  await command(ctx, 'payroll.void', {
    id: p.id,
    version: approved.version,
    reason: 'Superseded payroll',
  });
  assert.equal((await get(hrAdvance, a.id)).allocatedCents, 0);
  assert.equal((await get(hrPayroll, p.id)).status, 'void');
  const voidedPayroll = (await getOperations(ctx)).payrolls.find(
    (value: any) => value.id === p.id
  );
  assert.equal(voidedPayroll.netCents, 80000);
  assert.equal(voidedPayroll.unpaidCents, 0);
  assert.equal(voidedPayroll.historicalAllocatedCents, 20000);
  assert.equal(
    (
      await db()
        .select()
        .from(hrAllocation)
        .where(eq(hrAllocation.payrollId, p.id))
    ).length,
    2
  );
});

test('refunds and reversals cannot precede the cash movement they correct', async () => {
  const { ctx, personId } = await fixture();
  const a = await advance(ctx, personId, 10000);
  const request = {
    id: a.id,
    version: a.version,
    amountCents: 1000,
    occurredOn: '2026-10-01',
    method: 'cash',
    reason: 'Returned',
    idempotencyKey: key(),
  };
  await assert.rejects(
    command(ctx, 'advance.refund', request),
    /Refund date cannot be before/
  );
  assert.equal((await get(hrAdvance, a.id)).refundedCents, 0);
  const corrected = { ...request, occurredOn: '2026-10-03' };
  const refund = await command(ctx, 'advance.refund', corrected);
  const reverse = {
    id: refund.id,
    version: 1,
    occurredOn: '2026-10-02',
    reason: 'Incorrect entry',
    idempotencyKey: key(),
  };
  await assert.rejects(
    command(ctx, 'payment.reverse', reverse),
    /Reversal date cannot be before/
  );
  assert.equal((await get(hrPayment, refund.id)).status, 'posted');
  assert.equal((await get(hrAdvance, a.id)).refundedCents, 1000);
  await command(ctx, 'payment.reverse', {
    ...reverse,
    occurredOn: '2026-10-03',
  });
  assert.equal((await get(hrAdvance, a.id)).refundedCents, 0);
  assert.deepEqual(await command(ctx, 'advance.refund', corrected), refund);
  // Historical incomplete data must not be silently assigned a date.
  await db()
    .update(hrAdvance)
    .set({ disbursedOn: null })
    .where(eq(hrAdvance.id, a.id));
  const current = await get(hrAdvance, a.id);
  await assert.rejects(
    command(ctx, 'advance.refund', {
      ...corrected,
      version: current.version,
      idempotencyKey: key(),
    }),
    /disbursement date is missing/
  );
  assert.equal((await get(hrAdvance, a.id)).refundedCents, 0);
});

test('concurrent refund and disbursement reversal cannot both change the same advance', async () => {
  const { ctx, personId } = await fixture();
  const created = await command(ctx, 'advance.create', {
    personId,
    amountCents: 10000,
    occurredOn: '2026-10-01',
    reason: 'Travel',
    idempotencyKey: key(),
  });
  await command(await checkerFor(ctx), 'advance.approve', {
    id: created.id,
    version: 1,
    reason: 'Independent review',
    idempotencyKey: key(),
  });
  const paid = await command(ctx, 'advance.disburse', {
    id: created.id,
    version: 2,
    occurredOn: '2026-10-02',
    method: 'cash',
    idempotencyKey: key(),
  });
  const results = await Promise.allSettled([
    command(ctx, 'advance.refund', {
      id: created.id,
      version: 3,
      occurredOn: '2026-10-03',
      amountCents: 1000,
      reason: 'Returned',
      method: 'cash',
      idempotencyKey: key(),
    }),
    command(ctx, 'payment.reverse', {
      id: paid.id,
      version: 1,
      occurredOn: '2026-10-03',
      reason: 'Incorrect payment',
      idempotencyKey: key(),
    }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const current = await get(hrAdvance, created.id);
  const payment = await get(hrPayment, paid.id);
  assert.ok(
    (current.status === 'approved' &&
      current.refundedCents === 0 &&
      payment.status === 'reversed') ||
      (current.status === 'disbursed' &&
        current.refundedCents === 1000 &&
        payment.status === 'posted')
  );
});

test('company, person, role and revoked membership boundaries are enforced', async () => {
  const a = await fixture(),
    b = await fixture();
  const advanceA = await advance(a.ctx, a.personId, 1000),
    payrollOther = await payroll(a.ctx, a.otherPersonId);
  await assert.rejects(
    allocate(a.ctx, payrollOther.id, advanceA.id, 100),
    /same person/
  );
  await assert.rejects(
    command(b.ctx, 'advance.disburse', {
      id: advanceA.id,
      version: 1,
      occurredOn: '2026-10-01',
      method: 'cash',
      idempotencyKey: key(),
    }),
    /company/
  );
  await assert.rejects(
    command(a.foreman, 'advance.create', {
      personId: a.personId,
      amountCents: 1000,
      occurredOn: '2026-10-01',
      reason: 'No permission',
      idempotencyKey: key(),
    }),
    /Permission denied/
  );
  const hidden = await getOperations(a.foreman);
  assert.deepEqual(
    [hidden.advances, hidden.payrolls, hidden.allocations, hidden.payments],
    [[], [], [], []]
  );
  const financeId = id('finance');
  await db()
    .insert(hrMembership)
    .values({
      id: id('membership'),
      companyId: a.ctx.companyId,
      userId: financeId,
      role: 'finance',
      ...now(),
    });
  const finance = await getContext(financeId, a.ctx.companyId);
  assert.equal((await getOperations(finance)).payrolls.length, 1);
  assert(
    JSON.parse((await getOperations(finance)).payrolls[0].linesJson).length > 0
  );
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, a.ctx.membershipId));
  await assert.rejects(
    command(a.ctx, 'advance.create', {
      personId: a.personId,
      amountCents: 1000,
      occurredOn: '2026-10-01',
      reason: 'Stale context',
      idempotencyKey: key(),
    }),
    /Membership changed/
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrAdvance)
        .where(eq(hrAdvance.companyId, a.ctx.companyId))
    ).length,
    1
  );
});

test('foreman date/site scope, audit history, HR review and daily cap are enforced', async () => {
  const f = await fixture();
  const data = {
    personId: f.personId,
    siteId: f.siteId,
    date: '2026-10-10',
    normalMinutes: 480,
    otMinutes: 120,
    remark: 'Normal shift',
  };
  await assert.rejects(command(f.otherForeman, 'time.save', data));
  await assert.rejects(
    command(f.foreman, 'time.save', { ...data, date: '2026-11-01' })
  );
  await assert.rejects(
    command(f.foreman, 'time.save', { ...data, normalMinutes: 0.5 })
  );
  const result = await command(f.foreman, 'time.save', data);
  await assert.rejects(command(f.foreman, 'time.save', data));
  await command(f.foreman, 'time.submit', { id: result.id, version: 1 });
  await assert.rejects(
    command(f.foreman, 'time.approve', { id: result.id, version: 2 }),
    /Permission denied/
  );
  await command(f.ctx, 'time.reject', {
    id: result.id,
    version: 2,
    reason: 'Check overtime',
  });
  await command(f.foreman, 'time.save', {
    ...data,
    id: result.id,
    version: 3,
    otMinutes: 60,
    changeReason: 'Supervisor confirmed only one hour overtime',
  });
  await command(f.foreman, 'time.submit', { id: result.id, version: 4 });
  await command(f.ctx, 'time.approve', { id: result.id, version: 5 });
  await assert.rejects(
    command(f.foreman, 'time.save', { ...data, id: result.id, version: 6 })
  );
  await assert.rejects(
    command(f.foreman, 'time.save', {
      ...data,
      siteId: f.otherSiteId,
      normalMinutes: 1000,
      otMinutes: 0,
    }),
    /Combined work time/
  );
  assert.equal((await get(hrTimesheet, result.id)).status, 'approved');
  const scoped = await getOperations(f.otherForeman);
  assert.equal(scoped.timesheets.length, 0);
  const events = await db()
    .select()
    .from(hrTimeline)
    .where(
      and(eq(hrTimeline.personId, f.personId), eq(hrTimeline.category, 'time'))
    );
  assert.equal(events.length, 6);
  assert(
    events.some(
      (e: any) =>
        e.eventType === 'time.save' &&
        JSON.parse(e.detailsJson).before?.otMinutes === 120
    )
  );
  const edits = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(
        eq(hrAuditLog.entityId, result.id),
        eq(hrAuditLog.action, 'time.save')
      )
    );
  assert.equal(edits.length, 2);
  const edit = edits.find(
    (e: any) => e.reason === 'Supervisor confirmed only one hour overtime'
  );
  assert(edit);
  assert.equal(JSON.parse(edit.beforeJson).timesheets[0].otMinutes, 120);
  assert.equal(JSON.parse(edit.afterJson).timesheets[0].otMinutes, 60);
});

test('concurrent cross-site time entries cannot exceed one day', async () => {
  const f = await fixture();
  const results = await Promise.allSettled(
    [f.siteId, f.otherSiteId].map((siteId) =>
      command(f.foreman, 'time.save', {
        personId: f.personId,
        siteId,
        date: '2026-10-12',
        normalMinutes: 800,
        otMinutes: 0,
      })
    )
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await getOperations(f.foreman)).timesheets.length, 1);
});

test('one worker can move between sites and return the same day; overlapping slots are rejected', async () => {
  const f = await fixture();
  const data = {
    personId: f.personId,
    siteId: f.siteId,
    date: '2026-10-14',
    normalMinutes: 240,
    otMinutes: 0,
    startTime: '08:00',
    endTime: '12:00',
    breakMinutes: 0,
  };
  const morning = await command(f.foreman, 'time.save', data);
  await command(f.foreman, 'time.save', {
    ...data,
    siteId: f.otherSiteId,
    startTime: '13:00',
    endTime: '17:30',
    breakMinutes: 30,
  });
  await command(f.foreman, 'time.save', {
    ...data,
    startTime: '18:00',
    endTime: '20:00',
    normalMinutes: 0,
    otMinutes: 120,
  });
  await assert.rejects(
    command(f.foreman, 'time.save', {
      ...data,
      siteId: f.otherSiteId,
      startTime: '11:00',
      endTime: '15:00',
    }),
    /overlapping/
  );
  await assert.rejects(
    command(f.foreman, 'time.save', {
      ...data,
      startTime: null,
      endTime: null,
    }),
    /duplicate/
  );
  await assert.rejects(
    command(f.foreman, 'time.save', {
      ...data,
      startTime: '20:00',
      endTime: '22:00',
      normalMinutes: 240,
    }),
    /equal the time interval/
  );
  await command(f.foreman, 'time.void', {
    id: morning.id,
    version: 1,
    reason: 'Recorded against wrong project',
  });
  await command(f.foreman, 'time.save', { ...data, siteId: f.otherSiteId });
  const entries = (await getOperations(f.foreman)).timesheets;
  assert.equal(entries.filter((r: any) => r.status !== 'void').length, 3);
  assert.equal(entries.find((r: any) => r.id === morning.id)?.status, 'void');
});

test('manual mobile forms may leave both clock times empty, but cannot save a half-filled interval', async () => {
  const f = await fixture();
  const data = {
    personId: f.personId,
    siteId: f.siteId,
    date: '2026-10-15',
    startTime: '',
    endTime: '',
    normalMinutes: 480,
    otMinutes: 0,
  };
  const result = await command(f.foreman, 'time.save', data);
  const saved = await get(hrTimesheet, result.id);
  assert.equal(saved.startTime, null);
  assert.equal(saved.endTime, null);
  assert.equal(saved.source, 'manual');
  assert.equal(saved.normalMinutes, 480);
  await command(f.foreman, 'time.submit', { id: result.id, version: 1 });
  await command(f.ctx, 'time.approve', { id: result.id, version: 2 });
  assert.equal((await get(hrTimesheet, result.id)).status, 'approved');
  for (const interval of [
    { startTime: '08:00', endTime: '' },
    { startTime: '', endTime: '17:00' },
  ])
    await assert.rejects(
      command(f.foreman, 'time.save', {
        ...data,
        date: '2026-10-16',
        ...interval,
      }),
      /Fill both/
    );
  await assert.rejects(
    command(f.foreman, 'time.save', {
      ...data,
      date: '2026-10-16',
      startTime: 'bad',
    })
  );
  assert.equal((await getOperations(f.foreman)).timesheets.length, 1);
  const events = await db()
    .select()
    .from(hrTimeline)
    .where(eq(hrTimeline.personId, f.personId));
  assert.equal(
    events.length,
    3,
    'Rejected intervals must not write timeline events'
  );
});

test('concurrent overlapping slots at different sites cannot both commit', async () => {
  const f = await fixture();
  const attempts = await Promise.allSettled(
    [f.siteId, f.otherSiteId].map((siteId) =>
      command(f.foreman, 'time.save', {
        personId: f.personId,
        siteId,
        date: '2026-10-15',
        startTime: '08:00',
        endTime: '12:00',
        normalMinutes: 240,
        otMinutes: 0,
      })
    )
  );
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await getOperations(f.foreman)).timesheets.length, 1);
});

test('only reviewers can void submitted or approved time, and corrections retain audit', async () => {
  const f = await fixture();
  const time = await command(f.foreman, 'time.save', {
    personId: f.personId,
    siteId: f.siteId,
    date: '2026-10-16',
    normalMinutes: 480,
    otMinutes: 0,
  });
  await command(f.foreman, 'time.submit', { id: time.id, version: 1 });
  await assert.rejects(
    command(f.foreman, 'time.void', {
      id: time.id,
      version: 2,
      reason: 'Correction',
    }),
    /Permission denied/
  );
  await command(f.ctx, 'time.void', {
    id: time.id,
    version: 2,
    reason: 'HR confirmed duplicate report',
  });
  const logs = await db()
    .select()
    .from(hrAuditLog)
    .where(
      and(eq(hrAuditLog.entityId, time.id), eq(hrAuditLog.action, 'time.void'))
    );
  assert.equal(logs.length, 1);
  assert.equal(
    JSON.parse(logs[0].beforeJson!).timesheets[0].status,
    'submitted'
  );
  assert.equal(JSON.parse(logs[0].afterJson!).timesheets[0].status, 'void');
});

test('salary lines derive totals, edits are draft-only and approval snapshots remain immutable', async () => {
  const { ctx, personId } = await fixture();
  const lines = [
    { type: 'earning', label: 'Basic salary', amountCents: 150000 },
    { type: 'earning', label: 'Overtime', amountCents: 10000 },
    { type: 'deduction', label: 'Authorized deduction', amountCents: 2000 },
  ];
  const result = await command(ctx, 'payroll.create', {
    personId,
    period: '2026-10',
    grossCents: 1,
    otherDeductionsCents: 1,
    lines,
    idempotencyKey: key(),
  });
  const draft = await get(hrPayroll, result.id);
  assert.equal(draft.grossCents, 160000);
  assert.equal(draft.otherDeductionsCents, 2000);
  assert.deepEqual(JSON.parse(draft.linesJson), lines);
  await command(ctx, 'payroll.save', {
    id: result.id,
    version: 1,
    lines: [
      ...lines,
      { type: 'earning', label: 'Allowance', amountCents: 5000 },
    ],
  });
  await command(await checkerFor(ctx), 'payroll.approve', {
    id: result.id,
    version: 2,
    ruleReviewNote: 'Checked salary, all deductions in period and evidence',
  });
  const approved = await get(hrPayroll, result.id);
  const snapshot = JSON.parse(approved.snapshotJson);
  assert.equal(snapshot.netCents, 163000);
  assert.equal(snapshot.person.fullName, 'Fictional Worker');
  await db()
    .update(hrPerson)
    .set({ fullName: 'New profile name', version: 2 })
    .where(eq(hrPerson.id, personId));
  await db()
    .update(hrCompany)
    .set({ name: 'New company name', version: 2 })
    .where(eq(hrCompany.id, ctx.companyId));
  await assert.rejects(
    command(ctx, 'payroll.save', {
      id: result.id,
      version: approved.version,
      lines,
    })
  );
  assert.equal(
    (await get(hrPayroll, result.id)).snapshotJson,
    approved.snapshotJson
  );
});

test('advance disbursement rejects a partial amount instead of silently posting the whole advance', async () => {
  const { ctx, personId } = await fixture();
  const result = await command(ctx, 'advance.create', {
    personId,
    amountCents: 60000,
    occurredOn: '2026-10-01',
    reason: 'Test full disbursement',
    idempotencyKey: key(),
  });
  for (const amountCents of [20000, 70000]) {
    await assert.rejects(
      command(ctx, 'advance.disburse', {
        id: result.id,
        version: 1,
        amountCents,
        occurredOn: '2026-10-02',
        method: 'cash',
        idempotencyKey: key(),
      }),
      /Enter the full advance amount/
    );
  }
  assert.equal((await get(hrAdvance, result.id)).status, 'draft');
  const prior = await db()
    .select()
    .from(hrPayment)
    .where(eq(hrPayment.advanceId, result.id));
  assert.equal(prior.length, 0);
  await command(await checkerFor(ctx), 'advance.approve', {
    id: result.id,
    version: 1,
    reason: 'Independent review',
    idempotencyKey: key(),
  });
  // Approval does not enable the experimental partial-disbursement ledger.
  for (const amountCents of [20000, 70000]) {
    await assert.rejects(
      command(ctx, 'advance.disburse', {
        id: result.id,
        version: 2,
        amountCents,
        occurredOn: '2026-10-02',
        method: 'cash',
        idempotencyKey: key(),
      }),
      /Enter the full advance amount/
    );
  }
  assert.equal((await get(hrAdvance, result.id)).status, 'approved');
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.advanceId, result.id))
    ).length,
    0
  );
  const disbursed = await command(ctx, 'advance.disburse', {
    id: result.id,
    version: 2,
    amountCents: 60000,
    occurredOn: '2026-10-02',
    method: 'cash',
    idempotencyKey: key(),
  });
  assert.equal((await get(hrPayment, disbursed.id)).amountCents, 60000);
});

after(async () => {
  setAtomicModeForTests(undefined);
  try {
    await disposeD1?.();
  } finally {
    await cleanupHrTest(directory, useD1 ? undefined : db());
  }
});

test('legacy manual payroll approval is maker-checker: creator, editor, allocator and beneficiary cannot approve', async () => {
  const { ctx, personId } = await fixture();
  const checker = await checkerFor(ctx);
  const approve = (as: HrContext, p: { id: string; version: number }) =>
    command(as, 'payroll.approve', {
      id: p.id,
      version: p.version,
      ruleReviewNote: 'Independent maker-checker review',
      idempotencyKey: key(),
    });
  const created = await payroll(ctx, personId, 100000, '2026-12');
  await assert.rejects(approve(ctx, created), /creator and beneficiary/);
  const listed = await getOperations(checker, { finance: true });
  assert.equal(
    listed.payrolls.find((p: { id: string }) => p.id === created.id)
      ?.canApprove,
    true
  );
  const own = await getOperations(ctx, { finance: true });
  assert.equal(
    own.payrolls.find((p: { id: string }) => p.id === created.id)?.canApprove,
    false
  );

  // A second admin who edits the lines becomes a maker too.
  const editedBy = await independentChecker(ctx);
  await command(editedBy, 'payroll.save', {
    id: created.id,
    version: created.version,
    lines: [{ type: 'earning', label: 'Edited basic', amountCents: 110000 }],
    idempotencyKey: key(),
  });
  const edited = await get(hrPayroll, created.id);
  await assert.rejects(approve(editedBy, edited), /edited this payroll/);
  assert.equal((await get(hrPayroll, created.id)).status, 'draft');

  // Reserving an advance recovery is also a maker step.
  const adv = await advance(ctx, personId, 20000);
  const allocator = await independentChecker(ctx);
  await allocate(allocator, created.id, adv.id, 10000);
  await assert.rejects(
    approve(allocator, await get(hrPayroll, created.id)),
    /reserved its advance recovery/
  );

  // The beneficiary themselves can never approve their own payroll.
  const selfUser = id('self-admin');
  await db()
    .insert(hrMembership)
    .values({
      id: id('member'),
      companyId: ctx.companyId,
      userId: selfUser,
      role: 'admin',
      personId,
      ...now(),
    });
  const self = await getContext(selfUser, ctx.companyId);
  await assert.rejects(
    approve(self, await get(hrPayroll, created.id)),
    /creator and beneficiary/
  );

  await approve(checker, await get(hrPayroll, created.id));
  const approved = await get(hrPayroll, created.id);
  assert.equal(approved.status, 'approved');
  assert.equal(approved.reviewedBy, checker.userId);
  const settled = await db()
    .select()
    .from(hrAllocation)
    .where(eq(hrAllocation.payrollId, created.id));
  assert.deepEqual(
    settled.map((a: { status: string }) => a.status),
    ['settled']
  );
});

test('advance approval is independent, frozen, idempotent and required for cash', async () => {
  const f = await fixture();
  const reviewerId = id('finance-reviewer');
  await db()
    .insert(hrMembership)
    .values({
      id: id('member'),
      companyId: f.ctx.companyId,
      userId: reviewerId,
      role: 'finance',
      ...now(),
    });
  const reviewer = await getContext(reviewerId, f.ctx.companyId);
  const a = await command(f.ctx, 'advance.create', {
    personId: f.personId,
    amountCents: 10000,
    occurredOn: '2026-10-01',
    reason: 'Travel',
    idempotencyKey: key(),
  });
  const pay = {
    id: a.id,
    version: 1,
    occurredOn: '2026-10-02',
    method: 'cash',
    idempotencyKey: key(),
  };
  await assert.rejects(command(f.ctx, 'advance.disburse', pay));
  const approval = {
    id: a.id,
    version: 1,
    reason: 'Reviewed amount',
    idempotencyKey: key(),
  };
  await assert.rejects(
    command(f.ctx, 'advance.approve', approval),
    /independent/i
  );
  const result = await command(reviewer, 'advance.approve', approval);
  assert.deepEqual(
    await command(reviewer, 'advance.approve', approval),
    result
  );
  await assert.rejects(
    command(f.ctx, 'advance.save', {
      id: a.id,
      version: 2,
      amountCents: 20000,
      reason: 'Change approved amount',
    })
  );
  const payment = await command(f.ctx, 'advance.disburse', {
    ...pay,
    version: 2,
  });
  assert.equal((await get(hrAdvance, a.id)).status, 'disbursed');
  await command(f.ctx, 'payment.reverse', {
    id: payment.id,
    version: 1,
    occurredOn: '2026-10-02',
    reason: 'Incorrect payment',
    idempotencyKey: key(),
  });
  const reversed = await get(hrAdvance, a.id);
  assert.equal(reversed.status, 'approved');
  await command(f.ctx, 'advance.disburse', {
    ...pay,
    version: reversed.version,
    idempotencyKey: key(),
  });
  assert.equal((await get(hrAdvance, a.id)).status, 'disbursed');
});

test('advance review rejects editors, recipients, unprivileged and cross-tenant users and serializes approvals', async () => {
  const f = await fixture(),
    foreign = await fixture();
  const editor = await checkerFor(f.ctx);
  const makeReviewer = async (personId?: string) => {
    const userId = id('reviewer');
    await db()
      .insert(hrMembership)
      .values({
        id: id('member'),
        companyId: f.ctx.companyId,
        userId,
        role: 'finance',
        personId: personId ?? null,
        ...now(),
      });
    return getContext(userId, f.ctx.companyId);
  };
  const recipient = await makeReviewer(f.personId),
    reviewerA = await makeReviewer(),
    reviewerB = await makeReviewer();
  const created = await command(f.ctx, 'advance.create', {
    personId: f.personId,
    amountCents: 12000,
    occurredOn: '2026-10-01',
    reason: 'Travel',
    idempotencyKey: key(),
  });
  await command(editor, 'advance.save', {
    id: created.id,
    version: 1,
    reason: 'Corrected',
    amountCents: 13000,
  });
  const eligibility = async (viewer: HrContext) =>
    (await getOperations(viewer)).advances.find(
      (a: { id: string }) => a.id === created.id
    )?.canApprove;
  assert.equal(await eligibility(f.ctx), false);
  assert.equal(await eligibility(editor), false);
  assert.equal(await eligibility(recipient), false);
  assert.equal(await eligibility(reviewerA), true);
  assert.equal(await eligibility(foreign.ctx), undefined);
  assert.equal((await getOperations(f.foreman)).advances.length, 0);
  const request = {
    id: created.id,
    version: 2,
    reason: 'Independent review',
    idempotencyKey: key(),
  };
  await assert.rejects(
    command(editor, 'advance.approve', request),
    /independent/i
  );
  await assert.rejects(
    command(recipient, 'advance.approve', request),
    /independent/i
  );
  await assert.rejects(
    command(f.foreman, 'advance.approve', request),
    /permission/i
  );
  await assert.rejects(
    command(foreign.ctx, 'advance.approve', request),
    /company/i
  );
  const outcomes = await Promise.allSettled([
    command(reviewerA, 'advance.approve', request),
    command(reviewerB, 'advance.approve', {
      ...request,
      idempotencyKey: key(),
    }),
  ]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  const saved = await get(hrAdvance, created.id);
  assert.equal(saved.status, 'approved');
  assert.equal(saved.amountCents, 13000);
  assert.equal(await eligibility(reviewerA), false);
});

test('advance approval rechecks frozen facts and revoked reviewers', async () => {
  const f = await fixture();
  const reviewer = await checkerFor(f.ctx);
  const created = await command(f.ctx, 'advance.create', {
    personId: f.personId,
    amountCents: 12000,
    occurredOn: '2026-10-01',
    reason: 'Travel',
    idempotencyKey: key(),
  });
  const review = {
    id: created.id,
    version: 1,
    reason: 'Reviewed',
    idempotencyKey: key(),
  };
  await db()
    .update(hrMembership)
    .set({ active: false })
    .where(eq(hrMembership.id, reviewer.membershipId));
  await assert.rejects(command(reviewer, 'advance.approve', review));
  await db()
    .update(hrMembership)
    .set({ active: true })
    .where(eq(hrMembership.id, reviewer.membershipId));
  const fresh = await getContext(reviewer.userId, f.ctx.companyId);
  await command(fresh, 'advance.approve', review);
  const attempt = {
    id: created.id,
    version: 2,
    occurredOn: '2026-10-02',
    method: 'cash',
    idempotencyKey: key(),
  };
  await db()
    .update(hrAdvance)
    .set({ currency: 'USD' })
    .where(eq(hrAdvance.id, created.id));
  await assert.rejects(command(f.ctx, 'advance.disburse', attempt));
  await db()
    .update(hrAdvance)
    .set({ currency: 'SGD' })
    .where(eq(hrAdvance.id, created.id));
  await command(f.ctx, 'advance.disburse', attempt);
});

test('reversing a legacy disbursement returns to draft and requires a new review', async () => {
  const f = await fixture();
  const created = await command(f.ctx, 'advance.create', {
    personId: f.personId,
    amountCents: 10000,
    occurredOn: '2026-10-01',
    reason: 'Legacy',
    idempotencyKey: key(),
  });
  await db()
    .update(hrAdvance)
    .set({ status: 'disbursed', disbursedOn: '2026-10-02', version: 2 })
    .where(eq(hrAdvance.id, created.id));
  const paymentId = id('legacy-payment');
  await db()
    .insert(hrPayment)
    .values({
      id: paymentId,
      companyId: f.ctx.companyId,
      personId: f.personId,
      advanceId: created.id,
      kind: 'advance_disbursement',
      amountCents: 10000,
      paidOn: '2026-10-02',
      method: 'cash',
      createdBy: f.ctx.userId,
      ...now(),
    });
  await command(f.ctx, 'payment.reverse', {
    id: paymentId,
    version: 1,
    occurredOn: '2026-10-03',
    reason: 'Incorrect legacy entry',
    idempotencyKey: key(),
  });
  const reversed = await get(hrAdvance, created.id);
  assert.equal(reversed.status, 'draft');
  await assert.rejects(
    command(f.ctx, 'advance.disburse', {
      id: created.id,
      version: reversed.version,
      occurredOn: '2026-10-04',
      method: 'cash',
      idempotencyKey: key(),
    })
  );
});

test('approved advance cannot be disbursed before its advance date; same day and retry work', async () => {
  const f = await fixture();
  const reviewer = await checkerFor(f.ctx);
  const created = await command(f.ctx, 'advance.create', {
    personId: f.personId,
    amountCents: 10000,
    occurredOn: '2026-10-03',
    reason: 'Travel',
    idempotencyKey: key(),
  });
  await command(reviewer, 'advance.approve', {
    id: created.id,
    version: 1,
    reason: 'Reviewed',
    idempotencyKey: key(),
  });
  const request = {
    id: created.id,
    version: 2,
    occurredOn: '2026-10-02',
    method: 'cash',
    idempotencyKey: key(),
  };
  await assert.rejects(
    command(f.ctx, 'advance.disburse', request),
    /Disbursement date cannot be before/
  );
  assert.equal((await get(hrAdvance, created.id)).status, 'approved');
  assert.equal(
    (
      await db()
        .select()
        .from(hrPayment)
        .where(eq(hrPayment.advanceId, created.id))
    ).length,
    0
  );
  const corrected = { ...request, occurredOn: '2026-10-03' };
  const paid = await command(f.ctx, 'advance.disburse', corrected);
  assert.deepEqual(await command(f.ctx, 'advance.disburse', corrected), paid);
  assert.equal((await get(hrAdvance, created.id)).disbursedOn, '2026-10-03');
});
