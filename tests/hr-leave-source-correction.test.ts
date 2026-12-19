import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { eq, sql } from 'drizzle-orm';

// Isolated synthetic SQLite / workerd D1 fixture; no real payments or deployment.
const { fixture, db } = await import('./helpers/hr-roster-fixture');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { hrLeaveRevocation } =
  await import('../src/config/db/hr-leave-entitlement-schema');
const { hrLeaveSourceCorrection } =
  await import('../src/config/db/hr-leave-source-correction-schema');
const { hrPayroll } = await import('../src/config/db/hr-operations-schema');
const { session } = await import('../src/config/db/schema');
const { payrollAdjustmentCommand: command, getPayrollAdjustments } =
  await import('../src/modules/hr/payroll-adjustments');
const { prepareLeaveSource } =
  await import('../src/modules/hr/payroll-adjustments/leave-source');
const { atomic } = await import('../src/core/db/atomic');

async function seed(status: 'pending' | 'approved') {
  const f = await fixture(),
    personId = f.people[0]!.id,
    requestId = randomUUID(),
    payrollId = randomUUID(),
    now = Date.now();
  await db().insert(hrLeaveRequest).values({
    id: requestId,
    companyId: f.company.id,
    personId,
    userId: f.employee.userId,
    leaveType: 'unpaid',
    startOn: '2026-10-12',
    endOn: '2026-10-12',
    reason: 'Synthetic leave',
    status,
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  await db().insert(hrPayroll).values({
    id: payrollId,
    companyId: f.company.id,
    personId,
    period: '2026-10',
    status: 'approved',
    grossCents: 300000,
    paidCents: 300000,
    createdAt: now,
    updatedAt: now,
    createdBy: f.admin.userId,
  });
  return { f, requestId, payrollId, personId, now };
}

test('protected leave draft is fingerprinted, tenant-scoped, idempotent and never settles money', async () => {
  const { f, requestId, payrollId } = await seed('pending'),
    other = await fixture();
  const intent = { kind: 'late_leave', requestId };
  await assert.rejects(
    () => command(f.employee, 'leaveSource.preview', intent),
    /permission|authorized|access/i
  );
  await assert.rejects(
    () => command(other.admin, 'leaveSource.preview', intent),
    /not found/i
  );
  const p: any = await command(f.admin, 'leaveSource.preview', intent);
  assert.equal(p.status, 'blocked');
  assert.equal(p.canApprove, false);
  assert.equal(p.payrolls.length, 1);
  assert.equal(p.payrolls[0].hasPayment, true);
  assert.ok(!JSON.stringify(p).includes('300000'));
  await db()
    .update(hrPayroll)
    .set({ paidCents: 250000, version: 2 })
    .where(eq(hrPayroll.id, payrollId));
  const stale = {
    intent,
    expectedSourceFingerprint: p.sourceFingerprint,
    reason: 'Later leave requires review',
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    () => command(f.admin, 'leaveSource.draft.create', stale),
    /changed/i
  );
  const fresh: any = await command(f.admin, 'leaveSource.preview', intent);
  const input = {
    ...stale,
    expectedSourceFingerprint: fresh.sourceFingerprint,
    idempotencyKey: randomUUID(),
  };
  const created: any = await command(
    f.admin,
    'leaveSource.draft.create',
    input
  );
  assert.deepEqual(
    await command(f.admin, 'leaveSource.draft.create', input),
    created
  );
  await assert.rejects(
    () =>
      command(f.admin, 'leaveSource.draft.create', {
        ...input,
        idempotencyKey: randomUUID(),
      }),
    /draft already exists/i
  );
  await assert.rejects(
    () => command(other.admin, 'leaveSource.detail', { id: created.id }),
    /not found/i
  );
  const detail: any = await command(f.admin, 'leaveSource.detail', {
    id: created.id,
  });
  assert.equal(detail.status, 'draft');
  assert.equal(detail.canApprove, false);
  const ownList: any = await command(f.admin, 'leaveSource.list', {});
  const otherList: any = await command(other.admin, 'leaveSource.list', {});
  assert.equal(ownList.items.length, 1);
  assert.equal(ownList.items[0].id, created.id);
  assert.equal(otherList.items.length, 0);
  await assert.rejects(
    () => command(f.employee, 'leaveSource.list', {}),
    /permission|authorized|access/i
  );
  await assert.rejects(
    () =>
      command(f.admin, 'approve', {
        id: created.id,
        version: 1,
        calculationId: randomUUID(),
        expectedSourceFingerprint: fresh.sourceFingerprint,
        reason: 'no bypass',
        idempotencyKey: randomUUID(),
      }),
    /not found/i
  );
  const [payroll] = await db()
    .select()
    .from(hrPayroll)
    .where(eq(hrPayroll.id, payrollId));
  const [leave] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, requestId));
  assert.equal(payroll.paidCents, 250000);
  assert.equal(payroll.grossCents, 300000);
  assert.equal(leave.status, 'pending');
  const cancel = {
    id: created.id,
    version: 1,
    reason: 'Needs a new source preview',
    idempotencyKey: randomUUID(),
  };
  const cancelled: any = await command(
    f.admin,
    'leaveSource.draft.cancel',
    cancel
  );
  assert.deepEqual(
    await command(f.admin, 'leaveSource.draft.cancel', cancel),
    cancelled
  );
  const [caseRow] = await db()
    .select()
    .from(hrLeaveSourceCorrection)
    .where(eq(hrLeaveSourceCorrection.id, created.id));
  assert.equal(caseRow.status, 'cancelled');
});

test('revocation draft requires a matching pending revocation for the approved leave', async () => {
  const { f, requestId, personId, now } = await seed('approved'),
    revocationId = randomUUID();
  await db().insert(hrLeaveRevocation).values({
    id: revocationId,
    companyId: f.company.id,
    personId,
    requestId,
    requestVersion: 1,
    version: 1,
    status: 'pending',
    requestedBy: f.admin.userId,
    requestedAt: now,
    reason: 'Synthetic revocation',
    snapshotJson: '{}',
    updatedAt: now,
  });
  await assert.rejects(
    () =>
      command(f.admin, 'leaveSource.preview', {
        kind: 'late_leave',
        requestId,
      }),
    /pending/i
  );
  const intent = { kind: 'revocation', requestId, revocationId };
  const p: any = await command(f.admin, 'leaveSource.preview', intent);
  const draft: any = await command(f.admin, 'leaveSource.draft.create', {
    intent,
    expectedSourceFingerprint: p.sourceFingerprint,
    reason: 'Review revocation effect',
    idempotencyKey: randomUUID(),
  });
  const detail: any = await command(f.admin, 'leaveSource.detail', {
    id: draft.id,
  });
  assert.equal(detail.revocationId, revocationId);
  assert.equal(detail.canApprove, false);
  const [leave] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, requestId));
  const [revocation] = await db()
    .select()
    .from(hrLeaveRevocation)
    .where(eq(hrLeaveRevocation.id, revocationId));
  assert.equal(leave.status, 'approved');
  assert.equal(revocation.status, 'pending');
});

test('concurrent drafts cannot duplicate a source and changed payroll aborts the prepared transaction', async () => {
  const { f, requestId, payrollId } = await seed('pending');
  const intent = { kind: 'late_leave', requestId };
  const prepared = await prepareLeaveSource(f.admin, intent);
  await db()
    .update(hrPayroll)
    .set({ paidCents: 290000, version: 2 })
    .where(eq(hrPayroll.id, payrollId));
  await assert.rejects(() => atomic(() => prepared.guards()), /changed/i);
  const p: any = await command(f.admin, 'leaveSource.preview', intent);
  const attempt = () =>
    command(f.admin, 'leaveSource.draft.create', {
      intent,
      expectedSourceFingerprint: p.sourceFingerprint,
      reason: 'Concurrent draft',
      idempotencyKey: randomUUID(),
    });
  const results = await Promise.allSettled([attempt(), attempt()]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter((r) => r.status === 'rejected').length, 1);
  const rows = await db()
    .select()
    .from(hrLeaveSourceCorrection)
    .where(eq(hrLeaveSourceCorrection.requestId, requestId));
  assert.equal(rows.length, 1);
});

test('HTTP handler requires a real session, trusted origin and finance permissions', async () => {
  const { f, requestId } = await seed('pending');
  const { POST } = await import('../src/routes/api/hr/payroll-adjustments');
  const { getAuth } = await import('../src/core/auth');
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const cookieFor = async (userId: string) => {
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
  };
  const admin = await cookieFor(f.admin.userId),
    employee = await cookieFor(f.employee.userId);
  const url = 'http://localhost:3000/api/hr/payroll-adjustments';
  const body = {
    companyId: f.company.id,
    action: 'leaveSource.preview',
    data: { kind: 'late_leave', requestId },
  };
  const post = (headers: Record<string, string>) =>
    POST({
      request: new Request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }),
    });
  assert.equal((await post({ origin: 'http://localhost:3000' })).status, 401);
  assert.equal(
    (await post({ cookie: admin, origin: 'https://attacker.invalid' })).status,
    403
  );
  assert.equal(
    (await post({ cookie: employee, origin: 'http://localhost:3000' })).status,
    403
  );
  const response = await post({
    cookie: admin,
    origin: 'http://localhost:3000',
  });
  assert.equal(response.status, 200);
  const payload: any = await response.json();
  assert.equal(payload.data.canApprove, false);
  assert.equal(payload.data.status, 'blocked');
  assert.match(response.headers.get('cache-control') || '', /no-store/);
});

test('frozen valuation ledger can preview a new deduction source without changing the payroll', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { loadOriginal } =
    await import('../src/modules/hr/payroll-adjustments/original');
  const { prepareRevaluationLedger } =
    await import('../src/modules/hr/payroll-adjustments/valuation-ledger');
  const f = await adjustmentRootFixture();
  const original = await loadOriginal(f.admin, f.original.id);
  const source = {
    id: 'synthetic-leave-atom',
    originalLineId: 'synthetic-new-line',
    sourceKey: 'synthetic-late-leave',
    date: '2030-09-10',
    category: 'unpaid_leave',
    group: '',
    label: 'Synthetic unpaid leave',
    type: 'deduction' as const,
    unit: 'hour' as const,
    quantity: { numerator: '8', denominator: '1' },
    allocatedCents: 0,
    rate: {
      minorUnits: 750,
      per: { numerator: 1, denominator: 1 },
      rounding: 'half_up' as const,
    },
    employeeExplanation: 'Synthetic correction preview',
  };
  const prepared = await prepareRevaluationLedger(f.admin, original, [
    ...original.currentAtoms,
    source,
  ]);
  assert.equal(prepared.signed, -6000);
  assert.equal(prepared.lineEffects.get(source.originalLineId), 6000);
  const current = await f.payrollRow();
  assert.equal(current.grossCents, 100000);
  assert.equal(current.paidCents, 0);
});

test('late unpaid leave estimate uses the frozen payroll rate and rejects overlaps and out-of-window input', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { previewLateUnpaidValuation } =
    await import('../src/modules/hr/payroll-adjustments/late-leave-valuation');
  const f = await adjustmentRootFixture({ unpaidRateCents: 750 });
  const segment = { date: '2030-09-10', startMinute: 540, endMinute: 1020 };
  const result = await previewLateUnpaidValuation(
    f.admin,
    f.original.id,
    'synthetic-pending-leave',
    [segment]
  );
  assert.equal(result.signedDeltaCents, -6000);
  assert.equal(result.targetEarnedCents, 94000);
  assert.equal(result.targetAtoms.at(-1)?.allocatedCents, 6000);
  assert.match(result.targetValuationFingerprint, /^[a-f0-9]{64}$/);
  assert.equal((await f.payrollRow()).grossCents, 100000);
  await assert.rejects(
    () =>
      previewLateUnpaidValuation(
        f.admin,
        f.original.id,
        'synthetic-pending-leave',
        [segment, segment]
      ),
    /overlap/i
  );
  await assert.rejects(
    () =>
      previewLateUnpaidValuation(
        f.admin,
        f.original.id,
        'synthetic-pending-leave',
        [{ ...segment, date: '2030-10-01' }]
      ),
    /window/i
  );
  const disabled = await adjustmentRootFixture();
  await assert.rejects(
    () =>
      previewLateUnpaidValuation(
        disabled.admin,
        disabled.original.id,
        'synthetic-pending-leave',
        [segment]
      ),
    /no explicit unpaid leave rate/i
  );
});

test('source valuation proof retains exact monthly rounding across separate added segments', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const { previewLateUnpaidValuation } =
    await import('../src/modules/hr/payroll-adjustments/late-leave-valuation');
  const f = await adjustmentRootFixture({ unpaidRateCents: 1 });
  const result = await previewLateUnpaidValuation(
    f.admin,
    f.original.id,
    'rounding-proof',
    [
      { date: '2030-09-10', startMinute: 540, endMinute: 560 },
      { date: '2030-09-10', startMinute: 560, endMinute: 580 },
      { date: '2030-09-10', startMinute: 580, endMinute: 600 },
    ]
  );
  assert.equal(result.signedDeltaCents, -1);
  assert.equal(result.targetEarnedCents, 99999);
  assert.equal(
    result.targetAtoms
      .slice(-3)
      .reduce((sum, atom) => sum + atom.allocatedCents, 0),
    1
  );
  assert.equal((await f.payrollRow()).grossCents, 100000);
});

test('protected managed leave preview estimates only from frozen payroll and guards the leave segments', async () => {
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const {
    hrLeavePolicy,
    hrLeaveBalance,
    hrLeaveManagedRequest,
    hrLeaveSegment,
  } = await import('../src/config/db/hr-leave-management-schema');
  const f = await adjustmentRootFixture({ unpaidRateCents: 750 });
  await f.pay(100000);
  const now = Date.now(),
    requestId = randomUUID(),
    policyId = randomUUID(),
    balanceId = randomUUID(),
    segmentId = randomUUID();
  await db().insert(hrLeavePolicy).values({
    id: policyId,
    companyId: f.company.id,
    key: policyId,
    code: 'SYN',
    revision: 1,
    status: 'draft',
    definitionJson: '{}',
    createdAt: now,
    updatedAt: now,
    createdBy: f.admin.userId,
  });
  await db().insert(hrLeaveBalance).values({
    id: balanceId,
    companyId: f.company.id,
    personId: f.person.id,
    policyKey: policyId,
    year: 2030,
    updatedAt: now,
  });
  await db().insert(hrLeaveRequest).values({
    id: requestId,
    companyId: f.company.id,
    personId: f.person.id,
    userId: f.admin.userId,
    leaveType: 'unpaid',
    startOn: '2030-09-10',
    endOn: '2030-09-10',
    reason: 'Synthetic late leave',
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  });
  await db().insert(hrLeaveManagedRequest).values({
    requestId,
    companyId: f.company.id,
    policyId,
    policyKey: policyId,
    policyName: 'Synthetic',
    balanceId,
    currentStep: 0,
    stepCount: 1,
    durationMinutes: 480,
    unit: 'day',
    year: 2030,
    snapshotJson: '{}',
  });
  await db().insert(hrLeaveSegment).values({
    id: segmentId,
    companyId: f.company.id,
    requestId,
    date: '2030-09-10',
    startMinute: 540,
    endMinute: 1020,
    chargeMinutes: 480,
  });
  const intent = { kind: 'late_leave', requestId };
  const result: any = await command(f.admin, 'leaveSource.preview', intent);
  assert.equal(result.preliminaryEstimate.signedDeltaCents, -6000);
  assert.equal(result.preliminaryEstimate.targetNetCents, 94000);
  assert.equal(result.preliminaryEstimate.netPaidCents, 100000);
  assert.equal(result.preliminaryEstimate.payableCents, 0);
  assert.equal(result.preliminaryEstimate.recoverableCents, 6000);
  assert.equal(result.canApprove, false);
  assert.equal(result.status, 'blocked');
  const draft = {
    intent,
    expectedSourceFingerprint: result.sourceFingerprint,
    reason: 'Synthetic protected leave',
    idempotencyKey: randomUUID(),
  };
  await db()
    .update(hrLeaveSegment)
    .set({ endMinute: 960, chargeMinutes: 420 })
    .where(eq(hrLeaveSegment.id, segmentId));
  await assert.rejects(
    () => command(f.admin, 'leaveSource.draft.create', draft),
    /changed/i
  );
  const refreshed: any = await command(f.admin, 'leaveSource.preview', intent);
  assert.equal(refreshed.preliminaryEstimate.signedDeltaCents, -5250);
  assert.equal(refreshed.preliminaryEstimate.recoverableCents, 5250);
  const saved: any = await command(f.admin, 'leaveSource.draft.create', {
    ...draft,
    expectedSourceFingerprint: refreshed.sourceFingerprint,
    idempotencyKey: randomUUID(),
  });
  const detail: any = await command(f.admin, 'leaveSource.detail', {
    id: saved.id,
  });
  assert.equal(detail.sourceCurrent, true);
  assert.equal(detail.preliminaryEstimate.recoverableCents, 5250);
  assert.equal(detail.canApprove, false);
  const [frozenDraft] = await db()
    .select()
    .from(hrLeaveSourceCorrection)
    .where(eq(hrLeaveSourceCorrection.id, saved.id));
  const stored = JSON.parse(frozenDraft.snapshotJson);
  assert.equal(stored.estimate.targetEarnedCents, 94750);
  assert.equal(stored.estimate.targetAtoms.at(-1).allocatedCents, 5250);
  const { hash } = await import('../src/modules/hr/payroll-adjustments/shared');
  stored.estimate.targetAtoms.at(-1).allocatedCents = 5000;
  await db()
    .update(hrLeaveSourceCorrection)
    .set({
      snapshotJson: JSON.stringify(stored),
      // Even if an outer snapshot hash is updated, the inner valuation proof
      // must still detect a different target.
      sourceFingerprint: hash(stored),
    })
    .where(eq(hrLeaveSourceCorrection.id, saved.id));
  await assert.rejects(
    () => command(f.admin, 'leaveSource.detail', { id: saved.id }),
    /snapshot cannot be verified/i
  );
  await db()
    .update(hrLeaveSourceCorrection)
    .set({
      snapshotJson: frozenDraft.snapshotJson,
      sourceFingerprint: frozenDraft.sourceFingerprint,
    })
    .where(eq(hrLeaveSourceCorrection.id, saved.id));
  await db()
    .update(hrLeaveSegment)
    .set({ endMinute: 900, chargeMinutes: 360 })
    .where(eq(hrLeaveSegment.id, segmentId));
  const staleDetail: any = await command(f.admin, 'leaveSource.detail', {
    id: saved.id,
  });
  assert.equal(staleDetail.sourceCurrent, false);
  assert.equal(staleDetail.preliminaryEstimate.recoverableCents, 5250);
  await db()
    .update(hrLeaveSourceCorrection)
    .set({ snapshotJson: '{"estimate":null}' })
    .where(eq(hrLeaveSourceCorrection.id, saved.id));
  await assert.rejects(
    () => command(f.admin, 'leaveSource.detail', { id: saved.id }),
    /snapshot cannot be verified/i
  );
  assert.equal((await f.payrollRow()).grossCents, 100000);
  assert.equal((await f.payrollRow()).paidCents, 100000);
});

test('unmigrated database retains existing payroll reads; new correction actions fail closed', async () => {
  const { f, requestId } = await seed('pending');
  // The fixture is an isolated synthetic database, never the application database.
  await db().run(sql`drop table hr_leave_source_correction`);
  const configuration: any = await getPayrollAdjustments(f.admin, {
    view: 'configuration',
  });
  assert.deepEqual(configuration.supportedKinds, ['revaluation']);
  const cases: any = await getPayrollAdjustments(f.admin, {
    view: 'cases',
    scope: 'management',
  });
  assert.ok(Array.isArray(cases.items));
  const { adjustmentRootFixture } =
    await import('./helpers/hr-payroll-adjustment-root-fixture');
  const realAdjustment = await adjustmentRootFixture();
  const revalued = await realAdjustment.revalue(120000);
  assert.equal(revalued.detail.status, 'approved');
  await assert.rejects(
    () =>
      command(f.admin, 'leaveSource.preview', {
        kind: 'late_leave',
        requestId,
      }),
    /require the database migration/i
  );
  await assert.rejects(
    () => command(f.admin, 'leaveSource.list', {}),
    /require the database migration/i
  );
});
