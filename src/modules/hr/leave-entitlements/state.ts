import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import {
  hrLeaveEntitlementAccount as accounts,
  hrLeaveEntitlementCycle as cycles,
  hrLeaveEntitlementEvent as events,
  hrLeaveEntitlementLot as lots,
} from '@/config/db/hr-leave-entitlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { readBatch } from '../read-batch';
import {
  entitlementJsonChunks,
  eventBatchSteps,
  type EntitlementEventInput,
} from './bulk';
import {
  accountGuard,
  findAccount,
  funding,
  HrError,
  limits,
  type AccountRow,
  type CycleRow,
  type LotRow,
  type PolicyRow,
} from './shared';

export async function loadState(
  ctx: HrContext,
  personId: string,
  policy: PolicyRow,
  maintenance?: { today: string; settleYear?: number }
) {
  const account = await findAccount(ctx, personId, policy.key);
  const [lotRows, cycleRows] = account
    ? await readBatch<[LotRow[], CycleRow[]]>([
        db()
          .select()
          .from(lots)
          .where(
            and(
              eq(lots.companyId, ctx.companyId),
              eq(lots.accountId, account.id),
              maintenance
                ? sql`${lots.grantedTicks}-${lots.reservedTicks}-${lots.usedTicks}-${lots.expiredTicks}-${lots.revokedTicks}-${lots.transferredOutTicks}>0 and ${lots.expiresOn}<${maintenance.today} and (substr(${lots.expiresOn},6)<>'12-31' or ${lots.expiresOn}=${maintenance.settleYear === undefined ? '' : `${maintenance.settleYear}-12-31`})`
                : sql`0`
            )
          )
          .orderBy(lots.id)
          .limit(limits.maxLotsPerOperation + 1),
        db()
          .select()
          .from(cycles)
          .where(
            and(
              eq(cycles.companyId, ctx.companyId),
              eq(cycles.accountId, account.id)
            )
          )
          .orderBy(cycles.year),
      ])
    : [[] as LotRow[], [] as CycleRow[]];
  if (lotRows.length > limits.maxLotsPerOperation)
    throw new HrError(
      'Entitlement account exceeds the supported lot operation size.'
    );
  const f = funding(policy);
  if (
    account &&
    (account.unit !== f.unit ||
      account.ticksPerUnit !== (f.unit === 'minute' ? 1 : 2))
  )
    throw new HrError('Entitlement units cannot change within a policy key.');
  return {
    account,
    accountId: account?.id ?? getUuid(),
    personId,
    policy,
    lots: lotRows,
    cycles: cycleRows,
  };
}
export type FundingState = Awaited<ReturnType<typeof loadState>>;
export function accountSteps(
  ctx: HrContext,
  s: FundingState,
  q: any,
  extra: Partial<typeof accounts.$inferInsert> = {}
): AtomicStep[] {
  const f = funding(s.policy);
  return [
    accountGuard(ctx, s.account, s.personId, s.policy.key),
    s.account
      ? q
          .update(accounts)
          .set({
            version: sql`${accounts.version}+1`,
            updatedAt: Date.now(),
            ...extra,
          })
          .where(eq(accounts.id, s.accountId))
      : q.insert(accounts).values({
          id: s.accountId,
          companyId: ctx.companyId,
          personId: s.personId,
          policyKey: s.policy.key,
          unit: f.unit,
          ticksPerUnit: f.unit === 'minute' ? 1 : 2,
          automaticGrantStartOn: f.grantStartOn,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          ...extra,
        }),
  ];
}
export function accountBump(
  ctx: HrContext,
  a: AccountRow,
  q: any
): AtomicStep[] {
  return [
    accountGuard(ctx, a, a.personId, a.policyKey),
    q
      .update(accounts)
      .set({ version: sql`${accounts.version}+1`, updatedAt: Date.now() })
      .where(eq(accounts.id, a.id)),
  ];
}
export function event(
  ctx: HrContext,
  q: any,
  accountId: string,
  data: Omit<
    typeof events.$inferInsert,
    'id' | 'companyId' | 'accountId' | 'actorId' | 'createdAt'
  >
) {
  return q.insert(events).values({
    id: getUuid(),
    companyId: ctx.companyId,
    accountId,
    actorId: ctx.userId,
    createdAt: Date.now(),
    ...data,
  });
}
export interface NewLot {
  id: string;
  ticks: number;
  validFrom: string;
  expiresOn: string | null;
  sourceKind: string;
  sourceClaimKey: string;
  source: unknown;
  reason: string;
  applicabilityBasis: string;
  expiredTicks?: number;
  parentLotId?: string;
  carryGeneration?: number;
  requestId?: string;
  transferId?: string;
  skipCycle?: boolean;
}
/** Account CAS serializes the whole source set. Each affected existing cycle advances once per operation. */
export function cycleVersionSteps(
  ctx: HrContext,
  q: any,
  accountId: string,
  lotIds: string[],
  skipYears: number[] = []
): AtomicStep[] {
  if (!lotIds.length) return [];
  return [
    q.update(cycles).set({ version: sql`${cycles.version}+1` }).where(sql`
    ${cycles.companyId}=${ctx.companyId} and ${cycles.accountId}=${accountId}
    and ${cycles.id} in (select ${lots.cycleId} from ${lots} where ${lots.companyId}=${ctx.companyId} and ${lots.accountId}=${accountId}
      and ${lots.id} in (select value from json_each(${JSON.stringify([...new Set(lotIds)])})))
    and ${cycles.year} not in (select value from json_each(${JSON.stringify([...new Set(skipYears)])}))
  `),
  ];
}

/** Only invoked after account CAS. All chunks remain part of the caller's single atomic batch. */
export function grantSteps(
  ctx: HrContext,
  s: FundingState,
  q: any,
  grants: NewLot[]
): AtomicStep[] {
  const known = new Map(s.cycles.map((c) => [c.year, c])),
    inserted: CycleRow[] = [],
    touched = new Set<string>(),
    grantRows: Array<NewLot & { cycleId: string | null }> = [],
    eventRows: EntitlementEventInput[] = [];
  const at = Date.now();
  for (const g of grants) {
    let cycleId: string | null = null;
    if (!g.skipCycle && g.expiresOn?.endsWith('-12-31')) {
      const year = Number(g.expiresOn.slice(0, 4));
      let c = known.get(year);
      if (c?.status === 'settled')
        throw new HrError(
          'This entitlement year is already settled. Use a different valid grant period.',
          409
        );
      if (!c) {
        c = {
          id: getUuid(),
          companyId: ctx.companyId,
          accountId: s.accountId,
          year,
          policyId: s.policy.id,
          policyRevision: s.policy.revision,
          carryRuleJson: JSON.stringify(funding(s.policy).carry),
          version: 1,
          status: 'open',
          eligibleTicks: null,
          carriedTicks: null,
          expiredTicks: null,
          settledAt: null,
          settlementEventKey: null,
        };
        known.set(year, c);
        inserted.push(c);
      } else if (s.cycles.some((old) => old.id === c!.id)) touched.add(c.id);
      cycleId = c.id;
    }
    grantRows.push({ ...g, cycleId });
    eventRows.push({
      lotId: g.id,
      eventKey: `grant:${g.id}`,
      kind: g.sourceKind,
      grantedDelta: g.ticks,
      expiredDelta: g.expiredTicks ?? 0,
      requestId: g.requestId ?? null,
      transferId: g.transferId ?? null,
      description: g.sourceKind,
      reason: g.reason,
      snapshotJson: JSON.stringify({
        policyId: s.policy.id,
        policyRevision: s.policy.revision,
        validFrom: g.validFrom,
        expiresOn: g.expiresOn,
      }),
    });
  }
  return [
    ...entitlementJsonChunks(inserted).map((payload) =>
      q.insert(cycles).select(
        q
          .select({
            id: sql`json_extract(value,'$.id')`,
            companyId: sql`${ctx.companyId}`,
            accountId: sql`${s.accountId}`,
            year: sql`json_extract(value,'$.year')`,
            policyId: sql`${s.policy.id}`,
            policyRevision: sql`${s.policy.revision}`,
            carryRuleJson: sql`json_extract(value,'$.carryRuleJson')`,
            version: sql`1`,
            status: sql`'open'`,
            eligibleTicks: sql`null`,
            carriedTicks: sql`null`,
            expiredTicks: sql`null`,
            settledAt: sql`null`,
            settlementEventKey: sql`null`,
          })
          .from(sql`json_each(${payload})`)
      )
    ),
    touched.size > 0 &&
      q
        .update(cycles)
        .set({ version: sql`${cycles.version}+1` })
        .where(
          sql`${cycles.companyId}=${ctx.companyId} and ${cycles.accountId}=${s.accountId} and ${cycles.id} in (select value from json_each(${JSON.stringify([...touched])}))`
        ),
    ...entitlementJsonChunks(
      grantRows.map((g) => ({
        ...g,
        sourceJson: JSON.stringify(g.source),
        source: undefined,
      }))
    ).map((payload) =>
      q.insert(lots).select(
        q
          .select({
            id: sql`json_extract(value,'$.id')`,
            companyId: sql`${ctx.companyId}`,
            accountId: sql`${s.accountId}`,
            personId: sql`${s.personId}`,
            version: sql`1`,
            validFrom: sql`json_extract(value,'$.validFrom')`,
            expiresOn: sql`json_extract(value,'$.expiresOn')`,
            grantedTicks: sql`json_extract(value,'$.ticks')`,
            reservedTicks: sql`0`,
            usedTicks: sql`0`,
            expiredTicks: sql`coalesce(json_extract(value,'$.expiredTicks'),0)`,
            revokedTicks: sql`0`,
            transferredOutTicks: sql`0`,
            status: sql`'active'`,
            parentLotId: sql`json_extract(value,'$.parentLotId')`,
            carryGeneration: sql`coalesce(json_extract(value,'$.carryGeneration'),0)`,
            cycleId: sql`json_extract(value,'$.cycleId')`,
            policyId: sql`${s.policy.id}`,
            policyRevision: sql`${s.policy.revision}`,
            sourceKind: sql`json_extract(value,'$.sourceKind')`,
            sourceClaimKey: sql`json_extract(value,'$.sourceClaimKey')`,
            sourceJson: sql`json_extract(value,'$.sourceJson')`,
            policySnapshotJson: sql`${s.policy.definitionJson}`,
            applicabilityBasis: sql`json_extract(value,'$.applicabilityBasis')`,
            reason: sql`json_extract(value,'$.reason')`,
            createdBy: sql`${ctx.userId}`,
            createdAt: sql`${at}`,
            updatedAt: sql`${at}`,
          })
          .from(sql`json_each(${payload})`)
      )
    ),
    ...eventBatchSteps(ctx, q, s.accountId, eventRows),
  ];
}
