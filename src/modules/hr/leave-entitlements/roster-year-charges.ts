import type { LeaveSegmentDto } from '@/config/hr/leave-management';

import { chargeRosterMinuteFunding } from './roster-minute-funding';

/** Draft-only calculation. It does not reserve or alter any entitlement.
 * A future posting path must freeze policy, source and every year's allocation,
 * and guard all years atomically through approval and refund before enabling it. */
export function rosterYearCharges(
  attribution: 'natural_date' | 'business_date',
  segments: ReadonlyArray<LeaveSegmentDto & { businessDate: string }>
) {
  if (attribution !== 'natural_date' && attribution !== 'business_date')
    throw new Error('Explicit roster year attribution required.');
  // Reuse existing validation, including non-overlap and bounded dates.
  const overall = chargeRosterMinuteFunding(segments);
  const groups = new Map<number, (typeof segments)[number][]>();
  for (const s of segments) {
    const parse = (d: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d))
        throw new Error('Invalid roster date.');
      const n = Date.parse(`${d}T00:00:00Z`);
      if (!Number.isFinite(n) || new Date(n).toISOString().slice(0, 10) !== d)
        throw new Error('Invalid roster date.');
      return n;
    };
    const delta = parse(s.date) - parse(s.businessDate);
    if (delta !== 0 && delta !== 86400000)
      throw new Error('Invalid roster business date.');
    const year = Number(
      (attribution === 'natural_date' ? s.date : s.businessDate).slice(0, 4)
    );
    if (year < 2000 || year > 2199) throw new Error('Unsupported roster year.');
    const group = groups.get(year) ?? [];
    group.push(s);
    groups.set(year, group);
  }
  const years = [...groups]
    .sort(([a], [b]) => a - b)
    .map(([year, items]) => ({
      year,
      charge: chargeRosterMinuteFunding(items),
    }));
  if (
    years.reduce((sum, entry) => sum + entry.charge.requiredTicks, 0) !==
    overall.requiredTicks
  )
    throw new Error('Roster year allocation does not reconcile.');
  return { attribution, totalMinutes: overall.requiredTicks, years };
}
