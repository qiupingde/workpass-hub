import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import type { RosterSourceKind, RosterTarget } from '@/config/hr/roster';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import { cellKey, loadRoster, resolveCell, sourceGuards } from './data';
import { candidateDtos, eligibility, eligibilityGuards } from './eligibility';
import {
  checkRange,
  date,
  dates,
  exclusions,
  hash,
  id,
  items,
  key,
  limits,
  load,
  name,
  persist,
  planItems,
  plans,
  previous,
  reason,
  selection,
  sourceKind,
  target,
  weekday,
  type Item,
} from './shared';

const common = {
  name,
  startOn: date,
  endOn: date,
  selection,
  exclusions,
  reason,
  idempotencyKey: key,
};
const create = z
  .object({
    ...common,
    sourceKind,
    sourceId: id.nullable().optional(),
    template: target,
  })
  .strict();
const copy = z
  .object({
    ...common,
    sourceKind,
    sourceId: id.nullable().optional(),
    sourceStartOn: date,
    sourceEndOn: date,
    mode: z.enum(['weekly_rule', 'day_pattern']),
    missingSource: z.enum(['exclude', 'explicit_unassigned']),
  })
  .strict();
const withdraw = z.object({ ...common, sourcePlanId: id }).strict();
export async function capturePlan(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  const data =
      action === 'plan.copy'
        ? copy.parse(raw)
        : action === 'plan.withdraw'
          ? withdraw.parse(raw)
          : create.parse(raw),
    prior = await previous(ctx, action, data);
  if (prior) return prior;
  checkRange(data.startOn, data.endOn);
  if ('sourceStartOn' in data) checkRange(data.sourceStartOn, data.sourceEndOn);
  const sourcePlan =
    'sourcePlanId' in data ? await load(ctx, data.sourcePlanId) : null;
  if (sourcePlan && sourcePlan.status !== 'published')
    throw new HrError('Only a published roster source can be withdrawn.');
  const kind: RosterSourceKind = sourcePlan
      ? (sourcePlan.sourceKind as RosterSourceKind)
      : 'sourceKind' in data
        ? data.sourceKind
        : 'person',
    sourceId =
      sourcePlan?.sourceId ??
      ('sourceId' in data ? (data.sourceId ?? null) : null);
  if (
    'template' in data &&
    data.template.kind === 'unassigned' &&
    kind !== 'day_override'
  )
    throw new HrError('Explicit unassigned dates require a day override.');
  const oldItems = sourcePlan
    ? (await planItems(ctx, sourcePlan)).filter(
        (i) =>
          i.lifecycle === 'active' &&
          i.businessDate >= data.startOn &&
          i.businessDate <= data.endOn
      )
    : [];
  const selectedIds =
      data.selection.mode === 'explicit' ? data.selection.personIds : undefined,
    e = await eligibility(
      ctx,
      sourcePlan ? 'person' : kind,
      sourcePlan ? null : sourceId,
      data.startOn,
      data.endOn,
      sourcePlan ? [...new Set(oldItems.map((i) => i.personId))] : selectedIds,
      data.selection.mode === 'all_matching' ? data.selection.search : '',
      {
        excludedIds:
          data.selection.mode === 'all_matching'
            ? data.selection.excludedPersonIds
            : [],
      }
    );
  let candidates = candidateDtos(e, data.startOn, data.endOn);
  if (sourcePlan)
    candidates = e.people
      .map((p) => ({
        id: p.id,
        name: p.name,
        personCode: p.personCode,
        eligibleWindows: [],
        eligibleDays: oldItems.filter((i) => i.personId === p.id).length,
      }))
      .filter((p) => p.eligibleDays > 0);
  if (data.selection.mode === 'explicit') {
    candidates = candidates.filter(
      (p) =>
        data.selection.mode === 'explicit' &&
        data.selection.personIds.includes(p.id)
    );
    if (candidates.length !== data.selection.personIds.length)
      throw new HrError(
        'Selected employees are outside this roster source and date scope.',
        403
      );
  } else
    candidates = candidates.filter(
      (p) =>
        data.selection.mode === 'all_matching' &&
        !data.selection.excludedPersonIds.includes(p.id)
    );
  if (!candidates.length || candidates.length > limits.maxPeople)
    throw new HrError('Select between 1 and 1000 eligible employees.');
  const people = candidates.map((p) => p.id),
    cells = sourcePlan
      ? oldItems
          .filter((i) => people.includes(i.personId))
          .map((i) => ({
            personId: i.personId,
            businessDate: i.businessDate,
            old: i,
          }))
      : candidates.flatMap((p) =>
          p.eligibleWindows.flatMap((w) =>
            dates(w.startOn, w.endOn).map((businessDate) => ({
              personId: p.id,
              businessDate,
              old: null,
            }))
          )
        );
  if (!cells.length || cells.length > limits.maxPersonDays)
    throw new HrError(
      'A roster plan must contain 1 to 5000 person-days. Split the plan explicitly.'
    );
  cells.sort(
    (a, b) =>
      a.personId.localeCompare(b.personId) ||
      a.businessDate.localeCompare(b.businessDate)
  );
  const existing = await loadRoster(ctx, people, data.startOn, data.endOn),
    source =
      'sourceStartOn' in data
        ? await loadRoster(ctx, people, data.sourceStartOn, data.sourceEndOn)
        : null,
    at = Date.now(),
    recordId = getUuid(),
    capture = {
      people,
      windows: candidates.map((p) => ({
        id: p.id,
        windows: p.eligibleWindows,
      })),
    };
  const rows: Array<typeof items.$inferInsert> = cells.map((cell, ordinal) => {
    let t: RosterTarget | null = 'template' in data ? data.template : null,
      excludeReason: string | null = null,
      isDayOverride = kind === 'day_override';
    if (
      data.exclusions.dates.includes(cell.businessDate) ||
      data.exclusions.weekdays.includes(weekday(cell.businessDate))
    )
      excludeReason = 'excluded_date';
    if (
      data.exclusions.locked &&
      existing.cells.get(cellKey(cell.personId, cell.businessDate))?.control
        ?.locked
    )
      excludeReason = 'excluded_locked';
    if (source && 'sourceStartOn' in data) {
      const offset =
          (Date.parse(cell.businessDate) - Date.parse(data.startOn)) / 86400000,
        length =
          (Date.parse(data.sourceEndOn) - Date.parse(data.sourceStartOn)) /
            86400000 +
          1,
        sourceDate = dates(data.sourceStartOn, data.sourceEndOn)[
          offset % length
        ]!,
        r = resolveCell(source.cells.get(cellKey(cell.personId, sourceDate))!);
      if (r.status === 'scheduled' && r.selected?.shift)
        t = {
          kind: 'shift',
          shiftId: r.selected.shift.id,
          ...(data.mode === 'day_pattern' && r.selected.rule
            ? {
                dayRuleOverride: {
                  dayType: r.selected.rule.dayType,
                  startMinute: r.selected.rule.startMinute,
                  endMinute: r.selected.rule.endMinute,
                  breaks: r.selected.rule.breaks,
                },
              }
            : {}),
        };
      else if (r.status === 'unassigned') {
        if (data.missingSource === 'explicit_unassigned') {
          t = { kind: 'unassigned' };
          isDayOverride = true;
        } else excludeReason = excludeReason ?? 'source_missing';
      }
      // Conflicts stay as included null targets until the user explicitly excludes or replaces them.
    }
    return {
      id: getUuid(),
      companyId: ctx.companyId,
      planId: recordId,
      personId: cell.personId,
      businessDate: cell.businessDate,
      ordinal,
      targetJson: JSON.stringify(t),
      eligibilityJson: JSON.stringify({
        capturedAt: at,
        sourceKind: kind,
        sourceId,
      }),
      replacementsJson: JSON.stringify(
        cell.old
          ? [
              {
                recordType: 'plan_item',
                id: cell.old.id,
                version: cell.old.version,
              },
            ]
          : []
      ),
      excluded: !!excludeReason,
      exclusionReason: excludeReason,
      isDayOverride,
      plannedAssignmentId: getUuid(),
      updatedAt: at,
    };
  });
  const values = {
    id: recordId,
    companyId: ctx.companyId,
    key: getUuid(),
    kind: sourcePlan ? 'withdraw' : 'sourceStartOn' in data ? 'copy' : 'apply',
    name: data.name,
    sourceKind: kind,
    sourceId,
    sourceLabel: sourcePlan?.sourceLabel ?? e.label,
    sourceLabelTranslationsJson: sourcePlan
      ? sourcePlan.sourceLabelTranslationsJson
      : JSON.stringify(e.labelTranslations),
    sourcePlanId: sourcePlan?.id ?? null,
    startOn: data.startOn,
    endOn: data.endOn,
    captureJson: JSON.stringify(capture),
    selectionHash: hash(capture),
    capturedAt: at,
    templateJson: JSON.stringify('template' in data ? data.template : null),
    exclusionsJson: JSON.stringify(data.exclusions),
    copyJson: JSON.stringify(
      'sourceStartOn' in data
        ? {
            mode: data.mode,
            sourceStartOn: data.sourceStartOn,
            sourceEndOn: data.sourceEndOn,
            missingSource: data.missingSource,
          }
        : null
    ),
    reason: data.reason,
    itemCount: rows.length,
    createdBy: ctx.userId,
    createdAt: at,
    updatedAt: at,
  };
  return persist(ctx, action, data, { id: recordId, version: 1 }, (q) => {
    const inserts = [];
    for (let n = 0; n < rows.length; n += 100) {
      const payload = JSON.stringify(rows.slice(n, n + 100));
      inserts.push(
        q.insert(items).select(
          q
            .select({
              id: sql`json_extract(value,'$.id')`,
              companyId: sql`${ctx.companyId}`,
              planId: sql`${recordId}`,
              personId: sql`json_extract(value,'$.personId')`,
              businessDate: sql`json_extract(value,'$.businessDate')`,
              plannedSiteId: sql`null`,
              planningProvenanceJson: sql`null`,
              ordinal: sql`json_extract(value,'$.ordinal')`,
              version: sql`1`,
              targetJson: sql`json_extract(value,'$.targetJson')`,
              overrideJson: sql`'null'`,
              eligibilityJson: sql`json_extract(value,'$.eligibilityJson')`,
              replacementsJson: sql`json_extract(value,'$.replacementsJson')`,
              excluded: sql`json_extract(value,'$.excluded')`,
              exclusionReason: sql`json_extract(value,'$.exclusionReason')`,
              isDayOverride: sql`json_extract(value,'$.isDayOverride')`,
              reason: sql`''`,
              lifecycle: sql`'staged'`,
              plannedAssignmentId: sql`json_extract(value,'$.plannedAssignmentId')`,
              assignmentId: sql`null`,
              replacedByItemId: sql`null`,
              previewJson: sql`'null'`,
              validationRevision: sql`0`,
              updatedAt: sql`${at}`,
            })
            .from(sql`json_each(${payload})`)
        )
      );
    }
    return [
      ...(sourcePlan
        ? sourceGuards(ctx, [...existing.cells.values()])
        : eligibilityGuards(ctx, e, cells)),
      ...(source ? sourceGuards(ctx, [...source.cells.values()]) : []),
      q.insert(plans).values(values),
      ...inserts,
    ];
  });
}
