import type { RosterSourceKind } from '@/config/hr/roster';
import type { ScheduleDayRule } from '@/config/hr/scheduling';

/** Candidates have already been scoped to one company, person and business day. */
export interface RosterResolutionCandidate {
  id: string;
  version: number;
  kind: RosterSourceKind;
  targetKind: 'shift' | 'unassigned';
  rule: ScheduleDayRule | null;
}

const priority: Record<RosterSourceKind, number> = {
  day_override: 4,
  person: 3,
  team: 2,
  site: 1,
};

/** Never breaks a same-level tie by insertion order, ID, or identical rules. */
export function resolveRosterCandidates<T extends RosterResolutionCandidate>(
  candidates: readonly T[]
): {
  status: 'scheduled' | 'unassigned' | 'conflict';
  unassignedReason: 'no_source' | 'explicit' | null;
  selected: T | null;
  highest: T[];
  shadowed: T[];
} {
  if (!candidates.length)
    return {
      status: 'unassigned',
      unassignedReason: 'no_source',
      selected: null,
      highest: [],
      shadowed: [],
    };
  let maximum = 0;
  for (const candidate of candidates) {
    if (!Object.hasOwn(priority, candidate.kind))
      throw new Error('Unknown roster source kind');
    if (
      (candidate.targetKind === 'shift' &&
        (candidate.rule === null || candidate.rule === undefined)) ||
      (candidate.targetKind === 'unassigned' && candidate.rule !== null) ||
      !['shift', 'unassigned'].includes(candidate.targetKind)
    )
      throw new Error('Roster target and day rule do not agree');
    maximum = Math.max(maximum, priority[candidate.kind]);
  }
  const highest = candidates.filter((c) => priority[c.kind] === maximum);
  const shadowed = candidates.filter((c) => priority[c.kind] < maximum);
  if (highest.length !== 1)
    return {
      status: 'conflict',
      unassignedReason: null,
      selected: null,
      highest,
      shadowed,
    };
  const selected = highest[0];
  return {
    status: selected.targetKind === 'shift' ? 'scheduled' : 'unassigned',
    unassignedReason: selected.targetKind === 'unassigned' ? 'explicit' : null,
    selected,
    highest,
    shadowed,
  };
}

type OccupiedDay = {
  businessDate: string;
  origin: number;
  start: number;
  end: number;
};

function occupiedDay(
  businessDate: string,
  rule: ScheduleDayRule | null
): OccupiedDay | null {
  // These are company-local civil minutes, not elapsed UTC work duration.
  const milliseconds = Date.parse(`${businessDate}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(businessDate) ||
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString().slice(0, 10) !== businessDate
  )
    throw new Error('Invalid roster business date');
  if (!rule) return null;
  const { startMinute, endMinute } = rule;
  if (startMinute === null && endMinute === null) return null;
  if (
    startMinute === null ||
    endMinute === null ||
    !Number.isInteger(startMinute) ||
    !Number.isInteger(endMinute) ||
    startMinute < 0 ||
    startMinute >= 1440 ||
    endMinute <= startMinute ||
    endMinute > 2880 ||
    endMinute - startMinute > 1440
  )
    throw new Error('Invalid roster occupancy interval');
  const origin = milliseconds / 60_000;
  return {
    businessDate,
    origin,
    start: origin + startMinute,
    end: origin + endMinute,
  };
}

/** Full half-open shift windows occupy time, including planned breaks/rest days. */
export function rosterOccupancyOverlaps(
  days: readonly { businessDate: string; rule: ScheduleDayRule | null }[]
): Array<{
  firstDate: string;
  secondDate: string;
  startMinute: number;
  endMinute: number;
}> {
  const occupied = days
    .map((day) => occupiedDay(day.businessDate, day.rule))
    .filter((day): day is OccupiedDay => day !== null)
    .sort((a, b) => a.origin - b.origin || a.start - b.start || a.end - b.end);
  const overlaps: ReturnType<typeof rosterOccupancyOverlaps> = [];
  for (let i = 0; i < occupied.length; i++) {
    const first = occupied[i];
    for (let j = i + 1; j < occupied.length; j++) {
      const second = occupied[j];
      // Origins are sorted; any later day's start cannot precede its midnight.
      if (second.origin >= first.end) break;
      if (first.businessDate === second.businessDate) continue;
      const start = Math.max(first.start, second.start);
      const end = Math.min(first.end, second.end);
      if (start < end)
        overlaps.push({
          firstDate: first.businessDate,
          secondDate: second.businessDate,
          startMinute: start - first.origin,
          endMinute: end - first.origin,
        });
    }
  }
  return overlaps;
}
