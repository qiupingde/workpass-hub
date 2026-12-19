import { sql } from 'drizzle-orm';

import type { AtomicStep } from '@/core/db/atomic';
import type {
  PlanningChoice,
  PlanningIssue,
} from '@/config/hr/roster-planning';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { preparePlan } from '../roster/preview';
import { items, plans, type Item, type Plan } from '../roster/shared';
import { definition } from '../scheduling/shared';
import type { PlanningKernelResult } from './kernel-contract';
import { boundedJson, hash, type RunRow } from './shared';
import type { PlanningSnapshot } from './sources';

export function insertPlanItems(q: any, rows: Item[]): AtomicStep[] {
  const steps: AtomicStep[] = [];
  for (let n = 0; n < rows.length; n += 100) {
    const values = rows.slice(n, n + 100),
      fields = Object.fromEntries(
        Object.keys(values[0]).map((key) => [
          key,
          sql`json_extract(value,${'$.' + key})`,
        ])
      );
    steps.push(
      q
        .insert(items)
        .select(q.select(fields).from(sql`json_each(${boundedJson(values)})`))
    );
  }
  return steps;
}
export async function prepareGeneratedPlan(
  ctx: HrContext,
  run: RunRow,
  snapshot: PlanningSnapshot,
  result: PlanningKernelResult
) {
  const at = Date.now(),
    planId = getUuid(),
    shifts = new Map(snapshot.shifts.map((s) => [s.id, s])),
    choices: PlanningChoice[] = [],
    rows: Item[] = [];
  for (const a of result.assignments) {
    const d = snapshot.kernel.demands.find((d) => d.id === a.demandId)!,
      shift = shifts.get(d.shiftId)!,
      def = definition.parse(JSON.parse(shift.definitionJson)),
      day = def.days.find(
        (r) =>
          r.weekday ===
          (new Date(d.businessDate + 'T00:00:00Z').getUTCDay() || 7)
      )!;
    const p = snapshot.people.find((p) => p.id === a.personId)!,
      site = snapshot.sites.find((s) => s.id === d.siteId)!;
    const itemId = a.source === 'new' ? getUuid() : null,
      cell = [...snapshot.kernel.fixedDuties].find(
        (f) => f.id === a.fixedDutyId
      );
    choices.push({
      id: `${d.id}:${a.position}`,
      demandId: d.id,
      slot: a.position,
      personId: a.personId,
      personName: p.fullName,
      businessDate: d.businessDate,
      siteId: d.siteId,
      siteName: site.name,
      shiftId: d.shiftId,
      shiftName: shift.name,
      shiftRevision: shift.revision,
      effectiveRule: day,
      kind: a.source === 'new' ? 'proposed' : 'fixed',
      source: a.fixedDutyId
        ? (snapshot.fixedReferences?.[a.fixedDutyId] ?? null)
        : null,
      planItemId: itemId,
      currentLifecycle: itemId ? 'staged' : null,
      currentlySelected: cell ? true : null,
      canOpenRecord: false,
    });
    if (!itemId) continue;
    rows.push({
      id: itemId,
      companyId: ctx.companyId,
      planId,
      personId: a.personId,
      businessDate: d.businessDate,
      plannedSiteId: d.siteId,
      planningProvenanceJson: JSON.stringify({
        runId: run.id,
        demandId: d.id,
        slot: a.position,
      }),
      ordinal: rows.length,
      version: 1,
      targetJson: JSON.stringify({ kind: 'shift', shiftId: d.shiftId }),
      overrideJson: 'null',
      eligibilityJson: JSON.stringify({
        capturedAt: at,
        sourceKind: 'person',
        sourceId: null,
      }),
      replacementsJson: '[]',
      excluded: false,
      exclusionReason: null,
      isDayOverride: false,
      reason: run.reason,
      lifecycle: 'staged',
      plannedAssignmentId: getUuid(),
      assignmentId: null,
      replacedByItemId: null,
      previewJson: 'null',
      validationRevision: 0,
      updatedAt: at,
    });
  }
  if (!rows.length)
    return {
      plan: null,
      rows,
      choices,
      issues: [] as PlanningIssue[],
      build: (_q: any) => [] as AtomicStep[],
    };
  const plan: Plan = {
    id: planId,
    companyId: ctx.companyId,
    key: getUuid(),
    revision: 1,
    version: 1,
    inputRevision: 1,
    kind: 'apply',
    status: 'draft',
    name: run.name,
    sourceKind: 'person',
    sourceId: null,
    sourceLabel: '',
    sourceLabelTranslationsJson: null,
    sourcePlanId: null,
    originPlanningRunId: run.id,
    startOn: run.startOn,
    endOn: run.endOn,
    captureJson: run.selectionJson,
    selectionHash: run.selectionHash,
    capturedAt: at,
    templateJson: 'null',
    exclusionsJson: JSON.stringify({ dates: [], weekdays: [], locked: false }),
    copyJson: 'null',
    reason: run.reason,
    itemCount: rows.length,
    previewCursor: rows.length,
    manifestHash: null,
    publishedAt: null,
    publishedBy: null,
    createdBy: ctx.userId,
    createdAt: at,
    updatedAt: at,
  };
  const prepared = await preparePlan(ctx, plan, rows),
    issues: PlanningIssue[] = [];
  for (const row of rows) {
    const pv = prepared.previews.get(row.id)!;
    row.previewJson = JSON.stringify(pv);
    row.validationRevision = 1;
    for (const i of pv.issues)
      issues.push({
        code: i.code,
        severity: i.severity,
        message: i.message,
        personId: row.personId,
        businessDate: row.businessDate,
        demandId: JSON.parse(row.planningProvenanceJson!).demandId,
      });
  }
  plan.manifestHash = hash({
    planId: plan.id,
    inputRevision: plan.inputRevision,
    items: rows.map((r) => prepared.previews.get(r.id)!.fingerprint),
  });
  return {
    plan,
    rows,
    choices,
    issues,
    build: (q: any): AtomicStep[] => [
      q.insert(plans).values(plan),
      ...insertPlanItems(q, rows),
    ],
  };
}
