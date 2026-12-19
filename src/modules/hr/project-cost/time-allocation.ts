import { createHash } from 'node:crypto';
import { noticeSessionGuard } from '@/server/hr/notice-session';
import { and, eq, gte, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import {
  hrAuditLog,
  hrCompany,
  hrPerson,
  hrSite,
} from '@/config/db/hr-core-schema';
import {
  hrOperationReceipt,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import {
  hrProjectTimeAllocation as allocations,
  hrProjectCostGroup as groups,
  hrProjectCostJob as jobs,
  hrProjectCostProjectGroup as links,
  hrProjectCostProject as projects,
} from '@/config/db/hr-project-cost-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';
import {
  readTeamTranslations,
  teamTranslationsSchema,
} from '@/lib/hr-team-translations';

import { auditLogValues } from '../core/audit';
import { assertPermission, HrError, permissionGuard } from '../core/context';
import { timesheetScope } from '../core/lists';
import { day } from '../core/schemas';
import { organizationManager } from '../organization/shared';

const id = z.string().trim().min(1).max(100);
const parts = z
  .array(
    z
      .object({
        jobId: id,
        normalMinutes: z.number().int().min(0).max(1440),
        overtimeMinutes: z.number().int().min(0).max(1440),
      })
      .strict()
      .refine((x) => x.normalMinutes + x.overtimeMinutes > 0)
  )
  .max(50)
  .refine((rows) => new Set(rows.map((r) => r.jobId)).size === rows.length);
const input = z
  .object({
    timesheetId: id,
    timesheetVersion: z.number().int().positive(),
    expectedRevision: z.number().int().nonnegative(),
    allocations: parts,
    idempotencyKey: z.string().min(8).max(120),
  })
  .strict();
const sourceSchema = z
  .object({
    id,
    version: z.number().int().positive(),
    personId: id,
    siteId: id,
    date: day,
    startTime: z.string().nullable(),
    endTime: z.string().nullable(),
    breakMinutes: z.number().int().min(0).max(1440),
    source: z.string(),
    normalMinutes: z.number().int().min(0).max(1440),
    overtimeMinutes: z.number().int().min(0).max(1440),
  })
  .strict();
const savedName = z
  .object({
    id,
    version: z.number().int().positive(),
    code: z.string().min(1).max(64),
    name: z.string().min(1).max(120),
    nameTranslations: teamTranslationsSchema,
  })
  .strict();
const savedParts = z
  .array(
    z
      .object({
        jobId: id,
        normalMinutes: z.number().int().min(0).max(1440),
        overtimeMinutes: z.number().int().min(0).max(1440),
        job: savedName,
        group: savedName,
        project: savedName,
        linkId: id,
        linkVersion: z.number().int().positive(),
      })
      .strict()
      .refine(
        (v) => v.job.id === v.jobId && v.normalMinutes + v.overtimeMinutes > 0
      )
  )
  .max(50)
  .refine((rows) => new Set(rows.map((v) => v.jobId)).size === rows.length);
const changed = 'Project time allocation changed. Refresh and try again.';
async function authorized(ctx: HrContext, write = false) {
  const fresh = await organizationManager(ctx);
  assertPermission(fresh, 'time.read');
  if (write) assertPermission(fresh, 'time.approve');
  return fresh;
}
async function source(ctx: HrContext, timeId: string) {
  const [row] = await db()
    .select()
    .from(hrTimesheet)
    .where(
      and(
        eq(hrTimesheet.companyId, ctx.companyId),
        eq(hrTimesheet.id, timeId),
        timesheetScope(ctx)
      )
    )
    .limit(1);
  if (!row) throw new HrError('Timesheet not found.', 404);
  return row as typeof hrTimesheet.$inferSelect;
}
const sourceData = (time: typeof hrTimesheet.$inferSelect) => ({
  id: time.id,
  version: time.version,
  personId: time.personId,
  siteId: time.siteId,
  date: time.date,
  startTime: time.startTime,
  endTime: time.endTime,
  breakMinutes: time.breakMinutes,
  source: time.source,
  normalMinutes: time.normalMinutes,
  overtimeMinutes: time.otMinutes,
});
function sourceGuard(
  ctx: HrContext,
  time: typeof hrTimesheet.$inferSelect
): SQL {
  return sql`exists(select 1 from ${hrTimesheet} where ${and(eq(hrTimesheet.companyId, ctx.companyId), eq(hrTimesheet.id, time.id), eq(hrTimesheet.version, time.version), eq(hrTimesheet.status, time.status), eq(hrTimesheet.personId, time.personId), eq(hrTimesheet.siteId, time.siteId), eq(hrTimesheet.date, time.date), time.startTime === null ? isNull(hrTimesheet.startTime) : eq(hrTimesheet.startTime, time.startTime), time.endTime === null ? isNull(hrTimesheet.endTime) : eq(hrTimesheet.endTime, time.endTime), eq(hrTimesheet.breakMinutes, time.breakMinutes), eq(hrTimesheet.source, time.source), eq(hrTimesheet.normalMinutes, time.normalMinutes), eq(hrTimesheet.otMinutes, time.otMinutes), timesheetScope(ctx))})`;
}
function companyGuard(ctx: HrContext, condition: SQL) {
  return guard({
    table: hrCompany,
    column: 'id',
    where: eq(hrCompany.id, ctx.companyId),
    require: condition,
    message: changed,
  });
}
const snapshot = (row: any) => ({
  id: row.id,
  version: row.version,
  code: row.code,
  name: row.name,
  nameTranslations: readTeamTranslations(row.nameTranslationsJson),
});

/** Returns the current explicit classification and whether its source is still current. */
export async function readProjectTimeAllocation(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx);
  const p = z.object({ timesheetId: id }).strict().parse(raw);
  const time = await source(fresh, p.timesheetId);
  const [row] = await db()
    .select()
    .from(allocations)
    .where(
      and(
        eq(allocations.companyId, fresh.companyId),
        eq(allocations.timesheetId, time.id),
        eq(allocations.status, 'active')
      )
    )
    .limit(1);
  const now = sourceData(time);
  let result = null;
  if (row) {
    const saved = sourceSchema.parse(JSON.parse(row.sourceJson)),
      items = savedParts.parse(JSON.parse(row.allocationsJson));
    if (saved.id !== time.id || saved.version !== row.timesheetVersion)
      throw new HrError('Project time allocation is unavailable.', 409);
    const normal = items.reduce((n, x) => n + x.normalMinutes, 0),
      overtime = items.reduce((n, x) => n + x.overtimeMinutes, 0);
    if (normal > saved.normalMinutes || overtime > saved.overtimeMinutes)
      throw new HrError('Project time allocation is unavailable.', 409);
    result = {
      id: row.id,
      revision: row.revision,
      source: saved,
      allocations: items,
      unallocated: {
        normalMinutes: saved.normalMinutes - normal,
        overtimeMinutes: saved.overtimeMinutes - overtime,
      },
      stale:
        time.status !== 'approved' ||
        JSON.stringify(now) !== JSON.stringify(saved),
    };
  }
  await atomic(() => [
    permissionGuard(fresh),
    noticeSessionGuard(fresh, sessionId),
    companyGuard(
      fresh,
      and(
        sourceGuard(fresh, time),
        row
          ? sql`exists(select 1 from ${allocations} where ${allocations.companyId}=${fresh.companyId} and ${allocations.timesheetId}=${time.id} and ${allocations.id}=${row.id} and ${allocations.revision}=${row.revision} and ${allocations.status}='active')`
          : sql`not exists(select 1 from ${allocations} where ${allocations.companyId}=${fresh.companyId} and ${allocations.timesheetId}=${time.id} and ${allocations.status}='active')`
      )!
    ),
  ]);
  return { timesheet: now, status: time.status, current: result };
}

/**
 * Complete bounded approved-time quantity report, not a payroll or cost report.
 * An oversized result is rejected, never silently truncated. The final guard
 * checks the entire selected set and every relevant source/allocation snapshot.
 */
export async function readProjectTimeQuantities(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx);
  const { startOn, endOn, employeeSearch, siteSearch } = z
    .object({
      startOn: day,
      endOn: day,
      employeeSearch: z.string().trim().max(100).optional(),
      siteSearch: z.string().trim().max(100).optional(),
    })
    .strict()
    .refine((p) => p.startOn <= p.endOn)
    .parse(raw);
  const baseRange = and(
    eq(hrTimesheet.companyId, fresh.companyId),
    eq(hrTimesheet.status, 'approved'),
    gte(hrTimesheet.date, startOn),
    lte(hrTimesheet.date, endOn),
    timesheetScope(fresh)
  )!;
  // SQLite lower() only folds ASCII. Resolve names in JavaScript, then guard
  // the complete relevant identity set in the same final transaction as the
  // report, including identities which did not match at the first read.
  const peopleSnapshot = sql<string>`(select coalesce(json_group_array(json_array(id, full_name, personnel_code)), '[]') from (select distinct hr_person.id as id, hr_person.full_name as full_name, hr_person.personnel_code as personnel_code from hr_person inner join hr_timesheet on hr_timesheet.person_id=hr_person.id and hr_timesheet.company_id=hr_person.company_id where ${baseRange} order by hr_person.id limit 10001))`;
  const sitesSnapshot = sql<string>`(select coalesce(json_group_array(json_array(id, name)), '[]') from (select distinct hr_site.id as id, hr_site.name as name from hr_site inner join hr_timesheet on hr_timesheet.site_id=hr_site.id and hr_timesheet.company_id=hr_site.company_id where ${baseRange} order by hr_site.id limit 10001))`;
  const [identities] =
    employeeSearch || siteSearch
      ? await db()
          .select({
            people: employeeSearch ? peopleSnapshot : sql<string>`'[]'`,
            sites: siteSearch ? sitesSnapshot : sql<string>`'[]'`,
          })
          .from(hrCompany)
          .where(eq(hrCompany.id, fresh.companyId))
      : [{ people: '[]', sites: '[]' }];
  if (
    !identities ||
    typeof identities.people !== 'string' ||
    typeof identities.sites !== 'string'
  )
    throw new HrError('Project time search is unavailable.', 409);
  const people = z
    .array(z.tuple([z.string(), z.string(), z.string()]))
    .max(10001)
    .parse(JSON.parse(identities.people));
  const sites = z
    .array(z.tuple([z.string(), z.string()]))
    .max(10001)
    .parse(JSON.parse(identities.sites));
  if (people.length > 10000 || sites.length > 10000) {
    await atomic(() => [
      permissionGuard(fresh),
      noticeSessionGuard(fresh, sessionId),
    ]);
    throw new HrError(
      'Too many search identities. Narrow the date range.',
      400
    );
  }
  // Search only: normalize both sides so equivalent Unicode spellings and
  // full-width forms match without altering stored names or personnel codes.
  const searchKey = (value: string) =>
    value.normalize('NFKC').toLowerCase().normalize('NFKC');
  const employeeNeedle = employeeSearch ? searchKey(employeeSearch) : undefined;
  const siteNeedle = siteSearch ? searchKey(siteSearch) : undefined;
  const personIds = JSON.stringify(
    people
      .filter(
        ([, name, code]) =>
          searchKey(name).includes(employeeNeedle!) ||
          searchKey(code).includes(employeeNeedle!)
      )
      .map(([id]) => id)
  );
  const siteIds = JSON.stringify(
    sites
      .filter(([, name]) => searchKey(name).includes(siteNeedle!))
      .map(([id]) => id)
  );
  const range = and(
    baseRange,
    employeeNeedle
      ? sql`exists(select 1 from json_each(${personIds}) where value=${hrTimesheet.personId})`
      : undefined,
    siteNeedle
      ? sql`exists(select 1 from json_each(${siteIds}) where value=${hrTimesheet.siteId})`
      : undefined
  )!;
  const rows = await db()
    .select({
      time: hrTimesheet,
      allocation: allocations,
      person: {
        id: hrPerson.id,
        fullName: hrPerson.fullName,
        personnelCode: hrPerson.personnelCode,
      },
    })
    .from(hrTimesheet)
    .leftJoin(
      allocations,
      and(
        eq(allocations.companyId, hrTimesheet.companyId),
        eq(allocations.timesheetId, hrTimesheet.id),
        eq(allocations.status, 'active')
      )
    )
    .leftJoin(
      hrPerson,
      and(
        eq(hrPerson.id, hrTimesheet.personId),
        eq(hrPerson.companyId, hrTimesheet.companyId)
      )
    )
    .where(range)
    .limit(501);
  if (rows.length > 500) {
    await atomic(() => [
      permissionGuard(fresh),
      noticeSessionGuard(fresh, sessionId),
    ]);
    throw new HrError('Too many timesheets. Narrow the date range.', 400);
  }
  if (rows.some(({ person }: any) => !person))
    throw new HrError('Project time allocation is unavailable.', 409);
  const proof = rows.map(({ time, allocation, person }: any) => ({
    ...sourceData(time),
    personName: person.fullName,
    personnelCode: person.personnelCode,
    allocationId: allocation?.id ?? null,
    allocationRevision: allocation?.revision ?? null,
    allocationTimesheetVersion: allocation?.timesheetVersion ?? null,
    allocationSource: allocation?.sourceJson ?? null,
    allocationParts: allocation?.allocationsJson ?? null,
  }));
  const groups = new Map<
    string,
    {
      projectId: string;
      groupId: string;
      jobId: string;
      personId: string;
      personName: string;
      personnelCode: string;
      date: string;
      normalMinutes: number;
      overtimeMinutes: number;
      labels: Array<{
        project: z.infer<typeof savedName>;
        group: z.infer<typeof savedName>;
        job: z.infer<typeof savedName>;
      }>;
    }
  >();
  let unallocatedNormal = 0,
    unallocatedOvertime = 0;
  const staleTimesheetIds: string[] = [];
  const staleSources: Array<{
    id: string;
    personId: string;
    personName: string;
    personnelCode: string;
    date: string;
  }> = [];
  for (const { time, allocation, person } of rows as Array<{
    time: typeof hrTimesheet.$inferSelect;
    allocation: typeof allocations.$inferSelect | null;
    person: { id: string; fullName: string; personnelCode: string };
  }>) {
    const now = sourceSchema.parse(sourceData(time));
    if (!allocation) {
      unallocatedNormal += now.normalMinutes;
      unallocatedOvertime += now.overtimeMinutes;
      continue;
    }
    const saved = sourceSchema.parse(JSON.parse(allocation.sourceJson));
    const items = savedParts.parse(JSON.parse(allocation.allocationsJson));
    if (saved.id !== now.id || saved.version !== allocation.timesheetVersion)
      throw new HrError('Project time allocation is unavailable.', 409);
    const normal = items.reduce((n, item) => n + item.normalMinutes, 0);
    const overtime = items.reduce((n, item) => n + item.overtimeMinutes, 0);
    if (normal > saved.normalMinutes || overtime > saved.overtimeMinutes)
      throw new HrError('Project time allocation is unavailable.', 409);
    if (JSON.stringify(now) !== JSON.stringify(saved)) {
      staleTimesheetIds.push(now.id);
      staleSources.push({
        id: now.id,
        personId: now.personId,
        personName: person.fullName,
        personnelCode: person.personnelCode,
        date: now.date,
      });
      continue;
    }
    unallocatedNormal += now.normalMinutes - normal;
    unallocatedOvertime += now.overtimeMinutes - overtime;
    for (const item of items) {
      const key = JSON.stringify([
        item.project.id,
        item.group.id,
        item.job.id,
        now.personId,
        now.date,
      ]);
      const group = groups.get(key) ?? {
        projectId: item.project.id,
        groupId: item.group.id,
        jobId: item.job.id,
        personId: now.personId,
        personName: person.fullName,
        personnelCode: person.personnelCode,
        date: now.date,
        normalMinutes: 0,
        overtimeMinutes: 0,
        labels: [],
      };
      group.normalMinutes += item.normalMinutes;
      group.overtimeMinutes += item.overtimeMinutes;
      const label = { project: item.project, group: item.group, job: item.job };
      if (
        !group.labels.some(
          (existing) => JSON.stringify(existing) === JSON.stringify(label)
        )
      )
        group.labels.push(label);
      groups.set(key, group);
    }
  }
  const guardProof = JSON.stringify(proof);
  const stable = sql`(select count(*) from ${hrTimesheet} where ${range}) = ${rows.length} and not exists (
    select 1 from json_each(${guardProof}) p where not exists (
      select 1 from ${hrTimesheet} where ${range}
        and ${hrTimesheet.id}=json_extract(p.value,'$.id')
        and ${hrTimesheet.version}=json_extract(p.value,'$.version')
        and ${hrTimesheet.personId}=json_extract(p.value,'$.personId')
        and ${hrTimesheet.siteId}=json_extract(p.value,'$.siteId')
        and ${hrTimesheet.date}=json_extract(p.value,'$.date')
        and ${hrTimesheet.startTime} is json_extract(p.value,'$.startTime')
        and ${hrTimesheet.endTime} is json_extract(p.value,'$.endTime')
        and ${hrTimesheet.breakMinutes}=json_extract(p.value,'$.breakMinutes')
        and ${hrTimesheet.source}=json_extract(p.value,'$.source')
        and ${hrTimesheet.normalMinutes}=json_extract(p.value,'$.normalMinutes')
        and ${hrTimesheet.otMinutes}=json_extract(p.value,'$.overtimeMinutes')
        and exists(select 1 from ${hrPerson} where ${hrPerson.id}=${hrTimesheet.personId} and ${hrPerson.companyId}=${fresh.companyId} and ${hrPerson.fullName}=json_extract(p.value,'$.personName') and ${hrPerson.personnelCode}=json_extract(p.value,'$.personnelCode'))
        and ((json_extract(p.value,'$.allocationId') is null and not exists (
          select 1 from ${allocations} where ${allocations.companyId}=${fresh.companyId} and ${allocations.timesheetId}=${hrTimesheet.id} and ${allocations.status}='active'
        )) or exists (
          select 1 from ${allocations} where ${allocations.companyId}=${fresh.companyId} and ${allocations.timesheetId}=${hrTimesheet.id} and ${allocations.status}='active'
            and ${allocations.id}=json_extract(p.value,'$.allocationId')
            and ${allocations.revision}=json_extract(p.value,'$.allocationRevision')
            and ${allocations.timesheetVersion}=json_extract(p.value,'$.allocationTimesheetVersion')
            and ${allocations.sourceJson}=json_extract(p.value,'$.allocationSource')
            and ${allocations.allocationsJson}=json_extract(p.value,'$.allocationParts')
        ))
    )
  )`;
  await atomic(() => [
    permissionGuard(fresh),
    noticeSessionGuard(fresh, sessionId),
    companyGuard(
      fresh,
      and(
        stable,
        employeeNeedle
          ? sql`${peopleSnapshot}=${identities.people}`
          : undefined,
        siteNeedle ? sql`${sitesSnapshot}=${identities.sites}` : undefined
      )!
    ),
  ]);
  return {
    startOn,
    endOn,
    sourceCount: rows.length,
    staleTimesheetIds: staleTimesheetIds.sort(),
    staleSources: staleSources.sort((a, b) => a.id.localeCompare(b.id)),
    unallocated: {
      normalMinutes: unallocatedNormal,
      overtimeMinutes: unallocatedOvertime,
    },
    groups: [...groups.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, value]) => value),
  };
}

/** A missing receipt is unresolved: a delayed original request may still commit. */
export async function checkProjectTimeReceipt(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx, true);
  const { requestKey } = z
    .object({ requestKey: z.string().uuid() })
    .strict()
    .parse(raw);
  const [receipt] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, fresh.companyId),
        eq(hrOperationReceipt.requestKey, requestKey),
        eq(hrOperationReceipt.actorId, fresh.userId),
        eq(hrOperationReceipt.action, 'project-cost.time.save')
      )
    )
    .limit(1);
  if (!receipt) {
    await atomic(() => [
      permissionGuard(fresh),
      noticeSessionGuard(fresh, sessionId),
    ]);
    return { outcome: 'unresolved' as const };
  }
  const result = z
    .object({ id, revision: z.number().int().positive() })
    .strict()
    .parse(JSON.parse(receipt.resultJson));
  const [allocation] = await db()
    .select()
    .from(allocations)
    .where(
      and(
        eq(allocations.companyId, fresh.companyId),
        eq(allocations.id, result.id),
        eq(allocations.createdBy, fresh.userId),
        eq(allocations.revision, result.revision)
      )
    )
    .limit(1);
  if (!allocation)
    throw new HrError('Project time receipt is unavailable.', 409);
  const time = await source(fresh, allocation.timesheetId);
  await atomic(() => [
    permissionGuard(fresh),
    noticeSessionGuard(fresh, sessionId),
    companyGuard(
      fresh,
      and(
        sourceGuard(fresh, time),
        sql`exists(select 1 from ${hrOperationReceipt} where ${hrOperationReceipt.id}=${receipt.id} and ${hrOperationReceipt.companyId}=${fresh.companyId} and ${hrOperationReceipt.actorId}=${fresh.userId} and ${hrOperationReceipt.action}='project-cost.time.save' and ${hrOperationReceipt.requestKey}=${requestKey} and ${hrOperationReceipt.fingerprint}=${receipt.fingerprint} and ${hrOperationReceipt.resultJson}=${receipt.resultJson})`,
        sql`exists(select 1 from ${allocations} where ${allocations.companyId}=${fresh.companyId} and ${allocations.id}=${allocation.id} and ${allocations.createdBy}=${fresh.userId} and ${allocations.timesheetId}=${time.id} and ${allocations.revision}=${result.revision})`
      )!
    ),
  ]);
  return { outcome: 'confirmed' as const };
}

/** Writes an explicit revision; it never adjusts the underlying time or payroll. */
export async function saveProjectTimeAllocation(
  ctx: HrContext,
  raw: unknown,
  sessionId?: string
) {
  const fresh = await authorized(ctx, true);
  const p = input.parse(raw),
    { idempotencyKey, ...body } = p,
    action = 'project-cost.time.save';
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(body))
    .digest('hex');
  const [receipt] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, fresh.companyId),
        eq(hrOperationReceipt.requestKey, idempotencyKey)
      )
    );
  if (receipt) {
    if (
      receipt.actorId !== fresh.userId ||
      receipt.action !== action ||
      receipt.fingerprint !== fingerprint
    )
      throw new HrError(
        'Idempotency key already used for a different request',
        409
      );
    const currentSource = await source(fresh, p.timesheetId);
    await atomic(() => [
      permissionGuard(fresh),
      noticeSessionGuard(fresh, sessionId),
      companyGuard(fresh, sourceGuard(fresh, currentSource)),
    ]);
    return JSON.parse(receipt.resultJson) as { id: string; revision: number };
  }
  const time = await source(fresh, p.timesheetId);
  if (time.status !== 'approved' || time.version !== p.timesheetVersion)
    throw new HrError(changed, 409);
  const normal = p.allocations.reduce((n, x) => n + x.normalMinutes, 0),
    overtime = p.allocations.reduce((n, x) => n + x.overtimeMinutes, 0);
  if (normal > time.normalMinutes || overtime > time.otMinutes)
    throw new HrError('Project minutes exceed the approved timesheet.', 400);
  const [old] = await db()
    .select()
    .from(allocations)
    .where(
      and(
        eq(allocations.companyId, fresh.companyId),
        eq(allocations.timesheetId, time.id),
        eq(allocations.status, 'active')
      )
    )
    .limit(1);
  if ((old?.revision ?? 0) !== p.expectedRevision)
    throw new HrError(changed, 409);
  const selected = await db()
    .select({ job: jobs, link: links, project: projects, group: groups })
    .from(jobs)
    .innerJoin(
      links,
      and(
        eq(links.id, jobs.projectGroupId),
        eq(links.companyId, jobs.companyId)
      )
    )
    .innerJoin(
      projects,
      and(
        eq(projects.id, links.projectId),
        eq(projects.companyId, links.companyId)
      )
    )
    .innerJoin(
      groups,
      and(eq(groups.id, links.groupId), eq(groups.companyId, links.companyId))
    )
    .where(
      and(
        eq(jobs.companyId, fresh.companyId),
        inArray(
          jobs.id,
          p.allocations.map((x) => x.jobId)
        )
      )
    );
  if (
    selected.length !== p.allocations.length ||
    selected.some((x: any) =>
      [x.job, x.link, x.project, x.group].some(
        (r: any) => r.status !== 'active'
      )
    )
  )
    throw new HrError('Choose active project work in this company.', 400);
  const byId = new Map<string, any>(selected.map((r: any) => [r.job.id, r]));
  const saved = p.allocations.map((part) => {
    const r = byId.get(part.jobId)!;
    return {
      ...part,
      job: snapshot(r.job),
      group: snapshot(r.group),
      project: snapshot(r.project),
      linkId: r.link.id,
      linkVersion: r.link.version,
    };
  });
  const proof = selected.map((r: any) => ({
    jobId: r.job.id,
    jobVersion: r.job.version,
    linkId: r.link.id,
    linkVersion: r.link.version,
    projectId: r.project.id,
    projectVersion: r.project.version,
    groupId: r.group.id,
    groupVersion: r.group.version,
  }));
  const hierarchyGuard = sql`not exists(select 1 from json_each(${JSON.stringify(proof)}) s where not exists(select 1 from ${jobs} j join ${links} l on l.id=j.project_group_id and l.company_id=j.company_id join ${projects} p on p.id=l.project_id and p.company_id=l.company_id join ${groups} g on g.id=l.group_id and g.company_id=l.company_id where j.company_id=${fresh.companyId} and j.id=json_extract(s.value,'$.jobId') and j.version=json_extract(s.value,'$.jobVersion') and j.status='active' and l.id=json_extract(s.value,'$.linkId') and l.version=json_extract(s.value,'$.linkVersion') and l.status='active' and p.id=json_extract(s.value,'$.projectId') and p.version=json_extract(s.value,'$.projectVersion') and p.status='active' and g.id=json_extract(s.value,'$.groupId') and g.version=json_extract(s.value,'$.groupVersion') and g.status='active'))`;
  const revisionGuard = old
    ? sql`exists(select 1 from ${allocations} where ${allocations.id}=${old.id} and ${allocations.companyId}=${fresh.companyId} and ${allocations.timesheetId}=${time.id} and ${allocations.status}='active' and ${allocations.revision}=${p.expectedRevision})`
    : sql`not exists(select 1 from ${allocations} where ${allocations.companyId}=${fresh.companyId} and ${allocations.timesheetId}=${time.id} and ${allocations.status}='active')`;
  const newId = getUuid(),
    revision = p.expectedRevision + 1,
    now = Date.now(),
    result = { id: newId, revision };
  await atomic((q) => [
    permissionGuard(fresh),
    noticeSessionGuard(fresh, sessionId),
    companyGuard(
      fresh,
      and(sourceGuard(fresh, time), hierarchyGuard, revisionGuard)!
    ),
    old &&
      q
        .update(allocations)
        .set({ status: 'superseded' })
        .where(eq(allocations.id, old.id)),
    q.insert(allocations).values({
      id: newId,
      companyId: fresh.companyId,
      timesheetId: time.id,
      timesheetVersion: time.version,
      revision,
      status: 'active',
      sourceJson: JSON.stringify(sourceData(time)),
      allocationsJson: JSON.stringify(saved),
      createdBy: fresh.userId,
      createdAt: now,
    }),
    q.insert(hrAuditLog).values(
      auditLogValues(fresh, {
        entityType: 'project_time_allocation',
        entityId: newId,
        personId: time.personId,
        action,
        before: old ? { id: old.id, revision: old.revision } : null,
        after: {
          timesheetId: time.id,
          timesheetVersion: time.version,
          revision,
          normalMinutes: normal,
          overtimeMinutes: overtime,
          complete:
            normal === time.normalMinutes && overtime === time.otMinutes,
        },
        sensitivity: 'admin',
      })
    ),
    q.insert(hrOperationReceipt).values({
      id: getUuid(),
      companyId: fresh.companyId,
      actorId: fresh.userId,
      requestKey: idempotencyKey,
      action,
      fingerprint,
      resultJson: JSON.stringify(result),
      createdAt: now,
    }),
  ]);
  return result;
}
