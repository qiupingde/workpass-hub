import type {
  EntitlementMaintenanceMathInput,
  EntitlementMaintenanceMathPlan,
} from './kernel-contract';
import {
  compareLots,
  cycles,
  day,
  entitlementExpiryOn,
  fail,
  integer,
  lots,
  total,
} from './math-shared';

export function planEntitlementMaintenance(
  input: EntitlementMaintenanceMathInput
): EntitlementMaintenanceMathPlan {
  day(input.asOf);
  const inventory = [...lots(input.lots, input.unit).values()].sort((a, b) =>
    compareLots(a.lot, b.lot)
  );
  const cycleMap = cycles(input.cycles);
  const dueYears = [...cycleMap.values()]
    .filter(
      (cycle) => cycle.status === 'open' && `${cycle.year}-12-31` < input.asOf
    )
    .map((c) => c.year)
    .sort((a, b) => a - b);
  const result: EntitlementMaintenanceMathPlan = {
    expiryTicks: 0,
    carryTicks: 0,
    carriedImmediatelyExpiredTicks: 0,
    carryValidFrom: null,
    carryExpiresOn: null,
    settlementYear: null,
    settlementEligibleTicks: null,
    otherSettlementDueYears: dueYears.filter(
      (year) => year !== input.settleYear
    ),
    items: [],
    children: [],
  };
  // Ordinary expiry deliberately leaves year-end lots for the frozen cycle.
  for (const { lot, available } of inventory) {
    if (lot.expiresOn === null || lot.expiresOn >= input.asOf) continue;
    if (lot.expiresOn.endsWith('-12-31')) {
      const cycle = cycleMap.get(Number(lot.expiresOn.slice(0, 4)));
      if (!cycle) fail('entitlement_cycle_required');
      if (cycle.status === 'settled' && available)
        fail('entitlement_cycle_settled');
      continue;
    }
    if (available)
      result.items.push({
        lotKey: lot.key,
        expireTicks: available,
        carryTicks: 0,
      });
  }
  if (input.settleYear !== undefined) {
    integer(input.settleYear, 2000, 2199);
    const cycle = cycleMap.get(input.settleYear);
    if (!cycle) fail('entitlement_cycle_required');
    if (cycle.status !== 'open') fail('entitlement_cycle_settled');
    if (`${input.settleYear}-12-31` >= input.asOf) fail();
    const yearLots = inventory.filter(
      ({ lot }) => lot.expiresOn === `${input.settleYear}-12-31`
    );
    const eligible = yearLots.filter(
      ({ lot }) =>
        cycle.rule.enabled && lot.carryGeneration < cycle.rule.maxGenerations
    );
    const eligibleTicks = total(eligible.map(({ available }) => available));
    // One rounding operation on the entire cycle, not one rounding per grant.
    const ratioTicks = Number(
      (BigInt(eligibleTicks) * BigInt(cycle.rule.ratioBasisPoints)) / 10000n
    );
    const carryTicks = Math.min(ratioTicks, cycle.rule.capTicks ?? ratioTicks);
    let remaining = carryTicks;
    result.settlementYear = cycle.year;
    result.settlementEligibleTicks = eligibleTicks;
    if (carryTicks) {
      result.carryValidFrom = `${cycle.year + 1}-01-01`;
      day(result.carryValidFrom);
      result.carryExpiresOn = entitlementExpiryOn(result.carryValidFrom, {
        kind: 'months_after_grant',
        months: cycle.rule.validMonths,
      });
    }
    for (const { lot, available } of yearLots) {
      const carry =
        cycle.rule.enabled && lot.carryGeneration < cycle.rule.maxGenerations
          ? Math.min(available, remaining)
          : 0;
      remaining -= carry;
      if (available)
        result.items.push({
          lotKey: lot.key,
          expireTicks: available - carry,
          carryTicks: carry,
        });
      if (carry)
        result.children.push({
          parentLotKey: lot.key,
          ticks: carry,
          carryGeneration: lot.carryGeneration + 1,
          validFrom: result.carryValidFrom!,
          expiresOn: result.carryExpiresOn!,
          immediatelyExpired: result.carryExpiresOn! < input.asOf,
        });
    }
    if (remaining) fail();
  }
  result.expiryTicks = total(result.items.map((item) => item.expireTicks));
  result.carryTicks = total(result.items.map((item) => item.carryTicks));
  result.carriedImmediatelyExpiredTicks = total(
    result.children
      .filter((child) => child.immediatelyExpired)
      .map((child) => child.ticks)
  );
  return result;
}
