import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import {
  cellKey,
  dayRule,
  loadRoster,
  resolveCell,
  semantic,
  sourceGuards,
  touchDays,
  type Assignment,
  type Candidate,
  type Shift,
} from './data';
import {
  affectedDates,
  assertUnprotected,
  protectionGuards,
  protections,
  type AffectedDate,
} from './protection';
import { rosterOccupancyOverlaps } from './resolution';
import { addDay, dates, hash } from './shared';

/** Existing assignment endpoints use the same source/candidate and neighbor rules as plans. */
export async function prepareLegacyChange(
  ctx: HrContext,
  old: Assignment | null,
  next: Assignment | null,
  shift: Shift | null
) {
  if (old?.originPlanItemId)
    throw new HrError(
      'Manage this assignment through its published roster source.',
      409
    );
  const item = next ?? old!;
  const data = await loadRoster(
      ctx,
      [item.personId],
      addDay(item.startOn, -1),
      addDay(item.endOn)
    ),
    affected: AffectedDate[] = [];
  const after = new Map(
    [...data.cells].map(([key, c]) => [
      key,
      { ...c, candidates: c.candidates.filter((v) => v.id !== old?.id) },
    ])
  );
  for (const d of dates(item.startOn, item.endOn)) {
    const key = cellKey(item.personId, d),
      before = data.cells.get(key)!,
      cell = after.get(key)!;
    if (before.control?.locked)
      throw new HrError(
        'This roster date is locked. Unlock it with a reason before editing.',
        409
      );
    if (next && shift) {
      const candidate: Candidate = {
        id: next.id,
        version: next.version,
        kind: 'person',
        targetKind: 'shift',
        rule: dayRule(shift, d),
        recordType: 'assignment',
        personId: item.personId,
        businessDate: d,
        row: next,
        shift,
        planId: null,
        planRevision: null,
        label: '',
        item: null,
      };
      cell.candidates.push(candidate);
    }
    if (resolveCell(cell).status === 'conflict')
      throw new HrError(
        'Roster sources conflict at the highest priority. Replace the source explicitly.',
        409
      );
    if (hash(semantic(before)) !== hash(semantic(cell)))
      affected.push(...affectedDates(before, cell));
  }
  if (
    rosterOccupancyOverlaps(
      [...after.values()].map((c) => ({
        businessDate: c.businessDate,
        rule: resolveCell(c).selected?.rule ?? null,
      }))
    ).length
  )
    throw new HrError(
      'Roster shifts overlap across adjacent business dates.',
      409
    );
  assertUnprotected(await protections(ctx, affected));
  return {
    steps: (q: any) => [
      ...sourceGuards(
        ctx,
        [...data.cells.values()],
        'Schedule changed. Refresh and try again.'
      ),
      ...protectionGuards(ctx, affected),
      ...touchDays(
        q,
        ctx,
        dates(item.startOn, item.endOn).map((businessDate) => ({
          personId: item.personId,
          businessDate,
        }))
      ),
    ],
  };
}
