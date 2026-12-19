import assert from 'node:assert/strict';
import { test } from 'node:test';

// Establish the isolated test database before importing payroll services.
const { db } = await import('./helpers/hr-roster-fixture');
const { eq } = await import('drizzle-orm');
const { hrLeaveRequest } = await import('../src/config/db/hr-leave-schema');
const {
  hrLeavePolicy,
  hrLeaveBalance,
  hrLeaveManagedRequest,
  hrLeaveApprovalTask,
  hrLeaveSegment,
} = await import('../src/config/db/hr-leave-management-schema');
const { hrLeaveSourceCorrection } =
  await import('../src/config/db/hr-leave-source-correction-schema');
const { hrLeaveSourcePosting } =
  await import('../src/config/db/hr-leave-source-posting-schema');
const { hrPayrollLineage, hrPayrollObligation } =
  await import('../src/config/db/hr-payroll-adjustment-schema');
const { captureSettlement } =
  await import('../src/modules/hr/payroll-adjustments/financial');
const { adjustmentRootFixture } =
  await import('./helpers/hr-payroll-adjustment-root-fixture');
const { previewLateUnpaidValuation } =
  await import('../src/modules/hr/payroll-adjustments/late-leave-valuation');
const { loadOriginal } =
  await import('../src/modules/hr/payroll-adjustments/original');
const { sourcePostingAtoms } =
  await import('../src/modules/hr/payroll-adjustments/source-posting-proof');
const { hash } = await import('../src/modules/hr/payroll-adjustments/shared');

test('source posting proof preserves frozen original and binds added leave, actor, tenant and amounts', async () => {
  const f = await adjustmentRootFixture({ unpaidRateCents: 750 });
  const original = await loadOriginal(f.admin, f.original.id);
  const requestId = 'synthetic-request';
  const segments = [{ date: '2030-09-10', startMinute: 540, endMinute: 1020 }];
  const estimate = await previewLateUnpaidValuation(
    f.admin,
    f.original.id,
    requestId,
    segments
  );
  const { original: _original, ledger: _ledger, ...savedEstimate } = estimate;
  const snapshot = {
    kind: 'late_leave',
    request: {
      id: requestId,
      personId: f.person.id,
      status: 'pending',
      leaveType: 'unpaid',
    },
    payrolls: [{ id: f.original.id }],
    estimate: { ...savedEstimate, guards: undefined, segments },
  };
  // The persisted projection has no executable functions.
  const frozen = JSON.parse(JSON.stringify(snapshot));
  const correction: any = {
    id: 'correction',
    companyId: f.company.id,
    personId: f.person.id,
    requestId,
    kind: 'late_leave',
    createdBy: 'creator',
    sourceFingerprint: hash(frozen),
    snapshotJson: JSON.stringify(frozen),
  };
  const before = {
    earnedCents: 100000,
    settledAdvanceCents: 0,
    targetNetCents: 100000,
    paidCents: 0,
    returnedCents: 0,
    netCashCents: 0,
    payableCents: 100000,
    bankReservedCents: 0,
    recoverableCents: 0,
    obligations: [
      {
        id: 'obligation',
        payrollId: f.original.id,
        balanceCents: 100000,
        releasedCents: 0,
      },
    ],
  };
  const after = {
    ...before,
    earnedCents: 94000,
    targetNetCents: 94000,
    payableCents: 94000,
    obligations: [
      {
        id: 'obligation',
        payrollId: f.original.id,
        balanceCents: 94000,
        releasedCents: 6000,
      },
    ],
  };
  const posting: any = {
    companyId: f.company.id,
    personId: f.person.id,
    payrollId: f.original.id,
    lineageId: 'lineage',
    correctionId: correction.id,
    requestId,
    originalFingerprint: original.originalFingerprint,
    targetFingerprint: estimate.targetValuationFingerprint,
    targetAtomsJson: JSON.stringify(estimate.targetAtoms),
    signedDeltaCents: -6000,
    reviewerId: 'independent-reviewer',
    approvedAt: Date.now(),
    lineageVersion: 1,
    beforeJson: JSON.stringify(before),
    afterJson: JSON.stringify(after),
  };
  const context = {
    posting,
    correction,
    baseline: original.atoms,
    originalFingerprint: original.originalFingerprint,
    companyId: f.company.id,
    personId: f.person.id,
    payrollId: f.original.id,
    lineageId: 'lineage',
  };
  assert.deepEqual(sourcePostingAtoms(context), estimate.targetAtoms);
  for (const changed of [
    { ...posting, companyId: 'other' },
    { ...posting, personId: 'other' },
    { ...posting, reviewerId: 'creator' },
    { ...posting, signedDeltaCents: -5999 },
    { ...posting, targetFingerprint: '0'.repeat(64) },
  ])
    assert.throws(
      () => sourcePostingAtoms({ ...context, posting: changed }),
      /cannot be verified/i
    );
  const changedTarget = structuredClone(estimate.targetAtoms);
  changedTarget.at(-1)!.allocatedCents = 5000;
  assert.throws(
    () =>
      sourcePostingAtoms({
        ...context,
        posting: { ...posting, targetAtomsJson: JSON.stringify(changedTarget) },
      }),
    /cannot be verified/i
  );
  const changedBaseline = structuredClone(original.atoms);
  changedBaseline[0]!.allocatedCents++;
  assert.throws(
    () => sourcePostingAtoms({ ...context, baseline: changedBaseline }),
    /cannot be verified/i
  );

  // Simulate the state an eventual atomic posting must create. This tests the
  // reader only; it does not claim that an approval endpoint exists.
  const now = Date.now(),
    policyId = 'synthetic-policy',
    balanceId = 'synthetic-balance';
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
    createdBy: 'creator',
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
    userId: 'synthetic-applicant',
    leaveType: 'unpaid',
    startOn: '2030-09-10',
    endOn: '2030-09-10',
    reason: 'synthetic',
    status: 'approved',
    reviewedBy: posting.reviewerId,
    reviewedAt: now,
    version: 2,
    createdAt: now,
    updatedAt: now,
  });
  await db().insert(hrLeaveManagedRequest).values({
    requestId,
    companyId: f.company.id,
    policyId,
    policyKey: policyId,
    policyName: 'synthetic',
    balanceId,
    currentStep: 0,
    stepCount: 1,
    durationMinutes: 480,
    unit: 'day',
    year: 2030,
    snapshotJson: '{}',
  });
  await db().insert(hrLeaveApprovalTask).values({
    id: 'task',
    companyId: f.company.id,
    requestId,
    stepIndex: 0,
    userId: posting.reviewerId,
    userName: 'synthetic',
    selectorKind: 'users',
    decision: 'approved',
  });
  await db()
    .insert(hrLeaveSegment)
    .values({
      id: 'segment',
      companyId: f.company.id,
      requestId,
      ...segments[0]!,
      chargeMinutes: 480,
    });
  await db()
    .insert(hrLeaveSourceCorrection)
    .values({
      ...correction,
      status: 'draft',
      reason: 'synthetic',
      version: 1,
      revocationId: null,
      createdAt: now,
      updatedAt: now,
      cancelledAt: null,
      cancelledBy: null,
      cancelReason: null,
    });
  await db().insert(hrPayrollLineage).values({
    id: 'lineage',
    companyId: f.company.id,
    personId: f.person.id,
    originalPayrollId: f.original.id,
    originalFingerprint: original.originalFingerprint,
    earnedCents: 94000,
    settledAdvanceCents: original.payroll.allocatedCents,
    returnedCents: 0,
    recoverableCents: 0,
    valuationsJson: posting.targetAtomsJson,
    version: 1,
    createdAt: now,
    updatedAt: now,
    createdBy: posting.reviewerId,
  });
  await db().insert(hrPayrollObligation).values({
    id: 'obligation',
    companyId: f.company.id,
    personId: f.person.id,
    lineageId: 'lineage',
    payrollId: f.original.id,
    caseId: null,
    sequence: 0,
    balanceCents: 94000,
    releasedCents: 6000,
    version: 2,
    createdAt: now,
    updatedAt: now,
    createdBy: posting.reviewerId,
  });
  await db()
    .insert(hrLeaveSourcePosting)
    .values({ id: 'posting', ...posting });
  const loaded = await loadOriginal(f.admin, f.original.id);
  assert.equal(loaded.currentAtoms.length, estimate.targetAtoms.length);
  assert.equal(
    (await captureSettlement(f.admin, loaded.lineage!)).point.payableCents,
    94000
  );
  await db()
    .update(hrLeaveSegment)
    .set({ endMinute: 960 })
    .where(eq(hrLeaveSegment.id, 'segment'));
  await assert.rejects(
    () => loadOriginal(f.admin, f.original.id),
    /cannot be verified/i
  );
  await db()
    .update(hrLeaveSegment)
    .set({ endMinute: 1020 })
    .where(eq(hrLeaveSegment.id, 'segment'));
  await db()
    .update(hrLeaveApprovalTask)
    .set({ decision: 'pending' })
    .where(eq(hrLeaveApprovalTask.id, 'task'));
  await assert.rejects(
    () => loadOriginal(f.admin, f.original.id),
    /cannot be verified/i
  );
});
