import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrCompany, hrEmployment, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrLeaveEntitlementAccount as accounts,
  hrLeaveEntitlementCycle as cycles,
  hrLeaveEntitlementEvent as events,
  hrLeaveEntitlementLot as lots,
} from '@/config/db/hr-leave-entitlement-schema';
import {
  hrLeaveBalance,
  hrLeaveCalendar,
  hrLeavePolicy,
} from '@/config/db/hr-leave-management-schema';
import type { LeavePolicyDefinition } from '@/config/hr/leave-management';
import type {
  PayrollSettlementLeaveBalance,
  PayrollSettlementLeaveSnapshot,
} from '@/config/hr/payroll-settlement';
import type { HrContext } from '@/config/hr/types';

import { permissionGuard } from '../core';
import {
  EntitlementMathError,
  planAutomaticEntitlements,
} from '../leave-entitlements/math';
import { readBatch } from '../read-batch';
import {
  current,
  date,
  HrError,
  id,
  manager,
  payrollGuard,
  setCondition,
} from './shared';

type Account = typeof accounts.$inferSelect;
type Cycle = typeof cycles.$inferSelect;
type Lot = typeof lots.$inferSelect;
type Event = typeof events.$inferSelect;
type Policy = typeof hrLeavePolicy.$inferSelect;
type Balance = typeof hrLeaveBalance.$inferSelect;
type Employment = typeof hrEmployment.$inferSelect;
function frozenPolicyName(policy: Policy | undefined) {
  if (!policy) return { policyName: '' };
  const definition = JSON.parse(policy.definitionJson) as LeavePolicyDefinition;
  return {
    policyName: definition.name,
    ...(definition.nameTranslations
      ? { policyNameTranslations: definition.nameTranslations }
      : {}),
  };
}

type Due = { ticks: number | null; issue: string | null };
const due = (ticks: number): Due => ({ ticks, issue: null });
const unknown = (issue: string): Due => ({ ticks: null, issue });
const numeric = (value: number) => {
  if (!Number.isSafeInteger(value))
    throw new HrError(
      'Leave ledger quantity exceeds the supported exact range.',
      422
    );
  return value;
};
const sum = (values: number[]) => {
  const total = values.reduce(
    (result, value) => result + BigInt(numeric(value)),
    0n
  );
  if (
    total > BigInt(Number.MAX_SAFE_INTEGER) ||
    total < BigInt(Number.MIN_SAFE_INTEGER)
  )
    throw new HrError(
      'Leave ledger quantity exceeds the supported exact range.',
      422
    );
  return Number(total);
};
function legacyDue(
  policy: Policy | undefined,
  row: Balance | undefined,
  year: number,
  effectiveDate: string,
  employment: Employment[],
  closed: boolean
): Due {
  if (closed) return due(0);
  if (!policy?.isCurrent)
    return unknown('payroll_leave_current_policy_unavailable');
  const d = JSON.parse(policy.definitionJson) as LeavePolicyDefinition;
  if (d.funding?.kind === 'entitlement_lots')
    return unknown('payroll_leave_legacy_transfer_required');
  const currentYear = Number(effectiveDate.slice(0, 4)),
    currentMonth = Number(effectiveDate.slice(5, 7));
  if (d.entitlementMode === 'manual') return due(0);
  if (d.entitlementMode === 'annual')
    return due(
      !row?.annualGranted && year <= currentYear
        ? numeric(d.annualGrantMinutes)
        : 0
    );
  if (
    !employment.length ||
    employment.some((e) => e.status === 'ended' && !e.endOn)
  )
    return unknown('payroll_leave_employment_unresolved');
  const earned =
    year < currentYear ? 12 : year === currentYear ? currentMonth - 1 : 0;
  const increments: number[] = [];
  for (let m = (row?.accruedThrough ?? 0) + 1; m <= earned; m++) {
    const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
    let covered = true;
    for (let day = 1; day <= last; day++) {
      const on = `${year}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (
        !employment.some((e) => e.startOn <= on && (!e.endOn || e.endOn >= on))
      ) {
        covered = false;
        break;
      }
    }
    if (covered) increments.push(d.monthlyAccrualMinutes);
  }
  return due(sum(increments));
}
function lotDue(
  account: Account,
  policy: Policy | undefined,
  effectiveDate: string,
  personStatus: string,
  employment: Employment[],
  accountCycles: Cycle[],
  posted: Event[]
): Due {
  if (!policy?.isCurrent)
    return unknown('payroll_leave_current_policy_unavailable');
  const d = JSON.parse(policy.definitionJson) as LeavePolicyDefinition,
    f = d.funding;
  if (f?.kind !== 'entitlement_lots' || f.unit !== account.unit)
    return unknown('payroll_leave_account_policy_mismatch');
  if (d.entitlementMode === 'manual' || personStatus !== 'active')
    return due(0);
  if (
    !employment.length ||
    employment.some((e) => e.status === 'ended' && !e.endOn)
  )
    return unknown('payroll_leave_employment_unresolved');
  try {
    return due(
      planAutomaticEntitlements({
        unit: f.unit,
        mode: d.entitlementMode,
        grantTicks: f.grantTicks,
        grantStartOn: f.grantStartOn,
        accountStartOn: account.automaticGrantStartOn,
        asOf: effectiveDate,
        expiry: f.automaticExpiry,
        employment: employment.map((e) => ({
          startOn: e.startOn,
          endOn: e.endOn,
        })),
        postedPeriodKeys: posted.map(
          (e) => JSON.parse(e.snapshotJson).periodKey
        ),
        cycles: accountCycles.map((c) => ({
          year: c.year,
          status: c.status as 'open' | 'settled',
          rule: JSON.parse(c.carryRuleJson),
        })),
      }).totalTicks
    );
  } catch (error) {
    if (error instanceof EntitlementMathError)
      return unknown(`payroll_leave_${error.code}`);
    throw error;
  }
}

/** Approval-only projection of the current posted ledger. asOf evaluates eligibility;
 * this does not reconstruct a past ledger or post grants/expiry/carry transactions. */
export async function preparePayrollLeaveSnapshot(
  ctx: HrContext,
  personId: string,
  asOf: number
) {
  await manager(ctx, 'payroll.approve');
  id.parse(personId);
  z.number().int().nonnegative().safe().parse(asOf);
  const accountWhere = and(
      eq(accounts.companyId, ctx.companyId),
      eq(accounts.personId, personId)
    )!,
    balanceWhere = and(
      eq(hrLeaveBalance.companyId, ctx.companyId),
      eq(hrLeaveBalance.personId, personId)
    )!,
    personWhere = and(
      eq(hrPerson.companyId, ctx.companyId),
      eq(hrPerson.id, personId)
    )!,
    employmentWhere = sql`${hrEmployment.companyId}=${ctx.companyId} and ${hrEmployment.personId}=${personId} and ${hrEmployment.status} in ('active','ended')`,
    lotWhere = sql`${lots.companyId}=${ctx.companyId} and ${lots.accountId} in(select ${accounts.id} from ${accounts} where ${accountWhere})`,
    cycleWhere = sql`${cycles.companyId}=${ctx.companyId} and ${cycles.accountId} in(select ${accounts.id} from ${accounts} where ${accountWhere})`,
    eventWhere = sql`${events.companyId}=${ctx.companyId} and ${events.kind}='automatic_period' and ${events.accountId} in(select ${accounts.id} from ${accounts} where ${accountWhere})`,
    policyWhere = sql`${hrLeavePolicy.companyId}=${ctx.companyId} and ${hrLeavePolicy.status}='published' and (${hrLeavePolicy.isCurrent}=1 or ((${hrLeavePolicy.key} in(select ${accounts.policyKey} from ${accounts} where ${accountWhere}) or ${hrLeavePolicy.key} in(select ${hrLeaveBalance.policyKey} from ${hrLeaveBalance} where ${balanceWhere})) and not exists(select 1 from ${hrLeavePolicy} newer where newer.company_id=${ctx.companyId} and newer.key=${hrLeavePolicy.key} and newer.status='published' and newer.revision>${hrLeavePolicy.revision})))`,
    calendarWhere = eq(hrLeaveCalendar.companyId, ctx.companyId);
  const [
    people,
    companies,
    calendarRows,
    accountRows,
    balanceRows,
    lotRows,
    cycleRows,
    eventRows,
    policyRows,
    employmentRows,
  ] = await readBatch<
    [
      Array<typeof hrPerson.$inferSelect>,
      Array<typeof hrCompany.$inferSelect>,
      Array<typeof hrLeaveCalendar.$inferSelect>,
      Account[],
      Balance[],
      Lot[],
      Cycle[],
      Event[],
      Policy[],
      Employment[],
    ]
  >([
    db().select().from(hrPerson).where(personWhere),
    db().select().from(hrCompany).where(eq(hrCompany.id, ctx.companyId)),
    db().select().from(hrLeaveCalendar).where(calendarWhere),
    db()
      .select()
      .from(accounts)
      .where(accountWhere)
      .orderBy(accounts.id)
      .limit(201),
    db()
      .select()
      .from(hrLeaveBalance)
      .where(balanceWhere)
      .orderBy(hrLeaveBalance.id)
      .limit(2001),
    db().select().from(lots).where(lotWhere).orderBy(lots.id).limit(5001),
    db().select().from(cycles).where(cycleWhere).orderBy(cycles.id).limit(2001),
    db().select().from(events).where(eventWhere).orderBy(events.id).limit(5001),
    db()
      .select()
      .from(hrLeavePolicy)
      .where(policyWhere)
      .orderBy(hrLeavePolicy.id)
      .limit(501),
    db()
      .select()
      .from(hrEmployment)
      .where(employmentWhere)
      .orderBy(hrEmployment.id)
      .limit(201),
  ]);
  const person = people[0],
    company = companies[0];
  if (!person || !company)
    throw new HrError('Payroll employee not found.', 404);
  if (
    accountRows.length > 200 ||
    balanceRows.length > 2000 ||
    lotRows.length > 5000 ||
    cycleRows.length > 2000 ||
    eventRows.length > 5000 ||
    policyRows.length > 500 ||
    employmentRows.length > 200
  )
    throw new HrError(
      'Leave snapshot sources exceed the supported capacity.',
      422
    );
  const calendar = calendarRows[0],
    timezone = calendar
      ? JSON.parse(calendar.definitionJson).timezone
      : company.timezone,
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(asOf)),
    effectiveDate = date.parse(
      `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}-${parts.find((p) => p.type === 'day')!.value}`
    ),
    year = Number(effectiveDate.slice(0, 4));
  const policies = new Map(policyRows.map((p) => [p.key, p])),
    balances: PayrollSettlementLeaveBalance[] = [];
  const legacy = balanceRows.map((row) => ({
    row: row as Balance | undefined,
    policyKey: row.policyKey,
    year: row.year,
  }));
  for (const policy of policyRows) {
    const d = JSON.parse(policy.definitionJson) as LeavePolicyDefinition;
    if (
      policy.isCurrent &&
      d.funding?.kind !== 'entitlement_lots' &&
      !legacy.some((b) => b.policyKey === policy.key && b.year === year)
    )
      legacy.push({ row: undefined, policyKey: policy.key, year });
  }
  for (const entry of legacy.sort(
    (a, b) => a.policyKey.localeCompare(b.policyKey) || a.year - b.year
  )) {
    const { row, policyKey, year } = entry,
      policy = policies.get(policyKey),
      closedToAccountId =
        row?.closedToAccountId ??
        accountRows.find((a) => a.legacyPolicyKey === policyKey)?.id ??
        null,
      closed = Boolean(closedToAccountId || row?.closedAt),
      pending = legacyDue(
        policy,
        row,
        year,
        effectiveDate,
        employmentRows,
        closed
      ),
      available = sum([
        row?.grantedMinutes ?? 0,
        row?.accruedMinutes ?? 0,
        row?.adjustedMinutes ?? 0,
        -(row?.reservedMinutes ?? 0),
        -(row?.usedMinutes ?? 0),
      ]);
    balances.push({
      fundingKind: 'legacy_aggregate',
      policyKey,
      ...frozenPolicyName(policy),
      balanceId: row?.id ?? null,
      accountId: null,
      year,
      unit: 'minute',
      ticksPerUnit: 1,
      grantedTicks: row?.grantedMinutes ?? 0,
      accruedTicks: row?.accruedMinutes ?? 0,
      adjustedTicks: row?.adjustedMinutes ?? 0,
      reservedTicks: row?.reservedMinutes ?? 0,
      usedTicks: row?.usedMinutes ?? 0,
      availableTicks: available,
      accrualDueTicks: pending.ticks,
      accrualDueIssueCode: pending.issue,
      availableIncludingAccrualDueTicks:
        pending.ticks === null ? null : sum([available, pending.ticks]),
      closedToAccountId,
      includedInAvailable: !closed,
    });
  }
  for (const account of accountRows) {
    const policy = policies.get(account.policyKey),
      ownLots = lotRows.filter((l) => l.accountId === account.id),
      ownCycles = cycleRows.filter((c) => c.accountId === account.id),
      pending = lotDue(
        account,
        policy,
        effectiveDate,
        person.status,
        employmentRows,
        ownCycles,
        eventRows.filter((e) => e.accountId === account.id)
      ),
      remaining = (l: Lot) =>
        sum([
          l.grantedTicks,
          -l.reservedTicks,
          -l.usedTicks,
          -l.expiredTicks,
          -l.revokedTicks,
          -l.transferredOutTicks,
        ]);
    balances.push({
      fundingKind: 'entitlement_lots',
      accountId: account.id,
      accountVersion: account.version,
      year: null,
      policyKey: account.policyKey,
      ...frozenPolicyName(policy),
      unit: account.unit as 'minute' | 'day',
      ticksPerUnit: account.ticksPerUnit as 1 | 2,
      grantedTicks: sum(ownLots.map((l) => l.grantedTicks)),
      reservedTicks: sum(ownLots.map((l) => l.reservedTicks)),
      usedTicks: sum(ownLots.map((l) => l.usedTicks)),
      expiredTicks: sum(ownLots.map((l) => l.expiredTicks)),
      revokedTicks: sum(ownLots.map((l) => l.revokedTicks)),
      transferredOutTicks: sum(ownLots.map((l) => l.transferredOutTicks)),
      availableTicks: sum(
        ownLots
          .filter(
            (l) =>
              l.validFrom <= effectiveDate &&
              (!l.expiresOn || l.expiresOn >= effectiveDate)
          )
          .map(remaining)
      ),
      futureTicks: sum(
        ownLots.filter((l) => l.validFrom > effectiveDate).map(remaining)
      ),
      dueExpiryTicks: sum(
        ownLots
          .filter((l) => l.expiresOn !== null && l.expiresOn < effectiveDate)
          .map(remaining)
      ),
      accrualDueTicks: pending.ticks,
      accrualDueIssueCode: pending.issue,
      settlementDueYears: ownCycles
        .filter((c) => c.status === 'open' && `${c.year}-12-31` < effectiveDate)
        .map((c) => c.year)
        .sort(),
      legacyPolicyKey: account.legacyPolicyKey,
      includedInAvailable: true,
    });
  }
  const snapshot: PayrollSettlementLeaveSnapshot = {
    asOf,
    effectiveDate,
    basis: 'posted_ledger_at_approval',
    balances,
  };
  const guards = (_q?: ReturnType<typeof db>) => [
    permissionGuard(ctx),
    payrollGuard(
      ctx,
      sql`exists(select 1 from ${hrCompany} where ${hrCompany.id}=${ctx.companyId} and ${hrCompany.timezone}=${company.timezone})`
    ),
    ...[
      setCondition(hrPerson, personWhere, people),
      setCondition(hrLeaveCalendar, calendarWhere, calendarRows, [
        'companyId',
        'version',
        'definitionJson',
      ]),
      setCondition(accounts, accountWhere, accountRows, [
        'id',
        'version',
        'policyKey',
        'unit',
        'ticksPerUnit',
        'automaticGrantStartOn',
        'legacyPolicyKey',
      ]),
      setCondition(hrLeaveBalance, balanceWhere, balanceRows, [
        'id',
        'version',
        'policyKey',
        'year',
        'grantedMinutes',
        'accruedMinutes',
        'adjustedMinutes',
        'reservedMinutes',
        'usedMinutes',
        'accruedThrough',
        'annualGranted',
        'closedAt',
        'closedToAccountId',
      ]),
      setCondition(lots, lotWhere, lotRows, [
        'id',
        'version',
        'accountId',
        'validFrom',
        'expiresOn',
        'status',
        'grantedTicks',
        'reservedTicks',
        'usedTicks',
        'expiredTicks',
        'revokedTicks',
        'transferredOutTicks',
      ]),
      setCondition(cycles, cycleWhere, cycleRows, [
        'id',
        'version',
        'accountId',
        'year',
        'status',
        'carryRuleJson',
      ]),
      setCondition(events, eventWhere, eventRows, [
        'id',
        'accountId',
        'kind',
        'snapshotJson',
      ]),
      setCondition(hrLeavePolicy, policyWhere, policyRows, [
        'id',
        'key',
        'version',
        'revision',
        'isCurrent',
        'definitionJson',
      ]),
      setCondition(hrEmployment, employmentWhere, employmentRows, [
        'id',
        'version',
        'status',
        'startOn',
        'endOn',
      ]),
    ].map((condition) => payrollGuard(ctx, condition)),
  ];
  await current(ctx);
  return { snapshot, guards };
}
