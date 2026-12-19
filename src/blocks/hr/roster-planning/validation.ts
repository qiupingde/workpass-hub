import type { RosterSelection, RosterSourceRef } from '@/config/hr/roster';
import type { PlanningChoice } from '@/config/hr/roster-planning';

import { rangeDays, validDate } from '../roster/validation';

/** Exact source reads reauthorize; a frozen proposed choice has no source until published. */
export function planningChoiceSource(
  choice: Pick<PlanningChoice, 'canOpenRecord' | 'source' | 'planItemId'>
): Pick<RosterSourceRef, 'recordType' | 'id'> | null {
  if (!choice.canOpenRecord) return null;
  if (choice.planItemId)
    return { recordType: 'plan_item', id: choice.planItemId };
  return choice.source
    ? { recordType: choice.source.recordType, id: choice.source.id }
    : null;
}

export function validPlanningSelection(
  value: unknown
): value is RosterSelection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as RosterSelection;
  const ids =
    v.mode === 'all_matching' ? (v.excludedPersonIds ?? []) : v.personIds;
  return (
    (v.mode === 'all_matching' || v.mode === 'explicit') &&
    Array.isArray(ids) &&
    ids.length <= 100 &&
    ids.every((id) => typeof id === 'string' && id.length > 0) &&
    new Set(ids).size === ids.length &&
    (v.mode === 'all_matching' || ids.length > 0)
  );
}
/** A 31-day range may cross three months (for example Jan 31 through Mar 2). */
export function planningMonths(startOn: string, endOn: string): string[] {
  const count = rangeDays(startOn, endOn);
  if (!validDate(startOn) || !validDate(endOn) || count < 1 || count > 31)
    return [];
  const result: string[] = [];
  const cursor = new Date(startOn.slice(0, 7) + '-01T00:00:00Z');
  while (cursor.toISOString().slice(0, 7) <= endOn.slice(0, 7)) {
    result.push(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return result;
}
