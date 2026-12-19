import {
  ENTITLEMENT_MATH_LIMITS as LIMITS,
  type EntitlementAutomaticInput,
  type EntitlementAutomaticPlan,
} from './kernel-contract';
import {
  cycles,
  date,
  day,
  entitlementExpiryOn,
  entitlementTicksPerUnit,
  fail,
  integer,
  total,
} from './math-shared';

export function planAutomaticEntitlements(
  input: EntitlementAutomaticInput
): EntitlementAutomaticPlan {
  entitlementTicksPerUnit(input.unit);
  day(input.asOf);
  day(input.grantStartOn);
  day(input.accountStartOn);
  if (!['manual', 'annual', 'monthly'].includes(input.mode)) fail();
  integer(input.grantTicks);
  if (input.mode === 'manual' && input.grantTicks !== 0) fail();
  // Validate even an inactive policy's expiry; no write is implied by this read.
  entitlementExpiryOn(input.asOf, input.expiry);
  const cycleMap = cycles(input.cycles);
  if (
    !Array.isArray(input.postedPeriodKeys) ||
    input.postedPeriodKeys.length > LIMITS.maxAutomaticPeriods
  )
    fail('entitlement_capacity');
  const posted = new Set<string>();
  for (const key of input.postedPeriodKeys) {
    if (
      typeof key !== 'string' ||
      !(
        input.mode === 'annual'
          ? /^(20\d{2}|21\d{2})$/
          : /^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/
      ).test(key) ||
      posted.has(key)
    )
      fail();
    posted.add(key);
  }
  if (
    !Array.isArray(input.employment) ||
    input.employment.length > LIMITS.maxAutomaticPeriods
  )
    fail('entitlement_capacity');
  const coverage = input.employment
    .map((period) => {
      const start = day(period.startOn),
        end = period.endOn === null ? day('2199-12-31') : day(period.endOn);
      if (end < start) fail();
      return { start, end };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of coverage) {
    const last = merged.at(-1);
    if (last && range.start <= last.end + 1)
      last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  const periods: EntitlementAutomaticPlan['periods'] = [];
  if (input.mode === 'manual') return { totalTicks: 0, periods };
  const starts = [input.grantStartOn, input.accountStartOn].sort().at(-1)!;
  if (starts > input.asOf) return { totalTicks: 0, periods };
  const fromYear = Number(starts.slice(0, 4)),
    toYear = Number(input.asOf.slice(0, 4));
  const add = (key: string, validFrom: string) => {
    if (posted.has(key)) return;
    const expiresOn = entitlementExpiryOn(validFrom, input.expiry);
    const yearEnd = expiresOn?.endsWith('-12-31') ?? false;
    if (
      yearEnd &&
      cycleMap.get(Number(expiresOn!.slice(0, 4)))?.status === 'settled'
    )
      fail('entitlement_cycle_settled');
    periods.push({
      key,
      validFrom,
      expiresOn,
      ticks: input.grantTicks,
      immediatelyExpired:
        expiresOn !== null && expiresOn < input.asOf && !yearEnd,
    });
    if (periods.length + posted.size > LIMITS.maxAutomaticPeriods)
      fail('entitlement_capacity');
  };
  for (let year = fromYear; year <= toYear; year++) {
    if (input.mode === 'annual') {
      const start = Math.max(day(`${year}-01-01`), day(starts));
      const end = Math.min(day(`${year}-12-31`), day(input.asOf));
      const range = merged.find(
        (range) => range.start <= end && range.end >= start
      );
      if (range)
        add(
          `${year}`,
          new Date(Math.max(start, range.start) * 86400000)
            .toISOString()
            .slice(0, 10)
        );
      continue;
    }
    for (let month = 1; month <= 12; month++) {
      const first = date(year, month, 1),
        last = date(year, month + 1, 0);
      if (first < starts || last >= input.asOf) continue;
      if (
        merged.some(
          (range) => range.start <= day(first) && range.end >= day(last)
        )
      ) {
        add(first.slice(0, 7), date(year, month + 1, 1));
      }
    }
  }
  return { totalTicks: total(periods.map((period) => period.ticks)), periods };
}
