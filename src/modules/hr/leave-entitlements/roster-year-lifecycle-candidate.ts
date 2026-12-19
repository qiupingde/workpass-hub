import { and, eq, sql, type SQL } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import type { AtomicStep } from '@/core/db/atomic';
import { hrLeaveBalance } from '@/config/db/hr-leave-management-schema';
import type { HrContext } from '@/config/hr/types';

import { ledger } from '../leave-management/balances';
import { companyGuard } from '../leave-management/shared';
import { rosterYearCharges } from './roster-year-charges';

// Test-only tables: migration is explicitly under migrations/candidates.
const yearCase = sqliteTable('hr_leave_year_candidate', {
  requestId: text('request_id').primaryKey(),
  companyId: text('company_id').notNull(),
  personId: text('person_id').notNull(),
  policyKey: text('policy_key').notNull(),
  proofJson: text('proof_json').notNull(),
  state: text('state').notNull(),
});
const yearAllocation = sqliteTable('hr_leave_year_candidate_allocation', {
  requestId: text('request_id').notNull(),
  companyId: text('company_id').notNull(),
  balanceId: text('balance_id').notNull(),
  year: integer('year').notNull(),
  minutes: integer('minutes').notNull(),
});
type Segment = Parameters<typeof rosterYearCharges>[1][number];
type Allocation = { year: number; balanceId: string; minutes: number };
export type YearCandidateProof = {
  version: 1;
  attribution: 'natural_date' | 'business_date';
  segments: Segment[];
  allocations: Allocation[];
};
export function yearCandidateEnabled() {
  return (
    process.env.NODE_ENV === 'test' &&
    process.env.HR_ROSTER_YEAR_CANDIDATE === '1' &&
    process.env.HR_ROSTER_LEAVE_TEST_GATE === '1'
  );
}
function gate() {
  if (!yearCandidateEnabled())
    throw new Error('Roster year candidate is restricted to isolated tests.');
}
export function validateYearCandidateProof(proof: YearCandidateProof) {
  if (!proof || proof.version !== 1 || !Array.isArray(proof.allocations))
    throw new Error('Invalid candidate proof.');
  const years = rosterYearCharges(proof.attribution, proof.segments).years;
  if (
    proof.allocations.length !== years.length ||
    new Set(proof.allocations.map((a) => a.balanceId)).size !== years.length ||
    years.some(
      (y, i) =>
        !proof.allocations[i]?.balanceId ||
        proof.allocations[i].year !== y.year ||
        proof.allocations[i].minutes !== y.charge.requiredTicks
    )
  )
    throw new Error('Year allocation does not match source minutes.');
  return JSON.stringify(proof);
}
function frozenGuard(
  ctx: HrContext,
  requestId: string,
  personId: string,
  policyKey: string,
  proof: YearCandidateProof,
  state: string
) {
  const json = validateYearCandidateProof(proof),
    allocations = JSON.stringify(proof.allocations);
  return companyGuard(
    ctx,
    sql`exists(select 1 from ${yearCase} c where c.request_id=${requestId} and c.company_id=${ctx.companyId} and c.person_id=${personId} and c.policy_key=${policyKey} and c.proof_json=${json} and c.state=${state})
    and (select count(*) from ${yearAllocation} a where a.request_id=${requestId})=${proof.allocations.length}
    and not exists(select 1 from ${yearAllocation} a where a.request_id=${requestId} and (a.company_id<>${ctx.companyId} or not exists(select 1 from json_each(${allocations}) j where json_extract(j.value,'$.balanceId')=a.balance_id and json_extract(j.value,'$.year')=a.year and json_extract(j.value,'$.minutes')=a.minutes)))`,
    'Candidate allocation changed.'
  );
}
/** Build steps to embed in the same test transaction as request and source guards.
 * This is not wired to public commands; the caller must prove source provenance. */
export function candidateReserveSteps(
  ctx: HrContext,
  q: any,
  input: {
    requestId: string;
    personId: string;
    policyKey: string;
    proof: YearCandidateProof;
    sourceGuard: SQL;
  }
): AtomicStep[] {
  gate();
  const { requestId, personId, policyKey, proof, sourceGuard } = input,
    proofJson = validateYearCandidateProof(proof);
  const steps: AtomicStep[] = [
    companyGuard(ctx, sourceGuard, 'Candidate source changed.'),
    companyGuard(
      ctx,
      sql`not exists(select 1 from ${yearCase} where ${yearCase.requestId}=${requestId})`,
      'Candidate already exists.'
    ),
    q.insert(yearCase).values({
      requestId,
      companyId: ctx.companyId,
      personId,
      policyKey,
      proofJson,
      state: 'pending',
    }),
  ];
  for (const a of proof.allocations) {
    steps.push(
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveBalance} b where b.id=${a.balanceId} and b.company_id=${ctx.companyId} and b.person_id=${personId} and b.policy_key=${policyKey} and b.year=${a.year} and b.closed_at is null and b.granted_minutes+b.accrued_minutes+b.adjusted_minutes-b.used_minutes-b.reserved_minutes>=${a.minutes})`,
        'Insufficient or changed annual balance.'
      ),
      q
        .insert(yearAllocation)
        .values({ requestId, companyId: ctx.companyId, ...a }),
      q
        .update(hrLeaveBalance)
        .set({
          reservedMinutes: sql`${hrLeaveBalance.reservedMinutes}+${a.minutes}`,
          version: sql`${hrLeaveBalance.version}+1`,
          updatedAt: Date.now(),
        })
        .where(
          and(
            eq(hrLeaveBalance.id, a.balanceId),
            eq(hrLeaveBalance.companyId, ctx.companyId)
          )
        ),
      ledger(
        ctx,
        q,
        a.balanceId,
        `candidate-reserve:${requestId}:${a.year}`,
        'reserve',
        a.minutes,
        'Isolated year candidate',
        requestId
      )
    );
  }
  return [
    ...steps,
    frozenGuard(ctx, requestId, personId, policyKey, proof, 'pending'),
  ];
}
/** Build candidate transitions only. Caller must include role, request, source,
 * payroll and time guards in the same outer transaction before executing. */
export function candidateTransitionSteps(
  ctx: HrContext,
  q: any,
  input: {
    requestId: string;
    personId: string;
    policyKey: string;
    proof: YearCandidateProof;
    action: 'approve' | 'release' | 'revoke';
    sourceGuard: SQL;
    payrollGuard: SQL;
  }
): AtomicStep[] {
  gate();
  const {
    requestId,
    personId,
    policyKey,
    proof,
    action,
    sourceGuard,
    payrollGuard,
  } = input;
  if (!['approve', 'release', 'revoke'].includes(action))
    throw new Error('Invalid candidate action.');
  const from = action === 'revoke' ? 'approved' : 'pending',
    to =
      action === 'approve'
        ? 'approved'
        : action === 'release'
          ? 'released'
          : 'revoked';
  const steps: AtomicStep[] = [
    companyGuard(ctx, sourceGuard, 'Candidate source changed.'),
    companyGuard(ctx, payrollGuard, 'Candidate payroll is locked.'),
    frozenGuard(ctx, requestId, personId, policyKey, proof, from),
  ];
  for (const a of proof.allocations) {
    const used = action === 'revoke';
    steps.push(
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveBalance} b where b.id=${a.balanceId} and b.company_id=${ctx.companyId} and b.person_id=${personId} and b.policy_key=${policyKey} and b.year=${a.year} and b.closed_at is null and ${used ? sql`b.used_minutes>=${a.minutes}` : sql`b.reserved_minutes>=${a.minutes}`})`,
        'Annual candidate balance changed.'
      ),
      q
        .update(hrLeaveBalance)
        .set({
          reservedMinutes: sql`${hrLeaveBalance.reservedMinutes}-${used ? 0 : a.minutes}`,
          usedMinutes: sql`${hrLeaveBalance.usedMinutes}+${action === 'approve' ? a.minutes : action === 'revoke' ? -a.minutes : 0}`,
          version: sql`${hrLeaveBalance.version}+1`,
          updatedAt: Date.now(),
        })
        .where(
          and(
            eq(hrLeaveBalance.id, a.balanceId),
            eq(hrLeaveBalance.companyId, ctx.companyId)
          )
        ),
      ledger(
        ctx,
        q,
        a.balanceId,
        `candidate-${action}:${requestId}:${a.year}`,
        action,
        a.minutes,
        'Isolated year candidate',
        requestId
      )
    );
  }
  steps.push(
    q
      .update(yearCase)
      .set({ state: to })
      .where(
        and(
          eq(yearCase.requestId, requestId),
          eq(yearCase.companyId, ctx.companyId)
        )
      )
  );
  return steps;
}
