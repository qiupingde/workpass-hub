import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPerson, hrSite } from '@/config/db/hr-core-schema';
import { hrScheduleShift } from '@/config/db/hr-scheduling-schema';
import type {
  PlanningChoice,
  PlanningForecast,
  PlanningPublishedRun,
  PlanningRun,
  PlanningRunSummary,
} from '@/config/hr/roster-planning';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { calendarConfig } from '../leave-management/configuration';
import { readBatch } from '../read-batch';
import { cellKey, resolveCell } from '../roster/data';
import { items } from '../roster/shared';
import { definition } from '../scheduling/shared';
import {
  planningScopeCondition,
  requirePlanningScopes,
  scopeSet,
} from './access';
import { forecastProjection, proposedKernel } from './forecasts';
import { runProfile, runSources, type StoredPlanningResult } from './runs';
import {
  canManage,
  checkRange,
  current,
  date,
  id,
  limits,
  loadRun,
  manager,
  paging,
  profiles,
  reader,
  receipt,
  runs,
  search,
  skills,
  type ProfileRow,
  type RunRow,
} from './shared';
import { plannedSemantic } from './snapshot-semantics';
import { preparePlanningSources, type PlanningSnapshot } from './sources';

const status = z.enum([
  'draft',
  'generated',
  'reviewed',
  'published',
  'cancelled',
]);
export async function planningConfiguration(ctx: HrContext) {
  await reader(ctx);
  const c = await calendarConfig(ctx);
  return {
    companyId: ctx.companyId,
    userId: ctx.userId,
    personId: ctx.personId ?? null,
    timezone: c.definition.timezone,
    canManage: canManage(ctx),
    canReadTeam: canManage(ctx) || ctx.role === 'foreman',
    measurementBasis: 'local_clock_minutes' as const,
    limits,
  };
}
export function runSummary(
  r: RunRow,
  sourceCurrent: boolean | null = null
): PlanningRunSummary {
  const demands = JSON.parse(r.inputJson) as Array<{ headcount: number }>,
    ready = r.outcome === 'feasible' && !!r.planId && sourceCurrent === true;
  return {
    id: r.id,
    name: r.name,
    startOn: r.startOn,
    endOn: r.endOn,
    status: r.status as PlanningRunSummary['status'],
    outcome: r.outcome as PlanningRunSummary['outcome'],
    version: r.version,
    inputRevision: r.inputRevision,
    peopleCount: (JSON.parse(r.selectionJson) as unknown[]).length,
    demandCount: demands.length,
    slotCount: demands.reduce((n, d) => n + d.headcount, 0),
    selectionHash: r.selectionHash,
    capturedAt: r.capturedAt,
    createdAt: r.createdAt,
    generatedAt: r.generatedAt,
    reviewedAt: r.reviewedAt,
    publishedAt: r.publishedAt,
    planId: r.planId,
    sourceCurrent,
    canEdit:
      sourceCurrent !== null &&
      r.status !== 'published' &&
      r.status !== 'cancelled',
    canGenerate:
      sourceCurrent !== null &&
      r.status !== 'published' &&
      r.status !== 'cancelled',
    canReview: ready && r.status === 'generated',
    canPublish: ready && r.status === 'reviewed',
    canCancel:
      sourceCurrent !== null &&
      r.status !== 'published' &&
      r.status !== 'cancelled',
  };
}
export async function sourceIsCurrent(
  ctx: HrContext,
  r: RunRow
): Promise<boolean> {
  if (!r.sourceFingerprint) return false;
  try {
    const current = await runSources(ctx, r);
    if (r.status === 'published')
      return (
        plannedSemantic(current.snapshot.kernel) ===
        plannedSemantic(
          proposedKernel(JSON.parse(r.sourceJson), JSON.parse(r.resultJson))
        )
      );
    return current.fingerprint === r.sourceFingerprint;
  } catch (e) {
    if (e instanceof HrError && [400, 404, 409].includes(e.status))
      return false;
    throw e;
  }
}
export async function runDetail(
  ctx: HrContext,
  rawId: unknown
): Promise<PlanningRun> {
  const r = await loadRun(ctx, rawId),
    profile = await runProfile(ctx, r.profileId),
    sourceCurrent = r.status === 'draft' ? true : await sourceIsCurrent(ctx, r),
    result =
      r.resultJson === 'null'
        ? null
        : (JSON.parse(r.resultJson) as StoredPlanningResult),
    snapshot =
      r.sourceJson === 'null'
        ? null
        : (JSON.parse(r.sourceJson) as PlanningSnapshot);
  const ids = JSON.parse(r.selectionJson) as string[],
    [people]: [Array<{ id: string; personName: string; personCode: string }>] =
      await readBatch([
        db()
          .select({
            id: hrPerson.id,
            personName: hrPerson.fullName,
            personCode: hrPerson.personnelCode,
          })
          .from(hrPerson)
          .where(
            and(
              eq(hrPerson.companyId, ctx.companyId),
              sql`${hrPerson.id} in(select value from json_each(${JSON.stringify(ids)}))`
            )
          )
          .orderBy(hrPerson.id),
      ]);
  const demands = JSON.parse(r.inputJson),
    labels: NonNullable<PlanningRun['demandLabels']> = {};
  // Labels are never proofs and never affect the reviewed manifest.
  const siteIds = [...new Set(demands.map((d: any) => d.siteId))],
    shiftIds = [...new Set(demands.map((d: any) => d.shiftId))],
    skillIds = [...new Set(demands.flatMap((d: any) => d.requiredSkillIds))];
  const [sites, shifts, skillRows]: [
    Array<{ id: string; name: string }>,
    Array<{ id: string; revision: number; definitionJson: string }>,
    Array<{ id: string; name: string }>,
  ] = await readBatch([
    db()
      .select({ id: hrSite.id, name: hrSite.name })
      .from(hrSite)
      .where(
        and(
          eq(hrSite.companyId, ctx.companyId),
          sql`${hrSite.id} in(select value from json_each(${JSON.stringify(siteIds)}))`
        )
      ),
    db()
      .select({
        id: hrScheduleShift.id,
        revision: hrScheduleShift.revision,
        definitionJson: hrScheduleShift.definitionJson,
      })
      .from(hrScheduleShift)
      .where(
        and(
          eq(hrScheduleShift.companyId, ctx.companyId),
          sql`${hrScheduleShift.id} in(select value from json_each(${JSON.stringify(shiftIds)}))`
        )
      ),
    db()
      .select({ id: skills.id, name: skills.name })
      .from(skills)
      .where(
        and(
          eq(skills.companyId, ctx.companyId),
          sql`${skills.id} in(select value from json_each(${JSON.stringify(skillIds)}))`
        )
      ),
  ]);
  for (const d of demands) {
    const shift = shifts.find((s) => s.id === d.shiftId);
    labels[d.id] = {
      siteName: sites.find((s) => s.id === d.siteId)?.name ?? '',
      shiftName: shift
        ? definition.parse(JSON.parse(shift.definitionJson)).name
        : '',
      shiftRevision: shift?.revision ?? 0,
      skillNames: d.requiredSkillIds.map(
        (i: string) => skillRows.find((s) => s.id === i)?.name ?? ''
      ),
    };
  }
  await manager(ctx);
  return {
    ...runSummary(r, sourceCurrent),
    profile: {
      id: profile.id,
      key: profile.key,
      name: profile.name,
      revision: profile.revision,
      version: profile.version,
      status: 'published',
      definition: JSON.parse(profile.definitionJson),
      latestPublishedId: null,
      publishedAt: profile.publishedAt,
      canEdit: true,
      canPublish: false,
    },
    people,
    demands,
    demandLabels: labels,
    reason: r.reason,
    reviewReason: r.reviewReason,
    sourceFingerprint: r.sourceFingerprint,
    manifestHash: r.manifestHash,
    solverVersion: result?.kernel.version ?? null,
    searchNodes: result?.kernel.search.nodes ?? 0,
    domainChecks: result?.kernel.search.checks ?? 0,
    issues: result?.issues ?? [],
    counts: {
      fixed: result?.choices.filter((c) => c.kind === 'fixed').length ?? 0,
      proposed:
        result?.choices.filter((c) => c.kind === 'proposed').length ?? 0,
      unfilled: result
        ? Math.max(
            0,
            demands.reduce((n: number, d: any) => n + d.headcount, 0) -
              result.choices.length
          )
        : demands.reduce((n: number, d: any) => n + d.headcount, 0),
    },
  };
}
async function paged<T>(
  table: any,
  where: SQL,
  selection: any,
  query: Record<string, unknown>,
  order: any
): Promise<{ items: T[]; total: number; page: number; pageSize: number }> {
  const p = paging.parse(query),
    [count, rows]: [Array<{ total: number }>, T[]] = await readBatch([
      db()
        .select({ total: sql<number>`count(*)` })
        .from(table)
        .where(where),
      db()
        .select(selection)
        .from(table)
        .where(where)
        .orderBy(order)
        .limit(p.pageSize)
        .offset((p.page - 1) * p.pageSize),
    ]);
  return { ...p, items: rows, total: Number(count[0]?.total ?? 0) };
}
export async function planningAuxiliaryRead(
  ctx: HrContext,
  view: string,
  query: Record<string, unknown>
) {
  await manager(ctx);
  const term = search.parse(query.search);
  if (view === 'runs') {
    const p = await paged<RunRow>(
      runs,
      and(
        eq(runs.companyId, ctx.companyId),
        query.status ? eq(runs.status, status.parse(query.status)) : undefined
      )!,
      undefined,
      query,
      desc(runs.createdAt)
    );
    await manager(ctx);
    return { ...p, items: p.items.map((r) => runSummary(r)) };
  }
  if (view === 'candidates') {
    checkRange(date.parse(query.startOn), date.parse(query.endOn));
    const p = await paged(
      hrPerson,
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.status, 'active'),
        term
          ? sql`instr(lower(${hrPerson.fullName}||' '||coalesce(${hrPerson.personnelCode},'')),lower(${term}))>0`
          : undefined
      )!,
      {
        id: hrPerson.id,
        personName: hrPerson.fullName,
        personCode: hrPerson.personnelCode,
      },
      query,
      hrPerson.id
    );
    await manager(ctx);
    return p;
  }
  if (view === 'sites') {
    const p = await paged(
      hrSite,
      and(
        eq(hrSite.companyId, ctx.companyId),
        eq(hrSite.status, 'active'),
        term ? sql`instr(lower(${hrSite.name}),lower(${term}))>0` : undefined
      )!,
      { id: hrSite.id, name: hrSite.name },
      query,
      hrSite.id
    );
    await manager(ctx);
    return p;
  }
  if (view === 'shifts') {
    const start = date.parse(query.startOn),
      end = date.parse(query.endOn);
    checkRange(start, end);
    const p = await paged<typeof hrScheduleShift.$inferSelect>(
      hrScheduleShift,
      and(
        eq(hrScheduleShift.companyId, ctx.companyId),
        eq(hrScheduleShift.status, 'published'),
        sql`json_extract(${hrScheduleShift.definitionJson},'$.enabled')=1 and json_extract(${hrScheduleShift.definitionJson},'$.validFrom')<=${end} and (json_extract(${hrScheduleShift.definitionJson},'$.validUntil') is null or json_extract(${hrScheduleShift.definitionJson},'$.validUntil')>=${start})`,
        term
          ? sql`instr(lower(${hrScheduleShift.code}||' '||json_extract(${hrScheduleShift.definitionJson},'$.name')),lower(${term}))>0`
          : undefined
      )!,
      undefined,
      query,
      desc(hrScheduleShift.createdAt)
    );
    await manager(ctx);
    return {
      ...p,
      items: p.items.map((s) => {
        const d = definition.parse(JSON.parse(s.definitionJson));
        return {
          id: s.id,
          code: s.code,
          name: d.name,
          revision: s.revision,
          validFrom: d.validFrom,
          validUntil: d.validUntil,
        };
      }),
    };
  }
  if (view === 'choices') {
    const r = await loadRun(ctx, query.id),
      p = paging.parse(query),
      all =
        r.resultJson === 'null'
          ? []
          : (JSON.parse(r.resultJson) as StoredPlanningResult).choices;
    await manager(ctx);
    return {
      ...p,
      total: all.length,
      items: all.slice((p.page - 1) * p.pageSize, p.page * p.pageSize),
    };
  }
  if (view === 'run') return runDetail(ctx, query.id);
  if (view === 'receipt') return receipt(ctx, query.requestKey);
  throw new HrError('Unknown planning read view.');
}
export async function currentForecast(
  ctx: HrContext,
  query: Record<string, unknown>
): Promise<PlanningForecast> {
  await reader(ctx);
  const personId = id.parse(query.personId ?? ctx.personId ?? ''),
    start = date.parse(query.startOn),
    end = date.parse(query.endOn);
  checkRange(start, end);
  let profile: ProfileRow | null = null;
  if (query.profileId) {
    await manager(ctx);
    profile = await runProfile(ctx, id.parse(query.profileId));
  }
  const source = await preparePlanningSources(ctx, {
    personIds: [personId],
    startOn: start,
    endOn: end,
    demands: [],
    profile,
  });
  return forecastProjection(ctx, source.snapshot, personId, {
    snapshot: false,
    sourceCurrent: true,
  });
}
export async function runForecast(
  ctx: HrContext,
  query: Record<string, unknown>
) {
  const r = await loadRun(ctx, query.id),
    personId = id.parse(query.personId),
    snapshot = JSON.parse(r.sourceJson) as PlanningSnapshot | null,
    result = JSON.parse(r.resultJson) as StoredPlanningResult | null;
  if (!snapshot || !result || !snapshot.people.some((p) => p.id === personId))
    throw new HrError('Planning forecast not found.', 404);
  return forecastProjection(ctx, snapshot, personId, {
    result,
    snapshot: true,
    sourceCurrent: await sourceIsCurrent(ctx, r),
  });
}
/** SQL authorization is applied before count/offset, including saved overnight sites. */
function publishedScope(ctx: HrContext, personId: string) {
  if (
    canManage(ctx) ||
    (ctx.personId === personId && ctx.permissions.includes('self.read'))
  )
    return sql`1`;
  const dateCond = planningScopeCondition(ctx, sql`${personId}`, sql`pd.d`),
    duty = (alias: string) =>
      planningScopeCondition(
        ctx,
        sql`${personId}`,
        sql`date(json_extract(${sql.raw(alias + '.value')},'$.businessDate'),case when bit.n=0 then '+0 day' else '+1 day' end)`,
        sql`json_extract(${sql.raw(alias + '.value')},'$.siteId')`
      );
  return sql`not exists(with recursive pd(d) as(select ${runs.startOn} union all select date(d,'+1 day') from pd where d<${runs.endOn}) select 1 from pd where not (${dateCond})) and not exists(select 1 from json_each(json_extract(${runs.sourceJson},'$.kernel.fixedDuties')) f join (select 0 n union all select 1) bit on bit.n=0 or json_extract(f.value,'$.rule.endMinute')>1440 where json_extract(f.value,'$.personId')=${personId} and json_extract(f.value,'$.businessDate')<=${runs.endOn} and date(json_extract(f.value,'$.businessDate'),case when json_extract(f.value,'$.rule.endMinute')>1440 then '+1 day' else '+0 day' end)>=${runs.startOn} and not (${duty('f')})) and not exists(select 1 from json_each(json_extract(${runs.resultJson},'$.choices')) c join (select 0 n union all select 1) bit on bit.n=0 or json_extract(c.value,'$.effectiveRule.endMinute')>1440 where json_extract(c.value,'$.personId')=${personId} and not (${duty('c')}))`;
}
export async function publishedRead(
  ctx: HrContext,
  view: string,
  query: Record<string, unknown>
) {
  await reader(ctx);
  const personId = id.parse(query.personId ?? ctx.personId ?? ''),
    where = and(
      eq(runs.companyId, ctx.companyId),
      eq(runs.status, 'published'),
      sql`exists(select 1 from json_each(${runs.selectionJson}) p where p.value=${personId})`,
      publishedScope(ctx, personId)
    )!;
  if (view === 'publishedRun') {
    const [r]: RunRow[] = await db()
      .select()
      .from(runs)
      .where(and(where, eq(runs.id, id.parse(query.id))));
    if (!r) throw new HrError('Planning run not found.', 404);
    return publishedProjection(ctx, r, personId);
  }
  const start = date.parse(query.startOn),
    end = date.parse(query.endOn);
  checkRange(start, end);
  const page = await paged<
    Pick<
      RunRow,
      'id' | 'name' | 'startOn' | 'endOn' | 'publishedAt' | 'planId'
    > & { personName: string }
  >(
    runs,
    and(where, sql`${runs.startOn}<=${end} and ${runs.endOn}>=${start}`)!,
    {
      id: runs.id,
      name: runs.name,
      startOn: runs.startOn,
      endOn: runs.endOn,
      publishedAt: runs.publishedAt,
      planId: runs.planId,
      personName: sql<string>`coalesce((select json_extract(p.value,'$.fullName') from json_each(json_extract(${runs.sourceJson},'$.people')) p where json_extract(p.value,'$.id')=${personId}),'')`,
    },
    query,
    desc(runs.publishedAt)
  );
  const rows = page.items.map((r) => ({
    id: r.id,
    name: r.name,
    personId,
    personName: r.personName,
    startOn: r.startOn,
    endOn: r.endOn,
    publishedAt: r.publishedAt!,
    planId: r.planId!,
    canOpenPlan: canManage(ctx),
  }));
  await reader(ctx);
  return { ...page, items: rows };
}
async function publishedProjection(
  ctx: HrContext,
  r: RunRow,
  personId: string
): Promise<PlanningPublishedRun> {
  const snapshot = JSON.parse(r.sourceJson) as PlanningSnapshot,
    result = JSON.parse(r.resultJson) as StoredPlanningResult,
    kernel = proposedKernel(snapshot, result),
    scopes = scopeSet(kernel, personId, r.startOn, r.endOn);
  await requirePlanningScopes(ctx, personId, scopes);
  const choiceRows = result.choices.filter((c) => c.personId === personId),
    ids = choiceRows.flatMap((c) => (c.planItemId ? [c.planItemId] : [])),
    states: Array<{ id: string; lifecycle: string; version: number }> =
      ids.length
        ? await db()
            .select({
              id: items.id,
              lifecycle: items.lifecycle,
              version: items.version,
            })
            .from(items)
            .where(
              and(
                eq(items.companyId, ctx.companyId),
                sql`${items.id} in(select value from json_each(${JSON.stringify(ids)}))`
              )
            )
        : [];
  const currentSource = await preparePlanningSources(ctx, {
    personIds: [personId],
    startOn: r.startOn,
    endOn: r.endOn,
    demands: [],
    profile: await runProfile(ctx, r.profileId),
  });
  const choices = choiceRows.map((c) => {
    const state = states.find((s) => s.id === c.planItemId);
    const cell = currentSource.roster.cells.get(
        cellKey(personId, c.businessDate)
      ),
      selected = cell ? resolveCell(cell).selected : null;
    return {
      ...c,
      currentLifecycle: (state?.lifecycle ??
        c.currentLifecycle) as PlanningChoice['currentLifecycle'],
      currentlySelected:
        !!selected && selected.id === (c.planItemId ?? c.source?.id),
      canOpenRecord: !!state || !!c.source,
    };
  });
  const forecast = await forecastProjection(ctx, snapshot, personId, {
      result,
      snapshot: true,
      sourceCurrent:
        currentSource.snapshot.timezone === snapshot.timezone &&
        plannedSemantic(currentSource.snapshot.kernel, personId) ===
          plannedSemantic(kernel, personId),
    }),
    profile = snapshot.profile;
  await requirePlanningScopes(ctx, personId, scopes);
  return {
    id: r.id,
    name: r.name,
    personId,
    personName: snapshot.people.find((p) => p.id === personId)?.fullName ?? '',
    startOn: r.startOn,
    endOn: r.endOn,
    publishedAt: r.publishedAt!,
    planId: r.planId!,
    choices,
    forecast,
    canOpenPlan: canManage(ctx),
    ...(profile
      ? {
          profileReference: {
            id: profile.id,
            name: profile.name,
            revision: profile.revision,
            definition: (({ applicabilityNote, ...v }) => v)(
              profile.definition
            ),
          },
        }
      : {}),
  };
}
