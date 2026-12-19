import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import {
  hrAssignment,
  hrCompany,
  hrPerson,
  hrSite,
} from '@/config/db/hr-core-schema';
import {
  hrLeaveCalendar,
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { hrScheduleShift } from '@/config/db/hr-scheduling-schema';
import type {
  PlanningDemand,
  PlanningProfileDefinition,
} from '@/config/hr/roster-planning';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { inconsistentManagedSegments } from '../leave-attendance';
import { readBatch } from '../read-batch';
import {
  dayRule,
  loadRoster,
  resolveCell,
  sourceGuards,
  type RosterData,
  type Shift,
} from '../roster/data';
import { definition } from '../scheduling/shared';
import type { PlanningFixedDuty, PlanningKernelInput } from './kernel-contract';
import { requiredPlanningContext } from './kernel-shared';
import {
  dates,
  guard,
  hash,
  profiles,
  qualifications,
  skills,
  type ProfileRow,
  type QualificationRow,
} from './shared';

type Person = Pick<
  typeof hrPerson.$inferSelect,
  'id' | 'version' | 'fullName' | 'personnelCode' | 'status'
>;
type Site = Pick<
  typeof hrSite.$inferSelect,
  'id' | 'name' | 'status' | 'version'
>;
type Assignment = Pick<
  typeof hrAssignment.$inferSelect,
  'id' | 'version' | 'personId' | 'siteId' | 'startOn' | 'endOn'
>;
type Skill = Pick<
  typeof skills.$inferSelect,
  'id' | 'version' | 'name' | 'status'
>;
type Leave = Pick<
  typeof hrLeaveRequest.$inferSelect,
  'id' | 'version' | 'personId' | 'startOn' | 'endOn'
> & { managed: boolean; invalid: boolean };
type Segment = typeof hrLeaveSegment.$inferSelect;
export interface PlanningSnapshot {
  fixedReferences: Record<
    string,
    { recordType: 'assignment' | 'plan_item'; id: string; version: number }
  >;
  kernel: PlanningKernelInput;
  timezone: string;
  people: Person[];
  sites: Site[];
  skills: Skill[];
  shifts: Array<{
    id: string;
    name: string;
    revision: number;
    definitionJson: string;
  }>;
  profile: {
    id: string;
    key: string;
    name: string;
    revision: number;
    definition: PlanningProfileDefinition;
  } | null;
}
export interface PreparedPlanningSources {
  snapshot: PlanningSnapshot;
  fingerprint: string;
  roster: RosterData;
  guards: () => AtomicStep[];
}
/** Exact set and versions, including phantoms inserted since the initial read. */
function setGuard(
  ctx: HrContext,
  table: any,
  where: SQL,
  rows: Array<{ id: string; version: number }>
) {
  const captured = JSON.stringify(rows.map((r) => ({ i: r.id, v: r.version })));
  return guard(
    ctx,
    sql`(select count(*) from ${table} where ${where})=${rows.length} and not exists(select 1 from ${table} where ${where} and not exists(select 1 from json_each(${captured}) v where json_extract(v.value,'$.i')=${table.id} and json_extract(v.value,'$.v')=${table.version}))`
  );
}
export async function preparePlanningSources(
  ctx: HrContext,
  input: {
    personIds: string[];
    startOn: string;
    endOn: string;
    demands: PlanningDemand[];
    profile: ProfileRow | null;
  }
): Promise<PreparedPlanningSources> {
  const profile = input.profile
    ? (JSON.parse(input.profile.definitionJson) as PlanningProfileDefinition)
    : {
        minRestMinutes: 0,
        maxConsecutiveDays: null,
        maxNetMinutesPerDay: null,
        maxNetMinutesPerWeek: null,
        maxNetMinutesPerMonth: null,
        weekStartsOn: 0,
        applicabilityNote: '',
      };
  const { applicabilityNote: _note, ...constraints } = profile;
  const context = requiredPlanningContext(
      input.startOn,
      input.endOn,
      constraints
    ),
    peopleJson = JSON.stringify(input.personIds),
    inPeople = (column: unknown) =>
      sql`${column} in(select value from json_each(${peopleJson}))`,
    pWhere = and(eq(hrPerson.companyId, ctx.companyId), inPeople(hrPerson.id))!,
    aWhere = and(
      eq(hrAssignment.companyId, ctx.companyId),
      inPeople(hrAssignment.personId),
      sql`${hrAssignment.startOn}<=${context.endOn} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn}>=${context.startOn})`
    )!,
    qWhere = and(
      eq(qualifications.companyId, ctx.companyId),
      inPeople(qualifications.personId),
      sql`${qualifications.startOn}<=${context.endOn} and (${qualifications.endOn} is null or ${qualifications.endOn}>=${context.startOn})`
    )!,
    lWhere = and(
      eq(hrLeaveRequest.companyId, ctx.companyId),
      inPeople(hrLeaveRequest.personId),
      eq(hrLeaveRequest.status, 'approved'),
      sql`((${hrLeaveRequest.startOn}<=${context.endOn} and ${hrLeaveRequest.endOn}>=${context.startOn}) or exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id=${hrLeaveRequest.id} and s.date between ${context.startOn} and ${context.endOn}))`
    )!,
    siteWhere = and(
      eq(hrSite.companyId, ctx.companyId),
      sql`${hrSite.id} in(select value from json_each(${JSON.stringify([...new Set(input.demands.map((d) => d.siteId))])})) or ${hrSite.companyId}=${ctx.companyId} and ${hrSite.id} in(select ${hrAssignment.siteId} from ${hrAssignment} where ${aWhere})`
    )!,
    skillWhere = and(
      eq(skills.companyId, ctx.companyId),
      sql`(${skills.id} in(select value from json_each(${JSON.stringify([...new Set(input.demands.flatMap((d) => d.requiredSkillIds))])})) or ${skills.id} in(select ${qualifications.skillId} from ${qualifications} where ${qWhere}))`
    )!,
    shiftWhere = and(
      eq(hrScheduleShift.companyId, ctx.companyId),
      sql`${hrScheduleShift.id} in(select value from json_each(${JSON.stringify([...new Set(input.demands.map((d) => d.shiftId))])}))`
    )!,
    segWhere = and(
      eq(hrLeaveSegment.companyId, ctx.companyId),
      sql`${hrLeaveSegment.requestId} in(select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${lWhere})`
    )!;
  const [
    people,
    assignments,
    qualificationRows,
    siteRows,
    skillRows,
    shiftRows,
    leaves,
    segments,
    company,
  ]: [
    Person[],
    Assignment[],
    QualificationRow[],
    Site[],
    Skill[],
    Shift[],
    Leave[],
    Segment[],
    Array<{ timezone: string }>,
  ] = await readBatch([
    db()
      .select({
        id: hrPerson.id,
        version: hrPerson.version,
        fullName: hrPerson.fullName,
        personnelCode: hrPerson.personnelCode,
        status: hrPerson.status,
      })
      .from(hrPerson)
      .where(pWhere)
      .orderBy(hrPerson.id),
    db()
      .select({
        id: hrAssignment.id,
        version: hrAssignment.version,
        personId: hrAssignment.personId,
        siteId: hrAssignment.siteId,
        startOn: hrAssignment.startOn,
        endOn: hrAssignment.endOn,
      })
      .from(hrAssignment)
      .where(aWhere)
      .orderBy(hrAssignment.id),
    db().select().from(qualifications).where(qWhere).orderBy(qualifications.id),
    db()
      .select({
        id: hrSite.id,
        name: hrSite.name,
        version: hrSite.version,
        status: hrSite.status,
      })
      .from(hrSite)
      .where(siteWhere)
      .orderBy(hrSite.id),
    db()
      .select({
        id: skills.id,
        name: skills.name,
        status: skills.status,
        version: skills.version,
      })
      .from(skills)
      .where(skillWhere)
      .orderBy(skills.id),
    db()
      .select()
      .from(hrScheduleShift)
      .where(shiftWhere)
      .orderBy(hrScheduleShift.id),
    db()
      .select({
        id: hrLeaveRequest.id,
        version: hrLeaveRequest.version,
        personId: hrLeaveRequest.personId,
        startOn: hrLeaveRequest.startOn,
        endOn: hrLeaveRequest.endOn,
        // Select projections can strip interpolated column qualifiers. Keep the
        // outer request ID explicit so inner rows cannot bind to their own id.
        managed: sql<boolean>`exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${sql.raw('"hr_leave_request"."id"')})`,
        invalid: sql<boolean>`(${inconsistentManagedSegments(ctx.companyId, sql.raw('"hr_leave_request"."id"'))} or (not exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${sql.raw('"hr_leave_request"."id"')}) and exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id=${sql.raw('"hr_leave_request"."id"')})))`,
      })
      .from(hrLeaveRequest)
      .where(lWhere)
      .orderBy(hrLeaveRequest.id),
    db()
      .select()
      .from(hrLeaveSegment)
      .where(segWhere)
      .orderBy(hrLeaveSegment.id),
    db()
      .select({
        timezone: sql<string>`coalesce(json_extract((select ${hrLeaveCalendar.definitionJson} from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId}),'$.timezone'),${hrCompany.timezone})`,
      })
      .from(hrCompany)
      .where(eq(hrCompany.id, ctx.companyId)),
  ]);
  if (people.length !== input.personIds.length || !company[0])
    throw new HrError('Record not found in this company', 404);
  const roster = await loadRoster(
      ctx,
      input.personIds,
      context.startOn,
      context.endOn
    ),
    fixedDuties: PlanningFixedDuty[] = [],
    activeSites = new Set(
      siteRows.filter((s) => s.status === 'active').map((s) => s.id)
    ),
    activeSkills = new Set(
      skillRows.filter((s) => s.status === 'active').map((s) => s.id)
    ),
    kernel: PlanningKernelInput = {
      startOn: input.startOn,
      endOn: input.endOn,
      contextStartOn: context.startOn,
      contextEndOn: context.endOn,
      people: people.map((p) => ({
        id: p.id,
        active: p.status === 'active',
        sites: assignments
          .filter((a) => a.personId === p.id && activeSites.has(a.siteId))
          .map((a) => ({
            siteId: a.siteId,
            startOn: a.startOn,
            endOn: a.endOn,
          })),
        qualifications: qualificationRows
          .filter(
            (q) =>
              q.personId === p.id &&
              q.status === 'active' &&
              activeSkills.has(q.skillId)
          )
          .map((q) => ({
            skillId: q.skillId,
            startOn: q.startOn,
            endOn: q.endOn,
          })),
        unavailable: [],
        unknownDates: [],
      })),
      demands: [],
      fixedDuties,
      absences: [],
      constraints,
      budget: { maxNodes: 100000, maxChecks: 2000000 },
    };
  for (const cell of roster.cells.values()) {
    const p = kernel.people.find((p) => p.id === cell.personId)!,
      r = resolveCell(cell),
      c = r.selected;
    if (r.status === 'conflict') {
      p.unknownDates.push({
        date: cell.businessDate,
        codes: ['source_conflict'],
      });
      continue;
    }
    if (
      c?.rule &&
      c.rule.startMinute !== null &&
      c.rule.endMinute !== null &&
      c.rule.dayType === 'work'
    ) {
      fixedDuties.push({
        id: c.id + ':' + cell.businessDate,
        personId: cell.personId,
        businessDate: cell.businessDate,
        siteId: c.plannedSiteId ?? null,
        shiftId: c.shift!.id,
        rule: {
          startMinute: c.rule.startMinute,
          endMinute: c.rule.endMinute,
          breaks: c.rule.breaks,
        },
      });
    } else if (c || cell.control?.locked) {
      p.unavailable.push({
        date: cell.businessDate,
        codes: [cell.control?.locked ? 'day_locked' : 'existing_source'],
      });
    }
    if (
      c?.rule &&
      c.rule.dayType !== 'work' &&
      c.rule.startMinute !== null &&
      c.rule.endMinute !== null
    ) {
      // Preserve the outer occupancy even though this rest/non-work source has no planned work.
      fixedDuties.push({
        id: c.id + ':' + cell.businessDate,
        personId: cell.personId,
        businessDate: cell.businessDate,
        siteId: c.plannedSiteId ?? null,
        shiftId: c.shift!.id,
        rule: {
          startMinute: c.rule.startMinute,
          endMinute: c.rule.endMinute,
          breaks: [
            { startMinute: c.rule.startMinute, endMinute: c.rule.endMinute },
          ],
        },
      });
    }
  }
  for (const demand of input.demands) {
    const shift = shiftRows.find((s) => s.id === demand.shiftId),
      def = shift ? definition.parse(JSON.parse(shift.definitionJson)) : null,
      rule = shift ? dayRule(shift, demand.businessDate) : null;
    if (
      !shift ||
      shift.status !== 'published' ||
      !def?.enabled ||
      demand.businessDate < def.validFrom ||
      (def.validUntil && demand.businessDate > def.validUntil) ||
      !rule ||
      rule.dayType !== 'work' ||
      rule.startMinute === null ||
      rule.endMinute === null ||
      !activeSites.has(demand.siteId) ||
      demand.requiredSkillIds.some((i) => !activeSkills.has(i))
    )
      throw new HrError(
        'A planning demand has an unavailable site, skill or published working shift.',
        409
      );
    kernel.demands.push({
      ...demand,
      rule: {
        startMinute: rule.startMinute,
        endMinute: rule.endMinute,
        breaks: rule.breaks,
      },
    });
  }
  for (const leave of leaves) {
    const ls = segments.filter((s) => s.requestId === leave.id);
    const inContext = (date: string) =>
      date >= context.startOn && date <= context.endOn;
    if (leave.invalid) {
      const uncertain = [
        ...new Set([
          ...dates(leave.startOn, leave.endOn),
          ...ls.map((s) => s.date),
        ]),
      ].filter(inContext);
      kernel.people
        .find((p) => p.id === leave.personId)!
        .unknownDates.push(
          ...uncertain.map((date) => ({
            date,
            codes: ['leave_source_incomplete'],
          }))
        );
    } else if (leave.managed) {
      if (!ls.length)
        kernel.people
          .find((p) => p.id === leave.personId)!
          .unknownDates.push(
            ...dates(leave.startOn, leave.endOn)
              .filter(inContext)
              .map((date) => ({
                date,
                codes: ['leave_source_incomplete'],
              }))
          );
      for (const s of ls.filter((s) => inContext(s.date)))
        kernel.absences.push({
          id: leave.id,
          personId: leave.personId,
          date: s.date,
          startMinute: s.startMinute,
          endMinute: s.endMinute,
        });
    } else
      for (const d of dates(leave.startOn, leave.endOn).filter(inContext))
        kernel.absences.push({
          id: leave.id,
          personId: leave.personId,
          date: d,
          startMinute: 0,
          endMinute: 1440,
        });
  }
  const snapshot: PlanningSnapshot = {
    fixedReferences: Object.fromEntries(
      [...roster.cells.values()].flatMap((cell) => {
        const c = resolveCell(cell).selected;
        return c
          ? [
              [
                `${c.id}:${cell.businessDate}`,
                { recordType: c.recordType, id: c.id, version: c.version },
              ],
            ]
          : [];
      })
    ),
    kernel,
    timezone: company[0].timezone,
    people,
    sites: siteRows,
    skills: skillRows,
    shifts: shiftRows.map((s) => ({
      id: s.id,
      name: definition.parse(JSON.parse(s.definitionJson)).name,
      revision: s.revision,
      definitionJson: s.definitionJson,
    })),
    profile: input.profile
      ? {
          id: input.profile.id,
          key: input.profile.key,
          name: input.profile.name,
          revision: input.profile.revision,
          definition: profile,
        }
      : null,
  };
  const fingerprint = hash({
    kernel,
    timezone: snapshot.timezone,
    profile: input.profile
      ? {
          id: input.profile.id,
          revision: input.profile.revision,
          definition: constraints,
        }
      : null,
    qualificationVersions: qualificationRows.map((q) => ({
      id: q.id,
      version: q.version,
    })),
    leaves: leaves.map((l) => ({ id: l.id, version: l.version })),
    segments: segments.map((s) => ({
      id: s.id,
      requestId: s.requestId,
      date: s.date,
      startMinute: s.startMinute,
      endMinute: s.endMinute,
    })),
  });
  const leaveIntegrityJson = JSON.stringify(
    leaves.map((l) => ({
      id: l.id,
      managed: Number(l.managed),
      invalid: Number(l.invalid),
    }))
  );
  const segmentJson = JSON.stringify(
    segments.map((s) => ({
      i: s.id,
      r: s.requestId,
      d: s.date,
      s: s.startMinute,
      e: s.endMinute,
    }))
  );
  return {
    snapshot,
    fingerprint,
    roster,
    guards: () => [
      setGuard(ctx, hrPerson, pWhere, people),
      setGuard(ctx, hrAssignment, aWhere, assignments),
      setGuard(ctx, qualifications, qWhere, qualificationRows),
      setGuard(ctx, hrSite, siteWhere, siteRows),
      setGuard(ctx, skills, skillWhere, skillRows),
      setGuard(ctx, hrScheduleShift, shiftWhere, shiftRows),
      setGuard(ctx, hrLeaveRequest, lWhere, leaves),
      guard(
        ctx,
        sql`not exists(select 1 from ${hrLeaveRequest} where ${lWhere} and not exists(select 1 from json_each(${leaveIntegrityJson}) j where json_extract(j.value,'$.id')=${hrLeaveRequest.id} and json_extract(j.value,'$.managed')=(case when exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${hrLeaveRequest.id}) then 1 else 0 end) and json_extract(j.value,'$.invalid')=(case when ${inconsistentManagedSegments(ctx.companyId, sql`${hrLeaveRequest.id}`)} or (not exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${hrLeaveRequest.id}) and exists(select 1 from ${hrLeaveSegment} s where s.company_id=${ctx.companyId} and s.request_id=${hrLeaveRequest.id})) then 1 else 0 end)))`
      ),
      guard(
        ctx,
        sql`(select count(*) from ${hrLeaveSegment} where ${segWhere})=${segments.length} and not exists(select 1 from ${hrLeaveSegment} where ${segWhere} and not exists(select 1 from json_each(${segmentJson}) v where json_extract(v.value,'$.i')=${hrLeaveSegment.id} and json_extract(v.value,'$.r')=${hrLeaveSegment.requestId} and json_extract(v.value,'$.d')=${hrLeaveSegment.date} and json_extract(v.value,'$.s')=${hrLeaveSegment.startMinute} and json_extract(v.value,'$.e')=${hrLeaveSegment.endMinute}))`
      ),
      guard(
        ctx,
        sql`coalesce(json_extract((select ${hrLeaveCalendar.definitionJson} from ${hrLeaveCalendar} where ${hrLeaveCalendar.companyId}=${ctx.companyId}),'$.timezone'),(select ${hrCompany.timezone} from ${hrCompany} where ${hrCompany.id}=${ctx.companyId}))=${snapshot.timezone}`
      ),
      input.profile
        ? guard(
            ctx,
            sql`exists(select 1 from ${profiles} where ${profiles.companyId}=${ctx.companyId} and ${profiles.id}=${input.profile.id} and ${profiles.version}=${input.profile.version} and ${profiles.status}='published')`
          )
        : false,
      ...sourceGuards(ctx, [...roster.cells.values()]),
    ],
  };
}
