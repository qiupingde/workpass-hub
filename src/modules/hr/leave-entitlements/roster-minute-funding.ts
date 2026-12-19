import type { LeaveSegmentDto } from '@/config/hr/leave-management';

import {
  ENTITLEMENT_MATH_LIMITS as LIMITS,
  type FundingCharge,
} from './kernel-contract';
import { day, fail, integer, total } from './math-shared';

/**
 * Future roster integration only. Takes already resolved, chargeable natural-
 * day intervals and aggregates minutes per date for the existing lot allocator.
 * It does not choose roster/calendar rules or calculate day-based entitlements.
 * Used only by the explicitly internal roster funding comparison. No public
 * preview or submission enables this calculation mode.
 */
export function chargeRosterMinuteFunding(
  input: readonly LeaveSegmentDto[]
): FundingCharge {
  if (
    !Array.isArray(input) ||
    !input.length ||
    input.length > LIMITS.maxAllocations
  )
    fail('entitlement_capacity');
  for (const segment of input) {
    if (!segment || typeof segment !== 'object') fail();
    day(segment.date);
    integer(segment.startMinute, 0, 1439);
    integer(segment.endMinute, segment.startMinute + 1, 1440);
    integer(segment.chargeMinutes, 1, 1440);
    if (segment.chargeMinutes !== segment.endMinute - segment.startMinute)
      fail();
  }
  const segments = [...input].sort(
    (a, b) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute
  );
  const dates = new Map<string, number>();
  let lastDate = '';
  let lastEnd = 0;
  for (const segment of segments) {
    if (segment.date === lastDate && segment.startMinute < lastEnd) fail();
    lastDate = segment.date;
    lastEnd = segment.endMinute;
    dates.set(
      segment.date,
      total([dates.get(segment.date) ?? 0, segment.chargeMinutes])
    );
  }
  if (
    dates.size > LIMITS.maxRequestDates ||
    day(segments.at(-1)!.date) - day(segments[0].date) >= LIMITS.maxRequestDates
  )
    fail('entitlement_capacity');
  const charges = [...dates].map(([date, minutes]) => ({
    date,
    ticks: minutes,
    coverageMinutes: minutes,
  }));
  const minutes = total(charges.map((charge) => charge.coverageMinutes));
  return {
    unit: 'minute',
    requiredTicks: minutes,
    coverageMinutes: minutes,
    segments: charges,
  };
}
