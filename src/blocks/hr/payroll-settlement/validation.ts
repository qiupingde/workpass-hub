import type {
  PayrollSettlementIntent,
  PayrollSettlementLine,
  PayrollSettlementPolicyDefinition,
  PayrollSettlementRate,
  PayrollSettlementSourceReference,
} from '@/config/hr/payroll-settlement';

/** Only server-defined calculated categories have system labels. User/legacy labels remain literal. */
export function systemPayrollLineKey(line: {
  kind: string;
  category: string;
  label: string;
}): string | null {
  if (line.kind !== 'calculated') return null;
  if (
    [
      'monthly_salary',
      'normal_time',
      'unpaid_leave',
      'absence',
      'normal_adjustment',
    ].includes(line.category)
  )
    return line.category;
  if (
    line.category === 'premium_time' &&
    [
      'canonical_overtime',
      'early_ot',
      'late_ot',
      'rest_day',
      'public_holiday',
    ].includes(line.label)
  )
    return line.label;
  return null;
}

export function systemPayrollSourceKey(
  source: Pick<PayrollSettlementSourceReference, 'kind' | 'label' | 'key'>
): string | null {
  if (source.kind === 'leave' && source.label === 'unpaid_leave')
    return 'unpaid_leave';
  if (
    source.kind === 'manual_coverage' &&
    source.label === 'absence' &&
    /^absence:(20|21)\d{2}-\d{2}-\d{2}(?::(20|21)\d{2}-\d{2}-\d{2}:\d{1,4}:\d{1,4})?$/.test(
      source.key
    )
  )
    return 'absence';
  return null;
}

export function parseMoney(value: string): number | null {
  if (!/^(0|[1-9]\d{0,6})(\.\d{1,2})?$/.test(value)) return null;
  const [a, b = ''] = value.split('.');
  const n = BigInt(a) * 100n + BigInt(b.padEnd(2, '0'));
  return n <= 100000000n ? Number(n) : null;
}
export const decimalMoney = (n: number) =>
  `${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`;
export function validDate(value: string) {
  return (
    /^(20|21)\d{2}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + 'T00:00:00Z')) &&
    new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value
  );
}
export const validPeriod = (v: string) =>
  /^(20|21)\d{2}-(0[1-9]|1[0-2])$/.test(v);
export function minuteValue(v: string) {
  if (v === '24:00') return 1440;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return null;
  const [h, m] = v.split(':').map(Number);
  return h * 60 + m;
}
export function policyErrors(d: PayrollSettlementPolicyDefinition) {
  const out: string[] = [];
  const rate = (r: PayrollSettlementRate | null) =>
    !!r &&
    Number.isSafeInteger(r.minorUnits) &&
    r.minorUnits >= 0 &&
    r.minorUnits <= 100000000 &&
    Number.isSafeInteger(r.per.numerator) &&
    r.per.numerator > 0 &&
    r.per.numerator <= 1000000000 &&
    Number.isSafeInteger(r.per.denominator) &&
    r.per.denominator > 0 &&
    r.per.denominator <= 1000000000;
  if (
    !d.name.trim() ||
    d.name.length > 120 ||
    !d.applicabilityNote.trim() ||
    d.applicabilityNote.length > 2000 ||
    !validDate(d.effectiveFrom) ||
    (d.effectiveUntil !== null &&
      (!validDate(d.effectiveUntil) || d.effectiveUntil < d.effectiveFrom))
  )
    out.push('invalidPolicy');
  if (d.base.kind === 'monthly_salary') {
    if (
      !Number.isSafeInteger(d.base.amountCents) ||
      d.base.amountCents < 0 ||
      d.base.amountCents > 100000000
    )
      out.push('invalidAmount');
    if (d.deductions.kind !== 'explicit_coverage') out.push('invalidPolicy');
  } else if (
    !rate(d.base.rate) ||
    d.deductions.kind !== 'not_applicable_to_normal_time'
  )
    out.push('invalidPolicy');
  const allowed =
    d.timeBasis === 'canonical'
      ? ['canonical_overtime']
      : ['early_ot', 'late_ot', 'rest_day', 'public_holiday'];
  if (
    new Set(d.premiumRates.map((x) => x.bucket)).size !==
      d.premiumRates.length ||
    d.premiumRates.some((x) => !allowed.includes(x.bucket) || !rate(x.rate))
  )
    out.push('invalidPolicy');
  if (
    d.rosterUnpaid &&
    (d.deductions.kind !== 'explicit_coverage' ||
      !d.deductions.unpaidLeave.enabled ||
      d.deductions.unit !== 'minute')
  )
    out.push('invalidPolicy');
  if (d.deductions.kind === 'explicit_coverage') {
    const x = d.deductions;
    if (
      (x.unpaidLeave.enabled && !rate(x.unpaidLeave.rate)) ||
      (x.absence.enabled && !rate(x.absence.rate))
    )
      out.push('invalidPolicy');
    if (
      x.normalAdjustment.kind === 'deduct_with_rate' &&
      (d.timeBasis !== 'confirmed_adjusted' ||
        x.absence.enabled ||
        !rate(x.normalAdjustment.rate))
    )
      out.push('invalidPolicy');
  }
  return [...new Set(out)];
}
export function intentErrors(i: PayrollSettlementIntent) {
  const e: string[] = [];
  if (!i.personId || !validPeriod(i.period)) e.push('required');
  if (
    (i.claimRequestIds?.length ?? 0) > 0 &&
    i.manualLines.some((line) => line.kind === 'reimbursement')
  )
    e.push('invalidSelection');
  if (
    (i.claimRequestIds?.length ?? 0) > 5 ||
    new Set(i.claimRequestIds ?? []).size !== (i.claimRequestIds?.length ?? 0)
  )
    e.push('invalidSelection');
  if (new Set(i.quantityStatementIds).size !== i.quantityStatementIds.length)
    e.push('invalidSelection');
  if (new Set(i.manualLines.map((x) => x.key)).size !== i.manualLines.length)
    e.push('invalidSelection');
  if (
    i.manualLines.some(
      (x) =>
        !x.label.trim() ||
        !x.employeeExplanation.trim() ||
        !x.managementReason.trim() ||
        !Number.isSafeInteger(x.amountCents) ||
        x.amountCents < 0 ||
        x.amountCents > 100000000
    )
  )
    e.push('invalidAmount');
  if (new Set(i.absenceDays.map((x) => x.date)).size !== i.absenceDays.length)
    e.push('invalidAbsence');
  if (
    i.absenceDays.some(
      (x) =>
        !validDate(x.date) ||
        !x.date.startsWith(i.period + '-') ||
        !x.employeeExplanation.trim() ||
        !x.managementReason.trim() ||
        !x.intervals.length ||
        x.intervals.some(
          (y) =>
            !Number.isInteger(y.startMinute) ||
            !Number.isInteger(y.endMinute) ||
            y.startMinute < 0 ||
            y.endMinute > 1440 ||
            y.endMinute <= y.startMinute
        )
    )
  )
    e.push('invalidAbsence');
  return [...new Set(e)];
}
