import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { and, eq } from 'drizzle-orm';

const state = JSON.parse(await readFile('work/browser-all/state.json', 'utf8'));
const evidence = JSON.parse(
  await readFile(
    process.env.HR_BROWSER_EVIDENCE || 'work/browser-all/evidence.json',
    'utf8'
  )
);
const negatives = JSON.parse(
  await readFile('work/browser-all/negatives.json', 'utf8')
);
const { db } = await import('../../src/core/db');
const core = await import('../../src/config/db/hr-core-schema');
const ops = await import('../../src/config/db/hr-operations-schema');
const { hrAgentProposal } = await import('../../src/config/db/hr-agent-schema');
const { hrOnboardingDraft } =
  await import('../../src/config/db/hr-onboarding-schema');
const { AGENT_ACTIONS } = await import('../../src/server/hr/agent-catalog');
const tables: Record<string, any> = {
  person: core.hrPerson,
  application: core.hrApplication,
  task: core.hrTask,
  site: core.hrSite,
  assignment: core.hrAssignment,
  employment: core.hrEmployment,
  record: core.hrRecord,
  tag: core.hrTag,
  member: core.hrMembership,
  timesheet: ops.hrTimesheet,
  advance: ops.hrAdvance,
  payroll: ops.hrPayroll,
  allocation: ops.hrAllocation,
  payment: ops.hrPayment,
  onboarding: hrOnboardingDraft,
};
const [company] = await db()
  .select()
  .from(core.hrCompany)
  .where(eq(core.hrCompany.id, state.companyId));
assert.equal(company.name, state.companyName);
async function get(table: any, id: string) {
  const [row] = await db()
    .select()
    .from(table)
    .where(and(eq(table.companyId, state.companyId), eq(table.id, id)));
  assert.ok(row, 'Missing QA source row ' + id);
  return row;
}
assert.equal(evidence.results.length, state.cases.length);
assert.equal(evidence.permissionChecks.length, state.denials.length);
assert.deepEqual(
  [...new Set(evidence.results.map((r: any) => r.action))].sort(),
  Object.keys(AGENT_ACTIONS)
    .filter((action) => !action.startsWith('notification.'))
    .sort()
);
const verified = [];
for (const c of state.cases) {
  const result = evidence.results.find((r: any) => r.index === c.index);
  assert.ok(result);
  assert.ok(
    result.previewVerified &&
      result.buttonClicked &&
      result.sourceClicked &&
      result.confirmationRemoved
  );
  const proposal = await get(hrAgentProposal, c.proposalId);
  assert.equal(proposal.status, 'completed');
  assert.equal(
    proposal.userId,
    state.actors.find((a: any) => a.role === c.role).id
  );
  const stored = JSON.parse(proposal.resultJson);
  assert.deepEqual(stored.reference, result.source);
  assert.equal(stored.reference.type, c.type);
  const source = await get(tables[c.type], stored.id);
  if (source.personId && c.type !== 'onboarding')
    assert.equal(source.personId, c.personId);
  const audit = await db()
    .select()
    .from(core.hrAuditLog)
    .where(
      and(
        eq(core.hrAuditLog.companyId, state.companyId),
        eq(core.hrAuditLog.entityId, c.proposalId)
      )
    );
  assert.equal(
    audit.filter((a: any) => a.action === 'agent.action_confirmed').length,
    1,
    'One audit per actual button click'
  );
  if (c.action === 'person.save') assert.equal(source.occupation, c.key);
  if (c.action === 'application.save') assert.equal(source.employerName, c.key);
  if (c.action === 'application.transition')
    assert.equal(source.status, 'submitted');
  if (c.action === 'application.extendIpa')
    assert.equal(source.ipaExpiry, '2026-12-01');
  if (c.action === 'task.save' || c.action === 'record.save')
    assert.equal(source.title, c.key);
  if (c.action === 'site.save' || c.action === 'tag.save')
    assert.equal(source.name, c.key);
  if (c.action === 'employment.save') assert.equal(source.employerName, c.key);
  if (c.action === 'person.tags.save') {
    const links = await db()
      .select()
      .from(core.hrPersonTag)
      .where(
        and(
          eq(core.hrPersonTag.companyId, state.companyId),
          eq(core.hrPersonTag.personId, c.personId)
        )
      );
    assert.deepEqual(
      links.filter((l: any) => l.active).map((l: any) => l.tagId),
      c.data.tagIds
    );
  }
  if (c.action === 'member.save') assert.equal(source.role, 'hr');
  if (c.action.startsWith('time.'))
    assert.equal(
      source.status,
      (
        {
          'time.save': 'draft',
          'time.submit': 'submitted',
          'time.approve': 'approved',
          'time.reject': 'rejected',
          'time.void': 'void',
        } as Record<string, string>
      )[c.action]
    );
  if (c.action === 'advance.create') {
    assert.equal(source.status, 'draft');
    assert.equal(source.amountCents, 5000);
  }
  if (c.action === 'advance.save') {
    assert.equal(source.status, 'draft');
    assert.equal(source.amountCents, 60000);
  }
  if (c.action === 'advance.void') assert.equal(source.status, 'void');
  if (c.action === 'advance.disburse') {
    assert.equal(source.kind, 'advance_disbursement');
    assert.equal(source.amountCents, 50000);
    assert.equal((await get(ops.hrAdvance, c.data.id)).status, 'disbursed');
  }
  if (c.action === 'advance.refund') {
    assert.equal(source.kind, 'advance_refund');
    assert.equal(source.amountCents, 10000);
    assert.equal((await get(ops.hrAdvance, c.data.id)).refundedCents, 10000);
  }
  if (c.action === 'payroll.create') assert.equal(source.grossCents, 100000);
  if (c.action === 'payroll.save') assert.equal(source.grossCents, 120000);
  if (c.action === 'payroll.allocate') {
    assert.equal(source.status, 'reserved');
    assert.equal(source.amountCents, 20000);
  }
  if (c.action === 'payroll.unallocate')
    assert.equal(source.status, 'reversed');
  if (c.action === 'payroll.approve') {
    assert.equal(source.status, 'approved');
    assert.equal(
      JSON.parse(source.snapshotJson).ruleReviewNote,
      c.data.ruleReviewNote
    );
  }
  if (c.action === 'payroll.void') assert.equal(source.status, 'void');
  if (c.action === 'payment.create') {
    assert.equal(source.kind, 'payroll_payment');
    assert.equal(source.amountCents, 30000);
    assert.equal((await get(ops.hrPayroll, c.data.payrollId)).paidCents, 30000);
  }
  if (c.action === 'payment.reverse') {
    assert.equal(source.kind, 'payroll_reversal');
    assert.equal((await get(ops.hrPayment, c.data.id)).status, 'reversed');
    assert.equal((await get(ops.hrPayroll, source.payrollId)).paidCents, 0);
  }
  if (c.action === 'onboarding.save') {
    assert.equal(source.status, 'draft');
    assert.equal(source.personId, null);
    assert.equal(source.applicationId, null);
    const draft = JSON.parse(source.dataJson);
    assert.equal(draft.person.fullName, c.hint);
    assert.deepEqual(draft.review, {
      identityConfirmed: false,
      applicationConfirmed: false,
      checklistConfirmed: false,
    });
  }
  verified.push({
    role: c.role,
    action: c.action,
    proposalId: c.proposalId,
    sourceType: c.type,
    resultId: stored.id,
    sourceCompanyVerified: true,
    oneConfirmationAudit: true,
    storedBehaviorVerified: true,
    sourceStatus: source.status,
  });
}
for (const n of negatives) {
  const p = await get(hrAgentProposal, n.proposalId);
  const expected = ['foreman-approved-void', 'stale-person'].includes(n.kind)
    ? 'failed'
    : 'cancelled';
  assert.equal(p.status, expected);
  assert.equal(p.resultJson, null);
  if (n.kind === 'foreman-approved-void')
    assert.equal((await get(ops.hrTimesheet, n.data.id)).status, 'approved');
  if (n.kind === 'stale-person')
    assert.equal(
      (await get(core.hrPerson, n.personId)).occupation,
      'QA NEG CONCURRENT CHANGE'
    );
  if (['role-binding', 'inactive-member'].includes(n.kind))
    assert.equal((await get(core.hrPerson, n.personId)).occupation, '');
}
const advances = await db()
  .select()
  .from(ops.hrAdvance)
  .where(eq(ops.hrAdvance.companyId, state.companyId));
assert.ok(!advances.some((a: any) => a.reason === 'QA NEG must not write'));
const tasks = await db()
  .select()
  .from(core.hrTask)
  .where(eq(core.hrTask.companyId, state.companyId));
assert.ok(
  !tasks.some((t: any) => t.title === 'QA NEG cancelled task must not exist')
);
const memberships = await db()
  .select()
  .from(core.hrMembership)
  .where(eq(core.hrMembership.companyId, state.companyId));
for (const actor of state.actors.filter((a: any) => a.role !== 'newmember')) {
  const m = memberships.find((m: any) => m.userId === actor.id);
  assert.equal(m.role, actor.role);
  assert.equal(m.active, true);
}
const proposalRows = await db()
  .select()
  .from(hrAgentProposal)
  .where(eq(hrAgentProposal.companyId, state.companyId));
assert.equal(
  proposalRows.filter((p: any) => p.status === 'completed').length,
  73
);
assert.equal(proposalRows.filter((p: any) => p.status === 'pending').length, 0);
const summary = {
  companyId: state.companyId,
  companyName: state.companyName,
  positiveVerified: verified.length,
  negativeVerified: negatives.length,
  rolesRestored: true,
  remainingPending: 0,
  proposalCounts: Object.fromEntries(
    ['completed', 'failed', 'cancelled'].map((s) => [
      s,
      proposalRows.filter((p: any) => p.status === s).length,
    ])
  ),
  verified,
};
await writeFile(
  process.env.HR_BROWSER_VERIFICATION ||
    'work/browser-all/backend-verification.json',
  JSON.stringify(summary, null, 2)
);
console.log(JSON.stringify({ ...summary, verified: undefined }));
