import {
  ENTITLEMENT_MATH_LIMITS as LIMITS,
  type FundingAllocationInput,
  type FundingAllocationPlan,
  type FundingCharge,
  type FundingChargeInput,
  type FundingRefundInput,
  type FundingRefundPlan,
} from './kernel-contract';
import {
  compareLots,
  cycles,
  day,
  entitlementTicksPerUnit,
  fail,
  integer,
  lots,
  total,
} from './math-shared';

export function chargeLeaveFunding(input: FundingChargeInput): FundingCharge {
  const { unit, requestUnit, dailyMinutes, segments } = input;
  entitlementTicksPerUnit(unit);
  integer(dailyMinutes, 1, 1440);
  if (!['day', 'half_day', 'hours'].includes(requestUnit)) fail();
  if (unit === 'day' && requestUnit === 'hours')
    fail('entitlement_unit_mismatch');
  if (
    !Array.isArray(segments) ||
    !segments.length ||
    segments.length > LIMITS.maxRequestDates
  )
    fail('entitlement_capacity');
  if (requestUnit !== 'day' && segments.length !== 1) fail();
  const dates = new Set<string>();
  const charges = segments
    .map((segment) => {
      day(segment.date);
      if (dates.has(segment.date)) fail();
      dates.add(segment.date);
      integer(segment.startMinute, 0, 1439);
      integer(segment.endMinute, segment.startMinute + 1, 1440);
      integer(segment.chargeMinutes, 1, 1440);
      if (segment.chargeMinutes !== segment.endMinute - segment.startMinute)
        fail();
      if (requestUnit === 'day' && segment.chargeMinutes !== dailyMinutes)
        fail();
      if (
        requestUnit === 'half_day' &&
        segment.chargeMinutes * 2 !== dailyMinutes
      )
        fail();
      if (requestUnit === 'hours' && segment.chargeMinutes > dailyMinutes)
        fail();
      return {
        date: segment.date,
        ticks:
          unit === 'minute'
            ? segment.chargeMinutes
            : requestUnit === 'day'
              ? 2
              : 1,
        coverageMinutes: segment.chargeMinutes,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  if (
    day(charges.at(-1)!.date) - day(charges[0].date) >=
    LIMITS.maxRequestDates
  )
    fail('entitlement_capacity');
  return {
    unit,
    requiredTicks: total(charges.map((c) => c.ticks)),
    coverageMinutes: total(charges.map((c) => c.coverageMinutes)),
    segments: charges,
  };
}

export function allocateLeaveFunding(
  input: FundingAllocationInput
): FundingAllocationPlan {
  const { charge, asOf } = input;
  day(asOf);
  const inventory = lots(input.lots, charge.unit);
  if (
    !Array.isArray(charge.segments) ||
    !charge.segments.length ||
    charge.segments.length > LIMITS.maxRequestDates
  )
    fail('entitlement_capacity');
  const dates = new Set<string>();
  for (const segment of charge.segments) {
    day(segment.date);
    integer(segment.ticks, 1);
    integer(segment.coverageMinutes, 1, 1440);
    if (dates.has(segment.date)) fail();
    dates.add(segment.date);
    if (charge.unit === 'day' && segment.ticks !== 1 && segment.ticks !== 2)
      fail();
    if (charge.unit === 'minute' && segment.ticks !== segment.coverageMinutes)
      fail();
  }
  if (
    charge.requiredTicks !== total(charge.segments.map((s) => s.ticks)) ||
    charge.coverageMinutes !==
      total(charge.segments.map((s) => s.coverageMinutes))
  )
    fail();
  const segments = [...charge.segments].sort((a, b) =>
    a.date.localeCompare(b.date)
  );
  if (
    day(segments.at(-1)!.date) - day(segments[0].date) >=
    LIMITS.maxRequestDates
  )
    fail('entitlement_capacity');
  const canUse = (lot: FundingAllocationInput['lots'][number], date: string) =>
    lot.status === 'active' &&
    lot.validFrom <= date &&
    (lot.expiresOn === null ||
      (lot.expiresOn >= date && lot.expiresOn >= asOf));
  const ordered = [...inventory.values()].sort((a, b) =>
    compareLots(a.lot, b.lot)
  );
  const availableTicks = total(
    ordered
      .filter(({ lot }) => segments.some((s) => canUse(lot, s.date)))
      .map(({ available }) => available)
  );
  const allocations: FundingAllocationPlan['allocations'] = [];
  for (const segment of segments) {
    let needed = segment.ticks;
    for (const row of ordered) {
      if (!needed) break;
      if (!row.available || !canUse(row.lot, segment.date)) continue;
      const ticks = Math.min(row.available, needed);
      allocations.push({ lotKey: row.lot.key, date: segment.date, ticks });
      if (allocations.length > LIMITS.maxAllocations)
        fail('entitlement_capacity');
      row.available -= ticks;
      needed -= ticks;
    }
    if (needed) fail('entitlement_insufficient');
  }
  return { requiredTicks: charge.requiredTicks, availableTicks, allocations };
}

export function refundLeaveFunding(
  input: FundingRefundInput
): FundingRefundPlan {
  day(input.asOf);
  if (input.mode !== 'release_reserved' && input.mode !== 'reverse_used')
    fail();
  const inventory = lots(input.lots, input.unit);
  const cycleMap = cycles(input.cycles);
  if (
    !Array.isArray(input.allocations) ||
    !input.allocations.length ||
    input.allocations.length > LIMITS.maxAllocations
  )
    fail('entitlement_capacity');
  const amounts = new Map<string, number>();
  for (const allocation of input.allocations) {
    integer(allocation.ticks, 1);
    if (!inventory.has(allocation.lotKey)) fail();
    amounts.set(
      allocation.lotKey,
      total([amounts.get(allocation.lotKey) ?? 0, allocation.ticks])
    );
  }
  const deltas: FundingRefundPlan['deltas'] = [];
  for (const [lotKey, ticks] of [...amounts].sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    const { lot } = inventory.get(lotKey)!;
    if (
      ticks >
      (input.mode === 'release_reserved' ? lot.reservedTicks : lot.usedTicks)
    )
      fail();
    // A past December 31 lot belongs to its annual cycle until settlement:
    // ordinary expiry never touches it, so a refund before settlement stays
    // available and is carried or expired by that frozen cycle. Without an
    // open cycle (settled, or a cycle-less lot) the refund expires at once.
    const expired =
      lot.expiresOn !== null &&
      lot.expiresOn < input.asOf &&
      !(
        lot.expiresOn.endsWith('-12-31') &&
        cycleMap.get(Number(lot.expiresOn.slice(0, 4)))?.status === 'open'
      );
    deltas.push({
      lotKey,
      reservedDelta: input.mode === 'release_reserved' ? -ticks : 0,
      usedDelta: input.mode === 'reverse_used' ? -ticks : 0,
      expiredDelta: expired ? ticks : 0,
    });
  }
  const refundedTicks = total([...amounts.values()]);
  const expiredRefundTicks = total(deltas.map((d) => d.expiredDelta));
  return {
    refundedTicks,
    availableRefundTicks: refundedTicks - expiredRefundTicks,
    expiredRefundTicks,
    deltas,
  };
}
