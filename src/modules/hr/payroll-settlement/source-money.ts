import type {
  PayrollFraction,
  PayrollMoneyComponent,
  PayrollQuantityUnit,
} from '@/config/hr/payroll-calculation';
import type {
  PayrollSettlementCalculatedLine,
  PayrollSettlementIssue,
  PayrollSettlementManualLine,
  PayrollSettlementPolicyReference,
  PayrollSettlementRate,
  PayrollSettlementSourceRow,
} from '@/config/hr/payroll-settlement';
import type { PayrollWindowDeferredAllowance } from '@/config/hr/payroll-windows';

import { parseRosterSnapshot } from '../leave-management/roster-snapshot';
import { calculatePayrollAmounts, PayrollCalculationError } from './math';
import { payrollDeductionCoverage } from './math-coverage';
import type { prepareFrozenRosterPayrollCandidate } from './roster-payroll-source-candidate';
import { dates, hash, period } from './shared';
import { selectPayrollPolicy } from './source-data';
import {
  policyReference,
  type PayrollBase,
  type PayrollClaimPlan,
  type PayrollQuantities,
  type preparePayrollTime,
  type SelectedPayrollPolicy,
} from './source-time';

type TimePlan = ReturnType<typeof preparePayrollTime>;
type Category = PayrollSettlementCalculatedLine['category'];
function recordDatedText(
  target: Map<string, Set<string>>,
  date: string,
  value: string
) {
  const values = target.get(date) ?? new Set<string>();
  values.add(value);
  target.set(date, values);
}
function combinedDatedText(target: Map<string, Set<string>>) {
  const values = new Set([...target.values()].flatMap((texts) => [...texts]));
  if (values.size === 0) return null;
  if (values.size === 1) return [...values][0]!;
  return [...target.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([date, texts]) =>
      [...texts].sort().map((text) => `${date}: ${text}`)
    )
    .join('\n');
}
function rateIdentity(rate: PayrollSettlementRate) {
  const numerator = BigInt(rate.minorUnits) * BigInt(rate.per.denominator),
    denominator = BigInt(rate.per.numerator);
  let a = numerator,
    b = denominator;
  while (b) {
    const r = a % b;
    a = b;
    b = r;
  }
  const divisor = a || 1n;
  return {
    currency: rate.currency,
    rounding: rate.rounding,
    numerator: String(numerator / divisor),
    denominator: String(denominator / divisor),
  };
}
const clock = (value: string | null) => {
  const m = value ? /^(\d{2}):(\d{2})$/.exec(value) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const nextDate = (date: string) =>
  new Date(Date.parse(date + 'T00:00:00Z') + 86_400_000)
    .toISOString()
    .slice(0, 10);
/**
 * A manually entered absence must not cover minutes that approved time already
 * pays: the breakdown would show them as paid work and as a deducted absence.
 * Detailed time is checked against its actual work slices; canonical time
 * against its start/end. A break of unknown position cannot establish that
 * an intersection is unpaid; ambiguous cases require review. Only dates whose
 * policy deducts absence can double-count.
 */
export function absenceWorkOverlaps(base: PayrollBase, time: TimePlan) {
  const work = new Map<
    string,
    Array<{ start: number; end: number; sourceId: string; slack: number }>
  >();
  const push = (
    date: string,
    start: number,
    end: number,
    sourceId: string,
    slack: number
  ) => {
    if (end <= start) return;
    const list = work.get(date) ?? [];
    list.push({ start, end, sourceId, slack });
    work.set(date, list);
  };
  const detailed = new Set(time.slices.map((s) => s.timesheetId));
  for (const s of time.slices)
    push(s.actualDate, s.startMinute, s.endMinute, s.timesheetId, 0);
  for (const { time: t } of time.selected) {
    if (detailed.has(t.id)) continue;
    const start = clock(t.startTime),
      end = clock(t.endTime);
    // Without clock times the work might fall anywhere on this day or the next.
    if (start === null || end === null) {
      push(t.date, 0, 1440, t.id, 2880);
      push(nextDate(t.date), 0, 1440, t.id, 2880);
      continue;
    }
    const slack = t.breakMinutes ?? 0;
    if (end > start) push(t.date, start, end, t.id, slack);
    else {
      push(t.date, start, 1440, t.id, slack);
      push(nextDate(t.date), 0, end, t.id, slack);
    }
  }
  // The previous window's source is evidence only. Never include it in pay.
  for (const t of base.priorTimes ?? []) {
    const start = clock(t.startTime),
      end = clock(t.endTime);
    if (start === null || end === null)
      push(nextDate(t.date), 0, 1440, t.id, 2880);
    else if (end <= start)
      push(nextDate(t.date), 0, end, t.id, t.breakMinutes ?? 0);
  }
  // A canonical work record has one total break of unknown position, not one
  // break per natural date. Merge overlapping intersections before comparing
  // their aggregate with that one allowance; exact work slices have zero slack.
  const bySource = new Map<
    string,
    {
      slack: number;
      byDate: Map<string, Array<{ start: number; end: number }>>;
    }
  >();
  for (const day of base.intent.absenceDays) {
    const d = selectPayrollPolicy(base.policies, day.date)?.definition
      .deductions;
    if (d?.kind !== 'explicit_coverage' || !d.absence.enabled) continue;
    for (const w of work.get(day.date) ?? [])
      for (const a of day.intervals) {
        const start = Math.max(w.start, a.startMinute),
          end = Math.min(w.end, a.endMinute);
        if (end <= start) continue;
        const source = bySource.get(w.sourceId) ?? {
          slack: w.slack,
          byDate: new Map(),
        };
        source.slack = Math.min(source.slack, w.slack);
        const spans = source.byDate.get(day.date) ?? [];
        spans.push({ start, end });
        source.byDate.set(day.date, spans);
        bySource.set(w.sourceId, source);
      }
  }
  const found: Array<{ date: string; sourceId: string; ambiguous: boolean }> =
    [];
  for (const [sourceId, source] of bySource) {
    let total = 0;
    for (const spans of source.byDate.values()) {
      let start = -1,
        end = -1;
      for (const span of spans.sort(
        (a, b) => a.start - b.start || a.end - b.end
      )) {
        if (span.start > end) {
          if (end >= 0) total += end - start;
          start = span.start;
          end = span.end;
        } else end = Math.max(end, span.end);
      }
      if (end >= 0) total += end - start;
    }
    if (total > 0)
      for (const date of source.byDate.keys())
        found.push({ date, sourceId, ambiguous: total <= source.slack });
  }
  return found.sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.sourceId.localeCompare(b.sourceId)
  );
}
export function preparePayrollMoney(
  base: PayrollBase,
  quantities: PayrollQuantities,
  time: TimePlan,
  claimSnapshots: Array<{
    id: string;
    version: number;
    amountCents: number;
    category: string;
    policyId: string;
  }> = [],
  rosterCandidates: Awaited<
    ReturnType<typeof prepareFrozenRosterPayrollCandidate>
  >[] = []
) {
  const components = new Map<
    string,
    {
      component: PayrollMoneyComponent;
      category: Category;
      systemLabel?: 'expense_claim';
      labelTranslations?: PayrollSettlementManualLine['labelTranslations'];
      dates: Set<string>;
      policies: Map<string, PayrollSettlementPolicyReference>;
      explanations: Map<string, Set<string>>;
      reasons: Map<string, Set<string>>;
    }
  >();
  const sources = [...time.sources],
    claims: PayrollClaimPlan[] = [...time.claims],
    issues: PayrollSettlementIssue[] = [...time.issues];
  const deferredAllowances: PayrollWindowDeferredAllowance[] = [];
  const issue = (code: string, date: string | null, sourceId: string | null) =>
    issues.push({ code, severity: 'blocker', date, sourceId, lineKey: null });
  const sourceMap = new Map(sources.map((s) => [s.reference.key, s]));
  function source(
    key: string,
    kind: PayrollSettlementSourceRow['reference']['kind'],
    id: string | null,
    version: number | null,
    date: string,
    label: string
  ) {
    let s = sourceMap.get(key);
    if (s) return s;
    s = {
      reference: {
        key,
        kind,
        id,
        version,
        label,
        businessDate: null,
        actualDates: [date],
        canOpenRecord: false,
      },
      adopted: false,
      componentKeys: [],
      canonicalMinutes: null,
      selectedMinutes: null,
      quantity: null,
      quantityUnit: null,
      issueCodes: [],
    };
    sourceMap.set(key, s);
    sources.push(s);
    return s;
  }
  function add(input: {
    category: Category;
    label: string;
    type: 'earning' | 'deduction';
    unit: PayrollQuantityUnit;
    rate: PayrollSettlementRate;
    quantity: PayrollFraction;
    sourceKey: string;
    date: string;
    actualDates?: string[];
    policy?: SelectedPayrollPolicy;
    explanation?: string;
    reason?: string;
    group?: string;
    systemLabel?: 'expense_claim';
    labelTranslations?: PayrollSettlementManualLine['labelTranslations'];
  }) {
    const key = hash({
      category: input.category,
      group: input.group ?? '',
      type: input.type,
      unit: input.unit,
      rate: rateIdentity(input.rate),
      ...(base.window ? { naturalMonth: input.date.slice(0, 7) } : {}),
    });
    let entry = components.get(key);
    if (!entry) {
      entry = {
        component: {
          key,
          label: input.label,
          type: input.type,
          unit: input.unit,
          rate: {
            currency: input.rate.currency,
            minorUnits: input.rate.minorUnits,
            per: input.rate.per,
          },
          rounding: input.rate.rounding,
          quantities: [],
        },
        category: input.category,
        systemLabel: input.systemLabel,
        labelTranslations: input.labelTranslations,
        dates: new Set(),
        policies: new Map(),
        explanations: new Map(),
        reasons: new Map(),
      };
      components.set(key, entry);
    }
    if (input.category === 'allowance' && entry.component.quantities.length) {
      // Only preserve a language when every merged source explicitly agrees.
      // A changed Chinese name should not erase an unchanged English or
      // Bengali name; a missing or conflicting translation is never invented.
      const agreed = Object.fromEntries(
        Object.entries(entry.labelTranslations ?? {}).filter(
          ([locale, value]) =>
            input.labelTranslations?.[
              locale as keyof NonNullable<typeof input.labelTranslations>
            ] === value
        )
      );
      entry.labelTranslations = Object.keys(agreed).length ? agreed : undefined;
    }
    entry.component.quantities.push({
      sourceKey: input.sourceKey,
      quantity: input.quantity,
    });
    recordDatedText(
      entry.explanations,
      input.date,
      input.explanation ?? input.label
    );
    if (input.reason !== undefined)
      recordDatedText(entry.reasons, input.date, input.reason);
    for (const date of input.actualDates ?? [input.date]) entry.dates.add(date);
    if (input.policy) {
      let p = entry.policies.get(input.policy.row.id);
      if (!p) {
        p = policyReference(input.policy, []);
        entry.policies.set(p.id, p);
      }
      if (!p.appliedDates.includes(input.date)) p.appliedDates.push(input.date);
    }
    const s = sourceMap.get(input.sourceKey);
    if (s && !s.componentKeys.includes(key)) s.componentKeys.push(key);
  }
  const unresolvedEmployment = base.employment.filter(
    (e) => e.status === 'ended' && !e.endOn
  );
  if (
    unresolvedEmployment.length &&
    base.selected.some(
      (p) => p.policy?.definition.base.kind === 'monthly_salary'
    )
  )
    issue('payroll_employment_unresolved', null, unresolvedEmployment[0]!.id);
  const covered = (date: string) =>
    base.employment.some(
      (e) =>
        !(e.status === 'ended' && !e.endOn) &&
        e.startOn <= date &&
        (!e.endOn || e.endOn >= date)
    );
  for (const date of base.days) {
    if (!covered(date)) continue;
    const p = selectPayrollPolicy(base.policies, date);
    if (!p) {
      issue('payroll_policy_missing', date, null);
      continue;
    }
    if (p.definition.base.kind !== 'monthly_salary') continue;
    const key = `salary:${date}`,
      monthDays = Number(period(date.slice(0, 7), 'UTC').endOn.slice(8, 10)),
      b = p.definition.base;
    source(
      key,
      'payroll_policy',
      p.row.id,
      p.row.version,
      date,
      p.definition.name
    );
    add({
      category: 'monthly_salary',
      label: 'Monthly salary',
      type: 'earning',
      unit: 'period',
      rate: {
        currency: 'SGD',
        minorUnits: b.amountCents,
        per: { numerator: 1, denominator: 1 },
        rounding: b.rounding,
      },
      quantity: { numerator: 1, denominator: monthDays },
      sourceKey: key,
      date,
      policy: p,
    });
    claims.push({
      componentKey: key,
      sourceKind: 'payroll_policy',
      sourceId: p.row.id,
      sourceVersion: p.row.version,
      actualDate: date,
      groupKey: null,
      wholeAllocationFingerprint: null,
      snapshot: {
        policyId: p.row.id,
        eligibleDays: 1,
        monthDays,
      },
    });
  }
  for (const s of time.selected) {
    const p = s.policy,
      d = p.definition,
      key = `time:${s.time.id}`,
      date = s.time.date;
    if (d.base.kind === 'normal_time')
      add({
        category: 'normal_time',
        label: 'Normal time',
        type: 'earning',
        unit: d.base.unit,
        rate: d.base.rate,
        quantity: {
          numerator: s.minutes.normal,
          denominator: d.base.unit === 'hour' ? 60 : 1,
        },
        sourceKey: key,
        date,
        policy: p,
      });
    const premiums: Array<[string, number]> =
      d.timeBasis === 'canonical'
        ? [['canonical_overtime', s.canonicalOvertime]]
        : Object.entries(s.minutes).filter(([k]) => k !== 'normal');
    for (const [bucket, minutes] of premiums) {
      if (minutes === 0) continue;
      const rate = d.premiumRates.find((r) => r.bucket === bucket);
      if (!rate) {
        issue('payroll_rate_missing', date, s.time.id);
        continue;
      }
      add({
        category: 'premium_time',
        group: bucket,
        label: bucket,
        type: 'earning',
        unit: rate.unit,
        rate: rate.rate,
        quantity: {
          numerator: minutes,
          denominator: rate.unit === 'hour' ? 60 : 1,
        },
        sourceKey: key,
        date,
        policy: p,
      });
    }
    if (
      s.normalDeduction > 0 &&
      d.deductions.kind === 'explicit_coverage' &&
      d.deductions.normalAdjustment.kind === 'deduct_with_rate'
    )
      add({
        category: 'normal_adjustment',
        label: 'Confirmed normal-time adjustment',
        type: 'deduction',
        unit: d.deductions.unit,
        rate: d.deductions.normalAdjustment.rate,
        quantity: {
          numerator: s.normalDeduction,
          denominator: d.deductions.unit === 'hour' ? 60 : 1,
        },
        sourceKey: key,
        date,
        policy: p,
      });
  }
  const rosterIds = new Set(rosterCandidates.map((r) => r.requestId));
  const unpaidDays = base.days.map((date) => ({
    date,
    unpaid: base.segments
      .filter((s) => s.date === date && !rosterIds.has(s.requestId))
      .map((s) => ({
        sourceKey: `leave:${s.requestId}`,
        startMinute: s.startMinute,
        endMinute: s.endMinute,
      })),
    absence:
      base.intent.absenceDays.find((d) => d.date === date)?.intervals ?? [],
  }));
  for (const l of base.leaves) {
    const mustDeduct = base.days.some(
      (date) =>
        date >= l.startOn &&
        date <= l.endOn &&
        selectPayrollPolicy(base.policies, date)?.definition.deductions.kind ===
          'explicit_coverage' &&
        (
          selectPayrollPolicy(base.policies, date)!.definition
            .deductions as Extract<
            SelectedPayrollPolicy['definition']['deductions'],
            { kind: 'explicit_coverage' }
          >
        ).unpaidLeave.enabled
    );
    const managed = base.managed.find((m) => m.requestId === l.id),
      segments = base.segments.filter((s) => s.requestId === l.id);
    // Roster attribution has no production payroll contract yet. A schema
    // change must never silently treat it as the old fixed-date policy.
    if (managed && managed.calculationMode !== 'fixed' && !rosterIds.has(l.id))
      issue('payroll_unpaid_coverage_invalid', l.startOn, l.id);
    if (
      mustDeduct &&
      (!managed ||
        !segments.length ||
        segments.reduce((n, s) => n + s.chargeMinutes, 0) !==
          managed.durationMinutes)
    )
      issue('payroll_unpaid_coverage_missing', l.startOn, l.id);
  }
  const leaveById = new Map(base.leaves.map((leave) => [leave.id, leave]));
  // The same leave source may contain several disjoint intervals per day in
  // a future roster model. Unioning overlapping intervals would conceal a
  // corrupted source and make the frozen duration disagree with payroll.
  const orderedLeaveSegments = [...base.segments].sort(
    (a, b) =>
      a.requestId.localeCompare(b.requestId) ||
      a.date.localeCompare(b.date) ||
      a.startMinute - b.startMinute ||
      a.endMinute - b.endMinute
  );
  for (let i = 1; i < orderedLeaveSegments.length; i++) {
    const previous = orderedLeaveSegments[i - 1]!,
      current = orderedLeaveSegments[i]!;
    if (
      previous.requestId === current.requestId &&
      previous.date === current.date &&
      current.startMinute < previous.endMinute
    )
      issue('payroll_unpaid_coverage_invalid', current.date, current.requestId);
  }
  for (const s of base.segments) {
    const owner = leaveById.get(s.requestId);
    // Existing payroll evidence assumes all leave dates fall inside the parent
    // request. Until overnight attribution is fully supported, fail closed
    // instead of silently paying a day whose segment was outside that range.
    if (
      !owner ||
      (s.businessDate !== null && !rosterIds.has(s.requestId)) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(s.date) ||
      !Number.isFinite(Date.parse(`${s.date}T00:00:00Z`)) ||
      new Date(`${s.date}T00:00:00Z`).toISOString().slice(0, 10) !== s.date ||
      !Number.isInteger(s.startMinute) ||
      !Number.isInteger(s.endMinute) ||
      s.startMinute < 0 ||
      s.endMinute > 1440 ||
      s.startMinute >= s.endMinute ||
      (!rosterIds.has(s.requestId) &&
        (s.date < owner.startOn || s.date > owner.endOn)) ||
      s.chargeMinutes !== s.endMinute - s.startMinute
    )
      issue('payroll_unpaid_coverage_invalid', s.date, s.requestId);
  }
  for (const overlap of absenceWorkOverlaps(base, time))
    issue(
      overlap.ambiguous
        ? 'payroll_absence_break_position_unknown'
        : 'payroll_absence_overlaps_work',
      overlap.date,
      overlap.sourceId
    );
  let deductionCoverage: ReturnType<typeof payrollDeductionCoverage> = [];
  try {
    deductionCoverage = payrollDeductionCoverage(unpaidDays);
  } catch (e) {
    if (e instanceof PayrollCalculationError) issue(e.code, null, null);
    else throw e;
  }
  for (const day of deductionCoverage) {
    const p = selectPayrollPolicy(base.policies, day.date);
    if (!p) {
      if (day.totalDeductibleMinutes)
        issue('payroll_policy_missing', day.date, null);
      continue;
    }
    const d = p.definition.deductions;
    if (d.kind !== 'explicit_coverage') continue;
    if (
      !covered(day.date) &&
      ((d.unpaidLeave.enabled && day.unpaidMinutes > 0) ||
        (d.absence.enabled && day.absenceMinutes > 0))
    ) {
      issue('payroll_deduction_outside_employment', day.date, null);
      continue;
    }
    for (const slice of day.slices) {
      const cfg = slice.kind === 'unpaid_leave' ? d.unpaidLeave : d.absence;
      if (!cfg.enabled) continue;
      if (!cfg.rate) {
        issue('payroll_rate_missing', day.date, slice.sourceKey);
        continue;
      }
      const absence =
          slice.kind === 'absence'
            ? base.intent.absenceDays.find((a) => a.date === day.date)
            : undefined,
        leave = base.leaves.find((l) => `leave:${l.id}` === slice.sourceKey);
      const key = slice.sourceKey ?? `absence:${day.date}`;
      source(
        key,
        slice.kind === 'unpaid_leave' ? 'leave' : 'manual_coverage',
        leave?.id ?? null,
        leave?.version ?? null,
        day.date,
        slice.kind
      );
      // Split coverage can yield multiple fragments from one source in one component.
      const uniqueKey = `${key}:${day.date}:${slice.startMinute}:${slice.endMinute}`;
      source(
        uniqueKey,
        slice.kind === 'unpaid_leave' ? 'leave' : 'manual_coverage',
        leave?.id ?? null,
        leave?.version ?? null,
        day.date,
        slice.kind
      );
      add({
        category: slice.kind,
        label: slice.kind,
        type: 'deduction',
        unit: d.unit,
        rate: cfg.rate,
        quantity: {
          numerator: slice.endMinute - slice.startMinute,
          denominator: d.unit === 'hour' ? 60 : 1,
        },
        sourceKey: uniqueKey,
        date: day.date,
        policy: p,
        explanation: absence?.employeeExplanation,
        reason: absence?.managementReason,
      });
      claims.push({
        componentKey: uniqueKey,
        sourceKind: slice.kind === 'unpaid_leave' ? 'leave' : 'manual_coverage',
        sourceId: leave?.id ?? `${base.person.id}:${day.date}`,
        sourceVersion: leave?.version ?? null,
        actualDate: day.date,
        groupKey: null,
        wholeAllocationFingerprint: null,
        snapshot: {
          startMinute: slice.startMinute,
          endMinute: slice.endMinute,
          kind: slice.kind,
        },
      });
    }
  }
  for (const candidate of rosterCandidates)
    for (const line of candidate.lines) {
      const p = selectPayrollPolicy(base.policies, line.businessDate);
      const d = p?.definition.deductions;
      if (
        !p ||
        !d ||
        d.kind !== 'explicit_coverage' ||
        !d.unpaidLeave.enabled ||
        !d.unpaidLeave.rate ||
        d.unit !== 'minute' ||
        !covered(line.businessDate)
      ) {
        issue(
          'payroll_unpaid_coverage_invalid',
          line.businessDate,
          line.requestId
        );
        continue;
      }
      const leave = base.leaves.find((l) => l.id === line.requestId);
      if (!leave) {
        issue(
          'payroll_unpaid_coverage_invalid',
          line.businessDate,
          line.requestId
        );
        continue;
      }
      const key = `roster-leave:${line.requestId}:${line.businessDate}`;
      const rosterSource = source(
        key,
        'leave',
        leave.id,
        leave.version,
        line.businessDate,
        'unpaid_leave'
      );
      rosterSource.reference.businessDate = line.businessDate;
      rosterSource.reference.actualDates = [...line.actualDates];
      add({
        category: 'unpaid_leave',
        label: 'unpaid_leave',
        type: 'deduction',
        unit: 'minute',
        rate: d.unpaidLeave.rate,
        quantity: { numerator: line.minutes, denominator: 1 },
        sourceKey: key,
        date: line.businessDate,
        actualDates: line.actualDates,
        policy: p,
        group: key,
      });
      claims.push({
        componentKey: key,
        sourceKind: 'leave',
        sourceId: leave.id,
        sourceVersion: leave.version,
        actualDate: line.businessDate,
        groupKey: key,
        wholeAllocationFingerprint: candidate.sourceFingerprint,
        snapshot: {
          businessDate: line.businessDate,
          wholeBusinessDate: line.businessDate,
          actualDates: line.actualDates,
          wholeActualDates: line.actualDates,
          intervals: parseRosterSnapshot(
            JSON.parse(candidate.capturedSnapshot).segmentSnapshot
          )
            .intervals.filter((i) => i.businessDate === line.businessDate)
            .map(({ date, startMinute, endMinute }) => ({
              date,
              startMinute,
              endMinute,
            })),
          minutes: line.minutes,
          sourceFingerprint: candidate.sourceFingerprint,
        },
      });
    }
  const allowanceClaims = new Map<string, PayrollClaimPlan>();
  for (const s of quantities.statements) {
    for (const [index, a] of s.preview.allowances.entries()) {
      const fixedWindow = !!base.window && a.unit === 'fixed_period';
      const naturalMonth = a.date.slice(0, 7),
        monthEnd = period(naturalMonth, 'UTC').endOn;
      const allocationDate = fixedWindow ? monthEnd : a.date;
      if (
        fixedWindow &&
        (monthEnd < base.period.startOn || monthEnd > base.period.endOn)
      ) {
        if (
          naturalMonth >= base.period.startOn.slice(0, 7) &&
          naturalMonth <= base.period.endOn.slice(0, 7) &&
          !deferredAllowances.some(
            (d) =>
              d.statementId === s.row.id &&
              d.code === a.code &&
              d.occurrenceKey === a.occurrenceKey
          )
        )
          deferredAllowances.push({
            statementId: s.row.id,
            code: a.code,
            label: a.name,
            occurrenceKey: a.occurrenceKey,
            naturalMonth,
            reasonCode: 'payroll_fixed_allowance_waits_month_end',
            canOpenRecord: false,
          });
        continue;
      }
      if (
        allocationDate < base.period.startOn ||
        allocationDate > base.period.endOn
      )
        continue;
      const p = selectPayrollPolicy(base.policies, a.date);
      if (!p) {
        issue('payroll_policy_missing', a.date, s.row.id);
        continue;
      }
      if (
        !a.rate ||
        a.rateVisibility !== 'provided' ||
        a.rate.currency !== 'SGD'
      ) {
        issue('payroll_allowance_rate_unavailable', a.date, s.row.id);
        continue;
      }
      const key = `quantity:${s.row.id}:${index}`,
        claimKey = `allowance:${a.code}:${a.occurrenceKey}`;
      const unit = a.unit === 'fixed_period' ? 'period' : a.unit;
      source(
        key,
        'quantity_statement',
        s.row.id,
        s.row.version,
        a.date,
        a.name
      );
      const sr = sourceMap.get(key)!;
      sr.quantity = {
        numerator: String(a.quantity.numerator),
        denominator: String(a.quantity.denominator),
      };
      sr.quantityUnit = unit;
      add({
        category: 'allowance',
        group: a.code,
        label: a.name,
        labelTranslations: a.nameTranslations,
        type: 'earning',
        unit,
        rate: {
          ...a.rate,
          currency: 'SGD',
          rounding: p.definition.allowances.rounding,
        },
        quantity: a.quantity,
        sourceKey: key,
        date: a.date,
        policy: p,
      });
      const old = allowanceClaims.get(claimKey);
      if (old && old.sourceId !== s.row.id) {
        issue('payroll_allowance_source_duplicate', a.date, s.row.id);
        continue;
      }
      if (!old)
        allowanceClaims.set(claimKey, {
          componentKey: claimKey,
          sourceKind: 'quantity_statement',
          sourceId: s.row.id,
          sourceVersion: s.row.version,
          actualDate: allocationDate,
          groupKey: null,
          wholeAllocationFingerprint: null,
          snapshot: {
            code: a.code,
            occurrenceKey: a.occurrenceKey,
            ...(fixedWindow
              ? { wholeSourceDates: dates(`${naturalMonth}-01`, monthEnd) }
              : {}),
          },
        });
    }
  }
  claims.push(...allowanceClaims.values());
  for (const claim of claimSnapshots) {
    const key = `expense-claim:${claim.id}`;
    source(
      key,
      'expense_claim',
      claim.id,
      claim.version,
      base.period.startOn,
      'Approved reimbursement'
    );
    claims.push({
      componentKey: key,
      sourceKind: 'expense_claim',
      sourceId: claim.id,
      sourceVersion: claim.version,
      actualDate: base.period.startOn,
      groupKey: null,
      wholeAllocationFingerprint: null,
      snapshot: {
        amountCents: claim.amountCents,
        category: claim.category,
        policyId: claim.policyId,
      },
    });
    add({
      category: 'reimbursement',
      systemLabel: 'expense_claim',
      group: claim.id,
      label: 'Approved reimbursement',
      type: 'earning',
      unit: 'occurrence',
      rate: {
        currency: 'SGD',
        minorUnits: claim.amountCents,
        per: { numerator: 1, denominator: 1 },
        rounding: 'half_up',
      },
      quantity: { numerator: 1, denominator: 1 },
      sourceKey: key,
      date: base.period.startOn,
      explanation: 'Approved reimbursement',
    });
  }
  for (const l of base.intent.manualLines) {
    const key = `manual:${l.key}`;
    source(key, 'manual_coverage', null, null, base.period.startOn, l.label);
    add({
      category: l.kind,
      group: l.key,
      label: l.label,
      labelTranslations: l.labelTranslations,
      type: l.kind === 'other_deduction' ? 'deduction' : 'earning',
      unit: 'occurrence',
      rate: {
        currency: 'SGD',
        minorUnits: l.amountCents,
        per: { numerator: 1, denominator: 1 },
        rounding: 'half_up',
      },
      quantity: { numerator: 1, denominator: 1 },
      sourceKey: key,
      date: base.period.startOn,
      explanation: l.employeeExplanation,
      reason: l.managementReason,
    });
  }
  let totals: null | {
    currency: 'SGD';
    grossCents: number;
    otherDeductionsCents: number;
    allocatedCents: number;
    netCents: number;
  } = null;
  let lines: PayrollSettlementCalculatedLine[] = [];
  if (!issues.length) {
    try {
      const componentRows = [...components.values()].map((c) => c.component);
      const allocatedCents = base.allocations.reduce(
        (n, a) => n + a.amountCents,
        0
      );
      // A window's final deduction/net check belongs after cumulative rounding.
      // Calculate each exact component without prematurely rejecting a standalone
      // rounded net that can differ by a cent from the actual allocated result.
      const result = base.window
        ? (() => {
            if (componentRows.length < 1)
              throw new PayrollCalculationError('payroll_no_components');
            if (
              componentRows.length > 250 ||
              componentRows.reduce((n, c) => n + c.quantities.length, 0) > 10000
            )
              throw new PayrollCalculationError('payroll_component_capacity');
            const lines = componentRows.map((c) => ({
              ...calculatePayrollAmounts({
                currency: 'SGD',
                components: [{ ...c, type: 'earning' }],
                allocatedCents: 0,
              }).lines[0]!,
              type: c.type,
            }));
            const grossCents = lines
              .filter((l) => l.type === 'earning')
              .reduce((n, l) => n + l.amountCents, 0);
            const otherDeductionsCents = lines
              .filter((l) => l.type === 'deduction')
              .reduce((n, l) => n + l.amountCents, 0);
            return {
              lines,
              grossCents,
              otherDeductionsCents,
              allocatedCents,
              netCents: grossCents - otherDeductionsCents - allocatedCents,
            };
          })()
        : calculatePayrollAmounts({
            currency: 'SGD',
            components: componentRows,
            allocatedCents,
          });
      totals = {
        currency: 'SGD',
        grossCents: result.grossCents,
        otherDeductionsCents: result.otherDeductionsCents,
        allocatedCents: result.allocatedCents,
        netCents: result.netCents,
      };
      lines = result.lines.map((l) => {
        const m = components.get(l.key)!;
        const { sourceKeys, ...amount } = l;
        return {
          ...amount,
          kind: 'calculated',
          ...(m.systemLabel ? { systemLabel: m.systemLabel } : {}),
          ...(m.labelTranslations
            ? { labelTranslations: m.labelTranslations }
            : {}),
          id: l.key,
          category: m.category,
          actualDates: [...m.dates].sort(),
          sourceCount: sourceKeys.length,
          policyReferences: [...m.policies.values()],
          employeeExplanation: combinedDatedText(m.explanations) ?? l.label,
          managementReason: combinedDatedText(m.reasons),
        };
      });
    } catch (e) {
      if (e instanceof PayrollCalculationError) issue(e.code, null, null);
      else throw e;
    }
  }
  return {
    totals,
    lines,
    sources,
    claims,
    issues,
    deductionCoverage,
    deferredAllowances,
    lineSources: new Map(
      [...components.entries()].map(([key, v]) => [
        key,
        v.component.quantities.map((q) => q.sourceKey),
      ])
    ),
  };
}
