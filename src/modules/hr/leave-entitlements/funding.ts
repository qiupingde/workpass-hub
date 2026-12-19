import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import {
  hrLeaveEntitlementAccount as accounts,
  hrLeaveEntitlementAllocation as allocations,
  hrLeaveEntitlementCycle as cycles,
  hrLeaveEntitlementLot as lots,
} from '@/config/db/hr-leave-entitlement-schema';
import type { LeaveFundingProjection } from '@/config/hr/leave-entitlements';
import type {
  LeaveApplicationInput,
  LeavePolicyDefinition,
  LeaveSegmentDto,
} from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { readBatch } from '../read-batch';
import { accrualSteps, prepareAccrual } from './accrual';
import type { EntitlementMathLot } from './kernel-contract';
import {
  allocateLeaveFunding,
  chargeLeaveFunding,
  EntitlementMathError,
  refundLeaveFunding,
} from './math';
import { compareLots } from './math-shared';
import { chargeRosterMinuteFunding } from './roster-minute-funding';
import {
  clock,
  entitlementGuard,
  funding,
  hash,
  HrError,
  limits,
  type AccountRow,
  type CycleRow,
  type LotRow,
  type PolicyRow,
} from './shared';
import { accountBump, cycleVersionSteps, event } from './state';

export const remaining = (l: LotRow) =>
  l.grantedTicks -
  l.reservedTicks -
  l.usedTicks -
  l.expiredTicks -
  l.revokedTicks -
  l.transferredOutTicks;
export const mathLot = (
  l: LotRow,
  unit: 'minute' | 'day'
): EntitlementMathLot => ({
  ...l,
  key: l.id,
  unit,
  status: l.status as 'active' | 'reversed',
});
export async function prepareFunding(
  ctx: HrContext,
  policy: PolicyRow,
  input: LeaveApplicationInput,
  segments: LeaveSegmentDto[],
  options: { internalRosterMinutes?: boolean } = {}
) {
  const p = await prepareAccrual(
      ctx,
      { personId: ctx.personId!, policyId: policy.id },
      policy
    ),
    f = funding(policy),
    d = JSON.parse(policy.definitionJson) as LeavePolicyDefinition;
  // Explicitly internal: day-based entitlement semantics and the user-facing
  // roster application path are not defined or enabled yet.
  if (options.internalRosterMinutes && f.unit !== 'minute')
    throw new HrError('Roster leave requires minute-based entitlement.', 409);
  if (options.internalRosterMinutes) {
    const start = Date.parse(`${input.startOn}T00:00:00Z`),
      end = Date.parse(`${input.endOn}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(input.startOn) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.endOn) ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start > end ||
      end - start > 30 * 86400000 ||
      new Date(start).toISOString().slice(0, 10) !== input.startOn ||
      new Date(end).toISOString().slice(0, 10) !== input.endOn ||
      input.startOn.slice(0, 4) !== input.endOn.slice(0, 4) ||
      segments.some(
        (s) =>
          s.date < input.startOn ||
          s.date > new Date(end + 86400000).toISOString().slice(0, 10) ||
          s.date.slice(0, 4) !== input.startOn.slice(0, 4)
      )
    )
      throw new HrError(
        'Roster leave dates require explicit year and shift attribution.',
        409
      );
  }
  const eligible = sql`${lots.companyId}=${ctx.companyId} and ${lots.accountId}=${p.state.accountId} and ${lots.status}='active' and ${lots.grantedTicks}-${lots.reservedTicks}-${lots.usedTicks}-${lots.expiredTicks}-${lots.revokedTicks}-${lots.transferredOutTicks}>0 and (${lots.expiresOn} is null or ${lots.expiresOn}>=${p.now.today}) and exists(select 1 from json_each(${JSON.stringify(segments.map((s) => s.date))}) d where ${lots.validFrom}<=d.value and (${lots.expiresOn} is null or ${lots.expiresOn}>=d.value))`;
  const [posted, totals] = p.state.account
    ? await readBatch<[LotRow[], Array<{ available: number; count: number }>]>([
        db()
          .select()
          .from(lots)
          .where(eligible)
          .orderBy(
            sql`coalesce(${lots.expiresOn},'9999-12-31')`,
            lots.validFrom,
            lots.id
          )
          .limit(limits.maxLotsPerOperation + 1),
        db()
          .select({
            available: sql<number>`coalesce(sum(${lots.grantedTicks}-${lots.reservedTicks}-${lots.usedTicks}-${lots.expiredTicks}-${lots.revokedTicks}-${lots.transferredOutTicks}),0)`,
            count: sql<number>`count(*)`,
          })
          .from(lots)
          .where(eligible),
      ])
    : [[] as LotRow[], [{ available: 0, count: 0 }]];
  p.state.lots = posted.slice(0, limits.maxLotsPerOperation);
  const known = p.state.lots.map((l) => mathLot(l, f.unit)),
    virtual = p.grants.map((g) => ({
      key: `due:${(g.source as { periodKey: string }).periodKey}`,
      unit: f.unit,
      validFrom: g.validFrom,
      expiresOn: g.expiresOn,
      grantedTicks: g.ticks,
      reservedTicks: 0,
      usedTicks: 0,
      expiredTicks: g.expiredTicks ?? 0,
      revokedTicks: 0,
      transferredOutTicks: 0,
      status: 'active' as const,
      carryGeneration: 0,
    }));
  const eligibleVirtual = virtual.filter(
    (l) =>
      l.grantedTicks > l.expiredTicks &&
      segments.some(
        (s) =>
          l.validFrom <= s.date &&
          (!l.expiresOn ||
            (l.expiresOn >= s.date && l.expiresOn >= p.now.today))
      )
  );
  const merged = [...known, ...eligibleVirtual].sort(compareLots),
    all = merged.slice(0, limits.maxLotsPerOperation),
    hasMore = Number(totals[0].count) + eligibleVirtual.length > all.length,
    blockers = [...p.preview.blockers];
  let charge: ReturnType<typeof chargeLeaveFunding> = {
      unit: f.unit,
      requiredTicks: 0,
      coverageMinutes: segments.reduce((n, s) => n + s.chargeMinutes, 0),
      segments: [],
    },
    allocation: ReturnType<typeof allocateLeaveFunding> = {
      requiredTicks: 0,
      availableTicks: 0,
      allocations: [],
    };
  try {
    charge = options.internalRosterMinutes
      ? chargeRosterMinuteFunding(segments)
      : chargeLeaveFunding({
          unit: f.unit,
          requestUnit: input.unit ?? 'day',
          dailyMinutes: d.dailyMinutes,
          segments,
        });
    allocation = allocateLeaveFunding({ charge, asOf: p.now.today, lots: all });
  } catch (e) {
    if (e instanceof EntitlementMathError)
      blockers.push(
        e.code === 'entitlement_insufficient' && hasMore
          ? 'entitlement_capacity'
          : e.code
      );
    else throw e;
  }
  const available = (rows: EntitlementMathLot[]) =>
    rows
      .filter((l) =>
        segments.some(
          (s) =>
            l.validFrom <= s.date &&
            (!l.expiresOn ||
              (l.expiresOn >= s.date && l.expiresOn >= p.now.today))
        )
      )
      .reduce(
        (n, l) =>
          n +
          l.grantedTicks -
          l.reservedTicks -
          l.usedTicks -
          l.expiredTicks -
          l.revokedTicks -
          l.transferredOutTicks,
        0
      );
  const fingerprint = hash({
    accrual: p.preview.fingerprint,
    segments,
    input: { unit: input.unit ?? 'day', halfDay: input.halfDay },
    lots: p.state.lots.map((l) => ({ id: l.id, version: l.version })),
    charge,
    allocation,
    ...(options.internalRosterMinutes ? { internalRosterMinutes: true } : {}),
  });
  const projection: LeaveFundingProjection = {
    kind: 'entitlement_lots',
    accountId: p.state.account?.id ?? null,
    unit: f.unit,
    ticksPerUnit: f.unit === 'minute' ? 1 : 2,
    requiredTicks: charge.requiredTicks,
    availableTicks: Number(totals[0].available) + available(eligibleVirtual),
    postedAvailableTicks: Number(totals[0].available),
    accrualDueTicks: p.plan.totalTicks,
    coverageMinutes: charge.coverageMinutes,
    allocations: allocation.allocations.map((a) => {
      const l = all.find((l) => l.key === a.lotKey)!;
      return {
        lotId: a.lotKey.startsWith('due:') ? null : a.lotKey,
        pendingAccrualPeriod: a.lotKey.startsWith('due:')
          ? a.lotKey.slice(4)
          : null,
        date: a.date,
        ticks: a.ticks,
        validFrom: l.validFrom,
        expiresOn: l.expiresOn,
      };
    }),
    fingerprint,
    blockers,
  };
  const persisted = projection.allocations.map((a) => ({
    ...a,
    lotId:
      a.lotId ??
      p.grants.find(
        (g) =>
          (g.source as { periodKey: string }).periodKey ===
          a.pendingAccrualPeriod
      )!.id,
    pendingAccrualPeriod: null,
  }));
  return { accrual: p, projection, persisted, charge };
}
export type RequestFunding = Awaited<ReturnType<typeof prepareFunding>>;
export function reserveFundingSteps(
  ctx: HrContext,
  p: RequestFunding,
  requestId: string,
  q: any,
  includeAccrual = true
): AtomicStep[] {
  const steps: AtomicStep[] = includeAccrual
      ? [...accrualSteps(ctx, p.accrual, q)]
      : [],
    totals = new Map<string, number>();
  for (const a of p.persisted)
    totals.set(a.lotId, (totals.get(a.lotId) ?? 0) + a.ticks);
  for (const [lotId, ticks] of totals)
    steps.push(
      entitlementGuard(
        ctx,
        sql`exists(select 1 from ${lots} where ${lots.companyId}=${ctx.companyId} and ${lots.accountId}=${p.accrual.state.accountId} and ${lots.id}=${lotId} and ${lots.status}='active' and ${lots.grantedTicks}-${lots.reservedTicks}-${lots.usedTicks}-${lots.expiredTicks}-${lots.revokedTicks}-${lots.transferredOutTicks}>=${ticks})`
      ),
      q
        .update(lots)
        .set({
          reservedTicks: sql`${lots.reservedTicks}+${ticks}`,
          version: sql`${lots.version}+1`,
          updatedAt: Date.now(),
        })
        .where(eq(lots.id, lotId)),
      event(ctx, q, p.accrual.state.accountId, {
        lotId,
        eventKey: `reserve:${requestId}:${lotId}`,
        kind: 'reserve',
        reservedDelta: ticks,
        requestId,
        description: 'reserve',
        reason: '',
      })
    );
  for (const a of p.persisted)
    steps.push(
      q.insert(allocations).values({
        id: getUuid(),
        companyId: ctx.companyId,
        accountId: p.accrual.state.accountId,
        lotId: a.lotId,
        requestId,
        date: a.date,
        ticks: a.ticks,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
    );
  steps.push(
    ...cycleVersionSteps(
      ctx,
      q,
      p.accrual.state.accountId,
      [...totals.keys()],
      p.accrual.grants
        .filter((g) => !g.skipCycle && g.expiresOn?.endsWith('-12-31'))
        .map((g) => Number(g.expiresOn!.slice(0, 4)))
    )
  );
  return steps;
}
/** Frozen allocation transitions; never chooses replacement lots at approval/refund. */
export async function prepareFundingTransition(
  ctx: HrContext,
  requestId: string,
  mode: 'use' | 'release_reserved' | 'reverse_used'
) {
  const expected = mode === 'reverse_used' ? 'used' : 'reserved';
  const [rows, lotRows, accountRows, cycleRows] = await readBatch<
    [Array<typeof allocations.$inferSelect>, LotRow[], AccountRow[], CycleRow[]]
  >([
    db()
      .select()
      .from(allocations)
      .where(
        and(
          eq(allocations.companyId, ctx.companyId),
          eq(allocations.requestId, requestId)
        )
      )
      .orderBy(allocations.id)
      .limit(limits.maxAllocationsPerRequest + 1),
    db()
      .select()
      .from(lots)
      .where(
        sql`${lots.companyId}=${ctx.companyId} and ${lots.id} in(select ${allocations.lotId} from ${allocations} where ${allocations.companyId}=${ctx.companyId} and ${allocations.requestId}=${requestId})`
      ),
    db()
      .select()
      .from(accounts)
      .where(
        sql`${accounts.companyId}=${ctx.companyId} and ${accounts.id} in(select ${allocations.accountId} from ${allocations} where ${allocations.companyId}=${ctx.companyId} and ${allocations.requestId}=${requestId})`
      ),
    // Read with the account so the account CAS below also freezes cycle status.
    db()
      .select()
      .from(cycles)
      .where(
        sql`${cycles.companyId}=${ctx.companyId} and ${cycles.accountId} in(select ${allocations.accountId} from ${allocations} where ${allocations.companyId}=${ctx.companyId} and ${allocations.requestId}=${requestId})`
      ),
  ]);
  if (
    !rows.length ||
    rows.length > limits.maxAllocationsPerRequest ||
    accountRows.length !== 1 ||
    rows.some((a) => a.status !== expected)
  )
    throw new HrError('Frozen entitlement allocations changed.', 409);
  const account = accountRows[0],
    now = await clock(ctx),
    unit = account.unit as 'minute' | 'day',
    total = rows.reduce((n, a) => n + a.ticks, 0);
  if (
    lotRows.length > limits.maxLotsPerOperation ||
    rows.some(
      (a) =>
        !lotRows.some((l) => l.id === a.lotId && l.accountId === account.id)
    )
  )
    throw new HrError('Frozen entitlement allocations changed.', 409);
  let deltas: Array<{
    lotKey: string;
    reservedDelta: number;
    usedDelta: number;
    expiredDelta: number;
  }>;
  let expiredRefundTicks = 0;
  if (mode === 'use')
    deltas = lotRows.map((l) => {
      const ticks = rows
        .filter((a) => a.lotId === l.id)
        .reduce((n, a) => n + a.ticks, 0);
      return {
        lotKey: l.id,
        reservedDelta: -ticks,
        usedDelta: ticks,
        expiredDelta: 0,
      };
    });
  else {
    const result = refundLeaveFunding({
      unit,
      asOf: now.today,
      mode,
      lots: lotRows.map((l) => mathLot(l, unit)),
      cycles: cycleRows
        .filter((c) => c.accountId === account.id)
        .map((c) => ({
          year: c.year,
          status: c.status as 'open' | 'settled',
          rule: JSON.parse(c.carryRuleJson),
        })),
      allocations: rows.map((a) => ({ lotKey: a.lotId, ticks: a.ticks })),
    });
    deltas = result.deltas;
    expiredRefundTicks = result.expiredRefundTicks;
  }
  const build = (q: any): AtomicStep[] => [
    ...accountBump(ctx, account, q),
    ...cycleVersionSteps(
      ctx,
      q,
      account.id,
      lotRows.map((l) => l.id)
    ),
    entitlementGuard(
      ctx,
      sql`(select count(*) from ${allocations} where ${allocations.companyId}=${ctx.companyId} and ${allocations.requestId}=${requestId})=${rows.length} and not exists(select 1 from ${allocations} where ${allocations.companyId}=${ctx.companyId} and ${allocations.requestId}=${requestId} and not exists(select 1 from json_each(${JSON.stringify(rows.map((a) => ({ id: a.id, version: a.version, status: a.status })))}) a where json_extract(a.value,'$.id')=${allocations.id} and json_extract(a.value,'$.version')=${allocations.version} and json_extract(a.value,'$.status')=${allocations.status}))`
    ),
    ...deltas.flatMap((delta) => {
      const l = lotRows.find((l) => l.id === delta.lotKey)!;
      return [
        entitlementGuard(
          ctx,
          sql`exists(select 1 from ${lots} where ${lots.id}=${l.id} and ${lots.companyId}=${ctx.companyId} and ${lots.version}=${l.version})`
        ),
        q
          .update(lots)
          .set({
            reservedTicks: sql`${lots.reservedTicks}+${delta.reservedDelta}`,
            usedTicks: sql`${lots.usedTicks}+${delta.usedDelta}`,
            expiredTicks: sql`${lots.expiredTicks}+${delta.expiredDelta}`,
            version: l.version + 1,
            updatedAt: Date.now(),
          })
          .where(eq(lots.id, l.id)),
        event(ctx, q, account.id, {
          lotId: l.id,
          eventKey: `${mode}:${requestId}:${l.id}`,
          kind: mode,
          reservedDelta: delta.reservedDelta,
          usedDelta: delta.usedDelta,
          expiredDelta: delta.expiredDelta,
          requestId,
          description: mode,
          reason: '',
        }),
      ];
    }),
    q
      .update(allocations)
      .set({
        status:
          mode === 'use'
            ? 'used'
            : mode === 'reverse_used'
              ? 'reversed'
              : 'released',
        version: sql`${allocations.version}+1`,
        updatedAt: Date.now(),
      })
      .where(
        and(
          eq(allocations.companyId, ctx.companyId),
          eq(allocations.requestId, requestId)
        )
      ),
  ];
  return {
    account,
    total,
    expiredRefundTicks,
    unit,
    ticksPerUnit: account.ticksPerUnit as 1 | 2,
    now,
    build,
  };
}
