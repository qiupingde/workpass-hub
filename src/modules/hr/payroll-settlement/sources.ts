import { sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrCompany } from '@/config/db/hr-core-schema';
import { hrLeaveSegment } from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { hrPayrollSourceClaim } from '@/config/db/hr-payroll-settlement-schema';
import type {
  PayrollSettlementIntent,
  PayrollSettlementPage,
  PayrollSettlementPreview,
} from '@/config/hr/payroll-settlement';
import type { PayrollWindowInput } from '@/config/hr/payroll-windows';
import type { HrContext } from '@/config/hr/types';

import { parseRosterSnapshot } from '../leave-management/roster-snapshot';
import { preparePayrollClaimSources } from './claim-sources';
import {
  capturePayrollClaimSetting,
  PayrollClaimDisabledError,
} from './claim-tenant-setting';
import { prepareRosterCoverageAdoption } from './roster-coverage-adoption';
import { prepareFrozenRosterPayrollCandidate } from './roster-payroll-source-candidate';
import {
  boundedJson,
  hash,
  HrError,
  payrollGuard,
  setCondition,
  type PayrollRow,
} from './shared';
import { loadPayrollSourceData, selectPayrollPolicy } from './source-data';
import { preparePayrollMoney } from './source-money';
import { loadPayrollQuantities } from './source-quantities';
import { preparePayrollTime } from './source-time';

export const pageOf = <T>(
  items: T[],
  page = 1,
  pageSize = 20
): PayrollSettlementPage<T> => ({
  items: items.slice((page - 1) * pageSize, page * pageSize),
  total: items.length,
  page,
  pageSize,
});
export async function preparePayrollSources(
  ctx: HrContext,
  intent: PayrollSettlementIntent,
  payroll?: PayrollRow,
  options: {
    excludeAllocations?: boolean;
    window?: PayrollWindowInput;
    frozenClaimsForRead?: Awaited<
      ReturnType<typeof preparePayrollClaimSources>
    >['snapshots'];
    internalStagedCash?: boolean;
    /** Test-only until cross-window absence ownership and policy are defined. */
    internalRoster?: 'business_date_per_request';
  } = {}
) {
  const selectedClaimIds = intent.claimRequestIds ?? [];
  if (
    selectedClaimIds.length &&
    intent.manualLines.some((line) => line.kind === 'reimbursement')
  )
    throw new HrError(
      'Manual reimbursements cannot be mixed with claim sources.',
      409
    );
  if (selectedClaimIds.length && !options.frozenClaimsForRead && options.window)
    throw new HrError(
      'Payroll reimbursement sources are not enabled for this payroll.',
      409
    );
  if (
    selectedClaimIds.length &&
    !options.frozenClaimsForRead &&
    process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED !== 'true'
  )
    throw new PayrollClaimDisabledError();
  const claimSetting =
    selectedClaimIds.length && !options.frozenClaimsForRead
      ? await capturePayrollClaimSetting(ctx.companyId)
      : null;
  if (claimSetting && !claimSetting.enabled)
    throw new PayrollClaimDisabledError();
  const claimSources = options.frozenClaimsForRead
    ? { snapshots: options.frozenClaimsForRead, guards: () => [] }
    : selectedClaimIds.length
      ? await preparePayrollClaimSources(ctx, intent.personId, selectedClaimIds)
      : null;
  const base = await loadPayrollSourceData(ctx, intent, payroll, options);
  const quantity = await loadPayrollQuantities(ctx, base);
  const rosterCandidates: Awaited<
    ReturnType<typeof prepareFrozenRosterPayrollCandidate>
  >[] = [];
  if (
    options.internalRoster &&
    base.managed.some((m) => m.calculationMode === 'roster')
  ) {
    if (options.window)
      throw new HrError('Roster candidate requires a monthly experiment.', 409);
    for (const managed of base.managed.filter(
      (m) => m.calculationMode === 'roster'
    )) {
      let frozen: ReturnType<typeof parseRosterSnapshot>;
      try {
        frozen = parseRosterSnapshot(
          JSON.parse(managed.snapshotJson).segmentSnapshot
        );
      } catch {
        throw new HrError('Roster leave evidence is invalid.', 409);
      }
      const actualDates = new Set(frozen.intervals.map((s) => s.date));
      if (
        base.segments.some(
          (s) => s.requestId !== managed.requestId && actualDates.has(s.date)
        )
      )
        throw new HrError(
          'Roster candidate needs isolated coverage dates.',
          409
        );
      const rates: Parameters<
        typeof prepareFrozenRosterPayrollCandidate
      >[0]['rates'] = {};
      for (const date of new Set(
        frozen.intervals
          .filter(
            (s) =>
              (s.businessDate >= base.period.startOn &&
                s.businessDate <= base.period.endOn) ||
              (s.date >= base.period.startOn && s.date <= base.period.endOn)
          )
          .map((s) => s.businessDate)
      )) {
        const policy = selectPayrollPolicy(base.policies, date)?.definition;
        const d = policy?.deductions;
        if (!policy?.rosterUnpaid)
          throw new HrError(
            'Roster payroll policy is not explicitly configured.',
            409
          );
        if (
          !d ||
          d.kind !== 'explicit_coverage' ||
          !d.unpaidLeave.enabled ||
          !d.unpaidLeave.rate ||
          d.unit !== 'minute'
        )
          throw new HrError(
            'Roster candidate needs an explicit per-minute unpaid rate.',
            409
          );
        if (date >= base.period.startOn && date <= base.period.endOn)
          rates[date] = d.unpaidLeave.rate;
      }
      rosterCandidates.push(
        await prepareFrozenRosterPayrollCandidate({
          gate: 'internal_roster_payroll_v2',
          companyId: ctx.companyId,
          personId: intent.personId,
          requestId: managed.requestId,
          window: { startOn: base.period.startOn, endOn: base.period.endOn },
          rates,
          absenceDates: [],
        })
      );
    }
  }
  const time = preparePayrollTime(base, quantity),
    money = preparePayrollMoney(
      base,
      quantity,
      time,
      claimSources?.snapshots,
      rosterCandidates
    );
  // A leave approved concurrently on a spillover actual date must not be
  // missed by the business-month source query. Conservative until interval
  // attribution is available to every leave consumer.
  const rosterDates = [
    ...new Set(
      rosterCandidates.flatMap((r) => r.lines.flatMap((l) => l.actualDates))
    ),
  ];
  const rosterIds = rosterCandidates.map((r) => r.requestId);
  const rosterDateSet = JSON.stringify(rosterDates),
    rosterIdSet = JSON.stringify(rosterIds);
  const otherLeaveClear = sql`not exists(select 1 from ${hrLeaveRequest} l where l.company_id=${ctx.companyId} and l.person_id=${intent.personId} and l.status='approved' and l.id not in(select value from json_each(${rosterIdSet})) and exists(select 1 from json_each(${rosterDateSet}) d where (l.start_on<=d.value and l.end_on>=d.value) or exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id=l.id and s.date=d.value)))`;
  if (rosterDates.length) {
    const [check] = await db()
      .select({
        ok: sql<number>`case when ${otherLeaveClear} then 1 else 0 end`,
      })
      .from(hrCompany)
      .where(sql`${hrCompany.id}=${ctx.companyId}`);
    if (Number(check?.ok) !== 1)
      money.issues.push({
        code: 'payroll_roster_leave_conflict',
        severity: 'blocker',
        date: null,
        sourceId: null,
        lineKey: null,
      });
  }
  const coverageAdoption = await prepareRosterCoverageAdoption(
    ctx,
    intent,
    payroll?.id,
    rosterCandidates
  );
  money.issues.push(...coverageAdoption.issues);
  const keys = money.claims.map((c) => c.componentKey),
    groupKeys = [
      ...new Set(money.claims.flatMap((c) => (c.groupKey ? [c.groupKey] : []))),
    ];
  const claimsWhere = sql`${hrPayrollSourceClaim.companyId}=${ctx.companyId} and ${hrPayrollSourceClaim.personId}=${intent.personId} and ${hrPayrollSourceClaim.status}='active' and ${hrPayrollSourceClaim.payrollId}<>${payroll?.id ?? ''} and (${hrPayrollSourceClaim.componentKey} in(select value from json_each(${JSON.stringify(keys)})) or ${hrPayrollSourceClaim.groupKey} in(select value from json_each(${JSON.stringify(groupKeys)})))`;
  const existing: Array<typeof hrPayrollSourceClaim.$inferSelect> = await db()
    .select()
    .from(hrPayrollSourceClaim)
    .where(claimsWhere)
    .limit(5001);
  if (existing.length > 5000)
    throw new HrError('Payroll sources exceed the supported capacity.', 422);
  for (const c of existing) {
    const own = money.claims.find((p) => p.componentKey === c.componentKey);
    const group = money.claims.find(
      (p) => p.groupKey && p.groupKey === c.groupKey
    );
    if (
      own ||
      (group &&
        group.wholeAllocationFingerprint !== c.wholeAllocationFingerprint)
    )
      money.issues.push({
        code: own
          ? 'payroll_source_already_adopted'
          : 'payroll_cross_month_allocation_changed',
        severity: 'blocker',
        date: c.actualDate,
        sourceId: c.sourceId,
        lineKey: null,
      });
  }
  const { period: _posting, ...intentRest } = intent;
  const intentFingerprint = hash(
    options.window ? { ...intentRest, window: options.window } : intent
  );
  const state = {
    personId: intent.personId,
    period: base.period,
    ...(coverageAdoption.fingerprint.length
      ? { rosterCoverageClaims: coverageAdoption.fingerprint }
      : {}),
    ...(rosterCandidates.length
      ? {
          experimentalRoster: {
            policy: options.internalRoster,
            snapshots: rosterCandidates.map((r) => r.capturedSnapshot),
          },
        }
      : {}),
    time: base.times.map((t) => ({ id: t.id, version: t.version })),
    ...(base.priorTimes.length
      ? {
          previousOvernightTime: base.priorTimes.map((t) => ({
            id: t.id,
            version: t.version,
          })),
        }
      : {}),
    employment: base.employment.map((e) => ({
      id: e.id,
      version: e.version,
      startOn: e.startOn,
      endOn: e.endOn,
      status: e.status,
    })),
    policies: base.policies.map((p) => ({
      id: p.id,
      version: p.version,
      definition: p.definitionJson,
    })),
    leaves: base.leaves.map((l) => ({ id: l.id, version: l.version })),
    // Preserve pre-0050 fingerprints for historical fixed-date segments.
    segments: base.segments.map(({ businessDate, ...legacy }) =>
      businessDate === null ? legacy : { ...legacy, businessDate }
    ),
    managed: base.managed.map((m) => ({
      requestId: m.requestId,
      snapshotJson: m.snapshotJson,
    })),
    quantities: quantity.statements.map((s) => ({
      id: s.row.id,
      version: s.row.version,
      fingerprint: s.row.sourceFingerprint,
    })),
    allocations: base.allocations.map((a) => ({
      id: a.id,
      version: a.version,
      amountCents: a.amountCents,
      advanceId: a.advanceId,
    })),
    ...(base.installmentFunding.length
      ? {
          installmentFunding: base.installmentFunding.map(
            ({ advance, payments }) => ({
              advanceId: advance.id,
              version: advance.version,
              approvedCents: advance.amountCents,
              allocatedCents: advance.allocatedCents,
              refundedCents: advance.refundedCents,
              payments: payments.map((p) => ({
                id: p.id,
                version: p.version,
                kind: p.kind,
                amountCents: p.amountCents,
                paidOn: p.paidOn,
                status: p.status,
                reversesPaymentId: p.reversesPaymentId,
              })),
            })
          ),
        }
      : {}),
    provenances: time.provenances,
    claims: existing.map((c) => ({
      id: c.id,
      status: c.status,
      group: c.wholeAllocationFingerprint,
    })),
    intentFingerprint,
    ...(claimSources ? { expenseClaimSources: claimSources.snapshots } : {}),
    ...(options.window ? { window: options.window } : {}),
  };
  const usedPolicies = new Set([
    ...money.lines.flatMap((l) => l.policyReferences.map((p) => p.id)),
    ...time.provenances.flatMap((p) => [
      p.anchorPolicy.id,
      ...p.policyReferences.map((r) => r.id),
    ]),
  ]);
  const relevantClaims = existing.filter((c) =>
    money.claims.some(
      (p) =>
        p.componentKey === c.componentKey ||
        (p.groupKey &&
          p.groupKey === c.groupKey &&
          p.wholeAllocationFingerprint !== c.wholeAllocationFingerprint)
    )
  );
  const sourceFingerprint = hash({
    ...state,
    claims: relevantClaims.map((c) => ({
      id: c.id,
      status: c.status,
      group: c.wholeAllocationFingerprint,
    })),
    policies: state.policies.filter((p) => usedPolicies.has(p.id)),
    allocations: state.allocations.map(({ version, ...a }) => a),
  });
  const result = {
    totals: money.issues.length ? null : money.totals,
    lines: money.lines,
    sources: money.sources,
    provenances: time.provenances,
    slices: time.slices,
    deductionCoverage: money.deductionCoverage,
    issues: money.issues,
    ...(options.window ? { deferredAllowances: money.deferredAllowances } : {}),
  };
  const source = {
    state,
    claims: money.claims,
    lineSources: Object.fromEntries(money.lineSources),
  };
  // D1's row bound applies to all text columns together, not merely each JSON field.
  boundedJson({ input: intent, source, result });
  const preview = (
    linePage = 1,
    sourcePage = 1,
    pageSize = 20
  ): PayrollSettlementPreview => ({
    status: result.totals ? 'ready' : 'blocked',
    personId: intent.personId,
    period: base.period,
    sourceFingerprint,
    intentFingerprint,
    sourceCurrent: true,
    totals: result.totals,
    lines: pageOf(result.lines, linePage, pageSize),
    sources: pageOf(result.sources, sourcePage, pageSize),
    provenanceCount: time.provenances.length,
    sliceCount: time.slices.length,
    deductionCoverage: result.deductionCoverage,
    issues: result.issues,
    canCreate: !!result.totals && ctx.permissions.includes('payroll.write'),
  });
  return {
    base,
    quantity,
    result,
    source,
    sourceFingerprint,
    intentFingerprint,
    preview,
    guards: () => [
      ...base.guards(),
      ...coverageAdoption.guards(),
      ...(rosterDates.length ? [payrollGuard(ctx, otherLeaveClear)] : []),
      ...rosterCandidates.map((r) => r.sourceGuard()),
      ...quantity.guards(),
      ...(claimSetting ? [claimSetting.guard] : []),
      ...(claimSources?.guards() ?? []),
      payrollGuard(
        ctx,
        setCondition(hrPayrollSourceClaim, claimsWhere, existing, [
          'id',
          'status',
          'wholeAllocationFingerprint',
        ])
      ),
    ],
  };
}
export type PreparedPayrollSources = Awaited<
  ReturnType<typeof preparePayrollSources>
>;
export type SavedPayrollResult = PreparedPayrollSources['result'];
export type SavedPayrollSource = PreparedPayrollSources['source'];
