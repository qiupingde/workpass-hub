import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrAssignment, hrPerson, hrSite } from '@/config/db/hr-core-schema';
import type { RosterCandidate, RosterSourceKind } from '@/config/hr/roster';
import type { HrContext } from '@/config/hr/types';
import { readTeamTranslations } from '@/lib/hr-team-translations';

import { HrError } from '../core';
import { addDay, dates, guard, members, teams } from './shared';

export interface EligibilityPerson {
  id: string;
  name: string;
  personCode: string;
  version: number;
  status: string;
}
export interface EligibilityWindow {
  id: string;
  personId: string;
  startOn: string;
  endOn: string | null;
  version: number;
}
export interface Eligibility {
  kind: RosterSourceKind;
  sourceId: string | null;
  label: string;
  labelTranslations: Record<string, string>;
  sourceVersion: number | null;
  active: boolean;
  people: EligibilityPerson[];
  windows: EligibilityWindow[];
}
export async function eligibility(
  ctx: HrContext,
  kind: RosterSourceKind,
  sourceId: string | null,
  start: string,
  end: string,
  selected?: string[],
  search = '',
  options: {
    page?: { limit: number; offset: number };
    excludedIds?: string[];
  } = {}
): Promise<Eligibility & { total: number }> {
  if ((kind === 'team' || kind === 'site') !== !!sourceId)
    throw new HrError('Select a source matching the roster source kind.');
  let label = '',
    labelTranslations: Record<string, string> = {},
    sourceVersion: number | null = null,
    active = true;
  if (kind === 'team' || kind === 'site') {
    const table = kind === 'team' ? teams : hrSite;
    const [source]: Array<{
      name: string;
      version: number;
      status: string;
      nameTranslationsJson: string | null;
    }> = await db()
      .select({
        name: table.name,
        nameTranslationsJson:
          kind === 'team'
            ? teams.nameTranslationsJson
            : sql<string | null>`null`,
        version: table.version,
        status: table.status,
      })
      .from(table)
      .where(and(eq(table.companyId, ctx.companyId), eq(table.id, sourceId!)));
    if (!source)
      throw new HrError(
        kind === 'team' ? 'Roster team not found.' : 'Worksite not found.',
        404
      );
    label = source.name;
    labelTranslations = readTeamTranslations(source.nameTranslationsJson);
    sourceVersion = source.version;
    active = source.status === 'active';
  }
  // Filter eligible people before LIMIT. Explicit captures still read inactive rows so
  // the caller can reject a changed fixed selection instead of silently dropping it.
  const table = kind === 'team' ? members : hrAssignment;
  const period =
    kind === 'team' || kind === 'site'
      ? sql`exists(select 1 from ${table} eligibility_window where eligibility_window.company_id=${ctx.companyId} and eligibility_window.person_id=hr_person.id and ${kind === 'team' ? sql`eligibility_window.team_id=${sourceId} and eligibility_window.status='active'` : sql`eligibility_window.site_id=${sourceId}`} and eligibility_window.start_on<=${end} and (eligibility_window.end_on is null or eligibility_window.end_on>=${start}))`
      : sql`1`;
  const where = and(
    eq(hrPerson.companyId, ctx.companyId),
    selected
      ? sql`${hrPerson.id} in (select value from json_each(${JSON.stringify(selected)}))`
      : sql`${hrPerson.status}='active' and ${active ? 1 : 0}=1 and (${period})`,
    search
      ? sql`instr(lower(${hrPerson.fullName}||' '||coalesce(${hrPerson.personnelCode},'')),lower(${search}))>0`
      : undefined,
    options.excludedIds?.length
      ? sql`${hrPerson.id} not in(select value from json_each(${JSON.stringify(options.excludedIds)}))`
      : undefined
  )!;
  const people: EligibilityPerson[] = await db()
    .select({
      id: hrPerson.id,
      name: hrPerson.fullName,
      personCode: hrPerson.personnelCode,
      version: hrPerson.version,
      status: hrPerson.status,
    })
    .from(hrPerson)
    .where(where)
    .orderBy(hrPerson.id)
    .limit(
      options.page?.limit ?? (selected ? Math.max(1, selected.length) : 1001)
    )
    .offset(options.page?.offset ?? 0);
  const total = options.page
    ? Number(
        (
          await db()
            .select({ n: sql<number>`count(*)` })
            .from(hrPerson)
            .where(where)
        )[0]!.n
      )
    : people.length;
  const windows: EligibilityWindow[] =
    people.length && (kind === 'team' || kind === 'site')
      ? await db()
          .select({
            id: table.id,
            personId: table.personId,
            startOn: table.startOn,
            endOn: table.endOn,
            version: table.version,
          })
          .from(table)
          .where(
            and(
              eq(table.companyId, ctx.companyId),
              kind === 'team'
                ? and(
                    eq(members.teamId, sourceId!),
                    eq(members.status, 'active')
                  )
                : eq(hrAssignment.siteId, sourceId!),
              sql`${table.personId} in(select value from json_each(${JSON.stringify(people.map((p) => p.id))}))`,
              sql`${table.startOn}<=${end} and (${table.endOn} is null or ${table.endOn}>=${start})`
            )
          )
      : [];
  return {
    kind,
    sourceId,
    label,
    labelTranslations,
    sourceVersion,
    active,
    people,
    windows,
    total,
  };
}
export function personEligible(e: Eligibility, personId: string, date: string) {
  return (
    e.active &&
    e.people.some((p) => p.id === personId && p.status === 'active') &&
    (!(e.kind === 'team' || e.kind === 'site') ||
      e.windows.some(
        (w) =>
          w.personId === personId &&
          w.startOn <= date &&
          (!w.endOn || w.endOn >= date)
      ))
  );
}
export function candidateDtos(
  e: Eligibility,
  start: string,
  end: string
): RosterCandidate[] {
  return e.people.flatMap((p) => {
    const ds = dates(start, end).filter((d) => personEligible(e, p.id, d));
    if (!ds.length) return [];
    const windows: Array<{ startOn: string; endOn: string }> = [];
    for (const d of ds) {
      const last = windows.at(-1);
      if (last && addDay(last.endOn) === d) last.endOn = d;
      else windows.push({ startOn: d, endOn: d });
    }
    return [
      {
        id: p.id,
        name: p.name,
        personCode: p.personCode,
        eligibleWindows: windows,
        eligibleDays: ds.length,
      },
    ];
  });
}
export function eligibleCondition(
  ctx: HrContext,
  kind: RosterSourceKind,
  sourceId: string | null,
  person: SQL,
  date: SQL
): SQL {
  return sql`exists(select 1 from ${hrPerson} where ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.id}=${person} and ${hrPerson.status}='active') and ${kind === 'team' ? sql`exists(select 1 from ${teams} where ${teams.companyId}=${ctx.companyId} and ${teams.id}=${sourceId} and ${teams.status}='active') and exists(select 1 from ${members} where ${members.companyId}=${ctx.companyId} and ${members.teamId}=${sourceId} and ${members.personId}=${person} and ${members.status}='active' and ${members.startOn}<=${date} and (${members.endOn} is null or ${members.endOn}>=${date}))` : kind === 'site' ? sql`exists(select 1 from ${hrSite} where ${hrSite.companyId}=${ctx.companyId} and ${hrSite.id}=${sourceId} and ${hrSite.status}='active') and exists(select 1 from ${hrAssignment} where ${hrAssignment.companyId}=${ctx.companyId} and ${hrAssignment.siteId}=${sourceId} and ${hrAssignment.personId}=${person} and ${hrAssignment.startOn}<=${date} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn}>=${date}))` : sql`1`}`;
}
export function eligibilityStamp(
  e: Eligibility,
  personId: string,
  date: string
) {
  return {
    p: personId,
    d: date,
    pv: e.people.find((p) => p.id === personId)?.version ?? null,
    sourceVersion: e.sourceVersion,
    windows: e.windows
      .filter(
        (w) =>
          w.personId === personId &&
          w.startOn <= date &&
          (!w.endOn || w.endOn >= date)
      )
      .map((w) => ({ id: w.id, version: w.version }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}
export function eligibilityGuards(
  ctx: HrContext,
  e: Eligibility,
  affected: Array<{ personId: string; businessDate: string }>
) {
  const steps = [];
  if (e.sourceId && e.sourceVersion) {
    const t = e.kind === 'team' ? teams : hrSite;
    steps.push(
      guard(
        ctx,
        sql`exists(select 1 from ${t} where ${t.companyId}=${ctx.companyId} and ${t.id}=${e.sourceId} and ${t.version}=${e.sourceVersion})`
      )
    );
  }
  for (let n = 0; n < affected.length; n += 100) {
    const payload = JSON.stringify(
      affected
        .slice(n, n + 100)
        .map((c) => eligibilityStamp(e, c.personId, c.businessDate))
    );
    steps.push(
      guard(
        ctx,
        sql`not exists(select 1 from json_each(${payload}) c where not (${eligibleCondition(ctx, e.kind, e.sourceId, sql`json_extract(c.value,'$.p')`, sql`json_extract(c.value,'$.d')`)}) or not exists(select 1 from ${hrPerson} where ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.id}=json_extract(c.value,'$.p') and ${hrPerson.version}=json_extract(c.value,'$.pv')) ${e.kind === 'team' || e.kind === 'site' ? sql`or exists(select 1 from json_each(json_extract(c.value,'$.windows')) w where not exists(select 1 from ${e.kind === 'team' ? members : hrAssignment} source where source.company_id=${ctx.companyId} and source.id=json_extract(w.value,'$.id') and source.version=json_extract(w.value,'$.version')))` : sql``})`
      )
    );
  }
  return steps;
}
