import { and, desc, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrEmployment, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrLeaveEntitlementAccount as accounts,
  hrLeaveEntitlementCycle as cycles,
  hrLeaveEntitlementEvent as events,
  hrLeaveEntitlementLot as lots,
} from '@/config/db/hr-leave-entitlement-schema';
import {
  hrLeaveBalance,
  hrLeavePolicy,
} from '@/config/db/hr-leave-management-schema';
import type {
  EntitlementAccountSummary,
  EntitlementConfiguration,
  EntitlementLedgerEvent,
  EntitlementLot,
  LegacyEntitlementPolicy,
} from '@/config/hr/leave-entitlements';
import type { LeavePolicyDefinition } from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';

import {
  configuration as leaveConfiguration,
  publishedPolicies,
} from '../leave-management/configuration';
import { isolatedRosterIntegrationEnabled } from '../leave-management/roster-integration-gate';
import { readBatch } from '../read-batch';
import { remaining } from './funding';
import { cycleDto } from './grants';
import { EntitlementMathError, planAutomaticEntitlements } from './math';
import {
  accountPolicy,
  accountRow,
  assertPolicyRepresentation,
  canManage,
  clock,
  current,
  funding,
  HrError,
  id,
  limits,
  manager,
  pageResult,
  paging,
  personRow,
  policyReference,
  readPerson,
  type AccountRow,
  type CycleRow,
  type LotRow,
  type PolicyRow,
} from './shared';
import { baseReference } from './sources';

export async function configuration(
  ctx: HrContext,
  rosterV2 = false
): Promise<EntitlementConfiguration> {
  await current(ctx);
  const allowedIds = canManage(ctx)
    ? undefined
    : new Set(
        (await leaveConfiguration(ctx)).policies.map((policy) => policy.id)
      );
  const now = await clock(ctx),
    policies = (await publishedPolicies(ctx)).filter(
      (p: PolicyRow) =>
        (!allowedIds || allowedIds.has(p.id)) &&
        (JSON.parse(p.definitionJson) as LeavePolicyDefinition).funding
          ?.kind === 'entitlement_lots' &&
        ((JSON.parse(p.definitionJson) as LeavePolicyDefinition).calculation
          ?.mode !== 'roster' ||
          (rosterV2 && isolatedRosterIntegrationEnabled()))
    );
  for (const policy of policies) assertPolicyRepresentation(policy, rosterV2);
  return {
    canManage: canManage(ctx),
    canReviewRevocations: canManage(ctx),
    personId: ctx.personId ?? null,
    timezone: now.timezone,
    today: now.today,
    policies: policies.map(policyReference),
    limits,
  };
}
/** Collections are loaded once for the whole page; due calculations never issue per-row SQL. */
export async function accountSummaries(
  ctx: HrContext,
  rows: AccountRow[],
  rosterV2 = false
): Promise<EntitlementAccountSummary[]> {
  if (!rows.length) return [];
  const now = await clock(ctx),
    ids = JSON.stringify(rows.map((a) => a.id)),
    personIds = JSON.stringify([...new Set(rows.map((a) => a.personId))]),
    policyKeys = JSON.stringify([...new Set(rows.map((a) => a.policyKey))]);
  const [people, policies, totals, cycleRows, employment, posted] =
    await readBatch<
      [
        Array<typeof hrPerson.$inferSelect>,
        PolicyRow[],
        Array<{
          accountId: string;
          granted: number;
          reserved: number;
          used: number;
          expired: number;
          revoked: number;
          transferred: number;
          available: number;
          future: number;
          due: number;
        }>,
        CycleRow[],
        Array<typeof hrEmployment.$inferSelect>,
        Array<typeof events.$inferSelect>,
      ]
    >([
      db()
        .select()
        .from(hrPerson)
        .where(
          sql`${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.id} in(select value from json_each(${personIds}))`
        ),
      db()
        .select()
        .from(hrLeavePolicy)
        .where(
          sql`${hrLeavePolicy.companyId}=${ctx.companyId} and ${hrLeavePolicy.status}='published' and ${hrLeavePolicy.key} in (select value from json_each(${policyKeys}))`
        )
        .orderBy(desc(hrLeavePolicy.isCurrent), desc(hrLeavePolicy.revision)),
      db()
        .select({
          accountId: lots.accountId,
          granted: sql<number>`sum(${lots.grantedTicks})`,
          reserved: sql<number>`sum(${lots.reservedTicks})`,
          used: sql<number>`sum(${lots.usedTicks})`,
          expired: sql<number>`sum(${lots.expiredTicks})`,
          revoked: sql<number>`sum(${lots.revokedTicks})`,
          transferred: sql<number>`sum(${lots.transferredOutTicks})`,
          available: sql<number>`sum(case when ${lots.validFrom}<=${now.today} and (${lots.expiresOn} is null or ${lots.expiresOn}>=${now.today}) then ${lots.grantedTicks}-${lots.reservedTicks}-${lots.usedTicks}-${lots.expiredTicks}-${lots.revokedTicks}-${lots.transferredOutTicks} else 0 end)`,
          future: sql<number>`sum(case when ${lots.validFrom}>${now.today} then ${lots.grantedTicks}-${lots.reservedTicks}-${lots.usedTicks}-${lots.expiredTicks}-${lots.revokedTicks}-${lots.transferredOutTicks} else 0 end)`,
          due: sql<number>`sum(case when ${lots.expiresOn}<${now.today} then ${lots.grantedTicks}-${lots.reservedTicks}-${lots.usedTicks}-${lots.expiredTicks}-${lots.revokedTicks}-${lots.transferredOutTicks} else 0 end)`,
        })
        .from(lots)
        .where(
          sql`${lots.companyId}=${ctx.companyId} and ${lots.accountId} in(select value from json_each(${ids}))`
        )
        .groupBy(lots.accountId),
      db()
        .select()
        .from(cycles)
        .where(
          sql`${cycles.companyId}=${ctx.companyId} and ${cycles.accountId} in(select value from json_each(${ids}))`
        ),
      db()
        .select()
        .from(hrEmployment)
        .where(
          sql`${hrEmployment.companyId}=${ctx.companyId} and ${hrEmployment.personId} in(select value from json_each(${personIds})) and ${hrEmployment.status} in ('active','ended')`
        ),
      db()
        .select()
        .from(events)
        .where(
          sql`${events.companyId}=${ctx.companyId} and ${events.accountId} in(select value from json_each(${ids})) and ${events.kind}='automatic_period'`
        ),
    ]);
  return rows.map((a) => {
    const person = people.find((p) => p.id === a.personId),
      policy = policies.find((p) => p.key === a.policyKey),
      total = totals.find((t) => t.accountId === a.id),
      cs = cycleRows.filter((c) => c.accountId === a.id),
      es = employment.filter((e) => e.personId === a.personId);
    if (!policy) throw new HrError('Entitlement policy was not found.', 404);
    assertPolicyRepresentation(policy, rosterV2);
    let due = 0,
      canAccrue = false;
    if (
      policy.isCurrent &&
      person?.status === 'active' &&
      !es.some((e) => e.status === 'ended' && !e.endOn)
    )
      try {
        const f = funding(policy),
          d = JSON.parse(policy.definitionJson) as LeavePolicyDefinition,
          plan = planAutomaticEntitlements({
            unit: f.unit,
            mode: d.entitlementMode,
            grantTicks: f.grantTicks,
            grantStartOn: f.grantStartOn,
            accountStartOn: a.automaticGrantStartOn,
            asOf: now.today,
            expiry: f.automaticExpiry,
            employment: es.map((e) => ({ startOn: e.startOn, endOn: e.endOn })),
            postedPeriodKeys: posted
              .filter((e) => e.accountId === a.id)
              .map((e) => JSON.parse(e.snapshotJson).periodKey),
            cycles: cs.map((c) => ({
              year: c.year,
              status: c.status as 'open' | 'settled',
              rule: JSON.parse(c.carryRuleJson),
            })),
          });
        due = plan.totalTicks;
        canAccrue = plan.periods.length > 0;
      } catch (e) {
        if (!(e instanceof EntitlementMathError)) throw e;
      }
    return {
      ...((JSON.parse(policy.definitionJson) as LeavePolicyDefinition)
        .calculation?.mode === 'roster'
        ? { calculationMode: 'roster' as const }
        : {}),
      id: a.id,
      personId: a.personId,
      personName: person?.fullName ?? '',
      policyKey: a.policyKey,
      policyName: policy
        ? (JSON.parse(policy.definitionJson) as LeavePolicyDefinition).name
        : '',
      policyNameTranslations: policy
        ? (JSON.parse(policy.definitionJson) as LeavePolicyDefinition)
            .nameTranslations
        : undefined,
      unit: a.unit as 'minute' | 'day',
      ticksPerUnit: a.ticksPerUnit as 1 | 2,
      version: a.version,
      asOf: now.today,
      grantedTicks: Number(total?.granted ?? 0),
      reservedTicks: Number(total?.reserved ?? 0),
      usedTicks: Number(total?.used ?? 0),
      expiredTicks: Number(total?.expired ?? 0),
      revokedTicks: Number(total?.revoked ?? 0),
      transferredOutTicks: Number(total?.transferred ?? 0),
      availableTicks: Number(total?.available ?? 0),
      futureTicks: Number(total?.future ?? 0),
      dueExpiryTicks: Number(total?.due ?? 0),
      accrualDueTicks: due,
      settlementDueYears: cs
        .filter((c) => c.status === 'open' && `${c.year}-12-31` < now.today)
        .map((c) => c.year)
        .sort(),
      legacyPolicyKey: a.legacyPolicyKey,
      automaticGrantStartOn: a.automaticGrantStartOn,
      canAccrue: canAccrue && (canManage(ctx) || ctx.personId === a.personId),
      canMaintain: canManage(ctx),
    };
  });
}
export async function accountList(
  ctx: HrContext,
  raw: Record<string, unknown>,
  rosterV2 = false
) {
  await current(ctx);
  const p = paging.parse(raw),
    personId = id.parse(raw.personId ?? ctx.personId);
  readPerson(ctx, personId);
  await personRow(ctx, personId);
  const where = and(
      eq(accounts.companyId, ctx.companyId),
      eq(accounts.personId, personId)
    ),
    [count] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(accounts)
      .where(where);
  const rows = await db()
    .select()
    .from(accounts)
    .where(where)
    .orderBy(accounts.id)
    .limit(p.pageSize)
    .offset((p.page - 1) * p.pageSize);
  const result = await accountSummaries(ctx, rows, rosterV2);
  await current(ctx);
  return pageResult(result, Number(count.n), p);
}
export async function accountDetail(
  ctx: HrContext,
  value: unknown,
  rosterV2 = false
) {
  await current(ctx);
  const a = await accountRow(ctx, value),
    [s] = await accountSummaries(ctx, [a], rosterV2);
  await current(ctx);
  return s;
}
export function lotDto(
  ctx: HrContext,
  a: AccountRow,
  l: LotRow,
  today: string,
  roster = false,
  currentPolicy = true
): EntitlementLot {
  const stored = JSON.parse(l.sourceJson),
    source = stored.reference ?? {
      ...baseReference(l.sourceKind),
      legacyBalanceId: stored.legacyBalanceId ?? null,
      requestId: stored.requestId ?? null,
    };
  return {
    ...(roster ? { calculationMode: 'roster' as const } : {}),
    id: l.id,
    accountId: l.accountId,
    version: l.version,
    unit: a.unit as 'minute' | 'day',
    ticksPerUnit: a.ticksPerUnit as 1 | 2,
    validFrom: l.validFrom,
    expiresOn: l.expiresOn,
    grantedTicks: l.grantedTicks,
    reservedTicks: l.reservedTicks,
    usedTicks: l.usedTicks,
    expiredTicks: l.expiredTicks,
    revokedTicks: l.revokedTicks,
    transferredOutTicks: l.transferredOutTicks,
    availableTicks:
      l.validFrom <= today && (!l.expiresOn || l.expiresOn >= today)
        ? remaining(l)
        : 0,
    status: l.status as 'active' | 'reversed',
    parentLotId: l.parentLotId,
    carryGeneration: l.carryGeneration,
    source: {
      ...source,
      sourceCurrent: null,
      canOpenRecord:
        !!source.calculationId &&
        (canManage(ctx) || ctx.personId === a.personId),
    },
    policyRevision: l.policyRevision,
    createdAt: l.createdAt,
    managementReason: canManage(ctx) ? l.reason : null,
    canReverse:
      currentPolicy &&
      canManage(ctx) &&
      (!l.expiresOn || l.expiresOn >= today) &&
      l.status === 'active' &&
      !l.reservedTicks &&
      !l.usedTicks &&
      !l.expiredTicks &&
      !l.revokedTicks &&
      !l.transferredOutTicks,
  };
}
export async function accountChildren(
  ctx: HrContext,
  view: string,
  raw: Record<string, unknown>,
  rosterV2 = false
) {
  await current(ctx);
  const a = await accountRow(ctx, raw.accountId),
    policy = await accountPolicy(ctx, a, rosterV2, true),
    roster =
      (JSON.parse(policy.definitionJson) as LeavePolicyDefinition).calculation
        ?.mode === 'roster',
    p = paging.parse(raw),
    now = await clock(ctx),
    t = view === 'lots' ? lots : view === 'cycles' ? cycles : events;
  const where = and(eq(t.companyId, ctx.companyId), eq(t.accountId, a.id)),
    [count] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(t)
      .where(where);
  const rows = await db()
    .select()
    .from(t)
    .where(where)
    .orderBy(desc(t.id))
    .limit(p.pageSize)
    .offset((p.page - 1) * p.pageSize);
  const items = rows.map((r: any) =>
    view === 'lots'
      ? lotDto(ctx, a, r, now.today, roster, policy.isCurrent)
      : view === 'cycles'
        ? {
            ...cycleDto(r),
            ...(roster ? { calculationMode: 'roster' as const } : {}),
          }
        : ({
            ...(roster ? { calculationMode: 'roster' as const } : {}),
            id: r.id,
            accountId: a.id,
            lotId: r.lotId,
            kind: r.kind,
            unit: a.unit,
            ticksPerUnit: a.ticksPerUnit,
            grantedDelta: r.grantedDelta,
            reservedDelta: r.reservedDelta,
            usedDelta: r.usedDelta,
            expiredDelta: r.expiredDelta,
            revokedDelta: r.revokedDelta,
            transferredOutDelta: r.transferredOutDelta,
            requestId: r.requestId,
            relatedEventId: r.relatedEventId,
            transferId: r.transferId,
            createdAt: r.createdAt,
            description: r.description,
            managementReason: canManage(ctx) ? r.reason : null,
          } as EntitlementLedgerEvent)
  );
  await current(ctx);
  return pageResult(items, Number(count.n), p);
}
export async function lotDetail(
  ctx: HrContext,
  value: unknown,
  rosterV2 = false
) {
  await current(ctx);
  const [l] = await db()
    .select()
    .from(lots)
    .where(
      and(eq(lots.companyId, ctx.companyId), eq(lots.id, id.parse(value)))
    );
  if (!l) throw new HrError('Entitlement lot not found.', 404);
  const a = await accountRow(ctx, l.accountId),
    policy = await accountPolicy(ctx, a, rosterV2, true),
    [summary] = await accountSummaries(ctx, [a], rosterV2),
    [c] = l.cycleId
      ? await db()
          .select()
          .from(cycles)
          .where(
            and(eq(cycles.companyId, ctx.companyId), eq(cycles.id, l.cycleId))
          )
      : [];
  await current(ctx);
  return {
    account: summary,
    lot: lotDto(
      ctx,
      a,
      l,
      summary.asOf,
      summary.calculationMode === 'roster',
      policy.isCurrent
    ),
    cycle: c
      ? {
          ...cycleDto(c),
          ...(summary.calculationMode === 'roster'
            ? { calculationMode: 'roster' as const }
            : {}),
        }
      : null,
    applicabilityBasis: canManage(ctx) ? l.applicabilityBasis : null,
  };
}
export async function people(ctx: HrContext, raw: Record<string, unknown>) {
  await manager(ctx);
  const p = paging.parse(raw),
    search =
      typeof raw.search === 'string' ? raw.search.trim().slice(0, 80) : '',
    where = sql`${hrPerson.companyId}=${ctx.companyId} and (${search}='' or instr(lower(${hrPerson.fullName}),lower(${search}))>0 or instr(lower(${hrPerson.personnelCode}),lower(${search}))>0)`,
    [c] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(hrPerson)
      .where(where);
  const rows = await db()
    .select({
      id: hrPerson.id,
      name: hrPerson.fullName,
      personCode: hrPerson.personnelCode,
    })
    .from(hrPerson)
    .where(where)
    .orderBy(hrPerson.fullName, hrPerson.id)
    .limit(p.pageSize)
    .offset((p.page - 1) * p.pageSize);
  await manager(ctx);
  return pageResult(rows, Number(c.n), p);
}
export async function legacyPolicies(
  ctx: HrContext,
  raw: Record<string, unknown>,
  rosterV2 = false
) {
  await manager(ctx);
  const personId = id.parse(raw.personId),
    p = paging.parse(raw);
  await personRow(ctx, personId);
  const rows: PolicyRow[] = await publishedPolicies(ctx),
    old = rows.filter(
      (r) => !(JSON.parse(r.definitionJson) as LeavePolicyDefinition).funding
    ),
    [balances, closed] = await readBatch<
      [Array<typeof hrLeaveBalance.$inferSelect>, AccountRow[]]
    >([
      db()
        .select()
        .from(hrLeaveBalance)
        .where(
          and(
            eq(hrLeaveBalance.companyId, ctx.companyId),
            eq(hrLeaveBalance.personId, personId)
          )
        ),
      db()
        .select()
        .from(accounts)
        .where(
          and(
            eq(accounts.companyId, ctx.companyId),
            eq(accounts.personId, personId)
          )
        ),
    ]);
  const items: LegacyEntitlementPolicy[] = old.map((r) => {
    assertPolicyRepresentation(r, rosterV2);
    const definition = JSON.parse(r.definitionJson) as LeavePolicyDefinition;
    return {
      ...(definition.calculation?.mode === 'roster'
        ? { calculationMode: 'roster' as const }
        : {}),
      key: r.key,
      code: r.code,
      name: definition.name,
      ...(definition.nameTranslations
        ? { nameTranslations: definition.nameTranslations }
        : {}),
      closedToAccountId:
        closed.find((a) => a.legacyPolicyKey === r.key)?.id ?? null,
      years: balances
        .filter((b) => b.policyKey === r.key)
        .map((b) => b.year)
        .sort(),
    };
  });
  await manager(ctx);
  return pageResult(
    items.slice((p.page - 1) * p.pageSize, p.page * p.pageSize),
    items.length,
    p
  );
}
