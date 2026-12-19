import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrEmployment, hrPerson } from '@/config/db/hr-core-schema';
import { hrLeaveEntitlementAccount } from '@/config/db/hr-leave-entitlement-schema';
import {
  hrLeaveBalance,
  hrLeaveLedger,
  hrLeavePolicy,
} from '@/config/db/hr-leave-management-schema';
import type {
  LeaveBalanceDto,
  LeaveBalances,
  LeavePolicyDefinition,
} from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import { accountSummaries } from '../leave-entitlements/reads';
import {
  assertLegacyOpen,
  CLOSED,
  legacyOpenCondition,
} from '../leave-entitlements/shared';
import {
  calendarConfig,
  configuration,
  publishedPolicies,
} from './configuration';
import { annualFullGrantAllowed, loadLeaveEligibility } from './eligibility';
import { isolatedRosterIntegrationEnabled } from './roster-integration-gate';
import {
  canManage,
  claim,
  companyGuard,
  current,
  idempotencyKey,
  identifier,
  manage,
  persist,
  previous,
  scoped,
} from './shared';

export type BalancePlan = Awaited<ReturnType<typeof balancePlan>>;
export async function balancePlan(
  ctx: HrContext,
  personId: string,
  policy: typeof hrLeavePolicy.$inferSelect,
  year: number
) {
  const definition = JSON.parse(policy.definitionJson) as LeavePolicyDefinition;
  const [old] = await db()
    .select()
    .from(hrLeaveBalance)
    .where(
      and(
        eq(hrLeaveBalance.companyId, ctx.companyId),
        eq(hrLeaveBalance.personId, personId),
        eq(hrLeaveBalance.policyKey, policy.key),
        eq(hrLeaveBalance.year, year)
      )
    );
  const [closed] = await db()
    .select({ id: hrLeaveEntitlementAccount.id })
    .from(hrLeaveEntitlementAccount)
    .where(
      and(
        eq(hrLeaveEntitlementAccount.companyId, ctx.companyId),
        eq(hrLeaveEntitlementAccount.personId, personId),
        eq(hrLeaveEntitlementAccount.legacyPolicyKey, policy.key)
      )
    );
  if (
    definition.quotaMode === 'unlimited' &&
    old &&
    (old.grantedMinutes !== 0 ||
      old.accruedMinutes !== 0 ||
      old.adjustedMinutes !== 0 ||
      old.closedAt !== null ||
      closed)
  )
    throw new HrError(
      'Unlimited leave usage ledger cannot contain quota grants or transfers.',
      409
    );
  const calendar = await calendarConfig(ctx);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: calendar.definition.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const currentYear = Number(parts.find((p) => p.type === 'year')!.value),
    month = Number(parts.find((p) => p.type === 'month')!.value);
  const today = ['year', 'month', 'day']
    .map((part) => parts.find((p) => p.type === part)!.value)
    .join('-');
  const eligibilityCheck =
    definition.eligibility && year === currentYear
      ? await loadLeaveEligibility(
          ctx,
          personId,
          definition.eligibility,
          today,
          today
        )
      : undefined;
  // Historical organization facts are not recorded with dates; never infer an
  // automatic historical grant from today's membership or department.
  const eligibilityAllowsAutomaticGrant =
    !definition.eligibility ||
    (year === currentYear &&
      !!eligibilityCheck &&
      eligibilityCheck.reasons.length === 0);
  let grant = 0,
    accrue = 0,
    through = old?.accruedThrough ?? 0,
    anchorMissing = false;
  let employmentSnapshot: Array<{
    id: string;
    version: number;
    startOn: string;
    endOn: string | null;
    status: string;
  }> = [];
  const grantCandidate =
    definition.entitlementMode === 'annual' &&
    !closed &&
    !old?.closedAt &&
    !old?.annualGranted &&
    eligibilityAllowsAutomaticGrant &&
    year <= currentYear;
  const needsAnnualCoverage =
    grantCandidate && definition.annualGrantStrategy === 'full_year_coverage';
  if (
    (definition.entitlementMode === 'monthly' &&
      !closed &&
      !old?.closedAt &&
      eligibilityAllowsAutomaticGrant) ||
    needsAnnualCoverage
  ) {
    const employments = await db()
      .select({
        id: hrEmployment.id,
        version: hrEmployment.version,
        startOn: hrEmployment.startOn,
        endOn: hrEmployment.endOn,
        status: hrEmployment.status,
      })
      .from(hrEmployment)
      .where(
        and(
          eq(hrEmployment.companyId, ctx.companyId),
          eq(hrEmployment.personId, personId),
          inArray(hrEmployment.status, ['active', 'ended'])
        )
      )
      .orderBy(asc(hrEmployment.startOn));
    employmentSnapshot = employments;
    if (
      definition.entitlementMode === 'monthly' &&
      (!employments.length ||
        employments.some((e: any) => e.status === 'ended' && !e.endOn))
    )
      anchorMissing = true;
    else if (definition.entitlementMode === 'monthly') {
      const earned =
        year < currentYear ? 12 : year === currentYear ? month - 1 : 0;
      for (let m = (old?.accruedThrough ?? 0) + 1; m <= earned; m++) {
        const start = `${year}-${String(m).padStart(2, '0')}-01`,
          end = new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
        const length = Number(end.slice(8, 10));
        const covered = Array.from(
          { length },
          (_, d) =>
            `${year}-${String(m).padStart(2, '0')}-${String(d + 1).padStart(2, '0')}`
        ).every((date) =>
          employments.some(
            (e: any) => e.startOn <= date && (!e.endOn || e.endOn >= date)
          )
        );
        if (covered) accrue += definition.monthlyAccrualMinutes;
      }
      through = Math.max(through, earned);
    }
  }
  const grantDue =
    grantCandidate &&
    (!needsAnnualCoverage || annualFullGrantAllowed(employmentSnapshot, year));
  if (grantDue) grant = definition.annualGrantMinutes;
  const available =
    (old?.grantedMinutes ?? 0) +
    (old?.accruedMinutes ?? 0) +
    (old?.adjustedMinutes ?? 0) -
    (old?.reservedMinutes ?? 0) -
    (old?.usedMinutes ?? 0) +
    grant +
    accrue;
  return {
    old,
    closedToAccountId: closed?.id ?? old?.closedToAccountId ?? null,
    id: old?.id ?? getUuid(),
    definition,
    policy,
    personId,
    year,
    grant,
    grantDue,
    accrue,
    through,
    anchorMissing,
    available,
    employmentSnapshot,
    eligibilityCheck,
  };
}
export function balanceSteps(
  ctx: HrContext,
  plan: BalancePlan,
  q: any
): AtomicStep[] {
  const { old, id, policy, personId, year, grant, accrue, through } = plan;
  const steps: AtomicStep[] = [
    ...(plan.grantDue || through > (old?.accruedThrough ?? 0)
      ? (plan.eligibilityCheck?.guards() ?? [])
      : []),
    // Distinct NOT NULL marker: a failed employment CAS must keep its original error.
    companyGuard(
      ctx,
      legacyOpenCondition(ctx, personId, policy.key),
      CLOSED,
      'timezone'
    ),
    (through > (old?.accruedThrough ?? 0) ||
      (plan.grantDue &&
        plan.definition.annualGrantStrategy === 'full_year_coverage')) &&
      companyGuard(
        ctx,
        sql`
      (select count(*) from ${hrEmployment} where ${hrEmployment.companyId}=${ctx.companyId} and ${hrEmployment.personId}=${personId} and ${hrEmployment.status} in ('active','ended'))=${plan.employmentSnapshot.length}
      and not exists(select 1 from ${hrEmployment} where ${hrEmployment.companyId}=${ctx.companyId} and ${hrEmployment.personId}=${personId} and ${hrEmployment.status} in ('active','ended') and not exists(
        select 1 from json_each(${JSON.stringify(plan.employmentSnapshot)}) as employment_snapshot
        where json_extract(employment_snapshot.value,'$.id')=${hrEmployment.id}
          and json_extract(employment_snapshot.value,'$.version')=${hrEmployment.version}
          and json_extract(employment_snapshot.value,'$.startOn')=${hrEmployment.startOn}
          and json_extract(employment_snapshot.value,'$.endOn') is ${hrEmployment.endOn}
          and json_extract(employment_snapshot.value,'$.status')=${hrEmployment.status}
      ))`,
        'Employment changed during accrual. Refresh and try again.'
      ),
    old
      ? claim(ctx, hrLeaveBalance, old.id, old.version)
      : companyGuard(
          ctx,
          sql`not exists(select 1 from ${hrLeaveBalance} where ${hrLeaveBalance.companyId}=${ctx.companyId} and ${hrLeaveBalance.personId}=${personId} and ${hrLeaveBalance.policyKey}=${policy.key} and ${hrLeaveBalance.year}=${year})`
        ),
    !old &&
      q.insert(hrLeaveBalance).values({
        id,
        companyId: ctx.companyId,
        personId,
        policyKey: policy.key,
        year,
        updatedAt: Date.now(),
      }),
  ];
  if (plan.grantDue || through > (old?.accruedThrough ?? 0))
    steps.push(
      q
        .update(hrLeaveBalance)
        .set({
          grantedMinutes: sql`${hrLeaveBalance.grantedMinutes}+${grant}`,
          accruedMinutes: sql`${hrLeaveBalance.accruedMinutes}+${accrue}`,
          annualGranted: plan.grantDue ? true : (old?.annualGranted ?? false),
          accruedThrough: through,
          version: sql`${hrLeaveBalance.version}+1`,
          updatedAt: Date.now(),
        })
        .where(eq(hrLeaveBalance.id, id))
    );
  if (plan.grantDue)
    steps.push(
      ledger(
        ctx,
        q,
        id,
        `grant:${id}`,
        'grant',
        grant,
        'Configured annual company grant'
      )
    );
  if (through > (old?.accruedThrough ?? 0))
    steps.push(
      ledger(
        ctx,
        q,
        id,
        `accrue:${id}:${through}`,
        'accrue',
        accrue,
        'Completed calendar months fully covered by confirmed employment'
      )
    );
  return steps;
}
export function ledger(
  ctx: HrContext,
  q: any,
  balanceId: string,
  eventKey: string,
  kind: string,
  minutes: number,
  reason: string,
  requestId?: string
) {
  return q.insert(hrLeaveLedger).values({
    id: getUuid(),
    companyId: ctx.companyId,
    balanceId,
    eventKey,
    kind,
    minutes,
    reason,
    requestId: requestId ?? null,
    actorId: ctx.userId,
    createdAt: Date.now(),
  });
}
export async function balances(
  ctx: HrContext,
  raw: Record<string, unknown>,
  rosterV2 = false
): Promise<LeaveBalances> {
  await current(ctx);
  const input = z
    .object({
      year: z.coerce.number().int().min(2000).max(2199),
      personId: identifier.optional(),
    })
    .parse(raw);
  const personId = input.personId ?? ctx.personId;
  if (!personId)
    throw new HrError(
      'Your account is not linked to an employee. Contact HR.',
      403
    );
  if (personId !== ctx.personId && !canManage(ctx))
    throw new HrError('You cannot read another employee leave balance.', 403);
  const person = await scoped(ctx, hrPerson, personId);
  const policies = await publishedPolicies(ctx);
  const visiblePolicyIds = canManage(ctx)
    ? undefined
    : new Set((await configuration(ctx)).policies.map((policy) => policy.id));
  const items: LeaveBalanceDto[] = [];
  for (const policy of policies) {
    if (
      (JSON.parse(policy.definitionJson) as LeavePolicyDefinition).funding
        ?.kind === 'entitlement_lots'
    )
      continue;
    const p = await balancePlan(ctx, personId, policy, input.year);
    // Keep already-owned history visible after a scope change, but don't expose
    // newly excluded policy names for which the employee has no balance.
    if (visiblePolicyIds && !visiblePolicyIds.has(policy.id) && !p.old)
      continue;
    const roster = p.definition.calculation?.mode === 'roster';
    if (roster && !(rosterV2 && isolatedRosterIntegrationEnabled()))
      throw new HrError('Update your client to view this leave request.', 409);
    const rows = p.old
      ? await db()
          .select()
          .from(hrLeaveLedger)
          .where(
            and(
              eq(hrLeaveLedger.companyId, ctx.companyId),
              eq(hrLeaveLedger.balanceId, p.id)
            )
          )
          .orderBy(desc(hrLeaveLedger.createdAt))
          .limit(100)
      : [];
    items.push({
      ...(roster ? { calculationMode: 'roster' as const } : {}),
      personId,
      personName: person.fullName,
      policyId: policy.id,
      policyKey: policy.key,
      policyName: p.definition.name,
      policyNameTranslations: p.definition.nameTranslations,
      policyCode: p.definition.code,
      year: input.year,
      dailyMinutes: p.definition.dailyMinutes,
      grantedMinutes: p.old?.grantedMinutes ?? 0,
      accruedMinutes: p.old?.accruedMinutes ?? 0,
      adjustedMinutes: p.old?.adjustedMinutes ?? 0,
      reservedMinutes: p.old?.reservedMinutes ?? 0,
      usedMinutes: p.old?.usedMinutes ?? 0,
      accrualDueMinutes: p.grant + p.accrue,
      ...(p.definition.quotaMode === 'unlimited'
        ? { quotaMode: 'unlimited' as const }
        : {}),
      // Preserve the legacy numeric wire contract; this value is not a quota
      // when quotaMode is unlimited, so current clients must not display it.
      availableMinutes:
        p.definition.quotaMode === 'unlimited' ? 0 : p.available,
      version: p.old?.version ?? 0,
      closedToAccountId: p.closedToAccountId,
      ledger: rows.map((r: any) => ({
        id: r.id,
        kind: r.kind,
        minutes: r.minutes,
        reason: r.reason,
        requestId: r.requestId,
        createdAt: r.createdAt,
      })),
    });
  }
  const accounts = await db()
    .select()
    .from(hrLeaveEntitlementAccount)
    .where(
      and(
        eq(hrLeaveEntitlementAccount.companyId, ctx.companyId),
        eq(hrLeaveEntitlementAccount.personId, personId)
      )
    );
  const rosterKeys = new Set(
    policies
      .filter(
        (policy: any) =>
          JSON.parse(policy.definitionJson).calculation?.mode === 'roster'
      )
      .map((policy: any) => policy.key)
  );
  if (
    accounts.some((account: any) => rosterKeys.has(account.policyKey)) &&
    !(rosterV2 && isolatedRosterIntegrationEnabled())
  )
    throw new HrError('Update your client to view this leave request.', 409);
  const fundingAccounts = (await accountSummaries(ctx, accounts, rosterV2)).map(
    (account) =>
      rosterKeys.has(account.policyKey)
        ? { ...account, calculationMode: 'roster' as const }
        : account
  );
  await current(ctx);
  return {
    year: input.year,
    personId,
    items,
    canManage: canManage(ctx),
    fundingAccounts,
  };
}
export async function adjustEntitlement(
  ctx: HrContext,
  raw: unknown,
  rosterV2 = false
) {
  await manage(ctx, true);
  const data = z
    .object({
      personId: identifier,
      policyId: identifier,
      year: z.number().int().min(2000).max(2199),
      version: z.number().int().min(0),
      mode: z.enum(['adjust', 'accrue']).default('adjust'),
      minutes: z.number().int().min(-527040).max(527040).optional(),
      reason: z.string().trim().min(1).max(1000),
      idempotencyKey,
    })
    .strict()
    .parse(raw);
  const policy = await scoped(ctx, hrLeavePolicy, data.policyId);
  if (
    (JSON.parse(policy.definitionJson) as LeavePolicyDefinition).calculation
      ?.mode === 'roster' &&
    !(rosterV2 && isolatedRosterIntegrationEnabled())
  )
    throw new HrError('Update your client to view this leave request.', 409);
  const replay = await previous(ctx, 'entitlement.adjust', data);
  if (replay) return replay;
  if (
    (JSON.parse(policy.definitionJson) as LeavePolicyDefinition).quotaMode ===
    'unlimited'
  )
    throw new HrError('Unlimited leave has no quota to adjust.', 409);
  if (
    (JSON.parse(policy.definitionJson) as LeavePolicyDefinition).funding
      ?.kind === 'entitlement_lots'
  )
    throw new HrError(
      'Use the entitlement-lot grant and accrual actions for this policy.'
    );
  await assertLegacyOpen(ctx, data.personId, policy.key);
  if (policy.status !== 'published' || !policy.isCurrent)
    throw new HrError('Select a current published leave policy.');
  await scoped(ctx, hrPerson, data.personId);
  const plan = await balancePlan(ctx, data.personId, policy, data.year);
  if (data.version !== (plan.old?.version ?? 0))
    throw new HrError('Leave balance changed. Refresh and try again.', 409);
  if (
    data.mode === 'adjust' &&
    (!data.minutes || !Number.isInteger(data.minutes))
  )
    throw new HrError('A nonzero minute adjustment is required.');
  if (data.mode === 'accrue' && plan.anchorMissing)
    throw new HrError(
      'Confirm employment start date before monthly accrual, or grant minutes manually.'
    );
  const delta = data.mode === 'adjust' ? data.minutes! : 0;
  if (!plan.definition.allowNegative && plan.available + delta < 0)
    throw new HrError(
      'Adjustment cannot reduce balance below reserved and used leave.'
    );
  return persist(
    ctx,
    'entitlement.adjust',
    data,
    { id: plan.id },
    (q) => [
      claim(
        ctx,
        hrLeavePolicy,
        policy.id,
        policy.version,
        eq(hrLeavePolicy.isCurrent, true)
      ),
      ...balanceSteps(ctx, plan, q),
      q
        .update(hrLeaveBalance)
        .set({
          adjustedMinutes: sql`${hrLeaveBalance.adjustedMinutes}+${delta}`,
          version: sql`${hrLeaveBalance.version}+1`,
          updatedAt: Date.now(),
        })
        .where(eq(hrLeaveBalance.id, plan.id)),
      !plan.definition.allowNegative &&
        companyGuard(
          ctx,
          sql`exists(select 1 from ${hrLeaveBalance} where ${hrLeaveBalance.id}=${plan.id} and ${hrLeaveBalance.grantedMinutes}+${hrLeaveBalance.accruedMinutes}+${hrLeaveBalance.adjustedMinutes}>=${hrLeaveBalance.reservedMinutes}+${hrLeaveBalance.usedMinutes})`,
          'Insufficient leave balance.'
        ),
      delta !== 0 &&
        ledger(
          ctx,
          q,
          plan.id,
          `adjust:${data.idempotencyKey}`,
          'adjust',
          delta,
          data.reason
        ),
    ],
    {
      personId: data.personId,
      before: plan.old,
      after: {
        delta,
        grant: plan.grant,
        accrue: plan.accrue,
        reason: data.reason,
      },
    }
  );
}
