import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrEmployment } from '@/config/db/hr-core-schema';
import { hrLeaveEntitlementEvent as events } from '@/config/db/hr-leave-entitlement-schema';
import { hrLeaveCalendar } from '@/config/db/hr-leave-management-schema';
import type { EntitlementAccrualPreview } from '@/config/hr/leave-entitlements';
import type { LeavePolicyDefinition } from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { readBatch } from '../read-batch';
import { eventBatchSteps } from './bulk';
import { EntitlementMathError, planAutomaticEntitlements } from './math';
import { persist, previous } from './persistence';
import {
  clock,
  current,
  entitlementGuard,
  funding,
  hash,
  HrError,
  id,
  key,
  personGuard,
  personRow,
  policyGuard,
  policyReference,
  policyRow,
  readPerson,
  requireFingerprint,
  type PolicyRow,
} from './shared';
import {
  accountSteps,
  grantSteps,
  loadState,
  type FundingState,
  type NewLot,
} from './state';

export const inactiveGrantBlocker =
  'Inactive employees cannot receive new entitlement grants.';
const inputSchema = z.object({ personId: id, policyId: id }).strict();
export function mapMath(error: unknown): never {
  if (error instanceof EntitlementMathError)
    throw new HrError(
      `Entitlement funding cannot proceed: ${error.code}.`,
      409
    );
  throw error;
}
export async function prepareAccrual(
  ctx: HrContext,
  raw: unknown,
  providedPolicy?: PolicyRow,
  providedState?: FundingState,
  rosterV2 = false
) {
  await current(ctx);
  const input = inputSchema.parse(raw);
  readPerson(ctx, input.personId);
  const policy =
      providedPolicy ?? (await policyRow(ctx, input.policyId, rosterV2)),
    person = await personRow(ctx, input.personId),
    state = providedState ?? (await loadState(ctx, person.id, policy)),
    now = await clock(ctx),
    f = funding(policy),
    definition = JSON.parse(policy.definitionJson) as LeavePolicyDefinition;
  const employmentWhere = sql`${hrEmployment.companyId}=${ctx.companyId} and ${hrEmployment.personId}=${person.id} and ${hrEmployment.status} in ('active','ended')`;
  const [employment, posted] = await readBatch<
    [Array<typeof hrEmployment.$inferSelect>, Array<typeof events.$inferSelect>]
  >([
    db()
      .select()
      .from(hrEmployment)
      .where(employmentWhere)
      .orderBy(hrEmployment.id),
    state.account
      ? db()
          .select()
          .from(events)
          .where(
            and(
              eq(events.companyId, ctx.companyId),
              eq(events.accountId, state.accountId),
              eq(events.kind, 'automatic_period')
            )
          )
          .orderBy(events.eventKey)
      : db()
          .select()
          .from(events)
          .where(sql`0`),
  ]);
  const blockers: string[] = [];
  if (person.status !== 'active') blockers.push(inactiveGrantBlocker);
  if (
    definition.entitlementMode !== 'manual' &&
    (!employment.length ||
      employment.some((e) => e.status === 'ended' && !e.endOn))
  )
    blockers.push(
      'Confirm complete employment dates before automatic entitlement accrual.'
    );
  let plan: ReturnType<typeof planAutomaticEntitlements> = {
    totalTicks: 0,
    periods: [],
  };
  if (blockers.filter((b) => b !== inactiveGrantBlocker).length === 0)
    try {
      plan = planAutomaticEntitlements({
        unit: f.unit,
        mode: definition.entitlementMode,
        grantTicks: f.grantTicks,
        grantStartOn: f.grantStartOn,
        accountStartOn: state.account?.automaticGrantStartOn ?? f.grantStartOn,
        asOf: now.today,
        expiry: f.automaticExpiry,
        employment: employment.map((e) => ({
          startOn: e.startOn,
          endOn: e.endOn,
        })),
        postedPeriodKeys: posted.map(
          (e) => JSON.parse(e.snapshotJson).periodKey
        ),
        cycles: state.cycles.map((c) => ({
          year: c.year,
          status: c.status as 'open' | 'settled',
          rule: JSON.parse(c.carryRuleJson),
        })),
      });
    } catch (e) {
      if (e instanceof EntitlementMathError) blockers.push(e.code);
      else throw e;
    }
  const fingerprint = hash({
    input,
    policy: { id: policy.id, version: policy.version },
    person: { id: person.id, version: person.version },
    account: state.account
      ? { id: state.account.id, version: state.account.version }
      : null,
    employment: employment.map((e) => ({ id: e.id, version: e.version })),
    posted: posted.map((e) => e.eventKey),
    today: now.today,
    plan,
  });
  const preview: EntitlementAccrualPreview = {
    canApply: !blockers.length && plan.periods.length > 0,
    blockers,
    fingerprint,
    accountId: state.account?.id ?? null,
    person: {
      id: person.id,
      name: person.fullName,
      personCode: person.personnelCode,
    },
    policy: policyReference(policy),
    asOf: now.today,
    totalTicks: plan.totalTicks,
    periods: plan.periods,
  };
  const guards = (requireActive = true) => [
    policyGuard(ctx, policy),
    personGuard(ctx, person, requireActive),
    entitlementGuard(
      ctx,
      sql`(select count(*) from ${hrEmployment} where ${employmentWhere})=${employment.length} and not exists(select 1 from ${hrEmployment} where ${employmentWhere} and not exists(select 1 from json_each(${JSON.stringify(employment.map((e) => ({ id: e.id, version: e.version })))}) e where json_extract(e.value,'$.id')=${hrEmployment.id} and json_extract(e.value,'$.version')=${hrEmployment.version}))`
    ),
    entitlementGuard(
      ctx,
      now.calendar.version
        ? sql`exists(select 1 from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId} and ${hrLeaveCalendar.version}=${now.calendar.version})`
        : sql`not exists(select 1 from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId})`
    ),
  ];
  const grants: NewLot[] = plan.periods
    .filter((p) => p.ticks > 0)
    .map((p) => ({
      id: getUuid(),
      ticks: p.ticks,
      validFrom: p.validFrom,
      expiresOn: p.expiresOn,
      sourceKind: 'automatic',
      sourceClaimKey: `automatic:${policy.key}:${p.key}`,
      source: {
        periodKey: p.key,
        policyId: policy.id,
        policyRevision: policy.revision,
      },
      reason: '',
      applicabilityBasis: f.applicabilityNote,
      expiredTicks: p.immediatelyExpired ? p.ticks : 0,
    }));
  return { input, policy, person, state, now, plan, preview, guards, grants };
}
export type AccrualPlan = Awaited<ReturnType<typeof prepareAccrual>>;
export function accrualSteps(
  ctx: HrContext,
  p: AccrualPlan,
  q: any,
  includeAccount = true
): AtomicStep[] {
  return [
    ...p.guards(),
    ...(includeAccount ? accountSteps(ctx, p.state, q) : []),
    ...grantSteps(ctx, p.state, q, p.grants),
    ...eventBatchSteps(
      ctx,
      q,
      p.state.accountId,
      p.plan.periods.map((period) => ({
        eventKey: `automatic:${p.state.accountId}:${period.key}`,
        kind: 'automatic_period',
        description: 'automatic_period',
        reason: '',
        snapshotJson: JSON.stringify({
          periodKey: period.key,
          policyId: p.policy.id,
          policyRevision: p.policy.revision,
          ticks: period.ticks,
        }),
      }))
    ),
  ];
}
export async function accrualCommand(
  ctx: HrContext,
  action: string,
  raw: unknown,
  rosterV2 = false
) {
  if (action === 'accrual.preview')
    return (await prepareAccrual(ctx, raw, undefined, undefined, rosterV2))
      .preview;
  const data = inputSchema
    .extend({ fingerprint: z.string().length(64), idempotencyKey: key })
    .parse(raw);
  await current(ctx);
  readPerson(ctx, data.personId);
  await policyRow(ctx, data.policyId, rosterV2);
  const prior = await previous(ctx, action, data, rosterV2);
  if (prior) return prior;
  const p = await prepareAccrual(
    ctx,
    {
      personId: data.personId,
      policyId: data.policyId,
    },
    undefined,
    undefined,
    rosterV2
  );
  requireFingerprint(data.fingerprint, p.preview.fingerprint);
  if (!p.preview.canApply)
    throw new HrError(
      p.preview.blockers[0] ?? 'There are no unposted entitlement periods.',
      409
    );
  return persist(
    ctx,
    action,
    data,
    {
      id: p.state.accountId,
      version: p.state.account ? p.state.account.version + 1 : 1,
    },
    (q) => accrualSteps(ctx, p, q),
    data.personId,
    rosterV2
  );
}
