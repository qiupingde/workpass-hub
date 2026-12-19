import { and, desc, eq, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { guard, type AtomicStep } from '@/core/db/atomic';
import { hrCompany, hrPerson, hrTimeline } from '@/config/db/hr-core-schema';
import { hrLeaveRevocation as revocations } from '@/config/db/hr-leave-entitlement-schema';
import {
  hrLeaveBalance,
  hrLeaveManagedRequest,
  hrLeavePolicy,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type {
  EntitlementQuantity,
  LeaveRevocation,
} from '@/config/hr/leave-entitlements';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { auditEvent } from '../core';
import { ledger } from '../leave-management/balances';
import { isolatedRosterIntegrationEnabled } from '../leave-management/roster-integration-gate';
import {
  parseRosterSnapshot,
  rosterSnapshotMatchesSegments,
} from '../leave-management/roster-snapshot';
import { payrollClaimRangeClear } from '../operations/time-adoption';
import {
  leavePayrollClear,
  payrollLeaveActualDatesClear,
} from '../payroll-settlement/leave-adoption';
import {
  payrollCoverageDatesClear,
  payrollCoverageRangeClear,
} from '../payroll-windows/protection';
import { readBatch } from '../read-batch';
import { prepareFundingTransition } from './funding';
import { leaveRevocationFields } from './leave-projection';
import { persist, previous } from './persistence';
import {
  candidateTransitionSteps,
  yearCandidateEnabled,
  type YearCandidateProof,
} from './roster-year-lifecycle-candidate';
import {
  accountRow,
  canManage,
  clock,
  current,
  entitlementGuard,
  HrError,
  id,
  key,
  manager,
  pageResult,
  paging,
  readPerson,
  reason,
  version,
  type PolicyRow,
} from './shared';
import { accountBump, event, grantSteps, loadState } from './state';

type RevocationRow = typeof revocations.$inferSelect;
async function rosterProof(
  ctx: HrContext,
  managed: typeof hrLeaveManagedRequest.$inferSelect | undefined,
  rosterV2: boolean
) {
  if (!managed || managed.calculationMode === 'fixed') return undefined;
  if (
    managed.calculationMode !== 'roster' ||
    !rosterV2 ||
    !isolatedRosterIntegrationEnabled()
  )
    throw new HrError('Update your client to review this leave request.', 409);
  try {
    parseRosterSnapshot(JSON.parse(managed.snapshotJson).segmentSnapshot);
  } catch {
    throw new HrError(
      'Leave time segments are incomplete or inconsistent. Contact HR to review the request.',
      409
    );
  }
  const condition = rosterSnapshotMatchesSegments(
    ctx.companyId,
    managed.requestId,
    managed.snapshotJson
  );
  const [valid] = await db()
    .select({ id: hrCompany.id })
    .from(hrCompany)
    .where(and(eq(hrCompany.id, ctx.companyId), condition))
    .limit(1);
  if (!valid)
    throw new HrError(
      'Leave time segments are incomplete or inconsistent. Contact HR to review the request.',
      409
    );
  return guard({
    table: hrCompany,
    column: 'timezone',
    where: eq(hrCompany.id, ctx.companyId),
    require: condition,
    message:
      'Leave time segments are incomplete or inconsistent. Contact HR to review the request.',
  });
}
/** Privacy-minimal, current-access projection for the in-app inbox. */
export async function revocationInboxCandidates(
  ctx: HrContext,
  rosterV2 = false
): Promise<
  Array<{
    sourceId: string;
    personId: string;
    name: string;
    startOn: string;
    status: string;
    updatedAt: number;
    version: number;
    calculationMode?: 'roster';
  }>
> {
  const review = canManage(ctx)
    ? and(
        eq(revocations.status, 'pending'),
        sql`${revocations.requestedBy} <> ${ctx.userId}`,
        ctx.personId ? sql`${revocations.personId} <> ${ctx.personId}` : sql`1`,
        eq(hrLeaveRequest.status, 'approved'),
        sql`${hrLeaveRequest.version} = ${revocations.requestVersion}`
      )
    : sql`0`;
  const own =
    ctx.personId && ctx.permissions.includes('self.read')
      ? and(
          eq(revocations.personId, ctx.personId),
          sql`${revocations.status} in ('approved', 'rejected')`,
          sql`${revocations.updatedAt} >= ${Date.now() - 30 * 86400000}`
        )
      : sql`0`;
  const rows = await db()
    .select({
      sourceId: revocations.id,
      personId: revocations.personId,
      name: hrPerson.fullName,
      startOn: hrLeaveRequest.startOn,
      status: revocations.status,
      updatedAt: revocations.updatedAt,
      version: revocations.version,
      requestId: revocations.requestId,
      unsupportedMode: sql<number>`exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${hrLeaveRequest.id} and m.calculation_mode<>'fixed')`,
    })
    .from(revocations)
    .innerJoin(
      hrLeaveRequest,
      and(
        eq(hrLeaveRequest.id, revocations.requestId),
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.personId, revocations.personId)
      )
    )
    .innerJoin(
      hrPerson,
      and(
        eq(hrPerson.id, revocations.personId),
        eq(hrPerson.companyId, ctx.companyId)
      )
    )
    .where(and(eq(revocations.companyId, ctx.companyId), or(review, own)))
    .orderBy(desc(revocations.updatedAt), desc(revocations.id))
    .limit(200);
  for (const row of rows.filter((item: any) => Number(item.unsupportedMode))) {
    const [managed] = await db()
      .select()
      .from(hrLeaveManagedRequest)
      .where(
        and(
          eq(hrLeaveManagedRequest.companyId, ctx.companyId),
          eq(hrLeaveManagedRequest.requestId, row.requestId)
        )
      )
      .limit(1);
    await rosterProof(ctx, managed, rosterV2);
  }
  return rows.map(
    ({ unsupportedMode, requestId: _requestId, ...row }: any) => ({
      ...row,
      ...(Number(unsupportedMode)
        ? { calculationMode: 'roster' as const }
        : {}),
    })
  );
}

async function leaveRow(ctx: HrContext, value: string) {
  const [r] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.id, value)
      )
    );
  if (!r) throw new HrError('Leave request was not found.', 404);
  return r;
}
export async function prepareRevocationRefund(
  ctx: HrContext,
  request: typeof hrLeaveRequest.$inferSelect,
  rosterV2 = false
) {
  const [managed] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(
      and(
        eq(hrLeaveManagedRequest.companyId, ctx.companyId),
        eq(hrLeaveManagedRequest.requestId, request.id)
      )
    );
  const sourceGuard = await rosterProof(ctx, managed, rosterV2);
  const now = await clock(ctx);
  let refund: EntitlementQuantity | null = null,
    destination: LeaveRevocation['refundDestination'] = 'none',
    expired = 0,
    build = (q: any): AtomicStep[] => [];
  let refundDates: string[] = [];
  const yearCandidate = managed
    ? (JSON.parse(managed.snapshotJson).yearCandidate as
        | YearCandidateProof
        | undefined)
    : undefined;
  if (yearCandidate) {
    if (!managed || !yearCandidateEnabled() || !rosterV2)
      throw new HrError('Cross-year candidate is unavailable.', 409);
    const total = yearCandidate.allocations.reduce(
      (sum, a) => sum + a.minutes,
      0
    );
    if (total !== managed.durationMinutes)
      throw new HrError('Cross-year funding is inconsistent.', 409);
    refund = { unit: 'minute', ticksPerUnit: 1, ticks: total };
    destination = 'legacy_balance';
    refundDates = yearCandidate.segments.map((segment) => segment.date);
    build = (q) =>
      candidateTransitionSteps(ctx, q, {
        requestId: request.id,
        personId: request.personId,
        policyKey: managed.policyKey,
        proof: yearCandidate,
        action: 'revoke',
        sourceGuard: rosterSnapshotMatchesSegments(
          ctx.companyId,
          request.id,
          managed.snapshotJson
        ),
        payrollGuard: leavePayrollClear(ctx, request.id),
      });
  } else if (managed?.fundingKind === 'entitlement_lots') {
    const p = await prepareFundingTransition(ctx, request.id, 'reverse_used');
    refund = { unit: p.unit, ticksPerUnit: p.ticksPerUnit, ticks: p.total };
    destination = 'original_lots';
    expired = p.expiredRefundTicks;
    build = p.build;
    refundDates = [now.today];
  } else if (managed?.balanceId) {
    // Use the original frozen request terms, never today's policy revision.
    const unlimited =
      JSON.parse(managed.snapshotJson).definition?.quotaMode === 'unlimited';
    const [balance] = await db()
      .select()
      .from(hrLeaveBalance)
      .where(
        and(
          eq(hrLeaveBalance.companyId, ctx.companyId),
          eq(hrLeaveBalance.id, managed.balanceId)
        )
      );
    if (!balance || balance.usedMinutes < managed.durationMinutes)
      throw new HrError('The original used leave balance changed.', 409);
    if (
      unlimited &&
      (balance.closedAt !== null ||
        balance.grantedMinutes !== 0 ||
        balance.accruedMinutes !== 0 ||
        balance.adjustedMinutes !== 0)
    )
      throw new HrError(
        'Unlimited leave usage ledger cannot contain quota grants or transfers.',
        409
      );
    const amount = managed.durationMinutes;
    refund = unlimited
      ? null
      : { unit: 'minute', ticksPerUnit: 1, ticks: amount };
    destination = unlimited
      ? 'none'
      : balance.closedToAccountId
        ? 'closed_legacy_account'
        : 'legacy_balance';
    const base = (q: any): AtomicStep[] => [
      entitlementGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveBalance} where ${hrLeaveBalance.companyId}=${ctx.companyId} and ${hrLeaveBalance.id}=${balance.id} and ${hrLeaveBalance.version}=${balance.version} and ${hrLeaveBalance.usedMinutes}>=${amount} ${unlimited ? sql`and ${hrLeaveBalance.grantedMinutes}=0 and ${hrLeaveBalance.accruedMinutes}=0 and ${hrLeaveBalance.adjustedMinutes}=0 and ${hrLeaveBalance.closedAt} is null` : sql``})`
      ),
      q
        .update(hrLeaveBalance)
        .set({
          usedMinutes: sql`${hrLeaveBalance.usedMinutes}-${amount}`,
          adjustedMinutes: sql`${hrLeaveBalance.adjustedMinutes}-${balance.closedToAccountId ? amount : 0}`,
          version: balance.version + 1,
          updatedAt: Date.now(),
        })
        .where(eq(hrLeaveBalance.id, balance.id)),
      ledger(
        ctx,
        q,
        balance.id,
        `revoke-use:${request.id}`,
        'reverse_used',
        amount,
        'Approved whole-leave revocation',
        request.id
      ),
      balance.closedToAccountId &&
        ledger(
          ctx,
          q,
          balance.id,
          `revoke-transfer:${request.id}`,
          'transfer_out',
          -amount,
          'Refund routed to the closed account successor',
          request.id
        ),
    ];
    if (balance.closedToAccountId) {
      const account = await accountRow(ctx, balance.closedToAccountId),
        closure = JSON.parse(balance.closureSnapshotJson!),
        [policy] = await db()
          .select()
          .from(hrLeavePolicy)
          .where(
            and(
              eq(hrLeavePolicy.companyId, ctx.companyId),
              eq(hrLeavePolicy.id, closure.targetPolicyId)
            )
          );
      if (
        !policy ||
        account.personId !== request.personId ||
        account.unit !== 'minute' ||
        account.legacyPolicyKey !== managed.policyKey
      )
        throw new HrError('The closed legacy refund destination changed.', 409);
      const state = await loadState(ctx, request.personId, policy as PolicyRow);
      if (state.accountId !== account.id)
        throw new HrError('The closed legacy refund destination changed.', 409);
      expired = closure.expiresOn && closure.expiresOn < now.today ? amount : 0;
      refundDates = [now.today, closure.validFrom];
      const lotId = getUuid();
      build = (q) => [
        ...base(q),
        ...accountBump(ctx, account, q),
        ...grantSteps(ctx, state, q, [
          {
            id: lotId,
            ticks: amount,
            validFrom: closure.validFrom,
            expiresOn: closure.expiresOn,
            sourceKind: 'legacy_refund',
            sourceClaimKey: `legacy_refund:${request.id}`,
            source: {
              requestId: request.id,
              legacyBalanceId: balance.id,
              transferId: closure.transferId,
            },
            reason: 'Approved whole-leave revocation',
            applicabilityBasis: 'Original legacy transfer refund terms',
            expiredTicks: expired,
            skipCycle: expired > 0,
            requestId: request.id,
            transferId: closure.transferId,
          },
        ]),
      ];
    } else build = base;
  }
  const payrollCondition = sql`${payrollCoverageRangeClear(ctx, sql`${request.personId}`, sql`${request.startOn}`, sql`${request.endOn}`)} and ${payrollCoverageDatesClear(ctx, request.personId, sql`${JSON.stringify(refundDates)}`)} and ${payrollClaimRangeClear(ctx, sql`${request.personId}`, sql`${request.startOn}`, sql`${request.endOn}`)} ${sourceGuard ? sql`and ${leavePayrollClear(ctx, request.id)}` : sql``}`;
  const [locked] = await db()
    .select({ id: hrLeaveRequest.id })
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.id, request.id),
        eq(hrLeaveRequest.companyId, ctx.companyId),
        sql`not (${payrollCondition})`
      )
    )
    .limit(1);
  return {
    managed,
    now,
    refund,
    destination,
    expired,
    sourceGuard,
    blockers: locked
      ? [
          'Approved payroll must be resolved before revoking this leave or refunding its funding.',
        ]
      : [],
    build: (q: any) => [
      sourceGuard,
      entitlementGuard(
        ctx,
        payrollCondition,
        'Approved payroll must be resolved before revoking this leave or refunding its funding.'
      ),
      ...build(q),
    ],
  };
}
async function revocationRow(ctx: HrContext, value: unknown) {
  const [r] = await db()
    .select()
    .from(revocations)
    .where(
      and(
        eq(revocations.companyId, ctx.companyId),
        eq(revocations.id, id.parse(value))
      )
    );
  if (!r) throw new HrError('Leave revocation was not found.', 404);
  readPerson(ctx, r.personId);
  return r as RevocationRow;
}
export async function checkRevocationReplay(
  ctx: HrContext,
  resultId: string,
  rosterV2: boolean
) {
  const [managed] = await db()
    .select({ managed: hrLeaveManagedRequest })
    .from(revocations)
    .innerJoin(
      hrLeaveManagedRequest,
      and(
        eq(hrLeaveManagedRequest.requestId, revocations.requestId),
        eq(hrLeaveManagedRequest.companyId, ctx.companyId)
      )
    )
    .where(
      and(
        eq(revocations.companyId, ctx.companyId),
        eq(revocations.id, resultId)
      )
    )
    .limit(1);
  if (managed?.managed) await rosterProof(ctx, managed.managed, rosterV2);
}
interface ReadContext {
  requests: Array<typeof hrLeaveRequest.$inferSelect>;
  people: Array<{ id: string; name: string }>;
  managed: Array<typeof hrLeaveManagedRequest.$inferSelect>;
  blocked: Set<string>;
}
async function dto(
  ctx: HrContext,
  r: RevocationRow,
  loaded?: ReadContext,
  rosterV2 = false
): Promise<LeaveRevocation> {
  const request =
      loaded?.requests.find((x) => x.id === r.requestId) ??
      (await leaveRow(ctx, r.requestId)),
    [person] = loaded
      ? [loaded.people.find((x) => x.id === r.personId)]
      : await db()
          .select({ name: hrPerson.fullName })
          .from(hrPerson)
          .where(
            and(
              eq(hrPerson.companyId, ctx.companyId),
              eq(hrPerson.id, r.personId)
            )
          ),
    frozen = JSON.parse(r.snapshotJson),
    settled = r.refundJson ? JSON.parse(r.refundJson) : null;
  const managed = loaded
    ? loaded.managed.find((m) => m.requestId === r.requestId)
    : (
        await db()
          .select()
          .from(hrLeaveManagedRequest)
          .where(
            and(
              eq(hrLeaveManagedRequest.companyId, ctx.companyId),
              eq(hrLeaveManagedRequest.requestId, r.requestId)
            )
          )
          .limit(1)
      )[0];
  const sourceGuard = await rosterProof(ctx, managed, rosterV2);
  const sourceSegments = sourceGuard
    ? parseRosterSnapshot(JSON.parse(managed!.snapshotJson).segmentSnapshot)
        .intervals
    : undefined;
  const unlimited =
    managed &&
    JSON.parse(managed.snapshotJson).definition?.quotaMode === 'unlimited';
  let blockers: string[] = loaded?.blocked.has(r.requestId)
      ? [
          'Approved payroll must be resolved before revoking this leave or refunding its funding.',
        ]
      : [],
    canReview =
      canManage(ctx) &&
      r.status === 'pending' &&
      r.requestedBy !== ctx.userId &&
      r.personId !== ctx.personId &&
      request.status === 'approved' &&
      request.version === r.requestVersion;
  if (canReview && !loaded)
    try {
      blockers = (await prepareRevocationRefund(ctx, request, rosterV2))
        .blockers;
    } catch (e) {
      if (!(e instanceof HrError)) throw e;
      blockers = [e.message];
    }
  // Blockers forbid approval, not a legitimate rejection by an authorized reviewer.
  return {
    ...(sourceSegments
      ? { calculationMode: 'roster' as const, segments: sourceSegments }
      : {}),
    ...(unlimited ? { quotaMode: 'unlimited' as const } : {}),
    id: r.id,
    requestId: r.requestId,
    personId: r.personId,
    personName: person?.name ?? '',
    version: r.version,
    status: r.status as LeaveRevocation['status'],
    requestedBy: r.requestedBy,
    requestedAt: r.requestedAt,
    reason: r.reason,
    reviewedAt: r.reviewedAt,
    reviewReason: r.reviewReason,
    leaveStartOn: request.startOn,
    leaveEndOn: request.endOn,
    coverageMinutes: frozen.coverageMinutes ?? null,
    refund: settled?.refund ?? frozen.refund ?? null,
    refundDestination: settled?.destination ?? frozen.destination ?? 'none',
    expiredRefundTicks:
      (settled?.refund ?? frozen.refund) ? (settled?.expired ?? null) : null,
    canReview,
    canCancel: r.status === 'pending' && r.requestedBy === ctx.userId,
    blockers,
  };
}
export async function revocationDetail(
  ctx: HrContext,
  value: unknown,
  rosterV2 = false
) {
  await current(ctx);
  const r = await revocationRow(ctx, value),
    result = await dto(ctx, r, undefined, rosterV2);
  await current(ctx);
  return result;
}
export async function revocationList(
  ctx: HrContext,
  raw: Record<string, unknown>,
  rosterV2 = false
) {
  await current(ctx);
  const p = paging.parse(raw),
    scope = z.enum(['mine', 'review']).default('mine').parse(raw.scope);
  if (scope === 'review') await manager(ctx);
  if (scope === 'mine' && !ctx.personId)
    throw new HrError(
      'Your account is not linked to an employee. Contact HR.',
      403
    );
  const where = sql`${revocations.companyId}=${ctx.companyId} ${scope === 'mine' ? sql`and ${revocations.personId}=${ctx.personId}` : sql``}`,
    [n] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(revocations)
      .where(where);
  const rows = await db()
    .select()
    .from(revocations)
    .where(where)
    .orderBy(desc(revocations.requestedAt), revocations.id)
    .limit(p.pageSize)
    .offset((p.page - 1) * p.pageSize);
  const requestIds = JSON.stringify(
      rows.map((r: RevocationRow) => r.requestId)
    ),
    personIds = JSON.stringify([
      ...new Set(rows.map((r: RevocationRow) => r.personId)),
    ]),
    now = await clock(ctx),
    refundDates = sql`coalesce((select case when ${hrLeaveManagedRequest.fundingKind}='entitlement_lots' then json_array(${now.today}) when ${hrLeaveBalance.closedToAccountId} is not null then json_array(${now.today},json_extract(${hrLeaveBalance.closureSnapshotJson},'$.validFrom')) else '[]' end from ${hrLeaveManagedRequest} left join ${hrLeaveBalance} on ${hrLeaveBalance.id}=${hrLeaveManagedRequest.balanceId} and ${hrLeaveBalance.companyId}=${ctx.companyId} where ${hrLeaveManagedRequest.companyId}=${ctx.companyId} and ${hrLeaveManagedRequest.requestId}=${hrLeaveRequest.id}),'[]')`;
  const [requests, people, blocked, managed] = await readBatch<
    [
      Array<typeof hrLeaveRequest.$inferSelect>,
      Array<{ id: string; name: string }>,
      Array<{ id: string }>,
      Array<typeof hrLeaveManagedRequest.$inferSelect>,
    ]
  >([
    db()
      .select()
      .from(hrLeaveRequest)
      .where(
        sql`${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.id} in(select value from json_each(${requestIds}))`
      ),
    db()
      .select({ id: hrPerson.id, name: hrPerson.fullName })
      .from(hrPerson)
      .where(
        sql`${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.id} in(select value from json_each(${personIds}))`
      ),
    db()
      .select({ id: hrLeaveRequest.id })
      .from(hrLeaveRequest)
      .where(
        sql`${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.id} in(select value from json_each(${requestIds})) and not (${payrollClaimRangeClear(ctx, sql`${hrLeaveRequest.personId}`, sql`${hrLeaveRequest.startOn}`, sql`${hrLeaveRequest.endOn}`)} and ${payrollCoverageRangeClear(ctx, sql`${hrLeaveRequest.personId}`, sql`${hrLeaveRequest.startOn}`, sql`${hrLeaveRequest.endOn}`)} and ${payrollCoverageDatesClear(ctx, sql`${hrLeaveRequest.personId}`, refundDates)} and ${payrollLeaveActualDatesClear(ctx, sql`${hrLeaveRequest.personId}`, sql`${hrLeaveRequest.id}`)})`
      ),
    db()
      .select()
      .from(hrLeaveManagedRequest)
      .where(
        sql`${hrLeaveManagedRequest.companyId}=${ctx.companyId} and ${hrLeaveManagedRequest.requestId} in(select value from json_each(${requestIds}))`
      ),
  ]);
  const loaded = {
    requests,
    people,
    managed,
    blocked: new Set(blocked.map((r) => r.id)),
  };
  const items: LeaveRevocation[] = [];
  for (const r of rows) items.push(await dto(ctx, r, loaded, rosterV2));
  await current(ctx);
  return pageResult(items, Number(n.n), p);
}
/** Narrow revocation intake for an authorized manager or the employee. Does not disclose leave reasons or approval history. */
export async function revocableLeave(
  ctx: HrContext,
  value: unknown,
  rosterV2 = false
) {
  await current(ctx);
  const request = await leaveRow(ctx, id.parse(value));
  readPerson(ctx, request.personId);
  const [person] = await db()
    .select({ name: hrPerson.fullName })
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.id, request.personId)
      )
    )
    .limit(1);
  if (!person) throw new HrError('Leave request was not found.', 404);
  const [managed] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(
      and(
        eq(hrLeaveManagedRequest.companyId, ctx.companyId),
        eq(hrLeaveManagedRequest.requestId, request.id)
      )
    )
    .limit(1);
  const sourceGuard = await rosterProof(ctx, managed, rosterV2);
  const projection = (await leaveRevocationFields(ctx, [request])).get(
    request.id
  );
  await current(ctx);
  return {
    ...(sourceGuard
      ? {
          calculationMode: 'roster' as const,
          segments: parseRosterSnapshot(
            JSON.parse(managed!.snapshotJson).segmentSnapshot
          ).intervals,
        }
      : {}),
    id: request.id,
    personId: request.personId,
    personName: person.name,
    startOn: request.startOn,
    endOn: request.endOn,
    status: request.status,
    version: request.version,
    canRequestRevocation: !!projection?.canRequestRevocation,
    ...(managed &&
    JSON.parse(managed.snapshotJson).definition?.quotaMode === 'unlimited'
      ? { quotaMode: 'unlimited' as const }
      : {}),
  };
}
export async function revocationCommand(
  ctx: HrContext,
  action: string,
  raw: unknown,
  rosterV2 = false
) {
  await current(ctx);
  if (action === 'revocation.request') {
    const data = z
        .object({ requestId: id, version, reason, idempotencyKey: key })
        .strict()
        .parse(raw),
      prior = await previous(ctx, action, data, rosterV2);
    if (prior) {
      await checkRevocationReplay(ctx, prior.id, rosterV2);
      return prior;
    }
    const request = await leaveRow(ctx, data.requestId);
    readPerson(ctx, request.personId);
    if (request.status !== 'approved' || request.version !== data.version)
      throw new HrError(
        'Only an unchanged approved leave request can be revoked.',
        409
      );
    const p = await prepareRevocationRefund(ctx, request, rosterV2),
      rid = getUuid();
    return persist(
      ctx,
      action,
      data,
      { id: rid, version: 1 },
      (q) => [
        p.sourceGuard,
        entitlementGuard(
          ctx,
          sql`exists(select 1 from ${hrLeaveRequest} where ${hrLeaveRequest.id}=${request.id} and ${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.version}=${data.version} and ${hrLeaveRequest.status}='approved')`
        ),
        q.insert(revocations).values({
          id: rid,
          companyId: ctx.companyId,
          requestId: request.id,
          personId: request.personId,
          requestVersion: request.version,
          requestedBy: ctx.userId,
          requestedAt: Date.now(),
          reason: data.reason,
          snapshotJson: JSON.stringify({
            coverageMinutes: p.managed?.durationMinutes ?? null,
            refund: p.refund,
            destination: p.destination,
          }),
          updatedAt: Date.now(),
        }),
      ],
      request.personId,
      rosterV2
    );
  }
  const data = z
      .object({
        id,
        version,
        decision: z.enum(['approved', 'rejected']).optional(),
        reason,
        idempotencyKey: key,
      })
      .strict()
      .parse(raw),
    prior = await previous(ctx, action, data, rosterV2);
  if (prior) {
    await checkRevocationReplay(ctx, prior.id, rosterV2);
    return prior;
  }
  const old = await revocationRow(ctx, data.id),
    request = await leaveRow(ctx, old.requestId);
  if (old.status !== 'pending' || old.version !== data.version)
    throw new HrError(
      'Leave revocation changed. Refresh before continuing.',
      409
    );
  if (action === 'revocation.cancel') {
    if (old.requestedBy !== ctx.userId)
      throw new HrError(
        'Only the requester may withdraw this revocation.',
        403
      );
    if (data.decision)
      throw new HrError('A withdrawal cannot contain an approval decision.');
  } else {
    await manager(ctx);
    if (!data.decision) throw new HrError('Select an approval decision.');
    if (old.requestedBy === ctx.userId || old.personId === ctx.personId)
      throw new HrError(
        'You cannot approve your own leave revocation or benefit.',
        403
      );
  }
  const [managed] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(
      and(
        eq(hrLeaveManagedRequest.companyId, ctx.companyId),
        eq(hrLeaveManagedRequest.requestId, request.id)
      )
    )
    .limit(1);
  const sourceGuard = await rosterProof(ctx, managed, rosterV2);
  const approved =
    action === 'revocation.review' && data.decision === 'approved';
  if (
    approved &&
    (request.status !== 'approved' || request.version !== old.requestVersion)
  )
    throw new HrError(
      'The original approved leave changed. Refresh before continuing.',
      409
    );
  const p = approved
    ? await prepareRevocationRefund(ctx, request, rosterV2)
    : undefined;
  if (p?.blockers.length) throw new HrError(p.blockers[0], 409);
  const status = action === 'revocation.cancel' ? 'cancelled' : data.decision!;
  return persist(
    ctx,
    action,
    data,
    { id: old.id, version: old.version + 1 },
    (q) => [
      sourceGuard,
      entitlementGuard(
        ctx,
        sql`exists(select 1 from ${revocations} where ${revocations.id}=${old.id} and ${revocations.companyId}=${ctx.companyId} and ${revocations.version}=${data.version} and ${revocations.status}='pending')`
      ),
      approved &&
        entitlementGuard(
          ctx,
          sql`exists(select 1 from ${hrLeaveRequest} where ${hrLeaveRequest.id}=${request.id} and ${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.version}=${old.requestVersion} and ${hrLeaveRequest.status}='approved')`
        ),
      ...(p ? p.build(q) : []),
      approved &&
        q
          .update(hrLeaveRequest)
          .set({
            status: 'cancelled',
            version: request.version + 1,
            updatedAt: Date.now(),
          })
          .where(eq(hrLeaveRequest.id, request.id)),
      q
        .update(revocations)
        .set({
          status,
          version: old.version + 1,
          reviewedBy: action === 'revocation.review' ? ctx.userId : null,
          reviewedAt: action === 'revocation.review' ? Date.now() : null,
          reviewReason: action === 'revocation.review' ? data.reason : null,
          refundJson: p
            ? JSON.stringify({
                refund: p.refund,
                destination: p.destination,
                expired: p.expired,
              })
            : null,
          updatedAt: Date.now(),
        })
        .where(eq(revocations.id, old.id)),
      q.insert(hrTimeline).values(
        auditEvent(ctx, {
          personId: old.personId,
          category: 'time',
          sensitivity: 'leave',
          eventType: `leave.revocation.${status}`,
          title: `Leave revocation ${status}`,
          occurredOn: p?.now.today ?? request.startOn,
          sourceType: 'leave',
          sourceId: request.id,
          details: { revocationId: old.id, status },
        })
      ),
    ],
    old.personId,
    rosterV2
  );
}
