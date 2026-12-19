import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  hrLeaveEntitlementCycle as cycles,
  hrLeaveEntitlementLot as lots,
} from '@/config/db/hr-leave-entitlement-schema';
import { hrLeavePolicy } from '@/config/db/hr-leave-management-schema';
import type { EntitlementMaintenancePreview } from '@/config/hr/leave-entitlements';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { inactiveGrantBlocker, prepareAccrual } from './accrual';
import { mathLot } from './funding';
import { cycleDto } from './grants';
import { EntitlementMathError, planEntitlementMaintenance } from './math';
import { persist, previous } from './persistence';
import { accountSummaries } from './reads';
import {
  accountPolicy,
  accountRow,
  assertPolicyRepresentation,
  clock,
  entitlementGuard,
  hash,
  HrError,
  id,
  key,
  manager,
  policyGuard,
  policyRow,
  reason,
  requireFingerprint,
  type PolicyRow,
} from './shared';
import {
  accountBump,
  cycleVersionSteps,
  event,
  grantSteps,
  loadState,
} from './state';

const inputSchema = z
  .object({
    accountId: id,
    settleYear: z.number().int().min(2000).max(2199).optional(),
  })
  .strict();
export async function prepareMaintenance(
  ctx: HrContext,
  raw: unknown,
  rosterV2 = false
) {
  await manager(ctx);
  const input = inputSchema.parse(raw),
    account = await accountRow(ctx, input.accountId);
  const [currentPolicy] = await db()
    .select()
    .from(hrLeavePolicy)
    .where(
      and(
        eq(hrLeavePolicy.companyId, ctx.companyId),
        eq(hrLeavePolicy.key, account.policyKey),
        eq(hrLeavePolicy.isCurrent, true),
        eq(hrLeavePolicy.status, 'published')
      )
    );
  if (!currentPolicy)
    throw new HrError('Entitlement policy was not found.', 404);
  assertPolicyRepresentation(currentPolicy, rosterV2);
  const now = await clock(ctx),
    state = await loadState(ctx, account.personId, currentPolicy, {
      today: now.today,
      settleYear: input.settleYear,
    }),
    [summary] = await accountSummaries(ctx, [account], rosterV2),
    cycle = state.cycles.find((c) => c.year === input.settleYear),
    blockers: string[] = [];
  let dueGuards: ReturnType<
    Awaited<ReturnType<typeof prepareAccrual>>['guards']
  > = [];
  let plan: ReturnType<typeof planEntitlementMaintenance> = {
    expiryTicks: 0,
    carryTicks: 0,
    carriedImmediatelyExpiredTicks: 0,
    carryValidFrom: null,
    carryExpiresOn: null,
    settlementYear: null,
    settlementEligibleTicks: null,
    otherSettlementDueYears: [],
    items: [],
    children: [],
  };
  try {
    plan = planEntitlementMaintenance({
      unit: account.unit as 'minute' | 'day',
      asOf: now.today,
      lots: state.lots.map((l) => mathLot(l, account.unit as 'minute' | 'day')),
      cycles: state.cycles.map((c) => ({
        year: c.year,
        status: c.status as 'open' | 'settled',
        rule: JSON.parse(c.carryRuleJson),
      })),
      settleYear: input.settleYear,
    });
  } catch (e) {
    if (e instanceof EntitlementMathError) blockers.push(e.code);
    else throw e;
  }
  if (input.settleYear !== undefined) {
    const accrual = await prepareAccrual(
      ctx,
      { personId: account.personId, policyId: currentPolicy.id },
      currentPolicy,
      state
    );
    dueGuards = accrual.guards(accrual.person.status === 'active');
    {
      blockers.push(
        ...accrual.preview.blockers.filter((b) => b !== inactiveGrantBlocker)
      );
      if (
        accrual.plan.periods.some(
          (p) => p.expiresOn === `${input.settleYear}-12-31`
        )
      )
        blockers.push(
          'Post all due automatic periods before settling this entitlement year.'
        );
    }
  }
  // Settle due years oldest first: a later settled year would become the
  // frozen carry destination of an earlier one and lock that year forever.
  const earlierDueYears =
    input.settleYear === undefined
      ? []
      : plan.otherSettlementDueYears.filter((year) => year < input.settleYear!);
  if (earlierDueYears.length)
    blockers.push(
      `Settle entitlement year ${earlierDueYears.join(', ')} before this year.`
    );
  for (const child of plan.children)
    if (
      child.expiresOn.endsWith('-12-31') &&
      state.cycles.some(
        (c) =>
          c.year === Number(child.expiresOn.slice(0, 4)) &&
          c.status === 'settled'
      )
    )
      blockers.push('The carry destination year is already settled.');
  const fingerprint = hash({
    input,
    account: { id: account.id, version: account.version },
    today: now.today,
    lots: state.lots.map((l) => ({ id: l.id, version: l.version })),
    cycles: state.cycles.map((c) => ({ id: c.id, version: c.version })),
    plan,
  });
  const preview: EntitlementMaintenancePreview = {
    canApply:
      !blockers.length &&
      (plan.items.length > 0 || plan.settlementYear !== null),
    blockers,
    fingerprint,
    account: summary,
    asOf: now.today,
    cycle: cycle ? cycleDto(cycle) : null,
    expiryTicks: plan.expiryTicks,
    carryTicks: plan.carryTicks,
    carriedImmediatelyExpiredTicks: plan.carriedImmediatelyExpiredTicks,
    carryValidFrom: plan.carryValidFrom,
    carryExpiresOn: plan.carryExpiresOn,
    items: plan.items.map((i) => ({
      lotId: i.lotKey,
      expireTicks: i.expireTicks,
      carryTicks: i.carryTicks,
    })),
  };
  let childPolicy: PolicyRow = currentPolicy;
  if (cycle) {
    const [p] = await db()
      .select()
      .from(hrLeavePolicy)
      .where(
        and(
          eq(hrLeavePolicy.companyId, ctx.companyId),
          eq(hrLeavePolicy.id, cycle.policyId)
        )
      );
    if (!p)
      throw new HrError('Frozen entitlement cycle policy was not found.', 409);
    childPolicy = p;
  }
  return {
    input,
    account,
    currentPolicy,
    state,
    now,
    cycle,
    plan,
    preview,
    childPolicy,
    dueGuards,
  };
}
export async function maintenanceCommand(
  ctx: HrContext,
  action: string,
  raw: unknown,
  rosterV2 = false
) {
  if (action === 'maintenance.preview')
    return (await prepareMaintenance(ctx, raw, rosterV2)).preview;
  await manager(ctx);
  const data = inputSchema
      .extend({
        fingerprint: z.string().length(64),
        reason,
        idempotencyKey: key,
      })
      .parse(raw),
    account = await accountRow(ctx, data.accountId),
    _policy = await accountPolicy(ctx, account, rosterV2),
    prior = await previous(ctx, action, data, rosterV2);
  if (prior) return prior;
  const p = await prepareMaintenance(
    ctx,
    {
      accountId: data.accountId,
      ...(data.settleYear !== undefined ? { settleYear: data.settleYear } : {}),
    },
    rosterV2
  );
  requireFingerprint(data.fingerprint, p.preview.fingerprint);
  if (!p.preview.canApply)
    throw new HrError(
      p.preview.blockers[0] ?? 'There is no entitlement maintenance due.',
      409
    );
  const transferId = getUuid();
  return persist(
    ctx,
    action,
    data,
    { id: p.account.id, version: p.account.version + 1 },
    (q) => [
      policyGuard(ctx, p.currentPolicy),
      ...p.dueGuards,
      ...accountBump(ctx, p.account, q),
      ...cycleVersionSteps(
        ctx,
        q,
        p.account.id,
        p.plan.items.map((i) => i.lotKey),
        p.plan.settlementYear === null ? [] : [p.plan.settlementYear]
      ),
      ...p.plan.items.flatMap((i) => {
        const l = p.state.lots.find((l) => l.id === i.lotKey)!;
        return [
          entitlementGuard(
            ctx,
            sql`exists(select 1 from ${lots} where ${lots.id}=${l.id} and ${lots.companyId}=${ctx.companyId} and ${lots.version}=${l.version})`
          ),
          q
            .update(lots)
            .set({
              expiredTicks: sql`${lots.expiredTicks}+${i.expireTicks}`,
              transferredOutTicks: sql`${lots.transferredOutTicks}+${i.carryTicks}`,
              version: l.version + 1,
              updatedAt: Date.now(),
            })
            .where(eq(lots.id, l.id)),
          event(ctx, q, p.account.id, {
            lotId: l.id,
            eventKey: `maintenance:${data.idempotencyKey}:${l.id}`,
            kind: i.carryTicks ? 'carry_out' : 'expire',
            expiredDelta: i.expireTicks,
            transferredOutDelta: i.carryTicks,
            transferId,
            description: i.carryTicks ? 'carry_out' : 'expire',
            reason: data.reason,
          }),
        ];
      }),
      ...grantSteps(
        ctx,
        { ...p.state, policy: p.childPolicy },
        q,
        p.plan.children.map((c) => ({
          id: getUuid(),
          ticks: c.ticks,
          validFrom: c.validFrom,
          expiresOn: c.expiresOn,
          sourceKind: 'carry_in',
          sourceClaimKey: `carry:${p.cycle!.id}:${c.parentLotKey}`,
          source: { cycleId: p.cycle!.id, parentLotId: c.parentLotKey },
          reason: data.reason,
          applicabilityBasis: 'Frozen annual cycle carry',
          parentLotId: c.parentLotKey,
          carryGeneration: c.carryGeneration,
          expiredTicks: c.immediatelyExpired ? c.ticks : 0,
          transferId,
        }))
      ),
      p.cycle &&
        p.plan.settlementYear !== null &&
        q
          .update(cycles)
          .set({
            status: 'settled',
            version: p.cycle.version + 1,
            eligibleTicks: p.plan.settlementEligibleTicks ?? 0,
            carriedTicks: p.plan.carryTicks,
            expiredTicks: p.plan.items
              .filter(
                (i) =>
                  p.state.lots.find((l) => l.id === i.lotKey)?.expiresOn ===
                  `${p.cycle!.year}-12-31`
              )
              .reduce((n, i) => n + i.expireTicks, 0),
            settledAt: Date.now(),
            settlementEventKey: `settlement:${p.cycle.id}`,
          })
          .where(eq(cycles.id, p.cycle.id)),
      p.cycle &&
        p.plan.settlementYear !== null &&
        event(ctx, q, p.account.id, {
          eventKey: `settlement:${p.cycle.id}`,
          kind: 'cycle_settled',
          description: 'cycle_settled',
          reason: data.reason,
          snapshotJson: JSON.stringify({
            cycleId: p.cycle.id,
            year: p.cycle.year,
            eligibleTicks: p.plan.settlementEligibleTicks,
            carryTicks: p.plan.carryTicks,
            expiryTicks: p.plan.expiryTicks,
          }),
          transferId,
        }),
    ],
    p.account.personId,
    rosterV2
  );
}
