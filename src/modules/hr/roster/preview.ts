import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrScheduleShift as shifts } from '@/config/db/hr-scheduling-schema';
import type {
  RosterIssue,
  RosterSourceKind,
  RosterSourceRef,
  RosterTarget,
} from '@/config/hr/roster';
import type { HrContext } from '@/config/hr/types';
import { readTeamTranslations } from '@/lib/hr-team-translations';

import {
  cellKey,
  controlDto,
  dayRule,
  itemTarget,
  loadRoster,
  resolveCell,
  semantic,
  sourceDto,
  sourceStamp,
  type Candidate,
  type Shift,
  type SourceCell,
} from './data';
import { eligibility, eligibilityStamp, personEligible } from './eligibility';
import { affectedDates, protections, type AffectedDate } from './protection';
import { rosterOccupancyOverlaps } from './resolution';
import { addDay, definition, hash, type Item, type Plan } from './shared';

export interface ItemPreview {
  before: ReturnType<typeof sourceDto>;
  after: ReturnType<typeof sourceDto>;
  control: ReturnType<typeof controlDto>;
  issues: RosterIssue[];
  changed: boolean;
  selectedChanged: boolean;
  fingerprint: string;
}
const messages: Record<string, string> = {
  day_locked:
    'This roster date is locked. Unlock it with a reason before editing.',
  eligibility_changed:
    'The captured employee is no longer eligible on this date. Review the fixed selection.',
  shift_not_effective:
    'Select an enabled published shift covering the target date.',
  source_changed:
    'A referenced roster source changed. Refresh and select the current source.',
  source_missing:
    'This date has no copyable source. Select a shift or explicitly exclude the date.',
  source_conflict:
    'Roster sources conflict at the highest priority. Replace the source explicitly.',
  adjacent_overlap: 'Roster shifts overlap across adjacent business dates.',
  override_reason: 'A temporary day override requires a reason.',
  legacy_partial_replace:
    'Use a day override for a partial change to a legacy range assignment.',
};
export function issue(
  code: string,
  itemId: string,
  severity: 'error' | 'warning' = 'error'
): RosterIssue {
  return {
    code,
    itemId,
    severity,
    message: messages[code] ?? 'Review this roster item before publishing.',
  };
}
export async function preparePlan(ctx: HrContext, p: Plan, rows: Item[]) {
  const people = [...new Set(rows.map((i) => i.personId))],
    [roster, e] = await Promise.all([
      loadRoster(ctx, people, addDay(p.startOn, -1), addDay(p.endOn)),
      eligibility(
        ctx,
        p.kind === 'withdraw' ? 'person' : (p.sourceKind as RosterSourceKind),
        p.kind === 'withdraw' ? null : p.sourceId,
        p.startOn,
        p.endOn,
        people
      ),
    ]);
  const requested = [
    ...new Set(
      rows.flatMap((i) => {
        const t = itemTarget(i);
        return t?.kind === 'shift' ? [t.shiftId] : [];
      })
    ),
  ];
  const found: Shift[] = requested.length
    ? await db()
        .select()
        .from(shifts)
        .where(
          and(
            eq(shifts.companyId, ctx.companyId),
            sql`${shifts.id} in (select value from json_each(${JSON.stringify(requested)}))`
          )
        )
    : [];
  const shiftMap = new Map(found.map((s) => [s.id, s])),
    after = new Map<string, SourceCell>(
      [...roster.cells].map(([k, c]) => [
        k,
        { ...c, candidates: [...c.candidates] },
      ])
    ),
    previews = new Map<string, ItemPreview>(),
    affected: AffectedDate[] = [];
  for (const item of rows) {
    const key = cellKey(item.personId, item.businessDate),
      before = roster.cells.get(key)!,
      cell = after.get(key)!,
      errors: RosterIssue[] = [];
    previews.set(item.id, {
      before: sourceDto(before),
      after: sourceDto(before),
      control: controlDto(ctx, before),
      issues: errors,
      changed: false,
      selectedChanged: false,
      fingerprint: '',
    });
    if (item.excluded) continue;
    if (before.control?.locked) errors.push(issue('day_locked', item.id));
    if (
      p.kind !== 'withdraw' &&
      !personEligible(e, item.personId, item.businessDate)
    )
      errors.push(issue('eligibility_changed', item.id));
    const refs = JSON.parse(item.replacementsJson) as RosterSourceRef[];
    for (const ref of refs) {
      const old = before.candidates.find(
        (c) =>
          c.recordType === ref.recordType &&
          c.id === ref.id &&
          c.version === ref.version
      );
      if (!old) {
        errors.push(issue('source_changed', item.id));
        continue;
      }
      if (old.recordType === 'assignment') {
        errors.push(issue('legacy_partial_replace', item.id));
        continue;
      }
      const proposed = itemTarget(item),
        proposedKind =
          item.isDayOverride || proposed?.kind === 'unassigned'
            ? 'day_override'
            : p.sourceKind;
      if (p.kind !== 'withdraw' && old.kind !== proposedKind) {
        errors.push(issue('source_changed', item.id));
        continue;
      }
      cell.candidates = cell.candidates.filter((c) => c.id !== old.id);
    }
    if (p.kind === 'withdraw') {
      if (!refs.length) errors.push(issue('source_missing', item.id));
      previews.get(item.id)!.changed =
        refs.length > 0 && errors.every((i) => i.code !== 'source_changed');
      continue;
    }
    const t = itemTarget(item);
    if (!t) {
      errors.push(issue('source_missing', item.id));
      continue;
    }
    const shift = t.kind === 'shift' ? (shiftMap.get(t.shiftId) ?? null) : null,
      def = shift ? definition.parse(JSON.parse(shift.definitionJson)) : null;
    if (
      t.kind === 'shift' &&
      (!shift ||
        shift.status !== 'published' ||
        !def?.enabled ||
        item.businessDate < def.validFrom ||
        (def.validUntil && item.businessDate > def.validUntil))
    ) {
      errors.push(issue('shift_not_effective', item.id));
      continue;
    }
    const kind: RosterSourceKind =
      item.isDayOverride || t.kind === 'unassigned'
        ? 'day_override'
        : (p.sourceKind as RosterSourceKind);
    if (
      item.isDayOverride &&
      p.sourceKind !== 'day_override' &&
      t.kind !== 'unassigned' &&
      !item.reason.trim()
    )
      errors.push(issue('override_reason', item.id));
    const candidate: Candidate = {
      plannedSiteId: item.plannedSiteId ?? null,
      planningRunId: p.originPlanningRunId ?? null,
      id: item.id,
      version: item.version + 1,
      kind,
      targetKind: t.kind,
      rule: shift ? dayRule(shift, item.businessDate, t) : null,
      recordType: 'plan_item',
      personId: item.personId,
      businessDate: item.businessDate,
      row: shift
        ? {
            id: item.plannedAssignmentId,
            companyId: ctx.companyId,
            personId: item.personId,
            shiftId: shift.id,
            startOn: item.businessDate,
            endOn: item.businessDate,
            status: 'active',
            version: 1,
            replacesId: null,
            originPlanItemId: item.id,
            reason: item.reason,
            createdBy: ctx.userId,
            createdAt: 0,
            updatedAt: 0,
          }
        : null,
      shift,
      planId: p.id,
      planRevision: p.revision,
      label: p.sourceLabel,
      labelTranslations: readTeamTranslations(p.sourceLabelTranslationsJson),
      item,
    };
    cell.candidates.push(candidate);
    previews.get(item.id)!.changed = true;
  }
  const overlaps = new Set<string>();
  for (const personId of people)
    for (const overlap of rosterOccupancyOverlaps(
      [...after.values()]
        .filter((c) => c.personId === personId)
        .map((c) => ({
          businessDate: c.businessDate,
          rule: resolveCell(c).selected?.rule ?? null,
        }))
    )) {
      overlaps.add(cellKey(personId, overlap.firstDate));
      overlaps.add(cellKey(personId, overlap.secondDate));
    }
  for (const item of rows) {
    if (item.excluded) continue;
    const k = cellKey(item.personId, item.businessDate),
      before = roster.cells.get(k)!,
      cell = after.get(k)!,
      pv = previews.get(item.id)!;
    pv.after = sourceDto(cell);
    pv.selectedChanged = hash(semantic(before)) !== hash(semantic(cell));
    if (resolveCell(cell).status === 'conflict')
      pv.issues.push(issue('source_conflict', item.id));
    if (overlaps.has(k)) pv.issues.push(issue('adjacent_overlap', item.id));
    if (pv.selectedChanged) affected.push(...affectedDates(before, cell));
  }
  const protectedRows = await protections(ctx, affected);
  for (const item of rows) {
    const k = cellKey(item.personId, item.businessDate),
      before = roster.cells.get(k)!,
      cell = after.get(k)!,
      pv = previews.get(item.id)!;
    if (pv.selectedChanged) {
      for (const d of affectedDates(before, cell))
        pv.issues.push(
          ...(protectedRows.get(cellKey(d.personId, d.businessDate)) ?? []).map(
            (i) => ({ ...i, itemId: item.id })
          )
        );
    }
    pv.control = controlDto(ctx, before, [
      ...new Set(
        pv.issues
          .filter((i) =>
            [
              'payroll_frozen',
              'roster_leave_protected',
              'attendance_adopted',
              'attendance_draft',
              'manual_draft',
            ].includes(i.code)
          )
          .map((i) => i.code)
      ),
    ]);
    pv.fingerprint = hash({
      input: p.inputRevision,
      item: {
        id: item.id,
        version: item.version,
        target: itemTarget(item),
        excluded: item.excluded,
        refs: JSON.parse(item.replacementsJson),
        override: item.isDayOverride,
      },
      sources: [
        addDay(item.businessDate, -1),
        item.businessDate,
        addDay(item.businessDate),
      ].map((d) => sourceStamp(roster.cells.get(cellKey(item.personId, d))!)),
      eligibility:
        p.kind === 'withdraw'
          ? null
          : eligibilityStamp(e, item.personId, item.businessDate),
      targetShift:
        itemTarget(item)?.kind === 'shift'
          ? (shiftMap.get(
              (itemTarget(item) as Extract<RosterTarget, { kind: 'shift' }>)
                .shiftId
            )?.version ?? null)
          : null,
      issues: pv.issues.map((i) => ({
        code: i.code,
        type: i.relatedRecord?.type,
        id: i.relatedRecord?.id,
      })),
      after: pv.after.semanticFingerprint,
    });
  }
  return { roster, e, after, previews, affected, shifts: found };
}
