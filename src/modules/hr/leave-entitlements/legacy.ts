import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrLeaveEntitlementAccount as accounts } from '@/config/db/hr-leave-entitlement-schema';
import {
  hrLeaveBalance,
  hrLeavePolicy,
} from '@/config/db/hr-leave-management-schema';
import type { LegacyEntitlementTransferPreview } from '@/config/hr/leave-entitlements';
import type { LeavePolicyDefinition } from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  balancePlan,
  balanceSteps,
  ledger,
  type BalancePlan,
} from '../leave-management/balances';
import { persist, previous } from './persistence';
import {
  assertPolicyRepresentation,
  clock,
  date,
  entitlementGuard,
  funding,
  hash,
  HrError,
  id,
  key,
  limits,
  manager,
  personGuard,
  personRow,
  policyGuard,
  policyReference,
  policyRow,
  reason,
  requireFingerprint,
  type PolicyRow,
} from './shared';
import { accountSteps, event, grantSteps, loadState } from './state';

const inputSchema = z
  .object({
    personId: id,
    legacyPolicyKey: id,
    targetPolicyId: id,
    validFrom: date,
    expiresOn: date.nullable(),
    automaticGrantStartOn: date,
    reason,
  })
  .strict();
export async function prepareLegacyTransfer(
  ctx: HrContext,
  raw: unknown,
  rosterV2 = false
) {
  await manager(ctx);
  const input = inputSchema.parse(raw),
    person = await personRow(ctx, input.personId),
    target = await policyRow(ctx, input.targetPolicyId, rosterV2),
    state = await loadState(ctx, person.id, target),
    now = await clock(ctx),
    definition = JSON.parse(target.definitionJson) as LeavePolicyDefinition;
  const [source] = await db()
    .select()
    .from(hrLeavePolicy)
    .where(
      and(
        eq(hrLeavePolicy.companyId, ctx.companyId),
        eq(hrLeavePolicy.key, input.legacyPolicyKey),
        eq(hrLeavePolicy.status, 'published'),
        eq(hrLeavePolicy.isCurrent, true)
      )
    );
  if (
    !source ||
    (JSON.parse(source.definitionJson) as LeavePolicyDefinition).funding
  )
    throw new HrError('Select a current legacy aggregate-minute policy.');
  assertPolicyRepresentation(source, rosterV2);
  const oldDefinition = JSON.parse(
    source.definitionJson
  ) as LeavePolicyDefinition;
  if (oldDefinition.quotaMode === 'unlimited')
    throw new HrError(
      'Unlimited leave usage cannot be transferred as quota.',
      409
    );
  const rows: Array<typeof hrLeaveBalance.$inferSelect> = await db()
    .select()
    .from(hrLeaveBalance)
    .where(
      and(
        eq(hrLeaveBalance.companyId, ctx.companyId),
        eq(hrLeaveBalance.personId, person.id),
        eq(hrLeaveBalance.policyKey, source.key)
      )
    )
    .orderBy(hrLeaveBalance.year)
    .limit(limits.maxLegacyYears + 1);
  if (rows.length > limits.maxLegacyYears)
    throw new HrError('The legacy transfer exceeds the supported year limit.');
  const blockers: string[] = [];
  if (funding(target).unit !== 'minute')
    blockers.push(
      'Legacy minute balances can only transfer to minute entitlement accounts.'
    );
  if (input.expiresOn && input.expiresOn < input.validFrom)
    blockers.push('Entitlement expiry must not precede its effective date.');
  const [closed] = await db()
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.companyId, ctx.companyId),
        eq(accounts.personId, person.id),
        eq(accounts.legacyPolicyKey, source.key)
      )
    );
  if (closed || state.account?.legacyPolicyKey || rows.some((r) => r.closedAt))
    blockers.push(
      'This legacy leave policy has already been permanently closed.'
    );
  if (
    state.account &&
    state.account.automaticGrantStartOn !== input.automaticGrantStartOn
  )
    blockers.push(
      'An existing account automatic start date cannot be changed by transfer.'
    );
  const thisYear = Number(now.today.slice(0, 4)),
    years = [...new Set([...rows.map((r) => r.year), thisYear])].sort(),
    plans: BalancePlan[] = [];
  for (const year of years) {
    if (year === thisYear)
      plans.push(await balancePlan(ctx, person.id, source, year));
    else {
      const old = rows.find((r) => r.year === year)!;
      plans.push({
        old,
        closedToAccountId: old.closedToAccountId,
        id: old.id,
        definition: oldDefinition,
        policy: source,
        personId: person.id,
        year,
        grant: 0,
        grantDue: false,
        accrue: 0,
        through: old.accruedThrough,
        anchorMissing: false,
        available:
          old.grantedMinutes +
          old.accruedMinutes +
          old.adjustedMinutes -
          old.usedMinutes -
          old.reservedMinutes,
        employmentSnapshot: [],
        eligibilityCheck: undefined,
      });
    }
  }
  if (plans.some((p) => p.old?.reservedMinutes))
    blockers.push(
      'Resolve all reserved legacy leave before closing this policy.'
    );
  if (plans.some((p) => p.available < 0))
    blockers.push('A negative legacy balance cannot be transferred.');
  if (plans.some((p) => p.anchorMissing))
    blockers.push(
      'Confirm employment dates before closing an automatically accrued legacy policy.'
    );
  const coverage = plans.map((p) => ({
    year: p.year,
    annualGranted: p.grantDue || !!p.old?.annualGranted,
    accruedThrough: p.through,
  }));
  for (const c of coverage) {
    const end = c.annualGranted
      ? `${c.year}-12-31`
      : c.accruedThrough
        ? new Date(Date.UTC(c.year, c.accruedThrough, 0))
            .toISOString()
            .slice(0, 10)
        : null;
    if (end && definition.entitlementMode !== 'manual') {
      const protectedEnd =
        definition.entitlementMode === 'annual' ? `${c.year}-12-31` : end;
      if (input.automaticGrantStartOn <= protectedEnd)
        blockers.push(
          'The target automatic grant start overlaps settled legacy entitlement periods.'
        );
    }
  }
  const total = plans.reduce((n, p) => n + Math.max(0, p.available), 0);
  if (!Number.isSafeInteger(total) || total > 2147483647)
    blockers.push('entitlement_capacity');
  if (
    input.expiresOn?.endsWith('-12-31') &&
    state.cycles.some(
      (c) =>
        c.year === Number(input.expiresOn!.slice(0, 4)) &&
        c.status === 'settled'
    )
  )
    blockers.push(
      'This entitlement year is already settled. Use a different valid grant period.'
    );
  const fingerprint = hash({
    input,
    source: { id: source.id, version: source.version },
    target: { id: target.id, version: target.version },
    person: { id: person.id, version: person.version },
    account: state.account
      ? { id: state.account.id, version: state.account.version }
      : null,
    years: plans.map((p) => ({
      year: p.year,
      id: p.old?.id ?? null,
      version: p.old?.version ?? 0,
      available: p.available,
      grant: p.grant,
      accrue: p.accrue,
      employment: p.employmentSnapshot,
    })),
    today: now.today,
  });
  const preview: LegacyEntitlementTransferPreview = {
    ...(oldDefinition.calculation?.mode === 'roster'
      ? { sourceCalculationMode: 'roster' as const }
      : {}),
    canConfirm: !blockers.length,
    blockers: [...new Set(blockers)],
    fingerprint,
    person: {
      id: person.id,
      name: person.fullName,
      personCode: person.personnelCode,
    },
    targetPolicy: policyReference(target),
    targetAccountId: state.account?.id ?? null,
    totalMinutes: total,
    years: plans.map((p) => ({
      year: p.year,
      balanceId: p.old?.id ?? null,
      version: p.old?.version ?? 0,
      availableMinutes: p.available,
      reservedMinutes: p.old?.reservedMinutes ?? 0,
      usedMinutes: p.old?.usedMinutes ?? 0,
      accrualDueMinutes: p.grant + p.accrue,
    })),
    permanentlyClosesLegacyPolicyForPerson: true,
    automaticGrantStartOn: input.automaticGrantStartOn,
    refundRule: 'original_transfer_validity',
  };
  return {
    input,
    person,
    target,
    source,
    state,
    now,
    rows,
    plans,
    coverage,
    preview,
  };
}
export async function legacyCommand(
  ctx: HrContext,
  action: string,
  raw: unknown,
  rosterV2 = false
) {
  if (action === 'legacyTransfer.preview')
    return (await prepareLegacyTransfer(ctx, raw, rosterV2)).preview;
  await manager(ctx);
  const data = inputSchema
      .extend({ fingerprint: z.string().length(64), idempotencyKey: key })
      .parse(raw),
    _target = await policyRow(ctx, data.targetPolicyId, rosterV2),
    [source] = await db()
      .select()
      .from(hrLeavePolicy)
      .where(
        and(
          eq(hrLeavePolicy.companyId, ctx.companyId),
          eq(hrLeavePolicy.key, data.legacyPolicyKey),
          eq(hrLeavePolicy.status, 'published'),
          eq(hrLeavePolicy.isCurrent, true)
        )
      )
      .limit(1),
    prior = await previous(ctx, action, data, rosterV2);
  if (!source)
    throw new HrError('Select a current legacy aggregate-minute policy.', 404);
  assertPolicyRepresentation(source, rosterV2);
  if (prior) return prior;
  const { fingerprint: expected, idempotencyKey: _key, ...input } = data,
    p = await prepareLegacyTransfer(ctx, input, rosterV2);
  requireFingerprint(expected, p.preview.fingerprint);
  if (!p.preview.canConfirm) throw new HrError(p.preview.blockers[0], 409);
  const transferId = getUuid(),
    closure = {
      transferId,
      validFrom: input.validFrom,
      expiresOn: input.expiresOn,
      targetPolicyId: p.target.id,
      legacyPolicyKey: input.legacyPolicyKey,
      closedAt: Date.now(),
      coverage: p.coverage,
    };
  return persist(
    ctx,
    action,
    data,
    {
      id: p.state.accountId,
      version: p.state.account ? p.state.account.version + 1 : 1,
    },
    (q) => [
      policyGuard(ctx, p.target),
      policyGuard(ctx, p.source),
      personGuard(ctx, p.person),
      entitlementGuard(
        ctx,
        sql`(select count(*) from ${hrLeaveBalance} where ${hrLeaveBalance.companyId}=${ctx.companyId} and ${hrLeaveBalance.personId}=${p.person.id} and ${hrLeaveBalance.policyKey}=${p.source.key})=${p.rows.length} and not exists(select 1 from ${hrLeaveBalance} where ${hrLeaveBalance.companyId}=${ctx.companyId} and ${hrLeaveBalance.personId}=${p.person.id} and ${hrLeaveBalance.policyKey}=${p.source.key} and not exists(select 1 from json_each(${JSON.stringify(p.rows.map((r) => ({ id: r.id, version: r.version })))}) b where json_extract(b.value,'$.id')=${hrLeaveBalance.id} and json_extract(b.value,'$.version')=${hrLeaveBalance.version}))`
      ),
      // Materialise legacy current-year due before establishing its permanent closure.
      ...p.plans.flatMap((plan) => balanceSteps(ctx, plan, q)),
      ...accountSteps(ctx, p.state, q, {
        legacyPolicyKey: p.source.key,
        legacyCoverageJson: JSON.stringify(p.coverage),
        closureJson: JSON.stringify(closure),
        automaticGrantStartOn: input.automaticGrantStartOn,
      }),
      ...p.plans.flatMap((plan) => [
        q
          .update(hrLeaveBalance)
          .set({
            adjustedMinutes: sql`${hrLeaveBalance.adjustedMinutes}-${plan.available}`,
            closedAt: closure.closedAt,
            closedToAccountId: p.state.accountId,
            closureSnapshotJson: JSON.stringify(closure),
            version: sql`${hrLeaveBalance.version}+1`,
            updatedAt: Date.now(),
          })
          .where(eq(hrLeaveBalance.id, plan.id)),
        ledger(
          ctx,
          q,
          plan.id,
          `transfer:${transferId}:${plan.year}`,
          'transfer_out',
          -plan.available,
          input.reason
        ),
        event(ctx, q, p.state.accountId, {
          eventKey: `legacy_close:${plan.id}`,
          kind: 'legacy_close',
          description: 'legacy_close',
          reason: input.reason,
          transferId,
          snapshotJson: JSON.stringify({
            ...closure,
            legacyBalanceId: plan.id,
            year: plan.year,
            transferredMinutes: plan.available,
          }),
        }),
      ]),
      ...grantSteps(
        ctx,
        p.state,
        q,
        p.plans
          .filter((plan) => plan.available > 0)
          .map((plan) => ({
            id: getUuid(),
            ticks: plan.available,
            validFrom: input.validFrom,
            expiresOn: input.expiresOn,
            sourceKind: 'legacy_transfer',
            sourceClaimKey: `legacy:${plan.id}`,
            source: { legacyBalanceId: plan.id, transferId },
            reason: input.reason,
            applicabilityBasis: 'Explicit legacy minute account closure',
            expiredTicks:
              input.expiresOn &&
              input.expiresOn < p.now.today &&
              !input.expiresOn.endsWith('-12-31')
                ? plan.available
                : 0,
            transferId,
          }))
      ),
    ],
    p.person.id,
    rosterV2
  );
}
