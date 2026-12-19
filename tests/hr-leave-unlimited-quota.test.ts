import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';

import './helpers/hr-2031-test-clock';

import { eq } from 'drizzle-orm';

const { db } = await import('./helpers/hr-roster-fixture');
const { quantityFixture } =
  await import('./helpers/hr-work-quantities-fixture');
const { hrLeaveManagedRequest, hrLeaveBalance, hrLeaveLedger } =
  await import('../src/config/db/hr-leave-management-schema');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const {
  leaveManagementCommand: config,
  preview,
  balances,
} = await import('../src/modules/hr/leave-management');
const { leaveCommand } = await import('../src/modules/hr/leave');
const { session } = await import('../src/config/db/schema');
const { getAuth } = await import('../src/core/auth');
const { GET: getLeaveHttp } =
  await import('../src/routes/api/hr/leave-management');
const key = () => randomUUID();
const definition = {
  code: 'NOQUOTA',
  name: 'Synthetic unpaid no quota',
  leaveType: 'unpaid',
  dailyMinutes: 480,
  dayStartTime: '09:00',
  workWeek: [1, 2, 3, 4, 5, 6, 7],
  entitlementMode: 'manual',
  annualGrantMinutes: 0,
  monthlyAccrualMinutes: 0,
  allowNegative: false,
  quotaMode: 'unlimited',
  allowedUnits: ['day'],
  eligibility: {
    mode: 'all',
    personIds: [],
    departmentIds: [],
    positionIds: [],
    requireEmployment: true,
    waitingDays: 0,
  },
};
async function setup() {
  const f = await quantityFixture();
  const w: any = await config(f.admin, 'workflow.save', {
    definition: {
      name: 'Synthetic workflow',
      routes: [
        {
          name: 'All',
          leaveTypes: [],
          steps: [
            {
              name: 'HR',
              mode: 'any',
              approvers: { kind: 'users', userIds: [f.ids.hr] },
            },
          ],
        },
      ],
    },
    idempotencyKey: key(),
  });
  await config(f.admin, 'workflow.publish', {
    id: w.id,
    version: 1,
    idempotencyKey: key(),
  });
  const p: any = await config(f.admin, 'policy.save', {
    definition,
    idempotencyKey: key(),
  });
  await config(f.admin, 'policy.publish', {
    id: p.id,
    version: 1,
    idempotencyKey: key(),
  });
  return { ...f, policyId: p.id };
}
const input = (policyId: string, date: string) => ({
  policyId,
  leaveType: 'unpaid',
  unit: 'day',
  startOn: date,
  endOn: date,
});

test('HTTP balances gate old clients only when unlimited policies are visible', async () => {
  const f = await setup(),
    other = await quantityFixture();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic',
    startOn: '2020-01-01',
    status: 'active',
  });
  await other.coreCommand(other.admin, 'employment.save', {
    personId: other.person.id,
    employerName: 'Synthetic',
    startOn: '2020-01-01',
    status: 'active',
  });
  const limited: any = await config(other.admin, 'policy.save', {
    definition: {
      ...definition,
      code: 'LIMITED',
      name: 'Synthetic quota',
      quotaMode: undefined,
    },
    idempotencyKey: key(),
  });
  await config(other.admin, 'policy.publish', {
    id: limited.id,
    version: 1,
    idempotencyKey: key(),
  });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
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
    const signature = createHmac('sha256', process.env.AUTH_SECRET!)
      .update(token)
      .digest('base64');
    return `${cookieName}=${encodeURIComponent(`${token}.${signature}`)}`;
  }
  const worker = await cookie(f.ids.worker!),
    admin = await cookie(f.ids.admin!),
    foreignWorker = await cookie(other.ids.worker!);
  function request(companyId: string, sessionCookie?: string, extra = '') {
    return new Request(
      `http://localhost:3000/api/hr/leave-management?companyId=${companyId}&view=balances&year=2030${extra}`,
      {
        headers: {
          ...(sessionCookie ? { cookie: sessionCookie } : {}),
          'X-HR-Locale': 'zh',
        },
      }
    );
  }
  const rowsBefore = await db()
    .select()
    .from(hrLeaveBalance)
    .where(eq(hrLeaveBalance.personId, f.person.id));
  assert.equal(
    (await getLeaveHttp({ request: request(f.company.id) })).status,
    401
  );
  const old = await getLeaveHttp({ request: request(f.company.id, worker) });
  assert.equal(old.status, 409);
  const oldBody = await old.json();
  assert.match(oldBody.message, /更新/);
  assert.ok(!JSON.stringify(oldBody).includes('availableMinutes'));
  assert.equal(
    (
      await getLeaveHttp({
        request: request(f.company.id, admin, `&personId=${f.person.id}`),
      })
    ).status,
    409
  );
  assert.equal(
    (
      await getLeaveHttp({
        request: request(
          f.company.id,
          foreignWorker,
          '&quotaSemantics=unlimited_v1'
        ),
      })
    ).status,
    403
  );
  const current = await getLeaveHttp({
    request: request(f.company.id, worker, '&quotaSemantics=unlimited_v1'),
  });
  assert.equal(current.status, 200);
  const data = (await current.json()).data;
  const row = data.items.find((x: any) => x.policyId === f.policyId);
  assert.equal(row.quotaMode, 'unlimited');
  assert.equal(row.availableMinutes, 0);
  const limitedResponse = await getLeaveHttp({
    request: request(other.company.id, foreignWorker),
  });
  assert.equal(limitedResponse.status, 200);
  assert.ok(
    (await limitedResponse.json()).data.items.some(
      (item: any) =>
        item.policyId === limited.id && item.quotaMode === undefined
    )
  );
  assert.deepEqual(
    await db()
      .select()
      .from(hrLeaveBalance)
      .where(eq(hrLeaveBalance.personId, f.person.id)),
    rowsBefore
  );
});

test('unlimited unpaid leave records usage without consuming a quota; eligibility and approval remain mandatory', async () => {
  const f = await setup(),
    first = input(f.policyId, '2030-09-10');
  const before: any = await preview(f.contexts.worker!, first);
  assert.equal(before.canSubmit, false);
  assert.ok(before.blockers.length > 0);
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic',
    startOn: '2020-01-01',
    status: 'active',
  });
  const p: any = await preview(f.contexts.worker!, first);
  assert.equal(p.canSubmit, true, JSON.stringify(p.blockers));
  assert.equal(p.quotaMode, 'unlimited');
  assert.equal(p.availableMinutes, undefined);
  const submitted: any = await leaveCommand(f.contexts.worker!, 'submit', {
    ...first,
    previewFingerprint: p.previewFingerprint,
    reason: 'synthetic',
    idempotencyKey: key(),
  });
  const [managed] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(eq(hrLeaveManagedRequest.requestId, submitted.id));
  assert.equal(
    JSON.parse(managed.snapshotJson).definition.quotaMode,
    'unlimited'
  );
  const overlap: any = await preview(f.contexts.worker!, first);
  await assert.rejects(
    () =>
      leaveCommand(f.contexts.worker!, 'submit', {
        ...first,
        previewFingerprint: overlap.previewFingerprint,
        reason: 'overlap',
        idempotencyKey: key(),
      }),
    /overlap/i
  );
  await assert.rejects(() =>
    leaveCommand(f.contexts.worker!, 'review', {
      id: submitted.id,
      version: 1,
      decision: 'approved',
      reason: 'self',
    })
  );
  await leaveCommand(f.contexts.hr!, 'review', {
    id: submitted.id,
    version: 1,
    decision: 'approved',
    reason: 'independent',
  });
  const [leave] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, submitted.id));
  assert.equal(leave.status, 'approved');
  const b: any = (
    await balances(f.contexts.worker!, { year: 2030 })
  ).items.find((x) => x.policyId === f.policyId);
  assert.equal(b.quotaMode, 'unlimited');
  assert.equal(b.availableMinutes, 0);
  assert.equal(b.usedMinutes, 480);
  assert.equal(b.reservedMinutes, 0);
  await assert.rejects(
    () =>
      config(f.admin, 'entitlement.adjust', {
        personId: f.person.id,
        policyId: f.policyId,
        year: 2030,
        version: b.version,
        minutes: 480,
        reason: 'must not alter no quota',
        idempotencyKey: key(),
      }),
    /no quota/i
  );
  const [stored] = await db()
    .select()
    .from(hrLeaveBalance)
    .where(eq(hrLeaveBalance.id, managed.balanceId!));
  assert.equal(stored.usedMinutes, 480);
  const ledger = await db()
    .select()
    .from(hrLeaveLedger)
    .where(eq(hrLeaveLedger.balanceId, managed.balanceId!));
  assert.ok(ledger.some((x: { kind: string }) => x.kind === 'use'));
  await assert.rejects(
    () =>
      config(f.admin, 'policy.save', {
        id: f.policyId,
        version: 2,
        definition: { ...definition, quotaMode: undefined },
        idempotencyKey: key(),
      }),
    /separate policy/i
  );
  const revision: any = await config(f.admin, 'policy.save', {
    id: f.policyId,
    version: 2,
    definition: { ...definition, name: 'Revised synthetic no quota' },
    idempotencyKey: key(),
  });
  await config(f.admin, 'policy.publish', {
    id: revision.id,
    version: 1,
    idempotencyKey: key(),
  });
  assert.equal(
    JSON.parse(
      (
        await db()
          .select()
          .from(hrLeaveManagedRequest)
          .where(eq(hrLeaveManagedRequest.requestId, submitted.id))
      )[0]!.snapshotJson
    ).definition.name,
    'Synthetic unpaid no quota'
  );
});

test('historical negative-allowed policy retains its semantics and cannot silently change quota model', async () => {
  const f = await setup();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic',
    startOn: '2020-01-01',
    status: 'active',
  });
  const legacy = {
    ...definition,
    code: 'LEGACY',
    name: 'Legacy unpaid',
    quotaMode: undefined,
    allowNegative: true,
  };
  const saved: any = await config(f.admin, 'policy.save', {
    definition: legacy,
    idempotencyKey: key(),
  });
  await config(f.admin, 'policy.publish', {
    id: saved.id,
    version: 1,
    idempotencyKey: key(),
  });
  const d = input(saved.id, '2030-09-11'),
    p: any = await preview(f.contexts.worker!, d);
  assert.equal(p.canSubmit, true);
  assert.equal(p.quotaMode, undefined);
  await leaveCommand(f.contexts.worker!, 'submit', {
    ...d,
    previewFingerprint: p.previewFingerprint,
    reason: 'legacy',
    idempotencyKey: key(),
  });
  const b: any = (
    await balances(f.contexts.worker!, { year: 2030 })
  ).items.find((x) => x.policyId === saved.id);
  assert.equal(b.availableMinutes, -480);
  assert.equal(b.quotaMode, undefined);
  await assert.rejects(
    () =>
      config(f.admin, 'policy.save', {
        id: saved.id,
        version: 2,
        definition: { ...definition, code: 'LEGACY' },
        idempotencyKey: key(),
      }),
    /separate policy/i
  );
  for (const bad of [
    { ...definition, leaveType: 'annual' },
    { ...definition, allowNegative: true },
    { ...definition, entitlementMode: 'annual', annualGrantMinutes: 480 },
  ])
    await assert.rejects(() =>
      config(f.admin, 'policy.save', { definition: bad, idempotencyKey: key() })
    );
});

test('concurrent independent unlimited requests never lose reserved or used minutes', async () => {
  const f = await setup();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic',
    startOn: '2020-01-01',
    status: 'active',
  });
  const a = input(f.policyId, '2030-09-12'),
    b = input(f.policyId, '2030-09-13');
  const [pa, pb]: any[] = await Promise.all([
    preview(f.contexts.worker!, a),
    preview(f.contexts.worker!, b),
  ]);
  const attempts = await Promise.allSettled([
    leaveCommand(f.contexts.worker!, 'submit', {
      ...a,
      previewFingerprint: pa.previewFingerprint,
      reason: 'first',
      idempotencyKey: key(),
    }),
    leaveCommand(f.contexts.worker!, 'submit', {
      ...b,
      previewFingerprint: pb.previewFingerprint,
      reason: 'second',
      idempotencyKey: key(),
    }),
  ]);
  const ids: string[] = [];
  for (const [i, result] of attempts.entries()) {
    if (result.status === 'fulfilled') ids.push((result.value as any).id);
    else {
      const d = i === 0 ? a : b;
      const p: any = await preview(f.contexts.worker!, d);
      const saved: any = await leaveCommand(f.contexts.worker!, 'submit', {
        ...d,
        previewFingerprint: p.previewFingerprint,
        reason: 'retry',
        idempotencyKey: key(),
      });
      ids.push(saved.id);
    }
  }
  assert.equal(new Set(ids).size, 2);
  const decisions = await Promise.allSettled(
    ids.map((id) =>
      leaveCommand(f.contexts.hr!, 'review', {
        id,
        version: 1,
        decision: 'approved',
        reason: 'independent',
      })
    )
  );
  for (const [i, result] of decisions.entries())
    if (result.status === 'rejected')
      await leaveCommand(f.contexts.hr!, 'review', {
        id: ids[i],
        version: 1,
        decision: 'approved',
        reason: 'retry independent',
      });
  const current: any = (
    await balances(f.contexts.worker!, { year: 2030 })
  ).items.find((x) => x.policyId === f.policyId);
  assert.equal(current.reservedMinutes, 0);
  assert.equal(current.usedMinutes, 960);
  assert.equal(current.quotaMode, 'unlimited');
});

test('revocation of unlimited leave releases usage without a quota refund and permits a fresh request', async () => {
  const f = await setup();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic',
    startOn: '2020-01-01',
    status: 'active',
  });
  const d = input(f.policyId, '2030-09-14'),
    p: any = await preview(f.contexts.worker!, d);
  const a: any = await leaveCommand(f.contexts.worker!, 'submit', {
    ...d,
    previewFingerprint: p.previewFingerprint,
    reason: 'unlimited',
    idempotencyKey: key(),
  });
  await leaveCommand(f.contexts.hr!, 'review', {
    id: a.id,
    version: 1,
    decision: 'approved',
    reason: 'approve',
  });
  const { leaveEntitlementCommand, getLeaveEntitlements } =
    await import('../src/modules/hr/leave-entitlements');
  const { getLeaveRequests } = await import('../src/modules/hr/leave');
  assert.equal(
    (await getLeaveRequests(f.admin, { scope: 'review', id: a.id })).items
      .length,
    0
  );
  const intake: any = await getLeaveEntitlements(f.admin, {
    view: 'revocableLeave',
    id: a.id,
  });
  assert.equal(intake.id, a.id);
  assert.equal(intake.canRequestRevocation, true);
  assert.equal(intake.quotaMode, 'unlimited');
  assert.equal('reason' in intake, false);
  assert.equal('reviewReason' in intake, false);
  await assert.rejects(
    () =>
      getLeaveEntitlements(f.contexts.other!, {
        view: 'revocableLeave',
        id: a.id,
      }),
    /not found/i
  );
  const other = await quantityFixture();
  await assert.rejects(
    () =>
      getLeaveEntitlements(other.admin, { view: 'revocableLeave', id: a.id }),
    /not found/i
  );
  const rev: any = await leaveEntitlementCommand(
    f.contexts.worker!,
    'revocation.request',
    {
      requestId: a.id,
      version: 2,
      reason: 'synthetic revoke',
      idempotencyKey: key(),
    }
  );
  const pending: any = await getLeaveEntitlements(f.admin, {
    view: 'revocation',
    id: rev.id,
  });
  assert.equal(pending.quotaMode, 'unlimited');
  assert.equal(pending.refund, null);
  const pendingList: any = await getLeaveEntitlements(f.admin, {
    view: 'revocations',
    scope: 'review',
  });
  assert.equal(pendingList.items[0].quotaMode, 'unlimited');
  await leaveEntitlementCommand(f.admin, 'revocation.review', {
    id: rev.id,
    version: 1,
    decision: 'approved',
    reason: 'independent',
    idempotencyKey: key(),
  });
  const detail: any = await getLeaveEntitlements(f.contexts.worker!, {
    view: 'revocation',
    id: rev.id,
  });
  assert.equal(detail.refund, null);
  assert.equal(detail.refundDestination, 'none');
  assert.equal(detail.expiredRefundTicks, null);
  assert.equal(detail.quotaMode, 'unlimited');
  const balance: any = (
    await balances(f.contexts.worker!, { year: 2030 })
  ).items.find((x) => x.policyId === f.policyId);
  assert.equal(balance.usedMinutes, 0);
  assert.equal(balance.quotaMode, 'unlimited');
  const again: any = await preview(f.contexts.worker!, d);
  assert.equal(again.canSubmit, true);
  const replacement: any = await leaveCommand(f.contexts.worker!, 'submit', {
    ...d,
    previewFingerprint: again.previewFingerprint,
    reason: 'reapply',
    idempotencyKey: key(),
  });
  assert.notEqual(replacement.id, a.id);
});

for (const payrollTiming of ['before request', 'after request'] as const)
  test(`unlimited leave revocation remains blocked by paid payroll ${payrollTiming}`, async () => {
    const f = await setup();
    await f.coreCommand(f.admin, 'employment.save', {
      personId: f.person.id,
      employerName: 'Synthetic',
      startOn: '2020-01-01',
      status: 'active',
    });
    const d = input(f.policyId, '2030-09-15'),
      p: any = await preview(f.contexts.worker!, d);
    const a: any = await leaveCommand(f.contexts.worker!, 'submit', {
      ...d,
      previewFingerprint: p.previewFingerprint,
      reason: 'unlimited',
      idempotencyKey: key(),
    });
    await leaveCommand(f.contexts.hr!, 'review', {
      id: a.id,
      version: 1,
      decision: 'approved',
      reason: 'approve',
    });
    const { hrPayroll, hrPayment } =
      await import('../src/config/db/hr-operations-schema');
    const { leaveEntitlementCommand } =
      await import('../src/modules/hr/leave-entitlements');
    const requestRevocation = () =>
      leaveEntitlementCommand(f.contexts.worker!, 'revocation.request', {
        requestId: a.id,
        version: 2,
        reason: 'synthetic revoke',
        idempotencyKey: key(),
      });
    const requestedBeforePayroll: any =
      payrollTiming === 'after request' ? await requestRevocation() : undefined;
    const now = Date.now(),
      payrollId = key();
    await db().insert(hrPayroll).values({
      id: payrollId,
      companyId: f.company.id,
      personId: f.person.id,
      period: '2030-09',
      grossCents: 10000,
      paidCents: 10000,
      status: 'approved',
      createdBy: f.admin.userId,
      createdAt: now,
      updatedAt: now,
    });
    await db().insert(hrPayment).values({
      id: key(),
      companyId: f.company.id,
      personId: f.person.id,
      payrollId,
      kind: 'payroll_payment',
      amountCents: 10000,
      paidOn: '2030-09-30',
      method: 'cash',
      status: 'posted',
      createdBy: f.admin.userId,
      createdAt: now,
      updatedAt: now,
    });
    const rev: any = requestedBeforePayroll ?? (await requestRevocation());
    await assert.rejects(
      () =>
        leaveEntitlementCommand(f.admin, 'revocation.review', {
          id: rev.id,
          version: 1,
          decision: 'approved',
          reason: 'do not rewrite paid payroll',
          idempotencyKey: key(),
        }),
      /Approved payroll/i
    );
    const { hrLeaveRevocation } =
      await import('../src/config/db/hr-leave-entitlement-schema');
    const pending = (
      await db()
        .select()
        .from(hrLeaveRevocation)
        .where(eq(hrLeaveRevocation.id, rev.id))
    )[0]!;
    assert.equal(pending.status, 'pending');
    assert.equal(pending.version, 1);
    assert.equal(pending.reviewedBy, null);
    assert.equal(
      (
        await db()
          .select()
          .from(hrLeaveRequest)
          .where(eq(hrLeaveRequest.id, a.id))
      )[0]!.status,
      'approved'
    );
    const balance: any = (
      await balances(f.contexts.worker!, { year: 2030 })
    ).items.find((x) => x.policyId === f.policyId);
    assert.equal(balance.usedMinutes, 480);
    assert.equal(
      (
        await db().select().from(hrPayroll).where(eq(hrPayroll.id, payrollId))
      )[0]!.paidCents,
      10000
    );
    const payments = await db()
      .select()
      .from(hrPayment)
      .where(eq(hrPayment.payrollId, payrollId));
    assert.equal(payments.length, 1);
    assert.equal(payments[0]!.status, 'posted');
    assert.equal(payments[0]!.amountCents, 10000);
    await leaveEntitlementCommand(f.admin, 'revocation.review', {
      id: rev.id,
      version: 1,
      decision: 'rejected',
      reason: 'payroll already settled',
      idempotencyKey: key(),
    });
    const rejected = (
      await db()
        .select()
        .from(hrLeaveRevocation)
        .where(eq(hrLeaveRevocation.id, rev.id))
    )[0]!;
    assert.equal(rejected.status, 'rejected');
    assert.equal(rejected.version, 2);
    assert.equal(rejected.reviewedBy, f.admin.userId);
    assert.equal(
      (await balances(f.contexts.worker!, { year: 2030 })).items.find(
        (x: any) => x.policyId === f.policyId
      )!.usedMinutes,
      480
    );
  });

test('a payroll approved after unlimited revocation preflight rolls back the whole revocation', async () => {
  const f = await setup();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic',
    startOn: '2020-01-01',
    status: 'active',
  });
  const d = input(f.policyId, '2030-09-15');
  const p: any = await preview(f.contexts.worker!, d);
  const leave: any = await leaveCommand(f.contexts.worker!, 'submit', {
    ...d,
    previewFingerprint: p.previewFingerprint,
    reason: 'unlimited',
    idempotencyKey: key(),
  });
  await leaveCommand(f.contexts.hr!, 'review', {
    id: leave.id,
    version: 1,
    decision: 'approved',
    reason: 'approve',
  });
  const { leaveEntitlementCommand } =
    await import('../src/modules/hr/leave-entitlements');
  const rev: any = await leaveEntitlementCommand(
    f.contexts.worker!,
    'revocation.request',
    {
      requestId: leave.id,
      version: 2,
      reason: 'synthetic race',
      idempotencyKey: key(),
    }
  );
  const { hrPayroll, hrOperationReceipt } =
    await import('../src/config/db/hr-operations-schema');
  const { hrLeaveRevocation } =
    await import('../src/config/db/hr-leave-entitlement-schema');
  const q = db(),
    original = q.batch,
    payrollId = key(),
    operationKey = key();
  const ledgerBefore = await q
    .select()
    .from(hrLeaveLedger)
    .where(eq(hrLeaveLedger.requestId, leave.id));
  let injected = false;
  q.batch = async function (statements: any[]) {
    const hasMutation = statements.some(
      (s) =>
        typeof s?.toSQL === 'function' && /^insert|^update/i.test(s.toSQL().sql)
    );
    if (!injected && hasMutation) {
      injected = true;
      await q.insert(hrPayroll).values({
        id: payrollId,
        companyId: f.company.id,
        personId: f.person.id,
        period: '2030-09',
        grossCents: 10000,
        paidCents: 0,
        status: 'approved',
        createdBy: f.admin.userId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    }
    return original.call(q, statements);
  };
  try {
    await assert.rejects(
      leaveEntitlementCommand(f.admin, 'revocation.review', {
        id: rev.id,
        version: 1,
        decision: 'approved',
        reason: 'race',
        idempotencyKey: operationKey,
      })
    );
  } finally {
    q.batch = original;
  }
  assert.equal(injected, true);
  assert.deepEqual(
    await q
      .select()
      .from(hrLeaveLedger)
      .where(eq(hrLeaveLedger.requestId, leave.id)),
    ledgerBefore
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, leave.id))
    )[0]!.status,
    'approved'
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrLeaveRevocation)
        .where(eq(hrLeaveRevocation.id, rev.id))
    )[0]!.status,
    'pending'
  );
  assert.equal(
    (
      await q
        .select()
        .from(hrOperationReceipt)
        .where(eq(hrOperationReceipt.requestKey, operationKey))
    ).length,
    0
  );
  const balance: any = (
    await balances(f.contexts.worker!, { year: 2030 })
  ).items.find((x) => x.policyId === f.policyId);
  assert.equal(balance.usedMinutes, 480);
  assert.equal(
    (await q.select().from(hrPayroll).where(eq(hrPayroll.id, payrollId)))[0]!
      .status,
    'approved'
  );
});

test('unlimited usage ledger rejects unexpected quota grants without hiding data corruption', async () => {
  const f = await setup();
  await f.coreCommand(f.admin, 'employment.save', {
    personId: f.person.id,
    employerName: 'Synthetic',
    startOn: '2020-01-01',
    status: 'active',
  });
  const d = input(f.policyId, '2030-09-16'),
    p: any = await preview(f.contexts.worker!, d);
  const a: any = await leaveCommand(f.contexts.worker!, 'submit', {
    ...d,
    previewFingerprint: p.previewFingerprint,
    reason: 'synthetic',
    idempotencyKey: key(),
  });
  const [managed] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(eq(hrLeaveManagedRequest.requestId, a.id));
  await db()
    .update(hrLeaveBalance)
    .set({ adjustedMinutes: 1 })
    .where(eq(hrLeaveBalance.id, managed.balanceId!));
  await assert.rejects(
    () => balances(f.contexts.worker!, { year: 2030 }),
    /cannot contain quota/i
  );
  await assert.rejects(
    () =>
      leaveCommand(f.contexts.hr!, 'review', {
        id: a.id,
        version: 1,
        decision: 'approved',
        reason: 'not safe',
      }),
    /cannot contain quota/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, a.id))
    )[0]!.status,
    'pending'
  );
});

test('unlimited usage cannot be transferred to a quota account even when it has zero use', async () => {
  const f = await setup();
  const { hrLeavePolicy } =
    await import('../src/config/db/hr-leave-management-schema');
  const [source] = await db()
    .select()
    .from(hrLeavePolicy)
    .where(eq(hrLeavePolicy.id, f.policyId));
  const target: any = await config(f.admin, 'policy.save', {
    definition: {
      ...definition,
      code: 'FUNDED',
      name: 'Synthetic funded',
      leaveType: 'other',
      quotaMode: undefined,
      eligibility: undefined,
      funding: {
        kind: 'entitlement_lots',
        unit: 'minute',
        grantTicks: 0,
        grantStartOn: '2026-01-01',
        automaticExpiry: { kind: 'none' },
        carry: {
          enabled: true,
          ratioBasisPoints: 5000,
          capTicks: 300,
          validMonths: 6,
          maxGenerations: 1,
        },
        manualSourceKind: 'manual_confirmation',
        electionGroup: 'synthetic',
        applicabilityNote: 'Synthetic policy',
      },
    },
    idempotencyKey: key(),
  });
  await config(f.admin, 'policy.publish', {
    id: target.id,
    version: 1,
    idempotencyKey: key(),
  });
  const { leaveEntitlementCommand } =
    await import('../src/modules/hr/leave-entitlements');
  await assert.rejects(
    () =>
      leaveEntitlementCommand(f.admin, 'legacyTransfer.preview', {
        personId: f.person.id,
        legacyPolicyKey: source.key,
        targetPolicyId: target.id,
        validFrom: '2030-01-01',
        expiresOn: null,
        automaticGrantStartOn: '2031-01-01',
        reason: 'not an entitlement',
      }),
    /cannot be transferred as quota/i
  );
});
