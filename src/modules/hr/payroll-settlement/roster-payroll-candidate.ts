import type { PayrollSettlementRate } from '@/config/hr/payroll-settlement';

import { exact, fraction, integer, round } from './math-fractions';

/** Internal arithmetic experiment; no API, policy or posting flow calls this.
 * Caller must independently prove snapshot completeness, source identity,
 * exclusion of paid breaks, tenant scope and an atomic source guard. */
export function calculateBusinessDateLeaveCandidate(input: {
  window: { startOn: string; endOn: string };
  attribution: 'business_date';
  // Experimental policy choice, not an established product rule.
  roundingBasis: 'per_request_business_date';
  segments: Array<{
    requestId: string;
    businessDate: string;
    actualDate: string;
    startMinute: number;
    endMinute: number;
  }>;
  rates: Record<string, PayrollSettlementRate>;
  // Complete absence evidence is not available to this prototype. Any absence
  // on a segment date is rejected until cross-window ownership is designed.
  absenceDates: string[];
}) {
  const validDate = (s: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(`${s}T00:00:00Z`)) &&
    new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
  if (
    input.attribution !== 'business_date' ||
    input.roundingBasis !== 'per_request_business_date' ||
    !validDate(input.window.startOn) ||
    !validDate(input.window.endOn) ||
    input.window.endOn < input.window.startOn ||
    !Array.isArray(input.absenceDates) ||
    !Array.isArray(input.segments) ||
    input.segments.length > 5000
  )
    throw new Error('invalid roster payroll candidate');
  const seen: typeof input.segments = [];
  const groups = new Map<
    string,
    {
      businessDate: string;
      requestId: string;
      minutes: number;
      rate: PayrollSettlementRate;
      actualDates: Set<string>;
    }
  >();
  for (const s of input.segments) {
    if (
      !s.requestId ||
      !validDate(s.businessDate) ||
      !validDate(s.actualDate) ||
      (s.actualDate !== s.businessDate &&
        Date.parse(`${s.actualDate}T00:00:00Z`) -
          Date.parse(`${s.businessDate}T00:00:00Z`) !==
          86400000)
    )
      throw new Error('invalid roster segment attribution');
    integer(s.startMinute, 0, 1439);
    integer(s.endMinute, 1, 1440);
    if (
      s.startMinute >= s.endMinute ||
      input.absenceDates.includes(s.actualDate)
    )
      throw new Error('ambiguous roster coverage');
    if (
      seen.some(
        (x) =>
          x.actualDate === s.actualDate &&
          x.startMinute < s.endMinute &&
          s.startMinute < x.endMinute
      )
    )
      throw new Error('overlapping roster coverage');
    seen.push(s);
    if (
      s.businessDate < input.window.startOn ||
      s.businessDate > input.window.endOn
    )
      continue;
    const rate = input.rates[s.businessDate];
    if (!rate || !/^[A-Z]{3}$/.test(rate.currency))
      throw new Error('missing business-date rate');
    integer(rate.minorUnits, 0, 100_000_000);
    fraction(rate.per, true);
    const key = JSON.stringify([s.requestId, s.businessDate]);
    const group = groups.get(key) ?? {
      requestId: s.requestId,
      businessDate: s.businessDate,
      minutes: 0,
      rate,
      actualDates: new Set<string>(),
    };
    group.minutes += s.endMinute - s.startMinute;
    group.actualDates.add(s.actualDate);
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort(
      (a, b) =>
        a.businessDate.localeCompare(b.businessDate) ||
        a.requestId.localeCompare(b.requestId)
    )
    .map((g) => {
      const per = fraction(g.rate.per, true);
      const amount = exact(
        BigInt(g.minutes) * BigInt(g.rate.minorUnits) * per.d,
        per.n
      );
      return {
        requestId: g.requestId,
        businessDate: g.businessDate,
        actualDates: [...g.actualDates].sort(),
        minutes: g.minutes,
        currency: g.rate.currency,
        amountCents: round(amount, g.rate.rounding),
      };
    });
}
