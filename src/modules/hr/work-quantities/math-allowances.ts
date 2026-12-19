import type {
  WorkQuantityAdjustmentResult,
  WorkQuantityAllowanceDefinition,
  WorkQuantityAllowancePolicy,
  WorkQuantityAllowanceResult,
  WorkQuantityCalculationInput,
  WorkQuantityFraction,
  WorkQuantityIssue,
} from '@/config/hr/work-quantities';

import {
  addQuantity,
  capQuantity,
  compareQuantity,
  effectivePolicies,
  fraction,
  monthSize,
  periodDays,
  scaleQuantity,
  totalBuckets,
  unique,
} from './math-shared';

interface Measure {
  date: string;
  siteId: string | null;
  minutes: number;
  timesheetIds: string[];
}
export function calculateAllowances(
  input: WorkQuantityCalculationInput,
  adjustments: WorkQuantityAdjustmentResult[]
) {
  const allowances: WorkQuantityAllowanceResult[] = [],
    blockers: WorkQuantityIssue[] = [];
  let outputExceeded = false;
  const { sources, allowancePolicies: policies } = input;
  const days = periodDays(sources.period);
  const issue = (code: string, date: string | null, policyId: string | null) =>
    blockers.push({ code, date, policyId });
  const selectionCache = new Map<string, WorkQuantityAllowancePolicy[]>();
  const chosen = (date: string) => {
    let selected = selectionCache.get(date);
    if (!selected) {
      selected = effectivePolicies(policies, date);
      selectionCache.set(date, selected);
    }
    return selected;
  };
  const inForce = (policy: WorkQuantityAllowancePolicy, date: string) =>
    chosen(date).some((p) => p.id === policy.id);
  const selected = (policy: WorkQuantityAllowancePolicy, date: string) => {
    if (!inForce(policy, date)) return false;
    if (
      chosen(date).filter((p) => p.definition.code === policy.definition.code)
        .length !== 1
    ) {
      issue('quantity_allowance_version_overlap', date, policy.id);
      return false;
    }
    return true;
  };
  function measures(policy: WorkQuantityAllowancePolicy): Measure[] {
    const def = policy.definition;
    if (def.measurement === 'adjusted_eligible') {
      const rows: Measure[] = [];
      for (const d of sources.richDays) {
        if (
          d.businessDate < sources.period.startOn ||
          d.businessDate > sources.period.endOn
        )
          continue;
        const result = adjustments.find(
          (a) => a.calculationId === d.calculationId
        );
        if (d.status !== 'verified' || !result) {
          if (inForce(policy, d.businessDate))
            issue(
              'quantity_adjusted_source_unavailable',
              d.businessDate,
              policy.id
            );
          continue;
        }
        rows.push({
          date: d.businessDate,
          siteId: null,
          minutes: totalBuckets(result.remaining),
          timesheetIds: d.timesheetIds,
        });
      }
      const ids = new Set(sources.richDays.flatMap((d) => d.timesheetIds));
      for (const d of sources.days)
        if (
          inForce(policy, d.date) &&
          d.timesheetIds.some((id) => !ids.has(id))
        )
          issue('quantity_adjusted_source_unavailable', d.date, policy.id);
      return rows;
    }
    return sources.days.flatMap<Measure>((d) => {
      const value = (n: number, ot: number) =>
        def.measurement === 'canonical_overtime' ? ot : n + ot;
      return def.perSite
        ? d.sites.map((s) => ({
            date: d.date,
            siteId: s.siteId,
            minutes: value(s.normalMinutes, s.overtimeMinutes),
            timesheetIds: s.timesheetIds,
          }))
        : [
            {
              date: d.date,
              siteId: null,
              minutes: value(d.normalMinutes, d.overtimeMinutes),
              timesheetIds: d.timesheetIds,
            },
          ];
    });
  }
  const eligible = (minutes: number, def: WorkQuantityAllowanceDefinition) =>
    minutes > 0 && minutes >= def.minimumMinutes;
  function emit(
    policy: WorkQuantityAllowancePolicy,
    date: string,
    occurrenceKey: string,
    ids: string[],
    quantity: WorkQuantityFraction,
    applyCap = true
  ) {
    if (allowances.length >= 2000) {
      outputExceeded = true;
      return;
    }
    const def = policy.definition;
    allowances.push({
      policyId: policy.id,
      code: def.code,
      name: def.name,
      ...(def.nameTranslations && Object.keys(def.nameTranslations).length
        ? { nameTranslations: structuredClone(def.nameTranslations) }
        : {}),
      date,
      occurrenceKey,
      timesheetIds: unique(ids).sort(),
      unit: def.unit,
      quantity: applyCap
        ? capQuantity(quantity, def.maximumQuantity)
        : quantity,
      rate: structuredClone(def.rate),
      rateVisibility: 'provided',
      amountStatus: 'not_calculated',
      amountMinorUnits: null,
    });
  }
  for (const policy of policies) {
    if (outputExceeded) break;
    if (policy.status !== 'published') continue;
    const def = policy.definition;
    if (def.unit === 'fixed_period') continue;
    if (def.unit === 'occurrence' && def.occurrence === 'attendance_session') {
      const represented = new Set(
        sources.sessions.flatMap((s) => s.timesheetIds)
      );
      for (const d of sources.days)
        if (
          inForce(policy, d.date) &&
          d.timesheetIds.some((id) => !represented.has(id))
        )
          issue('quantity_session_source_unavailable', d.date, policy.id);
      for (const s of sources.sessions) {
        if (
          s.businessDate < sources.period.startOn ||
          s.businessDate > sources.period.endOn ||
          !selected(policy, s.businessDate) ||
          !eligible(s.approvedMinutes, def)
        )
          continue;
        emit(
          policy,
          s.businessDate,
          `session:${s.key}`,
          s.timesheetIds,
          fraction(1)
        );
        if (outputExceeded) break;
      }
      continue;
    }
    for (const row of measures(policy)) {
      if (!selected(policy, row.date) || !eligible(row.minutes, def)) continue;
      const quantity =
        def.unit === 'hour'
          ? fraction(row.minutes, 60)
          : def.unit === 'day' && def.dayMode === 'proportional'
            ? fraction(row.minutes, def.dailyMinutes)
            : fraction(1);
      emit(
        policy,
        row.date,
        `day:${row.date}${row.siteId ? `:site:${row.siteId}` : ''}`,
        row.timesheetIds,
        quantity
      );
      if (outputExceeded) break;
    }
  }
  if (outputExceeded)
    return {
      allowances: [],
      blockers: [
        ...blockers,
        { code: 'quantity_output_limit_exceeded', date: null, policyId: null },
      ],
    };
  // A fixed monthly allowance is one business code, even when its rate changes mid-month.
  const fixedCodes = unique(
    policies
      .filter(
        (p) =>
          p.status === 'published' &&
          p.definition.unit === 'fixed_period' &&
          days.some((d) => inForce(p, d))
      )
      .map((p) => p.definition.code)
  );
  for (const code of fixedCodes) {
    const month = sources.period.startOn.slice(0, 7),
      count = monthSize(sources.period.startOn);
    const versions = policies.filter(
      (p) => p.status === 'published' && p.definition.code === code
    );
    if (
      !sources.period.startOn.endsWith('-01') ||
      sources.period.endOn !== `${month}-${String(count).padStart(2, '0')}`
    ) {
      issue(
        'quantity_fixed_period_requires_complete_month',
        null,
        versions[0]?.id ?? null
      );
      continue;
    }
    const coverage = days.map((date) => ({
      date,
      versions: chosen(date).filter((p) => p.definition.code === code),
    }));
    if (
      coverage.some(
        (c) =>
          c.versions.length !== 1 ||
          c.versions[0].definition.unit !== 'fixed_period'
      )
    ) {
      issue(
        'quantity_fixed_rate_coverage_incomplete',
        null,
        versions[0]?.id ?? null
      );
      continue;
    }
    const used = unique(coverage.map((c) => c.versions[0]));
    const cap = used[0].definition.maximumQuantity;
    if (
      used.some(
        (p) =>
          (cap === null) !== (p.definition.maximumQuantity === null) ||
          (cap &&
            p.definition.maximumQuantity &&
            compareQuantity(cap, p.definition.maximumQuantity) !== 0) ||
          p.definition.proration !== used[0].definition.proration ||
          p.definition.measurement !== used[0].definition.measurement ||
          p.definition.minimumMinutes !== used[0].definition.minimumMinutes
      )
    ) {
      issue('quantity_fixed_month_rule_changed', null, used[0].id);
      continue;
    }
    const startIndex = allowances.length;
    for (const policy of used) {
      const def = policy.definition,
        rows = measures(policy),
        qualifying = rows.filter((r) => eligible(r.minutes, def));
      if (!qualifying.length) continue;
      const covered = coverage
        .filter((c) => c.versions[0].id === policy.id)
        .map((c) => c.date);
      const counted =
        def.proration === 'calendar_days'
          ? covered
          : covered.filter((date) => qualifying.some((r) => r.date === date));
      const quantity = fraction(counted.length, count);
      emit(
        policy,
        covered[0],
        `month:${month}`,
        qualifying.flatMap((r) => r.timesheetIds),
        quantity,
        false
      );
    }
    const lines = allowances.slice(startIndex),
      sum = sumAllowanceQuantities(lines),
      limited = capQuantity(sum, capQuantity(fraction(1), cap));
    // Split a capped monthly quantity proportionately across dated rates, never first-come by version.
    if (sum.numerator && compareQuantity(sum, limited) > 0)
      for (const line of lines)
        line.quantity = scaleQuantity(line.quantity, limited, sum);
  }
  if (outputExceeded)
    return {
      allowances: [],
      blockers: [
        ...blockers,
        { code: 'quantity_output_limit_exceeded', date: null, policyId: null },
      ],
    };
  // Check shared-source stacking in linear reference count rather than a quadratic line-pair scan.
  const usedSources = new Map<
    string,
    { codes: Set<string>; nonStacking: Set<string> }
  >();
  for (const line of allowances) {
    if (!line.quantity.numerator) continue;
    const def = policies.find((p) => p.id === line.policyId)!.definition;
    let conflict = false;
    for (const id of line.timesheetIds) {
      const key = `${def.stackingGroup}:${id}`;
      const seen = usedSources.get(key) ?? {
        codes: new Set<string>(),
        nonStacking: new Set<string>(),
      };
      const other = def.allowStacking ? seen.nonStacking : seen.codes;
      if (other.size > (other.has(line.code) ? 1 : 0)) conflict = true;
      seen.codes.add(line.code);
      if (!def.allowStacking) seen.nonStacking.add(line.code);
      usedSources.set(key, seen);
    }
    if (conflict)
      issue('quantity_allowance_stacking_conflict', line.date, line.policyId);
  }
  return { allowances, blockers };
}
export const sumAllowanceQuantities = (lines: WorkQuantityAllowanceResult[]) =>
  lines.reduce((sum, line) => addQuantity(sum, line.quantity), fraction(0));
