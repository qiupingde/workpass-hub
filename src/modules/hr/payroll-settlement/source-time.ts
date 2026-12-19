import type { AttendanceCalculation } from '@/config/hr/attendance';
import type { PayrollWorkBuckets } from '@/config/hr/payroll-calculation';
import type {
  PayrollSettlementIssue,
  PayrollSettlementPolicyReference,
  PayrollSettlementSourceRow,
  PayrollSettlementTimeProvenance,
  PayrollSettlementTimeSlice,
} from '@/config/hr/payroll-settlement';

import { savedCalculationDates } from '../attendance/calculation-history';
import { allocatePayrollTime } from './math-time';
import { hash, stable } from './shared';
import { selectPayrollPolicy, type loadPayrollSourceData } from './source-data';
import type { loadPayrollQuantities } from './source-quantities';

export type PayrollBase = Awaited<ReturnType<typeof loadPayrollSourceData>>;
export type PayrollQuantities = Awaited<
  ReturnType<typeof loadPayrollQuantities>
>;
export type SelectedPayrollPolicy = NonNullable<
  ReturnType<typeof selectPayrollPolicy>
>;
export const emptyBuckets = (): PayrollWorkBuckets => ({
  normal: 0,
  early_ot: 0,
  late_ot: 0,
  rest_day: 0,
  public_holiday: 0,
});
export function policyReference(
  p: SelectedPayrollPolicy,
  appliedDates: string[]
): PayrollSettlementPolicyReference {
  const d = p.definition;
  return {
    id: p.row.id,
    key: p.row.policyKey,
    revision: p.row.revision,
    name: d.name,
    effectiveFrom: d.effectiveFrom,
    effectiveUntil: d.effectiveUntil,
    appliedDates: [...new Set(appliedDates)].sort(),
    timeBasis: d.timeBasis,
    actualDateAllocation: d.actualDateAllocation,
    base: d.base,
    premiumRates: d.premiumRates,
    deductions: d.deductions,
    ...(d.rosterUnpaid ? { rosterUnpaid: d.rosterUnpaid } : {}),
  };
}
export interface PayrollClaimPlan {
  componentKey: string;
  sourceKind: string;
  sourceId: string;
  sourceVersion: number | null;
  actualDate: string;
  groupKey: string | null;
  wholeAllocationFingerprint: string | null;
  snapshot: unknown;
}
export function preparePayrollTime(
  base: PayrollBase,
  quantity: PayrollQuantities
) {
  const issues: PayrollSettlementIssue[] = [],
    sources: PayrollSettlementSourceRow[] = [],
    provenances: PayrollSettlementTimeProvenance[] = [],
    slices: PayrollSettlementTimeSlice[] = [],
    claims: PayrollClaimPlan[] = [];
  const selected: Array<{
    time: (typeof base.times)[number];
    policy: SelectedPayrollPolicy;
    minutes: PayrollWorkBuckets;
    canonicalOvertime: number;
    normalDeduction: number;
  }> = [];
  const issue = (code: string, date: string | null, sourceId: string | null) =>
    issues.push({ code, severity: 'blocker', date, sourceId, lineKey: null });
  const q = quantity.data,
    groups = new Map<string, PayrollSettlementTimeProvenance>(),
    sourceDates = new Map<string, string[]>(),
    processed = new Set<string>();
  for (const time of base.times) {
    const policy = selectPayrollPolicy(base.policies, time.date);
    if (!policy) {
      issue('payroll_policy_missing', time.date, time.id);
      continue;
    }
    const row: PayrollSettlementSourceRow = {
      reference: {
        key: `time:${time.id}`,
        kind: 'timesheet',
        id: time.id,
        version: time.version,
        label: time.date,
        businessDate: null,
        actualDates: [time.date],
        canOpenRecord: false,
      },
      adopted: false,
      componentKeys: [],
      canonicalMinutes: {
        normal: time.normalMinutes,
        overtime: time.otMinutes,
      },
      selectedMinutes: null,
      quantity: null,
      quantityUnit: null,
      issueCodes: [],
    };
    sources.push(row);
    const link = q?.linkRows.filter((l) => l.timesheetId === time.id) ?? [];
    const hasDetailedAnchor = link.some((l) => {
      const c = q?.calcRows.find((r) => r.id === l.calculationId);
      return (
        c &&
        selectPayrollPolicy(base.policies, c.businessDate)?.definition
          .timeBasis !== 'canonical'
      );
    });
    if (policy.definition.timeBasis === 'canonical' && !hasDetailedAnchor) {
      const minutes = { ...emptyBuckets(), normal: time.normalMinutes };
      selected.push({
        time,
        policy,
        minutes,
        canonicalOvertime: time.otMinutes,
        normalDeduction: 0,
      });
      claims.push({
        componentKey: `time:${time.id}`,
        sourceKind: 'timesheet',
        sourceId: time.id,
        sourceVersion: time.version,
        actualDate: time.date,
        groupKey: null,
        wholeAllocationFingerprint: null,
        snapshot: {
          date: time.date,
          normal: time.normalMinutes,
          overtime: time.otMinutes,
        },
      });
      continue;
    }
    if (link.length !== 1 || !q || !link[0]?.calculationId) {
      row.issueCodes.push('payroll_rich_source_unavailable');
      issue('payroll_rich_source_unavailable', time.date, time.id);
      continue;
    }
    const calcId = link[0].calculationId;
    if (!processed.has(calcId)) {
      processed.add(calcId);
      const calc = q.calcRows.find((c) => c.id === calcId),
        rich = q.sources.richDays.find((d) => d.calculationId === calcId),
        actual =
          q.actualSlicesByCalculation.find((r) => r.calculationId === calcId)
            ?.slices ?? [];
      if (
        !calc ||
        !rich ||
        rich.status !== 'verified' ||
        !rich.raw ||
        !rich.counted ||
        !actual.length
      ) {
        issue('payroll_rich_source_unavailable', time.date, calcId);
        continue;
      }
      const anchor = selectPayrollPolicy(base.policies, rich.businessDate),
        actualDates = [...new Set(actual.map((s) => s.date))].sort();
      const datePolicies = actualDates.map((date) => ({
        date,
        policy: selectPayrollPolicy(base.policies, date),
      }));
      if (
        !anchor ||
        anchor.definition.timeBasis === 'canonical' ||
        datePolicies.some(
          (p) =>
            !p.policy ||
            p.policy.definition.timeBasis !== anchor.definition.timeBasis
        )
      ) {
        issue('payroll_cross_day_basis_unresolved', rich.businessDate, calcId);
        continue;
      }
      const matches = quantity.statements
        .filter((s) => s.preview.mode !== 'allowance_only')
        .filter((s) =>
          s.preview.sources.richDays.some(
            (d) => d.calculationId === calcId && d.status === 'verified'
          )
        )
        .map((statement) => ({
          statement,
          adjustment: statement.preview.adjustments.find(
            (a) => a.calculationId === calcId
          ),
        }));
      if (
        anchor.definition.timeBasis === 'confirmed_adjusted' &&
        matches.length !== 1
      ) {
        issue('payroll_adjustment_source_missing', rich.businessDate, calcId);
        continue;
      }
      const match =
        anchor.definition.timeBasis === 'confirmed_adjusted'
          ? matches[0]
          : undefined;
      const adjustment = match?.adjustment;
      const ref = match?.statement.preview.policyReferences.find(
        (p) => p.id === adjustment?.policyId
      );
      const adjustmentBasis = ref?.basis ?? null;
      if (adjustment && !adjustmentBasis) {
        issue('payroll_adjustment_basis_mismatch', rich.businessDate, calcId);
        continue;
      }
      // Adjustments always consume counted targets; raw is only the configured credit metric.
      const before = rich.counted.buckets,
        remaining = adjustment?.remaining ?? before;
      if (adjustment && stable(adjustment.before) !== stable(before)) {
        issue('payroll_adjustment_target_mismatch', rich.businessDate, calcId);
        continue;
      }
      const allocation = allocatePayrollTime({
        businessDate: rich.businessDate,
        order: anchor.definition.actualDateAllocation,
        before,
        remaining,
        slices: actual.map((s, i) => ({
          date: s.date,
          sourceKey: `${calcId}:${s.timesheetId}:${i}`,
          timesheetId: s.timesheetId,
          siteId: s.siteId ?? '',
          startMinute: s.startMinute,
          endMinute: s.endMinute,
          buckets: s.counted,
        })),
      });
      const groupKey = `attendance:${base.person.id}:${calcId}:${rich.businessDate}`;
      const wholeAllocationFingerprint = hash({
        groupKey,
        anchor: { id: anchor.row.id, definition: anchor.definition },
        before,
        remaining,
        order: allocation.order,
        slices: allocation.slices,
        adjustment: match
          ? {
              id: match.statement.row.id,
              version: match.statement.row.version,
              policyId: adjustment?.policyId ?? null,
            }
          : null,
      });
      const id = hash({ groupKey, wholeAllocationFingerprint });
      const completeTimesheetReferences = rich.timesheetIds
        .map((id) => q.times.find((t) => t.id === id)!)
        .map((t) => ({ id: t.id, version: t.version, date: t.date }));
      const p: PayrollSettlementTimeProvenance = {
        id,
        groupKey,
        wholeAllocationFingerprint,
        calculationId: calcId,
        calculationFingerprint: calc.fingerprint,
        businessDate: rich.businessDate,
        timezone: base.company.timezone,
        completeActualDates: actualDates,
        completeTimesheetReferences,
        basis: anchor.definition.timeBasis,
        adjustmentBasis,
        quantityStatementId: match?.statement.row.id ?? null,
        quantityStatementVersion: match?.statement.row.version ?? null,
        adjustmentPolicyId: adjustment?.policyId ?? null,
        allocation: allocation.order,
        anchorPolicy: policyReference(anchor, [rich.businessDate]),
        fullDay: {
          raw: rich.raw.buckets,
          counted: rich.counted.buckets,
          adjustmentBefore: adjustment?.before ?? null,
          adjustmentRemaining: adjustment?.remaining ?? null,
          deduction: allocation.deducted,
          allocatedBefore: allocation.before,
          allocatedAfter: allocation.remaining,
        },
        policyReferences: datePolicies.map((r) =>
          policyReference(r.policy!, [r.date])
        ),
      };
      groups.set(calcId, p);
      // A scheduled next day remains a dependency even if the worker left before midnight.
      // Freeze the complete calculation span separately from actual paid work slices.
      sourceDates.set(
        calcId,
        savedCalculationDates(
          JSON.parse(calc.resultJson) as AttendanceCalculation
        )
      );
      provenances.push(p);
      for (const s of allocation.slices) {
        const t = q.times.find((t) => t.id === s.timesheetId)!;
        slices.push({
          id: hash({ id, sourceKey: s.sourceKey }),
          provenanceId: id,
          timesheetId: t.id,
          timesheetVersion: t.version,
          siteId: s.siteId,
          businessDate: p.businessDate,
          actualDate: s.date,
          startMinute: s.startMinute,
          endMinute: s.endMinute,
          policyId: selectPayrollPolicy(base.policies, s.date)!.row.id,
          before: s.buckets,
          deduction: s.deducted,
          after: s.remaining,
          includedInPeriod:
            s.date >= base.period.startOn && s.date <= base.period.endOn,
        });
      }
    }
    const p = groups.get(calcId);
    if (!p) continue;
    const own = slices.filter(
        (s) => s.provenanceId === p.id && s.timesheetId === time.id
      ),
      minutes = emptyBuckets();
    let normalDeduction = 0;
    for (const s of own) {
      for (const k of Object.keys(minutes) as Array<keyof PayrollWorkBuckets>)
        minutes[k] += s.after[k];
      normalDeduction += s.deduction.normal;
    }
    row.selectedMinutes = minutes;
    row.reference.businessDate = p.businessDate;
    selected.push({
      time,
      policy,
      minutes,
      canonicalOvertime: 0,
      normalDeduction,
    });
    claims.push({
      componentKey: `time:${time.id}`,
      sourceKind: 'timesheet',
      sourceId: time.id,
      sourceVersion: time.version,
      actualDate: time.date,
      groupKey: p.groupKey,
      wholeAllocationFingerprint: p.wholeAllocationFingerprint,
      snapshot: {
        provenanceId: p.id,
        date: time.date,
        wholeActualDates: p.completeActualDates,
        wholeSourceDates: sourceDates.get(calcId)!,
        wholeBusinessDate: p.businessDate,
        quantityStatementId: p.quantityStatementId,
        minutes,
        normalDeduction,
      },
    });
  }
  return { issues, sources, provenances, slices, claims, selected };
}
