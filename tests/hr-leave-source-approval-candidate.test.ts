import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { eq, sql } from 'drizzle-orm';

const { db } = await import('./helpers/hr-roster-fixture');
const { adjustmentRootFixture } =
  await import('./helpers/hr-payroll-adjustment-root-fixture');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const { hrLeaveAttachment } =
  await import('../src/config/db/hr-leave-attachment-schema');
const {
  hrLeavePolicy,
  hrLeaveBalance,
  hrLeaveManagedRequest,
  hrLeaveSegment,
  hrLeaveApprovalTask,
} = await import('../src/config/db/hr-leave-management-schema');
const { hrLeaveSourcePosting } =
  await import('../src/config/db/hr-leave-source-posting-schema');
const { payrollAdjustmentCommand } =
  await import('../src/modules/hr/payroll-adjustments');
const approveLateLeaveSource = (ctx: any, input: any) =>
  payrollAdjustmentCommand(ctx, 'leaveSource.approve', input);
const { captureSettlement } =
  await import('../src/modules/hr/payroll-adjustments/financial');
const { loadOriginal } =
  await import('../src/modules/hr/payroll-adjustments/original');

test('candidate paid source correction posts leave, financial recovery, monthly valuation and receipt atomically', async () => {
  const f = await adjustmentRootFixture({ unpaidRateCents: 750 });
  await f.pay(100000);
  const { hrPayrollPublication } =
    await import('../src/config/db/hr-payroll-settlement-schema');
  const [wagePublication] = await db()
    .select()
    .from(hrPayrollPublication)
    .where(eq(hrPayrollPublication.payrollId, f.original.id));
  const financial = {
    id: f.original.id,
    publicationId: wagePublication.id,
    reason: 'Synthetic employee disclosure',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  };
  const { readPublishedFinancialSnapshot } =
    await import('../src/modules/hr/payroll-adjustments/public-financial');
  await payrollAdjustmentCommand(
    f.admin,
    'financialSnapshot.publish',
    financial
  );
  const beforeCorrection = await readPublishedFinancialSnapshot(
    f.contexts.worker!,
    f.original.id
  );

  const requestId = randomUUID(),
    policyId = randomUUID(),
    balanceId = randomUUID(),
    now = Date.now();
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
    reservedMinutes: 480,
    updatedAt: now,
  });
  await db().insert(hrLeaveRequest).values({
    id: requestId,
    companyId: f.company.id,
    personId: f.person.id,
    userId: f.ids.worker,
    leaveType: 'unpaid',
    startOn: '2030-09-10',
    endOn: '2030-09-10',
    reason: 'synthetic',
    status: 'pending',
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  await db()
    .insert(hrLeaveManagedRequest)
    .values({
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
      snapshotJson: JSON.stringify({
        definition: { medicalEvidence: { requiredBeforeFinalApproval: true } },
        stages: [
          {
            mode: 'any',
            kind: 'users',
            approvers: [{ userId: f.ids.finance }],
          },
        ],
      }),
    });
  await db().insert(hrLeaveSegment).values({
    id: randomUUID(),
    requestId,
    companyId: f.company.id,
    date: '2030-09-10',
    startMinute: 540,
    endMinute: 1020,
    chargeMinutes: 480,
  });
  await db().insert(hrLeaveApprovalTask).values({
    id: randomUUID(),
    requestId,
    companyId: f.company.id,
    stepIndex: 0,
    userId: f.ids.finance,
    userName: 'reviewer',
    selectorKind: 'users',
    decision: 'pending',
  });
  const intent = { kind: 'late_leave', requestId };
  const preview: any = await payrollAdjustmentCommand(
    f.admin,
    'leaveSource.preview',
    intent
  );
  const draft: any = await payrollAdjustmentCommand(
    f.admin,
    'leaveSource.draft.create',
    {
      intent,
      expectedSourceFingerprint: preview.sourceFingerprint,
      reason: 'synthetic',
      idempotencyKey: randomUUID(),
    }
  );
  const input = {
    id: draft.id,
    version: draft.version,
    expectedSourceFingerprint: preview.sourceFingerprint,
    reason: 'synthetic',
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    () => approveLateLeaveSource(f.contexts.finance!, input),
    /medical proof/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveSourcePosting)
        .where(eq(hrLeaveSourcePosting.requestId, requestId))
    ).length,
    0
  );
  await db()
    .insert(hrLeaveAttachment)
    .values({
      id: randomUUID(),
      companyId: f.company.id,
      requestId,
      personId: f.person.id,
      uploadedBy: f.ids.worker,
      clientUploadId: randomUUID(),
      filename: 'synthetic.pdf',
      mime: 'application/pdf',
      size: 1,
      sha256: '0'.repeat(64),
      storageKey: 'synthetic-private-proof',
      createdAt: now,
    });
  assert.equal(
    (
      (await payrollAdjustmentCommand(
        f.contexts.finance!,
        'leaveSource.detail',
        { id: draft.id }
      )) as any
    ).canApprove,
    true
  );
  await assert.rejects(
    () => approveLateLeaveSource(f.contexts.worker!, input),
    /permission|authorized|access/i
  );
  await assert.rejects(
    () => approveLateLeaveSource(f.admin, input),
    /creator|beneficiary/i
  );
  await db()
    .update(hrLeaveSegment)
    .set({ endMinute: 960 })
    .where(eq(hrLeaveSegment.requestId, requestId));
  await assert.rejects(
    () => approveLateLeaveSource(f.contexts.finance!, input),
    /changed/i
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveSourcePosting)
        .where(eq(hrLeaveSourcePosting.requestId, requestId))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, requestId))
    )[0]!.status,
    'pending'
  );
  await db()
    .update(hrLeaveSegment)
    .set({ endMinute: 1020 })
    .where(eq(hrLeaveSegment.requestId, requestId));
  await db()
    .update(hrLeaveBalance)
    .set({ reservedMinutes: 0 })
    .where(eq(hrLeaveBalance.id, balanceId));
  await assert.rejects(() =>
    approveLateLeaveSource(f.contexts.finance!, input)
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveSourcePosting)
        .where(eq(hrLeaveSourcePosting.requestId, requestId))
    ).length,
    0
  );
  assert.equal(
    (
      await db()
        .select()
        .from(hrLeaveRequest)
        .where(eq(hrLeaveRequest.id, requestId))
    )[0]!.status,
    'pending'
  );
  await db()
    .update(hrLeaveBalance)
    .set({ reservedMinutes: 480 })
    .where(eq(hrLeaveBalance.id, balanceId));
  const baseline = await loadOriginal(f.admin, f.original.id);
  const result = await approveLateLeaveSource(f.contexts.finance!, input);
  assert.deepEqual(
    await approveLateLeaveSource(f.contexts.finance!, input),
    result
  );
  const [leave] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(eq(hrLeaveRequest.id, requestId));
  const [balance] = await db()
    .select()
    .from(hrLeaveBalance)
    .where(eq(hrLeaveBalance.id, balanceId));
  const [posting] = await db()
    .select()
    .from(hrLeaveSourcePosting)
    .where(eq(hrLeaveSourcePosting.requestId, requestId));
  assert.equal(leave.status, 'approved');
  assert.equal(balance.reservedMinutes, 0);
  assert.equal(balance.usedMinutes, 480);
  assert.equal(posting.signedDeltaCents, -6000);
  const { getPayrollWindows } =
    await import('../src/modules/hr/payroll-windows');
  const comparison: any = await getPayrollWindows(f.admin, {
    view: 'comparison',
    scope: 'management',
    postingMonth: '2035-01',
    settlementRepresentation: 'adjustments_v3',
  });
  assert.equal(comparison.current.reason, 'unassigned_source');
  assert.equal(comparison.previous.reason, 'unassigned_source');
  assert.equal(comparison.current.netCents, null);
  // Fixture schema comes from db:push; install the actual 0042 triggers so the
  // service workflow is exercised against the migration's database guards.
  const migration = await readFile(
    'migrations/d1/0042_leave_source_month_assignment.sql',
    'utf8'
  );
  for (const statement of migration
    .split(/;\s*(?=CREATE\s|$)/i)
    .map((x) => x.trim())
    .filter((x) => /^CREATE TRIGGER/i.test(x)))
    await db().run(sql.raw(statement));
  const proposal = {
    postingId: posting.id,
    postingMonth: '2035-01',
    expectedSourceFingerprint: posting.targetFingerprint,
    reason: 'Synthetic period assignment',
    confirmedPeriodOutsideSystem: true,
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(
        f.contexts.worker!,
        'leaveSource.month.propose',
        proposal
      ),
    /permission|access/i
  );
  const { fixture: otherFixture } = await import('./helpers/hr-roster-fixture');
  const another = await otherFixture();
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(
        another.admin,
        'leaveSource.month.propose',
        proposal
      ),
    /not found/i
  );
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(f.admin, 'leaveSource.month.propose', {
        ...proposal,
        confirmedPeriodOutsideSystem: false,
      }),
    /invalid|expected|true/i
  );
  const proposed: any = await payrollAdjustmentCommand(
    f.admin,
    'leaveSource.month.propose',
    proposal
  );
  assert.deepEqual(
    await payrollAdjustmentCommand(
      f.admin,
      'leaveSource.month.propose',
      proposal
    ),
    proposed
  );
  assert.equal(
    (
      (await getPayrollWindows(f.admin, {
        view: 'comparison',
        scope: 'management',
        postingMonth: '2035-01',
        settlementRepresentation: 'adjustments_v3',
      })) as any
    ).current.reason,
    'unassigned_source'
  );
  const decision = {
    id: proposed.id,
    version: proposed.version,
    reason: 'Independent period review',
    confirmedPeriodOutsideSystem: true,
    idempotencyKey: randomUUID(),
  };
  // An independent reviewer must also explicitly confirm the external check.
  // Reuse the key on one of the subsequent competing valid requests.
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(
        f.contexts.finance!,
        'leaveSource.month.approve',
        {
          ...decision,
          confirmedPeriodOutsideSystem: false,
        }
      ),
    /invalid|expected|true/i
  );
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(f.admin, 'leaveSource.month.approve', decision),
    /independent/i
  );
  const concurrent = await Promise.allSettled([
    payrollAdjustmentCommand(
      f.contexts.finance!,
      'leaveSource.month.approve',
      decision
    ),
    payrollAdjustmentCommand(f.contexts.finance!, 'leaveSource.month.approve', {
      ...decision,
      idempotencyKey: randomUUID(),
    }),
  ]);
  assert.equal(concurrent.filter((x) => x.status === 'fulfilled').length, 1);
  if (concurrent[0].status === 'fulfilled')
    assert.deepEqual(
      await payrollAdjustmentCommand(
        f.contexts.finance!,
        'leaveSource.month.approve',
        decision
      ),
      concurrent[0].value
    );
  const attributed: any = await getPayrollWindows(f.admin, {
    view: 'comparison',
    scope: 'management',
    postingMonth: '2035-01',
    settlementRepresentation: 'adjustments_v3',
  });
  const { parsePayrollComparison } =
    await import('../src/lib/payroll-comparison-contract');
  assert.deepEqual(parsePayrollComparison(attributed, '2035-01'), attributed);
  assert.equal(attributed.current.state, 'available');
  assert.equal(attributed.current.netCents, -6000);
  assert.equal(attributed.current.otherDeductionsCents, 6000);
  assert.equal(attributed.current.basePayrollCount, 0);
  assert.equal(attributed.changePercent, null);
  assert.ok(
    attributed.current.items.some((x: any) =>
      x.leaveSourceIds.includes(draft.id)
    )
  );
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(f.admin, 'leaveSource.month.propose', {
        ...proposal,
        idempotencyKey: randomUUID(),
      }),
    /changed|exists|constraint/i
  );
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(
        f.contexts.finance!,
        'leaveSource.month.cancel',
        { ...decision, idempotencyKey: randomUUID() }
      ),
    /changed/i
  );
  assert.equal((await f.payrollRow()).paidCents, 100000);

  assert.deepEqual(
    await readPublishedFinancialSnapshot(f.contexts.worker!, f.original.id),
    beforeCorrection
  );
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(f.admin, 'financialSnapshot.publish', {
        ...financial,
        idempotencyKey: randomUUID(),
      }),
    /leave-source/i
  );
  const release = {
    postingId: posting.id,
    reason: 'Synthetic correction disclosure',
    confirmedRelease: true,
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(
        f.contexts.worker!,
        'leaveSource.publication.publish',
        release
      ),
    /permission|access|authorized/i
  );
  const { fixture } = await import('./helpers/hr-roster-fixture');
  const other = await fixture();
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(
        other.admin,
        'leaveSource.publication.publish',
        release
      ),
    /not found/i
  );
  const attempts = await Promise.allSettled([
    payrollAdjustmentCommand(
      f.admin,
      'leaveSource.publication.publish',
      release
    ),
    payrollAdjustmentCommand(f.admin, 'leaveSource.publication.publish', {
      ...release,
      idempotencyKey: randomUUID(),
    }),
  ]);
  assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1);
  const successIndex = attempts.findIndex((a) => a.status === 'fulfilled');
  const pub: any = (attempts[successIndex] as PromiseFulfilledResult<any>)
    .value;
  if (successIndex === 0)
    assert.deepEqual(
      await payrollAdjustmentCommand(
        f.admin,
        'leaveSource.publication.publish',
        release
      ),
      pub
    );
  await payrollAdjustmentCommand(f.admin, 'financialSnapshot.publish', {
    ...financial,
    idempotencyKey: randomUUID(),
  });
  const disclosed = await readPublishedFinancialSnapshot(
    f.contexts.worker!,
    f.original.id
  );
  assert.equal(disclosed?.sources[0]?.signedDeltaCents, -6000);
  assert.equal(disclosed?.sources[0]?.publicationId, pub.id);
  const revocationProposal = {
    assignmentId: proposed.id,
    version: 2,
    reason: 'Synthetic wrong month',
    confirmedPeriodOutsideSystem: true,
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(f.admin, 'leaveSource.monthRevocation.propose', {
        ...revocationProposal,
        confirmedPeriodOutsideSystem: false,
      }),
    /invalid|expected|true/i
  );
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(
        another.admin,
        'leaveSource.monthRevocation.propose',
        revocationProposal
      ),
    /not found/i
  );
  const rev: any = await payrollAdjustmentCommand(
    f.admin,
    'leaveSource.monthRevocation.propose',
    revocationProposal
  );
  assert.deepEqual(
    await payrollAdjustmentCommand(
      f.admin,
      'leaveSource.monthRevocation.propose',
      revocationProposal
    ),
    rev
  );
  const revokeDecision = {
    id: rev.id,
    version: 1,
    reason: 'Independent review of wrong month',
    confirmedPeriodOutsideSystem: true,
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(
        f.contexts.finance!,
        'leaveSource.monthRevocation.approve',
        { ...revokeDecision, confirmedPeriodOutsideSystem: false }
      ),
    /invalid|expected|true/i
  );
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(
        f.admin,
        'leaveSource.monthRevocation.approve',
        revokeDecision
      ),
    /independent/i
  );
  let revAttempts: PromiseSettledResult<any>[] = [],
    revInterleaved = false;
  const revClient = db().$client as any;
  const revokeAtFinal = async () => {
    if (revInterleaved) return;
    revInterleaved = true;
    revAttempts = await Promise.allSettled([
      payrollAdjustmentCommand(
        f.contexts.finance!,
        'leaveSource.monthRevocation.approve',
        revokeDecision
      ),
      payrollAdjustmentCommand(
        f.contexts.finance!,
        'leaveSource.monthRevocation.approve',
        { ...revokeDecision, idempotencyKey: randomUUID() }
      ),
    ]);
  };
  const revMatch = (q: string) =>
    q.toLowerCase().startsWith('select') &&
    q.includes('hr_company') &&
    q.includes('hr_leave_source_month_active') &&
    q.includes('json_each');
  if (process.env.HR_ROSTER_INTEGRATION_D1 === '1') {
    const prepare = revClient.prepare;
    revClient.prepare = function (query: string) {
      const stmt = prepare.call(revClient, query);
      if (!revMatch(query)) return stmt;
      const wrap = (target: any): any =>
        new Proxy(target, {
          get(o, p) {
            if (p === 'bind') return (...args: any[]) => wrap(o.bind(...args));
            if (p === 'raw' || p === 'all')
              return async (...args: any[]) => {
                await revokeAtFinal();
                return o[p](...args);
              };
            const v = o[p];
            return typeof v === 'function' ? v.bind(o) : v;
          },
        });
      return wrap(stmt);
    };
    try {
      await assert.rejects(
        () =>
          getPayrollWindows(f.admin, {
            view: 'comparison',
            scope: 'management',
            postingMonth: '2035-01',
            settlementRepresentation: 'adjustments_v3',
          }),
        /changed/i
      );
    } finally {
      revClient.prepare = prepare;
    }
  } else {
    const execute = revClient.execute;
    revClient.execute = async function (q: any) {
      const query = typeof q === 'string' ? q : q.sql;
      if (typeof query === 'string' && revMatch(query)) await revokeAtFinal();
      return execute.call(this, q);
    };
    try {
      await assert.rejects(
        () =>
          getPayrollWindows(f.admin, {
            view: 'comparison',
            scope: 'management',
            postingMonth: '2035-01',
            settlementRepresentation: 'adjustments_v3',
          }),
        /changed/i
      );
    } finally {
      revClient.execute = execute;
    }
  }
  assert.equal(revInterleaved, true);
  assert.equal(revAttempts.filter((x) => x.status === 'fulfilled').length, 1);
  if (revAttempts[0].status === 'fulfilled')
    assert.deepEqual(
      await payrollAdjustmentCommand(
        f.contexts.finance!,
        'leaveSource.monthRevocation.approve',
        revokeDecision
      ),
      revAttempts[0].value
    );
  assert.equal(
    (
      (await getPayrollWindows(f.admin, {
        view: 'comparison',
        scope: 'management',
        postingMonth: '2035-01',
        settlementRepresentation: 'adjustments_v3',
      })) as any
    ).current.reason,
    'unassigned_source'
  );
  assert.deepEqual(
    await readPublishedFinancialSnapshot(f.contexts.worker!, f.original.id),
    disclosed
  );
  const alternative: any = await payrollAdjustmentCommand(
    f.contexts.finance!,
    'leaveSource.month.propose',
    { ...proposal, postingMonth: '2035-03', idempotencyKey: randomUUID() }
  );
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(f.admin, 'leaveSource.month.approve', {
        id: alternative.id,
        version: 1,
        reason: 'Source maker must not review',
        confirmedPeriodOutsideSystem: true,
        idempotencyKey: randomUUID(),
      }),
    /original correction creator/i
  );
  await payrollAdjustmentCommand(
    f.contexts.finance!,
    'leaveSource.month.cancel',
    {
      id: alternative.id,
      version: 1,
      reason: 'Synthetic cancel',
      confirmedPeriodOutsideSystem: true,
      idempotencyKey: randomUUID(),
    }
  );
  const nextProposal = {
    ...proposal,
    postingMonth: '2035-02',
    reason: 'Synthetic reassignment',
    idempotencyKey: randomUUID(),
  };
  const next: any = await payrollAdjustmentCommand(
    f.admin,
    'leaveSource.month.propose',
    nextProposal
  );
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(f.admin, 'leaveSource.month.approve', {
        ...decision,
        id: next.id,
        version: next.version,
        idempotencyKey: randomUUID(),
      }),
    /independent/i
  );
  await payrollAdjustmentCommand(
    f.contexts.finance!,
    'leaveSource.month.approve',
    {
      ...decision,
      id: next.id,
      version: next.version,
      idempotencyKey: randomUUID(),
    }
  );
  const secondRev: any = await payrollAdjustmentCommand(
    f.contexts.finance!,
    'leaveSource.monthRevocation.propose',
    {
      assignmentId: next.id,
      version: 2,
      reason: 'Synthetic secondary request',
      confirmedPeriodOutsideSystem: true,
      idempotencyKey: randomUUID(),
    }
  );
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(f.admin, 'leaveSource.monthRevocation.approve', {
        id: secondRev.id,
        version: 1,
        reason: 'Cannot approve own original assignment',
        confirmedPeriodOutsideSystem: true,
        idempotencyKey: randomUUID(),
      }),
    /original assignment creator/i
  );
  await payrollAdjustmentCommand(
    f.contexts.finance!,
    'leaveSource.monthRevocation.cancel',
    {
      id: secondRev.id,
      version: 1,
      reason: 'Synthetic cancel',
      confirmedPeriodOutsideSystem: true,
      idempotencyKey: randomUUID(),
    }
  );
  const { hrAuditLog } = await import('../src/config/db/hr-core-schema');
  const logs = await db()
    .select()
    .from(hrAuditLog)
    .where(eq(hrAuditLog.companyId, f.company.id));
  for (const action of [
    'payroll-adjustment.leaveSource.monthRevocation.propose',
    'payroll-adjustment.leaveSource.monthRevocation.approve',
    'payroll-adjustment.leaveSource.monthRevocation.cancel',
  ])
    assert.ok(logs.some((x: any) => x.action === action));
  assert.equal(
    logs.filter(
      (x: any) =>
        x.action === 'payroll-adjustment.leaveSource.monthRevocation.approve'
    ).length,
    1
  );
  const moved: any = await getPayrollWindows(f.admin, {
    view: 'comparison',
    scope: 'management',
    postingMonth: '2035-02',
    settlementRepresentation: 'adjustments_v3',
  });
  assert.equal(moved.previous.state, 'empty');
  assert.equal(moved.current.netCents, -6000);
  assert.deepEqual(
    await readPublishedFinancialSnapshot(f.contexts.worker!, f.original.id),
    disclosed
  );
  const { hrLeaveSourceMonthRevocation } =
    await import('../src/config/db/hr-leave-source-month-schema');
  const revRows = await db()
    .select()
    .from(hrLeaveSourceMonthRevocation)
    .where(eq(hrLeaveSourceMonthRevocation.id, rev.id));
  assert.equal(revRows[0]?.status, 'approved');
  assert.equal(revRows[0]?.assignmentId, proposed.id);
  const historyDetail: any = await payrollAdjustmentCommand(
    f.admin,
    'leaveSource.detail',
    { id: draft.id }
  );
  assert.equal(historyDetail.monthHistory.length, 2);
  assert.ok(
    historyDetail.monthHistory.some(
      (h: any) => h.id === proposed.id && h.revoked
    ),
    JSON.stringify(historyDetail.monthHistory)
  );
  assert.equal(historyDetail.monthAssignment.id, next.id);

  const withdrawal = {
    id: pub.id,
    version: pub.version,
    reason: 'Synthetic withdrawal',
    idempotencyKey: randomUUID(),
  };
  await payrollAdjustmentCommand(
    f.admin,
    'leaveSource.publication.withdraw',
    withdrawal
  );
  assert.equal(
    await readPublishedFinancialSnapshot(f.contexts.worker!, f.original.id),
    null
  );
  const repub: any = await payrollAdjustmentCommand(
    f.admin,
    'leaveSource.publication.publish',
    { ...release, idempotencyKey: randomUUID() }
  );
  assert.notEqual(repub.id, pub.id);
  assert.equal(
    await readPublishedFinancialSnapshot(f.contexts.worker!, f.original.id),
    null
  );
  await payrollAdjustmentCommand(f.admin, 'financialSnapshot.publish', {
    ...financial,
    idempotencyKey: randomUUID(),
  });
  assert.equal(
    (await readPublishedFinancialSnapshot(f.contexts.worker!, f.original.id))
      ?.sources[0]?.publicationId,
    repub.id
  );
  const { createHmac } = await import('node:crypto');
  const { session } = await import('../src/config/db/schema');
  const { getAuth } = await import('../src/core/auth');
  const { GET } = await import('../src/routes/api/hr/payroll-windows');
  const token = randomUUID();
  await db()
    .insert(session)
    .values({
      id: token,
      token,
      userId: f.contexts.worker!.userId,
      expiresAt: new Date(Date.now() + 3600000),
    });
  const cookieName = (await (await getAuth()).$context).authCookies.sessionToken
    .name;
  const cookie = `${cookieName}=${encodeURIComponent(`${token}.${createHmac('sha256', process.env.AUTH_SECRET!).update(token).digest('base64')}`)}`;
  const params = new URLSearchParams({
    companyId: f.company.id,
    view: 'payroll',
    scope: 'mine',
    id: f.original.id,
    settlementRepresentation: 'published_financial_v4',
  });
  const response = await GET({
    request: new Request(
      `http://localhost:3000/api/hr/payroll-windows?${params}`,
      { headers: { cookie } }
    ),
  });
  assert.equal(response.status, 200);
  assert.equal(
    (await response.json()).data.publishedFinancialSnapshot.sources[0]
      .publicationId,
    repub.id
  );
  params.set('companyId', other.company.id);
  const forbidden = await GET({
    request: new Request(
      `http://localhost:3000/api/hr/payroll-windows?${params}`,
      { headers: { cookie } }
    ),
  });
  assert.notEqual(forbidden.status, 200);

  // Withdraw after the employee snapshot has been read, at its final SQL authorization.
  const client = db().$client as any;
  let interleaved = false;
  const transition = async () => {
    if (interleaved) return;
    interleaved = true;
    await payrollAdjustmentCommand(
      f.admin,
      'leaveSource.publication.withdraw',
      {
        id: repub.id,
        version: repub.version,
        reason: 'Synthetic concurrent withdrawal',
        idempotencyKey: randomUUID(),
      }
    );
  };
  const match = (query: string) =>
    query.toLowerCase().startsWith('select') &&
    query.includes('json_each') &&
    query.includes('hr_leave_source_publication') &&
    query.includes('hr_payroll_publication');
  if (process.env.HR_ROSTER_INTEGRATION_D1 === '1') {
    const prepare = client.prepare;
    client.prepare = function (query: string) {
      const statement = prepare.call(client, query);
      if (!match(query)) return statement;
      const wrap = (target: any): any =>
        new Proxy(target, {
          get(o, p) {
            if (p === 'bind') return (...args: any[]) => wrap(o.bind(...args));
            if (p === 'raw' || p === 'all')
              return async (...args: any[]) => {
                await transition();
                return o[p](...args);
              };
            const v = o[p];
            return typeof v === 'function' ? v.bind(o) : v;
          },
        });
      return wrap(statement);
    };
    try {
      await assert.rejects(
        () =>
          f.windowsGet(f.contexts.worker!, {
            view: 'payroll',
            scope: 'mine',
            id: f.original.id,
            settlementRepresentation: 'published_financial_v4',
          }),
        /changed/i
      );
    } finally {
      client.prepare = prepare;
    }
  } else {
    const execute = client.execute;
    client.execute = async function (query: any) {
      const statement = typeof query === 'string' ? query : query.sql;
      if (typeof statement === 'string' && match(statement)) await transition();
      return execute.call(this, query);
    };
    try {
      await assert.rejects(
        () =>
          f.windowsGet(f.contexts.worker!, {
            view: 'payroll',
            scope: 'mine',
            id: f.original.id,
            settlementRepresentation: 'published_financial_v4',
          }),
        /changed/i
      );
    } finally {
      client.execute = execute;
    }
  }
  assert.equal(interleaved, true);

  const detail: any = await payrollAdjustmentCommand(
    f.admin,
    'leaveSource.detail',
    { id: draft.id }
  );
  assert.equal(detail.status, 'approved');
  await assert.rejects(
    () =>
      payrollAdjustmentCommand(f.admin, 'leaveSource.draft.cancel', {
        id: draft.id,
        version: draft.version,
        reason: 'cannot cancel',
        idempotencyKey: randomUUID(),
      }),
    /changed/i
  );
  const { hrLeaveSourceCorrection } =
    await import('../src/config/db/hr-leave-source-correction-schema');
  const [correction] = await db()
    .select()
    .from(hrLeaveSourceCorrection)
    .where(eq(hrLeaveSourceCorrection.id, draft.id));
  const { sourcePostingAtoms } =
    await import('../src/modules/hr/payroll-adjustments/source-posting-proof');
  sourcePostingAtoms({
    posting,
    correction,
    baseline: baseline.atoms,
    originalFingerprint: baseline.originalFingerprint,
    companyId: f.company.id,
    personId: f.person.id,
    payrollId: f.original.id,
    lineageId: posting.lineageId,
  });
  const original = await loadOriginal(f.admin, f.original.id);
  const settlement = await captureSettlement(f.admin, original.lineage!);
  assert.equal(settlement.point.recoverableCents, 6000);
  assert.equal(settlement.point.paidCents, 100000);
  assert.equal((await f.payrollRow()).paidCents, 100000);
  const sourceCashReturn = (ctx: any, action: string, input: any) =>
    payrollAdjustmentCommand(ctx, action, input);
  const { singaporeToday } = await import('../src/modules/hr/core');
  const refund = {
    postingId: posting.id,
    lineageVersion: 1,
    amountCents: 6001,
    occurredOn: singaporeToday(),
    method: 'cash',
    reference: 'Synthetic actual receipt',
    reason: 'Actual money received',
    idempotencyKey: randomUUID(),
  };
  await assert.rejects(
    () =>
      sourceCashReturn(f.contexts.worker!, 'cashReturn.source.create', refund),
    /permission|authorized|access/i
  );
  await assert.rejects(
    () => sourceCashReturn(f.admin, 'cashReturn.source.create', refund),
    /exceeds/i
  );
  refund.amountCents = 4000;
  refund.idempotencyKey = randomUUID();
  const received: any = await sourceCashReturn(
    f.admin,
    'cashReturn.source.create',
    refund
  );
  assert.deepEqual(
    await sourceCashReturn(f.admin, 'cashReturn.source.create', refund),
    received
  );
  const postReturnComparison: any = await getPayrollWindows(f.admin, {
    view: 'comparison',
    scope: 'management',
    postingMonth: '2035-01',
    settlementRepresentation: 'adjustments_v3',
  });
  assert.equal(postReturnComparison.current.reason, 'source_unsupported');
  assert.equal(postReturnComparison.current.netCents, null);
  const afterReturn = await loadOriginal(f.admin, f.original.id);
  assert.equal(
    (await captureSettlement(f.admin, afterReturn.lineage!)).point
      .recoverableCents,
    2000
  );
  const afterReturnDetail: any = await payrollAdjustmentCommand(
    f.admin,
    'leaveSource.detail',
    { id: draft.id }
  );
  assert.equal(afterReturnDetail.postingId, posting.id);
  assert.equal(afterReturnDetail.currentSettlement.recoverableCents, 2000);
  assert.equal(afterReturnDetail.sourceReturns[0].id, received.id);
  const reversal = {
    id: received.id,
    version: 1,
    lineageVersion: 2,
    occurredOn: singaporeToday(),
    reason: 'Recorded receipt was mistaken',
    idempotencyKey: randomUUID(),
  };
  await sourceCashReturn(f.admin, 'cashReturn.source.reverse', reversal);
  const afterReverse = await loadOriginal(f.admin, f.original.id);
  assert.equal(
    (await captureSettlement(f.admin, afterReverse.lineage!)).point
      .recoverableCents,
    6000
  );
  await sourceCashReturn(f.admin, 'cashReturn.source.create', {
    ...refund,
    amountCents: 6000,
    lineageVersion: 3,
    idempotencyKey: randomUUID(),
  });
  const fullyReturned = await loadOriginal(f.admin, f.original.id);
  const completed = await captureSettlement(f.admin, fullyReturned.lineage!);
  assert.equal(completed.point.recoverableCents, 0);
  assert.equal(completed.point.returnedCents, 6000);
  assert.equal((await f.payrollRow()).paidCents, 100000);
});
