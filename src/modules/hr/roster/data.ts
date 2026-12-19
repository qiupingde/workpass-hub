import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  hrScheduleAssignment as assignments,
  hrScheduleShift as shifts,
} from '@/config/db/hr-scheduling-schema';
import type {
  RosterScheduleSource,
  RosterSelectedSource,
  RosterSourceKind,
  RosterTarget,
} from '@/config/hr/roster';
import type { ScheduleDayRule } from '@/config/hr/scheduling';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';
import { readTeamTranslations } from '@/lib/hr-team-translations';

import {
  resolveRosterCandidates,
  type RosterResolutionCandidate,
} from './resolution';
import {
  canManage,
  controls,
  dates,
  definition,
  guard,
  hash,
  items,
  plans,
  weekday,
  type Item,
  type Plan,
} from './shared';

export type Assignment = typeof assignments.$inferSelect;
export type Shift = typeof shifts.$inferSelect;
export interface Candidate extends RosterResolutionCandidate {
  recordType: 'assignment' | 'plan_item';
  personId: string;
  businessDate: string;
  row: Assignment | null;
  shift: Shift | null;
  planId: string | null;
  planRevision: number | null;
  label: string;
  labelTranslations?: Record<string, string>;
  item: Item | null;
  plannedSiteId?: string | null;
  planningRunId?: string | null;
}
export interface SourceCell {
  personId: string;
  businessDate: string;
  candidates: Candidate[];
  control: typeof controls.$inferSelect | null;
}
export interface RosterData {
  cells: Map<string, SourceCell>;
  shifts: Map<string, Shift>;
}
export const cellKey = (personId: string, date: string) =>
  `${personId}:${date}`;
export function dayRule(
  shift: Shift,
  date: string,
  target?: RosterTarget | null
): ScheduleDayRule {
  const def = definition.parse(JSON.parse(shift.definitionJson)),
    day = weekday(date);
  return target?.kind === 'shift' && target.dayRuleOverride
    ? { ...target.dayRuleOverride, weekday: day }
    : def.days.find((d) => d.weekday === day)!;
}
export function itemTarget(item: Item): RosterTarget | null {
  return JSON.parse(
    item.overrideJson === 'null' ? item.targetJson : item.overrideJson
  );
}
export async function loadRoster(
  ctx: HrContext,
  personIds: string[],
  start: string,
  end: string
): Promise<RosterData> {
  const selected = JSON.stringify(personIds),
    inPeople = (column: unknown) =>
      sql`${column} in (select value from json_each(${selected}))`;
  const [legacy, materialized, dayControls]: [
    Array<{ row: Assignment; shift: Shift }>,
    Array<{ item: Item; plan: Plan; row: Assignment | null }>,
    Array<typeof controls.$inferSelect>,
  ] = await Promise.all([
    db()
      .select({ row: assignments, shift: shifts })
      .from(assignments)
      .innerJoin(
        shifts,
        and(
          eq(shifts.id, assignments.shiftId),
          eq(shifts.companyId, ctx.companyId)
        )
      )
      .where(
        and(
          eq(assignments.companyId, ctx.companyId),
          inPeople(assignments.personId),
          eq(assignments.status, 'active'),
          sql`${assignments.originPlanItemId} is null and ${assignments.startOn}<=${end} and ${assignments.endOn}>=${start}`
        )
      ),
    db()
      .select({ item: items, plan: plans, row: assignments })
      .from(items)
      .innerJoin(
        plans,
        and(
          eq(plans.id, items.planId),
          eq(plans.companyId, ctx.companyId),
          eq(plans.status, 'published')
        )
      )
      .leftJoin(
        assignments,
        and(
          eq(assignments.id, items.assignmentId),
          eq(assignments.companyId, ctx.companyId),
          eq(assignments.originPlanItemId, items.id)
        )
      )
      .where(
        and(
          eq(items.companyId, ctx.companyId),
          inPeople(items.personId),
          eq(items.lifecycle, 'active'),
          sql`${items.businessDate}>=${start} and ${items.businessDate}<=${end}`
        )
      ),
    db()
      .select()
      .from(controls)
      .where(
        and(
          eq(controls.companyId, ctx.companyId),
          inPeople(controls.personId),
          sql`${controls.businessDate}>=${start} and ${controls.businessDate}<=${end}`
        )
      ),
  ]);
  const wanted = [
    ...new Set(
      materialized.flatMap((m) => {
        const t = itemTarget(m.item);
        return t?.kind === 'shift' ? [t.shiftId] : [];
      })
    ),
  ];
  const c2Shifts: Shift[] = wanted.length
    ? await db()
        .select()
        .from(shifts)
        .where(
          and(
            eq(shifts.companyId, ctx.companyId),
            sql`${shifts.id} in (select value from json_each(${JSON.stringify(wanted)}))`
          )
        )
    : [];
  const shiftMap = new Map(
    [...legacy.map((v) => v.shift), ...c2Shifts].map((s) => [s.id, s])
  );
  const controlMap = new Map(
      dayControls.map((c) => [cellKey(c.personId, c.businessDate), c])
    ),
    cells = new Map<string, SourceCell>();
  for (const personId of personIds)
    for (const d of dates(start, end))
      cells.set(cellKey(personId, d), {
        personId,
        businessDate: d,
        candidates: [],
        control: controlMap.get(cellKey(personId, d)) ?? null,
      });
  for (const { row, shift } of legacy)
    for (const d of dates(
      row.startOn < start ? start : row.startOn,
      row.endOn > end ? end : row.endOn
    ))
      cells.get(cellKey(row.personId, d))?.candidates.push({
        id: row.id,
        version: row.version,
        kind: 'person',
        targetKind: 'shift',
        rule: dayRule(shift, d),
        recordType: 'assignment',
        personId: row.personId,
        businessDate: d,
        row,
        shift,
        planId: null,
        planRevision: null,
        label: '',
        item: null,
      });
  for (const { item, plan, row } of materialized) {
    const t = itemTarget(item),
      shift = t?.kind === 'shift' ? (shiftMap.get(t.shiftId) ?? null) : null;
    if (
      !t ||
      (t.kind === 'shift' && (!shift || !row || row.status !== 'active'))
    )
      throw new Error('Roster materialization is inconsistent');
    cells.get(cellKey(item.personId, item.businessDate))?.candidates.push({
      id: item.id,
      version: item.version,
      kind: item.isDayOverride
        ? 'day_override'
        : (plan.sourceKind as RosterSourceKind),
      targetKind: t.kind,
      rule: shift ? dayRule(shift, item.businessDate, t) : null,
      recordType: 'plan_item',
      personId: item.personId,
      businessDate: item.businessDate,
      row,
      shift,
      planId: plan.id,
      planRevision: plan.revision,
      label: plan.sourceLabel,
      labelTranslations: readTeamTranslations(plan.sourceLabelTranslationsJson),
      item,
      plannedSiteId:
        item.plannedSiteId ??
        (plan.sourceKind === 'site' ? plan.sourceId : null),
      planningRunId: plan.originPlanningRunId,
    });
  }
  return { cells, shifts: shiftMap };
}
export const resolveCell = (cell: SourceCell) =>
  resolveRosterCandidates(cell.candidates);
export function selectedDto(c: Candidate): RosterSelectedSource {
  return {
    ...(c.plannedSiteId ? { plannedSiteId: c.plannedSiteId } : {}),
    ...(c.planningRunId ? { planningRunId: c.planningRunId } : {}),
    recordType: c.recordType,
    id: c.id,
    version: c.version,
    kind: c.kind,
    label: c.label,
    labelTranslations: c.labelTranslations,
    planId: c.planId,
    planRevision: c.planRevision,
    assignmentId: c.row?.id ?? null,
    shiftId: c.shift?.id ?? null,
    shiftRevision: c.shift?.revision ?? null,
    canOpenRecord: true,
  };
}
/** Semantic state deliberately excludes display labels, current catalogue flags and day control revisions. */
export function semantic(cell: SourceCell) {
  const r = resolveCell(cell);
  return {
    status: r.status,
    unassignedReason: r.unassignedReason,
    selected: r.selected
      ? {
          type: r.selected.recordType,
          id: r.selected.id,
          version: r.selected.version,
          kind: r.selected.kind,
          shiftId: r.selected.shift?.id ?? null,
          shiftRevision: r.selected.shift?.revision ?? null,
          rule: r.selected.rule,
          ...(r.selected.planningRunId
            ? {
                planningRunId: r.selected.planningRunId,
                plannedSiteId: r.selected.plannedSiteId,
              }
            : {}),
        }
      : null,
    conflicts:
      r.status === 'conflict'
        ? r.highest
            .map((c) => ({ id: c.id, version: c.version }))
            .sort((a, b) => a.id.localeCompare(b.id))
        : [],
  };
}
export function sourceDto(cell: SourceCell): RosterScheduleSource {
  const r = resolveCell(cell);
  return {
    effectiveRule: r.selected?.rule ?? null,
    resolverVersion: 'c2-1',
    businessDate: cell.businessDate,
    status: r.status,
    unassignedReason: r.unassignedReason,
    selected: r.selected ? selectedDto(r.selected) : null,
    highestCandidateCount: r.highest.length,
    shadowedCandidateCount: r.shadowed.length,
    semanticFingerprint: hash(semantic(cell)),
  };
}
export function controlDto(
  ctx: HrContext,
  cell: SourceCell,
  protectionCodes: string[] = []
) {
  return {
    version: cell.control?.version ?? 0,
    locked: cell.control?.locked ?? false,
    reason: canManage(ctx) ? (cell.control?.reason ?? null) : null,
    protectionCodes,
    canLock: canManage(ctx) && !cell.control?.locked,
    canUnlock: canManage(ctx) && !!cell.control?.locked,
  };
}
export function sourceStamp(cell: SourceCell) {
  return {
    p: cell.personId,
    d: cell.businessDate,
    v: cell.control?.version ?? 0,
    c: cell.candidates
      .map((c) => ({
        t: c.recordType,
        i: c.id,
        v: c.version,
        s: c.shift?.id ?? null,
        sv: c.shift?.version ?? null,
      }))
      .sort((a, b) => a.i.localeCompare(b.i)),
  };
}
/** Bounded JSON parameters keep guards below D1's 100 binds; every cell also checks candidate set completeness. */
export function sourceGuards(
  ctx: HrContext,
  cells: SourceCell[],
  message?: string
) {
  const steps = [];
  for (let n = 0; n < cells.length; n += 100) {
    const captured = JSON.stringify(cells.slice(n, n + 100).map(sourceStamp));
    steps.push(
      guard(
        ctx,
        sql`not exists(select 1 from json_each(${captured}) g where
    coalesce((select d.version from hr_schedule_day_control d where d.company_id=${ctx.companyId} and d.person_id=json_extract(g.value,'$.p') and d.business_date=json_extract(g.value,'$.d')),0)<>json_extract(g.value,'$.v')
    or (select count(*) from hr_schedule_assignment a where a.company_id=${ctx.companyId} and a.person_id=json_extract(g.value,'$.p') and a.status='active' and a.origin_plan_item_id is null and a.start_on<=json_extract(g.value,'$.d') and a.end_on>=json_extract(g.value,'$.d'))+(select count(*) from hr_schedule_plan_item i join hr_schedule_plan p on p.id=i.plan_id and p.company_id=i.company_id and p.status='published' where i.company_id=${ctx.companyId} and i.person_id=json_extract(g.value,'$.p') and i.business_date=json_extract(g.value,'$.d') and i.lifecycle='active')<>json_array_length(json_extract(g.value,'$.c'))
    or exists(select 1 from json_each(json_extract(g.value,'$.c')) c where
      (json_extract(c.value,'$.t')='assignment' and not exists(select 1 from hr_schedule_assignment a where a.company_id=${ctx.companyId} and a.id=json_extract(c.value,'$.i') and a.version=json_extract(c.value,'$.v') and a.status='active' and a.origin_plan_item_id is null))
      or (json_extract(c.value,'$.t')='plan_item' and not exists(select 1 from hr_schedule_plan_item i where i.company_id=${ctx.companyId} and i.id=json_extract(c.value,'$.i') and i.version=json_extract(c.value,'$.v') and i.lifecycle='active'))
      or (json_extract(c.value,'$.s') is not null and not exists(select 1 from hr_schedule_shift s where s.company_id=${ctx.companyId} and s.id=json_extract(c.value,'$.s') and s.version=json_extract(c.value,'$.sv') and s.status='published'))
    ))`,
        message
      )
    );
  }
  return steps;
}
export function touchDays(
  q: any,
  ctx: HrContext,
  cells: Array<{ personId: string; businessDate: string }>,
  at = Date.now()
) {
  const unique = [
    ...new Map(
      cells.map((c) => [cellKey(c.personId, c.businessDate), c])
    ).values(),
  ];
  const steps = [];
  for (let n = 0; n < unique.length; n += 100) {
    const payload = JSON.stringify(
      unique
        .slice(n, n + 100)
        .map((c) => ({ id: getUuid(), p: c.personId, d: c.businessDate }))
    );
    steps.push(
      q
        .insert(controls)
        .select(
          q
            .select({
              id: sql`json_extract(value,'$.id')`,
              companyId: sql`${ctx.companyId}`,
              personId: sql`json_extract(value,'$.p')`,
              businessDate: sql`json_extract(value,'$.d')`,
              version: sql`1`,
              locked: sql`0`,
              reason: sql`''`,
              updatedBy: sql`${ctx.userId}`,
              updatedAt: sql`${at}`,
            })
            .from(sql`json_each(${payload})`)
            .where(sql`1`)
        )
        .onConflictDoUpdate({
          target: [
            controls.companyId,
            controls.personId,
            controls.businessDate,
          ],
          set: {
            version: sql`${controls.version}+1`,
            updatedAt: at,
            updatedBy: ctx.userId,
          },
        })
    );
  }
  return steps;
}
