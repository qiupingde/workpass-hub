import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrLeaveEntitlementLot as lots } from '@/config/db/hr-leave-entitlement-schema';
import type {
  EntitlementCycle,
  EntitlementGrantPreview,
} from '@/config/hr/leave-entitlements';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { persist, previous } from './persistence';
import {
  accountPolicy,
  accountRow,
  clock,
  current,
  date,
  entitlementGuard,
  funding,
  hash,
  HrError,
  id,
  key,
  manager,
  personGuard,
  personRow,
  policyGuard,
  policyReference,
  policyRow,
  reason,
  requireFingerprint,
  version,
  type CycleRow,
} from './shared';
import { prepareSource, sourceInput } from './sources';
import {
  accountBump,
  accountSteps,
  cycleVersionSteps,
  event,
  grantSteps,
  loadState,
} from './state';

export const cycleDto = (c: CycleRow): EntitlementCycle => ({
  id: c.id,
  accountId: c.accountId,
  year: c.year,
  version: c.version,
  status: c.status as 'open' | 'settled',
  policyId: c.policyId,
  policyRevision: c.policyRevision,
  carryRule: JSON.parse(c.carryRuleJson),
  eligibleTicks: c.eligibleTicks,
  carriedTicks: c.carriedTicks,
  expiredTicks: c.expiredTicks,
  settledAt: c.settledAt,
});
const grantInput = z
  .object({
    personId: id,
    policyId: id,
    ticks: z.number().int().positive().max(2147483647),
    validFrom: date,
    expiresOn: date.nullable(),
    source: sourceInput,
    applicabilityBasis: reason,
    reason,
  })
  .strict();
export async function prepareGrant(
  ctx: HrContext,
  raw: unknown,
  rosterV2 = false
) {
  await manager(ctx);
  const input = grantInput.parse(raw);
  if (input.expiresOn && input.expiresOn < input.validFrom)
    throw new HrError(
      'Entitlement expiry must not precede its effective date.'
    );
  const policy = await policyRow(ctx, input.policyId, rosterV2),
    person = await personRow(ctx, input.personId, true),
    state = await loadState(ctx, person.id, policy),
    source = await prepareSource(ctx, person.id, policy, input.source),
    now = await clock(ctx);
  const [claimed] = await db()
    .select({ id: lots.id })
    .from(lots)
    .where(
      and(
        eq(lots.companyId, ctx.companyId),
        eq(lots.personId, person.id),
        eq(lots.sourceClaimKey, source.claimKey)
      )
    );
  const cycle = input.expiresOn?.endsWith('-12-31')
    ? state.cycles.find((c) => c.year === Number(input.expiresOn!.slice(0, 4)))
    : undefined;
  const blockers: string[] = [];
  if (claimed)
    blockers.push('This entitlement source has already been granted.');
  if (cycle?.status === 'settled')
    blockers.push(
      'This entitlement year is already settled. Use a different valid grant period.'
    );
  const fingerprint = hash({
    input,
    policy: { id: policy.id, version: policy.version },
    person: { id: person.id, version: person.version },
    account: state.account
      ? { id: state.account.id, version: state.account.version }
      : null,
    source: source.snapshot,
    cycle: cycle ? { id: cycle.id, version: cycle.version } : null,
    today: now.today,
  });
  const preview: EntitlementGrantPreview = {
    canConfirm: !blockers.length,
    blockers,
    fingerprint,
    accountId: state.account?.id ?? null,
    person: {
      id: person.id,
      name: person.fullName,
      personCode: person.personnelCode,
    },
    policy: policyReference(policy),
    quantity: {
      unit: funding(policy).unit,
      ticksPerUnit: funding(policy).unit === 'minute' ? 1 : 2,
      ticks: input.ticks,
    },
    validFrom: input.validFrom,
    expiresOn: input.expiresOn,
    source: source.reference,
    cycle: cycle ? cycleDto(cycle) : null,
  };
  return { input, policy, person, state, source, now, preview };
}
export async function grantCommand(
  ctx: HrContext,
  action: string,
  raw: unknown,
  rosterV2 = false
) {
  if (action === 'grant.preview')
    return (await prepareGrant(ctx, raw, rosterV2)).preview;
  await manager(ctx);
  if (action === 'grant.confirm') {
    const data = grantInput
        .extend({ fingerprint: z.string().length(64), idempotencyKey: key })
        .parse(raw),
      _policy = await policyRow(ctx, data.policyId, rosterV2),
      prior = await previous(ctx, action, data, rosterV2);
    if (prior) return prior;
    const { fingerprint: expected, idempotencyKey: _key, ...input } = data,
      p = await prepareGrant(ctx, input, rosterV2);
    requireFingerprint(expected, p.preview.fingerprint);
    if (!p.preview.canConfirm) throw new HrError(p.preview.blockers[0], 409);
    const lotId = getUuid();
    return persist(
      ctx,
      action,
      data,
      { id: lotId, version: 1 },
      (q) => [
        policyGuard(ctx, p.policy),
        personGuard(ctx, p.person, true),
        ...p.source.guards(),
        ...accountSteps(ctx, p.state, q),
        entitlementGuard(
          ctx,
          sql`not exists(select 1 from ${lots} where ${lots.companyId}=${ctx.companyId} and ${lots.personId}=${p.person.id} and ${lots.sourceClaimKey}=${p.source.claimKey})`
        ),
        ...grantSteps(ctx, p.state, q, [
          {
            id: lotId,
            ticks: input.ticks,
            validFrom: input.validFrom,
            expiresOn: input.expiresOn,
            sourceKind: input.source.kind,
            sourceClaimKey: p.source.claimKey,
            source: { reference: p.source.reference, proof: p.source.snapshot },
            reason: input.reason,
            applicabilityBasis: input.applicabilityBasis,
            expiredTicks:
              input.expiresOn &&
              input.expiresOn < p.now.today &&
              !input.expiresOn.endsWith('-12-31')
                ? input.ticks
                : 0,
          },
        ]),
        ...p.source.electionSteps(q, lotId),
      ],
      p.person.id,
      rosterV2
    );
  }
  const data = z
      .object({ id, version, reason, idempotencyKey: key })
      .strict()
      .parse(raw),
    prior = await previous(ctx, action, data, rosterV2);
  const [lot] = await db()
    .select()
    .from(lots)
    .where(and(eq(lots.companyId, ctx.companyId), eq(lots.id, data.id)));
  if (!lot) throw new HrError('Entitlement lot not found.', 404);
  const a = await accountRow(ctx, lot.accountId);
  const currentPolicy = await accountPolicy(ctx, a, rosterV2);
  if (prior) return prior;
  const now = await clock(ctx);
  if (
    (lot.expiresOn !== null && lot.expiresOn < now.today) ||
    lot.version !== data.version ||
    lot.status !== 'active' ||
    lot.reservedTicks ||
    lot.usedTicks ||
    lot.expiredTicks ||
    lot.revokedTicks ||
    lot.transferredOutTicks
  )
    throw new HrError(
      'Only an untouched entitlement grant can be reversed.',
      409
    );
  return persist(
    ctx,
    action,
    data,
    { id: lot.id, version: lot.version + 1 },
    (q) => [
      policyGuard(ctx, currentPolicy),
      ...accountBump(ctx, a, q),
      ...cycleVersionSteps(ctx, q, a.id, [lot.id]),
      entitlementGuard(
        ctx,
        sql`exists(select 1 from ${lots} where ${lots.id}=${lot.id} and ${lots.companyId}=${ctx.companyId} and ${lots.version}=${data.version} and ${lots.status}='active' and (${lots.expiresOn} is null or ${lots.expiresOn}>=${now.today}) and ${lots.reservedTicks}=0 and ${lots.usedTicks}=0 and ${lots.expiredTicks}=0 and ${lots.revokedTicks}=0 and ${lots.transferredOutTicks}=0)`
      ),
      q
        .update(lots)
        .set({
          revokedTicks: lot.grantedTicks,
          status: 'reversed',
          version: lot.version + 1,
          updatedAt: Date.now(),
        })
        .where(eq(lots.id, lot.id)),
      event(ctx, q, a.id, {
        lotId: lot.id,
        eventKey: `reverse:${lot.id}`,
        kind: 'reverse',
        revokedDelta: lot.grantedTicks,
        description: 'reverse',
        reason: data.reason,
      }),
    ],
    lot.personId,
    rosterV2
  );
}
