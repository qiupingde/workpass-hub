import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrPerson } from '@/config/db/hr-core-schema';
import type {
  PlanningChoice,
  PlanningDemand,
  PlanningIssue,
  PlanningOutcome,
} from '@/config/hr/roster-planning';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import { prepareRosterPublication } from '../roster/commands';
import { plans, selection } from '../roster/shared';
import { planningKernelIssues } from './diagnostics';
import type { PlanningKernelResult } from './kernel-contract';
import { prepareGeneratedPlan } from './plans';
import {
  boundedJson,
  checkRange,
  claim,
  date,
  demandsInput,
  editableRun,
  guard,
  hash,
  id,
  identity,
  key,
  limits,
  loadRun,
  manager,
  name,
  persist,
  previous,
  profiles,
  reason,
  runs,
  type ProfileRow,
  type RunRow,
} from './shared';
import { solveRosterPlanning, validatePlanningSolution } from './solver';
import { preparePlanningSources, type PlanningSnapshot } from './sources';

export interface StoredPlanningResult {
  kernel: PlanningKernelResult;
  choices: PlanningChoice[];
  issues: PlanningIssue[];
  planManifest: string | null;
}
export async function runProfile(
  ctx: HrContext,
  profileId: string
): Promise<ProfileRow> {
  const [p]: ProfileRow[] = await db()
    .select()
    .from(profiles)
    .where(
      and(
        eq(profiles.companyId, ctx.companyId),
        eq(profiles.id, profileId),
        eq(profiles.status, 'published')
      )
    );
  if (!p) throw new HrError('Select a published planning profile.', 404);
  return p;
}
export async function runSources(ctx: HrContext, r: RunRow) {
  return preparePlanningSources(ctx, {
    personIds: JSON.parse(r.selectionJson),
    startOn: r.startOn,
    endOn: r.endOn,
    demands: JSON.parse(r.inputJson),
    profile: await runProfile(ctx, r.profileId),
  });
}
function checkDemands(demands: PlanningDemand[], start: string, end: string) {
  if (demands.some((d) => d.businessDate < start || d.businessDate > end))
    throw new HrError('Planning demands must fall within the run dates.');
}
function retirePlan(q: any, ctx: HrContext, r: RunRow): AtomicStep[] {
  if (!r.planId) return [];
  return [
    guard(
      ctx,
      sql`exists(select 1 from ${plans} where ${plans.companyId}=${ctx.companyId} and ${plans.id}=${r.planId} and ${plans.originPlanningRunId}=${r.id} and ${plans.status}='draft')`
    ),
    q
      .update(plans)
      .set({
        status: 'cancelled',
        version: sql`${plans.version}+1`,
        updatedAt: Date.now(),
      })
      .where(and(eq(plans.companyId, ctx.companyId), eq(plans.id, r.planId))),
  ];
}
export async function createRun(ctx: HrContext, raw: unknown) {
  const data = z
      .object({
        name,
        startOn: date,
        endOn: date,
        profileId: id,
        selection,
        demands: demandsInput,
        reason,
        idempotencyKey: key,
      })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'run.create', data);
  if (prior) return prior;
  checkRange(data.startOn, data.endOn);
  checkDemands(data.demands, data.startOn, data.endOn);
  const profile = await runProfile(ctx, data.profileId),
    s = data.selection;
  if (s.mode === 'explicit' && s.personIds.length > limits.maxPeople)
    throw new HrError('A planning run supports at most 100 employees.');
  const where = and(
    eq(hrPerson.companyId, ctx.companyId),
    eq(hrPerson.status, 'active'),
    s.mode === 'explicit'
      ? sql`${hrPerson.id} in(select value from json_each(${JSON.stringify(s.personIds)}))`
      : and(
          s.search
            ? sql`instr(lower(${hrPerson.fullName}||' '||coalesce(${hrPerson.personnelCode},'')),lower(${s.search}))>0`
            : undefined,
          s.excludedPersonIds.length
            ? sql`${hrPerson.id} not in(select value from json_each(${JSON.stringify(s.excludedPersonIds)}))`
            : undefined
        )
  )!;
  const people: Array<{ id: string; version: number }> = await db()
    .select({ id: hrPerson.id, version: hrPerson.version })
    .from(hrPerson)
    .where(where)
    .orderBy(hrPerson.id)
    .limit(101);
  if (
    !people.length ||
    people.length > 100 ||
    (s.mode === 'explicit' && people.length !== s.personIds.length)
  )
    throw new HrError(
      'The complete planning selection must contain 1 to 100 active employees.',
      409
    );
  const at = Date.now(),
    recordId = getUuid(),
    ids = people.map((p) => p.id),
    json = JSON.stringify(people);
  return persist(ctx, 'run.create', data, { id: recordId, version: 1 }, (q) => [
    claim(ctx, profiles, profile),
    guard(
      ctx,
      sql`not exists(select 1 from json_each(${json}) p where not exists(select 1 from ${hrPerson} where ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.id}=json_extract(p.value,'$.id') and ${hrPerson.version}=json_extract(p.value,'$.version') and ${hrPerson.status}='active'))`
    ),
    ...(s.mode === 'all_matching'
      ? [
          guard(
            ctx,
            sql`(select count(*) from ${hrPerson} where ${where})=${people.length}`
          ),
        ]
      : []),
    q.insert(runs).values({
      id: recordId,
      companyId: ctx.companyId,
      name: data.name,
      startOn: data.startOn,
      endOn: data.endOn,
      profileId: data.profileId,
      selectionJson: JSON.stringify(ids),
      selectionHash: hash(ids),
      inputJson: JSON.stringify(data.demands),
      reason: data.reason,
      createdBy: ctx.userId,
      capturedAt: at,
      createdAt: at,
      updatedAt: at,
    }),
  ]);
}
export async function updateRun(ctx: HrContext, raw: unknown) {
  const data = identity
      .extend({
        name: name.optional(),
        profileId: id.optional(),
        demands: demandsInput.optional(),
        reason: reason.optional(),
      })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'run.update', data);
  if (prior) return prior;
  const r = await loadRun(ctx, data.id);
  editableRun(r, data.version);
  if (data.demands) checkDemands(data.demands, r.startOn, r.endOn);
  const p = await runProfile(ctx, data.profileId ?? r.profileId);
  return persist(
    ctx,
    'run.update',
    data,
    { id: r.id, version: r.version + 1 },
    (q) => [
      claim(ctx, runs, r),
      claim(ctx, profiles, p),
      ...retirePlan(q, ctx, r),
      q
        .update(runs)
        .set({
          name: data.name ?? r.name,
          profileId: p.id,
          inputJson: data.demands ? JSON.stringify(data.demands) : r.inputJson,
          reason: data.reason ?? r.reason,
          status: 'draft',
          outcome: 'not_generated',
          version: r.version + 1,
          inputRevision: r.inputRevision + 1,
          sourceJson: 'null',
          resultJson: 'null',
          sourceFingerprint: null,
          manifestHash: null,
          planId: null,
          generatedAt: null,
          reviewedAt: null,
          reviewedBy: null,
          reviewReason: null,
          updatedAt: Date.now(),
        })
        .where(eq(runs.id, r.id)),
    ]
  );
}
export async function generateRun(ctx: HrContext, raw: unknown) {
  const data = identity.strict().parse(raw),
    prior = await previous(ctx, 'run.generate', data);
  if (prior) return prior;
  const r = await loadRun(ctx, data.id);
  editableRun(r, data.version);
  const source = await runSources(ctx, r);
  let kernel: PlanningKernelResult;
  try {
    kernel = solveRosterPlanning(source.snapshot.kernel);
  } catch (e) {
    if (e instanceof RangeError)
      throw new HrError(
        'The planning problem contains invalid or unsupported inputs.'
      );
    throw e;
  }
  // A bounded synchronous search can still occupy the event loop for seconds.
  // Let pending socket-close/I/O callbacks run before the next DB read. This is
  // not a database retry; the unchanged source guards still protect the commit.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const generated = await prepareGeneratedPlan(ctx, r, source.snapshot, kernel),
    issues = [...planningKernelIssues(kernel), ...generated.issues];
  if (kernel.status === 'feasible' && !generated.rows.length)
    issues.push({
      code: 'no_new_assignments',
      severity: 'warning',
      message:
        'Existing schedules already fulfil this demand. No new schedule needs publication.',
      personId: null,
      businessDate: null,
      demandId: null,
    });
  const outcome: PlanningOutcome =
    kernel.status === 'infeasible_proven'
      ? 'infeasible'
      : kernel.status === 'feasible' &&
          generated.issues.some((i) => i.severity === 'error')
        ? 'invalid_input'
        : kernel.status;
  const result: StoredPlanningResult = {
      kernel,
      choices: generated.choices,
      issues,
      planManifest: generated.plan?.manifestHash ?? null,
    },
    manifest = hash({
      inputRevision: r.inputRevision,
      source: source.fingerprint,
      result,
    }),
    at = Date.now();
  return persist(
    ctx,
    'run.generate',
    data,
    {
      id: r.id,
      version: r.version + 1,
      outcome,
      planId: generated.plan?.id ?? null,
    },
    (q) => [
      claim(ctx, runs, r),
      ...source.guards(),
      ...retirePlan(q, ctx, r),
      ...generated.build(q),
      q
        .update(runs)
        .set({
          version: r.version + 1,
          status: 'generated',
          outcome,
          sourceJson: boundedJson(source.snapshot),
          resultJson: boundedJson(result),
          sourceFingerprint: source.fingerprint,
          manifestHash: manifest,
          planId: generated.plan?.id ?? null,
          generatedAt: at,
          reviewedAt: null,
          reviewedBy: null,
          reviewReason: null,
          updatedAt: at,
        })
        .where(eq(runs.id, r.id)),
    ]
  );
}
async function validatedRun(ctx: HrContext, r: RunRow, manifestHash: string) {
  if (
    r.outcome !== 'feasible' ||
    r.manifestHash !== manifestHash ||
    !r.planId ||
    !r.sourceFingerprint
  )
    throw new HrError(
      'Only a complete, current planning suggestion with new assignments can be reviewed or published.',
      409
    );
  const source = await runSources(ctx, r),
    result = JSON.parse(r.resultJson) as StoredPlanningResult;
  if (source.fingerprint !== r.sourceFingerprint)
    throw new HrError(
      'Planning sources changed. Refresh and generate the suggestion again.',
      409
    );
  const validation = validatePlanningSolution(
    source.snapshot.kernel,
    result.kernel.assignments
  );
  if (!validation)
    throw new HrError(
      'The planning suggestion no longer passes validation.',
      409
    );
  const [plan] = await db()
    .select()
    .from(plans)
    .where(
      and(
        eq(plans.companyId, ctx.companyId),
        eq(plans.id, r.planId),
        eq(plans.originPlanningRunId, r.id)
      )
    );
  if (!plan || !result.planManifest)
    throw new HrError('Planning roster plan not found.', 404);
  const publication = await prepareRosterPublication(
    ctx,
    { id: plan.id, version: plan.version, manifestHash: result.planManifest },
    { planningRunId: r.id }
  );
  return { source, publication };
}
export async function reviewRun(ctx: HrContext, raw: unknown) {
  const data = identity
      .extend({ manifestHash: z.string().regex(/^[a-f0-9]{64}$/), reason })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'run.review', data);
  if (prior) return prior;
  const r = await loadRun(ctx, data.id);
  editableRun(r, data.version);
  if (r.status !== 'generated')
    throw new HrError('Generate a new planning suggestion before review.', 409);
  const { source } = await validatedRun(ctx, r, data.manifestHash),
    at = Date.now();
  return persist(
    ctx,
    'run.review',
    data,
    { id: r.id, version: r.version + 1, planId: r.planId },
    (q) => [
      claim(ctx, runs, r),
      ...source.guards(),
      q
        .update(runs)
        .set({
          version: r.version + 1,
          status: 'reviewed',
          reviewedAt: at,
          reviewedBy: ctx.userId,
          reviewReason: data.reason,
          updatedAt: at,
        })
        .where(eq(runs.id, r.id)),
    ]
  );
}
export async function publishRun(ctx: HrContext, raw: unknown) {
  const data = identity
      .extend({ manifestHash: z.string().regex(/^[a-f0-9]{64}$/) })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'run.publish', data);
  if (prior) return prior;
  const r = await loadRun(ctx, data.id);
  editableRun(r, data.version);
  if (r.status !== 'reviewed')
    throw new HrError(
      'Review the current planning suggestion before publication.',
      409
    );
  const { source, publication } = await validatedRun(ctx, r, data.manifestHash),
    at = Date.now();
  return persist(
    ctx,
    'run.publish',
    data,
    { id: r.id, version: r.version + 1, planId: r.planId },
    (q) => [
      claim(ctx, runs, r),
      ...source.guards(),
      ...publication.build(q),
      q
        .update(runs)
        .set({
          version: r.version + 1,
          status: 'published',
          publishedAt: at,
          publishedBy: ctx.userId,
          updatedAt: at,
        })
        .where(eq(runs.id, r.id)),
    ]
  );
}
export async function cancelRun(ctx: HrContext, raw: unknown) {
  const data = identity.extend({ reason }).strict().parse(raw),
    prior = await previous(ctx, 'run.cancel', data);
  if (prior) return prior;
  const r = await loadRun(ctx, data.id);
  editableRun(r, data.version);
  return persist(
    ctx,
    'run.cancel',
    data,
    { id: r.id, version: r.version + 1, planId: r.planId },
    (q) => [
      claim(ctx, runs, r),
      ...retirePlan(q, ctx, r),
      q
        .update(runs)
        .set({
          version: r.version + 1,
          status: 'cancelled',
          updatedAt: Date.now(),
        })
        .where(eq(runs.id, r.id)),
    ]
  );
}
